use super::cabac::{Cabac, Contexts};
use super::cabac_tables::ctx;
use super::params::{Pps, Sps};
use super::scan::{scan_inv_4, scan_inv_cg, scan_table_4, scan_table_cg, ScanOrder};
use super::scaling::{matrix_scale, resolve_matrix};

const SIG_CTX_IDX_MAP: [u8; 80] = [
    0, 1, 4, 5, 2, 3, 4, 5, 6, 6, 8, 8, 7, 7, 8, 8,
    1, 1, 1, 0, 1, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0,
    2, 2, 2, 2, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0,
    2, 1, 0, 0, 2, 1, 0, 0, 2, 1, 0, 0, 2, 1, 0, 0,
    2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
];

const LEVEL_SCALE: [i64; 6] = [40, 45, 51, 57, 64, 72];

#[derive(Debug, Clone)]
pub struct ResidualBlock {
    pub coeffs: Vec<i32>,
    pub log2_size: u8,
    pub last_sig_x: u32,
    pub last_sig_y: u32,
    pub transform_skip: bool,
    pub transquant_bypass: bool,
    pub nz_cols: usize,
    pub nz_rows: usize,
    pub max_abs: i32,
}

fn decode_last_sig_prefix(cabac: &mut Cabac, ctxs: &mut Contexts, c_idx: usize, log2_size: u8) -> (u32, u32) {
    let max = log2_size as u32 * 2 - 1;
    let (ctx_offset, ctx_shift) = if c_idx == 0 {
        (3 * (log2_size as u32 - 2) + ((log2_size as u32 - 1) >> 2), (log2_size as u32 + 1) >> 2)
    } else {
        (15, log2_size as u32 - 2)
    };
    let mut prefixes = [0u32; 2];
    for p in 0..2 {
        let base = if p == 0 {
            ctx::LAST_SIGNIFICANT_COEFF_X_PREFIX
        } else {
            ctx::LAST_SIGNIFICANT_COEFF_Y_PREFIX
        };
        let mut prefix = 0u32;
        while prefix < max {
            let inc = (prefix >> ctx_shift) + ctx_offset;
            let bit = cabac.decode_bin(&mut ctxs.state[base + inc as usize]);
            if bit == 0 {
                break;
            }
            prefix += 1;
        }
        prefixes[p] = prefix;
    }
    (prefixes[0], prefixes[1])
}

fn last_sig_value(prefix: u32, cabac: &mut Cabac) -> u32 {
    if prefix > 3 {
        let len = (prefix >> 1) - 1;
        let mut suffix = 0u32;
        for _ in 0..len {
            suffix = (suffix << 1) | cabac.bypass();
        }
        (1u32 << len) * (2 + (prefix & 1)) + suffix
    } else {
        prefix
    }
}

fn decode_coeff_remaining(cabac: &mut Cabac, rice: u32) -> u32 {
    let mut prefix = 0u32;
    while prefix < 31 && cabac.bypass() != 0 {
        prefix += 1;
    }
    if prefix < 3 {
        let mut suffix = 0u32;
        for _ in 0..rice {
            suffix = (suffix << 1) | cabac.bypass();
        }
        (prefix << rice) + suffix
    } else {
        let n = prefix - 3;
        let mut suffix = 0u64;
        for _ in 0..(n + rice).min(32) {
            suffix = (suffix << 1) | cabac.bypass() as u64;
        }
        ((((1u64 << n) + 2) << rice) + suffix).min(u32::MAX as u64) as u32
    }
}

pub fn chroma_qp(qp_y: i32, offset: i32, chroma_array_type: u32, bit_depth_c: u8) -> i32 {
    let bd_off = 6 * (bit_depth_c as i32 - 8);
    let qpi = (qp_y + offset).clamp(-bd_off, 57);
    if chroma_array_type == 1 {
        if qpi < 30 {
            qpi
        } else if qpi > 43 {
            qpi - 6
        } else {
            const QP_C: [i32; 14] = [29, 30, 31, 32, 33, 33, 34, 34, 35, 35, 36, 36, 37, 37];
            QP_C[(qpi - 30) as usize]
        }
    } else {
        qpi.min(51)
    }
}

pub fn pick_scan_order(log2_size: u8, intra_mode: u8) -> ScanOrder {
    if log2_size > 3 {
        return ScanOrder::Diag;
    }
    if (6..=14).contains(&intra_mode) {
        ScanOrder::Vert
    } else if (22..=30).contains(&intra_mode) {
        ScanOrder::Horiz
    } else {
        ScanOrder::Diag
    }
}

fn decode_sig_coeff(cabac: &mut Cabac, ctxs: &mut Contexts, x: usize, y: usize, offset: usize, map: &[u8]) -> u32 {
    let inc = map[(y << 2) + x] as usize + offset;
    cabac.decode_bin(&mut ctxs.state[ctx::SIGNIFICANT_COEFF_FLAG + inc])
}

#[allow(clippy::too_many_arguments)]
pub fn decode_residual_coding(
    cabac: &mut Cabac,
    ctxs: &mut Contexts,
    sps: &Sps,
    pps: &Pps,
    log2_size: u8,
    plane: usize,
    qp: i32,
    scan_order: ScanOrder,
    is_intra: bool,
    intra_mode: u8,
    cu_transquant_bypass: bool,
) -> ResidualBlock {
    let c_idx = plane;
    let skip_allowed = !cu_transquant_bypass
        && pps.transform_skip_enabled
        && u32::from(log2_size) <= pps.range_ext.as_ref().map(|r| 2 + r.log2_max_transform_skip_block_size_minus2).unwrap_or(2);
    let transform_skip = skip_allowed
        && cabac.decode_bin(&mut ctxs.state[ctx::TRANSFORM_SKIP_FLAG + usize::from(c_idx != 0)]) != 0;
    let rext = &sps.range_ext;
    let chroma_inc = usize::from(c_idx != 0);
    let explicit_rdpcm = !is_intra
        && rext.explicit_rdpcm_enabled
        && (transform_skip || cu_transquant_bypass)
        && cabac.decode_bin(&mut ctxs.state[ctx::EXPLICIT_RDPCM_FLAG + chroma_inc]) != 0;
    let mut rdpcm_vertical = false;
    if explicit_rdpcm {
        rdpcm_vertical = cabac.decode_bin(&mut ctxs.state[ctx::EXPLICIT_RDPCM_DIR_FLAG + chroma_inc]) != 0;
    }
    let implicit_rdpcm = is_intra
        && rext.implicit_rdpcm_enabled
        && (transform_skip || cu_transquant_bypass)
        && (intra_mode == 10 || intra_mode == 26);
    if implicit_rdpcm {
        rdpcm_vertical = intra_mode == 26;
    }
    let rdpcm = explicit_rdpcm || implicit_rdpcm;
    let single_sig_ctx = rext.transform_skip_context_enabled && (transform_skip || cu_transquant_bypass);
    let persistent_rice = rext.persistent_rice_adaptation;
    let sb_type = 2 * usize::from(c_idx == 0) + usize::from(transform_skip || cu_transquant_bypass);

    let (px, py) = decode_last_sig_prefix(cabac, ctxs, c_idx, log2_size);
    let mut last_x = last_sig_value(px, cabac);
    let mut last_y = last_sig_value(py, cabac);
    if scan_order == ScanOrder::Vert {
        std::mem::swap(&mut last_x, &mut last_y);
    }
    let size = 1usize << log2_size;
    let cg_size = (size / 4).max(1);
    let last_cg_x = last_x as usize / 4;
    let last_cg_y = last_y as usize / 4;

    let within = scan_table_4(scan_order);
    let cg_order = if scan_order == ScanOrder::Diag || log2_size > 3 {
        ScanOrder::Diag
    } else {
        scan_order
    };
    let (cg_scan, last_cg_idx) = if log2_size == 2 {
        (&scan_table_cg(1, cg_order)[..], 0usize)
    } else {
        (
            scan_table_cg(cg_size, cg_order),
            scan_inv_cg(cg_size, cg_order, last_cg_x, last_cg_y),
        )
    };
    let last_within = scan_inv_4(scan_order, last_x as usize % 4, last_y as usize % 4);
    let num_coeff = last_cg_idx * 16 + last_within + 1;

    let bd = if c_idx == 0 { sps.bit_depth_luma } else { sps.bit_depth_chroma } as i32;
    let bd_off = 6 * (bd - 8);
    let qp_bd = (qp + bd_off).max(0);
    let level_scale = LEVEL_SCALE[(qp_bd % 6) as usize] << (qp_bd / 6).min(31);
    let shift = (bd + log2_size as i32 - 5).max(0) as u32;
    let add = if shift > 0 { 1i64 << (shift - 1) } else { 0 };
    let transform_skip_extra_shift = if transform_skip {
        (15 - bd - log2_size as i32).max(0)
    } else {
        0
    };
    let scaling = resolve_matrix(sps, pps, log2_size, c_idx, is_intra);
    let no_scaling = scaling.is_none();
    let scale_const = level_scale * 16;
    let range_shift = if rext.extended_precision_processing { 15.max(bd + 6) } else { 15 };
    let coeff_min = -(1i64 << range_shift);
    let coeff_max = (1i64 << range_shift) - 1;
    let mut coeffs = vec![0i32; size * size];
    let mut sig_cg_bits = 0u64;
    let mut greater1_ctx = 1u32;
    let mut max_coeff_x = 0usize;
    let mut max_coeff_y = 0usize;
    let mut has_coeff = false;
    let mut max_abs_val = 0i32;

    for i in (0..=last_cg_idx).rev() {
        let (cg_x, cg_y) = cg_scan[i];
        let cg_pos = cg_y * cg_size + cg_x;
        let mut implicit_nz = false;
        if i < last_cg_idx && i > 0 {
            let mut cg_ctx = 0u32;
            if cg_x + 1 < cg_size && ((sig_cg_bits >> (cg_pos + 1)) & 1) != 0 {
                cg_ctx += 1;
            }
            if cg_y + 1 < cg_size && ((sig_cg_bits >> (cg_pos + cg_size)) & 1) != 0 {
                cg_ctx += 1;
            }
            let inc = cg_ctx.min(1) as usize + if c_idx != 0 { 2 } else { 0 };
            let flag = cabac.decode_bin(&mut ctxs.state[ctx::SIGNIFICANT_COEFF_GROUP_FLAG + inc]);
            if flag != 0 {
                sig_cg_bits |= 1u64 << cg_pos;
            }
            implicit_nz = true;
        } else {
            let sig = (cg_x == last_cg_x && cg_y == last_cg_y) || (cg_x == 0 && cg_y == 0);
            if sig {
                sig_cg_bits |= 1u64 << cg_pos;
            }
        }
        let mut prev_sig = 0u32;
        if cg_x + 1 < cg_size && ((sig_cg_bits >> (cg_pos + 1)) & 1) != 0 {
            prev_sig |= 1;
        }
        if cg_y + 1 < cg_size && ((sig_cg_bits >> (cg_pos + cg_size)) & 1) != 0 {
            prev_sig |= 2;
        }
        let last_scan_pos = num_coeff as i32 - (i * 16) as i32 - 1;
        let mut sig_positions = [0usize; 16];
        let mut n_end = 0usize;
        let n_end_initial = if i == last_cg_idx {
            sig_positions[n_end] = last_scan_pos as usize;
            n_end += 1;
            last_scan_pos - 1
        } else {
            15
        };
        if ((sig_cg_bits >> cg_pos) & 1) != 0 && n_end_initial >= 0 {
            let mut scf_offset = if c_idx != 0 { 27 } else { 0 };
            let map: &[u8] = if single_sig_ctx {
                scf_offset = if c_idx == 0 { 40 } else { 41 };
                &SIG_CTX_IDX_MAP[64..80]
            } else if log2_size == 2 {
                &SIG_CTX_IDX_MAP[0..16]
            } else {
                let map_idx = ((prev_sig + 1) << 4) as usize;
                if c_idx == 0 {
                    if cg_x > 0 || cg_y > 0 {
                        scf_offset += 3;
                    }
                    if log2_size == 3 {
                        scf_offset += if scan_order == ScanOrder::Diag { 9 } else { 15 };
                    } else {
                        scf_offset += 21;
                    }
                } else if log2_size == 3 {
                    scf_offset += 9;
                } else {
                    scf_offset += 12;
                }
                &SIG_CTX_IDX_MAP[map_idx..map_idx + 16]
            };
            let mut n = n_end_initial;
            while n > 0 {
                let (x, y) = within[n as usize];
                if decode_sig_coeff(cabac, ctxs, x, y, scf_offset, map) != 0 {
                    sig_positions[n_end] = n as usize;
                    n_end += 1;
                    implicit_nz = false;
                }
                n -= 1;
            }
            if !implicit_nz {
                let scf0 = if single_sig_ctx {
                    if c_idx == 0 { 42 } else { 43 }
                } else if i == 0 {
                    if c_idx == 0 { 0 } else { 27 }
                } else {
                    2 + scf_offset
                };
                let bit = cabac.decode_bin(&mut ctxs.state[ctx::SIGNIFICANT_COEFF_FLAG + scf0]);
                if bit != 0 {
                    sig_positions[n_end] = 0;
                    n_end += 1;
                }
            } else {
                sig_positions[n_end] = 0;
                n_end += 1;
            }
        }
        if n_end == 0 {
            continue;
        }
        let mut ctx_set = if i > 0 && c_idx == 0 { 2u32 } else { 0 };
        if i != last_cg_idx && greater1_ctx == 0 {
            ctx_set += 1;
        }
        greater1_ctx = 1;
        let mut gt1 = [0u8; 8];
        let mut first_gt1: i32 = -1;
        let mut escape = n_end > 8;
        let g1_count = n_end.min(8);
        for m in 0..g1_count {
            let inc = (ctx_set << 2) + greater1_ctx;
            let inc = inc as usize + if c_idx != 0 { 16 } else { 0 };
            let bit = cabac.decode_bin(&mut ctxs.state[ctx::COEFF_ABS_LEVEL_GREATER1_FLAG + inc]);
            gt1[m] = bit as u8;
            if bit != 0 {
                greater1_ctx = 0;
                if first_gt1 == -1 {
                    first_gt1 = m as i32;
                } else {
                    escape = true;
                }
            } else if greater1_ctx > 0 && greater1_ctx < 3 {
                greater1_ctx += 1;
            }
        }
        let last_nz_pos = sig_positions[0] as i32;
        let first_nz_pos = sig_positions[n_end - 1] as i32;
        if first_gt1 != -1 {
            let inc = ctx_set as usize + if c_idx != 0 { 4 } else { 0 };
            let gt2 = cabac.decode_bin(&mut ctxs.state[ctx::COEFF_ABS_LEVEL_GREATER2_FLAG + inc]);
            gt1[first_gt1 as usize] += gt2 as u8;
            escape |= gt2 != 0;
        }
        let sign_hidden = pps.sign_data_hiding_enabled
            && !cu_transquant_bypass
            && !rdpcm
            && last_nz_pos - first_nz_pos >= 4;
        if rext.cabac_bypass_alignment_enabled && escape {
            cabac.align_bypass();
        }
        let sign_nb = if sign_hidden { n_end - 1 } else { n_end };
        let mut sign_bits = 0u32;
        for _ in 0..sign_nb {
            sign_bits = (sign_bits << 1) | cabac.bypass();
        }
        if sign_nb < 16 {
            sign_bits <<= 16 - sign_nb;
        }
        let mut rice = if persistent_rice {
            (ctxs.stat_coeff[sb_type] as u32 / 4).min(31)
        } else {
            0
        };
        let mut rice_updated = false;
        let mut sum_abs: i64 = 0;
        for m in 0..n_end {
            let scan_idx = sig_positions[m];
            let (wx, wy) = within[scan_idx];
            let x = cg_x * 4 + wx;
            let y = cg_y * 4 + wy;
            has_coeff = true;
            if x > max_coeff_x { max_coeff_x = x; }
            if y > max_coeff_y { max_coeff_y = y; }
            let mut level: i64;
            if m < 8 {
                level = 1 + gt1[m] as i64;
                let needed = if m as i32 == first_gt1 { 3 } else { 2 };
                if level == needed {
                    let rem = decode_coeff_remaining(cabac, rice) as i64;
                    level += rem;
                    if level > (3i64 << rice) {
                        rice = if persistent_rice { (rice + 1).min(31) } else { (rice + 1).min(4) };
                    }
                    if persistent_rice && !rice_updated {
                        let init = ctxs.stat_coeff[sb_type] as u32 / 4;
                        let stat = &mut ctxs.stat_coeff[sb_type];
                        if rem >= (3i64 << init) {
                            *stat = stat.saturating_add(1);
                        } else if 2 * rem < (1i64 << init) && *stat > 0 {
                            *stat -= 1;
                        }
                        rice_updated = true;
                    }
                }
            } else {
                let rem = decode_coeff_remaining(cabac, rice) as i64;
                level = 1 + rem;
                if level > (3i64 << rice) {
                    rice = if persistent_rice { (rice + 1).min(31) } else { (rice + 1).min(4) };
                }
                if persistent_rice && !rice_updated {
                    let init = ctxs.stat_coeff[sb_type] as u32 / 4;
                    let stat = &mut ctxs.stat_coeff[sb_type];
                    if rem >= (3i64 << init) {
                        *stat = stat.saturating_add(1);
                    } else if 2 * rem < (1i64 << init) && *stat > 0 {
                        *stat -= 1;
                    }
                    rice_updated = true;
                }
            }
            if sign_hidden {
                sum_abs += level;
                if scan_idx as i32 == first_nz_pos && (sum_abs & 1) != 0 {
                    level = -level;
                }
            }
            if (sign_bits & 0x8000) != 0 {
                level = -level;
            }
            sign_bits = (sign_bits << 1) & 0xffff;
            let dq = if cu_transquant_bypass {
                level as i32
            } else {
                let mut v = if no_scaling {
                    ((level * scale_const + add) >> shift).clamp(coeff_min, coeff_max)
                } else {
                    let scale_m = match scaling {
                        Some((m, dc)) => matrix_scale(m, dc, log2_size, x, y),
                        None => 16,
                    };
                    ((level * level_scale * scale_m + add) >> shift).clamp(coeff_min, coeff_max)
                };
                if transform_skip && transform_skip_extra_shift > 0 {
                    let s = transform_skip_extra_shift;
                    v = (v + (1i64 << (s - 1))) >> s;
                }
                v.clamp(i32::MIN as i64, i32::MAX as i64) as i32
            };
            let adq = if dq < 0 { -(dq as i64) } else { dq as i64 };
            if adq > max_abs_val as i64 { max_abs_val = adq.min(i32::MAX as i64) as i32; }
            coeffs[y * size + x] = dq;
        }
    }
    if rdpcm {
        if rdpcm_vertical {
            for y in 1..size {
                for x in 0..size {
                    coeffs[y * size + x] = coeffs[y * size + x].wrapping_add(coeffs[(y - 1) * size + x]);
                }
            }
        } else {
            for y in 0..size {
                for x in 1..size {
                    coeffs[y * size + x] = coeffs[y * size + x].wrapping_add(coeffs[y * size + x - 1]);
                }
            }
        }
    }
    ResidualBlock {
        coeffs,
        log2_size,
        last_sig_x: last_x,
        last_sig_y: last_y,
        transform_skip,
        transquant_bypass: cu_transquant_bypass,
        nz_cols: if has_coeff { max_coeff_x + 1 } else { 0 },
        nz_rows: if has_coeff { max_coeff_y + 1 } else { 0 },
        max_abs: max_abs_val,
    }
}
