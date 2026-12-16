use super::params::{Pps, Sps};
use super::picture::{MvField, Picture};
use super::sao::SaoType;

#[cfg(target_arch = "wasm32")]
use core::arch::wasm32::*;

static BETA_TABLE: [i32; 52] = [
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
    0, 0, 0, 0, 0, 0, 6, 7, 8, 9,
    10, 11, 12, 13, 14, 15, 16, 17, 18, 20,
    22, 24, 26, 28, 30, 32, 34, 36, 38, 40,
    42, 44, 46, 48, 50, 52, 54, 56, 58, 60,
    62, 64,
];

static TC_TABLE: [i32; 54] = [
    0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
    1, 1, 1, 1, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4,
    5, 5, 6, 6, 7, 8, 9, 10, 11, 13, 14, 16, 18, 20, 22, 24,
];

fn beta_lookup(qp: i32, beta_offset: i32, bd: u8) -> i32 {
    let idx = (qp + beta_offset).clamp(0, 51) as usize;
    BETA_TABLE[idx] << (bd - 8)
}

fn tc_lookup(qp: i32, bs: i32, tc_offset: i32, bd: u8) -> i32 {
    let idx = (qp + 2 * (bs - 1) + tc_offset).clamp(0, 53) as usize;
    TC_TABLE[idx] << (bd - 8)
}

fn qp_c_map(qp_i: i32, chroma_array_type: u32) -> i32 {
    let qpi = qp_i.clamp(0, 57);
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

fn chroma_tc(
    qp_y: i32,
    qp_offset: i32,
    tc_offset: i32,
    bd: u8,
    chroma_array_type: u32,
) -> i32 {
    let qp = qp_c_map(qp_y + qp_offset, chroma_array_type);
    let idx = (qp + 2 + tc_offset).clamp(0, 53) as usize;
    TC_TABLE[idx] << (bd - 8)
}

fn deblock_offsets(pic: &Picture, sps: &Sps, x: usize, y: usize) -> (i32, i32, bool) {
    let ctb_log2 = sps.ctb_log2_size() as usize;
    let w = sps.pic_width_in_ctbs() as usize;
    let rs = (y >> ctb_log2) * w + (x >> ctb_log2);
    if rs >= pic.deblock_disabled.len() {
        return (0, 0, false);
    }
    (
        pic.deblock_beta[rs] as i32,
        pic.deblock_tc[rs] as i32,
        pic.deblock_disabled[rs],
    )
}

fn get_qp(pic: &Picture, x: usize, y: usize) -> i32 {
    let cx = (x / 4).min(pic.cell_w.saturating_sub(1));
    let cy = (y / 4).min(pic.cell_h.saturating_sub(1));
    pic.cells[cy * pic.cell_w + cx].qp_y as i32
}

fn cell_significant(c: &super::picture::Cell) -> bool {
    c.cbf_luma
}

pub(crate) fn inter_bs(a: &MvField, b: &MvField, ref_pocs: &[Vec<i32>; 2]) -> u8 {
    let ref_poc = |f: &MvField, list: usize| -> i32 {
        if f.pred_flag & (1 << list) == 0 {
            return -1;
        }
        let idx = f.ref_idx[list];
        if idx < 0 {
            return -1;
        }
        ref_pocs[list].get(idx as usize).copied().unwrap_or(-1)
    };
    let a_l0 = ref_poc(a, 0);
    let a_l1 = ref_poc(a, 1);
    let b_l0 = ref_poc(b, 0);
    let b_l1 = ref_poc(b, 1);
    let mv_diff = |m: (i16, i16), n: (i16, i16)| -> bool {
        (m.0 - n.0).abs() >= 4 || (m.1 - n.1).abs() >= 4
    };
    if a.pred_flag == 3 && b.pred_flag == 3 {
        if a_l0 == b_l0 && a_l0 == a_l1 && b_l0 == b_l1 {
            let oa = mv_diff((a.mv[0].x, a.mv[0].y), (b.mv[0].x, b.mv[0].y))
                || mv_diff((a.mv[1].x, a.mv[1].y), (b.mv[1].x, b.mv[1].y));
            let ob = mv_diff((a.mv[0].x, a.mv[0].y), (b.mv[1].x, b.mv[1].y))
                || mv_diff((a.mv[1].x, a.mv[1].y), (b.mv[0].x, b.mv[0].y));
            return if oa && ob { 1 } else { 0 };
        }
        if a_l0 == b_l0 && a_l1 == b_l1 {
            let d = mv_diff((a.mv[0].x, a.mv[0].y), (b.mv[0].x, b.mv[0].y))
                || mv_diff((a.mv[1].x, a.mv[1].y), (b.mv[1].x, b.mv[1].y));
            return if d { 1 } else { 0 };
        }
        if a_l1 == b_l0 && a_l0 == b_l1 {
            let d = mv_diff((a.mv[0].x, a.mv[0].y), (b.mv[1].x, b.mv[1].y))
                || mv_diff((a.mv[1].x, a.mv[1].y), (b.mv[0].x, b.mv[0].y));
            return if d { 1 } else { 0 };
        }
        return 1;
    }
    if a.pred_flag != 3 && b.pred_flag != 3 {
        let (amv, ap) = if a.pred_flag & 1 != 0 {
            ((a.mv[0].x, a.mv[0].y), a_l0)
        } else {
            ((a.mv[1].x, a.mv[1].y), a_l1)
        };
        let (bmv, bp) = if b.pred_flag & 1 != 0 {
            ((b.mv[0].x, b.mv[0].y), b_l0)
        } else {
            ((b.mv[1].x, b.mv[1].y), b_l1)
        };
        if ap == bp && !mv_diff(amv, bmv) { 0 } else { 1 }
    } else {
        1
    }
}

fn clip_sample(v: i32, bd: u8) -> u16 {
    v.clamp(0, (1i32 << bd) - 1) as u16
}

#[cfg(target_arch = "wasm32")]
#[inline(always)]
fn simd_clamped_add(old: v128, newv: v128, lim: v128, zero: v128) -> v128 {
    let d = i32x4_sub(newv, old);
    let nlim = i32x4_sub(zero, lim);
    i32x4_add(old, i32x4_min(i32x4_max(d, nlim), lim))
}

#[cfg(target_arch = "wasm32")]
#[inline(always)]
fn transpose4x4_i32(r0: v128, r1: v128, r2: v128, r3: v128) -> (v128, v128, v128, v128) {
    let t0 = i32x4_shuffle::<0, 4, 1, 5>(r0, r1);
    let t1 = i32x4_shuffle::<0, 4, 1, 5>(r2, r3);
    let t2 = i32x4_shuffle::<2, 6, 3, 7>(r0, r1);
    let t3 = i32x4_shuffle::<2, 6, 3, 7>(r2, r3);
    (
        i32x4_shuffle::<0, 1, 4, 5>(t0, t1),
        i32x4_shuffle::<2, 3, 6, 7>(t0, t1),
        i32x4_shuffle::<0, 1, 4, 5>(t2, t3),
        i32x4_shuffle::<2, 3, 6, 7>(t2, t3),
    )
}

#[cfg(target_arch = "wasm32")]
#[inline(always)]
unsafe fn store_vec4_u16(dst: *mut u16, v: v128, zero: v128) {
    let packed = i16x8_narrow_i32x4(v, zero);
    v128_store64_lane::<0>(packed, dst as *mut u64);
}

#[cfg(target_arch = "wasm32")]
#[inline(always)]
unsafe fn store_vec4_u16_strided(dst: *mut u16, stride: usize, v: v128, max: i32) {
    let mut lanes = [0i32; 4];
    v128_store(lanes.as_mut_ptr() as *mut v128, v);
    let mut p = dst;
    for l in 0..4 {
        *p = lanes[l].clamp(0, max) as u16;
        p = p.add(stride);
    }
}

#[cfg(target_arch = "wasm32")]
#[allow(clippy::too_many_arguments)]
fn filter_luma_edge_simd(
    pic: &mut Picture,
    plane: usize,
    x: usize,
    y: usize,
    vertical: bool,
    qp_avg: i32,
    bs0: i32,
    bs1: i32,
    beta_offset: i32,
    tc_offset: i32,
    check_bypass: bool,
) {
    let bd = if plane == 0 { pic.bit_depth_y } else { pic.bit_depth_c };
    let max_sample = (1i32 << bd) - 1;
    let tc0 = if bs0 != 0 { tc_lookup(qp_avg, bs0, tc_offset, bd) } else { 0 };
    let tc1 = if bs1 != 0 { tc_lookup(qp_avg, bs1, tc_offset, bd) } else { 0 };
    if tc0 == 0 && tc1 == 0 {
        return;
    }
    let beta = beta_lookup(qp_avg, beta_offset, bd);
    let stride = pic.strides[plane];
    let cw = pic.cell_w;
    let ch = pic.cell_h;
    let mut bypass_p = [false; 2];
    let mut bypass_q = [false; 2];
    if check_bypass {
        for j in 0..2 {
            let seg_offset = j * 4;
            if vertical {
                let cy = ((y + seg_offset) / 4).min(ch.saturating_sub(1));
                let cx0 = ((x - 4) / 4).min(cw.saturating_sub(1));
                let cx1 = (x / 4).min(cw.saturating_sub(1));
                bypass_p[j] = pic.cells[cy * cw + cx0].transquant_bypass;
                bypass_q[j] = pic.cells[cy * cw + cx1].transquant_bypass;
            } else {
                let cy0 = ((y - 4) / 4).min(ch.saturating_sub(1));
                let cy1 = (y / 4).min(ch.saturating_sub(1));
                let cx = ((x + seg_offset) / 4).min(cw.saturating_sub(1));
                bypass_p[j] = pic.cells[cy0 * cw + cx].transquant_bypass;
                bypass_q[j] = pic.cells[cy1 * cw + cx].transquant_bypass;
            }
        }
    }
    let tcs = [tc0, tc1];
    let beta3 = beta >> 3;
    let beta2 = beta >> 2;
    let side = (beta + (beta >> 1)) >> 3;
    let dst = &mut pic.planes[plane];
    unsafe {
        let zero = i32x4_splat(0);
        let maxv = i32x4_splat(max_sample);
        let four = i32x4_splat(4);
        let two = i32x4_splat(2);
        let one = i32x4_splat(1);
        for (j, &tc) in tcs.iter().enumerate() {
            if tc == 0 {
                continue;
            }
            let seg_offset = j * 4;
            let base_v = (y + seg_offset) * stride;
            let base_h = (y - 4) * stride + x + seg_offset;
            let (p3v, mut p2v, mut p1v, mut p0v, mut q0v, mut q1v, mut q2v, q3v) = if vertical {
                let p = dst.as_ptr().add(base_v + x - 4);
                let r0 = v128_load(p as *const v128);
                let r1 = v128_load(p.add(stride) as *const v128);
                let r2 = v128_load(p.add(2 * stride) as *const v128);
                let r3 = v128_load(p.add(3 * stride) as *const v128);
                let t01 = i16x8_shuffle::<0, 8, 1, 9, 2, 10, 3, 11>(r0, r1);
                let t23 = i16x8_shuffle::<0, 8, 1, 9, 2, 10, 3, 11>(r2, r3);
                let c01 = i16x8_shuffle::<0, 1, 8, 9, 2, 3, 10, 11>(t01, t23);
                let c23 = i16x8_shuffle::<4, 5, 12, 13, 6, 7, 14, 15>(t01, t23);
                let t01h = i16x8_shuffle::<4, 12, 5, 13, 6, 14, 7, 15>(r0, r1);
                let t23h = i16x8_shuffle::<4, 12, 5, 13, 6, 14, 7, 15>(r2, r3);
                let c45 = i16x8_shuffle::<0, 1, 8, 9, 2, 3, 10, 11>(t01h, t23h);
                let c67 = i16x8_shuffle::<4, 5, 12, 13, 6, 7, 14, 15>(t01h, t23h);
                (
                    i32x4_extend_low_u16x8(c01),
                    i32x4_extend_high_u16x8(c01),
                    i32x4_extend_low_u16x8(c23),
                    i32x4_extend_high_u16x8(c23),
                    i32x4_extend_low_u16x8(c45),
                    i32x4_extend_high_u16x8(c45),
                    i32x4_extend_low_u16x8(c67),
                    i32x4_extend_high_u16x8(c67),
                )
            } else {
                let p = dst.as_ptr().add(base_h);
                let load = |off: usize| -> v128 {
                    i32x4_extend_low_u16x8(v128_load64_zero(p.add(off) as *const u64))
                };
                (
                    load(0),
                    load(stride),
                    load(2 * stride),
                    load(3 * stride),
                    load(4 * stride),
                    load(5 * stride),
                    load(6 * stride),
                    load(7 * stride),
                )
            };
            let dp = i32x4_abs(i32x4_add(i32x4_sub(p2v, i32x4_shl(p1v, 1)), p0v));
            let dq = i32x4_abs(i32x4_add(i32x4_sub(q2v, i32x4_shl(q1v, 1)), q0v));
            let d0p = i32x4_extract_lane::<0>(dp);
            let d3p = i32x4_extract_lane::<3>(dp);
            let d0q = i32x4_extract_lane::<0>(dq);
            let d3q = i32x4_extract_lane::<3>(dq);
            let d0 = d0p + d0q;
            let d3 = d3p + d3q;
            if d0 + d3 >= beta {
                continue;
            }
            let tc25 = (tc * 5 + 1) >> 1;
            let sd = i32x4_add(i32x4_abs(i32x4_sub(p3v, p0v)), i32x4_abs(i32x4_sub(q3v, q0v)));
            let diff = i32x4_abs(i32x4_sub(p0v, q0v));
            let cond = v128_and(
                i32x4_lt(sd, i32x4_splat(beta3)),
                i32x4_lt(diff, i32x4_splat(tc25)),
            );
            let cond_mask = i32x4_bitmask(cond);
            let strong = (cond_mask & 0x9) == 0x9 && (d0 << 1) < beta2 && (d3 << 1) < beta2;
            if strong {
                let tc2 = tc << 1;
                let lim = i32x4_splat(tc2);
                let p2x3 = i32x4_add(p2v, i32x4_shl(p2v, 1));
                let avg_p2 = i32x4_shr(
                    i32x4_add(
                        i32x4_add(i32x4_add(i32x4_shl(p3v, 1), p2x3), p1v),
                        i32x4_add(i32x4_add(p0v, q0v), four),
                    ),
                    3,
                );
                let avg_p1 = i32x4_shr(
                    i32x4_add(i32x4_add(i32x4_add(p2v, p1v), p0v), i32x4_add(q0v, two)),
                    2,
                );
                let avg_p0 = i32x4_shr(
                    i32x4_add(
                        i32x4_add(i32x4_add(p2v, i32x4_shl(p1v, 1)), i32x4_shl(p0v, 1)),
                        i32x4_add(i32x4_add(i32x4_shl(q0v, 1), q1v), four),
                    ),
                    3,
                );
                let avg_q0 = i32x4_shr(
                    i32x4_add(
                        i32x4_add(i32x4_add(p1v, i32x4_shl(p0v, 1)), i32x4_shl(q0v, 1)),
                        i32x4_add(i32x4_add(i32x4_shl(q1v, 1), q2v), four),
                    ),
                    3,
                );
                let avg_q1 = i32x4_shr(
                    i32x4_add(i32x4_add(i32x4_add(p0v, q0v), q1v), i32x4_add(q2v, two)),
                    2,
                );
                let q2x3 = i32x4_add(q2v, i32x4_shl(q2v, 1));
                let avg_q2 = i32x4_shr(
                    i32x4_add(
                        i32x4_add(i32x4_add(i32x4_shl(q3v, 1), q2x3), q1v),
                        i32x4_add(i32x4_add(q0v, p0v), four),
                    ),
                    3,
                );
                p2v = simd_clamped_add(p2v, avg_p2, lim, zero);
                p1v = simd_clamped_add(p1v, avg_p1, lim, zero);
                p0v = simd_clamped_add(p0v, avg_p0, lim, zero);
                q0v = simd_clamped_add(q0v, avg_q0, lim, zero);
                q1v = simd_clamped_add(q1v, avg_q1, lim, zero);
                q2v = simd_clamped_add(q2v, avg_q2, lim, zero);
            } else {
                let nd_p = d0p + d3p < side;
                let nd_q = d0q + d3q < side;
                let d0v = i32x4_sub(q0v, p0v);
                let d1v = i32x4_sub(q1v, p1v);
                let raw = i32x4_shr(
                    i32x4_add(
                        i32x4_sub(
                            i32x4_add(i32x4_shl(d0v, 3), d0v),
                            i32x4_add(i32x4_shl(d1v, 1), d1v),
                        ),
                        i32x4_splat(8),
                    ),
                    4,
                );
                let pass = i32x4_lt(i32x4_abs(raw), i32x4_splat(10 * tc));
                let tcv = i32x4_splat(tc);
                let delta = i32x4_min(i32x4_max(raw, i32x4_sub(zero, tcv)), tcv);
                let dm = v128_and(delta, pass);
                let p0n = i32x4_add(p0v, dm);
                let q0n = i32x4_sub(q0v, dm);
                let tc_half = tc >> 1;
                let lim = i32x4_splat(tc_half);
                let nlim = i32x4_sub(zero, lim);
                let p1n = if nd_p {
                    let avg = i32x4_shr(i32x4_add(i32x4_add(p2v, p0v), one), 1);
                    let x = i32x4_shr(i32x4_add(i32x4_sub(avg, p1v), dm), 1);
                    let corr = v128_and(i32x4_min(i32x4_max(x, nlim), lim), pass);
                    i32x4_add(p1v, corr)
                } else {
                    p1v
                };
                let q1n = if nd_q {
                    let avg = i32x4_shr(i32x4_add(i32x4_add(q2v, q0v), one), 1);
                    let x = i32x4_shr(i32x4_sub(i32x4_sub(avg, q1v), dm), 1);
                    let corr = v128_and(i32x4_min(i32x4_max(x, nlim), lim), pass);
                    i32x4_add(q1v, corr)
                } else {
                    q1v
                };
                p1v = p1n;
                p0v = p0n;
                q0v = q0n;
                q1v = q1n;
            }
            let bp = bypass_p[j];
            let bq = bypass_q[j];
            if vertical {
                p2v = i32x4_min(i32x4_max(p2v, zero), maxv);
                p1v = i32x4_min(i32x4_max(p1v, zero), maxv);
                p0v = i32x4_min(i32x4_max(p0v, zero), maxv);
                q0v = i32x4_min(i32x4_max(q0v, zero), maxv);
                q1v = i32x4_min(i32x4_max(q1v, zero), maxv);
                q2v = i32x4_min(i32x4_max(q2v, zero), maxv);
                let row_base = dst.as_mut_ptr().add(base_v + x - 4);
                if !bp && !bq {
                    let (rl0, rl1, rl2, rl3) = transpose4x4_i32(p3v, p2v, p1v, p0v);
                    let (rh0, rh1, rh2, rh3) = transpose4x4_i32(q0v, q1v, q2v, q3v);
                    let rows = [
                        i16x8_narrow_i32x4(rl0, rh0),
                        i16x8_narrow_i32x4(rl1, rh1),
                        i16x8_narrow_i32x4(rl2, rh2),
                        i16x8_narrow_i32x4(rl3, rh3),
                    ];
                    for l in 0..4 {
                        v128_store(row_base.add(l * stride) as *mut v128, rows[l]);
                    }
                } else {
                    if !bp {
                        store_vec4_u16_strided(row_base.add(1), stride, p2v, max_sample);
                        store_vec4_u16_strided(row_base.add(2), stride, p1v, max_sample);
                        store_vec4_u16_strided(row_base.add(3), stride, p0v, max_sample);
                    }
                    if !bq {
                        store_vec4_u16_strided(row_base.add(4), stride, q0v, max_sample);
                        store_vec4_u16_strided(row_base.add(5), stride, q1v, max_sample);
                        store_vec4_u16_strided(row_base.add(6), stride, q2v, max_sample);
                    }
                }
            } else {
                p2v = i32x4_min(i32x4_max(p2v, zero), maxv);
                p1v = i32x4_min(i32x4_max(p1v, zero), maxv);
                p0v = i32x4_min(i32x4_max(p0v, zero), maxv);
                q0v = i32x4_min(i32x4_max(q0v, zero), maxv);
                q1v = i32x4_min(i32x4_max(q1v, zero), maxv);
                q2v = i32x4_min(i32x4_max(q2v, zero), maxv);
                let p = dst.as_mut_ptr().add(base_h);
                if !bp {
                    store_vec4_u16(p.add(stride), p2v, zero);
                    store_vec4_u16(p.add(2 * stride), p1v, zero);
                    store_vec4_u16(p.add(3 * stride), p0v, zero);
                }
                if !bq {
                    store_vec4_u16(p.add(4 * stride), q0v, zero);
                    store_vec4_u16(p.add(5 * stride), q1v, zero);
                    store_vec4_u16(p.add(6 * stride), q2v, zero);
                }
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn filter_luma_edge(
    pic: &mut Picture,
    plane: usize,
    x: usize,
    y: usize,
    vertical: bool,
    qp_avg: i32,
    bs0: i32,
    bs1: i32,
    beta_offset: i32,
    tc_offset: i32,
    check_bypass: bool,
) {
    #[cfg(target_arch = "wasm32")]
    filter_luma_edge_simd(
        pic, plane, x, y, vertical, qp_avg, bs0, bs1, beta_offset, tc_offset, check_bypass,
    );
    #[cfg(not(target_arch = "wasm32"))]
    filter_luma_edge_scalar(
        pic, plane, x, y, vertical, qp_avg, bs0, bs1, beta_offset, tc_offset, check_bypass,
    );
}

#[cfg(not(target_arch = "wasm32"))]
#[allow(clippy::too_many_arguments)]
fn filter_luma_edge_scalar(
    pic: &mut Picture,
    plane: usize,
    x: usize,
    y: usize,
    vertical: bool,
    qp_avg: i32,
    bs0: i32,
    bs1: i32,
    beta_offset: i32,
    tc_offset: i32,
    check_bypass: bool,
) {
    let bd = if plane == 0 { pic.bit_depth_y } else { pic.bit_depth_c };
    let max_sample = (1i32 << bd) - 1;
    let tc0 = if bs0 != 0 { tc_lookup(qp_avg, bs0, tc_offset, bd) } else { 0 };
    let tc1 = if bs1 != 0 { tc_lookup(qp_avg, bs1, tc_offset, bd) } else { 0 };
    if tc0 == 0 && tc1 == 0 {
        return;
    }
    let beta = beta_lookup(qp_avg, beta_offset, bd);
    let stride = pic.strides[plane];
    let cw = pic.cell_w;
    let ch = pic.cell_h;
    let mut bypass_p = [false; 2];
    let mut bypass_q = [false; 2];
    if check_bypass {
        for j in 0..2 {
            let seg_offset = j * 4;
            if vertical {
                let cy = ((y + seg_offset) / 4).min(ch.saturating_sub(1));
                let cx0 = ((x - 4) / 4).min(cw.saturating_sub(1));
                let cx1 = (x / 4).min(cw.saturating_sub(1));
                bypass_p[j] = pic.cells[cy * cw + cx0].transquant_bypass;
                bypass_q[j] = pic.cells[cy * cw + cx1].transquant_bypass;
            } else {
                let cy0 = ((y - 4) / 4).min(ch.saturating_sub(1));
                let cy1 = (y / 4).min(ch.saturating_sub(1));
                let cx = ((x + seg_offset) / 4).min(cw.saturating_sub(1));
                bypass_p[j] = pic.cells[cy0 * cw + cx].transquant_bypass;
                bypass_q[j] = pic.cells[cy1 * cw + cx].transquant_bypass;
            }
        }
    }
    let tcs = [tc0, tc1];
    let beta3 = beta >> 3;
    let beta2 = beta >> 2;
    let side = (beta + (beta >> 1)) >> 3;
    let dst = &mut pic.planes[plane];
    for (j, &tc) in tcs.iter().enumerate() {
        if tc == 0 {
            continue;
        }
        let seg_offset = j * 4;
        let mut p3 = [0i32; 4];
        let mut p2 = [0i32; 4];
        let mut p1 = [0i32; 4];
        let mut p0 = [0i32; 4];
        let mut q0 = [0i32; 4];
        let mut q1 = [0i32; 4];
        let mut q2 = [0i32; 4];
        let mut q3 = [0i32; 4];
        if vertical {
            let sx = x - 4;
            let mut base = (y + seg_offset) * stride + sx;
            for l in 0..4 {
                p3[l] = dst[base] as i32;
                p2[l] = dst[base + 1] as i32;
                p1[l] = dst[base + 2] as i32;
                p0[l] = dst[base + 3] as i32;
                q0[l] = dst[base + 4] as i32;
                q1[l] = dst[base + 5] as i32;
                q2[l] = dst[base + 6] as i32;
                q3[l] = dst[base + 7] as i32;
                base += stride;
            }
        } else {
            let col = x + seg_offset;
            let row = (y - 4) * stride + col;
            for l in 0..4 {
                let c = row + l;
                p3[l] = dst[c] as i32;
                p2[l] = dst[c + stride] as i32;
                p1[l] = dst[c + 2 * stride] as i32;
                p0[l] = dst[c + 3 * stride] as i32;
                q0[l] = dst[c + 4 * stride] as i32;
                q1[l] = dst[c + 5 * stride] as i32;
                q2[l] = dst[c + 6 * stride] as i32;
                q3[l] = dst[c + 7 * stride] as i32;
            }
        }
        let d0_p = (p2[0] - 2 * p1[0] + p0[0]).abs();
        let d0_q = (q2[0] - 2 * q1[0] + q0[0]).abs();
        let d3_p = (p2[3] - 2 * p1[3] + p0[3]).abs();
        let d3_q = (q2[3] - 2 * q1[3] + q0[3]).abs();
        let d0 = d0_p + d0_q;
        let d3 = d3_p + d3_q;
        if d0 + d3 >= beta {
            continue;
        }
        let tc25 = (tc * 5 + 1) >> 1;
        let strong0 = (p3[0] - p0[0]).abs() + (q3[0] - q0[0]).abs() < beta3
            && (p0[0] - q0[0]).abs() < tc25
            && (d0 << 1) < beta2;
        let strong3 = (p3[3] - p0[3]).abs() + (q3[3] - q0[3]).abs() < beta3
            && (p0[3] - q0[3]).abs() < tc25
            && (d3 << 1) < beta2;
        if strong0 && strong3 {
            let tc2 = tc << 1;
            for l in 0..4 {
                let op3 = p3[l];
                let op2 = p2[l];
                let op1 = p1[l];
                let op0 = p0[l];
                let oq0 = q0[l];
                let oq1 = q1[l];
                let oq2 = q2[l];
                let oq3 = q3[l];
                let cl = |newv: i32, old: i32| old + (newv - old).clamp(-tc2, tc2);
                p2[l] = cl((2 * op3 + 3 * op2 + op1 + op0 + oq0 + 4) >> 3, op2);
                p1[l] = cl((op2 + op1 + op0 + oq0 + 2) >> 2, op1);
                p0[l] = cl((op2 + 2 * op1 + 2 * op0 + 2 * oq0 + oq1 + 4) >> 3, op0);
                q0[l] = cl((op1 + 2 * op0 + 2 * oq0 + 2 * oq1 + oq2 + 4) >> 3, oq0);
                q1[l] = cl((op0 + oq0 + oq1 + oq2 + 2) >> 2, oq1);
                q2[l] = cl((2 * oq3 + 3 * oq2 + oq1 + oq0 + op0 + 4) >> 3, oq2);
            }
        } else {
            let nd_p = if d0_p + d3_p < side { 2 } else { 1 };
            let nd_q = if d0_q + d3_q < side { 2 } else { 1 };
            let tc_half = tc >> 1;
            for l in 0..4 {
                let op2 = p2[l];
                let op1 = p1[l];
                let op0 = p0[l];
                let oq0 = q0[l];
                let oq1 = q1[l];
                let oq2 = q2[l];
                let raw = (9 * (oq0 - op0) - 3 * (oq1 - op1) + 8) >> 4;
                if raw.abs() >= 10 * tc {
                    continue;
                }
                let delta = raw.clamp(-tc, tc);
                p0[l] = op0 + delta;
                q0[l] = oq0 - delta;
                if nd_p > 1 {
                    p1[l] = op1 + ((((op2 + op0 + 1) >> 1) - op1 + delta) >> 1).clamp(-tc_half, tc_half);
                }
                if nd_q > 1 {
                    q1[l] = oq1 + ((((oq2 + oq0 + 1) >> 1) - oq1 - delta) >> 1).clamp(-tc_half, tc_half);
                }
            }
        }
        let bp = bypass_p[j];
        let bq = bypass_q[j];
        if vertical {
            let sx = x - 4;
            if !bp {
                let mut base = (y + seg_offset) * stride + sx;
                for l in 0..4 {
                    dst[base + 1] = p2[l].clamp(0, max_sample) as u16;
                    dst[base + 2] = p1[l].clamp(0, max_sample) as u16;
                    dst[base + 3] = p0[l].clamp(0, max_sample) as u16;
                    base += stride;
                }
            }
            if !bq {
                let mut base = (y + seg_offset) * stride + sx;
                for l in 0..4 {
                    dst[base + 4] = q0[l].clamp(0, max_sample) as u16;
                    dst[base + 5] = q1[l].clamp(0, max_sample) as u16;
                    dst[base + 6] = q2[l].clamp(0, max_sample) as u16;
                    base += stride;
                }
            }
        } else {
            let col = x + seg_offset;
            let base = (y - 4) * stride + col;
            if !bp {
                for l in 0..4 {
                    dst[base + stride + l] = p2[l].clamp(0, max_sample) as u16;
                    dst[base + 2 * stride + l] = p1[l].clamp(0, max_sample) as u16;
                    dst[base + 3 * stride + l] = p0[l].clamp(0, max_sample) as u16;
                }
            }
            if !bq {
                for l in 0..4 {
                    dst[base + 4 * stride + l] = q0[l].clamp(0, max_sample) as u16;
                    dst[base + 5 * stride + l] = q1[l].clamp(0, max_sample) as u16;
                    dst[base + 6 * stride + l] = q2[l].clamp(0, max_sample) as u16;
                }
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn filter_chroma_edge(
    pic: &mut Picture,
    plane: usize,
    x_c: usize,
    y_c: usize,
    vertical: bool,
    qp0_avg: i32,
    qp1_avg: i32,
    qp_offset: i32,
    tc_offset: i32,
    bs0: i32,
    bs1: i32,
    chroma_array_type: u32,
    check_bypass: bool,
) {
    let bd = pic.bit_depth_c;
    let max_sample = (1i32 << bd) - 1;
    let tc0 = if bs0 == 2 {
        chroma_tc(qp0_avg, qp_offset, tc_offset, bd, chroma_array_type)
    } else {
        0
    };
    let tc1 = if bs1 == 2 {
        chroma_tc(qp1_avg, qp_offset, tc_offset, bd, chroma_array_type)
    } else {
        0
    };
    if tc0 == 0 && tc1 == 0 {
        return;
    }
    let stride = pic.strides[plane];
    let cw = pic.cell_w;
    let ch = pic.cell_h;
    let mut bypass_p = [false; 2];
    let mut bypass_q = [false; 2];
    if check_bypass {
        for j in 0..2 {
            let seg_off = j * 4;
            if vertical {
                let cy = ((y_c + seg_off) / 4).min(ch.saturating_sub(1));
                let cx0 = ((x_c - 2) / 4).min(cw.saturating_sub(1));
                let cx1 = (x_c / 4).min(cw.saturating_sub(1));
                bypass_p[j] = pic.cells[cy * cw + cx0].transquant_bypass;
                bypass_q[j] = pic.cells[cy * cw + cx1].transquant_bypass;
            } else {
                let cy0 = ((y_c - 2) / 4).min(ch.saturating_sub(1));
                let cy1 = (y_c / 4).min(ch.saturating_sub(1));
                let cx = ((x_c + seg_off) / 4).min(cw.saturating_sub(1));
                bypass_p[j] = pic.cells[cy0 * cw + cx].transquant_bypass;
                bypass_q[j] = pic.cells[cy1 * cw + cx].transquant_bypass;
            }
        }
    }
    let tcs = [tc0, tc1];
    let dst = &mut pic.planes[plane];
    for (j, &tc) in tcs.iter().enumerate() {
        if tc == 0 {
            continue;
        }
        let seg_off = j * 4;
        let bp = bypass_p[j];
        let bq = bypass_q[j];
        if vertical {
            for d in 0..4 {
                let yy = y_c + seg_off + d;
                let row = yy * stride;
                let p1 = dst[row + x_c - 2] as i32;
                let p0 = dst[row + x_c - 1] as i32;
                let q0 = dst[row + x_c] as i32;
                let q1 = dst[row + x_c + 1] as i32;
                let delta = ((((q0 - p0) * 4) + p1 - q1 + 4) >> 3).clamp(-tc, tc);
                if !bp {
                    dst[row + x_c - 1] = (p0 + delta).clamp(0, max_sample) as u16;
                }
                if !bq {
                    dst[row + x_c] = (q0 - delta).clamp(0, max_sample) as u16;
                }
            }
        } else {
            let row_p1 = (y_c - 2) * stride;
            let row_p = (y_c - 1) * stride;
            let row_q = y_c * stride;
            let row_q1 = (y_c + 1) * stride;
            for d in 0..4 {
                let xx = x_c + seg_off + d;
                let p1 = dst[row_p1 + xx] as i32;
                let p0 = dst[row_p + xx] as i32;
                let q0 = dst[row_q + xx] as i32;
                let q1 = dst[row_q1 + xx] as i32;
                let delta = ((((q0 - p0) * 4) + p1 - q1 + 4) >> 3).clamp(-tc, tc);
                if !bp {
                    dst[row_p + xx] = (p0 + delta).clamp(0, max_sample) as u16;
                }
                if !bq {
                    dst[row_q + xx] = (q0 - delta).clamp(0, max_sample) as u16;
                }
            }
        }
    }
}

fn skip_edge_boundary(pic: &Picture, sps: &Sps, pps: &Pps, x: usize, y: usize, vertical: bool) -> bool {
    let ctb_log2 = sps.ctb_log2_size() as usize;
    let ctb = 1usize << ctb_log2;
    let w = sps.pic_width_in_ctbs() as usize;
    let cx = x / ctb;
    let cy = y / ctb;
    let (p_idx, q_idx) = if vertical {
        if x == 0 || x / ctb == (x - 1) / ctb {
            return false;
        }
        (cy * w + (cx - 1), cy * w + cx)
    } else {
        if y == 0 || y / ctb == (y - 1) / ctb {
            return false;
        }
        ((cy - 1) * w + cx, cy * w + cx)
    };
    if p_idx >= pic.slice_addr.len() || q_idx >= pic.slice_addr.len() {
        return false;
    }
    if !pps.loop_filter_across_tiles_enabled && pic.tile_id[p_idx] != pic.tile_id[q_idx] {
        return true;
    }
    if pic.slice_addr[p_idx] != pic.slice_addr[q_idx] && !pic.filter_slice_edges[q_idx] {
        return true;
    }
    if pic.deblock_disabled[q_idx] {
        return true;
    }
    false
}

fn deblock_picture(pic: &mut Picture, sps: &Sps, pps: &Pps) {
    let width = pic.width;
    let height = pic.height;
    let cw = pic.cell_w;
    let ch = pic.cell_h;
    let ctb_log2 = sps.ctb_log2_size() as usize;
    let ctb_mask = (1usize << ctb_log2) - 1;
    let w_ctbs = sps.pic_width_in_ctbs() as usize;
    let check_bypass = pps.transquant_bypass_enabled || sps.pcm_enabled;
    let mut y = 0usize;
    while y < height {
        let cy0 = (y >> 2).min(ch - 1);
        let cy1 = ((y + 4) >> 2).min(ch - 1);
        let row0 = cy0 * cw;
        let row1 = cy1 * cw;
        let rs_row = (y >> ctb_log2) * w_ctbs;
        let mut x = 8usize;
        while x < width {
            let rs = rs_row + (x >> ctb_log2);
            let disabled = pic.deblock_disabled[rs];
            if !disabled && ((x & ctb_mask) != 0 || !skip_edge_boundary(pic, sps, pps, x, y, true)) {
                let cx = (x >> 2).min(cw - 1);
                let bs0 = pic.bs_v[row0 + cx] as i32;
                let bs1 = pic.bs_v[row1 + cx] as i32;
                if (bs0 | bs1) != 0 {
                    let beta_off = pic.deblock_beta[rs] as i32;
                    let tc_off = pic.deblock_tc[rs] as i32;
                    let cxl = ((x - 1) >> 2).min(cw - 1);
                    let qp_avg = (pic.cells[row0 + cxl].qp_y as i32 + pic.cells[row0 + cx].qp_y as i32 + 1) >> 1;
                    filter_luma_edge(pic, 0, x, y, true, qp_avg, bs0, bs1, beta_off, tc_off, check_bypass);
                }
            }
            x += 8;
        }
        y += 8;
    }
    let mut y = 8usize;
    while y < height {
        let cy = (y >> 2).min(ch - 1);
        let cy_prev = ((y - 1) >> 2).min(ch - 1);
        let row = cy * cw;
        let row_prev = cy_prev * cw;
        let rs_row = (y >> ctb_log2) * w_ctbs;
        let mut x = 0usize;
        while x < width {
            let rs = rs_row + (x >> ctb_log2);
            let disabled = pic.deblock_disabled[rs];
            if !disabled && ((y & ctb_mask) != 0 || !skip_edge_boundary(pic, sps, pps, x, y, false)) {
                let cx = (x >> 2).min(cw - 1);
                let cx1 = ((x + 4) >> 2).min(cw - 1);
                let bs0 = pic.bs_h[row + cx] as i32;
                let bs1 = pic.bs_h[row + cx1] as i32;
                if (bs0 | bs1) != 0 {
                    let beta_off = pic.deblock_beta[rs] as i32;
                    let tc_off = pic.deblock_tc[rs] as i32;
                    let qp_avg = (pic.cells[row_prev + cx].qp_y as i32 + pic.cells[row + cx].qp_y as i32 + 1) >> 1;
                    filter_luma_edge(pic, 0, x, y, false, qp_avg, bs0, bs1, beta_off, tc_off, check_bypass);
                }
            }
            x += 8;
        }
        y += 8;
    }
    if sps.chroma_array_type() == 0 {
        return;
    }
    let cs_w = match sps.chroma_format_idc { 1 | 2 => 1usize, _ => 0 };
    let cs_h = match sps.chroma_format_idc { 1 => 1usize, _ => 0 };
    let step_x = 8usize << cs_w;
    let step_y = 8usize << cs_h;
    let chroma = sps.chroma_array_type();
    let offsets = [pps.cb_qp_offset, pps.cr_qp_offset];
    for plane in 1..=2usize {
        let pw = pic.plane_w[plane];
        let ph = pic.plane_h[plane];
        let mut yl = 0usize;
        while yl < height {
            let yc = yl >> cs_h;
            let mut xl = step_x;
            while xl < width {
                let xc = xl >> cs_w;
                if xc >= 1 && xc < pw && yc < ph {
                    let rs = ((yl >> ctb_log2) * w_ctbs) + (xl >> ctb_log2);
                    let disabled = pic.deblock_disabled[rs];
                    if !disabled && ((xl & ctb_mask) != 0 || !skip_edge_boundary(pic, sps, pps, xl, yl, true)) {
                        let cy0 = (yl >> 2).min(ch - 1);
                        let cy1 = ((yl + (4 << cs_h)) >> 2).min(ch - 1);
                        let cx = (xl >> 2).min(cw - 1);
                        let bs0 = pic.bs_v[cy0 * cw + cx] as i32;
                        let bs1 = pic.bs_v[cy1 * cw + cx] as i32;
                        if (bs0 & 2) != 0 || (bs1 & 2) != 0 {
                            let tc_off = pic.deblock_tc[rs] as i32;
                            let cxl = (xl.saturating_sub(1) >> 2).min(cw - 1);
                            let qp0 = (pic.cells[cy0 * cw + cxl].qp_y as i32 + pic.cells[cy0 * cw + cx].qp_y as i32 + 1) >> 1;
                            let qp1 = (pic.cells[cy1 * cw + cxl].qp_y as i32 + pic.cells[cy1 * cw + cx].qp_y as i32 + 1) >> 1;
                            filter_chroma_edge(pic, plane, xc, yc, true, qp0, qp1, offsets[plane - 1], tc_off, bs0, bs1, chroma, check_bypass);
                        }
                    }
                }
                xl += step_x;
            }
            yl += step_y;
        }
        let mut yl = step_y;
        while yl < height {
            let yc = yl >> cs_h;
            let mut xl = 0usize;
            while xl < width {
                let xc = xl >> cs_w;
                if yc >= 1 && yc < ph && xc < pw {
                    let rs = ((yl >> ctb_log2) * w_ctbs) + (xl >> ctb_log2);
                    let disabled = pic.deblock_disabled[rs];
                    if !disabled && ((yl & ctb_mask) != 0 || !skip_edge_boundary(pic, sps, pps, xl, yl, false)) {
                        let cy = (yl >> 2).min(ch - 1);
                        let cy_prev = ((yl.saturating_sub(1)) >> 2).min(ch - 1);
                        let cx0 = (xl >> 2).min(cw - 1);
                        let cx1 = ((xl + (4 << cs_w)) >> 2).min(cw - 1);
                        let bs0 = pic.bs_h[cy * cw + cx0] as i32;
                        let bs1 = pic.bs_h[cy * cw + cx1] as i32;
                        if (bs0 & 2) != 0 || (bs1 & 2) != 0 {
                            let tc_off = pic.deblock_tc[rs] as i32;
                            let qp0 = (pic.cells[cy_prev * cw + cx0].qp_y as i32 + pic.cells[cy * cw + cx0].qp_y as i32 + 1) >> 1;
                            let qp1 = (pic.cells[cy_prev * cw + cx1].qp_y as i32 + pic.cells[cy * cw + cx1].qp_y as i32 + 1) >> 1;
                            filter_chroma_edge(pic, plane, xc, yc, false, qp0, qp1, offsets[plane - 1], tc_off, bs0, bs1, chroma, check_bypass);
                        }
                    }
                }
                xl += step_x;
            }
            yl += step_y;
        }
    }
}

#[cfg(target_arch = "wasm32")]
fn sao_band_row(src: &[u16], dst: &mut [u16], shift: u32, bp: usize, offsets: &[i32; 5], max: i32) {
    let mut i = 0usize;
    let n = src.len();
    let fits = offsets[1..5].iter().all(|&v| v >= -128 && v <= 127);
    unsafe {
        let zero = i16x8_splat(0);
        let maxv = i16x8_splat(max as i16);
        if fits {
            let tbl_arr = [
                offsets[1] as i8,
                offsets[2] as i8,
                offsets[3] as i8,
                offsets[4] as i8,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
            ];
            let tbl = v128_load(tbl_arr.as_ptr() as *const v128);
            let bpv = i16x8_splat(bp as i16);
            let maskv = i16x8_splat(31);
            while i + 8 <= n {
                let raw = v128_load(src.as_ptr().add(i) as *const v128);
                let band = u16x8_shr(raw, shift);
                let idx = v128_and(i16x8_sub(band, bpv), maskv);
                let ib = i8x16_narrow_i16x8(idx, zero);
                let sel = i8x16_swizzle(tbl, ib);
                let delta = i16x8_extend_low_i8x16(sel);
                let s = i16x8_add(raw, delta);
                let c = i16x8_min(i16x8_max(s, zero), maxv);
                v128_store(dst.as_mut_ptr().add(i) as *mut v128, c);
                i += 8;
            }
        } else {
            let targets = [
                (bp & 31) as i16,
                ((bp + 1) & 31) as i16,
                ((bp + 2) & 31) as i16,
                ((bp + 3) & 31) as i16,
            ];
            let vals = [
                i16x8_splat(offsets[1] as i16),
                i16x8_splat(offsets[2] as i16),
                i16x8_splat(offsets[3] as i16),
                i16x8_splat(offsets[4] as i16),
            ];
            while i + 8 <= n {
                let raw = v128_load(src.as_ptr().add(i) as *const v128);
                let band = u16x8_shr(raw, shift);
                let mut delta = zero;
                for k in 0..4 {
                    let eq = i16x8_eq(band, i16x8_splat(targets[k]));
                    delta = i16x8_add(delta, v128_and(eq, vals[k]));
                }
                let s = i16x8_add(raw, delta);
                let c = i16x8_min(i16x8_max(s, zero), maxv);
                v128_store(dst.as_mut_ptr().add(i) as *mut v128, c);
                i += 8;
            }
        }
    }
    while i < n {
        let v = src[i] as i32;
        let band = ((v >> shift) & 31) as usize;
        let idx = (band + 32 - bp) & 31;
        let off = if idx < 4 { offsets[idx + 1] } else { 0 };
        dst[i] = (v + off).clamp(0, max) as u16;
        i += 1;
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn sao_band_row(src: &[u16], dst: &mut [u16], shift: u32, bp: usize, offsets: &[i32; 5], max: i32) {
    for i in 0..src.len() {
        let v = src[i] as i32;
        let band = ((v >> shift) & 31) as usize;
        let idx = (band + 32 - bp) & 31;
        let off = if idx < 4 { offsets[idx + 1] } else { 0 };
        dst[i] = (v + off).clamp(0, max) as u16;
    }
}

#[cfg(target_arch = "wasm32")]
fn sao_edge_row(c_row: &[u16], a_row: &[u16], b_row: &[u16], dst: &mut [u16], offsets: &[i32; 5], max: i32) {
    let mut i = 0usize;
    let n = c_row.len();
    let fits = offsets.iter().all(|&v| v >= -128 && v <= 127);
    unsafe {
        let zero = i16x8_splat(0);
        let maxv = i16x8_splat(max as i16);
        let two = i16x8_splat(2);
        if fits {
            let tbl_arr = [
                offsets[1] as i8,
                offsets[2] as i8,
                offsets[0] as i8,
                offsets[3] as i8,
                offsets[4] as i8,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
            ];
            let tbl = v128_load(tbl_arr.as_ptr() as *const v128);
            while i + 8 <= n {
                let c = v128_load(c_row.as_ptr().add(i) as *const v128);
                let a = v128_load(a_row.as_ptr().add(i) as *const v128);
                let b = v128_load(b_row.as_ptr().add(i) as *const v128);
                let ca = i16x8_sub(i16x8_lt(c, a), i16x8_gt(c, a));
                let cb = i16x8_sub(i16x8_lt(c, b), i16x8_gt(c, b));
                let raw = i16x8_add(i16x8_add(ca, cb), two);
                let ib = i8x16_narrow_i16x8(raw, zero);
                let sel = i8x16_swizzle(tbl, ib);
                let delta = i16x8_extend_low_i8x16(sel);
                let s = i16x8_add(c, delta);
                let cl = i16x8_min(i16x8_max(s, zero), maxv);
                v128_store(dst.as_mut_ptr().add(i) as *mut v128, cl);
                i += 8;
            }
        } else {
            let o1 = i16x8_splat(offsets[1] as i16);
            let o2 = i16x8_splat(offsets[2] as i16);
            let o3 = i16x8_splat(offsets[3] as i16);
            let o4 = i16x8_splat(offsets[4] as i16);
            let s0 = i16x8_splat(0);
            let s1 = i16x8_splat(1);
            let s3 = i16x8_splat(3);
            let s4 = i16x8_splat(4);
            while i + 8 <= n {
                let c = v128_load(c_row.as_ptr().add(i) as *const v128);
                let a = v128_load(a_row.as_ptr().add(i) as *const v128);
                let b = v128_load(b_row.as_ptr().add(i) as *const v128);
                let ca = i16x8_sub(i16x8_lt(c, a), i16x8_gt(c, a));
                let cb = i16x8_sub(i16x8_lt(c, b), i16x8_gt(c, b));
                let raw = i16x8_add(i16x8_add(ca, cb), two);
                let mut delta = v128_and(i16x8_eq(raw, s0), o1);
                delta = i16x8_add(delta, v128_and(i16x8_eq(raw, s1), o2));
                delta = i16x8_add(delta, v128_and(i16x8_eq(raw, s3), o3));
                delta = i16x8_add(delta, v128_and(i16x8_eq(raw, s4), o4));
                let s = i16x8_add(c, delta);
                let cl = i16x8_min(i16x8_max(s, zero), maxv);
                v128_store(dst.as_mut_ptr().add(i) as *mut v128, cl);
                i += 8;
            }
        }
    }
    while i < n {
        let c = c_row[i] as i32;
        let a = a_row[i] as i32;
        let b = b_row[i] as i32;
        let ca = (c > a) as i32 - (c < a) as i32;
        let cb = (c > b) as i32 - (c < b) as i32;
        let cat = [1usize, 2, 0, 3, 4][(2 + ca + cb) as usize];
        dst[i] = (c + offsets[cat]).clamp(0, max) as u16;
        i += 1;
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn sao_edge_row(c_row: &[u16], a_row: &[u16], b_row: &[u16], dst: &mut [u16], offsets: &[i32; 5], max: i32) {
    let edge_idx = [1usize, 2, 0, 3, 4];
    for i in 0..c_row.len() {
        let c = c_row[i] as i32;
        let a = a_row[i] as i32;
        let b = b_row[i] as i32;
        let ca = (c > a) as i32 - (c < a) as i32;
        let cb = (c > b) as i32 - (c < b) as i32;
        let cat = edge_idx[(2 + ca + cb) as usize];
        dst[i] = (c + offsets[cat]).clamp(0, max) as u16;
    }
}

fn sao_filter_plane(
    pic: &Picture,
    sps: &Sps,
    pps: &Pps,
    plane: usize,
    src_plane: &[u16],
    dst_plane: &mut [u16],
) {
    let w_ctbs = sps.pic_width_in_ctbs() as usize;
    let ctb_log2 = sps.ctb_log2_size() as usize;
    let ctb = 1usize << ctb_log2;
    let bd = if plane == 0 { pic.bit_depth_y } else { pic.bit_depth_c };
    let stride = pic.strides[plane];
    let sub_w = if plane == 0 { 1usize } else { sps.sub_width_c() as usize };
    let sub_h = if plane == 0 { 1usize } else { sps.sub_height_c() as usize };
    let pw = if plane == 0 {
        pic.width
    } else {
        (pic.width + sub_w - 1) / sub_w
    };
    let ph = if plane == 0 {
        pic.height
    } else {
        (pic.height + sub_h - 1) / sub_h
    };
    let edge_idx = [1usize, 2, 0, 3, 4];
    let max = ((1i32 << bd) - 1) as i32;
    for rs in 0..pic.sao_params.len() {
        let sao = &pic.sao_params[rs];
        let stype = sao.type_idx[plane];
        let cx = rs % w_ctbs;
        let cy = rs / w_ctbs;
        let lx0 = cx * ctb;
        let ly0 = cy * ctb;
        let x0 = lx0 / sub_w;
        let y0 = ly0 / sub_h;
        let csize = (ctb / sub_w).max(1);
        let ch = (ctb / sub_h).max(1);
        let x1 = (x0 + csize).min(pw);
        let y1 = (y0 + ch).min(ph);
        if x0 >= x1 || y0 >= y1 {
            continue;
        }
        if stype == SaoType::NotApplied {
            for y in y0..y1 {
                let start = y * stride + x0;
                let end = y * stride + x1;
                dst_plane[start..end].copy_from_slice(&src_plane[start..end]);
            }
            continue;
        }
        if stype == SaoType::Band {
            let bp = sao.band_position[plane] as usize;
            let shift = bd - 5;
            let pre_offsets = sao.offset_val[plane];
            for y in y0..y1 {
                let start = y * stride + x0;
                let end = y * stride + x1;
                let src_row = &src_plane[start..end];
                let dst_row = &mut dst_plane[start..end];
                sao_band_row(src_row, dst_row, shift as u32, bp, &pre_offsets, max);
            }
        } else {
            let eo_class = sao.eo_class[plane];
            let (ax, ay, bx, by, min_dx, max_dx, min_dy, max_dy) = match eo_class {
                0 => (-1i32, 0i32, 1i32, 0i32, -1i32, 1i32, 0i32, 0i32),
                1 => (0, -1, 0, 1, 0, 0, -1, 1),
                2 => (-1, -1, 1, 1, -1, 1, -1, 1),
                3 => (1, -1, -1, 1, -1, 1, -1, 1),
                _ => continue,
            };
            let offsets = sao.offset_val[plane];
            let tile_id = &pic.tile_id;
            let slice_addr = &pic.slice_addr;
            let filter_edges = &pic.filter_slice_edges;
            let rs_to_ts = &pic.ctb_rs_to_ts;
            let loop_tiles = pps.loop_filter_across_tiles_enabled;
            let cur_tile = tile_id.get(rs).copied();
            let cur_slice = slice_addr.get(rs).copied();
            let cur_filter = filter_edges.get(rs).copied().unwrap_or(false);
            let cur_ts = rs_to_ts.get(rs).copied().unwrap_or(rs as u32);
            let neighbors = [(ax, ay), (bx, by)];
            let inner_x0 = x0.saturating_add(if min_dx < 0 { (-min_dx) as usize } else { 0 });
            let inner_x1 = x1.saturating_sub(if max_dx > 0 { max_dx as usize } else { 0 });
            let inner_y0 = y0.saturating_add(if min_dy < 0 { (-min_dy) as usize } else { 0 });
            let inner_y1 = y1.saturating_sub(if max_dy > 0 { max_dy as usize } else { 0 });
            let h_ctbs = sps.pic_height_in_ctbs() as usize;
            let mut nb_ok = [false; 9];
            for dy in -1i32..=1 {
                for dx in -1i32..=1 {
                    let idx = ((dy + 1) * 3 + (dx + 1)) as usize;
                    if dx == 0 && dy == 0 {
                        nb_ok[idx] = true;
                        continue;
                    }
                    let ncx = cx as i32 + dx;
                    let ncy = cy as i32 + dy;
                    if ncx < 0 || ncy < 0 || ncx >= w_ctbs as i32 || ncy >= h_ctbs as i32 {
                        continue;
                    }
                    let nb_rs = ncy as usize * w_ctbs + ncx as usize;
                    let mut ok = true;
                    if tile_id.get(nb_rs).copied() != cur_tile && !loop_tiles {
                        ok = false;
                    }
                    if ok && slice_addr.get(nb_rs).copied() != cur_slice {
                        let nb_ts = rs_to_ts.get(nb_rs).copied().unwrap_or(nb_rs as u32);
                        let blocked = if nb_ts < cur_ts {
                            !cur_filter
                        } else if cur_ts < nb_ts {
                            !filter_edges.get(nb_rs).copied().unwrap_or(false)
                        } else {
                            false
                        };
                        if blocked {
                            ok = false;
                        }
                    }
                    nb_ok[idx] = ok;
                }
            }
            if inner_x0 < inner_x1 && inner_y0 < inner_y1 {
                let len = inner_x1 - inner_x0;
                for y in inner_y0..inner_y1 {
                    let row = y * stride + inner_x0;
                    let arow = (y as i32 + ay) as usize * stride + (inner_x0 as i32 + ax) as usize;
                    let brow = (y as i32 + by) as usize * stride + (inner_x0 as i32 + bx) as usize;
                    let c_row = &src_plane[row..row + len];
                    let a_row = &src_plane[arow..arow + len];
                    let b_row = &src_plane[brow..brow + len];
                    let dst_row = &mut dst_plane[row..row + len];
                    sao_edge_row(c_row, a_row, b_row, dst_row, &offsets, max);
                }
            }
            macro_rules! write_border_pixel {
                ($x:expr, $y:expr) => {{
                    let xb: usize = $x;
                    let yb: usize = $y;
                    let row = yb * stride;
                    let c = src_plane[row + xb] as i32;
                    let mut edge_ok = true;
                    for &(dx, dy) in &neighbors {
                        let nx = xb as i32 + dx;
                        let ny = yb as i32 + dy;
                        if nx < 0 || ny < 0 || nx >= pw as i32 || ny >= ph as i32 {
                            edge_ok = false;
                            break;
                        }
                        let nux = nx as usize;
                        let nuy = ny as usize;
                        let ix = if nux < x0 {
                            0usize
                        } else if nux >= x1 {
                            2usize
                        } else {
                            1usize
                        };
                        let iy = if nuy < y0 {
                            0usize
                        } else if nuy >= y1 {
                            2usize
                        } else {
                            1usize
                        };
                        if !nb_ok[iy * 3 + ix] {
                            edge_ok = false;
                            break;
                        }
                    }
                    let off = if !edge_ok {
                        0
                    } else {
                        let a = src_plane[(yb as i32 + ay) as usize * stride + (xb as i32 + ax) as usize] as i32;
                        let b = src_plane[(yb as i32 + by) as usize * stride + (xb as i32 + bx) as usize] as i32;
                        let ca = (c > a) as i32 - (c < a) as i32;
                        let cb = (c > b) as i32 - (c < b) as i32;
                        let cat = edge_idx[(2 + ca + cb) as usize];
                        offsets[cat]
                    };
                    dst_plane[row + xb] = (c + off).clamp(0, max) as u16;
                }};
            }
            for y in y0..inner_y0 {
                for x in x0..x1 {
                    write_border_pixel!(x, y);
                }
            }
            for y in inner_y0..inner_y1.min(y1) {
                for x in x0..inner_x0.min(x1) {
                    write_border_pixel!(x, y);
                }
                for x in inner_x1.max(x0)..x1 {
                    write_border_pixel!(x, y);
                }
            }
            for y in inner_y1.max(inner_y0).min(y1)..y1 {
                for x in x0..x1 {
                    write_border_pixel!(x, y);
                }
            }
        }
    }
}

pub fn apply_filters(pic: &mut Picture, sps: &Sps, pps: &Pps, apply_deblock: bool, apply_sao: bool, scratch: &mut [Vec<u16>; 3]) {
    if apply_deblock {
        deblock_picture(pic, sps, pps);
    }
    if apply_sao && sps.sao_enabled {
        let planes = if sps.chroma_array_type() == 0 { 1 } else { 3 };
        let mut used = [false; 3];
        for sao in &pic.sao_params {
            for p in 0..planes {
                if sao.type_idx[p] != SaoType::NotApplied {
                    used[p] = true;
                }
            }
        }
        for p in 0..planes {
            if !used[p] {
                continue;
            }
            let src = std::mem::take(&mut pic.planes[p]);
            let mut dst = std::mem::replace(&mut scratch[p], Vec::new());
            if dst.len() != src.len() {
                dst.resize(src.len(), 0);
            }
            sao_filter_plane(pic, sps, pps, p, &src, &mut dst);
            pic.planes[p] = dst;
            scratch[p] = src;
        }
    }
}
