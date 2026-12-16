use super::bitstream::BitReader;
use super::nal::{NalUnit, NalUnitType};
use super::params::{parse_st_ref_pic_set, ParseError, PResult, Pps, ShortTermRps, Sps};

#[derive(Debug, Clone, Default)]
pub struct LongTermRefPic {
    pub poc_lsb: u32,
    pub used_by_curr_pic: bool,
    pub delta_poc_msb_present: bool,
    pub delta_poc_msb_cycle: u32,
}

#[derive(Debug, Clone, Default)]
pub struct PredWeightTable {
    pub luma_log2_weight_denom: u8,
    pub chroma_log2_weight_denom: u8,
    pub luma_weight_l0: Vec<(i32, i32)>,
    pub luma_weight_l1: Vec<(i32, i32)>,
    pub chroma_weight_l0: Vec<[(i32, i32); 2]>,
    pub chroma_weight_l1: Vec<[(i32, i32); 2]>,
}

impl PredWeightTable {
    pub fn is_identity(&self) -> bool {
        let ld = 1i32 << self.luma_log2_weight_denom;
        let cd = 1i32 << self.chroma_log2_weight_denom;
        self.luma_weight_l0.iter().all(|&(w, o)| w == ld && o == 0)
            && self.luma_weight_l1.iter().all(|&(w, o)| w == ld && o == 0)
            && self
                .chroma_weight_l0
                .iter()
                .all(|e| e.iter().all(|&(w, o)| w == cd && o == 0))
            && self
                .chroma_weight_l1
                .iter()
                .all(|e| e.iter().all(|&(w, o)| w == cd && o == 0))
    }
}

#[derive(Debug, Clone, Default)]
pub struct SliceHeader {
    pub first_slice_segment: bool,
    pub no_output_of_prior_pics: bool,
    pub pps_id: u32,
    pub dependent_slice_segment: bool,
    pub segment_address: u32,
    pub slice_type: u8,
    pub pic_output_flag: bool,
    pub colour_plane_id: u8,
    pub pic_order_cnt_lsb: u32,
    pub short_term_ref_pic_set_sps_flag: bool,
    pub short_term_ref_pic_set_idx: u32,
    pub rps: ShortTermRps,
    pub long_term: Vec<LongTermRefPic>,
    pub slice_temporal_mvp_enabled: bool,
    pub sao_luma: bool,
    pub sao_chroma: bool,
    pub num_ref_idx_l0_active: u32,
    pub num_ref_idx_l1_active: u32,
    pub mvd_l1_zero: bool,
    pub cabac_init: bool,
    pub collocated_from_l0: bool,
    pub collocated_ref_idx: u32,
    pub max_num_merge_cand: u32,
    pub list_mod_flag_l0: bool,
    pub list_entry_l0: Vec<u32>,
    pub list_mod_flag_l1: bool,
    pub list_entry_l1: Vec<u32>,
    pub pred_weight: PredWeightTable,
    pub slice_qp_delta: i32,
    pub slice_qp_y: i32,
    pub slice_cb_qp_offset: i32,
    pub slice_cr_qp_offset: i32,
    pub cu_chroma_qp_offset_enabled: bool,
    pub deblocking_disabled: bool,
    pub beta_offset_div2: i32,
    pub tc_offset_div2: i32,
    pub loop_filter_across_slices: bool,
    pub entry_point_offsets: Vec<u32>,
    pub header_bytes: usize,
    pub nal_type: NalUnitType,
    pub temporal_id: u8,
    pub poc: i32,
    pub received_sps: Option<Sps>,
}

fn ceil_log2(value: u32) -> u32 {
    if value <= 1 {
        0
    } else {
        32 - (value - 1).leading_zeros()
    }
}

fn parse_lt_ref_pic_set(br: &mut BitReader<'_>, sps: &Sps) -> PResult<Vec<LongTermRefPic>> {
    let num_sps = if sps.num_long_term_ref_pics_sps > 0 { br.read_ue()? } else { 0 };
    let num_pics = br.read_ue()?;
    if num_sps > sps.num_long_term_ref_pics_sps {
        return Err(ParseError::Invalid);
    }
    let total = num_sps + num_pics;
    if total > 64 {
        return Err(ParseError::Invalid);
    }
    let mut out = Vec::with_capacity(total as usize);
    for i in 0..total {
        let (poc_lsb, used) = if i < num_sps {
            let idx = if sps.num_long_term_ref_pics_sps > 1 {
                br.read_bits(ceil_log2(sps.num_long_term_ref_pics_sps))?
            } else {
                0
            };
            if idx >= sps.num_long_term_ref_pics_sps {
                return Err(ParseError::Invalid);
            }
            (
                sps.lt_ref_pic_poc_lsb_sps[idx as usize],
                sps.used_by_curr_pic_lt_sps[idx as usize],
            )
        } else {
            (
                br.read_bits(sps.log2_max_poc_lsb as u32)?,
                br.read_flag()?,
            )
        };
        let msb_present = br.read_flag()?;
        let cycle = if msb_present {
            br.read_ue()?
        } else {
            0
        };
        out.push(LongTermRefPic {
            poc_lsb,
            used_by_curr_pic: used,
            delta_poc_msb_present: msb_present,
            delta_poc_msb_cycle: cycle,
        });
    }
    Ok(out)
}

fn parse_pred_weight_table(
    br: &mut BitReader<'_>,
    slice_type: u8,
    l0_count: u32,
    l1_count: u32,
    sps: &Sps,
) -> PResult<PredWeightTable> {
    let mut wt = PredWeightTable::default();
    let luma_denom = br.read_ue()?;
    if luma_denom > 7 {
        return Err(ParseError::Invalid);
    }
    wt.luma_log2_weight_denom = luma_denom as u8;
    let chroma_denom = if sps.chroma_format_idc != 0 {
        let v = luma_denom as i32 + br.read_se()?;
        if !(0..=7).contains(&v) {
            return Err(ParseError::Invalid);
        }
        v as u8
    } else {
        luma_denom as u8
    };
    wt.chroma_log2_weight_denom = chroma_denom;
    let luma_den = 1i32 << luma_denom;
    let chroma_den = 1i32 << chroma_denom;
    let half_c = if sps.range_ext.high_precision_offsets_enabled {
        1i32 << (sps.bit_depth_chroma - 1)
    } else {
        128
    };
    for list in 0..if slice_type == 0 { 2 } else { 1 } {
        let count = if list == 0 { l0_count } else { l1_count };
        let mut luma_flags = Vec::with_capacity(count as usize);
        let mut chroma_flags = Vec::with_capacity(count as usize);
        for _ in 0..count {
            luma_flags.push(br.read_flag()?);
        }
        if sps.chroma_format_idc != 0 {
            for _ in 0..count {
                chroma_flags.push(br.read_flag()?);
            }
        }
        let mut luma = Vec::with_capacity(count as usize);
        let mut chroma = Vec::with_capacity(count as usize);
        for i in 0..count as usize {
            let (lw, lo) = if luma_flags[i] {
                let dw = br.read_se()?;
                let off = br.read_se()?;
                (luma_den + dw, off)
            } else {
                (luma_den, 0)
            };
            luma.push((lw, lo));
            let mut cw = [(chroma_den, 0); 2];
            if sps.chroma_format_idc != 0 && chroma_flags[i] {
                for j in 0..2 {
                    let dw = br.read_se()?;
                    let doff = br.read_se()?;
                    let w = chroma_den + dw;
                    let off = doff - ((half_c * w) >> chroma_denom) + half_c;
                    cw[j] = (w, off.clamp(-half_c, half_c - 1));
                }
            }
            chroma.push(cw);
        }
        if list == 0 {
            wt.luma_weight_l0 = luma;
            wt.chroma_weight_l0 = chroma;
        } else {
            wt.luma_weight_l1 = luma;
            wt.chroma_weight_l1 = chroma;
        }
    }
    Ok(wt)
}

pub fn parse_slice_header(nal: &NalUnit<'_>, sps: &Sps, pps: &Pps) -> PResult<SliceHeader> {
    let mut br = BitReader::new(&nal.rbsp);
    let mut sh = SliceHeader::default();
    sh.nal_type = nal.nal_type;
    sh.temporal_id = nal.temporal_id;
    sh.num_ref_idx_l0_active = pps.num_ref_idx_l0_default_active;
    sh.num_ref_idx_l1_active = pps.num_ref_idx_l1_default_active;
    sh.max_num_merge_cand = 5;
    sh.pic_output_flag = true;
    sh.first_slice_segment = br.read_flag()?;
    if nal.nal_type.is_irap() {
        sh.no_output_of_prior_pics = br.read_flag()?;
    }
    sh.pps_id = br.read_ue()?;
    if sh.pps_id != pps.id {
        return Err(ParseError::Invalid);
    }
    if !sh.first_slice_segment {
        if pps.dependent_slice_segments_enabled {
            sh.dependent_slice_segment = br.read_flag()?;
        }
        let bits = ceil_log2(sps.total_ctbs());
        if bits > 0 {
            sh.segment_address = br.read_bits(bits)?;
        }
        if sh.segment_address >= sps.total_ctbs() {
            return Err(ParseError::Invalid);
        }
    }
    if !sh.dependent_slice_segment {
        if pps.num_extra_slice_header_bits > 0 {
            br.skip_bits(pps.num_extra_slice_header_bits as usize)?;
        }
        sh.slice_type = br.read_ue()? as u8;
        if sh.slice_type > 2 {
            return Err(ParseError::Invalid);
        }
        if nal.nal_type.is_irap() && sh.slice_type != 2 {
            return Err(ParseError::Invalid);
        }
        if pps.output_flag_present {
            sh.pic_output_flag = br.read_flag()?;
        }
        if sps.separate_colour_plane {
            sh.colour_plane_id = br.read_bits(2)? as u8;
        }
        let is_idr = matches!(nal.nal_type, NalUnitType::IdrWRadl | NalUnitType::IdrNLp);
        if !is_idr {
            sh.pic_order_cnt_lsb = br.read_bits(sps.log2_max_poc_lsb as u32)?;
            sh.short_term_ref_pic_set_sps_flag = br.read_flag()?;
            if sh.short_term_ref_pic_set_sps_flag {
                if sps.num_short_term_ref_pic_sets == 0 {
                    return Err(ParseError::Invalid);
                }
                if sps.num_short_term_ref_pic_sets > 1 {
                    sh.short_term_ref_pic_set_idx = br.read_bits(ceil_log2(sps.num_short_term_ref_pic_sets))?;
                }
                if sh.short_term_ref_pic_set_idx >= sps.num_short_term_ref_pic_sets {
                    return Err(ParseError::Invalid);
                }
                sh.rps = sps.short_term_rps[sh.short_term_ref_pic_set_idx as usize].clone();
            } else {
                sh.rps = parse_st_ref_pic_set(
                    &mut br,
                    sps.num_short_term_ref_pic_sets as usize,
                    sps.num_short_term_ref_pic_sets as usize,
                    &sps.short_term_rps,
                )?;
            }
            if sps.long_term_ref_pics_present {
                sh.long_term = parse_lt_ref_pic_set(&mut br, sps)?;
            }
            if sps.temporal_mvp_enabled {
                sh.slice_temporal_mvp_enabled = br.read_flag()?;
            }
        }
        if sps.sao_enabled {
            sh.sao_luma = br.read_flag()?;
            sh.sao_chroma = br.read_flag()?;
        }
        if sh.slice_type != 2 {
            if br.read_flag()? {
                sh.num_ref_idx_l0_active = br.read_ue()? + 1;
                if sh.slice_type == 0 {
                    sh.num_ref_idx_l1_active = br.read_ue()? + 1;
                }
            }
            if sh.num_ref_idx_l0_active > 16 || sh.num_ref_idx_l1_active > 16 {
                return Err(ParseError::Invalid);
            }
            let num_poc_total_curr = {
                let mut n = 0;
                for flag in sh.rps.used_by_curr_pic_s0.iter().chain(sh.rps.used_by_curr_pic_s1.iter()) {
                    if *flag { n += 1; }
                }
                for lt in &sh.long_term {
                    if lt.used_by_curr_pic { n += 1; }
                }
                n
            };
            if pps.lists_modification_present && num_poc_total_curr > 1 {
                let bits = ceil_log2(num_poc_total_curr as u32);
                sh.list_mod_flag_l0 = br.read_flag()?;
                if sh.list_mod_flag_l0 {
                    for _ in 0..sh.num_ref_idx_l0_active {
                        sh.list_entry_l0.push(if bits > 0 { br.read_bits(bits)? } else { 0 });
                    }
                }
                if sh.slice_type == 0 {
                    sh.list_mod_flag_l1 = br.read_flag()?;
                    if sh.list_mod_flag_l1 {
                        for _ in 0..sh.num_ref_idx_l1_active {
                            sh.list_entry_l1.push(if bits > 0 { br.read_bits(bits)? } else { 0 });
                        }
                    }
                }
            }
            if sh.slice_type == 0 {
                sh.mvd_l1_zero = br.read_flag()?;
            }
            if pps.cabac_init_present {
                sh.cabac_init = br.read_flag()?;
            }
            if sh.slice_temporal_mvp_enabled {
                if sh.slice_type == 0 {
                    sh.collocated_from_l0 = br.read_flag()?;
                } else {
                    sh.collocated_from_l0 = true;
                }
                let max_list = if sh.collocated_from_l0 {
                    sh.num_ref_idx_l0_active
                } else {
                    sh.num_ref_idx_l1_active
                };
                if max_list > 1 {
                    sh.collocated_ref_idx = br.read_ue()?;
                }
            }
            if (pps.weighted_pred && sh.slice_type == 1) || (pps.weighted_bipred && sh.slice_type == 0) {
                sh.pred_weight = parse_pred_weight_table(
                    &mut br,
                    sh.slice_type,
                    sh.num_ref_idx_l0_active,
                    sh.num_ref_idx_l1_active,
                    sps,
                )?;
            }
            let five_minus = br.read_ue()?;
            if five_minus > 4 {
                return Err(ParseError::Invalid);
            }
            sh.max_num_merge_cand = 5 - five_minus;
        }
        sh.slice_qp_delta = br.read_se()?;
        sh.slice_qp_y = pps.init_qp + sh.slice_qp_delta;
        if pps.slice_chroma_qp_offsets_present {
            sh.slice_cb_qp_offset = br.read_se()?;
            sh.slice_cr_qp_offset = br.read_se()?;
        }
        if pps.chroma_qp_offset_list_enabled {
            sh.cu_chroma_qp_offset_enabled = br.read_flag()?;
        }
        sh.deblocking_disabled = pps.deblocking_filter_disabled;
        sh.beta_offset_div2 = pps.beta_offset_div2;
        sh.tc_offset_div2 = pps.tc_offset_div2;
        if pps.deblocking_filter_override_enabled {
            if br.read_flag()? {
                sh.deblocking_disabled = br.read_flag()?;
                if !sh.deblocking_disabled {
                    sh.beta_offset_div2 = br.read_se()?;
                    sh.tc_offset_div2 = br.read_se()?;
                }
            }
        }
        sh.loop_filter_across_slices = pps.loop_filter_across_slices_enabled;
        if pps.loop_filter_across_slices_enabled
            && (sh.sao_luma || sh.sao_chroma || !sh.deblocking_disabled)
        {
            sh.loop_filter_across_slices = br.read_flag()?;
        }
    }
    if pps.tiles_enabled || pps.entropy_coding_sync_enabled {
        let num_offsets = br.read_ue()?;
        if num_offsets > 0 {
            let len_minus1 = br.read_ue()?;
            if len_minus1 >= 32 {
                return Err(ParseError::Invalid);
            }
            let mut cumulative = 0u32;
            for _ in 0..num_offsets {
                let v = br.read_bits(len_minus1 + 1)?;
                cumulative = cumulative.checked_add(v + 1).ok_or(ParseError::Invalid)?;
                sh.entry_point_offsets.push(cumulative);
            }
        }
    }
    if pps.slice_segment_header_extension_present {
        let len = br.read_ue()?;
        if len > 256 {
            return Err(ParseError::Invalid);
        }
        br.skip_bits(len as usize * 8)?;
    }
    if !br.read_flag()? {
        return Err(ParseError::Invalid);
    }
    while br.position() % 8 != 0 {
        if br.read_flag()? {
            return Err(ParseError::Invalid);
        }
    }
    sh.header_bytes = br.position() / 8;
    Ok(sh)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::codec::params::{parse_pps, parse_sps};
    use crate::codec::nal::parse_annex_b;

    #[test]
    fn parses_fixture_slice_headers() {
        let data = include_bytes!("../../../../tests/fixtures/yuv420_x265_tiny_inter_8b.hevc");
        let nals = parse_annex_b(data);
        let mut sps = None;
        let mut pps = None;
        for nal in &nals {
            if nal.nal_type == NalUnitType::Sps {
                sps = Some(parse_sps(&nal.rbsp).unwrap());
            } else if nal.nal_type == NalUnitType::Pps {
                pps = Some(parse_pps(&nal.rbsp).unwrap());
            }
        }
        let sps = sps.unwrap();
        let pps = pps.unwrap();
        let mut types = Vec::new();
        for nal in &nals {
            if nal.nal_type.is_vcl() {
                let sh = parse_slice_header(nal, &sps, &pps).unwrap();
                types.push((sh.slice_type, sh.pic_order_cnt_lsb, sh.slice_qp_y, sh.header_bytes));
            }
        }
        assert_eq!(types.len(), 12);
        assert_eq!(types[0].0, 2);
        assert_eq!(types[0].1, 0);
    }
}
