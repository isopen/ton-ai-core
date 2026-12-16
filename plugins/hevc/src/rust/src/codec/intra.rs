use super::params::{Pps, Sps};
use super::picture::Picture;
use core::mem::MaybeUninit;
#[cfg(target_arch = "wasm32")]
use core::arch::wasm32::*;
#[cfg(target_arch = "wasm32")]
static XSEQ4: [i32; 4] = [1, 2, 3, 4];

#[derive(Debug, Clone, Copy, Default)]
pub struct RefAvail {
    pub up_left: bool,
    pub up: bool,
    pub up_right: bool,
    pub left: bool,
    pub bottom_left: bool,
}

#[derive(Clone, Copy)]
struct Refs {
    top: [u16; 65],
    left: [u16; 65],
}

const fn build_zscan() -> [i32; 256] {
    let mut table = [0i32; 256];
    let mut y = 0usize;
    while y < 16 {
        let mut x = 0usize;
        while x < 16 {
            let mut val = 0i32;
            let mut i = 0usize;
            while i < 4 {
                let m = 1usize << i;
                if x & m != 0 {
                    val += (m * m) as i32;
                }
                if y & m != 0 {
                    val += (2 * m * m) as i32;
                }
                i += 1;
            }
            table[y * 16 + x] = val;
            x += 1;
        }
        y += 1;
    }
    table
}

static ZSCAN: [i32; 256] = build_zscan();

fn zscan(x: i32, y: i32, log2_diff: u32) -> i32 {
    if x < 0 || y < 0 {
        return -1;
    }
    let mask = (1i32 << log2_diff) - 1;
    let xx = (x & mask) as usize;
    let yy = (y & mask) as usize;
    ZSCAN[(yy << 4) + xx]
}

pub fn compute_availability(
    pic: &Picture,
    sps: &Sps,
    lx0: usize,
    ly0: usize,
    lw: usize,
    lh: usize,
) -> RefAvail {
    let ctb_log2 = sps.ctb_log2_size();
    let ctb_shift = ctb_log2 as usize;
    let ctb_size = 1usize << ctb_shift;
    let ctb_mask = ctb_size - 1;
    let pic_w = pic.width;
    let pic_h = pic.height;
    let w_ctbs = (pic_w + ctb_mask) >> ctb_shift;
    let ctb_x = lx0 >> ctb_shift;
    let ctb_y = ly0 >> ctb_shift;
    let cur_rs = ctb_y * w_ctbs + ctb_x;
    let cur_slice = pic.slice_addr.get(cur_rs).copied().unwrap_or(-1);
    let cur_tile = pic.tile_id.get(cur_rs).copied().unwrap_or(0);
    let ctb_avail = |cx: usize, cy: usize| -> bool {
        if cx >= w_ctbs || (cy << ctb_shift) >= pic_h {
            return false;
        }
        let rs = cy * w_ctbs + cx;
        let sa = pic.slice_addr.get(rs).copied().unwrap_or(-1);
        sa >= 0 && sa == cur_slice && pic.tile_id.get(rs).copied().unwrap_or(0) == cur_tile
    };
    let ctb_left = ctb_x > 0 && ctb_avail(ctb_x - 1, ctb_y);
    let ctb_up = ctb_y > 0 && ctb_avail(ctb_x, ctb_y - 1);
    let ctb_up_left = ctb_x > 0 && ctb_y > 0 && ctb_avail(ctb_x - 1, ctb_y - 1);
    let ctb_up_right = ctb_y > 0 && ctb_x + 1 < w_ctbs && ctb_avail(ctb_x + 1, ctb_y - 1);
    let x0b = lx0 & ctb_mask;
    let y0b = ly0 & ctb_mask;
    let cand_up = y0b > 0 || ctb_up;
    let cand_left = x0b > 0 || ctb_left;
    let cand_up_left = if x0b > 0 || y0b > 0 {
        cand_left && cand_up
    } else {
        ctb_up_left
    };
    let cand_up_right = if x0b + lw == ctb_size {
        ctb_up_right && y0b == 0
    } else {
        cand_up
    };
    let cand_up_right = cand_up_right && lx0 + lw < pic_w;
    let end_of_tiles_y = ((ctb_y + 1) << ctb_shift).min(pic_h);
    let cand_bottom_left = if ly0 + lh >= end_of_tiles_y {
        false
    } else {
        cand_left
    };
    let log2_diff = (ctb_log2 as u32).saturating_sub(2);
    let tb_mask = (1i32 << log2_diff) - 1;
    let x_tb = (lx0 >> 2) as i32 & tb_mask;
    let y_tb = (ly0 >> 2) as i32 & tb_mask;
    let size_tb_w = ((lw >> 2) as i32).max(1);
    let size_tb_h = ((lh >> 2) as i32).max(1);
    let cur_z = zscan(x_tb, y_tb, log2_diff);
    let up_right = cand_up_right && cur_z > zscan((x_tb + size_tb_w) & tb_mask, y_tb - 1, log2_diff);
    let bottom_left = cand_bottom_left && cur_z > zscan(x_tb - 1, (y_tb + size_tb_h) & tb_mask, log2_diff);
    let up = cand_up && ly0 > 0;
    let left = cand_left && lx0 > 0;
    let up_left = cand_up_left && lx0 > 0 && ly0 > 0;
    RefAvail {
        up_left,
        up,
        up_right,
        left,
        bottom_left,
    }
}

fn intra_allowed(pic: &Picture, lx: usize, ly: usize) -> bool {
    if lx >= pic.width || ly >= pic.height {
        return false;
    }
    pic.cell(lx, ly).mode == 1
}

#[inline(always)]
fn avail_set(a: &mut [u64; 2], i: usize) {
    a[i >> 6] |= 1u64 << (i & 63);
}

#[inline(always)]
fn avail_get(a: &[u64; 2], i: usize) -> bool {
    (a[i >> 6] >> (i & 63)) & 1 != 0
}

#[allow(clippy::too_many_arguments)]
fn build_refs(
    pic: &Picture,
    sps: &Sps,
    pps: &Pps,
    plane: usize,
    x0: usize,
    y0: usize,
    log2_size: u8,
    avail: RefAvail,
    lx0: usize,
    ly0: usize,
    lw: usize,
    lh: usize,
) -> Refs {
    let size = 1usize << log2_size;
    let n = 2 * size;
    let bd = if plane == 0 { pic.bit_depth_y } else { pic.bit_depth_c };
    let default = 1u16 << (bd - 1);
    let mut top = [default; 65];
    let mut left = [default; 65];
    let mut top_av = [0u64; 2];
    let mut left_av = [0u64; 2];
    let sub_w = if plane == 0 { 1 } else { sps.sub_width_c() as usize };
    let sub_h = if plane == 0 { 1 } else { sps.sub_height_c() as usize };
    let pw = pic.plane_w[plane];
    let ph = pic.plane_h[plane];
    let stride = pic.strides[plane];
    let src = &pic.planes[plane];
    let constrained = pps.constrained_intra_pred;
    let allowed = |px: usize, py: usize| -> bool {
        intra_allowed(pic, px * sub_w, py * sub_h)
    };
    if avail.up_left && x0 > 0 && y0 > 0 {
        let px = x0 - 1;
        let py = y0 - 1;
        if px < pw && py < ph && (!constrained || allowed(px, py)) {
            let v = src[py * stride + px];
            top[0] = v;
            left[0] = v;
            avail_set(&mut top_av, 0);
            avail_set(&mut left_av, 0);
        }
    }
    if avail.up && y0 > 0 {
        let py = y0 - 1;
        if py < ph {
            if !constrained {
                let len = size.min(pw.saturating_sub(x0));
                if len > 0 {
                    let base = py * stride + x0;
                    top[1..1 + len].copy_from_slice(&src[base..base + len]);
                    for i in 0..len {
                        avail_set(&mut top_av, 1 + i);
                    }
                }
            } else {
                for i in 0..size {
                    let px = x0 + i;
                    if px >= pw {
                        break;
                    }
                    if !allowed(px, py) {
                        continue;
                    }
                    top[1 + i] = src[py * stride + px];
                    avail_set(&mut top_av, 1 + i);
                }
            }
        }
    }
    if avail.up_right && y0 > 0 {
        let py = y0 - 1;
        if py < ph {
            let pic_w = (pic.width / sub_w).max(1);
            let avail_x = pic_w.saturating_sub(x0 + size).min(size);
            if !constrained {
                let len = avail_x.min(pw.saturating_sub(x0 + size));
                if len > 0 {
                    let base = py * stride + x0 + size;
                    top[1 + size..1 + size + len].copy_from_slice(&src[base..base + len]);
                    for i in 0..len {
                        avail_set(&mut top_av, 1 + size + i);
                    }
                }
            } else {
                for i in 0..avail_x {
                    let px = x0 + size + i;
                    if px >= pw {
                        break;
                    }
                    if !allowed(px, py) {
                        continue;
                    }
                    top[1 + size + i] = src[py * stride + px];
                    avail_set(&mut top_av, 1 + size + i);
                }
            }
        }
    }
    if avail.left && x0 > 0 {
        let px = x0 - 1;
        if px < pw {
            for i in 0..size {
                let py = y0 + i;
                if py >= ph {
                    break;
                }
                if constrained && !allowed(px, py) {
                    continue;
                }
                left[1 + i] = src[py * stride + px];
                avail_set(&mut left_av, 1 + i);
            }
        }
    }
    if avail.bottom_left && x0 > 0 {
        let px = x0 - 1;
        if px < pw {
            let pic_h = (pic.height / sub_h).max(1);
            let avail_y = pic_h.saturating_sub(y0 + size).min(size);
            for i in 0..avail_y {
                let py = y0 + size + i;
                if py >= ph {
                    break;
                }
                if constrained && !allowed(px, py) {
                    continue;
                }
                left[1 + size + i] = src[py * stride + px];
                avail_set(&mut left_av, 1 + size + i);
            }
        }
    }
    let mut first_avail: Option<u16> = None;
    for i in (1..=n).rev() {
        if avail_get(&left_av, i) {
            first_avail = Some(left[i]);
            break;
        }
    }
    if first_avail.is_none() && avail_get(&top_av, 0) {
        first_avail = Some(top[0]);
    }
    if first_avail.is_none() {
        for i in 1..=n {
            if avail_get(&top_av, i) {
                first_avail = Some(top[i]);
                break;
            }
        }
    }
    if let Some(first_val) = first_avail {
        let mut fill = first_val;
        for i in (1..=n).rev() {
            if avail_get(&left_av, i) {
                fill = left[i];
            } else {
                left[i] = fill;
            }
        }
        if avail_get(&top_av, 0) {
            fill = top[0];
            left[0] = fill;
        } else {
            top[0] = fill;
            left[0] = fill;
        }
        for i in 1..=n {
            if avail_get(&top_av, i) {
                fill = top[i];
            } else {
                top[i] = fill;
            }
        }
    }
    let _ = (lx0, ly0, lw, lh);
    Refs { top, left }
}

fn filter_refs(refs: &mut Refs, log2_size: u8, mode: u8, sps: &Sps, plane: usize) {
    let size = 1usize << log2_size;
    if mode == 1 || size == 4 {
        return;
    }
    if plane != 0 && sps.chroma_format_idc != 3 {
        return;
    }
    if sps.range_ext.intra_smoothing_disabled {
        return;
    }
    static DIST: [i32; 3] = [7, 1, 0];
    let idx = (log2_size as usize).saturating_sub(3);
    if idx >= DIST.len() {
        return;
    }
    if (mode as i32 - 26).abs().min((mode as i32 - 10).abs()) <= DIST[idx] {
        return;
    }
    let bd = if plane == 0 { sps.bit_depth_luma } else { sps.bit_depth_chroma };
    let n = 2 * size;
    if sps.strong_intra_smoothing && plane == 0 && log2_size == 5 {
        let c = refs.top[0] as i32;
        let t_mid = refs.top[size] as i32;
        let t_end = refs.top[n] as i32;
        let l_end = refs.left[n] as i32;
        let threshold = 1i32 << (bd as i32 - 5);
        let top_ok = (c + t_end - 2 * t_mid).abs() < threshold;
        let left_ok = (c + l_end - 2 * refs.left[size] as i32).abs() < threshold;
        if top_ok && left_ok {
            let l_start = refs.left[0] as i32;
            for i in 1..n {
                refs.top[i] = (((64 - i as i32) * c + i as i32 * t_end + 32) >> 6) as u16;
                refs.left[i] = (((64 - i as i32) * l_start + i as i32 * l_end + 32) >> 6) as u16;
            }
            return;
        }
    }
    let top1 = refs.top[1];
    let left1 = refs.left[1];
    let left0 = refs.left[0];
    let mut t_next = refs.top[n];
    let mut t_cur = refs.top[n - 1];
    let mut l_next = refs.left[n];
    let mut l_cur = refs.left[n - 1];
    for k in (1..n).rev() {
        let t_prev = refs.top[k - 1];
        let l_prev = refs.left[k - 1];
        refs.top[k] = ((t_next as i32 + 2 * t_cur as i32 + t_prev as i32 + 2) >> 2) as u16;
        refs.left[k] = ((l_next as i32 + 2 * l_cur as i32 + l_prev as i32 + 2) >> 2) as u16;
        t_next = t_cur;
        t_cur = t_prev;
        l_next = l_cur;
        l_cur = l_prev;
    }
    let corner = ((left1 as i32 + 2 * left0 as i32 + top1 as i32 + 2) >> 2) as u16;
    refs.top[0] = corner;
    refs.left[0] = corner;
}

fn predict_planar(size: usize, top: &[u16], left: &[u16], out: &mut [u16]) {
    let log2 = size.trailing_zeros();
    let shift = log2 + 1;
    let top_row = &top[1..1 + size];
    let top_end = top[1 + size] as i32;
    let left_end = left[1 + size] as i32;
    let op = out.as_mut_ptr();
    let tp = top_row.as_ptr();
    unsafe {
        #[cfg(target_arch = "wasm32")]
        {
            let top_end_v = i32x4_splat(top_end);
            let size_v = i32x4_splat(size as i32);
            let shift_v = shift as u32;
            for y in 0..size {
                let lf = *left.get_unchecked(1 + y) as i32;
                let cy = (size - 1 - y) as i32;
                let base = (y + 1) as i32 * left_end + size as i32;
                let lfv = i32x4_splat(lf);
                let cyv = i32x4_splat(cy);
                let basev = i32x4_splat(base);
                let row = op.add(y * size);
                let mut x = 0usize;
                let mut xv = v128_load(XSEQ4.as_ptr() as *const v128);
                let four = i32x4_splat(4);
                while x + 4 <= size {
                    let raw = v128_load64_zero(tp.add(x) as *const u64);
                    let tv = i32x4_extend_low_u16x8(raw);
                    let sxv = i32x4_sub(size_v, xv);
                    let v = i32x4_add(
                        i32x4_add(i32x4_mul(sxv, lfv), i32x4_mul(xv, top_end_v)),
                        i32x4_add(i32x4_mul(cyv, tv), basev),
                    );
                    let r = i32x4_shr(v, shift_v);
                    let packed = i16x8_narrow_i32x4(r, i32x4_splat(0));
                    v128_store64_lane::<0>(packed, row.add(x) as *mut u64);
                    x += 4;
                    xv = i32x4_add(xv, four);
                }
            }
        }
        #[cfg(not(target_arch = "wasm32"))]
        {
            for y in 0..size {
                let lf = *left.get_unchecked(1 + y) as i32;
                let cy = (size - 1 - y) as i32;
                let base = (y + 1) as i32 * left_end + size as i32;
                let row = op.add(y * size);
                for x in 0..size {
                    let v = (size - 1 - x) as i32 * lf
                        + (x + 1) as i32 * top_end
                        + cy * *tp.add(x) as i32
                        + base;
                    *row.add(x) = (v >> shift) as u16;
                }
            }
        }
    }
}

fn predict_dc(size: usize, top: &[u16], left: &[u16], out: &mut [u16], filter: bool) {
    let log2 = size.trailing_zeros();
    let mut sum = size as i32;
    for i in 0..size {
        sum += top[1 + i] as i32 + left[1 + i] as i32;
    }
    let dc = sum >> (log2 + 1);
    for v in out.iter_mut().take(size * size) {
        *v = dc.clamp(0, 65535) as u16;
    }
    if filter && size < 32 {
        out[0] = ((left[1] as i32 + 2 * dc + top[1] as i32 + 2) >> 2) as u16;
        for x in 1..size {
            out[x] = ((top[1 + x] as i32 + 3 * dc + 2) >> 2) as u16;
        }
        for y in 1..size {
            out[y * size] = ((left[1 + y] as i32 + 3 * dc + 2) >> 2) as u16;
        }
    }
}

static INTRA_ANGLE: [i32; 33] = [
    32, 26, 21, 17, 13, 9, 5, 2, 0, -2, -5, -9, -13, -17, -21, -26, -32,
    -26, -21, -17, -13, -9, -5, -2, 0, 2, 5, 9, 13, 17, 21, 26, 32,
];
static INV_ANGLE: [i32; 15] = [
    -4096, -1638, -910, -630, -482, -390, -315, -256, -315, -390, -482, -630, -910, -1638, -4096,
];

fn predict_angular(
    size: usize,
    top: &[u16],
    left: &[u16],
    mode: u8,
    c_idx: u8,
    max: u16,
    out: &mut [u16],
) {
    let angle = INTRA_ANGLE[(mode - 2) as usize];
    let last = ((size as i32) * angle) >> 5;
    let tp = unsafe { top.as_ptr().add(1) };
    let lp = unsafe { left.as_ptr().add(1) };
    let corner = top[0];
    let origin = size as i32;
    let op = out.as_mut_ptr();
    if angle == 0 {
        unsafe {
            if mode >= 18 {
                for y in 0..size {
                    std::ptr::copy_nonoverlapping(tp, op.add(y * size), size);
                }
                if mode == 26 && c_idx == 0 && size < 32 {
                    for y in 0..size {
                        let val = *tp as i32 + ((*lp.add(y) as i32 - corner as i32) >> 1);
                        *op.add(y * size) = val.clamp(0, max as i32) as u16;
                    }
                }
            } else {
                for y in 0..size {
                    let v = *lp.add(y);
                    let row = op.add(y * size);
                    for x in 0..size {
                        *row.add(x) = v;
                    }
                }
                if mode == 10 && c_idx == 0 && size < 32 {
                    for x in 0..size {
                        let val = *lp as i32 + ((*tp.add(x) as i32 - corner as i32) >> 1);
                        *op.add(x) = val.clamp(0, max as i32) as u16;
                    }
                }
            }
        }
        return;
    }
    let mut ref_buf = MaybeUninit::<[u16; 100]>::uninit();
    let rp = ref_buf.as_mut_ptr() as *mut u16;
    unsafe {
        if mode >= 18 {
            *rp.add(origin as usize) = corner;
            for i in 0..2 * size {
                *rp.add(origin as usize + 1 + i) = *tp.add(i);
            }
            if angle < 0 && last < -1 {
                let inv = INV_ANGLE[(mode - 11) as usize];
                for x in last..=-1 {
                    let li = -1 + ((x * inv + 128) >> 8);
                    let li = li.max(-1) as isize;
                    let v = if li < 0 { *lp } else { *lp.add(li as usize) };
                    *rp.add((origin + x) as usize) = v;
                }
            }
            for y in 0..size {
                let idx = (((y + 1) as i32) * angle) >> 5;
                let fact = (((y + 1) as i32) * angle) & 31;
                let row = op.add(y * size);
                if fact != 0 {
                    let base = origin + idx as i32 + 1;
                    for x in 0..size {
                        let ri = (base + x as i32) as usize;
                        let a = *rp.add(ri) as i32;
                        let b = *rp.add(ri + 1) as i32;
                        *row.add(x) = (((32 - fact) * a + fact * b + 16) >> 5) as u16;
                    }
                } else {
                    let base = origin + idx as i32 + 1;
                    for x in 0..size {
                        let ri = (base + x as i32) as usize;
                        *row.add(x) = *rp.add(ri);
                    }
                }
            }
            if mode == 26 && c_idx == 0 && size < 32 {
                for y in 0..size {
                    let val = *tp as i32 + ((*lp.add(y) as i32 - corner as i32) >> 1);
                    *op.add(y * size) = val.clamp(0, max as i32) as u16;
                }
            }
        } else {
            *rp.add(origin as usize) = corner;
            for i in 0..2 * size {
                *rp.add(origin as usize + 1 + i) = *lp.add(i);
            }
            if angle < 0 && last < -1 {
                let inv = INV_ANGLE[(mode - 11) as usize];
                for x in last..=-1 {
                    let ti = -1 + ((x * inv + 128) >> 8);
                    let ti = ti.max(-1) as isize;
                    let v = if ti < 0 { *tp } else { *tp.add(ti as usize) };
                    *rp.add((origin + x) as usize) = v;
                }
            }
            for x in 0..size {
                let idx = (((x + 1) as i32) * angle) >> 5;
                let fact = (((x + 1) as i32) * angle) & 31;
                if fact != 0 {
                    let base = origin + idx as i32 + 1;
                    for y in 0..size {
                        let ri = (base + y as i32) as usize;
                        let a = *rp.add(ri) as i32;
                        let b = *rp.add(ri + 1) as i32;
                        *op.add(y * size + x) = (((32 - fact) * a + fact * b + 16) >> 5) as u16;
                    }
                } else {
                    let base = origin + idx as i32 + 1;
                    for y in 0..size {
                        let ri = (base + y as i32) as usize;
                        *op.add(y * size + x) = *rp.add(ri);
                    }
                }
            }
            if mode == 10 && c_idx == 0 && size < 32 {
                for x in 0..size {
                    let val = *lp as i32 + ((*tp.add(x) as i32 - corner as i32) >> 1);
                    *op.add(x) = val.clamp(0, max as i32) as u16;
                }
            }
        }
    }
}

fn fill_intra_pred(
    size: usize,
    mode: u8,
    refs: &Refs,
    plane: usize,
    implicit_rdpcm: bool,
    cu_transquant_bypass: bool,
    max: u16,
    out: &mut [u16],
) {
    match mode {
        0 => predict_planar(size, &refs.top, &refs.left, out),
        1 => predict_dc(size, &refs.top, &refs.left, out, plane == 0 && !(implicit_rdpcm && cu_transquant_bypass)),
        2..=34 => predict_angular(size, &refs.top, &refs.left, mode, (plane != 0) as u8, max, out),
        _ => {}
    }
}

fn store_intra_pred(pic: &mut Picture, plane: usize, x: usize, y: usize, size: usize, pred: &[u16]) {
    let pw = pic.plane_w[plane];
    let ph = pic.plane_h[plane];
    if x >= pw || y >= ph {
        return;
    }
    let w = size.min(pw - x);
    let h = size.min(ph - y);
    let stride = pic.strides[plane];
    for yy in 0..h {
        let dst = (y + yy) * stride + x;
        pic.planes[plane][dst..dst + w].copy_from_slice(&pred[yy * size..yy * size + w]);
    }
}

#[allow(clippy::too_many_arguments)]
pub fn predict_intra_block(
    pic: &mut Picture,
    sps: &Sps,
    pps: &Pps,
    plane: usize,
    x: usize,
    y: usize,
    log2_size: u8,
    mode: u8,
    lx0: usize,
    ly0: usize,
    lw: usize,
    lh: usize,
    cu_transquant_bypass: bool,
) {
    let size = 1usize << log2_size;
    let avail = compute_availability(pic, sps, lx0, ly0, lw, lh);
    let mut refs = build_refs(pic, sps, pps, plane, x, y, log2_size, avail, lx0, ly0, lw, lh);
    if mode != 1 {
        filter_refs(&mut refs, log2_size, mode, sps, plane);
    }
    let max = if plane == 0 { ((1i32 << pic.bit_depth_y) - 1) as u16 } else { ((1i32 << pic.bit_depth_c) - 1) as u16 };
    let implicit = sps.range_ext.implicit_rdpcm_enabled;
    match log2_size {
        2 => {
            let mut pred = [0u16; 16];
            fill_intra_pred(size, mode, &refs, plane, implicit, cu_transquant_bypass, max, &mut pred);
            store_intra_pred(pic, plane, x, y, size, &pred);
        }
        3 => {
            let mut pred = [0u16; 64];
            fill_intra_pred(size, mode, &refs, plane, implicit, cu_transquant_bypass, max, &mut pred);
            store_intra_pred(pic, plane, x, y, size, &pred);
        }
        4 => {
            let mut pred = [0u16; 256];
            fill_intra_pred(size, mode, &refs, plane, implicit, cu_transquant_bypass, max, &mut pred);
            store_intra_pred(pic, plane, x, y, size, &pred);
        }
        5 => {
            let mut pred = [0u16; 1024];
            fill_intra_pred(size, mode, &refs, plane, implicit, cu_transquant_bypass, max, &mut pred);
            store_intra_pred(pic, plane, x, y, size, &pred);
        }
        _ => {}
    }
}
