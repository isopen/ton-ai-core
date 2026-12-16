use super::params::Sps;
use super::picture::Picture;
use super::slice::PredWeightTable;

#[cfg(target_arch = "wasm32")]
use core::arch::wasm32::*;
use core::mem::MaybeUninit;

const QPEL: [[i32; 8]; 4] = [
    [0, 0, 0, 64, 0, 0, 0, 0],
    [-1, 4, -10, 58, 17, -5, 1, 0],
    [-1, 4, -11, 40, 40, -11, 4, -1],
    [0, 1, -5, 17, 58, -10, 4, -1],
];

const EPEL: [[i32; 4]; 8] = [
    [0, 64, 0, 0],
    [-2, 58, 10, -2],
    [-4, 54, 16, -2],
    [-6, 46, 28, -4],
    [-4, 36, 36, -4],
    [-4, 28, 46, -6],
    [-2, 16, 54, -4],
    [-2, 10, 58, -2],
];

fn clip_sample(v: i32, bd: u8) -> u16 {
    let max = (1i32 << bd) - 1;
    v.clamp(0, max) as u16
}

struct Prepared<'a> {
    pic: Option<&'a Picture>,
    x_int: i32,
    y_int: i32,
    x_frac: i32,
    y_frac: i32,
    hf: [i32; 8],
    vf: [i32; 8],
    ref_w: i32,
    ref_h: i32,
}

struct RowState<'a> {
    prep: Prepared<'a>,
    next_r: usize,
}

#[allow(clippy::too_many_arguments)]
fn prepare_list<'a>(
    active: bool,
    refs: &[Option<&'a Picture>],
    idx: usize,
    plane: usize,
    x0: i32,
    y0: i32,
    mv_x: i32,
    mv_y: i32,
    is_luma: bool,
) -> Option<RowState<'a>> {
    if !active {
        return None;
    }
    let (n, frac_bits): (usize, u32) = if is_luma { (8, 2) } else { (4, 3) };
    let mask = (1i32 << frac_bits) - 1;
    let x_frac = mv_x & mask;
    let y_frac = mv_y & mask;
    let x_int = x0 + (mv_x >> frac_bits);
    let y_int = y0 + (mv_y >> frac_bits);
    let pic = refs.get(idx).and_then(|o| *o);
    let (ref_w, ref_h) = if let Some(r) = pic {
        let rw = if plane == 0 {
            r.width as i32
        } else {
            let sw = match r.chroma_format_idc {
                1 | 2 => 2,
                _ => 1,
            };
            ((r.width + sw - 1) / sw) as i32
        };
        let rh = if plane == 0 {
            r.height as i32
        } else {
            let sh = match r.chroma_format_idc {
                1 => 2,
                _ => 1,
            };
            ((r.height + sh - 1) / sh) as i32
        };
        (rw, rh)
    } else {
        (0, 0)
    };
    let mut hf = [0i32; 8];
    let mut vf = [0i32; 8];
    if x_frac != 0 || y_frac != 0 {
        if is_luma {
            hf[..n].copy_from_slice(&QPEL[x_frac as usize]);
            vf[..n].copy_from_slice(&QPEL[y_frac as usize]);
        } else {
            hf[..n].copy_from_slice(&EPEL[x_frac as usize]);
            vf[..n].copy_from_slice(&EPEL[y_frac as usize]);
        }
    }
    Some(RowState {
        prep: Prepared { pic, x_int, y_int, x_frac, y_frac, hf, vf, ref_w, ref_h },
        next_r: 0,
    })
}

#[cfg(target_arch = "wasm32")]
fn widen_shift(src: &[u16], dst: &mut [i32], w: usize, shift: i32) {
    unsafe {
        let mut i = 0usize;
        let sp = src.as_ptr();
        let dp = dst.as_mut_ptr();
        if shift > 0 {
            let sh = shift as u32;
            while i + 8 <= w {
                let v = v128_load(sp.add(i) as *const v128);
                let lo = i32x4_shl(i32x4_extend_low_u16x8(v), sh);
                let hi = i32x4_shl(i32x4_extend_high_u16x8(v), sh);
                v128_store(dp.add(i) as *mut v128, lo);
                v128_store(dp.add(i + 4) as *mut v128, hi);
                i += 8;
            }
            while i + 4 <= w {
                let raw = v128_load64_zero(sp.add(i) as *const u64);
                let lo = i32x4_shl(i32x4_extend_low_u16x8(raw), sh);
                v128_store(dp.add(i) as *mut v128, lo);
                i += 4;
            }
        } else {
            while i + 8 <= w {
                let v = v128_load(sp.add(i) as *const v128);
                let lo = i32x4_extend_low_u16x8(v);
                let hi = i32x4_extend_high_u16x8(v);
                v128_store(dp.add(i) as *mut v128, lo);
                v128_store(dp.add(i + 4) as *mut v128, hi);
                i += 8;
            }
            while i + 4 <= w {
                let raw = v128_load64_zero(sp.add(i) as *const u64);
                let lo = i32x4_extend_low_u16x8(raw);
                v128_store(dp.add(i) as *mut v128, lo);
                i += 4;
            }
        }
        while i < w {
            dst[i] = (src[i] as i32) << shift;
            i += 1;
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn widen_shift(src: &[u16], dst: &mut [i32], w: usize, shift: i32) {
    for i in 0..w {
        dst[i] = (src[i] as i32) << shift;
    }
}

#[cfg(target_arch = "wasm32")]
fn fir_h_simd(line: &[u16], h: &[i32; 8], taps: usize, shift: u32, w: usize, out: &mut [i32]) {
    unsafe {
        let lp = line.as_ptr();
        let op = out.as_mut_ptr();
        let mut i = 0usize;
        if shift <= 7 {
            let c01 = i16x8_shuffle::<0, 8, 0, 8, 0, 8, 0, 8>(
                i16x8_splat(h[0] as i16),
                i16x8_splat(h[1] as i16),
            );
            let c23 = i16x8_shuffle::<0, 8, 0, 8, 0, 8, 0, 8>(
                i16x8_splat(h[2] as i16),
                i16x8_splat(h[3] as i16),
            );
            if taps == 8 {
                let c45 = i16x8_shuffle::<0, 8, 0, 8, 0, 8, 0, 8>(
                    i16x8_splat(h[4] as i16),
                    i16x8_splat(h[5] as i16),
                );
                let c67 = i16x8_shuffle::<0, 8, 0, 8, 0, 8, 0, 8>(
                    i16x8_splat(h[6] as i16),
                    i16x8_splat(h[7] as i16),
                );
                while i + 4 <= w {
                    let v0 = v128_load(lp.add(i) as *const v128);
                    let v1 = v128_load(lp.add(i + 3) as *const v128);
                    let s01 = i16x8_shuffle::<0, 1, 1, 2, 2, 3, 3, 4>(v0, v1);
                    let s23 = i16x8_shuffle::<2, 3, 3, 4, 4, 5, 5, 6>(v0, v1);
                    let s45 = i16x8_shuffle::<4, 5, 5, 6, 6, 7, 7, 13>(v0, v1);
                    let s67 = i16x8_shuffle::<6, 7, 7, 13, 13, 14, 14, 15>(v0, v1);
                    let acc = i32x4_add(
                        i32x4_add(i32x4_dot_i16x8(s01, c01), i32x4_dot_i16x8(s23, c23)),
                        i32x4_add(i32x4_dot_i16x8(s45, c45), i32x4_dot_i16x8(s67, c67)),
                    );
                    let v = if shift > 0 { i32x4_shr(acc, shift) } else { acc };
                    v128_store(op.add(i) as *mut v128, v);
                    i += 4;
                }
            } else {
                while i + 4 <= w {
                    let v0 = v128_load(lp.add(i) as *const v128);
                    let s01 = i16x8_shuffle::<0, 1, 1, 2, 2, 3, 3, 4>(v0, v0);
                    let s23 = i16x8_shuffle::<2, 3, 3, 4, 4, 5, 5, 6>(v0, v0);
                    let acc = i32x4_add(i32x4_dot_i16x8(s01, c01), i32x4_dot_i16x8(s23, c23));
                    let v = if shift > 0 { i32x4_shr(acc, shift) } else { acc };
                    v128_store(op.add(i) as *mut v128, v);
                    i += 4;
                }
            }
        }
        while i < w {
            let mut sum = 0i32;
            for k in 0..taps {
                sum += h[k] * line[i + k] as i32;
            }
            out[i] = if shift > 0 { sum >> shift } else { sum };
            i += 1;
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn fir_h_simd(line: &[u16], h: &[i32; 8], taps: usize, shift: u32, w: usize, out: &mut [i32]) {
    for i in 0..w {
        let mut sum = 0i32;
        for k in 0..taps {
            sum += h[k] * line[i + k] as i32;
        }
        out[i] = if shift > 0 { sum >> shift } else { sum };
    }
}

#[cfg(target_arch = "wasm32")]
fn fir_v_simd(ring: &[i32], rows: &[usize; 8], vf: &[i32; 8], taps: usize, shift: u32, w: usize, out: &mut [i32]) {
    unsafe {
        let rp = ring.as_ptr();
        let op = out.as_mut_ptr();
        let vv = [
            i32x4_splat(vf[0]),
            i32x4_splat(vf[1]),
            i32x4_splat(vf[2]),
            i32x4_splat(vf[3]),
            i32x4_splat(vf[4]),
            i32x4_splat(vf[5]),
            i32x4_splat(vf[6]),
            i32x4_splat(vf[7]),
        ];
        let mut i = 0usize;
        if taps == 8 {
            if shift == 0 {
                while i + 8 <= w {
                    let mut lo = i32x4_splat(0);
                    let mut hi = i32x4_splat(0);
                    for t in 0..8 {
                        let p = rp.add(rows[t] + i);
                        let vt = vv[t];
                        lo = i32x4_add(lo, i32x4_mul(v128_load(p as *const v128), vt));
                        hi = i32x4_add(hi, i32x4_mul(v128_load(p.add(4) as *const v128), vt));
                    }
                    v128_store(op.add(i) as *mut v128, lo);
                    v128_store(op.add(i + 4) as *mut v128, hi);
                    i += 8;
                }
                while i + 4 <= w {
                    let mut lo = i32x4_splat(0);
                    for t in 0..8 {
                        let p = rp.add(rows[t] + i);
                        lo = i32x4_add(lo, i32x4_mul(v128_load(p as *const v128), vv[t]));
                    }
                    v128_store(op.add(i) as *mut v128, lo);
                    i += 4;
                }
            } else {
                while i + 8 <= w {
                    let mut lo = i32x4_splat(0);
                    let mut hi = i32x4_splat(0);
                    for t in 0..8 {
                        let p = rp.add(rows[t] + i);
                        let vt = vv[t];
                        lo = i32x4_add(lo, i32x4_mul(v128_load(p as *const v128), vt));
                        hi = i32x4_add(hi, i32x4_mul(v128_load(p.add(4) as *const v128), vt));
                    }
                    v128_store(op.add(i) as *mut v128, i32x4_shr(lo, shift));
                    v128_store(op.add(i + 4) as *mut v128, i32x4_shr(hi, shift));
                    i += 8;
                }
                while i + 4 <= w {
                    let mut lo = i32x4_splat(0);
                    for t in 0..8 {
                        let p = rp.add(rows[t] + i);
                        lo = i32x4_add(lo, i32x4_mul(v128_load(p as *const v128), vv[t]));
                    }
                    v128_store(op.add(i) as *mut v128, i32x4_shr(lo, shift));
                    i += 4;
                }
            }
            while i < w {
                let mut sum = 0i32;
                for t in 0..8 {
                    sum += vf[t] * ring[rows[t] + i];
                }
                out[i] = if shift > 0 { sum >> shift } else { sum };
                i += 1;
            }
        } else {
            if shift == 0 {
                while i + 8 <= w {
                    let mut lo = i32x4_splat(0);
                    let mut hi = i32x4_splat(0);
                    for t in 0..4 {
                        let p = rp.add(rows[t] + i);
                        let vt = vv[t];
                        lo = i32x4_add(lo, i32x4_mul(v128_load(p as *const v128), vt));
                        hi = i32x4_add(hi, i32x4_mul(v128_load(p.add(4) as *const v128), vt));
                    }
                    v128_store(op.add(i) as *mut v128, lo);
                    v128_store(op.add(i + 4) as *mut v128, hi);
                    i += 8;
                }
                while i + 4 <= w {
                    let mut lo = i32x4_splat(0);
                    for t in 0..4 {
                        let p = rp.add(rows[t] + i);
                        lo = i32x4_add(lo, i32x4_mul(v128_load(p as *const v128), vv[t]));
                    }
                    v128_store(op.add(i) as *mut v128, lo);
                    i += 4;
                }
            } else {
                while i + 8 <= w {
                    let mut lo = i32x4_splat(0);
                    let mut hi = i32x4_splat(0);
                    for t in 0..4 {
                        let p = rp.add(rows[t] + i);
                        let vt = vv[t];
                        lo = i32x4_add(lo, i32x4_mul(v128_load(p as *const v128), vt));
                        hi = i32x4_add(hi, i32x4_mul(v128_load(p.add(4) as *const v128), vt));
                    }
                    v128_store(op.add(i) as *mut v128, i32x4_shr(lo, shift));
                    v128_store(op.add(i + 4) as *mut v128, i32x4_shr(hi, shift));
                    i += 8;
                }
                while i + 4 <= w {
                    let mut lo = i32x4_splat(0);
                    for t in 0..4 {
                        let p = rp.add(rows[t] + i);
                        lo = i32x4_add(lo, i32x4_mul(v128_load(p as *const v128), vv[t]));
                    }
                    v128_store(op.add(i) as *mut v128, i32x4_shr(lo, shift));
                    i += 4;
                }
            }
            while i < w {
                let mut sum = 0i32;
                for t in 0..4 {
                    sum += vf[t] * ring[rows[t] + i];
                }
                out[i] = if shift > 0 { sum >> shift } else { sum };
                i += 1;
            }
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn fir_v_simd(ring: &[i32], rows: &[usize; 8], vf: &[i32; 8], taps: usize, shift: u32, w: usize, out: &mut [i32]) {
    for i in 0..w {
        let mut sum = 0i32;
        for t in 0..taps {
            sum += vf[t] * ring[rows[t] + i];
        }
        out[i] = if shift > 0 { sum >> shift } else { sum };
    }
}

#[cfg(target_arch = "wasm32")]
fn combine_uni(row: &[i32], dst: &mut [u16], w: usize, shift: u32, off: i32, max: i32) {
    unsafe {
        let rp = row.as_ptr();
        let dp = dst.as_mut_ptr();
        let mut i = 0usize;
        let offv = i32x4_splat(off);
        let zero = i32x4_splat(0);
        let maxv = i32x4_splat(max);
        if shift > 0 {
            while i + 8 <= w {
                let a0 = v128_load(rp.add(i) as *const v128);
                let a1 = v128_load(rp.add(i + 4) as *const v128);
                let s0 = i32x4_shr(i32x4_add(a0, offv), shift);
                let s1 = i32x4_shr(i32x4_add(a1, offv), shift);
                let c0 = i32x4_min(i32x4_max(s0, zero), maxv);
                let c1 = i32x4_min(i32x4_max(s1, zero), maxv);
                let packed = i16x8_narrow_i32x4(c0, c1);
                v128_store(dp.add(i) as *mut v128, packed);
                i += 8;
            }
            while i + 4 <= w {
                let a0 = v128_load(rp.add(i) as *const v128);
                let s0 = i32x4_shr(i32x4_add(a0, offv), shift);
                let c0 = i32x4_min(i32x4_max(s0, zero), maxv);
                let packed = i16x8_narrow_i32x4(c0, zero);
                v128_store64_lane::<0>(packed, dp.add(i) as *mut u64);
                i += 4;
            }
        } else {
            while i + 8 <= w {
                let a0 = v128_load(rp.add(i) as *const v128);
                let a1 = v128_load(rp.add(i + 4) as *const v128);
                let s0 = i32x4_add(a0, offv);
                let s1 = i32x4_add(a1, offv);
                let c0 = i32x4_min(i32x4_max(s0, zero), maxv);
                let c1 = i32x4_min(i32x4_max(s1, zero), maxv);
                let packed = i16x8_narrow_i32x4(c0, c1);
                v128_store(dp.add(i) as *mut v128, packed);
                i += 8;
            }
            while i + 4 <= w {
                let a0 = v128_load(rp.add(i) as *const v128);
                let s0 = i32x4_add(a0, offv);
                let c0 = i32x4_min(i32x4_max(s0, zero), maxv);
                let packed = i16x8_narrow_i32x4(c0, zero);
                v128_store64_lane::<0>(packed, dp.add(i) as *mut u64);
                i += 4;
            }
        }
        while i < w {
            let v = if shift > 0 { (row[i] + off) >> shift } else { row[i] + off };
            dst[i] = v.clamp(0, max) as u16;
            i += 1;
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn combine_uni(row: &[i32], dst: &mut [u16], w: usize, shift: u32, off: i32, max: i32) {
    for i in 0..w {
        let v = if shift > 0 { (row[i] + off) >> shift } else { row[i] + off };
        dst[i] = v.clamp(0, max) as u16;
    }
}

#[cfg(target_arch = "wasm32")]
fn combine_bi(row0: &[i32], row1: &[i32], dst: &mut [u16], w: usize, shift: u32, off: i32, max: i32) {
    unsafe {
        let p0 = row0.as_ptr();
        let p1 = row1.as_ptr();
        let dp = dst.as_mut_ptr();
        let mut i = 0usize;
        let offv = i32x4_splat(off);
        let zero = i32x4_splat(0);
        let maxv = i32x4_splat(max);
        while i + 8 <= w {
            let a0 = v128_load(p0.add(i) as *const v128);
            let a1 = v128_load(p0.add(i + 4) as *const v128);
            let b0 = v128_load(p1.add(i) as *const v128);
            let b1 = v128_load(p1.add(i + 4) as *const v128);
            let s0 = i32x4_shr(i32x4_add(i32x4_add(a0, b0), offv), shift);
            let s1 = i32x4_shr(i32x4_add(i32x4_add(a1, b1), offv), shift);
            let c0 = i32x4_min(i32x4_max(s0, zero), maxv);
            let c1 = i32x4_min(i32x4_max(s1, zero), maxv);
            let packed = i16x8_narrow_i32x4(c0, c1);
            v128_store(dp.add(i) as *mut v128, packed);
            i += 8;
        }
        while i + 4 <= w {
            let a0 = v128_load(p0.add(i) as *const v128);
            let b0 = v128_load(p1.add(i) as *const v128);
            let s0 = i32x4_shr(i32x4_add(i32x4_add(a0, b0), offv), shift);
            let c0 = i32x4_min(i32x4_max(s0, zero), maxv);
            let packed = i16x8_narrow_i32x4(c0, zero);
            v128_store64_lane::<0>(packed, dp.add(i) as *mut u64);
            i += 4;
        }
        while i < w {
            let v = (row0[i] + row1[i] + off) >> shift;
            dst[i] = v.clamp(0, max) as u16;
            i += 1;
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn combine_bi(row0: &[i32], row1: &[i32], dst: &mut [u16], w: usize, shift: u32, off: i32, max: i32) {
    for i in 0..w {
        let v = (row0[i] + row1[i] + off) >> shift;
        dst[i] = v.clamp(0, max) as u16;
    }
}

#[cfg(target_arch = "wasm32")]
fn combine_uni_weighted(row: &[i32], dst: &mut [u16], w: usize, weight: i32, round: i32, shift: u32, off: i32, max: i32) {
    unsafe {
        let rp = row.as_ptr();
        let dp = dst.as_mut_ptr();
        let mut i = 0usize;
        let wv = i32x4_splat(weight);
        let roundv = i32x4_splat(round);
        let offv = i32x4_splat(off);
        let zero = i32x4_splat(0);
        let maxv = i32x4_splat(max);
        while i + 8 <= w {
            let a0 = v128_load(rp.add(i) as *const v128);
            let a1 = v128_load(rp.add(i + 4) as *const v128);
            let s0 = i32x4_add(i32x4_shr(i32x4_add(i32x4_mul(a0, wv), roundv), shift), offv);
            let s1 = i32x4_add(i32x4_shr(i32x4_add(i32x4_mul(a1, wv), roundv), shift), offv);
            let c0 = i32x4_min(i32x4_max(s0, zero), maxv);
            let c1 = i32x4_min(i32x4_max(s1, zero), maxv);
            let packed = i16x8_narrow_i32x4(c0, c1);
            v128_store(dp.add(i) as *mut v128, packed);
            i += 8;
        }
        while i + 4 <= w {
            let a0 = v128_load(rp.add(i) as *const v128);
            let s0 = i32x4_add(i32x4_shr(i32x4_add(i32x4_mul(a0, wv), roundv), shift), offv);
            let c0 = i32x4_min(i32x4_max(s0, zero), maxv);
            let packed = i16x8_narrow_i32x4(c0, zero);
            v128_store64_lane::<0>(packed, dp.add(i) as *mut u64);
            i += 4;
        }
        while i < w {
            let v = (((row[i] * weight + round) >> shift) + off).clamp(0, max);
            dst[i] = v as u16;
            i += 1;
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn combine_uni_weighted(row: &[i32], dst: &mut [u16], w: usize, weight: i32, round: i32, shift: u32, off: i32, max: i32) {
    for i in 0..w {
        let v = (((row[i] * weight + round) >> shift) + off).clamp(0, max);
        dst[i] = v as u16;
    }
}

#[cfg(target_arch = "wasm32")]
fn combine_bi_weighted(row0: &[i32], row1: &[i32], dst: &mut [u16], w: usize, w0: i32, w1: i32, round: i32, shift: u32, max: i32) {
    unsafe {
        let p0 = row0.as_ptr();
        let p1 = row1.as_ptr();
        let dp = dst.as_mut_ptr();
        let mut i = 0usize;
        let w0v = i32x4_splat(w0);
        let w1v = i32x4_splat(w1);
        let roundv = i32x4_splat(round);
        let zero = i32x4_splat(0);
        let maxv = i32x4_splat(max);
        while i + 8 <= w {
            let a0 = v128_load(p0.add(i) as *const v128);
            let a1 = v128_load(p0.add(i + 4) as *const v128);
            let b0 = v128_load(p1.add(i) as *const v128);
            let b1 = v128_load(p1.add(i + 4) as *const v128);
            let s0 = i32x4_shr(
                i32x4_add(i32x4_add(i32x4_mul(a0, w0v), i32x4_mul(b0, w1v)), roundv),
                shift,
            );
            let s1 = i32x4_shr(
                i32x4_add(i32x4_add(i32x4_mul(a1, w0v), i32x4_mul(b1, w1v)), roundv),
                shift,
            );
            let c0 = i32x4_min(i32x4_max(s0, zero), maxv);
            let c1 = i32x4_min(i32x4_max(s1, zero), maxv);
            let packed = i16x8_narrow_i32x4(c0, c1);
            v128_store(dp.add(i) as *mut v128, packed);
            i += 8;
        }
        while i + 4 <= w {
            let a0 = v128_load(p0.add(i) as *const v128);
            let b0 = v128_load(p1.add(i) as *const v128);
            let s0 = i32x4_shr(
                i32x4_add(i32x4_add(i32x4_mul(a0, w0v), i32x4_mul(b0, w1v)), roundv),
                shift,
            );
            let c0 = i32x4_min(i32x4_max(s0, zero), maxv);
            let packed = i16x8_narrow_i32x4(c0, zero);
            v128_store64_lane::<0>(packed, dp.add(i) as *mut u64);
            i += 4;
        }
        while i < w {
            let v = (row0[i] * w0 + row1[i] * w1 + round) >> shift;
            dst[i] = v.clamp(0, max) as u16;
            i += 1;
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn combine_bi_weighted(row0: &[i32], row1: &[i32], dst: &mut [u16], w: usize, w0: i32, w1: i32, round: i32, shift: u32, max: i32) {
    for i in 0..w {
        let v = (row0[i] * w0 + row1[i] * w1 + round) >> shift;
        dst[i] = v.clamp(0, max) as u16;
    }
}

#[cfg(target_arch = "wasm32")]
fn average_rows(r0: &[u16], r1: &[u16], dst: &mut [u16]) {
    let n = dst.len();
    let mut i = 0usize;
    unsafe {
        let one = i16x8_splat(1);
        while i + 8 <= n {
            let a = v128_load(r0.as_ptr().add(i) as *const v128);
            let b = v128_load(r1.as_ptr().add(i) as *const v128);
            let s = i16x8_add(i16x8_add(a, b), one);
            let avg = u16x8_shr(s, 1);
            v128_store(dst.as_mut_ptr().add(i) as *mut v128, avg);
            i += 8;
        }
    }
    while i < n {
        dst[i] = ((r0[i] as u32 + r1[i] as u32 + 1) >> 1) as u16;
        i += 1;
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn average_rows(r0: &[u16], r1: &[u16], dst: &mut [u16]) {
    for i in 0..dst.len() {
        dst[i] = ((r0[i] as u32 + r1[i] as u32 + 1) >> 1) as u16;
    }
}

#[allow(clippy::too_many_arguments)]
fn fill_horizontal(
    prep: &Prepared<'_>,
    plane: usize,
    sy: i32,
    w: usize,
    is_luma: bool,
    shift1: i32,
    raw_mid: i32,
    out: &mut [i32],
) {
    let Some(pic) = prep.pic else {
        out[..w].fill(1 << 13);
        return;
    };
    let n = if is_luma { 8 } else { 4 };
    let before = if is_luma { 3 } else { 1 };
    if prep.ref_w <= 0 || prep.ref_h <= 0 {
        if prep.x_frac == 0 {
            out[..w].fill(raw_mid);
        } else {
            let mut sum = 0i32;
            for k in 0..n {
                sum += prep.hf[k];
            }
            let v = (sum * raw_mid) >> shift1;
            out[..w].fill(v);
        }
        return;
    }
    let cy = sy.clamp(0, prep.ref_h - 1) as usize;
    let stride = pic.strides[plane];
    let start = cy * stride;
    let row = &pic.planes[plane][start..start + prep.ref_w as usize];
    let maxx = prep.ref_w - 1;
    if prep.x_frac == 0 {
        if prep.x_int >= 0 && prep.x_int + w as i32 <= prep.ref_w {
            let start = prep.x_int as usize;
            widen_shift(&row[start..start + w], out, w, 0);
            return;
        }
        for i in 0..w {
            let x = (prep.x_int + i as i32).clamp(0, maxx) as usize;
            out[i] = row[x] as i32;
        }
        return;
    }
    let x_start = prep.x_int - before;
    let need = w + n - 1;
    if x_start >= 0 && x_start + need as i32 <= prep.ref_w {
        let start = x_start as usize;
        fir_h_simd(&row[start..start + need], &prep.hf, n, shift1 as u32, w, out);
        return;
    }
    let mut line = MaybeUninit::<[u16; 80]>::uninit();
    let lp = line.as_mut_ptr() as *mut u16;
    unsafe {
        for i in 0..need {
            let x = (x_start + i as i32).clamp(0, maxx) as usize;
            *lp.add(i) = *row.as_ptr().add(x);
        }
    }
    let line_slice = unsafe { std::slice::from_raw_parts(lp as *const u16, need) };
    fir_h_simd(line_slice, &prep.hf, n, shift1 as u32, w, out);
}

#[allow(clippy::too_many_arguments)]
fn compute_row(
    state: &mut RowState<'_>,
    ring: &mut [i32],
    j: usize,
    w: usize,
    plane: usize,
    is_luma: bool,
    bit_depth: u8,
    out: &mut [i32; 64],
) {
    let prep = &state.prep;
    if prep.pic.is_none() {
        out[..w].fill(1 << 13);
        return;
    }
    let mc_shift = 14 - bit_depth as i32;
    let shift1 = (bit_depth as i32 - 8).max(0);
    let raw_mid = 1i32 << (bit_depth - 1);
    if prep.x_frac == 0 && prep.y_frac == 0 {
        if prep.ref_w <= 0 || prep.ref_h <= 0 {
            out[..w].fill(raw_mid << mc_shift);
            return;
        }
        let pic = prep.pic.unwrap();
        let sy = prep.y_int + j as i32;
        let cy = sy.clamp(0, prep.ref_h - 1) as usize;
        let stride = pic.strides[plane];
        let start = cy * stride;
        let row = &pic.planes[plane][start..start + prep.ref_w as usize];
        if prep.x_int >= 0 && prep.x_int + w as i32 <= prep.ref_w {
            let xs = prep.x_int as usize;
            widen_shift(&row[xs..xs + w], &mut out[..w], w, mc_shift);
            return;
        }
        let maxx = prep.ref_w - 1;
        for i in 0..w {
            let x = (prep.x_int + i as i32).clamp(0, maxx) as usize;
            out[i] = (row[x] as i32) << mc_shift;
        }
        return;
    }
    if prep.y_frac == 0 {
        fill_horizontal(prep, plane, prep.y_int + j as i32, w, is_luma, shift1, raw_mid, &mut out[..w]);
        return;
    }
    let n = if is_luma { 8 } else { 4 };
    let mask = n - 1;
    let before = if is_luma { 3 } else { 1 };
    let need_r = j + n;
    while state.next_r < need_r {
        let r = state.next_r;
        let sy = prep.y_int - before + r as i32;
        let slot = (r & mask) * w;
        fill_horizontal(prep, plane, sy, w, is_luma, shift1, raw_mid, &mut ring[slot..slot + w]);
        state.next_r += 1;
    }
    let vf = &prep.vf;
    let right_shift = if prep.x_frac != 0 { 6 } else { shift1 };
    let rows = if is_luma {
        [
            (j & 7) * w,
            ((j + 1) & 7) * w,
            ((j + 2) & 7) * w,
            ((j + 3) & 7) * w,
            ((j + 4) & 7) * w,
            ((j + 5) & 7) * w,
            ((j + 6) & 7) * w,
            ((j + 7) & 7) * w,
        ]
    } else {
        [
            (j & 3) * w,
            ((j + 1) & 3) * w,
            ((j + 2) & 3) * w,
            ((j + 3) & 3) * w,
            0,
            0,
            0,
            0,
        ]
    };
    fir_v_simd(ring, &rows, vf, if is_luma { 8 } else { 4 }, right_shift as u32, w, &mut out[..w]);
}

fn weight_for(plane: usize, list: usize, idx: usize, wt: &PredWeightTable) -> (i32, i32, i32) {
    if plane == 0 {
        let denom = wt.luma_log2_weight_denom as i32;
        let def = 1i32 << denom;
        let arr = if list == 0 { &wt.luma_weight_l0 } else { &wt.luma_weight_l1 };
        let (wv, ov) = arr.get(idx).copied().unwrap_or((def, 0));
        (wv, ov, denom)
    } else {
        let denom = wt.chroma_log2_weight_denom as i32;
        let def = 1i32 << denom;
        let arr = if list == 0 { &wt.chroma_weight_l0 } else { &wt.chroma_weight_l1 };
        let tup = arr.get(idx).copied().unwrap_or([(def, 0), (def, 0)]);
        let (wv, ov) = tup[plane - 1];
        (wv, ov, denom)
    }
}

#[allow(clippy::too_many_arguments)]
pub fn motion_compensation_pu(
    cur: &mut Picture,
    refs_l0: &[Option<&Picture>],
    refs_l1: &[Option<&Picture>],
    x0: usize,
    y0: usize,
    w: usize,
    h: usize,
    weighted: bool,
    wt: &PredWeightTable,
    sps: &Sps,
    ring0: &mut [i32],
    ring1: &mut [i32],
) {
    let field = cur.mv_at(x0, y0);
    if field.pred_flag == 0 {
        return;
    }
    let is_l0 = field.pred_flag & 1 != 0;
    let is_l1 = field.pred_flag & 2 != 0;
    let sub_w = match sps.chroma_format_idc { 1 | 2 => 1usize, _ => 0 };
    let sub_h = match sps.chroma_format_idc { 1 => 1usize, _ => 0 };
    let cw = w >> sub_w;
    let ch = h >> sub_h;
    let c_widths = [w, cw, cw];
    let c_heights = [h, ch, ch];
    let cx0 = [x0, x0 >> sub_w, x0 >> sub_w];
    let cy0 = [y0, y0 >> sub_h, y0 >> sub_h];
    let mut row0 = [0i32; 64];
    let mut row1 = [0i32; 64];
    for plane in 0..3 {
        if plane != 0 && sps.chroma_array_type() == 0 {
            continue;
        }
        let pw = c_widths[plane];
        let ph = c_heights[plane];
        if pw == 0 || ph == 0 {
            continue;
        }
        let bd = if plane == 0 { cur.bit_depth_y } else { cur.bit_depth_c };
        let is_luma = plane == 0;
        let csh_w = if plane == 0 { 0 } else { sub_w as u32 };
        let csh_h = if plane == 0 { 0 } else { sub_h as u32 };
        let l0_idx = if is_l0 { field.ref_idx[0] as usize } else { 0 };
        let l1_idx = if is_l1 { field.ref_idx[1] as usize } else { 0 };
        let (l0_mx, l0_my) = if is_luma {
            (field.mv[0].x as i32, field.mv[0].y as i32)
        } else {
            (((field.mv[0].x as i32 * 2) >> csh_w), ((field.mv[0].y as i32 * 2) >> csh_h))
        };
        let (l1_mx, l1_my) = if is_luma {
            (field.mv[1].x as i32, field.mv[1].y as i32)
        } else {
            (((field.mv[1].x as i32 * 2) >> csh_w), ((field.mv[1].y as i32 * 2) >> csh_h))
        };
        let mut l0 = prepare_list(is_l0, refs_l0, l0_idx, plane, cx0[plane] as i32, cy0[plane] as i32, l0_mx, l0_my, is_luma);
        let mut l1 = prepare_list(is_l1, refs_l1, l1_idx, plane, cx0[plane] as i32, cy0[plane] as i32, l1_mx, l1_my, is_luma);
        let is_bi = l0.is_some() && l1.is_some();
        let ofs_scale = if sps.range_ext.high_precision_offsets_enabled { 1 } else { 1i32 << (bd as i32 - 8) };
        let (w0, o0, den0) = if weighted && is_l0 { weight_for(plane, 0, l0_idx, wt) } else { (1, 0, 0) };
        let (w1, o1, den1) = if weighted && is_l1 { weight_for(plane, 1, l1_idx, wt) } else { (1, 0, 0) };
        let mc_shift = 14 - bd as i32;
        let max = (1i32 << bd) - 1;
        let base_fast = ofs_scale <= 16 && max <= 32767;
        let bi_log2wd = mc_shift + den0;
        let bi_fast = weighted
            && is_bi
            && base_fast
            && bi_log2wd >= 0
            && bi_log2wd <= 14
            && w0.abs() <= 2048
            && w1.abs() <= 2048
            && o0.abs() <= 2048
            && o1.abs() <= 2048;
        let bi_round = if bi_fast {
            (o0 * ofs_scale + o1 * ofs_scale + 1) << bi_log2wd
        } else {
            0
        };
        let bi_round64 = if weighted && is_bi && !bi_fast {
            ((o0 * ofs_scale + o1 * ofs_scale + 1) as i64) << bi_log2wd
        } else {
            0
        };
        let u0_shift = mc_shift + den0;
        let u0_fast = weighted
            && is_l0
            && base_fast
            && u0_shift >= 0
            && u0_shift <= 14
            && w0.abs() <= 2048
            && o0.abs() <= 2048;
        let u0_round = if u0_fast && u0_shift > 0 { 1i32 << (u0_shift - 1) } else { 0 };
        let u0_round64 = if weighted && is_l0 && !u0_fast && u0_shift > 0 { 1i64 << (u0_shift - 1) } else { 0 };
        let u0_offs = o0 * ofs_scale;
        let u1_shift = mc_shift + den1;
        let u1_fast = weighted
            && is_l1
            && base_fast
            && u1_shift >= 0
            && u1_shift <= 14
            && w1.abs() <= 2048
            && o1.abs() <= 2048;
        let u1_round = if u1_fast && u1_shift > 0 { 1i32 << (u1_shift - 1) } else { 0 };
        let u1_round64 = if weighted && is_l1 && !u1_fast && u1_shift > 0 { 1i64 << (u1_shift - 1) } else { 0 };
        let u1_offs = o1 * ofs_scale;
        let dst_plane = &mut cur.planes[plane];
        let dst_stride = cur.strides[plane];
        let dst_w = cur.plane_w[plane];
        let dst_h = cur.plane_h[plane];
        let dst_x = cx0[plane];
        let dst_y = cy0[plane];
        let in_bounds = dst_x + pw <= dst_w && dst_y + ph <= dst_h;
        if !weighted && in_bounds {
            let int_l0 = l0.as_ref().map_or(false, |s| {
                s.prep.x_frac == 0
                    && s.prep.y_frac == 0
                    && s.prep.pic.is_some()
                    && s.prep.x_int >= 0
                    && s.prep.y_int >= 0
                    && s.prep.x_int + pw as i32 <= s.prep.ref_w
                    && s.prep.y_int + ph as i32 <= s.prep.ref_h
            });
            let int_l1 = l1.as_ref().map_or(false, |s| {
                s.prep.x_frac == 0
                    && s.prep.y_frac == 0
                    && s.prep.pic.is_some()
                    && s.prep.x_int >= 0
                    && s.prep.y_int >= 0
                    && s.prep.x_int + pw as i32 <= s.prep.ref_w
                    && s.prep.y_int + ph as i32 <= s.prep.ref_h
            });
            if is_bi && int_l0 && int_l1 {
                let p0 = l0.as_ref().unwrap().prep.pic.unwrap();
                let p1 = l1.as_ref().unwrap().prep.pic.unwrap();
                let x_0 = l0.as_ref().unwrap().prep.x_int as usize;
                let y_0 = l0.as_ref().unwrap().prep.y_int as usize;
                let x_1 = l1.as_ref().unwrap().prep.x_int as usize;
                let y_1 = l1.as_ref().unwrap().prep.y_int as usize;
                for yy in 0..ph {
                    let r0 = &p0.planes[plane][(y_0 + yy) * p0.strides[plane] + x_0..(y_0 + yy) * p0.strides[plane] + x_0 + pw];
                    let r1 = &p1.planes[plane][(y_1 + yy) * p1.strides[plane] + x_1..(y_1 + yy) * p1.strides[plane] + x_1 + pw];
                    let dst_row = &mut dst_plane[(dst_y + yy) * dst_stride + dst_x..(dst_y + yy) * dst_stride + dst_x + pw];
                    average_rows(r0, r1, dst_row);
                }
                continue;
            }
            if !is_bi && l0.is_some() && int_l0 {
                let p0 = l0.as_ref().unwrap().prep.pic.unwrap();
                let x_0 = l0.as_ref().unwrap().prep.x_int as usize;
                let y_0 = l0.as_ref().unwrap().prep.y_int as usize;
                for yy in 0..ph {
                    let src = (y_0 + yy) * p0.strides[plane] + x_0;
                    let dst = (dst_y + yy) * dst_stride + dst_x;
                    dst_plane[dst..dst + pw].copy_from_slice(&p0.planes[plane][src..src + pw]);
                }
                continue;
            }
            if !is_bi && l1.is_some() && !l0.is_some() && int_l1 {
                let p1 = l1.as_ref().unwrap().prep.pic.unwrap();
                let x_1 = l1.as_ref().unwrap().prep.x_int as usize;
                let y_1 = l1.as_ref().unwrap().prep.y_int as usize;
                for yy in 0..ph {
                    let src = (y_1 + yy) * p1.strides[plane] + x_1;
                    let dst = (dst_y + yy) * dst_stride + dst_x;
                    dst_plane[dst..dst + pw].copy_from_slice(&p1.planes[plane][src..src + pw]);
                }
                continue;
            }
        }
        let _ = in_bounds;
        for yy in 0..ph {
            if let Some(st) = l0.as_mut() {
                compute_row(st, ring0, yy, pw, plane, is_luma, bd, &mut row0);
            }
            if let Some(st) = l1.as_mut() {
                compute_row(st, ring1, yy, pw, plane, is_luma, bd, &mut row1);
            }
            let py = dst_y + yy;
            if py >= dst_h || dst_x >= dst_w {
                continue;
            }
            let vw = pw.min(dst_w - dst_x);
            let base = py * dst_stride + dst_x;
            let dst_row = &mut dst_plane[base..base + vw];
            if is_bi {
                if weighted {
                    if bi_fast {
                        combine_bi_weighted(&row0[..vw], &row1[..vw], dst_row, vw, w0, w1, bi_round, (bi_log2wd + 1) as u32, max);
                    } else {
                        for xx in 0..vw {
                            let a = row0[xx] as i64;
                            let b = row1[xx] as i64;
                            let v = ((a * w0 as i64 + b * w1 as i64 + bi_round64) >> (bi_log2wd + 1)) as i32;
                            dst_row[xx] = clip_sample(v, bd);
                        }
                    }
                } else {
                    let shift = (mc_shift + 1) as u32;
                    let off = 1i32 << (shift - 1);
                    combine_bi(&row0[..vw], &row1[..vw], dst_row, vw, shift, off, max);
                }
            } else if l0.is_some() {
                if weighted {
                    if u0_fast {
                        combine_uni_weighted(&row0[..vw], dst_row, vw, w0, u0_round, u0_shift as u32, u0_offs, max);
                    } else {
                        for xx in 0..vw {
                            let v = ((row0[xx] as i64 * w0 as i64 + u0_round64) >> u0_shift) as i32 + u0_offs;
                            dst_row[xx] = clip_sample(v, bd);
                        }
                    }
                } else {
                    let off = if mc_shift > 0 { 1i32 << (mc_shift - 1) } else { 0 };
                    combine_uni(&row0[..vw], dst_row, vw, mc_shift as u32, off, max);
                }
            } else if l1.is_some() {
                if weighted {
                    if u1_fast {
                        combine_uni_weighted(&row1[..vw], dst_row, vw, w1, u1_round, u1_shift as u32, u1_offs, max);
                    } else {
                        for xx in 0..vw {
                            let v = ((row1[xx] as i64 * w1 as i64 + u1_round64) >> u1_shift) as i32 + u1_offs;
                            dst_row[xx] = clip_sample(v, bd);
                        }
                    }
                } else {
                    let off = if mc_shift > 0 { 1i32 << (mc_shift - 1) } else { 0 };
                    combine_uni(&row1[..vw], dst_row, vw, mc_shift as u32, off, max);
                }
            } else {
                dst_row.fill(0);
            }
        }
    }
}
