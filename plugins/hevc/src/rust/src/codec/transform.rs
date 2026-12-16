#[cfg(target_arch = "wasm32")]
use core::arch::wasm32::*;
#[cfg(target_arch = "wasm32")]
use core::mem::MaybeUninit;

const DST4: [[i32; 4]; 4] = [
    [29, 74, 84, 55],
    [55, 74, -29, -84],
    [74, 0, -74, 74],
    [84, -74, 55, -29],
];

const MATRIX: [[i8; 32]; 32] = [
    [
        64, 64, 64, 64, 64, 64, 64, 64, 64, 64, 64, 64, 64, 64, 64, 64,
        64, 64, 64, 64, 64, 64, 64, 64, 64, 64, 64, 64, 64, 64, 64, 64,
    ],
    [
        90, 90, 88, 85, 82, 78, 73, 67, 61, 54, 46, 38, 31, 22, 13, 4,
        -4, -13, -22, -31, -38, -46, -54, -61, -67, -73, -78, -82, -85, -88, -90, -90,
    ],
    [
        90, 87, 80, 70, 57, 43, 25, 9, -9, -25, -43, -57, -70, -80, -87, -90,
        -90, -87, -80, -70, -57, -43, -25, -9, 9, 25, 43, 57, 70, 80, 87, 90,
    ],
    [
        90, 82, 67, 46, 22, -4, -31, -54, -73, -85, -90, -88, -78, -61, -38, -13,
        13, 38, 61, 78, 88, 90, 85, 73, 54, 31, 4, -22, -46, -67, -82, -90,
    ],
    [
        89, 75, 50, 18, -18, -50, -75, -89, -89, -75, -50, -18, 18, 50, 75, 89,
        89, 75, 50, 18, -18, -50, -75, -89, -89, -75, -50, -18, 18, 50, 75, 89,
    ],
    [
        88, 67, 31, -13, -54, -82, -90, -78, -46, -4, 38, 73, 90, 85, 61, 22,
        -22, -61, -85, -90, -73, -38, 4, 46, 78, 90, 82, 54, 13, -31, -67, -88,
    ],
    [
        87, 57, 9, -43, -80, -90, -70, -25, 25, 70, 90, 80, 43, -9, -57, -87,
        -87, -57, -9, 43, 80, 90, 70, 25, -25, -70, -90, -80, -43, 9, 57, 87,
    ],
    [
        85, 46, -13, -67, -90, -73, -22, 38, 82, 88, 54, -4, -61, -90, -78, -31,
        31, 78, 90, 61, 4, -54, -88, -82, -38, 22, 73, 90, 67, 13, -46, -85,
    ],
    [
        83, 36, -36, -83, -83, -36, 36, 83, 83, 36, -36, -83, -83, -36, 36, 83,
        83, 36, -36, -83, -83, -36, 36, 83, 83, 36, -36, -83, -83, -36, 36, 83,
    ],
    [
        82, 22, -54, -90, -61, 13, 78, 85, 31, -46, -90, -67, 4, 73, 88, 38,
        -38, -88, -73, -4, 67, 90, 46, -31, -85, -78, -13, 61, 90, 54, -22, -82,
    ],
    [
        80, 9, -70, -87, -25, 57, 90, 43, -43, -90, -57, 25, 87, 70, -9, -80,
        -80, -9, 70, 87, 25, -57, -90, -43, 43, 90, 57, -25, -87, -70, 9, 80,
    ],
    [
        78, -4, -82, -73, 13, 85, 67, -22, -88, -61, 31, 90, 54, -38, -90, -46,
        46, 90, 38, -54, -90, -31, 61, 88, 22, -67, -85, -13, 73, 82, 4, -78,
    ],
    [
        75, -18, -89, -50, 50, 89, 18, -75, -75, 18, 89, 50, -50, -89, -18, 75,
        75, -18, -89, -50, 50, 89, 18, -75, -75, 18, 89, 50, -50, -89, -18, 75,
    ],
    [
        73, -31, -90, -22, 78, 67, -38, -90, -13, 82, 61, -46, -88, -4, 85, 54,
        -54, -85, 4, 88, 46, -61, -82, 13, 90, 38, -67, -78, 22, 90, 31, -73,
    ],
    [
        70, -43, -87, 9, 90, 25, -80, -57, 57, 80, -25, -90, -9, 87, 43, -70,
        -70, 43, 87, -9, -90, -25, 80, 57, -57, -80, 25, 90, 9, -87, -43, 70,
    ],
    [
        67, -54, -78, 38, 85, -22, -90, 4, 90, 13, -88, -31, 82, 46, -73, -61,
        61, 73, -46, -82, 31, 88, -13, -90, -4, 90, 22, -85, -38, 78, 54, -67,
    ],
    [
        64, -64, -64, 64, 64, -64, -64, 64, 64, -64, -64, 64, 64, -64, -64, 64,
        64, -64, -64, 64, 64, -64, -64, 64, 64, -64, -64, 64, 64, -64, -64, 64,
    ],
    [
        61, -73, -46, 82, 31, -88, -13, 90, -4, -90, 22, 85, -38, -78, 54, 67,
        -67, -54, 78, 38, -85, -22, 90, 4, -90, 13, 88, -31, -82, 46, 73, -61,
    ],
    [
        57, -80, -25, 90, -9, -87, 43, 70, -70, -43, 87, 9, -90, 25, 80, -57,
        -57, 80, 25, -90, 9, 87, -43, -70, 70, 43, -87, -9, 90, -25, -80, 57,
    ],
    [
        54, -85, -4, 88, -46, -61, 82, 13, -90, 38, 67, -78, -22, 90, -31, -73,
        73, 31, -90, 22, 78, -67, -38, 90, -13, -82, 61, 46, -88, 4, 85, -54,
    ],
    [
        50, -89, 18, 75, -75, -18, 89, -50, -50, 89, -18, -75, 75, 18, -89, 50,
        50, -89, 18, 75, -75, -18, 89, -50, -50, 89, -18, -75, 75, 18, -89, 50,
    ],
    [
        46, -90, 38, 54, -90, 31, 61, -88, 22, 67, -85, 13, 73, -82, 4, 78,
        -78, -4, 82, -73, -13, 85, -67, -22, 88, -61, -31, 90, -54, -38, 90, -46,
    ],
    [
        43, -90, 57, 25, -87, 70, 9, -80, 80, -9, -70, 87, -25, -57, 90, -43,
        -43, 90, -57, -25, 87, -70, -9, 80, -80, 9, 70, -87, 25, 57, -90, 43,
    ],
    [
        38, -88, 73, -4, -67, 90, -46, -31, 85, -78, 13, 61, -90, 54, 22, -82,
        82, -22, -54, 90, -61, -13, 78, -85, 31, 46, -90, 67, 4, -73, 88, -38,
    ],
    [
        36, -83, 83, -36, -36, 83, -83, 36, 36, -83, 83, -36, -36, 83, -83, 36,
        36, -83, 83, -36, -36, 83, -83, 36, 36, -83, 83, -36, -36, 83, -83, 36,
    ],
    [
        31, -78, 90, -61, 4, 54, -88, 82, -38, -22, 73, -90, 67, -13, -46, 85,
        -85, 46, 13, -67, 90, -73, 22, 38, -82, 88, -54, -4, 61, -90, 78, -31,
    ],
    [
        25, -70, 90, -80, 43, 9, -57, 87, -87, 57, -9, -43, 80, -90, 70, -25,
        -25, 70, -90, 80, -43, -9, 57, -87, 87, -57, 9, 43, -80, 90, -70, 25,
    ],
    [
        22, -61, 85, -90, 73, -38, -4, 46, -78, 90, -82, 54, -13, -31, 67, -88,
        88, -67, 31, 13, -54, 82, -90, 78, -46, 4, 38, -73, 90, -85, 61, -22,
    ],
    [
        18, -50, 75, -89, 89, -75, 50, -18, -18, 50, -75, 89, -89, 75, -50, 18,
        18, -50, 75, -89, 89, -75, 50, -18, -18, 50, -75, 89, -89, 75, -50, 18,
    ],
    [
        13, -38, 61, -78, 88, -90, 85, -73, 54, -31, 4, 22, -46, 67, -82, 90,
        -90, 82, -67, 46, -22, -4, 31, -54, 73, -85, 90, -88, 78, -61, 38, -13,
    ],
    [
        9, -25, 43, -57, 70, -80, 87, -90, 90, -87, 80, -70, 57, -43, 25, -9,
        -9, 25, -43, 57, -70, 80, -87, 90, -90, 87, -80, 70, -57, 43, -25, 9,
    ],
    [
        4, -13, 22, -31, 38, -46, 54, -61, 67, -73, 78, -82, 85, -88, 90, -90,
        90, -90, 88, -85, 82, -78, 73, -67, 61, -54, 46, -38, 31, -22, 13, -4,
    ],
];

fn clip16(v: i32) -> i16 {
    v.clamp(-32768, 32767) as i16
}

pub fn inverse_transform(coeffs: &mut [i16], log2_size: u8, bit_depth: u32, luma_intra_4x4: bool) {
    let n = 1usize << log2_size;
    if coeffs.len() < n * n {
        return;
    }
    let dst4 = luma_intra_4x4 && n == 4;
    let step = 32 / n;
    let mut tmp = vec![0i16; n * n];
    for col in 0..n {
        for i in 0..n {
            let mut sum = 0i32;
            for k in 0..n {
                let m = if dst4 { DST4[i][k] } else { MATRIX[k * step][i] as i32 };
                sum += m * coeffs[k * n + col] as i32;
            }
            tmp[i * n + col] = clip16((sum + 64) >> 7);
        }
    }
    let shift = 20u32.saturating_sub(bit_depth);
    let add = 1i32 << (shift.max(1) - 1);
    for row in 0..n {
        for i in 0..n {
            let mut sum = 0i32;
            for k in 0..n {
                let m = if dst4 { DST4[i][k] } else { MATRIX[k * step][i] as i32 };
                sum += m * tmp[row * n + k] as i32;
            }
            coeffs[row * n + i] = clip16((sum + add) >> shift);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dc_only_4x4_matches_scaling() {
        let mut coeffs = [0i16; 16];
        coeffs[0] = 128;
        inverse_transform(&mut coeffs, 2, 8, false);
        assert_eq!(&coeffs[..], &[1i16; 16]);
    }

    #[test]
    fn zero_block_stays_zero() {
        let mut coeffs = [0i16; 64];
        inverse_transform(&mut coeffs, 3, 8, false);
        assert!(coeffs.iter().all(|&v| v == 0));
    }
}

fn dct_1d(input: &[i64; 32], out: &mut [i64; 32], n: usize, step: usize, active: usize) {
    if active == 0 {
        out[..n].fill(0);
        return;
    }
    if n == 2 {
        let a = input[0];
        let b = if active > 1 { input[1] } else { 0 };
        out[0] = 64 * (a + b);
        out[1] = 64 * (a - b);
        return;
    }
    let half = n >> 1;
    let even_active = ((active + 1) >> 1).min(half);
    let odd_active = (active >> 1).min(half);
    let mut even = [0i64; 32];
    let mut odd = [0i64; 32];
    for m in 0..even_active {
        even[m] = input[m << 1];
    }
    for m in 0..odd_active {
        odd[m] = input[(m << 1) + 1];
    }
    let mut e = [0i64; 32];
    dct_1d(&even, &mut e, half, step << 1, even_active);
    let stride = step << 1;
    for i in 0..half {
        let mut sum = 0i64;
        let mut row = step;
        for m in 0..odd_active {
            sum += MATRIX[row][i] as i64 * odd[m];
            row += stride;
        }
        let ev = e[i];
        out[i] = ev + sum;
        out[n - 1 - i] = ev - sum;
    }
}

#[inline(always)]
fn dct4_core(x0: i32, x1: i32, x2: i32, x3: i32, active: usize, step: usize) -> [i32; 4] {
    if active == 0 {
        return [0; 4];
    }
    let even_active = ((active + 1) >> 1).min(2);
    let odd_active = (active >> 1).min(2);
    let a0 = x0;
    let a1 = if even_active > 1 { x2 } else { 0 };
    let e0 = 64 * (a0 + a1);
    let e1 = 64 * (a0 - a1);
    let b0 = if odd_active > 0 { x1 } else { 0 };
    let b1 = if odd_active > 1 { x3 } else { 0 };
    let sum0 = MATRIX[step][0] as i32 * b0 + MATRIX[step * 3][0] as i32 * b1;
    let sum1 = MATRIX[step][1] as i32 * b0 + MATRIX[step * 3][1] as i32 * b1;
    [e0 + sum0, e1 + sum1, e1 - sum1, e0 - sum0]
}

#[inline]
fn dct8_core(input: &[i32; 32], in_off: usize, in_stride: usize, active: usize, step: usize, out: &mut [i32]) {
    if active == 0 {
        out[..8].fill(0);
        return;
    }
    let x0 = input[in_off];
    let x1 = if active > 1 { input[in_off + in_stride] } else { 0 };
    let x2 = if active > 2 { input[in_off + 2 * in_stride] } else { 0 };
    let x3 = if active > 3 { input[in_off + 3 * in_stride] } else { 0 };
    let x4 = if active > 4 { input[in_off + 4 * in_stride] } else { 0 };
    let x5 = if active > 5 { input[in_off + 5 * in_stride] } else { 0 };
    let x6 = if active > 6 { input[in_off + 6 * in_stride] } else { 0 };
    let x7 = if active > 7 { input[in_off + 7 * in_stride] } else { 0 };
    let even_active = ((active + 1) >> 1).min(4);
    let e = dct4_core(x0, x2, x4, x6, even_active, step << 1);
    let o0 = if active > 1 { x1 } else { 0 };
    let o1 = if active > 3 { x3 } else { 0 };
    let o2 = if active > 5 { x5 } else { 0 };
    let o3 = if active > 7 { x7 } else { 0 };
    let stride = step << 1;
    for i in 0..4 {
        let sum = MATRIX[step][i] as i32 * o0
            + MATRIX[step + stride][i] as i32 * o1
            + MATRIX[step + 2 * stride][i] as i32 * o2
            + MATRIX[step + 3 * stride][i] as i32 * o3;
        out[i] = e[i] + sum;
        out[7 - i] = e[i] - sum;
    }
}

#[inline]
fn dct16_core(input: &[i32; 32], in_off: usize, in_stride: usize, active: usize, step: usize, out: &mut [i32]) {
    if active == 0 {
        out[..16].fill(0);
        return;
    }
    let half = 8usize;
    let even_active = ((active + 1) >> 1).min(half);
    let odd_active = (active >> 1).min(half);
    dct8_core(input, in_off, in_stride << 1, even_active, step << 1, &mut out[..half]);
    let stride = step << 1;
    for i in 0..half {
        let mut sum = 0i32;
        let mut row = step;
        let mut src = in_off + in_stride;
        for _ in 0..odd_active {
            sum += MATRIX[row][i] as i32 * input[src];
            row += stride;
            src += in_stride << 1;
        }
        let ev = out[i];
        out[i] = ev + sum;
        out[15 - i] = ev - sum;
    }
}

#[inline]
fn dct32_core(input: &[i32; 32], in_off: usize, in_stride: usize, active: usize, step: usize, out: &mut [i32]) {
    if active == 0 {
        out[..32].fill(0);
        return;
    }
    let half = 16usize;
    let even_active = ((active + 1) >> 1).min(half);
    let odd_active = (active >> 1).min(half);
    dct16_core(input, in_off, in_stride << 1, even_active, step << 1, &mut out[..half]);
    let stride = step << 1;
    for i in 0..half {
        let mut sum = 0i32;
        let mut row = step;
        let mut src = in_off + in_stride;
        for _ in 0..odd_active {
            sum += MATRIX[row][i] as i32 * input[src];
            row += stride;
            src += in_stride << 1;
        }
        let ev = out[i];
        out[i] = ev + sum;
        out[31 - i] = ev - sum;
    }
}

#[inline]
fn dct_1d_i32_fast(
    input: &[i32; 32],
    in_off: usize,
    in_stride: usize,
    out: &mut [i32],
    n: usize,
    step: usize,
    active: usize,
) {
    if active == 0 {
        out[..n].fill(0);
        return;
    }
    match n {
        2 => {
            let a = input[in_off];
            let b = if active > 1 { input[in_off + in_stride] } else { 0 };
            out[0] = 64 * (a + b);
            out[1] = 64 * (a - b);
        }
        4 => {
            let x0 = input[in_off];
            let x1 = if active > 1 { input[in_off + in_stride] } else { 0 };
            let x2 = if active > 2 { input[in_off + 2 * in_stride] } else { 0 };
            let x3 = if active > 3 { input[in_off + 3 * in_stride] } else { 0 };
            let r = dct4_core(x0, x1, x2, x3, active.min(4), step);
            out[..4].copy_from_slice(&r);
        }
        8 => dct8_core(input, in_off, in_stride, active.min(8), step, out),
        16 => dct16_core(input, in_off, in_stride, active.min(16), step, out),
        _ => dct32_core(input, in_off, in_stride, active.min(32), step, out),
    }
}

fn dst4_1d(input: &[i64; 32], out: &mut [i64; 32]) {
    let x0 = input[0];
    let x1 = input[1];
    let x2 = input[2];
    let x3 = input[3];
    out[0] = 29 * x0 + 74 * x1 + 84 * x2 + 55 * x3;
    out[1] = 55 * x0 + 74 * x1 - 29 * x2 - 84 * x3;
    out[2] = 74 * x0 - 74 * x2 + 74 * x3;
    out[3] = 84 * x0 - 74 * x1 + 55 * x2 - 29 * x3;
}

fn dst4_1d_i32(input: &[i32; 32], out: &mut [i32; 32]) {
    let x0 = input[0];
    let x1 = input[1];
    let x2 = input[2];
    let x3 = input[3];
    out[0] = 29 * x0 + 74 * x1 + 84 * x2 + 55 * x3;
    out[1] = 55 * x0 + 74 * x1 - 29 * x2 - 84 * x3;
    out[2] = 74 * x0 - 74 * x2 + 74 * x3;
    out[3] = 84 * x0 - 74 * x1 + 55 * x2 - 29 * x3;
}

pub fn inverse_transform_i32(coeffs: &mut [i32], log2_size: u8, bit_depth: u32, luma_intra_4x4: bool) {
    let n = 1usize << log2_size;
    inverse_transform_i32_bounded(coeffs, log2_size, bit_depth, luma_intra_4x4, n, n, i32::MAX, false);
}

fn wide_transform_i32_bounded(
    coeffs: &mut [i32],
    log2_size: u8,
    bit_depth: u32,
    luma_intra_4x4: bool,
    nz_cols: usize,
    nz_rows: usize,
    coeff_min: i64,
    coeff_max: i64,
) {
    if !(2..=5).contains(&log2_size) {
        return;
    }
    let n = 1usize << log2_size;
    if coeffs.len() < n * n {
        return;
    }
    let dst4 = luma_intra_4x4 && n == 4;
    let step = 32 / n;
    let cols = nz_cols.clamp(1, n);
    let rows = nz_rows.clamp(1, n);
    let shift = 20u32.saturating_sub(bit_depth);
    let add = 1i64 << (shift.max(1) - 1);
    let mut tmp = [0i32; 1024];
    let mut input = [0i64; 32];
    let mut output = [0i64; 32];
    for col in 0..cols {
        for k in 0..rows {
            input[k] = coeffs[k * n + col] as i64;
        }
        for k in rows..n {
            input[k] = 0;
        }
        if dst4 {
            dst4_1d(&input, &mut output);
        } else {
            dct_1d(&input, &mut output, n, step, rows);
        }
        for i in 0..n {
            tmp[i * n + col] = ((output[i] + 64) >> 7).clamp(coeff_min, coeff_max) as i32;
        }
    }
    for row in 0..n {
        for k in 0..cols {
            input[k] = tmp[row * n + k] as i64;
        }
        for k in cols..n {
            input[k] = 0;
        }
        if dst4 {
            dst4_1d(&input, &mut output);
        } else {
            dct_1d(&input, &mut output, n, step, cols);
        }
        for i in 0..n {
            let v = ((output[i] + add) >> shift).clamp(coeff_min, coeff_max);
            coeffs[row * n + i] = v as i32;
        }
    }
}

pub fn inverse_transform_i32_bounded(
    coeffs: &mut [i32],
    log2_size: u8,
    bit_depth: u32,
    luma_intra_4x4: bool,
    nz_cols: usize,
    nz_rows: usize,
    max_abs: i32,
    extended_precision: bool,
) {
    let range_shift = if extended_precision { 15.max(bit_depth + 6) } else { 15 };
    let coeff_min_i64 = -(1i64 << range_shift);
    let coeff_max_i64 = (1i64 << range_shift) - 1;
    let coeff_min = coeff_min_i64 as i32;
    let coeff_max = coeff_max_i64 as i32;
    if max_abs > 700_000 {
        wide_transform_i32_bounded(
            coeffs,
            log2_size,
            bit_depth,
            luma_intra_4x4,
            nz_cols,
            nz_rows,
            coeff_min_i64,
            coeff_max_i64,
        );
        return;
    }
    if !(2..=5).contains(&log2_size) {
        return;
    }
    let n = 1usize << log2_size;
    if coeffs.len() < n * n {
        return;
    }
    let dst4 = luma_intra_4x4 && n == 4;
    let step = 32 / n;
    let cols = nz_cols.clamp(1, n);
    let rows = nz_rows.clamp(1, n);
    let shift = 20u32.saturating_sub(bit_depth);
    let add = 1i32 << (shift.max(1) - 1);
    let mut input = [0i32; 32];
    let mut output = [0i32; 32];
    for col in 0..cols {
        if rows == 1 {
            input[0] = coeffs[col];
        } else {
            for k in 0..rows {
                input[k] = coeffs[k * n + col];
            }
        }
        if dst4 {
            for k in rows..4 {
                input[k] = 0;
            }
            dst4_1d_i32(&input, &mut output);
        } else {
            dct_1d_i32_fast(&input, 0, 1, &mut output[..n], n, step, rows);
        }
        for i in 0..n {
            coeffs[i * n + col] = ((output[i] + 64) >> 7).clamp(coeff_min, coeff_max);
        }
    }
    for row in 0..n {
        if cols == 1 {
            input[0] = coeffs[row * n];
        } else {
            for k in 0..cols {
                input[k] = coeffs[row * n + k];
            }
        }
        if dst4 {
            for k in cols..4 {
                input[k] = 0;
            }
            dst4_1d_i32(&input, &mut output);
        } else {
            dct_1d_i32_fast(&input, 0, 1, &mut output[..n], n, step, cols);
        }
        for i in 0..n {
            coeffs[row * n + i] = ((output[i] + add) >> shift).clamp(coeff_min, coeff_max);
        }
    }
}

#[cfg(target_arch = "wasm32")]
unsafe fn dct4_vec4(inp: *const v128, in_off: usize, stride: usize, active: usize, step: usize, out: *mut v128) {
    let zero = i32x4_splat(0);
    if active == 0 {
        for i in 0..4 {
            *out.add(i) = zero;
        }
        return;
    }
    let x0 = *inp.add(in_off);
    let x1 = if active > 1 { *inp.add(in_off + stride) } else { zero };
    let x2 = if active > 2 { *inp.add(in_off + 2 * stride) } else { zero };
    let x3 = if active > 3 { *inp.add(in_off + 3 * stride) } else { zero };
    let even_active = ((active + 1) >> 1).min(2);
    let odd_active = (active >> 1).min(2);
    let a1 = if even_active > 1 { x2 } else { zero };
    let e0 = i32x4_shl(i32x4_add(x0, a1), 6);
    let e1 = i32x4_shl(i32x4_sub(x0, a1), 6);
    let b0 = if odd_active > 0 { x1 } else { zero };
    let b1 = if odd_active > 1 { x3 } else { zero };
    let sum0 = i32x4_add(
        i32x4_mul(b0, i32x4_splat(MATRIX[step][0] as i32)),
        i32x4_mul(b1, i32x4_splat(MATRIX[step * 3][0] as i32)),
    );
    let sum1 = i32x4_add(
        i32x4_mul(b0, i32x4_splat(MATRIX[step][1] as i32)),
        i32x4_mul(b1, i32x4_splat(MATRIX[step * 3][1] as i32)),
    );
    *out = i32x4_add(e0, sum0);
    *out.add(1) = i32x4_add(e1, sum1);
    *out.add(2) = i32x4_sub(e1, sum1);
    *out.add(3) = i32x4_sub(e0, sum0);
}

#[cfg(target_arch = "wasm32")]
unsafe fn dct8_vec4(inp: *const v128, in_off: usize, stride: usize, active: usize, step: usize, out: *mut v128) {
    let zero = i32x4_splat(0);
    if active == 0 {
        for i in 0..8 {
            *out.add(i) = zero;
        }
        return;
    }
    let x1 = if active > 1 { *inp.add(in_off + stride) } else { zero };
    let x3 = if active > 3 { *inp.add(in_off + 3 * stride) } else { zero };
    let x5 = if active > 5 { *inp.add(in_off + 5 * stride) } else { zero };
    let x7 = if active > 7 { *inp.add(in_off + 7 * stride) } else { zero };
    let even_active = ((active + 1) >> 1).min(4);
    dct4_vec4(inp, in_off, stride << 1, even_active, step << 1, out);
    let o0 = if active > 1 { x1 } else { zero };
    let o1 = if active > 3 { x3 } else { zero };
    let o2 = if active > 5 { x5 } else { zero };
    let o3 = if active > 7 { x7 } else { zero };
    let st = step << 1;
    for i in 0..4 {
        let sum = i32x4_add(
            i32x4_add(
                i32x4_mul(o0, i32x4_splat(MATRIX[step][i] as i32)),
                i32x4_mul(o1, i32x4_splat(MATRIX[step + st][i] as i32)),
            ),
            i32x4_add(
                i32x4_mul(o2, i32x4_splat(MATRIX[step + 2 * st][i] as i32)),
                i32x4_mul(o3, i32x4_splat(MATRIX[step + 3 * st][i] as i32)),
            ),
        );
        let ev = *out.add(i);
        *out.add(i) = i32x4_add(ev, sum);
        *out.add(7 - i) = i32x4_sub(ev, sum);
    }
}

#[cfg(target_arch = "wasm32")]
unsafe fn dct16_vec4(inp: *const v128, in_off: usize, stride: usize, active: usize, step: usize, out: *mut v128) {
    let zero = i32x4_splat(0);
    if active == 0 {
        for i in 0..16 {
            *out.add(i) = zero;
        }
        return;
    }
    let half = 8usize;
    let even_active = ((active + 1) >> 1).min(half);
    let odd_active = (active >> 1).min(half);
    dct8_vec4(inp, in_off, stride << 1, even_active, step << 1, out);
    let st = step << 1;
    for i in 0..half {
        let mut sum = zero;
        let mut row = step;
        let mut off = in_off + stride;
        for _ in 0..odd_active {
            sum = i32x4_add(sum, i32x4_mul(*inp.add(off), i32x4_splat(MATRIX[row][i] as i32)));
            row += st;
            off += stride << 1;
        }
        let ev = *out.add(i);
        *out.add(i) = i32x4_add(ev, sum);
        *out.add(15 - i) = i32x4_sub(ev, sum);
    }
}

#[cfg(target_arch = "wasm32")]
unsafe fn dct32_vec4(inp: *const v128, in_off: usize, stride: usize, active: usize, step: usize, out: *mut v128) {
    let zero = i32x4_splat(0);
    if active == 0 {
        for i in 0..32 {
            *out.add(i) = zero;
        }
        return;
    }
    let half = 16usize;
    let even_active = ((active + 1) >> 1).min(half);
    let odd_active = (active >> 1).min(half);
    dct16_vec4(inp, in_off, stride << 1, even_active, step << 1, out);
    let st = step << 1;
    for i in 0..half {
        let mut sum = zero;
        let mut row = step;
        let mut off = in_off + stride;
        for _ in 0..odd_active {
            sum = i32x4_add(sum, i32x4_mul(*inp.add(off), i32x4_splat(MATRIX[row][i] as i32)));
            row += st;
            off += stride << 1;
        }
        let ev = *out.add(i);
        *out.add(i) = i32x4_add(ev, sum);
        *out.add(31 - i) = i32x4_sub(ev, sum);
    }
}

#[cfg(target_arch = "wasm32")]
unsafe fn dct1d_vec4(inp: *const v128, in_off: usize, stride: usize, out: *mut v128, n: usize, step: usize, active: usize) {
    match n {
        4 => dct4_vec4(inp, in_off, stride, active.min(4), step, out),
        8 => dct8_vec4(inp, in_off, stride, active.min(8), step, out),
        16 => dct16_vec4(inp, in_off, stride, active.min(16), step, out),
        _ => dct32_vec4(inp, in_off, stride, active.min(32), step, out),
    }
}

#[cfg(target_arch = "wasm32")]
unsafe fn transpose4x4(r0: v128, r1: v128, r2: v128, r3: v128) -> (v128, v128, v128, v128) {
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
#[allow(clippy::too_many_arguments)]
unsafe fn inverse_transform_add_vec4(
    coeffs: &mut [i32],
    n: usize,
    bit_depth: u32,
    cols: usize,
    rows: usize,
    coeff_min: i32,
    coeff_max: i32,
    dst: &mut [u16],
    stride: usize,
    dst_x: usize,
    dst_y: usize,
    dst_w: usize,
    dst_h: usize,
    max_sample: i32,
) {
    let step = 32 / n;
    let shift = 20u32.saturating_sub(bit_depth);
    let add = 1i32 << (shift.max(1) - 1);
    let mut vin = MaybeUninit::<[v128; 32]>::uninit();
    let mut vout = MaybeUninit::<[v128; 32]>::uninit();
    let vp_in = vin.as_mut_ptr() as *mut v128;
    let vp_out = vout.as_mut_ptr() as *mut v128;
    let zero = i32x4_splat(0);
    let minv = i32x4_splat(coeff_min);
    let maxv = i32x4_splat(coeff_max);
    let mut input = [0i32; 32];
    let mut output = [0i32; 32];
    let mut col = 0usize;
    while col + 4 <= cols {
        for k in 0..rows {
            let v = v128_load(coeffs.as_ptr().add(k * n + col) as *const v128);
            v128_store(vp_in.add(k), v);
        }
        dct1d_vec4(vp_in, 0, 1, vp_out, n, step, rows);
        for i in 0..n {
            let v = *vp_out.add(i);
            let v = i32x4_shr(i32x4_add(v, i32x4_splat(64)), 7);
            let v = i32x4_min(i32x4_max(v, minv), maxv);
            v128_store(coeffs.as_mut_ptr().add(i * n + col) as *mut v128, v);
        }
        col += 4;
    }
    while col < cols {
        if rows == 1 {
            input[0] = coeffs[col];
        } else {
            for k in 0..rows {
                input[k] = coeffs[k * n + col];
            }
        }
        dct_1d_i32_fast(&input, 0, 1, &mut output[..n], n, step, rows);
        for i in 0..n {
            coeffs[i * n + col] = ((output[i] + 64) >> 7).clamp(coeff_min, coeff_max);
        }
        col += 1;
    }
    let use_h = n.min(dst_h);
    let use_w = n.min(dst_w);
    let addv = i32x4_splat(add);
    let sh = shift;
    let add_const = |v: v128| -> v128 {
        let v = if sh > 0 { i32x4_shr(i32x4_add(v, addv), sh) } else { i32x4_add(v, addv) };
        i32x4_min(i32x4_max(v, minv), maxv)
    };
    let mut row = 0usize;
    while row + 4 <= use_h {
        let mut c = 0usize;
        while c + 4 <= cols {
            let p = coeffs.as_ptr().add(row * n + c);
            let r0 = v128_load(p as *const v128);
            let r1 = v128_load(p.add(n) as *const v128);
            let r2 = v128_load(p.add(2 * n) as *const v128);
            let r3 = v128_load(p.add(3 * n) as *const v128);
            let (t0, t1, t2, t3) = transpose4x4(r0, r1, r2, r3);
            v128_store(vp_in.add(c), t0);
            v128_store(vp_in.add(c + 1), t1);
            v128_store(vp_in.add(c + 2), t2);
            v128_store(vp_in.add(c + 3), t3);
            c += 4;
        }
        while c < cols {
            let v0 = i32x4_replace_lane::<0>(zero, coeffs[row * n + c]);
            let v1 = i32x4_replace_lane::<1>(v0, coeffs[(row + 1) * n + c]);
            let v2 = i32x4_replace_lane::<2>(v1, coeffs[(row + 2) * n + c]);
            let v3 = i32x4_replace_lane::<3>(v2, coeffs[(row + 3) * n + c]);
            v128_store(vp_in.add(c), v3);
            c += 1;
        }
        dct1d_vec4(vp_in, 0, 1, vp_out, n, step, cols);
        let maxs = i32x4_splat(max_sample);
        let mut oc = 0usize;
        while oc + 4 <= use_w {
            let v0 = *vp_out.add(oc);
            let v1 = *vp_out.add(oc + 1);
            let v2 = *vp_out.add(oc + 2);
            let v3 = *vp_out.add(oc + 3);
            let (r0, r1, r2, r3) = transpose4x4(v0, v1, v2, v3);
            let rows_out = [r0, r1, r2, r3];
            for j in 0..4 {
                let rr = row + j;
                let cvec = add_const(rows_out[j]);
                let ptr = dst.as_mut_ptr().add((dst_y + rr) * stride + dst_x + oc);
                let raw = v128_load64_zero(ptr as *const u64);
                let dvec = i32x4_extend_low_u16x8(raw);
                let s = i32x4_min(i32x4_max(i32x4_add(dvec, cvec), zero), maxs);
                let packed = i16x8_narrow_i32x4(s, zero);
                v128_store64_lane::<0>(packed, ptr as *mut u64);
            }
            oc += 4;
        }
        while oc < use_w {
            let v = *vp_out.add(oc);
            let mut lanes = [0i32; 4];
            v128_store(lanes.as_mut_ptr() as *mut v128, v);
            for j in 0..4 {
                let c = ((lanes[j] + add) >> shift).clamp(coeff_min, coeff_max);
                let rr = row + j;
                let idx = (dst_y + rr) * stride + dst_x + oc;
                dst[idx] = (dst[idx] as i32 + c).clamp(0, max_sample) as u16;
            }
            oc += 1;
        }
        row += 4;
    }
    while row < use_h {
        if cols == 1 {
            input[0] = coeffs[row * n];
        } else {
            for k in 0..cols {
                input[k] = coeffs[row * n + k];
            }
        }
        dct_1d_i32_fast(&input, 0, 1, &mut output[..n], n, step, cols);
        let row_base = (dst_y + row) * stride + dst_x;
        for i in 0..use_w {
            let c = ((output[i] + add) >> shift).clamp(coeff_min, coeff_max);
            let idx = row_base + i;
            dst[idx] = (dst[idx] as i32 + c).clamp(0, max_sample) as u16;
        }
        row += 1;
    }
}

#[cfg(target_arch = "wasm32")]
fn add_constant_residual(dst: &mut [u16], stride: usize, dst_x: usize, dst_y: usize, w: usize, h: usize, dc: i32, max_sample: i32) {
    let dc_splat = i32x4_splat(dc);
    let zero = i32x4_splat(0);
    let maxv = i32x4_splat(max_sample);
    for yy in 0..h {
        let start = (dst_y + yy) * stride + dst_x;
        let row = &mut dst[start..start + w];
        let rp = row.as_mut_ptr();
        let mut xx = 0usize;
        unsafe {
            while xx + 8 <= w {
                let dv = v128_load(rp.add(xx) as *const v128);
                let d0 = i32x4_add(i32x4_extend_low_u16x8(dv), dc_splat);
                let d1 = i32x4_add(i32x4_extend_high_u16x8(dv), dc_splat);
                let c0 = i32x4_min(i32x4_max(d0, zero), maxv);
                let c1 = i32x4_min(i32x4_max(d1, zero), maxv);
                let packed = i16x8_narrow_i32x4(c0, c1);
                v128_store(rp.add(xx) as *mut v128, packed);
                xx += 8;
            }
            while xx < w {
                *rp.add(xx) = (*rp.add(xx) as i32 + dc).clamp(0, max_sample) as u16;
                xx += 1;
            }
        }
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn add_constant_residual(dst: &mut [u16], stride: usize, dst_x: usize, dst_y: usize, w: usize, h: usize, dc: i32, max_sample: i32) {
    for yy in 0..h {
        let start = (dst_y + yy) * stride + dst_x;
        for xx in 0..w {
            let idx = start + xx;
            dst[idx] = (dst[idx] as i32 + dc).clamp(0, max_sample) as u16;
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub fn inverse_transform_add_i32_bounded(
    coeffs: &mut [i32],
    log2_size: u8,
    bit_depth: u32,
    luma_intra_4x4: bool,
    nz_cols: usize,
    nz_rows: usize,
    extended_precision: bool,
    dst: &mut [u16],
    stride: usize,
    dst_x: usize,
    dst_y: usize,
    dst_w: usize,
    dst_h: usize,
    max_sample: i32,
) {
    let range_shift = if extended_precision { 15.max(bit_depth + 6) } else { 15 };
    let coeff_min = (-(1i64 << range_shift)) as i32;
    let coeff_max = ((1i64 << range_shift) - 1) as i32;
    if !(2..=5).contains(&log2_size) {
        return;
    }
    let n = 1usize << log2_size;
    if coeffs.len() < n * n || dst_w == 0 || dst_h == 0 {
        return;
    }
    let dst4 = luma_intra_4x4 && n == 4;
    let cols = nz_cols.clamp(1, n);
    let rows = nz_rows.clamp(1, n);
    if !dst4 && cols == 1 && rows == 1 {
        let c = coeffs[0] as i64;
        let v1 = ((64i64 * c + 64) >> 7).clamp(coeff_min as i64, coeff_max as i64);
        let shift = 20u32.saturating_sub(bit_depth);
        let add = 1i64 << (shift.max(1) - 1);
        let dc = ((64i64 * v1 + add) >> shift).clamp(coeff_min as i64, coeff_max as i64) as i32;
        let w = n.min(dst_w);
        let h = n.min(dst_h);
        add_constant_residual(dst, stride, dst_x, dst_y, w, h, dc, max_sample);
        return;
    }
    #[cfg(target_arch = "wasm32")]
    if !dst4 {
        let cols = nz_cols.clamp(1, n);
        let rows = nz_rows.clamp(1, n);
        unsafe {
            inverse_transform_add_vec4(
                coeffs,
                n,
                bit_depth,
                cols,
                rows,
                coeff_min,
                coeff_max,
                dst,
                stride,
                dst_x,
                dst_y,
                dst_w,
                dst_h,
                max_sample,
            );
        }
        return;
    }
    let step = 32 / n;
    let cols = nz_cols.clamp(1, n);
    let rows = nz_rows.clamp(1, n);
    let shift = 20u32.saturating_sub(bit_depth);
    let add = 1i32 << (shift.max(1) - 1);
    let mut input = [0i32; 32];
    let mut output = [0i32; 32];
    for col in 0..cols {
        if rows == 1 {
            input[0] = coeffs[col];
        } else {
            for k in 0..rows {
                input[k] = coeffs[k * n + col];
            }
        }
        if dst4 {
            for k in rows..4 {
                input[k] = 0;
            }
            dst4_1d_i32(&input, &mut output);
        } else {
            dct_1d_i32_fast(&input, 0, 1, &mut output[..n], n, step, rows);
        }
        for i in 0..n {
            coeffs[i * n + col] = ((output[i] + 64) >> 7).clamp(coeff_min, coeff_max);
        }
    }
    let use_h = n.min(dst_h);
    let use_w = n.min(dst_w);
    for row in 0..use_h {
        if cols == 1 {
            input[0] = coeffs[row * n];
        } else {
            for k in 0..cols {
                input[k] = coeffs[row * n + k];
            }
        }
        if dst4 {
            for k in cols..4 {
                input[k] = 0;
            }
            dst4_1d_i32(&input, &mut output);
        } else {
            dct_1d_i32_fast(&input, 0, 1, &mut output[..n], n, step, cols);
        }
        let row_base = (dst_y + row) * stride + dst_x;
        for i in 0..use_w {
            let c = ((output[i] + add) >> shift).clamp(coeff_min, coeff_max);
            let idx = row_base + i;
            dst[idx] = (dst[idx] as i32 + c).clamp(0, max_sample) as u16;
        }
    }
}

#[cfg(test)]
mod fast_tests {
    use super::*;

    fn reference(coeffs: &[i32], log2_size: u8, bit_depth: u32, dst: bool, ext: bool) -> Vec<i32> {
        let range_shift = if ext { 15.max(bit_depth + 6) } else { 15 };
        let coeff_min = -(1i64 << range_shift);
        let coeff_max = (1i64 << range_shift) - 1;
        let n = 1usize << log2_size;
        let step = 32 / n;
        let mut tmp = vec![0i32; n * n];
        for col in 0..n {
            for i in 0..n {
                let mut sum = 0i64;
                for k in 0..n {
                    let m = if dst { DST4[i][k] as i64 } else { MATRIX[k * step][i] as i64 };
                    sum += m * coeffs[k * n + col] as i64;
                }
                tmp[i * n + col] = ((sum + 64) >> 7).clamp(coeff_min, coeff_max) as i32;
            }
        }
        let shift = 20u32.saturating_sub(bit_depth);
        let add = 1i64 << (shift.max(1) - 1);
        let mut out = vec![0i32; n * n];
        for row in 0..n {
            for i in 0..n {
                let mut sum = 0i64;
                for k in 0..n {
                    let m = if dst { DST4[i][k] as i64 } else { MATRIX[k * step][i] as i64 };
                    sum += m * tmp[row * n + k] as i64;
                }
                out[row * n + i] = ((sum + add) >> shift).clamp(coeff_min, coeff_max) as i32;
            }
        }
        out
    }

    #[test]
    fn fast_transform_matches_reference() {
        for log2_size in 2..=5u8 {
            let n = 1usize << log2_size;
            for bd in [8u32, 10, 12] {
                for dst in [false, true] {
                    if dst && log2_size != 2 {
                        continue;
                    }
                    for (scale, ext) in [(10i32, false), (2000, false), (900_000, false), (2000, true)] {
                        let mut seed = 123456789u32 ^ (log2_size as u32) ^ bd ^ (scale as u32);
                        let mut coeffs = vec![0i32; n * n];
                        for v in coeffs.iter_mut() {
                            seed = seed.wrapping_mul(1664525).wrapping_add(1013904223);
                            *v = ((seed >> 8) as i32 % scale) - scale / 2;
                        }
                        let slow = reference(&coeffs, log2_size, bd, dst, ext);
                        let mut fast = coeffs.clone();
                        inverse_transform_i32_bounded(&mut fast, log2_size, bd, dst, n, n, i32::MAX, ext);
                        assert_eq!(fast, slow, "mismatch size {} bd {} dst {}", log2_size, bd, dst);
                        let mut max_x = 0usize;
                        let mut max_y = 0usize;
                        let mut max_abs = 0i32;
                        for y in 0..n {
                            for x in 0..n {
                                let v = coeffs[y * n + x];
                                if v != 0 {
                                    max_x = max_x.max(x);
                                    max_y = max_y.max(y);
                                }
                                max_abs = max_abs.max(v.saturating_abs());
                            }
                        }
                        let mut bounded = coeffs.clone();
                        inverse_transform_i32_bounded(&mut bounded, log2_size, bd, dst, max_x + 1, max_y + 1, max_abs, ext);
                        assert_eq!(bounded, slow, "bounded mismatch size {} scale {}", log2_size, scale);
                    }
                }
            }
        }
    }
}
