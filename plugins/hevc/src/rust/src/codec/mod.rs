pub mod bitstream;
pub mod cabac;
pub mod cabac_tables;
pub mod decode;
pub mod filters;
pub mod inter;
pub mod intra;
pub mod nal;
pub mod params;
pub mod picture;
pub mod residual;
pub mod sao;
pub mod scaling;
pub mod scan;
pub mod slice;
pub mod transform;


use std::collections::{HashMap, VecDeque};

use bitstream::BitReader;
use decode::decode_slice_segment;
use filters::apply_filters;
use nal::NalUnitType;
#[allow(unused_imports)]
pub use nal::{parse_annex_b, parse_hvcc, parse_nal, NalUnit};
use params::{parse_pps, parse_sps, parse_vps, ParseError, Pps, Sps, Vps};
use picture::Picture;
use slice::{parse_slice_header, SliceHeader};

pub enum PixelData {
    U8(Vec<u8>),
    U16(Vec<u16>),
}

impl PixelData {
    pub fn len(&self) -> usize {
        match self {
            Self::U8(v) => v.len(),
            Self::U16(v) => v.len(),
        }
    }
}

pub struct Frame {
    pub width: u32,
    pub height: u32,
    pub bit_depth: u8,
    pub chroma_format_idc: u32,
    pub y: PixelData,
    pub u: PixelData,
    pub v: PixelData,
    pub yuv420: Option<(Vec<u8>, u32, u32)>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DecodeError {
    InvalidData,
    Unsupported,
}

impl From<ParseError> for DecodeError {
    fn from(value: ParseError) -> Self {
        match value {
            ParseError::Unsupported => DecodeError::Unsupported,
            _ => DecodeError::InvalidData,
        }
    }
}

pub struct Decoder {
    vps: HashMap<u32, Vps>,
    sps: HashMap<u32, Sps>,
    pps: HashMap<u32, Pps>,
    dpb: Vec<Picture>,
    current: Option<Picture>,
    current_sps: Option<Sps>,
    current_last_sh: Option<SliceHeader>,
    current_independent_sh: Option<SliceHeader>,
    current_poc: i32,
    current_poc_lsb: u32,
    current_nal_type: NalUnitType,
    current_temporal_id: u8,
    current_output_flag: bool,
    current_no_output_prior: bool,
    pending: VecDeque<Frame>,
    output_pending: Vec<(i32, Frame)>,
    max_reorder: usize,
    prev_tid0_poc: i32,
    prev_poc_lsb: u32,
    prev_poc_msb: i32,
    seen_picture: bool,
    after_eos: bool,
    skip_rasl: bool,
    skipped_pictures: u32,
    slice_count: usize,
    decoded_count: usize,
    last_slice: Option<SliceHeader>,
    filter_scratch: [Vec<u16>; 3],
    yuv420_output: bool,
}

impl Decoder {
    pub fn new() -> Self {
        Self {
            vps: HashMap::new(),
            sps: HashMap::new(),
            pps: HashMap::new(),
            dpb: Vec::new(),
            current: None,
            current_sps: None,
            current_last_sh: None,
            current_independent_sh: None,
            current_poc: 0,
            current_poc_lsb: 0,
            current_nal_type: NalUnitType::TrailR,
            current_temporal_id: 0,
            current_output_flag: true,
            current_no_output_prior: false,
            pending: VecDeque::new(),
            output_pending: Vec::new(),
            max_reorder: 0,
            prev_tid0_poc: 0,
            prev_poc_lsb: 0,
            prev_poc_msb: 0,
            seen_picture: false,
            after_eos: false,
            skip_rasl: false,
            skipped_pictures: 0,
            slice_count: 0,
            decoded_count: 0,
            last_slice: None,
            filter_scratch: [Vec::new(), Vec::new(), Vec::new()],
            yuv420_output: false,
        }
    }

    pub fn with_display_order(self) -> Self {
        self
    }

    pub fn vps_count(&self) -> usize {
        self.vps.len()
    }

    pub fn sps_count(&self) -> usize {
        self.sps.len()
    }

    pub fn pps_count(&self) -> usize {
        self.pps.len()
    }

    pub fn slice_count(&self) -> usize {
        self.slice_count
    }

    pub fn decoded_count(&self) -> usize {
        self.decoded_count
    }

    pub fn skipped_pictures(&self) -> u32 {
        self.skipped_pictures
    }

    pub fn set_yuv420_output(&mut self, enabled: bool) {
        self.yuv420_output = enabled;
    }

    fn finish_picture(&mut self) -> Result<(), DecodeError> {
        let Some(pic) = self.current.take() else {
            return Ok(());
        };
        let sps = self
            .current_sps
            .clone()
            .ok_or(DecodeError::InvalidData)?;
        let sh = self
            .current_last_sh
            .clone()
            .ok_or(DecodeError::InvalidData)?;
        let mut pic = pic;
        let pps = self.pps.get(&sh.pps_id).cloned().ok_or(DecodeError::InvalidData)?;
        apply_filters(&mut pic, &sps, &pps, true, true, &mut self.filter_scratch);
        pic.decoded = true;
        if self.current_no_output_prior {
            self.output_pending.clear();
        }
        if self.current_output_flag {
            let frame = if self.yuv420_output {
                pic.to_yuv420_frame(&sps)
            } else {
                pic.to_frame(&sps)
            };
            self.output_pending.push((pic.poc, frame));
        }
        let cur_poc = pic.poc;
        let cur_lsb = self.current_poc_lsb;
        let mut keep = vec![false; self.dpb.len()];
        for (i, p) in self.dpb.iter().enumerate() {
            let mut is_kept = p.poc == cur_poc;
            if !sh.nal_type.is_idr() {
                for d in &sh.rps.delta_poc_s0 {
                    if cur_poc + *d == p.poc {
                        is_kept = true;
                    }
                }
                for d in &sh.rps.delta_poc_s1 {
                    if cur_poc + *d == p.poc {
                        is_kept = true;
                    }
                }
                let max_lsb = 1i32 << sps.log2_max_poc_lsb;
                let mut prev_delta = 0i64;
                let num_sps = sh.long_term.iter().take_while(|_| true).count();
                let _ = num_sps;
                for (idx, lt) in sh.long_term.iter().enumerate() {
                    let _ = idx;
                    if lt.delta_poc_msb_present {
                        let delta = lt.delta_poc_msb_cycle as i64 + prev_delta;
                        prev_delta = delta;
                        let poc = lt.poc_lsb as i64 + cur_poc as i64
                            - delta * max_lsb as i64
                            - cur_lsb as i64;
                        if poc == p.poc as i64 {
                            is_kept = true;
                        }
                    } else if p.poc.rem_euclid(max_lsb) == lt.poc_lsb as i32 {
                        is_kept = true;
                    }
                }
            }
            keep[i] = is_kept;
        }
        let mut idx = 0usize;
        self.dpb.retain(|_| {
            let k = keep.get(idx).copied().unwrap_or(false);
            idx += 1;
            k
        });
        self.dpb.push(pic);
        if self.current_temporal_id == 0 && updates_prev_tid0(self.current_nal_type) {
            self.prev_poc_lsb = cur_lsb;
            self.prev_poc_msb = cur_poc - cur_lsb as i32;
            self.prev_tid0_poc = cur_poc;
            self.seen_picture = true;
        } else if self.current_nal_type.is_irap() {
            self.seen_picture = true;
        }
        self.emit_ready_outputs();
        self.decoded_count += 1;
        Ok(())
    }

    fn emit_ready_outputs(&mut self) {
        while self.output_pending.len() > self.max_reorder {
            let mut best = 0usize;
            for i in 1..self.output_pending.len() {
                if self.output_pending[i].0 < self.output_pending[best].0 {
                    best = i;
                }
            }
            let (_, frame) = self.output_pending.remove(best);
            self.pending.push_back(frame);
        }
    }

    fn flush_output_pending(&mut self) {
        self.output_pending.sort_by_key(|(poc, _)| *poc);
        let mut items = std::mem::take(&mut self.output_pending);
        items.sort_by_key(|(poc, _)| *poc);
        for (_, frame) in items {
            self.pending.push_back(frame);
        }
    }

    fn parse_header_for_nal(
        &self,
        nal: &NalUnit<'_>,
    ) -> Result<(SliceHeader, Sps, Pps), DecodeError> {
        let mut br = BitReader::new(&nal.rbsp);
        let _first = br.read_flag().map_err(|_| DecodeError::InvalidData)?;
        if nal.nal_type.is_irap() {
            let _ = br.read_flag().map_err(|_| DecodeError::InvalidData)?;
        }
        let pps_id = br.read_ue().map_err(|_| DecodeError::InvalidData)?;
        let pps = self.pps.get(&pps_id).cloned().ok_or(DecodeError::InvalidData)?;
        let sps = self.sps.get(&pps.sps_id).cloned().ok_or(DecodeError::InvalidData)?;
        let mut sh = parse_slice_header(nal, &sps, &pps)?;
        if sh.dependent_slice_segment {
            if let Some(parent) = &self.current_independent_sh {
                inherit_dependent_header(&mut sh, parent);
            } else {
                return Err(DecodeError::InvalidData);
            }
        }
        Ok((sh, sps, pps))
    }

    fn decode_vcl(&mut self, nal: &NalUnit<'_>) -> Result<(), DecodeError> {
        if self.skip_rasl && matches!(nal.nal_type, NalUnitType::RaslN | NalUnitType::RaslR) {
            if nal.rbsp.first().map_or(false, |b| (b & 0x80) != 0) {
                self.skipped_pictures = self.skipped_pictures.wrapping_add(1);
            }
            return Ok(());
        }
        let (mut sh, sps, pps) = self.parse_header_for_nal(nal)?;
        let mut created_current = false;
        let result = (|| -> Result<(), DecodeError> {
            let first = sh.first_slice_segment;
            let mut recorded_slice_addr = sh.segment_address as i32;
            if first {
                if self.current.is_some() {
                    self.finish_picture()?;
                }
                let is_irap = nal.nal_type.is_irap();
                let no_rasl_output = is_irap
                    && (nal.nal_type.is_idr()
                        || matches!(
                            nal.nal_type,
                            NalUnitType::BlaWLp | NalUnitType::BlaWRadl | NalUnitType::BlaNLp
                        )
                        || !self.seen_picture
                        || self.after_eos);
                self.skip_rasl = no_rasl_output;
                if no_rasl_output {
                    self.dpb.clear();
                    self.prev_poc_lsb = 0;
                    self.prev_poc_msb = 0;
                }
                let mut poc = 0i32;
                if !nal.nal_type.is_idr() {
                    let lsb = sh.pic_order_cnt_lsb as i32;
                    if no_rasl_output {
                        poc = lsb;
                    } else {
                        let max_lsb = 1i32 << sps.log2_max_poc_lsb;
                        let prev_lsb = self.prev_poc_lsb as i32;
                        let prev_msb = self.prev_poc_msb;
                        let max_half = max_lsb / 2;
                        let msb = if lsb < prev_lsb && (prev_lsb - lsb) >= max_half {
                            prev_msb + max_lsb
                        } else if lsb > prev_lsb && (lsb - prev_lsb) > max_half {
                            prev_msb - max_lsb
                        } else {
                            prev_msb
                        };
                        poc = msb + lsb;
                    }
                } else {
                    self.prev_poc_lsb = 0;
                    self.prev_poc_msb = 0;
                }
                sh.poc = poc;
                let mut pic = Picture::new(&sps, poc);
                fill_tile_ids(&mut pic, &sps, &pps);
                self.current = Some(pic);
                created_current = true;
                self.current_sps = Some(sps.clone());
                self.current_poc = poc;
                self.current_poc_lsb = if nal.nal_type.is_idr() { 0 } else { sh.pic_order_cnt_lsb };
                self.current_nal_type = nal.nal_type;
                self.current_temporal_id = nal.temporal_id;
                self.current_output_flag = sh.pic_output_flag;
                self.current_no_output_prior = sh.no_output_of_prior_pics;
                self.current_last_sh = Some(sh.clone());
                self.current_independent_sh = Some(sh.clone());
                self.max_reorder = sps.max_num_reorder_pics.first().copied().unwrap_or(0) as usize;
                self.after_eos = false;
            } else {
                let cur = self.current.as_ref().ok_or(DecodeError::InvalidData)?;
                sh.poc = cur.poc;
                if !sh.dependent_slice_segment {
                    self.current_independent_sh = Some(sh.clone());
                    self.current_output_flag = sh.pic_output_flag;
                }
                self.current_last_sh = Some(sh.clone());
                recorded_slice_addr = self
                    .current_independent_sh
                    .as_ref()
                    .map(|h| h.segment_address as i32)
                    .unwrap_or(sh.segment_address as i32);
            }
            let poc = self.current_poc;
            let lists = build_ref_lists(&sh, &sps, &self.dpb, poc)?;
            {
                let cur = self.current.as_mut().unwrap();
                cur.ref_pocs = [lists.l0_pocs.clone(), lists.l1_pocs.clone()];
                cur.ref_is_lt = [lists.l0_lt.clone(), lists.l1_lt.clone()];
            }
            let weighted = ((sh.slice_type == 1 && pps.weighted_pred)
                || (sh.slice_type == 0 && pps.weighted_bipred))
                && !sh.pred_weight.is_identity();
            let colloc_idx = if sh.slice_temporal_mvp_enabled && sh.slice_type != 2 {
                let list = if sh.collocated_from_l0 {
                    &lists.l0_idx
                } else {
                    &lists.l1_idx
                };
                list.get(sh.collocated_ref_idx as usize).copied()
            } else {
                None
            };
            let Decoder { dpb, current, .. } = self;
            let refs_l0: Vec<Option<&Picture>> = lists.l0_idx.iter().map(|&i| dpb.get(i)).collect();
            let refs_l1: Vec<Option<&Picture>> = lists.l1_idx.iter().map(|&i| dpb.get(i)).collect();
            let collocated = colloc_idx.and_then(|i| dpb.get(i));
            let cur = current.as_mut().ok_or(DecodeError::InvalidData)?;
            decode_slice_segment(
                cur,
                &sps,
                &pps,
                &sh,
                &nal.rbsp,
                &refs_l0,
                &refs_l1,
                &lists.l0_pocs,
                &lists.l1_pocs,
                &lists.l0_lt,
                &lists.l1_lt,
                collocated,
                poc,
                recorded_slice_addr,
                weighted,
                &nal.epb_positions,
            )?;
            self.slice_count += 1;
            self.last_slice = Some(sh);
            Ok(())
        })();
        if result.is_err() && created_current {
            self.current = None;
        }
        result
    }

    pub fn decode_nal(&mut self, nal: &NalUnit<'_>) -> Result<Option<Frame>, DecodeError> {
        match nal.nal_type {
            NalUnitType::Vps => {
                let vps = parse_vps(&nal.rbsp)?;
                self.vps.insert(vps.id, vps);
                Ok(None)
            }
            NalUnitType::Sps => {
                let sps = parse_sps(&nal.rbsp)?;
                self.sps.insert(sps.id, sps);
                Ok(None)
            }
            NalUnitType::Pps => {
                let pps = parse_pps(&nal.rbsp)?;
                self.pps.insert(pps.id, pps);
                Ok(None)
            }
            NalUnitType::Aud | NalUnitType::Eob | NalUnitType::Eos => {
                if self.current.is_some() {
                    self.finish_picture()?;
                }
                if nal.nal_type == NalUnitType::Eos {
                    self.after_eos = true;
                }
                Ok(None)
            }
            NalUnitType::Fd => Ok(None),
            t if t.is_vcl() => {
                self.decode_vcl(nal)?;
                Ok(None)
            }
            _ => Ok(None),
        }
    }

    pub fn next_output(&mut self) -> Option<Frame> {
        self.pending.pop_front()
    }

    pub fn flush(&mut self) -> Option<Frame> {
        if self.current.is_some() {
            let _ = self.finish_picture();
        }
        self.flush_output_pending();
        self.pending.pop_front()
    }
}

fn updates_prev_tid0(t: NalUnitType) -> bool {
    !matches!(
        t,
        NalUnitType::TrailN
            | NalUnitType::TsaN
            | NalUnitType::StsaN
            | NalUnitType::RadlN
            | NalUnitType::RadlR
            | NalUnitType::RaslN
            | NalUnitType::RaslR
    )
}

fn inherit_dependent_header(sh: &mut SliceHeader, parent: &SliceHeader) {
    sh.slice_type = parent.slice_type;
    sh.pic_output_flag = parent.pic_output_flag;
    sh.pic_order_cnt_lsb = parent.pic_order_cnt_lsb;
    sh.sao_luma = parent.sao_luma;
    sh.sao_chroma = parent.sao_chroma;
    sh.slice_qp_delta = parent.slice_qp_delta;
    sh.slice_qp_y = parent.slice_qp_y;
    sh.slice_cb_qp_offset = parent.slice_cb_qp_offset;
    sh.slice_cr_qp_offset = parent.slice_cr_qp_offset;
    sh.cu_chroma_qp_offset_enabled = parent.cu_chroma_qp_offset_enabled;
    sh.deblocking_disabled = parent.deblocking_disabled;
    sh.beta_offset_div2 = parent.beta_offset_div2;
    sh.tc_offset_div2 = parent.tc_offset_div2;
    sh.loop_filter_across_slices = parent.loop_filter_across_slices;
    sh.rps = parent.rps.clone();
    sh.long_term = parent.long_term.clone();
    sh.slice_temporal_mvp_enabled = parent.slice_temporal_mvp_enabled;
    sh.num_ref_idx_l0_active = parent.num_ref_idx_l0_active;
    sh.num_ref_idx_l1_active = parent.num_ref_idx_l1_active;
    sh.mvd_l1_zero = parent.mvd_l1_zero;
    sh.cabac_init = parent.cabac_init;
    sh.collocated_from_l0 = parent.collocated_from_l0;
    sh.collocated_ref_idx = parent.collocated_ref_idx;
    sh.max_num_merge_cand = parent.max_num_merge_cand;
    sh.list_mod_flag_l0 = parent.list_mod_flag_l0;
    sh.list_entry_l0 = parent.list_entry_l0.clone();
    sh.list_mod_flag_l1 = parent.list_mod_flag_l1;
    sh.list_entry_l1 = parent.list_entry_l1.clone();
    sh.pred_weight = parent.pred_weight.clone();
    sh.poc = parent.poc;
}

fn fill_tile_ids(pic: &mut Picture, sps: &Sps, pps: &Pps) {
    let cols = pps.num_tile_columns.max(1) as usize;
    let rows = pps.num_tile_rows.max(1) as usize;
    if !pps.tiles_enabled || (cols == 1 && rows == 1) {
        return;
    }
    let w = sps.pic_width_in_ctbs() as usize;
    let h = sps.pic_height_in_ctbs() as usize;
    let total = w * h;
    let (col_bounds, row_bounds) = pps.tile_bounds(sps);
    let mut col_width = vec![0usize; cols];
    let mut row_height = vec![0usize; rows];
    for i in 0..cols {
        let c0 = *col_bounds.get(i).unwrap_or(&0) as usize;
        let c1 = *col_bounds.get(i + 1).unwrap_or(&(w as u32)) as usize;
        col_width[i] = c1.saturating_sub(c0);
    }
    for i in 0..rows {
        let r0 = *row_bounds.get(i).unwrap_or(&0) as usize;
        let r1 = *row_bounds.get(i + 1).unwrap_or(&(h as u32)) as usize;
        row_height[i] = r1.saturating_sub(r0);
    }
    let mut id = 0u16;
    for ty in 0..rows {
        for tx in 0..cols {
            let x0 = *col_bounds.get(tx).unwrap_or(&0) as usize;
            let x1 = *col_bounds.get(tx + 1).unwrap_or(&(w as u32)) as usize;
            let y0 = *row_bounds.get(ty).unwrap_or(&0) as usize;
            let y1 = *row_bounds.get(ty + 1).unwrap_or(&(h as u32)) as usize;
            for y in y0..y1.min(h) {
                for x in x0..x1.min(w) {
                    let idx = y * w + x;
                    if idx < pic.tile_id.len() {
                        pic.tile_id[idx] = id;
                    }
                }
            }
            id = id.wrapping_add(1);
        }
    }
    for rs in 0..total {
        let x = rs % w;
        let y = rs / w;
        let mut tx = 0usize;
        for i in 0..cols {
            let c0 = *col_bounds.get(i).unwrap_or(&0) as usize;
            let c1 = *col_bounds.get(i + 1).unwrap_or(&(w as u32)) as usize;
            if x >= c0 && x < c1 {
                tx = i;
                break;
            }
        }
        let mut ty = 0usize;
        for i in 0..rows {
            let r0 = *row_bounds.get(i).unwrap_or(&0) as usize;
            let r1 = *row_bounds.get(i + 1).unwrap_or(&(h as u32)) as usize;
            if y >= r0 && y < r1 {
                ty = i;
                break;
            }
        }
        let mut val = 0usize;
        for i in 0..tx {
            val += row_height[ty] * col_width[i];
        }
        for i in 0..ty {
            val += w * row_height[i];
        }
        let x0 = *col_bounds.get(tx).unwrap_or(&0) as usize;
        let y0 = *row_bounds.get(ty).unwrap_or(&0) as usize;
        val += (y - y0) * col_width[tx] + (x - x0);
        if val < total {
            pic.ctb_rs_to_ts[rs] = val as u32;
            pic.ctb_ts_to_rs[val] = rs as u32;
        }
    }
}
struct RefLists {
    l0_idx: Vec<usize>,
    l1_idx: Vec<usize>,
    l0_pocs: Vec<i32>,
    l1_pocs: Vec<i32>,
    l0_lt: Vec<bool>,
    l1_lt: Vec<bool>,
}

fn build_ref_lists(
    sh: &SliceHeader,
    sps: &Sps,
    dpb: &[Picture],
    cur_poc: i32,
) -> Result<RefLists, DecodeError> {
    if sh.slice_type == 2 || sh.nal_type.is_idr() {
        return Ok(RefLists {
            l0_idx: Vec::new(),
            l1_idx: Vec::new(),
            l0_pocs: Vec::new(),
            l1_pocs: Vec::new(),
            l0_lt: Vec::new(),
            l1_lt: Vec::new(),
        });
    }
    let mut st_before = Vec::new();
    let mut st_after = Vec::new();
    let mut lt_curr = Vec::new();
    for (i, delta) in sh.rps.delta_poc_s0.iter().enumerate() {
        if sh.rps.used_by_curr_pic_s0.get(i).copied().unwrap_or(false) {
            st_before.push(cur_poc + *delta);
        }
    }
    for (i, delta) in sh.rps.delta_poc_s1.iter().enumerate() {
        if sh.rps.used_by_curr_pic_s1.get(i).copied().unwrap_or(false) {
            st_after.push(cur_poc + *delta);
        }
    }
    let max_lsb = 1i32 << sps.log2_max_poc_lsb;
    let mut prev_delta = 0i64;
    for lt in &sh.long_term {
        if !lt.used_by_curr_pic {
            continue;
        }
        let poc = if lt.delta_poc_msb_present {
            let delta = lt.delta_poc_msb_cycle as i64 + prev_delta;
            prev_delta = delta;
            lt.poc_lsb as i64 + cur_poc as i64
                - delta * max_lsb as i64
                - sh.pic_order_cnt_lsb as i64
        } else {
            dpb.iter()
                .find(|p| p.poc.rem_euclid(max_lsb) == lt.poc_lsb as i32)
                .map(|p| p.poc as i64)
                .unwrap_or(lt.poc_lsb as i64)
        };
        lt_curr.push(poc as i32);
    }
    let num_total = st_before.len() + st_after.len() + lt_curr.len();
    let active_l0 = sh.num_ref_idx_l0_active.max(1) as usize;
    let target0 = active_l0.max(num_total);
    let temp0 = make_temp_lists(&[&st_before, &st_after, &lt_curr], target0);
    let l0_pocs = apply_list_mod(
        &temp0,
        active_l0,
        sh.list_mod_flag_l0,
        &sh.list_entry_l0,
    )?;
    let l1_pocs = if sh.slice_type == 0 {
        let active_l1 = sh.num_ref_idx_l1_active.max(1) as usize;
        let target1 = active_l1.max(num_total);
        let temp1 = make_temp_lists(&[&st_after, &st_before, &lt_curr], target1);
        apply_list_mod(
            &temp1,
            active_l1,
            sh.list_mod_flag_l1,
            &sh.list_entry_l1,
        )?
    } else {
        Vec::new()
    };
    let find_idx = |poc: i32| -> Result<usize, DecodeError> {
        dpb.iter()
            .enumerate()
            .rev()
            .find(|(_, p)| p.poc == poc && p.decoded)
            .map(|(i, _)| i)
            .ok_or(DecodeError::InvalidData)
    };
    let mut l0_idx = Vec::with_capacity(l0_pocs.len());
    for &poc in &l0_pocs {
        l0_idx.push(find_idx(poc)?);
    }
    let mut l1_idx = Vec::with_capacity(l1_pocs.len());
    for &poc in &l1_pocs {
        l1_idx.push(find_idx(poc)?);
    }
    let lt_set: Vec<i32> = lt_curr.clone();
    let l0_lt = l0_pocs.iter().map(|p| lt_set.contains(p)).collect();
    let l1_lt = l1_pocs.iter().map(|p| lt_set.contains(p)).collect();
    Ok(RefLists {
        l0_idx,
        l1_idx,
        l0_pocs,
        l1_pocs,
        l0_lt,
        l1_lt,
    })
}

fn make_temp_lists(lists: &[&Vec<i32>], target: usize) -> Vec<i32> {
    let mut out = Vec::with_capacity(target);
    if target == 0 {
        return out;
    }
    let total: usize = lists.iter().map(|v| v.len()).sum();
    if total == 0 {
        return out;
    }
    while out.len() < target {
        for list in lists {
            for &poc in list.iter() {
                if out.len() >= target {
                    break;
                }
                out.push(poc);
            }
            if out.len() >= target {
                break;
            }
        }
    }
    out
}

fn apply_list_mod(
    temp: &[i32],
    active: usize,
    flag: bool,
    entries: &[u32],
) -> Result<Vec<i32>, DecodeError> {
    let mut out = Vec::with_capacity(active);
    if flag {
        if entries.len() < active {
            return Err(DecodeError::InvalidData);
        }
        for &e in entries.iter().take(active) {
            let idx = e as usize;
            let v = *temp.get(idx).ok_or(DecodeError::InvalidData)?;
            out.push(v);
        }
    } else {
        if temp.len() < active {
            return Err(DecodeError::InvalidData);
        }
        out.extend_from_slice(&temp[..active]);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const FIXTURE: &[u8] = include_bytes!("../../../../tests/fixtures/yuv420_x265_tiny_inter_8b.hevc");

    const OPEN_GOP_FIXTURE: &[u8] = include_bytes!("../../../../tests/fixtures/yuv420_x265_open_gop_8b.hevc");

    fn frame_hashes(frames: &[Frame]) -> Vec<u64> {
        let mut out = Vec::with_capacity(frames.len());
        for f in frames {
            let mut h = 0xcbf29ce484222325u64;
            let mut mix = |d: &PixelData| match d {
                PixelData::U8(v) => {
                    for &b in v {
                        h ^= b as u64;
                        h = h.wrapping_mul(0x100000001b3);
                    }
                }
                PixelData::U16(v) => {
                    for &s in v {
                        for b in s.to_le_bytes() {
                            h ^= b as u64;
                            h = h.wrapping_mul(0x100000001b3);
                        }
                    }
                }
            };
            mix(&f.y);
            mix(&f.u);
            mix(&f.v);
            out.push(h);
        }
        out
    }

    fn decode_all(nals: &[NalUnit<'_>]) -> (Decoder, Vec<Frame>) {
        let mut dec = Decoder::new();
        let mut frames = Vec::new();
        for nal in nals {
            let _ = dec.decode_nal(nal);
            while let Some(f) = dec.next_output() {
                frames.push(f);
            }
        }
        while let Some(f) = dec.flush() {
            frames.push(f);
        }
        (dec, frames)
    }

    #[test]
    fn cra_start_skips_rasl_and_matches_decoded_tail() {
        let nals = parse_annex_b(OPEN_GOP_FIXTURE);
        let (_, full) = decode_all(&nals);
        assert_eq!(full.len(), 12);
        let cra = nals.iter().position(|n| n.nal_type == NalUnitType::Cra).unwrap();
        let start: Vec<NalUnit> = nals
            .iter()
            .filter(|n| matches!(n.nal_type, NalUnitType::Vps | NalUnitType::Sps | NalUnitType::Pps))
            .chain(nals[cra..].iter())
            .cloned()
            .collect();
        let (dec, tail) = decode_all(&start);
        assert_eq!(dec.skipped_pictures(), 1);
        assert_eq!(tail.len(), 6);
        for f in &tail {
            if let PixelData::U8(y) = &f.y {
                assert!(y.iter().any(|&b| b != 0));
            }
        }
        assert_eq!(frame_hashes(&tail), frame_hashes(&full[full.len() - tail.len()..]));
    }

    #[test]
    fn parses_sequence_parameter_sets_and_slice_headers() {
        let nals = parse_annex_b(FIXTURE);
        let mut dec = Decoder::new();
        for nal in &nals {
            let _ = dec.decode_nal(nal);
        }
        assert_eq!(dec.vps_count(), 1);
        assert_eq!(dec.sps_count(), 1);
        assert_eq!(dec.pps_count(), 1);
        let sps = dec.sps.values().next().unwrap();
        assert_eq!((sps.width, sps.height), (64, 48));
        assert_eq!(sps.chroma_format_idc, 1);
        assert_eq!(sps.bit_depth_luma, 8);
        assert_eq!(sps.ctb_size(), 32);
        assert_eq!(dec.slice_count, 12);
        let slice = dec.last_slice.as_ref().unwrap();
        assert_eq!(slice.slice_type, 1);
    }

    #[test]
    fn nal_headers_are_parsed() {
        let nals = parse_annex_b(FIXTURE);
        assert!(nals.iter().any(|n| n.nal_type == NalUnitType::Vps));
        assert!(nals.iter().any(|n| n.nal_type == NalUnitType::Sps));
        assert!(nals.iter().any(|n| n.nal_type == NalUnitType::Pps));
        assert!(nals.iter().filter(|n| n.nal_type.is_vcl()).count() == 12);
    }

    fn fnv_decode(data: &[u8]) -> (usize, u64) {
        let mut dec = Decoder::new();
        let mut frames = Vec::new();
        for nal in parse_annex_b(data) {
            let _ = dec.decode_nal(&nal);
            while let Some(f) = dec.next_output() {
                frames.push(f);
            }
        }
        while let Some(f) = dec.flush() {
            frames.push(f);
        }
        let mut h = 0xcbf29ce484222325u64;
        for f in &frames {
            if let (PixelData::U8(y), PixelData::U8(u), PixelData::U8(v)) = (&f.y, &f.u, &f.v) {
                for &b in y.iter().chain(u.iter()).chain(v.iter()) {
                    h ^= b as u64;
                    h = h.wrapping_mul(0x100000001b3);
                }
            }
        }
        (frames.len(), h)
    }

    #[test]
    fn decodes_fixtures_pixel_exact() {
        let (n420, h420) = fnv_decode(FIXTURE);
        assert_eq!(n420, 12);
        assert_eq!(h420, 0x6948ce402c7dc4ea);
        let data444 = include_bytes!("../../../../tests/fixtures/yuv444_x265_intra_8b.hevc");
        let (n444, h444) = fnv_decode(data444);
        assert_eq!(n444, 1);
        assert_eq!(h444, 0xcb23e49073cf799a);
    }
}
