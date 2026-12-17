use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering};
#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
use std::sync::atomic::AtomicUsize;

use super::cabac::{Cabac, Contexts};
use super::cabac_tables::ctx;
use super::inter::motion_compensation_pu;
use super::intra::predict_intra_block;
use super::params::{Pps, Sps};
use super::picture::{Cell, Mv, MvField, Picture};
use super::residual::{
    chroma_qp, decode_residual_coding, pick_scan_order, ResidualBlock,
};
use super::sao::decode_sao_param;
use super::scan::ScanOrder;
use super::slice::SliceHeader;
use super::transform::{inverse_transform_add_i32_bounded, inverse_transform_i32_bounded};
use super::{DecodeError, Frame};

#[cfg(target_arch = "wasm32")]
use core::arch::wasm32::*;

pub const INTRA_PLANAR: u8 = 0;
pub const INTRA_DC: u8 = 1;
pub const INTRA_ANGULAR_26: u8 = 26;
pub const INTRA_ANGULAR_10: u8 = 10;
pub const INTRA_ANGULAR_34: u8 = 34;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum PartMode {
    Part2Nx2N,
    Part2NxN,
    PartNx2N,
    Part2NxnU,
    Part2NxnD,
    PartnLx2N,
    PartnRx2N,
    PartNxN,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum PredMode {
    Intra,
    Inter,
    Skip,
}

pub fn part_rects(part_mode: PartMode, cb_size: usize, out: &mut [(usize, usize, usize, usize); 4]) -> usize {
    let c = cb_size;
    match part_mode {
        PartMode::Part2Nx2N => {
            out[0] = (0, 0, c, c);
            1
        }
        PartMode::Part2NxN => {
            out[0] = (0, 0, c, c / 2);
            out[1] = (0, c / 2, c, c / 2);
            2
        }
        PartMode::PartNx2N => {
            out[0] = (0, 0, c / 2, c);
            out[1] = (c / 2, 0, c / 2, c);
            2
        }
        PartMode::Part2NxnU => {
            out[0] = (0, 0, c, c / 4);
            out[1] = (0, c / 4, c, c - c / 4);
            2
        }
        PartMode::Part2NxnD => {
            out[0] = (0, 0, c, c - c / 4);
            out[1] = (0, c - c / 4, c, c / 4);
            2
        }
        PartMode::PartnLx2N => {
            out[0] = (0, 0, c / 4, c);
            out[1] = (c / 4, 0, c - c / 4, c);
            2
        }
        PartMode::PartnRx2N => {
            out[0] = (0, 0, c - c / 4, c);
            out[1] = (c - c / 4, 0, c / 4, c);
            2
        }
        PartMode::PartNxN => {
            let h = c / 2;
            let mut k = 0usize;
            for pi in 0..2 {
                for pj in 0..2 {
                    out[k] = (pj * h, pi * h, h, h);
                    k += 1;
                }
            }
            4
        }
    }
}

fn part_idx_prunes_a1(part: PartMode, idx: u8) -> bool {
    idx == 1 && matches!(part, PartMode::PartNx2N | PartMode::PartnLx2N | PartMode::PartnRx2N)
}

fn part_idx_prunes_b1(part: PartMode, idx: u8) -> bool {
    idx == 1 && matches!(part, PartMode::Part2NxN | PartMode::Part2NxnU | PartMode::Part2NxnD)
}

fn merge_eq(a: &MvField, b: &MvField) -> bool {
    a.pred_flag == b.pred_flag && a.ref_idx == b.ref_idx && a.mv == b.mv
}

fn merge_u16_tri(v: i32) -> u32 {
    v.clamp(0, 65535) as u32
}

#[cfg(target_arch = "wasm32")]
fn add_residual_rows(coeffs: &[i32], dst: &mut [u16], stride: usize, x: usize, y: usize, size: usize, w: usize, h: usize, max: i32) {
    unsafe {
        let zero = i32x4_splat(0);
        let maxv = i32x4_splat(max);
        for yy in 0..h {
            let src = &coeffs[yy * size..yy * size + w];
            let row = &mut dst[(y + yy) * stride + x..(y + yy) * stride + x + w];
            let mut xx = 0usize;
            while xx + 8 <= w {
                let dv = v128_load(row.as_ptr().add(xx) as *const v128);
                let d0 = i32x4_extend_low_u16x8(dv);
                let d1 = i32x4_extend_high_u16x8(dv);
                let c0 = v128_load(src.as_ptr().add(xx) as *const v128);
                let c1 = v128_load(src.as_ptr().add(xx + 4) as *const v128);
                let s0 = i32x4_min(i32x4_max(i32x4_add(d0, c0), zero), maxv);
                let s1 = i32x4_min(i32x4_max(i32x4_add(d1, c1), zero), maxv);
                let packed = i16x8_narrow_i32x4(s0, s1);
                v128_store(row.as_mut_ptr().add(xx) as *mut v128, packed);
                xx += 8;
            }
            while xx < w {
                let v = row[xx] as i32 + src[xx];
                row[xx] = v.clamp(0, max) as u16;
                xx += 1;
            }
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn add_residual_rows(coeffs: &[i32], dst: &mut [u16], stride: usize, x: usize, y: usize, size: usize, w: usize, h: usize, max: i32) {
    for yy in 0..h {
        for xx in 0..w {
            let idx = (y + yy) * stride + x + xx;
            let v = dst[idx] as i32 + coeffs[yy * size + xx];
            dst[idx] = v.clamp(0, max) as u16;
        }
    }
}

struct SliceDecoder<'a> {
    sps: &'a Sps,
    pps: &'a Pps,
    sh: &'a SliceHeader,
    cabac: Cabac<'a>,
    ctxs: Contexts,
    pic: &'a mut Picture,
    refs_l0: &'a [Option<&'a Picture>],
    refs_l1: &'a [Option<&'a Picture>],
    ref_pocs: [&'a [i32]; 2],
    ref_is_lt: [&'a [bool]; 2],
    collocated: Option<&'a Picture>,
    collocated_from_l0: bool,
    collocated_ref_idx: u32,
    poc: i32,
    recorded_slice_addr: i32,
    weighted: bool,
    epb_positions: &'a [u32],
    wpp_saved: HashMap<(u16, usize), Contexts>,
    qpy_pred: i32,
    last_qp_y: i32,
    is_cu_qp_delta_coded: bool,
    last_cu_qp_delta: i32,
    first_qp_group: bool,
    cu_qp_offset_cb: i32,
    cu_qp_offset_cr: i32,
    is_cu_chroma_qp_offset_coded: bool,
    cu_origin: (usize, usize),
    cu_single_pu: bool,
    max_trafo_depth_cur: u32,
    pred_mode_cur: PredMode,
    intra_split_cur: bool,
    inter_split_cur: bool,
    tq_bypass_cur: bool,
    mc_ring0: [i32; 512],
    mc_ring1: [i32; 512],
    scratch: [i32; 5 * 1024],
}

impl<'a> SliceDecoder<'a> {
    #[allow(clippy::too_many_arguments)]
    fn new(
        sps: &'a Sps,
        pps: &'a Pps,
        sh: &'a SliceHeader,
        cabac: Cabac<'a>,
        ctxs: Contexts,
        pic: &'a mut Picture,
        refs_l0: &'a [Option<&'a Picture>],
        refs_l1: &'a [Option<&'a Picture>],
        ref_pocs: [&'a [i32]; 2],
        ref_is_lt: [&'a [bool]; 2],
        collocated: Option<&'a Picture>,
        poc: i32,
        recorded_slice_addr: i32,
        weighted: bool,
        epb_positions: &'a [u32],
    ) -> Self {
        Self {
            sps,
            pps,
            sh,
            cabac,
            ctxs,
            pic,
            refs_l0,
            refs_l1,
            ref_pocs,
            ref_is_lt,
            collocated,
            collocated_from_l0: sh.collocated_from_l0,
            collocated_ref_idx: sh.collocated_ref_idx,
            poc,
            recorded_slice_addr,
            weighted,
            epb_positions,
            wpp_saved: HashMap::new(),
            qpy_pred: sh.slice_qp_y,
            last_qp_y: sh.slice_qp_y,
            is_cu_qp_delta_coded: false,
            last_cu_qp_delta: 0,
            first_qp_group: true,
            cu_qp_offset_cb: 0,
            cu_qp_offset_cr: 0,
            is_cu_chroma_qp_offset_coded: false,
            cu_origin: (0, 0),
            cu_single_pu: true,
            max_trafo_depth_cur: 0,
            pred_mode_cur: PredMode::Intra,
            intra_split_cur: false,
            inter_split_cur: false,
            tq_bypass_cur: false,
            mc_ring0: [0i32; 512],
            mc_ring1: [0i32; 512],
            scratch: [0i32; 5 * 1024],
        }
    }

    fn bin(&mut self, idx: usize) -> u32 {
        self.cabac.decode_bin(&mut self.ctxs.state[idx])
    }

    fn bypass(&mut self) -> u32 {
        self.cabac.bypass()
    }

    fn bypass_bits(&mut self, n: u32) -> u32 {
        self.cabac.bypass_bits(n)
    }

    fn ctb_size(&self) -> usize {
        1usize << self.sps.ctb_log2_size()
    }

    fn min_cb_size(&self) -> usize {
        1usize << self.sps.log2_min_cb_size
    }

    fn sub_w_shift(&self) -> usize {
        match self.sps.chroma_format_idc {
            1 | 2 => 1,
            _ => 0,
        }
    }

    fn sub_h_shift(&self) -> usize {
        match self.sps.chroma_format_idc {
            1 => 1,
            _ => 0,
        }
    }

    fn neighbour_available(&self, x0: usize, y0: usize, xn: i64, yn: i64) -> bool {
        if xn < 0 || yn < 0 || xn >= self.pic.width as i64 || yn >= self.pic.height as i64 {
            return false;
        }
        let log2_ctb = self.sps.ctb_log2_size() as usize;
        let ctb = 1usize << log2_ctb;
        let w_ctbs = (self.pic.width + ctb - 1) / ctb;
        let cx = x0 / ctb;
        let cy = y0 / ctb;
        let nx = xn as usize / ctb;
        let ny = yn as usize / ctb;
        if cx == nx && cy == ny {
            return true;
        }
        if ny * w_ctbs + nx >= self.pic.slice_addr.len() {
            return false;
        }
        let cur = cy * w_ctbs + cx;
        let nb = ny * w_ctbs + nx;
        let cur_sa = self.pic.slice_addr.get(cur).copied().unwrap_or(-1);
        let nb_sa = self.pic.slice_addr.get(nb).copied().unwrap_or(-1);
        nb_sa >= 0
            && nb_sa == cur_sa
            && self.pic.tile_id.get(nb) == self.pic.tile_id.get(cur)
    }

    fn spatial_cand_available(&self, x0: usize, y0: usize, xn: i32, yn: i32) -> bool {
        if xn < 0 || yn < 0 || xn as usize >= self.pic.width || yn as usize >= self.pic.height {
            return false;
        }
        if !self.neighbour_available(x0, y0, xn as i64, yn as i64) {
            return false;
        }
        self.pic.mv_at(xn as usize, yn as usize).pred_flag != 0
    }

    fn same_mer(&self, xn: i32, yn: i32, x0: i32, y0: i32) -> bool {
        let pl = self.pps.log2_parallel_merge_level();
        if pl >= 32 {
            return false;
        }
        (xn >> pl) == (x0 >> pl) && (yn >> pl) == (y0 >> pl)
    }

    fn get_qpy_pred(&mut self, x_base: usize, y_base: usize) -> i32 {
        let ctb_log2 = self.sps.ctb_log2_size() as usize;
        let min_cb_log2 = self.sps.log2_min_cb_size as usize;
        let diff = self.pps.diff_cu_qp_delta_depth as usize;
        let min_qp_log2 = ctb_log2.saturating_sub(diff);
        let ctb_mask = (1usize << ctb_log2) - 1;
        let min_qp_mask = (1usize << min_qp_log2) - 1;
        let x_qg = x_base & !min_qp_mask;
        let y_qg = y_base & !min_qp_mask;
        let x_cb = x_qg >> min_cb_log2;
        let y_cb = y_qg >> min_cb_log2;
        let available_a = x_cb > 0 && (x_base & ctb_mask) != 0 && (x_qg & ctb_mask) != 0;
        let available_b = y_cb > 0 && (y_base & ctb_mask) != 0 && (y_qg & ctb_mask) != 0;
        let fallback = if self.first_qp_group || (x_qg == 0 && y_qg == 0) {
            self.first_qp_group = !self.is_cu_qp_delta_coded;
            self.sh.slice_qp_y
        } else {
            self.qpy_pred
        };
        let min_cb = 1usize << min_cb_log2;
        let qpy_a = if !available_a {
            fallback
        } else {
            self.pic.cell((x_cb - 1) * min_cb, y_cb * min_cb).qp_y as i32
        };
        let qpy_b = if !available_b {
            fallback
        } else {
            self.pic.cell(x_cb * min_cb, (y_cb - 1) * min_cb).qp_y as i32
        };
        (qpy_a + qpy_b + 1) >> 1
    }

    fn set_qpy(&mut self, x_base: usize, y_base: usize) {
        let qp_pred = self.get_qpy_pred(x_base, y_base);
        let delta = self.last_cu_qp_delta;
        if delta != 0 {
            let off = 6 * (self.sps.bit_depth_luma as i32 - 8);
            let period = 52 + off;
            self.last_qp_y = ((qp_pred + delta + 52 + 2 * off).rem_euclid(period)) - off;
        } else {
            self.last_qp_y = qp_pred;
        }
    }

    fn maybe_save_qpy_pred(&mut self, x0: usize, y0: usize, log2_cb_size: u8) {
        if !self.pps.cu_qp_delta_enabled {
            return;
        }
        let ctb_log2 = self.sps.ctb_log2_size() as usize;
        let diff = self.pps.diff_cu_qp_delta_depth as usize;
        let min_qp_log2 = ctb_log2.saturating_sub(diff);
        let mask = (1usize << min_qp_log2) - 1;
        let cb_size = 1usize << log2_cb_size;
        if ((x0 + cb_size) & mask) == 0 && ((y0 + cb_size) & mask) == 0 {
            self.qpy_pred = self.last_qp_y;
        }
    }


    fn pair_bs(&self, c1: &Cell, c2: &Cell, m1: MvField, m2: MvField, transform_edge: bool) -> u8 {
        if c1.mode == 1 || c2.mode == 1 {
            2
        } else if transform_edge && (c1.cbf_luma || c2.cbf_luma) {
            1
        } else {
            super::filters::inter_bs(&m1, &m2, &self.pic.ref_pocs)
        }
    }

    fn mark_intra_tu_boundaries(&mut self, x0: usize, y0: usize, log2_size: u8) {
        if self.sh.deblocking_disabled {
            return;
        }
        let size = 1usize << log2_size;
        let cw = self.pic.cell_w;
        let ch = self.pic.cell_h;
        let width = self.pic.width;
        let height = self.pic.height;
        if y0 > 0 {
            let yy = y0 >> 2;
            if yy < ch {
                let xs = x0 >> 2;
                let xe = ((x0 + size) >> 2).min(cw);
                for xx in xs..xe {
                    if xx * 4 < width {
                        self.pic.bs_h[yy * cw + xx] = 2;
                    }
                }
            }
        }
        if x0 > 0 {
            let xx = x0 >> 2;
            if xx < cw {
                let ys = y0 >> 2;
                let ye = ((y0 + size) >> 2).min(ch);
                for yy in ys..ye {
                    if yy * 4 < height {
                        self.pic.bs_v[yy * cw + xx] = 2;
                    }
                }
            }
        }
    }

    fn set_bs_at_max(&mut self, x: usize, y: usize, vertical: bool, bs: u8) {
        let cx = x >> 2;
        let cy = y >> 2;
        if cx >= self.pic.cell_w || cy >= self.pic.cell_h {
            return;
        }
        let idx = cy * self.pic.cell_w + cx;
        if vertical {
            if bs > self.pic.bs_v[idx] {
                self.pic.bs_v[idx] = bs;
            }
        } else if bs > self.pic.bs_h[idx] {
            self.pic.bs_h[idx] = bs;
        }
    }

    fn bs_between(&self, px: usize, py: usize, qx: usize, qy: usize, transform_edge: bool) -> u8 {
        let c1 = *self.pic.cell(px, py);
        let c2 = *self.pic.cell(qx, qy);
        let m1 = self.pic.mv_at(px, py);
        let m2 = self.pic.mv_at(qx, qy);
        self.pair_bs(&c1, &c2, m1, m2, transform_edge)
    }

    fn compute_inter_deblock_bs(&mut self, x0: usize, y0: usize, log2_size: u8) {
        if self.sh.deblocking_disabled {
            return;
        }
        let size = 1usize << log2_size;
        if y0 > 0 && (y0 & 7) == 0 {
            let mut i = 0usize;
            while i < size {
                let x = x0 + i;
                if x < self.pic.width && y0 < self.pic.height {
                    let bs = self.bs_between(x, y0 - 1, x, y0, true);
                    self.set_bs_at_max(x, y0, false, bs);
                }
                i += 4;
            }
        }
        if x0 > 0 && (x0 & 7) == 0 {
            let mut i = 0usize;
            while i < size {
                let y = y0 + i;
                if x0 < self.pic.width && y < self.pic.height {
                    let bs = self.bs_between(x0 - 1, y, x0, y, true);
                    self.set_bs_at_max(x0, y, true, bs);
                }
                i += 4;
            }
        }
    }

    fn compute_inter_pu_bs(&mut self, x0: usize, y0: usize, log2_cb_size: u8, part_mode: PartMode) {
        if self.sh.deblocking_disabled {
            return;
        }
        let size = 1usize << log2_cb_size;
        let half = size >> 1;
        let quarter = size >> 2;
        let mut vx = [0usize; 2];
        let mut nv = 0usize;
        let mut hy = [0usize; 2];
        let mut nh = 0usize;
        match part_mode {
            PartMode::Part2Nx2N => {}
            PartMode::PartNx2N => {
                vx[0] = x0 + half;
                nv = 1;
            }
            PartMode::PartnLx2N => {
                vx[0] = x0 + quarter;
                nv = 1;
            }
            PartMode::PartnRx2N => {
                vx[0] = x0 + size - quarter;
                nv = 1;
            }
            PartMode::Part2NxN => {
                hy[0] = y0 + half;
                nh = 1;
            }
            PartMode::Part2NxnU => {
                hy[0] = y0 + quarter;
                nh = 1;
            }
            PartMode::Part2NxnD => {
                hy[0] = y0 + size - quarter;
                nh = 1;
            }
            PartMode::PartNxN => {
                vx[0] = x0 + half;
                nv = 1;
                hy[0] = y0 + half;
                nh = 1;
            }
        }
        for &x in vx.iter().take(nv) {
            if x > 0 && (x & 7) == 0 && x < self.pic.width {
                let mut y = y0;
                while y < y0 + size && y < self.pic.height {
                    let bs = self.bs_between(x - 1, y, x, y, false);
                    self.set_bs_at_max(x, y, true, bs);
                    y += 4;
                }
            }
        }
        for &y in hy.iter().take(nh) {
            if y > 0 && (y & 7) == 0 && y < self.pic.height {
                let mut x = x0;
                while x < x0 + size && x < self.pic.width {
                    let bs = self.bs_between(x, y - 1, x, y, false);
                    self.set_bs_at_max(x, y, false, bs);
                    x += 4;
                }
            }
        }
    }

    fn finish_coding_unit(&mut self, x0: usize, y0: usize, log2_cb_size: u8) {
        if self.pps.cu_qp_delta_enabled && !self.is_cu_qp_delta_coded {
            self.last_cu_qp_delta = 0;
            self.set_qpy(x0, y0);
        }
        let qp = self.last_qp_y.clamp(-i8::MAX as i32, i8::MAX as i32) as i8;
        let size = 1usize << log2_cb_size;
        self.pic.set_cell_rect(x0, y0, size, size, |c| c.qp_y = qp);
        self.maybe_save_qpy_pred(x0, y0, log2_cb_size);
    }

    fn decode_skip_flag(&mut self, x0: usize, y0: usize, log2_cb_size: u8) -> bool {
        let mut inc = 0usize;
        if x0 > 0 && self.neighbour_available(x0, y0, x0 as i64 - 1, y0 as i64) {
            if self.pic.cell(x0 - 1, y0).skipped {
                inc += 1;
            }
        }
        if y0 > 0 && self.neighbour_available(x0, y0, x0 as i64, y0 as i64 - 1) {
            if self.pic.cell(x0, y0 - 1).skipped {
                inc += 1;
            }
        }
        let skip = self.bin(ctx::SKIP_FLAG + inc) != 0;
        let size = 1usize << log2_cb_size;
        self.pic.set_cell_rect(x0, y0, size, size, |c| c.skipped = skip);
        skip
    }

    fn decode_split_cu_flag(&mut self, x0: usize, y0: usize, cb_depth: u8) -> bool {
        let depth_left = if x0 > 0 && self.neighbour_available(x0, y0, x0 as i64 - 1, y0 as i64) {
            self.pic.cell(x0 - 1, y0).ct_depth
        } else {
            0
        };
        let depth_top = if y0 > 0 && self.neighbour_available(x0, y0, x0 as i64, y0 as i64 - 1) {
            self.pic.cell(x0, y0 - 1).ct_depth
        } else {
            0
        };
        let mut inc = 0usize;
        if depth_left > cb_depth {
            inc += 1;
        }
        if depth_top > cb_depth {
            inc += 1;
        }
        self.bin(ctx::SPLIT_CODING_UNIT_FLAG + inc) != 0
    }

    fn decode_part_mode(&mut self, log2_cb_size: u8, pred_mode: PredMode) -> PartMode {
        if self.bin(ctx::PART_MODE) != 0 {
            return PartMode::Part2Nx2N;
        }
        let min_log2 = self.sps.log2_min_cb_size;
        if log2_cb_size == min_log2 {
            if pred_mode == PredMode::Intra {
                return PartMode::PartNxN;
            }
            if self.bin(ctx::PART_MODE + 1) != 0 {
                return PartMode::Part2NxN;
            }
            if log2_cb_size == 3 {
                return PartMode::PartNx2N;
            }
            if self.bin(ctx::PART_MODE + 2) != 0 {
                return PartMode::PartNx2N;
            }
            return PartMode::PartNxN;
        }
        if !self.sps.amp_enabled {
            if self.bin(ctx::PART_MODE + 1) != 0 {
                return PartMode::Part2NxN;
            }
            return PartMode::PartNx2N;
        }
        if self.bin(ctx::PART_MODE + 1) != 0 {
            if self.bin(ctx::PART_MODE + 3) != 0 {
                return PartMode::Part2NxN;
            }
            if self.bypass() != 0 {
                return PartMode::Part2NxnD;
            }
            return PartMode::Part2NxnU;
        }
        if self.bin(ctx::PART_MODE + 3) != 0 {
            return PartMode::PartNx2N;
        }
        if self.bypass() != 0 {
            return PartMode::PartnRx2N;
        }
        PartMode::PartnLx2N
    }

    fn compute_luma_intra_mode(&self, x0: usize, y0: usize, prev_flag: bool, mpm_idx: u8, rem: u8) -> u8 {
        let ctb_log2 = self.sps.ctb_log2_size() as usize;
        let ctb = 1usize << ctb_log2;
        let y_ctb = (y0 / ctb) * ctb;
        let mut cand_up = if y0 > 0
            && self.neighbour_available(x0, y0, x0 as i64, y0 as i64 - 1)
        {
            self.pic.cell(x0, y0 - 1).intra_luma
        } else {
            INTRA_DC
        };
        let cand_left = if x0 > 0
            && self.neighbour_available(x0, y0, x0 as i64 - 1, y0 as i64)
        {
            self.pic.cell(x0 - 1, y0).intra_luma
        } else {
            INTRA_DC
        };
        if (y0 as i64 - 1) < y_ctb as i64 {
            cand_up = INTRA_DC;
        }
        let mut candidate = [0u8; 3];
        if cand_left == cand_up {
            if cand_left < 2 {
                candidate = [INTRA_PLANAR, INTRA_DC, INTRA_ANGULAR_26];
            } else {
                candidate[0] = cand_left;
                candidate[1] = 2 + (((cand_left as i32 - 2 - 1 + 32) & 31) as u8);
                candidate[2] = 2 + (((cand_left as i32 - 2 + 1) & 31) as u8);
            }
        } else {
            candidate[0] = cand_left;
            candidate[1] = cand_up;
            if candidate[0] != INTRA_PLANAR && candidate[1] != INTRA_PLANAR {
                candidate[2] = INTRA_PLANAR;
            } else if candidate[0] != INTRA_DC && candidate[1] != INTRA_DC {
                candidate[2] = INTRA_DC;
            } else {
                candidate[2] = INTRA_ANGULAR_26;
            }
        }
        if prev_flag {
            candidate[mpm_idx as usize]
        } else {
            if candidate[0] > candidate[1] {
                candidate.swap(0, 1);
            }
            if candidate[0] > candidate[2] {
                candidate.swap(0, 2);
            }
            if candidate[1] > candidate[2] {
                candidate.swap(1, 2);
            }
            let mut mode = rem;
            for &c in &candidate {
                if mode >= c {
                    mode += 1;
                }
            }
            mode
        }
    }

    fn decode_chroma_mode(&mut self, luma_mode: u8) -> u8 {
        let mode_idx = if self.bin(ctx::INTRA_CHROMA_PRED_MODE) == 0 {
            luma_mode
        } else {
            let hi = self.bypass();
            let lo = self.bypass();
            let idx = (hi << 1) | lo;
            const TABLE: [u8; 4] = [INTRA_PLANAR, INTRA_ANGULAR_26, INTRA_ANGULAR_10, INTRA_DC];
            let mapped = TABLE[idx as usize];
            if luma_mode == mapped { INTRA_ANGULAR_34 } else { mapped }
        };
        if self.sps.chroma_format_idc == 2 {
            const TABLE_8_3: [u8; 35] = [
                0, 1, 2, 2, 2, 2, 3, 5, 7, 8, 10, 12, 13, 15, 17, 18,
                19, 20, 21, 22, 23, 23, 24, 24, 25, 25, 26, 27, 27, 28,
                28, 29, 29, 30, 31,
            ];
            TABLE_8_3[mode_idx.min(34) as usize]
        } else {
            mode_idx
        }
    }

    fn decode_intra_mode_signaling(&mut self, x0: usize, y0: usize, log2_cb_size: u8, part_mode: PartMode) {
        let split = part_mode == PartMode::PartNxN;
        let cb_size = 1usize << log2_cb_size;
        let pb_size = if split { cb_size / 2 } else { cb_size };
        let side = if split { 2usize } else { 1usize };
        let n_pus = side * side;
        let mut prev_flags = [false; 4];
        for f in prev_flags.iter_mut().take(n_pus) {
            *f = self.bin(ctx::PREV_INTRA_LUMA_PRED_FLAG) != 0;
        }
        let mut modes = [INTRA_DC; 4];
        for k in 0..n_pus {
            let (mpm_idx, rem) = if prev_flags[k] {
                let mut i = 0u8;
                while i < 2 && self.bypass() != 0 {
                    i += 1;
                }
                (i, 0u8)
            } else {
                (0u8, self.bypass_bits(5) as u8)
            };
            let pj = (k % side) as usize;
            let pi = (k / side) as usize;
            let pu_x = x0 + pb_size * pj;
            let pu_y = y0 + pb_size * pi;
            let mode = self.compute_luma_intra_mode(pu_x, pu_y, prev_flags[k], mpm_idx, rem);
            modes[k] = mode;
            self.pic.set_cell_rect(pu_x, pu_y, pb_size, pb_size, |c| c.intra_luma = mode);
        }
        let n_chroma = if self.sps.chroma_array_type() == 3 && split { n_pus } else { 1 };
        let mut chroma_modes = [INTRA_DC; 4];
        for k in 0..n_chroma {
            chroma_modes[k] = self.decode_chroma_mode(modes[k]);
        }
        if n_chroma == 1 {
            let mode = chroma_modes[0];
            self.pic.set_cell_rect(x0, y0, cb_size, cb_size, |c| c.intra_chroma = mode);
        } else {
            for k in 0..n_pus {
                let pj = (k % side) as usize;
                let pi = (k / side) as usize;
                let pu_x = x0 + pb_size * pj;
                let pu_y = y0 + pb_size * pi;
                let mode = chroma_modes[k];
                self.pic.set_cell_rect(pu_x, pu_y, pb_size, pb_size, |c| c.intra_chroma = mode);
            }
        }
    }

    fn temporal_luma_motion_vector(
        &self,
        x0: usize,
        y0: usize,
        w: usize,
        h: usize,
        ref_idx_lx: i8,
        x: usize,
    ) -> Option<Mv> {
        let col = self.collocated?;
        if col.mv.is_empty() {
            return None;
        }
        let log2_ctb = self.sps.ctb_log2_size() as usize;
        let pic_w = self.pic.width as i32;
        let pic_h = self.pic.height as i32;
        let x0i = x0 as i32;
        let y0i = y0 as i32;
        let wi = w as i32;
        let hi = h as i32;
        let xbr = x0i + wi;
        let ybr = y0i + hi;
        let mut result = None;
        let ctb_size = 1i32 << log2_ctb;
        let try_pos = |xc: usize, yc: usize, this: &Self| -> Option<Mv> {
            if xc >= col.width || yc >= col.height {
                return None;
            }
            let temp_col = col.mv_at(xc, yc);
            this.derive_temporal_colocated_mvs(&temp_col, ref_idx_lx, x, col)
        };
        if (y0i / ctb_size) == (ybr / ctb_size) && ybr < pic_h && xbr < pic_w {
            let xc = ((xbr & !15).max(0)) as usize;
            let yc = ((ybr & !15).max(0)) as usize;
            result = try_pos(xc, yc, self);
        }
        if result.is_none() {
            let xc = (((x0i + wi / 2) & !15).max(0)) as usize;
            let yc = (((y0i + hi / 2) & !15).max(0)) as usize;
            result = try_pos(xc, yc, self);
        }
        result
    }

    fn derive_temporal_colocated_mvs(
        &self,
        temp_col: &MvField,
        ref_idx_lx: i8,
        x: usize,
        col_pic: &Picture,
    ) -> Option<Mv> {
        if temp_col.pred_flag == 0 {
            return None;
        }
        let ri = usize::try_from(ref_idx_lx).ok()?;
        let curr_ref_poc = *self.ref_pocs[x].get(ri)?;
        let curr_ref_lt = self.ref_is_lt[x].get(ri).copied().unwrap_or(false);
        let select = |list: usize, v: &MvField| -> Option<Mv> {
            if v.pred_flag & (1 << list) == 0 {
                return None;
            }
            let idx = v.ref_idx[list];
            if idx < 0 {
                return None;
            }
            let col_ref_poc = *col_pic.ref_pocs[list].get(idx as usize)?;
            let col_ref_lt = col_pic.ref_is_lt[list].get(idx as usize).copied().unwrap_or(false);
            if col_ref_lt != curr_ref_lt {
                return None;
            }
            let col_diff = col_pic.poc.saturating_sub(col_ref_poc);
            let cur_diff = self.poc.saturating_sub(curr_ref_poc);
            if curr_ref_lt || col_diff == cur_diff || col_diff == 0 {
                Some(v.mv[list])
            } else {
                Some(scale_mv(v.mv[list], col_diff, cur_diff))
            }
        };
        if temp_col.pred_flag & 1 == 0 {
            return select(1, temp_col);
        }
        if temp_col.pred_flag == 1 {
            return select(0, temp_col);
        }
        let mut diff_count = 0;
        for list in 0..2 {
            for &p in self.ref_pocs[list] {
                if p > self.poc {
                    diff_count += 1;
                    break;
                }
            }
        }
        if diff_count == 0 {
            select(x, temp_col)
        } else if self.collocated_from_l0 {
            select(1, temp_col)
        } else {
            select(0, temp_col)
        }
    }

    fn build_merge_candidates(
        &self,
        x0: usize,
        y0: usize,
        w: usize,
        h: usize,
        part_mode: PartMode,
        part_idx: u8,
        single_mcl: bool,
        out: &mut [MvField; 8],
    ) -> usize {
        let max_cand = (self.sh.max_num_merge_cand as usize).min(out.len());
        let mut count = 0usize;
        let x0i = x0 as i32;
        let y0i = y0 as i32;
        let wi = w as i32;
        let hi = h as i32;
        let a1 = (x0i - 1, y0i + hi - 1);
        let b1 = (x0i + wi - 1, y0i - 1);
        let b0 = (x0i + wi, y0i - 1);
        let a0 = (x0i - 1, y0i + hi);
        let b2 = (x0i - 1, y0i - 1);
        let mvf = |p: (i32, i32)| -> MvField {
            self.pic.mv_at(p.0 as usize, p.1 as usize)
        };
        let avail_a1 = if (!single_mcl && part_idx_prunes_a1(part_mode, part_idx))
            || self.same_mer(a1.0, a1.1, x0i, y0i)
        {
            false
        } else {
            self.spatial_cand_available(x0, y0, a1.0, a1.1)
        };
        if avail_a1 {
            out[count] = mvf(a1);
            count += 1;
            if count >= max_cand {
                return count;
            }
        }
        let avail_b1 = if (!single_mcl && part_idx_prunes_b1(part_mode, part_idx))
            || self.same_mer(b1.0, b1.1, x0i, y0i)
        {
            false
        } else {
            self.spatial_cand_available(x0, y0, b1.0, b1.1)
        };
        if avail_b1 && !(avail_a1 && merge_eq(&mvf(b1), &mvf(a1))) {
            out[count] = mvf(b1);
            count += 1;
            if count >= max_cand {
                return count;
            }
        }
        let avail_b0 = self.spatial_cand_available(x0, y0, b0.0, b0.1)
            && b0.0 < self.pic.width as i32
            && !self.same_mer(b0.0, b0.1, x0i, y0i)
            && !(avail_b1 && merge_eq(&mvf(b0), &mvf(b1)));
        if avail_b0 {
            out[count] = mvf(b0);
            count += 1;
            if count >= max_cand {
                return count;
            }
        }
        let avail_a0 = self.spatial_cand_available(x0, y0, a0.0, a0.1)
            && a0.1 < self.pic.height as i32
            && !self.same_mer(a0.0, a0.1, x0i, y0i)
            && !(avail_a1 && merge_eq(&mvf(a0), &mvf(a1)));
        if avail_a0 {
            out[count] = mvf(a0);
            count += 1;
            if count >= max_cand {
                return count;
            }
        }
        if count < 4 {
            let avail_b2 = self.spatial_cand_available(x0, y0, b2.0, b2.1)
                && !self.same_mer(b2.0, b2.1, x0i, y0i)
                && !(avail_a1 && merge_eq(&mvf(b2), &mvf(a1)))
                && !(avail_b1 && merge_eq(&mvf(b2), &mvf(b1)));
            if avail_b2 {
                out[count] = mvf(b2);
            count += 1;
                if count >= max_cand {
                    return count;
                }
            }
        }
        if self.sh.slice_temporal_mvp_enabled && count < max_cand {
            let mv_l0 = self.temporal_luma_motion_vector(x0, y0, w, h, 0, 0);
            let mv_l1 = if self.sh.slice_type == 0 {
                self.temporal_luma_motion_vector(x0, y0, w, h, 0, 1)
            } else {
                None
            };
            if mv_l0.is_some() || mv_l1.is_some() {
                let mut f = MvField::default();
                if let Some(mv) = mv_l0 {
                    f.pred_flag |= 1;
                    f.ref_idx[0] = 0;
                    f.mv[0] = mv;
                }
                if let Some(mv) = mv_l1 {
                    f.pred_flag |= 2;
                    f.ref_idx[1] = 0;
                    f.mv[1] = mv;
                }
                out[count] = f;
            count += 1;
                if count >= max_cand {
                    return count;
                }
            }
        }
        let nb_orig = count;
        if self.sh.slice_type == 0 && nb_orig > 1 && nb_orig < max_cand {
            const PAIRS: [[usize; 2]; 12] = [
                [0, 1], [1, 0], [0, 2], [2, 0], [1, 2], [2, 1],
                [0, 3], [3, 0], [1, 3], [3, 1], [2, 3], [3, 2],
            ];
            let max_comb = (nb_orig * (nb_orig - 1)).min(12);
            for pair in PAIRS.iter().take(max_comb) {
                if count >= max_cand {
                    break;
                }
                let l0 = out[pair[0]];
                let l1 = out[pair[1]];
                if l0.pred_flag & 1 != 0 && l1.pred_flag & 2 != 0 {
                    let p0 = self.ref_pocs[0].get(l0.ref_idx[0] as usize).copied();
                    let p1 = self.ref_pocs[1].get(l1.ref_idx[1] as usize).copied();
                    if p0 != p1 || l0.mv[0] != l1.mv[1] {
                        out[count] = MvField {
                            pred_flag: 3,
                            ref_idx: [l0.ref_idx[0], l1.ref_idx[1]],
                            mv: [l0.mv[0], l1.mv[1]],
                        };
            count += 1;
                    }
                }
            }
        }
        let mut zero_idx = 0u32;
        while count < max_cand {
            if self.sh.slice_type == 0 {
                let ref0 = if zero_idx < self.sh.num_ref_idx_l0_active { zero_idx as i8 } else { 0 };
                let ref1 = if zero_idx < self.sh.num_ref_idx_l1_active { zero_idx as i8 } else { 0 };
                out[count] = MvField {
                    pred_flag: 3,
                    ref_idx: [ref0, ref1],
                    mv: [Mv::default(); 2],
                };
                count += 1;
            } else {
                let ref0 = if zero_idx < self.sh.num_ref_idx_l0_active { zero_idx as i8 } else { 0 };
                out[count] = MvField {
                    pred_flag: 1,
                    ref_idx: [ref0, -1],
                    mv: [Mv::default(); 2],
                };
                count += 1;
            }
            zero_idx += 1;
        }
        count
    }

    fn amvp_same_ref_mv(
        &self,
        x0: usize,
        y0: usize,
        xn: i32,
        yn: i32,
        pred_flag_idx: usize,
        ref_idx_curr: usize,
        ref_idx: i8,
    ) -> Option<Mv> {
        if !self.spatial_cand_available(x0, y0, xn, yn) {
            return None;
        }
        let mvf = self.pic.mv_at(xn as usize, yn as usize);
        if mvf.pred_flag & (1 << pred_flag_idx) == 0 {
            return None;
        }
        let nri = mvf.ref_idx[pred_flag_idx];
        if nri < 0 {
            return None;
        }
        let neighbor_poc = *self.ref_pocs[pred_flag_idx].get(nri as usize)?;
        let curr_poc = *self.ref_pocs[ref_idx_curr].get(ref_idx as usize)?;
        if neighbor_poc == curr_poc {
            Some(mvf.mv[pred_flag_idx])
        } else {
            None
        }
    }

    fn amvp_scaled_ref_mv(
        &self,
        x0: usize,
        y0: usize,
        xn: i32,
        yn: i32,
        pred_flag_idx: usize,
        ref_idx_curr: usize,
        ref_idx: i8,
    ) -> Option<Mv> {
        if !self.spatial_cand_available(x0, y0, xn, yn) {
            return None;
        }
        let mvf = self.pic.mv_at(xn as usize, yn as usize);
        if mvf.pred_flag & (1 << pred_flag_idx) == 0 {
            return None;
        }
        let nri = mvf.ref_idx[pred_flag_idx] as usize;
        let neighbor_ref_poc = *self.ref_pocs[pred_flag_idx].get(nri)?;
        let curr_ref_poc = *self.ref_pocs[ref_idx_curr].get(ref_idx as usize)?;
        let n_lt = self.ref_is_lt[pred_flag_idx].get(nri).copied().unwrap_or(false);
        let c_lt = self.ref_is_lt[ref_idx_curr].get(ref_idx as usize).copied().unwrap_or(false);
        if n_lt != c_lt {
            return None;
        }
        if c_lt || neighbor_ref_poc == curr_ref_poc {
            Some(mvf.mv[pred_flag_idx])
        } else {
            let td = self.poc.saturating_sub(neighbor_ref_poc);
            let tb = self.poc.saturating_sub(curr_ref_poc);
            Some(scale_mv(mvf.mv[pred_flag_idx], td, tb))
        }
    }

    fn amvp_group(
        &self,
        x0: usize,
        y0: usize,
        positions: &[(i32, i32)],
        list_idx: usize,
        ref_idx: i8,
        same_ref_only: bool,
    ) -> (Option<Mv>, bool) {
        let other = 1 - list_idx;
        for &(xn, yn) in positions {
            if let Some(mv) = self.amvp_same_ref_mv(x0, y0, xn, yn, list_idx, list_idx, ref_idx) {
                return (Some(mv), true);
            }
            if let Some(mv) = self.amvp_same_ref_mv(x0, y0, xn, yn, other, list_idx, ref_idx) {
                return (Some(mv), true);
            }
        }
        if same_ref_only {
            return (None, false);
        }
        for &(xn, yn) in positions {
            if let Some(mv) = self.amvp_scaled_ref_mv(x0, y0, xn, yn, list_idx, list_idx, ref_idx) {
                return (Some(mv), true);
            }
            if let Some(mv) = self.amvp_scaled_ref_mv(x0, y0, xn, yn, other, list_idx, ref_idx) {
                return (Some(mv), true);
            }
        }
        (None, false)
    }

    fn build_amvp_candidates(
        &self,
        x0: usize,
        y0: usize,
        w: usize,
        h: usize,
        ref_idx: i8,
        list_idx: usize,
    ) -> [Mv; 2] {
        let mut out = [Mv::default(); 2];
        let x0i = x0 as i32;
        let y0i = y0 as i32;
        let wi = w as i32;
        let hi = h as i32;
        let left_pos = [(x0i - 1, y0i + hi), (x0i - 1, y0i + hi - 1)];
        let above_pos = [(x0i + wi, y0i - 1), (x0i + wi - 1, y0i - 1), (x0i - 1, y0i - 1)];
        let scaled_flag_l0 = left_pos.iter().any(|&(xn, yn)| {
            yn < self.pic.height as i32
                && xn >= 0
                && yn >= 0
                && self.spatial_cand_available(x0, y0, xn, yn)
        });
        let (left_mv, left_av) = self.amvp_group(x0, y0, &left_pos, list_idx, ref_idx, false);
        let (mut above_mv, mut above_av) =
            self.amvp_group(x0, y0, &above_pos, list_idx, ref_idx, scaled_flag_l0);
        let mut left_mv = left_mv;
        let mut left_av = left_av;
        if !scaled_flag_l0 && above_av {
            let promoted = above_mv.unwrap_or_default();
            let other = 1 - list_idx;
            let mut new_above = None;
            for &(xn, yn) in &above_pos {
                if let Some(mv) = self.amvp_scaled_ref_mv(x0, y0, xn, yn, list_idx, list_idx, ref_idx) {
                    new_above = Some(mv);
                    break;
                }
                if let Some(mv) = self.amvp_scaled_ref_mv(x0, y0, xn, yn, other, list_idx, ref_idx) {
                    new_above = Some(mv);
                    break;
                }
            }
            left_mv = Some(promoted);
            left_av = true;
            above_mv = new_above;
            above_av = new_above.is_some();
        }
        let mut n = 0usize;
        if left_av {
            if let Some(mv) = left_mv {
                out[0] = mv;
                n = 1;
            }
        }
        if above_av {
            if let Some(mv) = above_mv {
                if n == 0 || out[0] != mv {
                    out[n] = mv;
                    n += 1;
                }
            }
        }
        if n < 2 && self.sh.slice_temporal_mvp_enabled {
            if let Some(mv) = self.temporal_luma_motion_vector(x0, y0, w, h, ref_idx, list_idx) {
                out[n] = mv;
            }
        }
        out
    }

    fn decode_mvd_coding(&mut self) -> Mv {
        let mut x_val = self.bin(ctx::ABS_MVD_GREATER0_FLAG) as i32;
        let mut y_val = self.bin(ctx::ABS_MVD_GREATER0_FLAG) as i32;
        if x_val != 0 {
            x_val += self.bin(ctx::ABS_MVD_GREATER1_FLAG + 1) as i32;
        }
        if y_val != 0 {
            y_val += self.bin(ctx::ABS_MVD_GREATER1_FLAG + 1) as i32;
        }
        let decode_abs = |cabac: &mut Cabac| -> i32 {
            let mut ret = 2i32;
            let mut k = 1u32;
            while k < 31 && cabac.bypass() != 0 {
                ret = ret.saturating_add(1 << k);
                k += 1;
            }
            let mut kk = k;
            while kk > 0 {
                kk -= 1;
                ret = ret.saturating_add((cabac.bypass() as i32) << kk);
            }
            if cabac.bypass() != 0 { -ret } else { ret }
        };
        let mvd_x = match x_val {
            2 => decode_abs(&mut self.cabac),
            1 => if self.bypass() != 0 { -1 } else { 1 },
            _ => 0,
        };
        let mvd_y = match y_val {
            2 => decode_abs(&mut self.cabac),
            1 => if self.bypass() != 0 { -1 } else { 1 },
            _ => 0,
        };
        Mv {
            x: mvd_x.clamp(i16::MIN as i32, i16::MAX as i32) as i16,
            y: mvd_y.clamp(i16::MIN as i32, i16::MAX as i32) as i16,
        }
    }

    fn decode_ref_idx(&mut self, num_active: u32) -> u32 {
        let max = num_active.saturating_sub(1);
        if max == 0 {
            return 0;
        }
        let max_ctx = max.min(2) as usize;
        let mut i = 0u32;
        while (i as usize) < max_ctx && self.bin(ctx::REF_IDX_L0 + i as usize) != 0 {
            i += 1;
        }
        if i == 2 {
            while i < max && self.bypass() != 0 {
                i += 1;
            }
        }
        i
    }

    fn decode_inter_pred_idc(&mut self, w: usize, h: usize, cb_depth: u8) -> u8 {
        if w + h == 12 {
            return if self.bin(ctx::INTER_PRED_IDC + 4) != 0 { 1 } else { 0 };
        }
        if self.bin(ctx::INTER_PRED_IDC + cb_depth as usize) != 0 {
            return 2;
        }
        if self.bin(ctx::INTER_PRED_IDC + 4) != 0 { 1 } else { 0 }
    }

    fn decode_merge_idx(&mut self) -> u32 {
        let max = self.sh.max_num_merge_cand;
        let mut i = self.bin(ctx::MERGE_IDX);
        if i != 0 {
            while i < max - 1 && self.bypass() != 0 {
                i += 1;
            }
        }
        i
    }

    #[allow(clippy::too_many_arguments)]
    fn decode_prediction_unit(
        &mut self,
        x0: usize,
        y0: usize,
        w: usize,
        h: usize,
        log2_cb_size: u8,
        cb_depth: u8,
        is_skip: bool,
        part_mode: PartMode,
        part_idx: u8,
    ) -> bool {
        let mut field = MvField::default();
        let merge_flag = if is_skip {
            true
        } else {
            self.bin(ctx::MERGE_FLAG) != 0
        };
        if merge_flag {
            let merge_idx = if self.sh.max_num_merge_cand > 1 {
                self.decode_merge_idx()
            } else {
                0
            };
            let cb_size = 1usize << log2_cb_size;
            let single_mcl = self.pps.log2_parallel_merge_level() > 2 && cb_size == 8;
            let (mx, my, mw, mh, minidx) = if single_mcl {
                ((x0 / cb_size) * cb_size, (y0 / cb_size) * cb_size, cb_size, cb_size, 0)
            } else {
                (x0, y0, w, h, part_idx)
            };
            let mut cands = [MvField::default(); 8];
            let count = self.build_merge_candidates(mx, my, mw, mh, part_mode, minidx, single_mcl, &mut cands);
            let idx = (merge_idx as usize).min(count.saturating_sub(1));
            field = cands[idx];
            if field.pred_flag == 3 && w + h == 12 {
                field.pred_flag = 1;
            }
        } else {
            let inter_pred = if self.sh.slice_type == 0 {
                self.decode_inter_pred_idc(w, h, cb_depth)
            } else {
                0
            };
            if inter_pred != 1 && self.sh.num_ref_idx_l0_active > 0 {
                field.ref_idx[0] = self.decode_ref_idx(self.sh.num_ref_idx_l0_active) as i8;
                field.pred_flag |= 1;
                let mvd = self.decode_mvd_coding();
                let mvp_flag = self.bin(ctx::MVP_LX_FLAG);
                let mvp_list = self.build_amvp_candidates(x0, y0, w, h, field.ref_idx[0], 0);
                let mvp = mvp_list[mvp_flag as usize];
                field.mv[0] = Mv {
                    x: mvp.x.wrapping_add(mvd.x),
                    y: mvp.y.wrapping_add(mvd.y),
                };
            }
            if inter_pred != 0 && self.sh.num_ref_idx_l1_active > 0 {
                field.ref_idx[1] = self.decode_ref_idx(self.sh.num_ref_idx_l1_active) as i8;
                let mvd = if self.sh.mvd_l1_zero && inter_pred == 2 {
                    Mv::default()
                } else {
                    self.decode_mvd_coding()
                };
                field.pred_flag |= 2;
                let mvp_flag = self.bin(ctx::MVP_LX_FLAG);
                let mvp_list = self.build_amvp_candidates(x0, y0, w, h, field.ref_idx[1], 1);
                let mvp = mvp_list[mvp_flag as usize];
                field.mv[1] = Mv {
                    x: mvp.x.wrapping_add(mvd.x),
                    y: mvp.y.wrapping_add(mvd.y),
                };
            }
        }
        self.pic.set_mv_rect(x0, y0, w, h, field);
        self.pic.set_cell_rect(x0, y0, w, h, |c| {
            c.mode = 0;
            c.intra_luma = INTRA_DC;
            c.intra_chroma = INTRA_DC;
        });
        merge_flag
    }

    fn decode_coding_unit(
        &mut self,
        x0: usize,
        y0: usize,
        log2_cb_size: u8,
        cb_depth: u8,
    ) -> Result<(), DecodeError> {
        let cb_size = 1usize << log2_cb_size;
        let tq_bypass = if self.pps.transquant_bypass_enabled {
            self.bin(ctx::CU_TRANSQUANT_BYPASS_FLAG) != 0
        } else {
            false
        };
        self.tq_bypass_cur = tq_bypass;
        let mut pred_mode = PredMode::Intra;
        if self.sh.slice_type != 2 {
            let skip = self.decode_skip_flag(x0, y0, log2_cb_size);
            pred_mode = if skip { PredMode::Skip } else { PredMode::Inter };
        } else {
            self.pic.set_cell_rect(x0, y0, cb_size, cb_size, |c| c.skipped = false);
        }
        if pred_mode == PredMode::Skip {
            self.pic.set_cell_rect(x0, y0, cb_size, cb_size, |c| c.mode = 0);
            self.decode_prediction_unit(
                x0, y0, cb_size, cb_size, log2_cb_size, cb_depth, true, PartMode::Part2Nx2N, 0,
            );
            self.motion_compensate(x0, y0, cb_size, PartMode::Part2Nx2N);
            if self.pps.cu_qp_delta_enabled && !self.is_cu_qp_delta_coded {
                self.set_qpy(x0, y0);
            }
            self.compute_inter_deblock_bs(x0, y0, log2_cb_size);
            self.finish_coding_unit(x0, y0, log2_cb_size);
            return Ok(());
        }
        if self.sh.slice_type != 2 {
            pred_mode = if self.bin(ctx::PRED_MODE_FLAG) != 0 {
                PredMode::Intra
            } else {
                PredMode::Inter
            };
        }
        let part_mode = if pred_mode != PredMode::Intra || log2_cb_size == self.sps.log2_min_cb_size {
            self.decode_part_mode(log2_cb_size, pred_mode)
        } else {
            PartMode::Part2Nx2N
        };
        let intra_split = part_mode == PartMode::PartNxN && pred_mode == PredMode::Intra;
        let mut merge_flag_for_rqt = false;
        if pred_mode == PredMode::Intra {
            self.pic.set_cell_rect(x0, y0, cb_size, cb_size, |c| c.mode = 1);
            let pcm_allowed = self.sps.pcm_enabled
                && part_mode == PartMode::Part2Nx2N
                && log2_cb_size >= self.sps.log2_min_pcm_luma_coding_block_size
                && log2_cb_size
                    <= self.sps.log2_min_pcm_luma_coding_block_size
                        + self.sps.log2_diff_max_min_pcm_luma_coding_block_size;
            if pcm_allowed && self.cabac.terminate() != 0 {
                self.decode_pcm_block(x0, y0, log2_cb_size)?;
                self.finish_coding_unit(x0, y0, log2_cb_size);
                return Ok(());
            }
            self.decode_intra_mode_signaling(x0, y0, log2_cb_size, part_mode);
        } else {
            self.pic.set_cell_rect(x0, y0, cb_size, cb_size, |c| {
                c.mode = 0;
                c.intra_luma = INTRA_DC;
                c.intra_chroma = INTRA_DC;
            });
            let mut rects = [(0usize, 0usize, 0usize, 0usize); 4];
            let nrects = part_rects(part_mode, cb_size, &mut rects);
            for (idx, &(rx, ry, rw, rh)) in rects[..nrects].iter().enumerate() {
                let merged = self.decode_prediction_unit(
                    x0 + rx,
                    y0 + ry,
                    rw,
                    rh,
                    log2_cb_size,
                    cb_depth,
                    false,
                    part_mode,
                    idx as u8,
                );
                if idx == 0 {
                    merge_flag_for_rqt = merged;
                }
            }
            self.motion_compensate(x0, y0, cb_size, part_mode);
        }
        let rqt_root_cbf = if pred_mode != PredMode::Intra
            && !(part_mode == PartMode::Part2Nx2N && merge_flag_for_rqt)
        {
            self.bin(ctx::NO_RESIDUAL_DATA_FLAG) != 0
        } else {
            pred_mode == PredMode::Intra || (part_mode == PartMode::Part2Nx2N && merge_flag_for_rqt)
        };
        if rqt_root_cbf {
            let max_depth = if pred_mode == PredMode::Intra {
                self.sps.max_transform_hierarchy_intra + if intra_split { 1 } else { 0 }
            } else {
                self.sps.max_transform_hierarchy_inter
            };
            let inter_split = self.sps.max_transform_hierarchy_inter == 0
                && pred_mode != PredMode::Intra
                && part_mode != PartMode::Part2Nx2N;
            self.cu_origin = (x0, y0);
            self.cu_single_pu = part_mode == PartMode::Part2Nx2N;
            self.max_trafo_depth_cur = max_depth;
            self.pred_mode_cur = pred_mode;
            self.intra_split_cur = intra_split;
            self.inter_split_cur = inter_split;
            self.decode_transform_tree(
                x0,
                y0,
                x0,
                y0,
                log2_cb_size,
                log2_cb_size,
                0,
                max_depth,
                intra_split,
                inter_split,
                0,
                [false; 2],
                [false; 2],
            )?;
        } else if pred_mode != PredMode::Intra {
            self.compute_inter_deblock_bs(x0, y0, log2_cb_size);
        }
        if pred_mode != PredMode::Intra {
            self.compute_inter_pu_bs(x0, y0, log2_cb_size, part_mode);
        }
        self.finish_coding_unit(x0, y0, log2_cb_size);
        Ok(())
    }

    fn decode_pcm_block(&mut self, x0: usize, y0: usize, log2_size: u8) -> Result<(), DecodeError> {
        let cb_size = 1usize << log2_size;
        let pcm_bd_y = self.sps.pcm_sample_bit_depth_luma as usize;
        let pcm_bd_c = self.sps.pcm_sample_bit_depth_chroma as usize;
        let luma_shift = self.sps.bit_depth_luma as usize - pcm_bd_y;
        let chroma_shift = self.sps.bit_depth_chroma as usize - pcm_bd_c;
        let pcm_start = self.cabac.pcm_byte_position();
        let sub_w = match self.sps.chroma_array_type() {
            1 | 2 => 2usize,
            _ => 1usize,
        };
        let sub_h = match self.sps.chroma_array_type() {
            1 => 2usize,
            _ => 1usize,
        };
        let cw = cb_size / sub_w;
        let ch = cb_size / sub_h;
        let has_chroma = self.sps.chroma_array_type() != 0;
        let length_bits = cb_size * cb_size * pcm_bd_y
            + if has_chroma { 2 * cw * ch * pcm_bd_c } else { 0 };
        let length_bytes = (length_bits + 7) / 8;
        let rbsp = self.cabac.rbsp();
        if pcm_start + length_bytes > rbsp.len() {
            return Err(DecodeError::InvalidData);
        }
        let bytes = rbsp[pcm_start..pcm_start + length_bytes].to_vec();
        let mut bit_pos = 0usize;
        let read_bits = |bits: &[u8], pos: &mut usize, count: usize| -> u32 {
            let mut v = 0u32;
            for _ in 0..count {
                let byte = bits.get(*pos >> 3).copied().unwrap_or(0);
                let b = (byte >> (7 - (*pos & 7))) & 1;
                v = (v << 1) | b as u32;
                *pos += 1;
            }
            v
        };
        for yy in 0..cb_size {
            for xx in 0..cb_size {
                let v = read_bits(&bytes, &mut bit_pos, pcm_bd_y) << luma_shift;
                self.pic.put(0, x0 + xx, y0 + yy, v.min((1 << self.sps.bit_depth_luma) - 1) as u16);
            }
        }
        if has_chroma {
            let x_c = x0 / sub_w;
            let y_c = y0 / sub_h;
            for plane in 1..=2usize {
                for yy in 0..ch {
                    for xx in 0..cw {
                        let v = read_bits(&bytes, &mut bit_pos, pcm_bd_c) << chroma_shift;
                        self.pic.put(
                            plane,
                            x_c + xx,
                            y_c + yy,
                            v.min((1 << self.sps.bit_depth_chroma) - 1) as u16,
                        );
                    }
                }
            }
        }
        self.cabac
            .reinit_at(pcm_start + length_bytes)
            .map_err(|_| DecodeError::InvalidData)?;
        let no_filter = self.sps.pcm_loop_filter_disabled;
        self.pic.set_cell_rect(x0, y0, cb_size, cb_size, |c| {
            c.mode = 1;
            c.intra_luma = INTRA_DC;
            c.intra_chroma = INTRA_DC;
            c.cbf_luma = false;
            c.cbf_cb = false;
            c.cbf_cr = false;
            c.transquant_bypass = no_filter;
        });
        self.mark_intra_tu_boundaries(x0, y0, log2_size);
        Ok(())
    }

    fn motion_compensate(&mut self, x0: usize, y0: usize, cb_size: usize, part_mode: PartMode) {
        let mut rects = [(0usize, 0usize, 0usize, 0usize); 4];
        let nrects = part_rects(part_mode, cb_size, &mut rects);
        let weighted = self.weighted;
        let sps = self.sps;
        let wt = &self.sh.pred_weight;
        let refs_l0 = self.refs_l0;
        let refs_l1 = self.refs_l1;
        for &(rx, ry, rw, rh) in rects[..nrects].iter() {
            motion_compensation_pu(
                self.pic,
                refs_l0,
                refs_l1,
                x0 + rx,
                y0 + ry,
                rw,
                rh,
                weighted,
                wt,
                sps,
                &mut self.mc_ring0,
                &mut self.mc_ring1,
            );
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn decode_transform_tree(
        &mut self,
        x0: usize,
        y0: usize,
        x_base: usize,
        y_base: usize,
        log2_cb_size: u8,
        log2_trafo_size: u8,
        trafo_depth: u8,
        max_depth: u32,
        intra_split: bool,
        inter_split: bool,
        blk_idx: u8,
        parent_cbf_cb: [bool; 2],
        parent_cbf_cr: [bool; 2],
    ) -> Result<([bool; 2], [bool; 2]), DecodeError> {
        let split = if log2_trafo_size <= self.sps.max_tb_log2_size()
            && log2_trafo_size > self.sps.log2_min_tb_size
            && (trafo_depth as u32) < max_depth
            && !(intra_split && trafo_depth == 0)
        {
            let inc = 5usize - log2_trafo_size as usize;
            self.bin(ctx::SPLIT_TRANSFORM_FLAG + inc) != 0
        } else {
            log2_trafo_size > self.sps.max_tb_log2_size()
                || (intra_split && trafo_depth == 0)
                || inter_split
        };
        let cat = self.sps.chroma_array_type();
        let mut cbf_cb = parent_cbf_cb;
        let mut cbf_cr = parent_cbf_cr;
        if (log2_trafo_size > 2 && cat != 0) || cat == 3 {
            if trafo_depth == 0 || parent_cbf_cb[0] {
                cbf_cb[0] = self.bin(ctx::CBF_CB_CR + trafo_depth as usize) != 0;
                if cat == 2 && (!split || log2_trafo_size == 3) {
                    cbf_cb[1] = self.bin(ctx::CBF_CB_CR + trafo_depth as usize) != 0;
                }
            }
            if trafo_depth == 0 || parent_cbf_cr[0] {
                cbf_cr[0] = self.bin(ctx::CBF_CB_CR + trafo_depth as usize) != 0;
                if cat == 2 && (!split || log2_trafo_size == 3) {
                    cbf_cr[1] = self.bin(ctx::CBF_CB_CR + trafo_depth as usize) != 0;
                }
            }
        }
        if split {
            let half = 1usize << (log2_trafo_size - 1);
            let x1 = x0 + half;
            let y1 = y0 + half;
            let coords = [(x0, y0, 0), (x1, y0, 1), (x0, y1, 2), (x1, y1, 3)];
            let mut last = (cbf_cb, cbf_cr);
            for &(cx, cy, bi) in &coords {
                last = self.decode_transform_tree(
                    cx,
                    cy,
                    x0,
                    y0,
                    log2_cb_size,
                    log2_trafo_size - 1,
                    trafo_depth + 1,
                    max_depth,
                    intra_split,
                    false,
                    bi,
                    cbf_cb,
                    cbf_cr,
                )?;
            }
            let _ = (x_base, y_base);
            Ok(last)
        } else {
            self.decode_transform_unit(
                x0,
                y0,
                x_base,
                y_base,
                log2_trafo_size,
                trafo_depth,
                blk_idx,
                cbf_cb,
                cbf_cr,
            )?;
            Ok((cbf_cb, cbf_cr))
        }
    }

    fn decode_cu_qp_delta_abs(&mut self) -> u32 {
        let mut prefix = 0u32;
        let mut inc = 0usize;
        while prefix < 5 && self.bin(ctx::CU_QP_DELTA + inc) != 0 {
            prefix += 1;
            inc = 1;
        }
        if prefix < 5 {
            return prefix;
        }
        let mut suffix = 0u32;
        let mut k = 0u32;
        while k < 7 && self.bypass() != 0 {
            suffix += 1 << k;
            k += 1;
        }
        while k > 0 {
            k -= 1;
            suffix += self.bypass() << k;
        }
        prefix + suffix
    }

    #[allow(clippy::too_many_arguments)]
    fn decode_transform_unit(
        &mut self,
        x0: usize,
        y0: usize,
        x_base: usize,
        y_base: usize,
        log2_trafo_size: u8,
        trafo_depth: u8,
        blk_idx: u8,
        cbf_cb: [bool; 2],
        cbf_cr: [bool; 2],
    ) -> Result<(), DecodeError> {
        let is_intra = self.pred_mode_cur == PredMode::Intra;
        let tq_bypass = self.tq_bypass_cur;
        let size = 1usize << log2_trafo_size;
        let cat = self.sps.chroma_array_type();
        let luma_mode = self.pic.cell(x0, y0).intra_luma;
        let chroma_mode = self.pic.cell(x0, y0).intra_chroma;
        if is_intra {
            predict_intra_block(
                self.pic,
                self.sps,
                self.pps,
                0,
                x0,
                y0,
                log2_trafo_size,
                luma_mode,
                x0,
                y0,
                size,
                size,
                tq_bypass,
            );
        }
        #[derive(Clone, Copy)]
        struct ChromaBlock {
            x_c: usize,
            y_c: usize,
            log2_c: u8,
            lx0: usize,
            ly0: usize,
            lw: usize,
            lh: usize,
            cb: bool,
            cr: bool,
        }
        let mut blocks = [ChromaBlock {
            x_c: 0,
            y_c: 0,
            log2_c: 0,
            lx0: 0,
            ly0: 0,
            lw: 0,
            lh: 0,
            cb: false,
            cr: false,
        }; 2];
        let mut nblocks = 0usize;
        let mut log2_luma_scan = log2_trafo_size;
        if cat == 1 {
            if log2_trafo_size > 2 {
                let log2_c = log2_trafo_size - 1;
                blocks[nblocks] = ChromaBlock {
                    x_c: x0 >> 1,
                    y_c: y0 >> 1,
                    log2_c,
                    lx0: x0,
                    ly0: y0,
                    lw: size,
                    lh: size,
                    cb: cbf_cb[0],
                    cr: cbf_cr[0],
                };
                nblocks += 1;
            } else if log2_trafo_size == 2 && blk_idx == 3 {
                blocks[nblocks] = ChromaBlock {
                    x_c: x_base >> 1,
                    y_c: y_base >> 1,
                    log2_c: 2,
                    lx0: x_base,
                    ly0: y_base,
                    lw: 8,
                    lh: 8,
                    cb: cbf_cb[0],
                    cr: cbf_cr[0],
                };
                nblocks += 1;
                log2_luma_scan = 3;
            }
        } else if cat == 3 {
            blocks[nblocks] = ChromaBlock {
                x_c: x0,
                y_c: y0,
                log2_c: log2_trafo_size,
                lx0: x0,
                ly0: y0,
                lw: size,
                lh: size,
                cb: cbf_cb[0],
                cr: cbf_cr[0],
            };
            nblocks += 1;
        } else if cat == 2 {
            if log2_trafo_size > 2 {
                let log2_c = (log2_trafo_size - 1).max(2);
                let size_c = 1usize << log2_c;
                for t_idx in 0..2usize {
                    blocks[nblocks] = ChromaBlock {
                        x_c: x0 >> 1,
                        y_c: y0 + (t_idx << log2_c),
                        log2_c,
                        lx0: x0,
                        ly0: y0 + (t_idx << log2_c),
                        lw: size,
                        lh: size_c,
                        cb: cbf_cb[t_idx],
                        cr: cbf_cr[t_idx],
                    };
                    nblocks += 1;
                }
            } else if log2_trafo_size == 2 && blk_idx == 3 {
                for t_idx in 0..2usize {
                    blocks[nblocks] = ChromaBlock {
                        x_c: x_base >> 1,
                        y_c: y_base + (t_idx << 2),
                        log2_c: 2,
                        lx0: x_base,
                        ly0: y_base + (t_idx << 2),
                        lw: 8,
                        lh: 4,
                        cb: cbf_cb[t_idx],
                        cr: cbf_cr[t_idx],
                    };
                    nblocks += 1;
                }
                log2_luma_scan = 3;
            }
        }
        let any_chroma = match cat {
            1 if log2_trafo_size <= 2 => cbf_cb[0] || cbf_cr[0],
            2 if log2_trafo_size <= 2 => {
                cbf_cb[0] || cbf_cr[0] || cbf_cb[1] || cbf_cr[1]
            }
            _ => blocks[..nblocks].iter().any(|b| b.cb || b.cr),
        };
        let cbf_luma = if is_intra || trafo_depth != 0 || any_chroma {
            let inc = if trafo_depth == 0 { 1 } else { 0 };
            self.bin(ctx::CBF_LUMA + inc) != 0
        } else {
            true
        };
        self.pic.set_cell_rect(x0, y0, size, size, |c| c.cbf_luma = cbf_luma);
        if cbf_luma || any_chroma {
            if self.pps.cu_qp_delta_enabled && !self.is_cu_qp_delta_coded {
                let abs = self.decode_cu_qp_delta_abs() as i32;
                let signed = if abs != 0 {
                    if self.bypass() != 0 { -abs } else { abs }
                } else {
                    0
                };
                self.last_cu_qp_delta = signed;
                self.is_cu_qp_delta_coded = true;
                let (cx, cy) = self.cu_origin;
                self.set_qpy(cx, cy);
            }
            if self.sh.cu_chroma_qp_offset_enabled
                && any_chroma
                && !tq_bypass
                && !self.is_cu_chroma_qp_offset_coded
            {
                if self.bin(ctx::CU_CHROMA_QP_OFFSET_FLAG) != 0 {
                    let max_idx = self.pps.range_ext.as_ref().map(|r| r.chroma_qp_offset_list_len_minus1).unwrap_or(0);
                    let mut idx = 0u32;
                    while idx < max_idx && self.bin(ctx::CU_CHROMA_QP_OFFSET_IDX) != 0 {
                        idx += 1;
                    }
                    if let Some(re) = &self.pps.range_ext {
                        self.cu_qp_offset_cb = *re.cb_qp_offset_list.get(idx as usize).unwrap_or(&0);
                        self.cu_qp_offset_cr = *re.cr_qp_offset_list.get(idx as usize).unwrap_or(&0);
                    }
                } else {
                    self.cu_qp_offset_cb = 0;
                    self.cu_qp_offset_cr = 0;
                }
                self.is_cu_chroma_qp_offset_coded = true;
            }
            let qp_y = self.last_qp_y;
            if cbf_luma {
                let scan = if is_intra {
                    pick_scan_order(log2_trafo_size, luma_mode)
                } else {
                    ScanOrder::Diag
                };
                let luma_len = 1usize << (2 * log2_trafo_size as usize);
                let coeffs = &mut self.scratch[0..luma_len];
                coeffs.fill(0);
                let block = decode_residual_coding(
                    &mut self.cabac,
                    &mut self.ctxs,
                    self.sps,
                    self.pps,
                    log2_trafo_size,
                    0,
                    qp_y,
                    scan,
                    is_intra,
                    luma_mode,
                    tq_bypass,
                    coeffs,
                );
                apply_residual_block(
                    &mut self.pic,
                    self.sps,
                    0,
                    x0,
                    y0,
                    log2_trafo_size,
                    &block,
                    coeffs,
                    log2_trafo_size == 2 && is_intra,
                );
            }
            let mut residuals: [Option<ResidualBlock>; 4] = [None, None, None, None];
            for c_idx in 1..=2usize {
                let offset = if c_idx == 1 {
                    self.pps.cb_qp_offset + self.sh.slice_cb_qp_offset + self.cu_qp_offset_cb
                } else {
                    self.pps.cr_qp_offset + self.sh.slice_cr_qp_offset + self.cu_qp_offset_cr
                };
                let qp_c = chroma_qp(
                    qp_y,
                    offset,
                    cat,
                    self.sps.bit_depth_chroma,
                );
                for (bi, block) in blocks[..nblocks].iter().enumerate() {
                    let cbf = if c_idx == 1 { block.cb } else { block.cr };
                    if !cbf {
                        continue;
                    }
                    let scan = if is_intra && log2_luma_scan < 4 {
                        pick_scan_order(block.log2_c, chroma_mode)
                    } else {
                        ScanOrder::Diag
                    };
                    let residual_idx = (c_idx - 1) * nblocks + bi;
                    let slot = 1 + residual_idx;
                    let len = 1usize << (2 * block.log2_c as usize);
                    let coeffs = &mut self.scratch[slot * 1024..slot * 1024 + len];
                    coeffs.fill(0);
                    let rb = decode_residual_coding(
                        &mut self.cabac,
                        &mut self.ctxs,
                        self.sps,
                        self.pps,
                        block.log2_c,
                        c_idx,
                        qp_c,
                        scan,
                        is_intra,
                        chroma_mode,
                        tq_bypass,
                        coeffs,
                    );
                    residuals[residual_idx] = Some(rb);
                }
            }
            for c_idx in 1..=2usize {
                for (bi, block) in blocks[..nblocks].iter().enumerate() {
                    if is_intra {
                        predict_intra_block(
                            self.pic,
                            self.sps,
                            self.pps,
                            c_idx,
                            block.x_c,
                            block.y_c,
                            block.log2_c,
                            chroma_mode,
                            block.lx0,
                            block.ly0,
                            block.lw,
                            block.lh,
                            tq_bypass,
                        );
                    }
                    let residual_idx = (c_idx - 1) * nblocks + bi;
                    if let Some(rb) = residuals[residual_idx] {
                        let slot = 1 + residual_idx;
                        let len = 1usize << (2 * block.log2_c as usize);
                        let coeffs = &mut self.scratch[slot * 1024..slot * 1024 + len];
                        apply_residual_block(
                            &mut self.pic,
                            self.sps,
                            c_idx,
                            block.x_c,
                            block.y_c,
                            block.log2_c,
                            &rb,
                            coeffs,
                            false,
                        );
                    }
                }
            }
        } else if is_intra {
            for c_idx in 1..=2usize {
                for block in &blocks[..nblocks] {
                    predict_intra_block(
                        self.pic,
                        self.sps,
                        self.pps,
                        c_idx,
                        block.x_c,
                        block.y_c,
                        block.log2_c,
                        chroma_mode,
                        block.lx0,
                        block.ly0,
                        block.lw,
                        block.lh,
                        tq_bypass,
                    );
                }
            }
        }
        if is_intra {
            self.mark_intra_tu_boundaries(x0, y0, log2_trafo_size);
        } else {
            self.compute_inter_deblock_bs(x0, y0, log2_trafo_size);
        }
        let _ = (x_base, y_base, trafo_depth);
        Ok(())
    }

    fn decode_coding_quadtree(
        &mut self,
        x0: usize,
        y0: usize,
        log2_cb_size: u8,
        cb_depth: u8,
    ) -> Result<bool, DecodeError> {
        let ctb_log2 = self.sps.ctb_log2_size() as usize;
        let qp_group_log2 = ctb_log2.saturating_sub(self.pps.diff_cu_qp_delta_depth as usize);
        if self.pps.cu_qp_delta_enabled && log2_cb_size as usize >= qp_group_log2 {
            self.is_cu_qp_delta_coded = false;
            self.last_cu_qp_delta = 0;
        }
        if self.sh.cu_chroma_qp_offset_enabled && log2_cb_size as usize >= qp_group_log2 {
            self.is_cu_chroma_qp_offset_coded = false;
        }
        let cb_size = 1usize << log2_cb_size;
        let split = if x0 + cb_size <= self.pic.width
            && y0 + cb_size <= self.pic.height
            && log2_cb_size > self.sps.log2_min_cb_size
        {
            self.decode_split_cu_flag(x0, y0, cb_depth)
        } else {
            log2_cb_size > self.sps.log2_min_cb_size
        };
        let more;
        if split {
            let half = cb_size / 2;
            let x1 = x0 + half;
            let y1 = y0 + half;
            let mut md = self.decode_coding_quadtree(x0, y0, log2_cb_size - 1, cb_depth + 1)?;
            if md && x1 < self.pic.width {
                md = self.decode_coding_quadtree(x1, y0, log2_cb_size - 1, cb_depth + 1)?;
            }
            if md && y1 < self.pic.height {
                md = self.decode_coding_quadtree(x0, y1, log2_cb_size - 1, cb_depth + 1)?;
            }
            if md && x1 < self.pic.width && y1 < self.pic.height {
                md = self.decode_coding_quadtree(x1, y1, log2_cb_size - 1, cb_depth + 1)?;
            }
            more = if md {
                (x1 + half) < self.pic.width || (y1 + half) < self.pic.height
            } else {
                false
            };
            self.maybe_save_qpy_pred(x0, y0, log2_cb_size);
        } else {
            self.decode_coding_unit(x0, y0, log2_cb_size, cb_depth)?;
            self.pic.set_cell_rect(x0, y0, cb_size, cb_size, |c| c.ct_depth = cb_depth);
            let ctb = self.ctb_size();
            let at_x = (x0 + cb_size) % ctb == 0 || x0 + cb_size >= self.pic.width;
            let at_y = (y0 + cb_size) % ctb == 0 || y0 + cb_size >= self.pic.height;
            if at_x && at_y {
                let end = self.cabac.terminate();
                more = end == 0;
            } else {
                more = true;
            }
        }
        Ok(more)
    }

    fn decode_slice_data(&mut self, start_ctb: u32) -> Result<(), DecodeError> {
        let ctb_log2 = self.sps.ctb_log2_size() as usize;
        let ctb_size = 1usize << ctb_log2;
        let w_ctbs = self.sps.pic_width_in_ctbs() as usize;
        let h_ctbs = self.sps.pic_height_in_ctbs() as usize;
        let total = w_ctbs * h_ctbs;
        let start_rs = start_ctb as usize;
        if start_rs >= total {
            return Err(DecodeError::InvalidData);
        }
        let start_ts = self
            .pic
            .ctb_rs_to_ts
            .get(start_rs)
            .copied()
            .unwrap_or(start_rs as u32) as usize;
        let (col_bounds, _row_bounds) = self.pps.tile_bounds(self.sps);
        let mut tile_col_start = vec![0usize; w_ctbs];
        for col in 0..w_ctbs {
            let mut cs = 0usize;
            for i in 0..col_bounds.len().saturating_sub(1) {
                let c0 = col_bounds[i] as usize;
                let c1 = col_bounds[i + 1] as usize;
                if col >= c0 && col < c1 {
                    cs = c0;
                    break;
                }
            }
            tile_col_start[col] = cs;
        }
        let wpp = self.pps.entropy_coding_sync_enabled;
        let epb = self.epb_positions;
        let epb_in_header = epb
            .iter()
            .filter(|&&p| (p as usize) < self.sh.header_bytes)
            .count();
        let raw_data_start = self.sh.header_bytes + epb_in_header;
        let mut ts = start_ts;
        let mut substream_idx = 0usize;
        let mut more = true;
        while more && ts < total {
            let rs = self
                .pic
                .ctb_ts_to_rs
                .get(ts)
                .copied()
                .unwrap_or(ts as u32) as usize;
            if rs >= total {
                return Err(DecodeError::InvalidData);
            }
            let col = rs % w_ctbs;
            let row = rs / w_ctbs;
            let tile_id = self.pic.tile_id[rs];
            let prev_rs = if ts > start_ts {
                self.pic
                    .ctb_ts_to_rs
                    .get(ts - 1)
                    .copied()
                    .unwrap_or((ts - 1) as u32) as usize
            } else {
                rs
            };
            let is_tile_start = ts > start_ts && self.pic.tile_id[prev_rs] != tile_id;
            let col_start = tile_col_start[col];
            let is_row_start = col == col_start;
            let is_first_ctb_of_slice = ts == start_ts;
            let needs_wpp_reinit = wpp && is_row_start && !is_first_ctb_of_slice;
            if is_tile_start || needs_wpp_reinit {
                substream_idx += 1;
                if substream_idx > self.sh.entry_point_offsets.len() {
                    return Err(DecodeError::InvalidData);
                }
                let nal_offset = self.sh.entry_point_offsets[substream_idx - 1] as usize;
                let target_raw = raw_data_start + nal_offset;
                let epb_in_data = epb
                    .iter()
                    .filter(|&&p| (p as usize) >= raw_data_start && (p as usize) < target_raw)
                    .count();
                let rbsp_offset = self.sh.header_bytes + nal_offset - epb_in_data;
                self.cabac
                    .reinit_at(rbsp_offset)
                    .map_err(|_| DecodeError::InvalidData)?;
                let mut restored = false;
                if wpp && !is_tile_start && rs >= w_ctbs {
                    if col + 1 < w_ctbs {
                        let tr = rs - w_ctbs + 1;
                        if self.pic.tile_id.get(tr).copied() == Some(tile_id)
                            && self.pic.slice_addr.get(tr).copied()
                                == Some(self.recorded_slice_addr)
                        {
                            if let Some(saved) = self.wpp_saved.get(&(tile_id, row - 1)) {
                                self.ctxs = saved.clone();
                                restored = true;
                            }
                        }
                    }
                }
                if !restored {
                    self.ctxs = Contexts::new(
                        self.sh.slice_type,
                        self.sh.slice_qp_y,
                        self.sh.cabac_init,
                    );
                }
                self.first_qp_group = true;
            }
            let x0 = col * ctb_size;
            let y0 = row * ctb_size;
            self.pic.slice_addr[rs] = self.recorded_slice_addr;
            self.pic.deblock_disabled[rs] = self.sh.deblocking_disabled;
            self.pic.deblock_beta[rs] = (self.sh.beta_offset_div2 * 2) as i8;
            self.pic.deblock_tc[rs] = (self.sh.tc_offset_div2 * 2) as i8;
            self.pic.filter_slice_edges[rs] = self.sh.loop_filter_across_slices;
            let left_avail = col > 0
                && self.pic.slice_addr[rs - 1] == self.recorded_slice_addr
                && self.pic.tile_id[rs - 1] == tile_id;
            let up_avail = row > 0
                && self.pic.slice_addr[rs - w_ctbs] == self.recorded_slice_addr
                && self.pic.tile_id[rs - w_ctbs] == tile_id;
            let left_sao = if left_avail {
                Some(self.pic.sao_params[rs - 1].clone())
            } else {
                None
            };
            let up_sao = if up_avail {
                Some(self.pic.sao_params[rs - w_ctbs].clone())
            } else {
                None
            };
            let sao = decode_sao_param(
                &mut self.cabac,
                &mut self.ctxs,
                self.sps,
                self.pps,
                self.sh,
                left_avail,
                up_avail,
                left_sao.as_ref(),
                up_sao.as_ref(),
            );
            self.pic.sao_params[rs] = sao;
            more = self.decode_coding_quadtree(x0, y0, self.sps.ctb_log2_size(), 0)?;
            if wpp && col == col_start + 1 {
                self.wpp_saved.insert((tile_id, row), self.ctxs.clone());
            }
            ts += 1;
        }
        if more {
            return Err(DecodeError::InvalidData);
        }
        Ok(())
    }
}

fn scale_mv(mv: Mv, td: i32, tb: i32) -> Mv {
    let td = td.clamp(-128, 127);
    let tb = tb.clamp(-128, 127);
    if td == 0 {
        return mv;
    }
    let tx = (0x4000 + (td.abs() >> 1)) / td;
    let scale_factor = ((tb * tx + 32) >> 6).clamp(-4096, 4095);
    let sx = scale_factor * mv.x as i32;
    let sy = scale_factor * mv.y as i32;
    Mv {
        x: ((sx + 127 + ((sx < 0) as i32)) >> 8).clamp(-32768, 32767) as i16,
        y: ((sy + 127 + ((sy < 0) as i32)) >> 8).clamp(-32768, 32767) as i16,
    }
}

#[allow(clippy::too_many_arguments)]
const MAX_PARALLEL_ROWS: usize = 128;

#[cfg(all(target_arch = "wasm32", not(target_feature = "atomics")))]
const PARALLEL_SUPPORTED: bool = false;
#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
const PARALLEL_SUPPORTED: bool = true;

static THREAD_COUNT: AtomicU32 = AtomicU32::new(1);
static PARALLEL_LOCK: AtomicU32 = AtomicU32::new(0);

pub fn set_parallel_threads(count: u32) {
    THREAD_COUNT.store(count.max(1), Ordering::Relaxed);
}

fn parallel_threads() -> usize {
    if !PARALLEL_SUPPORTED {
        return 1;
    }
    THREAD_COUNT.load(Ordering::Relaxed) as usize
}

#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
struct ParallelJob {
    sps: *const Sps,
    pps: *const Pps,
    sh: *const SliceHeader,
    rbsp: *const u8,
    rbsp_len: usize,
    pic: *mut Picture,
    refs_l0: *const Option<&'static Picture>,
    refs_l0_len: usize,
    refs_l1: *const Option<&'static Picture>,
    refs_l1_len: usize,
    ref_pocs: [(*const i32, usize); 2],
    ref_is_lt: [(*const bool, usize); 2],
    collocated: *const Picture,
    poc: i32,
    recorded_slice_addr: i32,
    weighted: bool,
    epb_positions: *const u32,
    epb_positions_len: usize,
    w_ctbs: usize,
    h_ctbs: usize,
    nthreads: usize,
    row_offsets: *const usize,
    snapshots: *mut Contexts,
    progress: *mut AtomicU32,
    threads_done: AtomicU32,
    error: AtomicU32,
}

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
static JOB_GEN: AtomicU32 = AtomicU32::new(0);
#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
static JOB_PTR: AtomicUsize = AtomicUsize::new(0);

#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
fn wait_u32(atom: &AtomicU32, expected: u32) {
    #[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
    unsafe {
        core::arch::wasm32::memory_atomic_wait32(atom.as_ptr() as *mut i32, expected as i32, 20_000_000);
    }
    #[cfg(not(all(target_arch = "wasm32", target_feature = "atomics")))]
    {
        let _ = (atom, expected);
        std::hint::spin_loop();
    }
}

#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
fn notify_u32(atom: &AtomicU32, count: u32) {
    #[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
    unsafe {
        core::arch::wasm32::memory_atomic_notify(atom.as_ptr() as *mut i32, count);
    }
    #[cfg(not(all(target_arch = "wasm32", target_feature = "atomics")))]
    {
        let _ = (atom, count);
    }
}

#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
fn acquire_parallel_lock() {
    let mut spins = 0u32;
    loop {
        if PARALLEL_LOCK.compare_exchange(0, 1, Ordering::Acquire, Ordering::Relaxed).is_ok() {
            return;
        }
        spins = spins.wrapping_add(1);
        if spins > 4000 {
            wait_u32(&PARALLEL_LOCK, 1);
        } else {
            std::hint::spin_loop();
        }
    }
}

#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
fn release_parallel_lock() {
    PARALLEL_LOCK.store(0, Ordering::Release);
    notify_u32(&PARALLEL_LOCK, 1);
}

#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
fn wait_for_progress(job: &ParallelJob, row: usize, target: u32) -> Result<(), DecodeError> {
    let atom = unsafe { &*job.progress.add(row) };
    let mut misses = 0u32;
    let mut spins = 0u32;
    loop {
        if job.error.load(Ordering::Acquire) != 0 {
            return Err(DecodeError::InvalidData);
        }
        let value = atom.load(Ordering::Acquire);
        if value >= target {
            return Ok(());
        }
        if spins < 2000 {
            spins += 1;
            std::hint::spin_loop();
            continue;
        }
        misses += 1;
        #[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
        if misses > 5000 {
            return Err(DecodeError::InvalidData);
        }
        wait_u32(atom, value);
    }
}

#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
fn store_progress(job: &ParallelJob, row: usize, value: u32) {
    let atom = unsafe { &*job.progress.add(row) };
    atom.store(value, Ordering::Release);
    notify_u32(atom, 1);
}

#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
fn parallel_row_offsets(sh: &SliceHeader, epb: &[u32], rbsp_len: usize, h_ctbs: usize) -> Result<Vec<usize>, DecodeError> {
    let header_bytes = sh.header_bytes as usize;
    let epb_in_header = epb.iter().filter(|&&p| (p as usize) < header_bytes).count();
    let raw_data_start = header_bytes + epb_in_header;
    let mut offsets = Vec::with_capacity(h_ctbs);
    offsets.push(header_bytes);
    for row in 1..h_ctbs {
        let nal_offset = *sh.entry_point_offsets.get(row - 1).ok_or(DecodeError::InvalidData)? as usize;
        let target_raw = raw_data_start.checked_add(nal_offset).ok_or(DecodeError::InvalidData)?;
        let epb_in_data = epb.iter().filter(|&&p| {
            let p = p as usize;
            p >= raw_data_start && p < target_raw
        }).count();
        let offset = header_bytes
            .checked_add(nal_offset)
            .and_then(|v| v.checked_sub(epb_in_data))
            .ok_or(DecodeError::InvalidData)?;
        if offset + 2 > rbsp_len {
            return Err(DecodeError::InvalidData);
        }
        offsets.push(offset);
    }
    Ok(offsets)
}

#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
fn parallel_eligible(sps: &Sps, pps: &Pps, sh: &SliceHeader) -> bool {
    if !PARALLEL_SUPPORTED || parallel_threads() < 2 {
        return false;
    }
    if !pps.entropy_coding_sync_enabled {
        return false;
    }
    if pps.num_tile_columns.max(1) != 1 || pps.num_tile_rows.max(1) != 1 {
        return false;
    }
    if sh.dependent_slice_segment || !sh.first_slice_segment || sh.segment_address != 0 {
        return false;
    }
    let w_ctbs = sps.pic_width_in_ctbs() as usize;
    let h_ctbs = sps.pic_height_in_ctbs() as usize;
    if w_ctbs < 2 || h_ctbs < 2 || h_ctbs > MAX_PARALLEL_ROWS {
        return false;
    }
    sh.entry_point_offsets.len() == h_ctbs - 1
}

#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
fn decode_parallel_row(job: &ParallelJob, row: usize) -> Result<(), DecodeError> {
    let sps: &Sps = unsafe { &*job.sps };
    let pps: &Pps = unsafe { &*job.pps };
    let sh: &SliceHeader = unsafe { &*job.sh };
    let rbsp: &[u8] = unsafe { std::slice::from_raw_parts(job.rbsp, job.rbsp_len) };
    let epb: &[u32] = unsafe { std::slice::from_raw_parts(job.epb_positions, job.epb_positions_len) };
    let pic: &mut Picture = unsafe { &mut *job.pic };
    let refs_l0: &[Option<&Picture>] = unsafe { std::slice::from_raw_parts(job.refs_l0, job.refs_l0_len) };
    let refs_l1: &[Option<&Picture>] = unsafe { std::slice::from_raw_parts(job.refs_l1, job.refs_l1_len) };
    let ref_pocs = [
        unsafe { std::slice::from_raw_parts(job.ref_pocs[0].0, job.ref_pocs[0].1) },
        unsafe { std::slice::from_raw_parts(job.ref_pocs[1].0, job.ref_pocs[1].1) },
    ];
    let ref_is_lt = [
        unsafe { std::slice::from_raw_parts(job.ref_is_lt[0].0, job.ref_is_lt[0].1) },
        unsafe { std::slice::from_raw_parts(job.ref_is_lt[1].0, job.ref_is_lt[1].1) },
    ];
    let collocated = if job.collocated.is_null() {
        None
    } else {
        Some(unsafe { &*job.collocated })
    };
    let w_ctbs = job.w_ctbs;
    if row > 0 {
        wait_for_progress(job, row - 1, 2u32.min(w_ctbs as u32))?;
    }
    let offset = unsafe { *job.row_offsets.add(row) };
    let cabac = Cabac::new(rbsp, offset).map_err(|_| DecodeError::InvalidData)?;
    let ctxs = if row == 0 {
        Contexts::new(sh.slice_type, sh.slice_qp_y, sh.cabac_init)
    } else {
        unsafe { (*job.snapshots.add(row - 1)).clone() }
    };
    let mut dec = SliceDecoder::new(
        sps,
        pps,
        sh,
        cabac,
        ctxs,
        pic,
        refs_l0,
        refs_l1,
        ref_pocs,
        ref_is_lt,
        collocated,
        job.poc,
        job.recorded_slice_addr,
        job.weighted,
        epb,
    );
    let ctb_log2 = sps.ctb_log2_size();
    let ctb_size = 1usize << ctb_log2;
    for col in 0..w_ctbs {
        if job.error.load(Ordering::Acquire) != 0 {
            return Err(DecodeError::InvalidData);
        }
        if row > 0 {
            let need = ((col + 2).min(w_ctbs)) as u32;
            wait_for_progress(job, row - 1, need)?;
        }
        let rs = row * w_ctbs + col;
        let x0 = col * ctb_size;
        let y0 = row * ctb_size;
        dec.pic.slice_addr[rs] = dec.recorded_slice_addr;
        dec.pic.deblock_disabled[rs] = dec.sh.deblocking_disabled;
        dec.pic.deblock_beta[rs] = (dec.sh.beta_offset_div2 * 2) as i8;
        dec.pic.deblock_tc[rs] = (dec.sh.tc_offset_div2 * 2) as i8;
        dec.pic.filter_slice_edges[rs] = dec.sh.loop_filter_across_slices;
        let tile_id = dec.pic.tile_id[rs];
        let left_avail = col > 0
            && dec.pic.slice_addr[rs - 1] == dec.recorded_slice_addr
            && dec.pic.tile_id[rs - 1] == tile_id;
        let up_avail = row > 0
            && dec.pic.slice_addr[rs - w_ctbs] == dec.recorded_slice_addr
            && dec.pic.tile_id[rs - w_ctbs] == tile_id;
        let left_sao = if left_avail { Some(dec.pic.sao_params[rs - 1].clone()) } else { None };
        let up_sao = if up_avail { Some(dec.pic.sao_params[rs - w_ctbs].clone()) } else { None };
        let sao = decode_sao_param(
            &mut dec.cabac,
            &mut dec.ctxs,
            sps,
            pps,
            sh,
            left_avail,
            up_avail,
            left_sao.as_ref(),
            up_sao.as_ref(),
        );
        dec.pic.sao_params[rs] = sao;
        let more = dec.decode_coding_quadtree(x0, y0, ctb_log2, 0)?;
        if col == 1 && row + 1 < job.h_ctbs {
            unsafe {
                *job.snapshots.add(row) = dec.ctxs.clone();
            }
        }
        store_progress(job, row, (col + 1) as u32);
        if !more {
            if row + 1 == job.h_ctbs {
                break;
            }
            return Err(DecodeError::InvalidData);
        }
    }
    Ok(())
}

#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
fn run_parallel_rows(job: &ParallelJob, thread_idx: usize) -> Result<(), DecodeError> {
    let nthreads = job.nthreads;
    if nthreads == 0 || thread_idx >= nthreads {
        return Ok(());
    }
    let mut row = thread_idx;
    while row < job.h_ctbs {
        if job.error.load(Ordering::Acquire) != 0 {
            return Err(DecodeError::InvalidData);
        }
        decode_parallel_row(job, row)?;
        row += nthreads;
    }
    Ok(())
}

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
pub fn thread_main(thread_idx: u32) {
    let mut last_gen = 0u32;
    loop {
        loop {
            let gen = JOB_GEN.load(Ordering::Acquire);
            if gen != last_gen {
                last_gen = gen;
                break;
            }
            unsafe {
                core::arch::wasm32::memory_atomic_wait32(JOB_GEN.as_ptr() as *mut i32, gen as i32, 10_000_000);
            }
        }
        let job_ptr = JOB_PTR.load(Ordering::Acquire);
        if job_ptr == 0 {
            continue;
        }
        let job = unsafe { &*(job_ptr as *const ParallelJob) };
        if run_parallel_rows(job, thread_idx as usize).is_err() {
            job.error.store(1, Ordering::Release);
        }
        job.threads_done.fetch_add(1, Ordering::AcqRel);
        notify_u32(&job.threads_done, 1);
    }
}

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
fn dispatch_parallel(job: &ParallelJob) -> Result<(), DecodeError> {
    let helpers = job.nthreads.saturating_sub(1);
    let ptr = job as *const ParallelJob as usize;
    JOB_PTR.store(ptr, Ordering::Release);
    JOB_GEN.fetch_add(1, Ordering::AcqRel);
    unsafe {
        core::arch::wasm32::memory_atomic_notify(JOB_GEN.as_ptr() as *mut i32, helpers as u32);
    }
    let main_result = run_parallel_rows(job, 0);
    if main_result.is_err() {
        job.error.store(1, Ordering::Release);
    }
    loop {
        let done = job.threads_done.load(Ordering::Acquire) as usize;
        if done >= helpers {
            break;
        }
        wait_u32(&job.threads_done, done as u32);
    }
    if main_result.is_err() || job.error.load(Ordering::Acquire) != 0 {
        return Err(DecodeError::InvalidData);
    }
    Ok(())
}

#[cfg(not(target_arch = "wasm32"))]
fn dispatch_parallel(job: &ParallelJob) -> Result<(), DecodeError> {
    let nthreads = job.nthreads;
    let ptr = job as *const ParallelJob as usize;
    let mut failed = false;
    std::thread::scope(|scope| {
        let handles: Vec<_> = (1..nthreads)
            .map(|thread_idx| {
                scope.spawn(move || {
                    let job = unsafe { &*(ptr as *const ParallelJob) };
                    if run_parallel_rows(job, thread_idx).is_err() {
                        job.error.store(1, Ordering::Release);
                    }
                })
            })
            .collect();
        if run_parallel_rows(job, 0).is_err() {
            job.error.store(1, Ordering::Release);
        }
        for handle in handles {
            if handle.join().is_err() {
                failed = true;
            }
        }
    });
    if failed || job.error.load(Ordering::Acquire) != 0 {
        return Err(DecodeError::InvalidData);
    }
    Ok(())
}

#[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
#[allow(clippy::too_many_arguments)]
fn decode_slice_segment_parallel(
    pic: &mut Picture,
    sps: &Sps,
    pps: &Pps,
    sh: &SliceHeader,
    rbsp: &[u8],
    refs_l0: &[Option<&Picture>],
    refs_l1: &[Option<&Picture>],
    ref_pocs_l0: &[i32],
    ref_pocs_l1: &[i32],
    ref_is_lt_l0: &[bool],
    ref_is_lt_l1: &[bool],
    collocated: Option<&Picture>,
    poc: i32,
    recorded_slice_addr: i32,
    weighted: bool,
    epb_positions: &[u32],
) -> Result<(), DecodeError> {
    let w_ctbs = sps.pic_width_in_ctbs() as usize;
    let h_ctbs = sps.pic_height_in_ctbs() as usize;
    let nthreads = parallel_threads().max(1);
    let row_offsets = parallel_row_offsets(sh, epb_positions, rbsp.len(), h_ctbs)?;
    let mut snapshots: Vec<Contexts> = Vec::with_capacity(h_ctbs);
    for _ in 0..h_ctbs {
        snapshots.push(Contexts::new(sh.slice_type, sh.slice_qp_y, sh.cabac_init));
    }
    let progress: Vec<AtomicU32> = (0..h_ctbs).map(|_| AtomicU32::new(0)).collect();
    let job = ParallelJob {
        sps: sps as *const Sps,
        pps: pps as *const Pps,
        sh: sh as *const SliceHeader,
        rbsp: rbsp.as_ptr(),
        rbsp_len: rbsp.len(),
        pic: pic as *mut Picture,
        refs_l0: refs_l0.as_ptr() as *const Option<&'static Picture>,
        refs_l0_len: refs_l0.len(),
        refs_l1: refs_l1.as_ptr() as *const Option<&'static Picture>,
        refs_l1_len: refs_l1.len(),
        ref_pocs: [
            (ref_pocs_l0.as_ptr(), ref_pocs_l0.len()),
            (ref_pocs_l1.as_ptr(), ref_pocs_l1.len()),
        ],
        ref_is_lt: [
            (ref_is_lt_l0.as_ptr(), ref_is_lt_l0.len()),
            (ref_is_lt_l1.as_ptr(), ref_is_lt_l1.len()),
        ],
        collocated: collocated.map_or(std::ptr::null(), |p| p as *const Picture),
        poc,
        recorded_slice_addr,
        weighted,
        epb_positions: epb_positions.as_ptr(),
        epb_positions_len: epb_positions.len(),
        w_ctbs,
        h_ctbs,
        nthreads,
        row_offsets: row_offsets.as_ptr(),
        snapshots: snapshots.as_mut_ptr(),
        progress: progress.as_ptr() as *mut AtomicU32,
        threads_done: AtomicU32::new(0),
        error: AtomicU32::new(0),
    };
    acquire_parallel_lock();
    let result = dispatch_parallel(&job);
    release_parallel_lock();
    result
}

#[allow(clippy::too_many_arguments)]
fn apply_residual_block(
    pic: &mut Picture,
    sps: &Sps,
    plane: usize,
    x: usize,
    y: usize,
    log2_size: u8,
    block: &ResidualBlock,
    coeffs: &mut [i32],
    is_intra_luma_4x4: bool,
) {
        let size = 1usize << log2_size;
        let bd = if plane == 0 { sps.bit_depth_luma } else { sps.bit_depth_chroma } as u32;
        if plane >= 3 || pic.plane_w[plane] == 0 || pic.plane_h[plane] == 0 {
            return;
        }
        if block.max_abs == 0 {
            return;
        }
        let pw = pic.plane_w[plane];
        let ph = pic.plane_h[plane];
        if x >= pw || y >= ph {
            return;
        }
        let w = size.min(pw - x);
        let h = size.min(ph - y);
        let stride = pic.strides[plane];
        let max = ((1i32 << bd) - 1) as i32;
        if !block.transform_skip && !block.transquant_bypass && block.max_abs <= 700_000 && (2..=5).contains(&log2_size) {
            let dst = &mut pic.planes[plane];
            inverse_transform_add_i32_bounded(
                coeffs,
                log2_size,
                bd,
                is_intra_luma_4x4,
                block.nz_cols,
                block.nz_rows,
                sps.range_ext.extended_precision_processing,
                dst,
                stride,
                x,
                y,
                w,
                h,
                max,
            );
            return;
        }
        if !block.transform_skip && !block.transquant_bypass {
            inverse_transform_i32_bounded(
                coeffs,
                log2_size,
                bd,
                is_intra_luma_4x4,
                block.nz_cols,
                block.nz_rows,
                block.max_abs,
                sps.range_ext.extended_precision_processing,
            );
        }
        let dst = &mut pic.planes[plane];
        add_residual_rows(coeffs, dst, stride, x, y, size, w, h, max);
    }


pub fn decode_slice_segment(
    pic: &mut Picture,
    sps: &Sps,
    pps: &Pps,
    sh: &SliceHeader,
    rbsp: &[u8],
    refs_l0: &[Option<&Picture>],
    refs_l1: &[Option<&Picture>],
    ref_pocs_l0: &[i32],
    ref_pocs_l1: &[i32],
    ref_is_lt_l0: &[bool],
    ref_is_lt_l1: &[bool],
    collocated: Option<&Picture>,
    poc: i32,
    recorded_slice_addr: i32,
    weighted: bool,
    epb_positions: &[u32],
) -> Result<(), DecodeError> {
    #[cfg(any(not(target_arch = "wasm32"), target_feature = "atomics"))]
    if parallel_eligible(sps, pps, sh) {
        return decode_slice_segment_parallel(
            pic,
            sps,
            pps,
            sh,
            rbsp,
            refs_l0,
            refs_l1,
            ref_pocs_l0,
            ref_pocs_l1,
            ref_is_lt_l0,
            ref_is_lt_l1,
            collocated,
            poc,
            recorded_slice_addr,
            weighted,
            epb_positions,
        );
    }
    let cabac = Cabac::new(rbsp, sh.header_bytes).map_err(|_| DecodeError::InvalidData)?;
    let ctxs = Contexts::new(sh.slice_type, sh.slice_qp_y, sh.cabac_init);
    let ref_pocs = [ref_pocs_l0, ref_pocs_l1];
    let ref_is_lt = [ref_is_lt_l0, ref_is_lt_l1];
    let mut dec = SliceDecoder::new(
        sps,
        pps,
        sh,
        cabac,
        ctxs,
        pic,
        refs_l0,
        refs_l1,
        ref_pocs,
        ref_is_lt,
        collocated,
        poc,
        recorded_slice_addr,
        weighted,
        epb_positions,
    );
    let start = sh.segment_address;
    dec.decode_slice_data(start)?;
    Ok(())
}

pub fn _keep_types(_: Frame) {}
