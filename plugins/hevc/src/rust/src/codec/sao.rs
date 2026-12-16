use super::cabac::{Cabac, Contexts};
use super::cabac_tables::ctx;
use super::params::{Pps, Sps};
use super::slice::SliceHeader;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum SaoType {
    #[default]
    NotApplied,
    Band,
    Edge,
}

#[derive(Debug, Clone, Default)]
pub struct SaoParams {
    pub type_idx: [SaoType; 3],
    pub offset_val: [[i32; 5]; 3],
    pub eo_class: [u8; 3],
    pub band_position: [u8; 3],
}

#[allow(clippy::too_many_arguments)]
pub fn decode_sao_param(
    cabac: &mut Cabac,
    ctxs: &mut Contexts,
    sps: &Sps,
    pps: &Pps,
    sh: &SliceHeader,
    left_avail: bool,
    up_avail: bool,
    left_sao: Option<&SaoParams>,
    up_sao: Option<&SaoParams>,
) -> SaoParams {
    if !sh.sao_luma && !sh.sao_chroma {
        return SaoParams::default();
    }
    let mut sao_merge_left = 0u32;
    let mut sao_merge_up = 0u32;
    if left_avail {
        sao_merge_left = cabac.decode_bin(&mut ctxs.state[ctx::SAO_MERGE_FLAG]);
    }
    if up_avail && sao_merge_left == 0 {
        sao_merge_up = cabac.decode_bin(&mut ctxs.state[ctx::SAO_MERGE_FLAG]);
    }
    if sao_merge_left != 0 {
        return left_sao.cloned().unwrap_or_default();
    }
    if sao_merge_up != 0 {
        return up_sao.cloned().unwrap_or_default();
    }
    let mut sao = SaoParams::default();
    for c_idx in 0..3 {
        let enabled = if c_idx == 0 { sh.sao_luma } else { sh.sao_chroma };
        if !enabled {
            continue;
        }
        if c_idx == 2 {
            sao.type_idx[2] = sao.type_idx[1];
            sao.eo_class[2] = sao.eo_class[1];
        } else {
            let bit = cabac.decode_bin(&mut ctxs.state[ctx::SAO_TYPE_IDX]);
            sao.type_idx[c_idx] = if bit == 0 {
                SaoType::NotApplied
            } else if cabac.bypass() == 0 {
                SaoType::Band
            } else {
                SaoType::Edge
            };
        }
        if sao.type_idx[c_idx] == SaoType::NotApplied {
            continue;
        }
        let bd = if c_idx == 0 { sps.bit_depth_luma } else { sps.bit_depth_chroma };
        let length = (1u32 << (bd.min(10) - 5)) - 1;
        let mut abs = [0u32; 4];
        for v in abs.iter_mut() {
            while *v < length && cabac.bypass() != 0 {
                *v += 1;
            }
        }
        let scale_luma = pps.range_ext.as_ref().map(|r| r.log2_sao_offset_scale_luma).unwrap_or(0);
        let scale_chroma = pps.range_ext.as_ref().map(|r| r.log2_sao_offset_scale_chroma).unwrap_or(0);
        let scale = if c_idx == 0 { scale_luma } else { scale_chroma };
        if sao.type_idx[c_idx] == SaoType::Band {
            let mut signs = [0u32; 4];
            for i in 0..4 {
                if abs[i] != 0 {
                    signs[i] = cabac.bypass();
                }
            }
            let mut bp = cabac.bypass();
            for _ in 0..4 {
                bp = (bp << 1) | cabac.bypass();
            }
            sao.band_position[c_idx] = bp as u8;
            for i in 0..4 {
                let v = abs[i] as i32;
                sao.offset_val[c_idx][i + 1] = if signs[i] != 0 { -v } else { v } << scale;
            }
        } else {
            if c_idx != 2 {
                let hi = cabac.bypass();
                let lo = cabac.bypass();
                sao.eo_class[c_idx] = ((hi << 1) | lo) as u8;
            }
            for i in 0..4 {
                let v = abs[i] as i32;
                sao.offset_val[c_idx][i + 1] = if i > 1 { -v } else { v } << scale;
            }
        }
    }
    sao
}
