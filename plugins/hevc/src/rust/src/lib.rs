#![cfg_attr(all(target_arch = "wasm32", target_feature = "atomics"), feature(stdarch_wasm_atomic_wait))]
use std::alloc::{alloc, dealloc, Layout};
use std::cell::RefCell;
use std::collections::{HashMap, VecDeque};
use std::slice;
use std::sync::atomic::{AtomicU32, Ordering};

#[cfg(target_arch = "wasm32")]
use core::arch::wasm32::*;

#[allow(dead_code)]
mod codec;

use codec::{parse_annex_b, parse_nal, Decoder, Frame, NalUnit, PixelData};

struct PendingFrame {
    frame: Frame,
    pts: i64,
}

struct State {
    dec: Decoder,
    pending: VecDeque<PendingFrame>,
    pts_pending: Vec<i64>,
    rgba: Vec<u8>,
    yuv: Vec<u8>,
    chroma_w: u32,
    chroma_h: u32,
    mode: u32,
    width: u32,
    height: u32,
    pts: i64,
}

impl State {
    fn new() -> Self {
        Self {
            dec: Decoder::new().with_display_order(),
            pending: VecDeque::new(),
            pts_pending: Vec::new(),
            rgba: Vec::new(),
            yuv: Vec::new(),
            chroma_w: 0,
            chroma_h: 0,
            mode: 0,
            width: 0,
            height: 0,
            pts: -1,
        }
    }

    fn take_pts(&mut self) -> i64 {
        if self.pts_pending.is_empty() {
            return -1;
        }
        let mut best = 0usize;
        for i in 1..self.pts_pending.len() {
            if self.pts_pending[i] < self.pts_pending[best] {
                best = i;
            }
        }
        self.pts_pending.remove(best)
    }

    fn push_frame(&mut self, frame: Frame) {
        let pts = self.take_pts();
        self.pending.push_back(PendingFrame { frame, pts });
    }

    fn drain_output(&mut self) {
        while let Some(frame) = self.dec.next_output() {
            self.push_frame(frame);
        }
    }

    fn feed_nal(&mut self, nal: &NalUnit<'_>) -> bool {
        match self.dec.decode_nal(nal) {
            Ok(Some(frame)) => {
                self.push_frame(frame);
                self.drain_output();
                true
            }
            Ok(None) => {
                self.drain_output();
                true
            }
            Err(_) => false,
        }
    }

    fn push_length_prefixed(&mut self, data: &[u8]) -> bool {
        let mut off = 0usize;
        while off + 4 <= data.len() {
            let n = u32::from_be_bytes([data[off], data[off + 1], data[off + 2], data[off + 3]]) as usize;
            off += 4;
            if n == 0 {
                continue;
            }
            let Some(end) = off.checked_add(n) else {
                return false;
            };
            if end > data.len() {
                return false;
            }
            let Some(nal) = parse_nal(&data[off..end]) else {
                return false;
            };
            if !self.feed_nal(&nal) {
                return false;
            }
            off = end;
        }
        off == data.len()
    }

    fn push_annex_b(&mut self, data: &[u8]) -> bool {
        let nals = parse_annex_b(data);
        if nals.is_empty() {
            return false;
        }
        for nal in &nals {
            if !self.feed_nal(nal) {
                return false;
            }
        }
        true
    }

    fn push_single_nal(&mut self, data: &[u8]) -> bool {
        let Some(nal) = parse_nal(data) else {
            return false;
        };
        self.feed_nal(&nal)
    }

    fn push(&mut self, data: &[u8], mode: u32, pts: Option<i64>) -> bool {
        if let Some(value) = pts {
            self.pts_pending.push(value);
        }
        let skipped_before = self.dec.skipped_pictures();
        let ok = if mode == 1 {
            self.push_length_prefixed(data)
        } else if is_annex_b(data) {
            self.push_annex_b(data)
        } else {
            self.push_single_nal(data)
        };
        let skipped = self.dec.skipped_pictures().wrapping_sub(skipped_before);
        if !ok || skipped > 0 {
            if let Some(value) = pts {
                if let Some(pos) = self.pts_pending.iter().rposition(|v| *v == value) {
                    self.pts_pending.remove(pos);
                }
            }
        }
        ok
    }

    fn flush(&mut self) {
        while let Some(frame) = self.dec.flush() {
            self.push_frame(frame);
        }
    }
}

thread_local! {
    static STATES: RefCell<HashMap<u32, State>> = RefCell::new(HashMap::new());
}

static NEXT_HANDLE: AtomicU32 = AtomicU32::new(1);

fn with_state<T>(handle: u32, f: impl FnOnce(&mut State) -> T, missing: T) -> T {
    STATES.with(|states| {
        let mut map = states.borrow_mut();
        match map.get_mut(&handle) {
            Some(state) => f(state),
            None => missing,
        }
    })
}

#[no_mangle]
pub extern "C" fn hevc_alloc(len: u32) -> u32 {
    if len == 0 {
        return 0;
    }
    let Ok(layout) = Layout::from_size_align(len as usize, 1) else {
        return 0;
    };
    unsafe { alloc(layout) as u32 }
}

#[no_mangle]
pub extern "C" fn hevc_free(ptr: u32, len: u32) {
    if ptr == 0 || len == 0 {
        return;
    }
    let Ok(layout) = Layout::from_size_align(len as usize, 1) else {
        return;
    };
    unsafe { dealloc(ptr as *mut u8, layout) };
}

#[no_mangle]
pub extern "C" fn hevc_decoder_new() -> u32 {
    let handle = NEXT_HANDLE.fetch_add(1, Ordering::Relaxed);
    STATES.with(|states| {
        states.borrow_mut().insert(handle, State::new());
    });
    handle
}

#[no_mangle]
pub extern "C" fn hevc_decoder_free(handle: u32) {
    STATES.with(|states| {
        states.borrow_mut().remove(&handle);
    });
}

fn is_annex_b(data: &[u8]) -> bool {
    (data.len() >= 4 && data[..4] == [0, 0, 0, 1]) || (data.len() >= 3 && data[..3] == [0, 0, 1])
}

#[no_mangle]
pub extern "C" fn hevc_push(handle: u32, ptr: u32, len: u32, mode: u32, pts: i64) -> i32 {
    if ptr == 0 && len > 0 {
        return -1;
    }
    let data = if len == 0 {
        &[][..]
    } else {
        unsafe { slice::from_raw_parts(ptr as *const u8, len as usize) }
    };
    let pts = if pts >= 0 { Some(pts) } else { None };
    with_state(
        handle,
        |state| {
            if state.push(data, mode, pts) { 0 } else { -2 }
        },
        -3,
    )
}

#[no_mangle]
pub extern "C" fn hevc_flush(handle: u32) {
    with_state(handle, |state| state.flush(), ());
}

#[no_mangle]
pub extern "C" fn hevc_next(handle: u32) -> i32 {
    with_state(
        handle,
        |state| {
            let Some(pending) = state.pending.pop_front() else {
                return 0;
            };
            let frame = pending.frame;
            state.width = frame.width;
            state.height = frame.height;
            state.pts = pending.pts;
            if state.mode == 1 {
                if let Some((yuv, cw, ch)) = frame.yuv420 {
                    state.yuv = yuv;
                    state.chroma_w = cw;
                    state.chroma_h = ch;
                } else {
                    let (yuv, cw, ch) = frame_to_yuv420(&frame);
                    state.yuv = yuv;
                    state.chroma_w = cw;
                    state.chroma_h = ch;
                }
            } else {
                state.rgba = frame_to_rgba(&frame);
            }
            1
        },
        -1,
    )
}

#[no_mangle]
pub extern "C" fn hevc_width(handle: u32) -> u32 {
    with_state(handle, |state| state.width, 0)
}

#[no_mangle]
pub extern "C" fn hevc_height(handle: u32) -> u32 {
    with_state(handle, |state| state.height, 0)
}

#[no_mangle]
pub extern "C" fn hevc_frame_pts(handle: u32) -> i64 {
    with_state(handle, |state| state.pts, -1)
}

#[no_mangle]
pub extern "C" fn hevc_rgba_ptr(handle: u32) -> u32 {
    with_state(handle, |state| state.rgba.as_ptr() as u32, 0)
}

#[no_mangle]
pub extern "C" fn hevc_rgba_len(handle: u32) -> u32 {
    with_state(handle, |state| state.rgba.len() as u32, 0)
}

#[no_mangle]
pub extern "C" fn hevc_set_output(handle: u32, mode: u32) {
    with_state(
        handle,
        |state| {
            state.mode = mode;
            state.dec.set_yuv420_output(mode == 1);
        },
        (),
    );
}

#[no_mangle]
pub extern "C" fn hevc_yuv_ptr(handle: u32) -> u32 {
    with_state(handle, |state| state.yuv.as_ptr() as u32, 0)
}

#[no_mangle]
pub extern "C" fn hevc_yuv_len(handle: u32) -> u32 {
    with_state(handle, |state| state.yuv.len() as u32, 0)
}

#[no_mangle]
pub extern "C" fn hevc_chroma_width(handle: u32) -> u32 {
    with_state(handle, |state| state.chroma_w, 0)
}

#[no_mangle]
pub extern "C" fn hevc_chroma_height(handle: u32) -> u32 {
    with_state(handle, |state| state.chroma_h, 0)
}

#[no_mangle]
pub extern "C" fn hevc_pending_count(handle: u32) -> u32 {
    with_state(handle, |state| state.pending.len() as u32, 0)
}

#[no_mangle]
pub extern "C" fn hevc_pending_pts(handle: u32) -> i64 {
    with_state(handle, |state| state.pending.front().map(|pending| pending.pts).unwrap_or(-1), -1)
}

#[no_mangle]
pub extern "C" fn hevc_set_thread_count(count: u32) {
    codec::decode::set_parallel_threads(count);
}

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
#[no_mangle]
pub extern "C" fn hevc_thread_main(thread_idx: u32) {
    codec::decode::thread_main(thread_idx);
}

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
const MAX_THREADS: usize = 8;
#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
const THREAD_STACK_SIZE: usize = 256 * 1024;
#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
const THREAD_TLS_SLOT: usize = 1024;

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
#[allow(dead_code)]
#[repr(align(16))]
struct AlignedStack([u8; THREAD_STACK_SIZE]);

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
#[allow(dead_code)]
#[repr(align(16))]
struct AlignedTls([u8; THREAD_TLS_SLOT]);

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
static mut THREAD_STACKS: [AlignedStack; MAX_THREADS] = [const { AlignedStack([0; THREAD_STACK_SIZE]) }; MAX_THREADS];

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
static mut THREAD_TLS: [AlignedTls; MAX_THREADS] = [const { AlignedTls([0; THREAD_TLS_SLOT]) }; MAX_THREADS];

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
#[no_mangle]
pub extern "C" fn hevc_thread_max() -> u32 {
    MAX_THREADS as u32
}

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
#[no_mangle]
pub extern "C" fn hevc_thread_stack_top(index: u32) -> u32 {
    let index = index as usize;
    if index >= MAX_THREADS {
        return 0;
    }
    let base = std::ptr::addr_of!(THREAD_STACKS) as usize;
    ((base + (index + 1) * THREAD_STACK_SIZE - 16) & !15) as u32
}

#[cfg(all(target_arch = "wasm32", target_feature = "atomics"))]
#[no_mangle]
pub extern "C" fn hevc_thread_tls_base(index: u32) -> u32 {
    let index = index as usize;
    if index >= MAX_THREADS {
        return 0;
    }
    let base = std::ptr::addr_of!(THREAD_TLS) as usize;
    ((base + index * THREAD_TLS_SLOT + 15) & !15) as u32
}

fn clamp_u8(v: i32) -> u8 {
    if v < 0 {
        0
    } else if v > 255 {
        255
    } else {
        v as u8
    }
}

fn sample_plane(plane: &PixelData, x: usize, y: usize, w: usize, h: usize) -> u16 {
    if w == 0 || h == 0 {
        return 0;
    }
    let px = x.min(w - 1);
    let py = y.min(h - 1);
    let idx = py * w + px;
    match plane {
        PixelData::U8(v) => v.get(idx).copied().unwrap_or(0) as u16,
        PixelData::U16(v) => v.get(idx).copied().unwrap_or(0),
    }
}

fn u8_420<'a>(chroma: u32, bit_depth: u8, w: usize, h: usize, uw: usize, uh: usize, y: &'a PixelData, u: &'a PixelData, v: &'a PixelData) -> Option<(&'a [u8], &'a [u8], &'a [u8])> {
    if bit_depth != 8 || chroma != 1 || w == 0 || h == 0 || uw == 0 || uh == 0 {
        return None;
    }
    if y.len() < w * h || u.len() < uw * uh || v.len() < uw * uh {
        return None;
    }
    match (y, u, v) {
        (PixelData::U8(y), PixelData::U8(u), PixelData::U8(v)) => Some((y, u, v)),
        _ => None,
    }
}

fn rgba_420_fast(y: &[u8], u: &[u8], v: &[u8], w: usize, h: usize) -> Vec<u8> {
    let uw = w >> 1;
    let uh = h >> 1;
    let mut out = vec![0u8; w * h * 4];
    for yy in 0..h {
        let yrow = &y[yy * w..yy * w + w];
        let uy = (yy >> 1).min(uh - 1);
        let urow = &u[uy * uw..uy * uw + uw];
        let vrow = &v[uy * uw..uy * uw + uw];
        let base = yy * w * 4;
        let mut xx = 0usize;
        #[cfg(target_arch = "wasm32")]
        unsafe {
            let zero = i32x4_splat(0);
            let max255 = i32x4_splat(255);
            let alpha = i32x4_splat(255);
            let yp = yrow.as_ptr();
            let op = out.as_mut_ptr();
            while xx + 4 <= w {
                let yraw = v128_load32_zero(yp.add(xx) as *const u32);
                let y16 = u16x8_extend_low_u8x16(yraw);
                let yv = i32x4_extend_low_u16x8(y16);
                let c = i32x4_mul(i32x4_sub(yv, i32x4_splat(16)), i32x4_splat(298));
                let ux = xx >> 1;
                let u0 = *urow.get_unchecked(ux) as i32;
                let u1 = *urow.get_unchecked(ux + 1) as i32;
                let v0 = *vrow.get_unchecked(ux) as i32;
                let v1 = *vrow.get_unchecked(ux + 1) as i32;
                let uv = i32x4_replace_lane::<0>(zero, u0 - 128);
                let uv = i32x4_replace_lane::<1>(uv, u0 - 128);
                let uv = i32x4_replace_lane::<2>(uv, u1 - 128);
                let uv = i32x4_replace_lane::<3>(uv, u1 - 128);
                let vv = i32x4_replace_lane::<0>(zero, v0 - 128);
                let vv = i32x4_replace_lane::<1>(vv, v0 - 128);
                let vv = i32x4_replace_lane::<2>(vv, v1 - 128);
                let vv = i32x4_replace_lane::<3>(vv, v1 - 128);
                let r = i32x4_shr(
                    i32x4_add(c, i32x4_add(i32x4_mul(vv, i32x4_splat(459)), i32x4_splat(128))),
                    8,
                );
                let r = i32x4_min(i32x4_max(r, zero), max255);
                let g = i32x4_add(
                    c,
                    i32x4_add(
                        i32x4_add(i32x4_mul(uv, i32x4_splat(-55)), i32x4_mul(vv, i32x4_splat(-136))),
                        i32x4_splat(128),
                    ),
                );
                let g = i32x4_shr(g, 8);
                let g = i32x4_min(i32x4_max(g, zero), max255);
                let b = i32x4_shr(
                    i32x4_add(c, i32x4_add(i32x4_mul(uv, i32x4_splat(541)), i32x4_splat(128))),
                    8,
                );
                let b = i32x4_min(i32x4_max(b, zero), max255);
                let rg16 = i16x8_narrow_i32x4(r, g);
                let ba16 = i16x8_narrow_i32x4(b, alpha);
                let rg = u8x16_narrow_i16x8(rg16, zero);
                let ba = u8x16_narrow_i16x8(ba16, zero);
                let packed = i8x16_shuffle::<0, 4, 16, 20, 1, 5, 17, 21, 2, 6, 18, 22, 3, 7, 19, 23>(rg, ba);
                v128_store(op.add(base + xx * 4) as *mut v128, packed);
                xx += 4;
            }
        }
        while xx + 1 < w {
            let ux = (xx >> 1).min(uw - 1);
            let d = urow[ux] as i32 - 128;
            let e = vrow[ux] as i32 - 128;
            let r_chroma = 459 * e + 128;
            let g_chroma = -55 * d - 136 * e + 128;
            let b_chroma = 541 * d + 128;
            let c0 = yrow[xx] as i32 - 16;
            let c1 = yrow[xx + 1] as i32 - 16;
            let o = base + xx * 4;
            let c = c0 * 298;
            out[o] = clamp_u8((c + r_chroma) >> 8);
            out[o + 1] = clamp_u8((c + g_chroma) >> 8);
            out[o + 2] = clamp_u8((c + b_chroma) >> 8);
            out[o + 3] = 255;
            let c = c1 * 298;
            out[o + 4] = clamp_u8((c + r_chroma) >> 8);
            out[o + 5] = clamp_u8((c + g_chroma) >> 8);
            out[o + 6] = clamp_u8((c + b_chroma) >> 8);
            out[o + 7] = 255;
            xx += 2;
        }
        if xx < w {
            let ux = (xx >> 1).min(uw - 1);
            let d = urow[ux] as i32 - 128;
            let e = vrow[ux] as i32 - 128;
            let c = (yrow[xx] as i32 - 16) * 298;
            let o = base + xx * 4;
            out[o] = clamp_u8((c + 459 * e + 128) >> 8);
            out[o + 1] = clamp_u8((c - 55 * d - 136 * e + 128) >> 8);
            out[o + 2] = clamp_u8((c + 541 * d + 128) >> 8);
            out[o + 3] = 255;
        }
    }
    out
}

fn rgba_of_planes(w: usize, h: usize, chroma: u32, bit_depth: u8, y_plane: &PixelData, u_plane: &PixelData, v_plane: &PixelData) -> Vec<u8> {
    let (uw, uh) = match chroma {
        1 => (w >> 1, h >> 1),
        2 => (w >> 1, h),
        3 => (w, h),
        _ => (0, 0),
    };
    let Some(size) = w.checked_mul(h).and_then(|n| n.checked_mul(4)) else {
        return Vec::new();
    };
    if size == 0 {
        return Vec::new();
    }
    if let Some((y, u, v)) = u8_420(chroma, bit_depth, w, h, uw, uh, y_plane, u_plane, v_plane) {
        return rgba_420_fast(y, u, v, w, h);
    }
    let shift = bit_depth.saturating_sub(8);
    let has_chroma = chroma != 0;
    let mut out = vec![0u8; size];
    for y in 0..h {
        for x in 0..w {
            let yv = (sample_plane(y_plane, x, y, w, h) >> shift) as i32;
            let (cb, cr) = if has_chroma {
                let (ux, uy) = match chroma {
                    1 => (x / 2, y / 2),
                    2 => (x / 2, y),
                    3 => (x, y),
                    _ => (x, y),
                };
                (
                    (sample_plane(u_plane, ux, uy, uw, uh) >> shift) as i32,
                    (sample_plane(v_plane, ux, uy, uw, uh) >> shift) as i32,
                )
            } else {
                (128, 128)
            };
            let c = yv - 16;
            let d = cb - 128;
            let e = cr - 128;
            let o = (y * w + x) * 4;
            out[o] = clamp_u8((298 * c + 459 * e + 128) >> 8);
            out[o + 1] = clamp_u8((298 * c - 55 * d - 136 * e + 128) >> 8);
            out[o + 2] = clamp_u8((298 * c + 541 * d + 128) >> 8);
            out[o + 3] = 255;
        }
    }
    out
}

fn frame_to_rgba(frame: &Frame) -> Vec<u8> {
    let w = frame.width as usize;
    let h = frame.height as usize;
    rgba_of_planes(w, h, frame.chroma_format_idc, frame.bit_depth, &frame.y, &frame.u, &frame.v)
}

fn yuv420_of_planes(w: usize, h: usize, chroma: u32, bit_depth: u8, y_plane: &PixelData, u_plane: &PixelData, v_plane: &PixelData) -> (Vec<u8>, u32, u32) {
    let (uw, uh) = match chroma {
        1 => (w >> 1, h >> 1),
        3 => (w, h),
        _ => (0, 0),
    };
    let Some(luma_len) = w.checked_mul(h) else {
        return (Vec::new(), 0, 0);
    };
    let cw = (w + 1) / 2;
    let ch = (h + 1) / 2;
    let Some(chroma_len) = cw.checked_mul(ch) else {
        return (Vec::new(), 0, 0);
    };
    let Some(total) = luma_len.checked_add(chroma_len.saturating_mul(2)) else {
        return (Vec::new(), 0, 0);
    };
    if total == 0 {
        return (Vec::new(), 0, 0);
    }
    let shift = bit_depth.saturating_sub(8);
    let mut out = vec![0u8; total];
    if let Some((y, u, v)) = u8_420(chroma, bit_depth, w, h, uw, uh, y_plane, u_plane, v_plane) {
        out[..luma_len].copy_from_slice(&y[..luma_len]);
        let copy_len = cw.min(uw);
        for cy in 0..ch {
            let uy = cy.min(uh - 1);
            let ubase = uy * uw;
            let dst_u = luma_len + cy * cw;
            let dst_v = luma_len + chroma_len + cy * cw;
            if copy_len > 0 {
                out[dst_u..dst_u + copy_len].copy_from_slice(&u[ubase..ubase + copy_len]);
                out[dst_v..dst_v + copy_len].copy_from_slice(&v[ubase..ubase + copy_len]);
            }
            if cw > copy_len {
                let lu = if uw > 0 { u[ubase + uw - 1] } else { 0 };
                let lv = if uw > 0 { v[ubase + uw - 1] } else { 0 };
                for cx in copy_len..cw {
                    out[dst_u + cx] = lu;
                    out[dst_v + cx] = lv;
                }
            }
        }
        return (out, cw as u32, ch as u32);
    }
    for y in 0..h {
        for x in 0..w {
            out[y * w + x] = (sample_plane(y_plane, x, y, w, h) >> shift) as u8;
        }
    }
    if chroma == 0 {
        out[luma_len..].fill(128);
        return (out, cw as u32, ch as u32);
    }
    for cy in 0..ch {
        for cx in 0..cw {
            let (ux, uy) = match chroma {
                1 => (cx.min(uw.saturating_sub(1)), cy.min(uh.saturating_sub(1))),
                3 => ((cx * 2).min(uw.saturating_sub(1)), (cy * 2).min(uh.saturating_sub(1))),
                _ => (cx.min(uw.saturating_sub(1)), cy.min(uh.saturating_sub(1))),
            };
            let u = sample_plane(u_plane, ux, uy, uw, uh) >> shift;
            let v = sample_plane(v_plane, ux, uy, uw, uh) >> shift;
            out[luma_len + cy * cw + cx] = u as u8;
            out[luma_len + chroma_len + cy * cw + cx] = v as u8;
        }
    }
    (out, cw as u32, ch as u32)
}

fn frame_to_yuv420(frame: &Frame) -> (Vec<u8>, u32, u32) {
    let w = frame.width as usize;
    let h = frame.height as usize;
    yuv420_of_planes(w, h, frame.chroma_format_idc, frame.bit_depth, &frame.y, &frame.u, &frame.v)
}

#[cfg(test)]
mod tests {
    use super::*;

    const YUV420_INTER: &[u8] = include_bytes!("../../../tests/fixtures/yuv420_x265_tiny_inter_8b.hevc");
    const INTRA_444: &[u8] = include_bytes!("../../../tests/fixtures/yuv444_x265_intra_8b.hevc");
    const WPP_720P: &[u8] = include_bytes!("../../../tests/fixtures/yuv420_x265_wpp_720p_8b.hevc");

    fn frame_hash(frame: &Frame) -> (usize, usize, u64) {
        let (bytes, cw, ch) = frame.yuv420.as_ref().expect("yuv420 frame");
        let mut hash = 1469598103934665603u64;
        for &byte in bytes {
            hash = (hash ^ byte as u64).wrapping_mul(1099511628211);
        }
        (*cw as usize, *ch as usize, hash)
    }

    fn decode_wpp_hashes(threads: u32) -> Vec<(usize, usize, u64)> {
        codec::decode::set_parallel_threads(threads);
        let nals = parse_annex_b(WPP_720P);
        let mut dec = Decoder::new().with_display_order();
        dec.set_yuv420_output(true);
        let mut out = Vec::new();
        for nal in &nals {
            dec.decode_nal(nal).expect("decode wpp fixture");
            while let Some(frame) = dec.next_output() {
                out.push(frame_hash(&frame));
            }
        }
        while let Some(frame) = dec.flush() {
            out.push(frame_hash(&frame));
        }
        codec::decode::set_parallel_threads(1);
        out
    }

    #[test]
    fn parallel_wpp_matches_sequential() {
        let sequential = decode_wpp_hashes(1);
        let parallel = decode_wpp_hashes(3);
        assert_eq!(sequential.len(), 3);
        assert_eq!(sequential, parallel);
    }

    fn decode_annexb(data: &[u8]) -> (usize, usize, usize) {
        let mut state = State::new();
        assert!(state.push(data, 0, None));
        state.flush();
        let mut frames = 0;
        let mut width = 0;
        let mut height = 0;
        while let Some(pending) = state.pending.pop_front() {
            frames += 1;
            width = pending.frame.width as usize;
            height = pending.frame.height as usize;
        }
        (frames, width, height)
    }

    fn annex_b_nals(data: &[u8]) -> Vec<&[u8]> {
        let mut out = Vec::new();
        let mut i = 0;
        let mut start = None;
        while i + 3 <= data.len() {
            let sc4 = i + 4 <= data.len() && data[i..i + 4] == [0, 0, 0, 1];
            let sc3 = data[i..i + 3] == [0, 0, 1];
            if sc4 || sc3 {
                if let Some(s) = start {
                    out.push(&data[s..i]);
                }
                i += if sc4 { 4 } else { 3 };
                start = Some(i);
            } else {
                i += 1;
            }
        }
        if let Some(s) = start {
            out.push(&data[s..]);
        }
        out
    }

    fn length_prefixed(data: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        for nal in annex_b_nals(data) {
            out.extend_from_slice(&(nal.len() as u32).to_be_bytes());
            out.extend_from_slice(nal);
        }
        out
    }

    fn make_planes(width: usize, height: usize, chroma: u32, luma: u8, cb: u8, cr: u8) -> (PixelData, PixelData, PixelData) {
        let (uw, uh) = match chroma {
            1 => (width / 2, height / 2),
            3 => (width, height),
            _ => (0, 0),
        };
        (
            PixelData::U8(vec![luma; width * height]),
            PixelData::U8(vec![cb; uw * uh]),
            PixelData::U8(vec![cr; uw * uh]),
        )
    }

    #[test]
    fn decodes_annexb_fixture() {
        let (frames, width, height) = decode_annexb(YUV420_INTER);
        assert_eq!(frames, 12);
        assert_eq!((width, height), (64, 48));
    }

    #[test]
    fn length_prefixed_matches_annexb() {
        let expected = decode_annexb(INTRA_444);
        let mut state = State::new();
        assert!(state.push(&length_prefixed(INTRA_444), 1, None));
        state.flush();
        let mut frames = 0;
        while state.pending.pop_front().is_some() {
            frames += 1;
        }
        assert_eq!(frames, expected.0);
    }

    #[test]
    fn single_nal_pushes_decode() {
        let mut state = State::new();
        for (i, nal) in annex_b_nals(INTRA_444).into_iter().enumerate() {
            assert!(state.push(nal, 0, if i == 0 { Some(1234) } else { None }));
        }
        state.flush();
        let frame = state.pending.pop_front().unwrap();
        assert_eq!(frame.pts, 1234);
    }






    #[test]
    fn black_and_white_limits_420() {
        let (y, u, v) = make_planes(4, 4, 1, 16, 128, 128);
        let black = rgba_of_planes(4, 4, 1, 8, &y, &u, &v);
        assert_eq!(&black[..4], &[0, 0, 0, 255]);
        let (y, u, v) = make_planes(4, 4, 1, 235, 128, 128);
        let white = rgba_of_planes(4, 4, 1, 8, &y, &u, &v);
        assert_eq!(&white[..4], &[255, 255, 255, 255]);
    }

    #[test]
    fn mono_uses_neutral_chroma() {
        let (y, u, v) = make_planes(2, 2, 0, 126, 0, 0);
        let rgba = rgba_of_planes(2, 2, 0, 8, &y, &u, &v);
        assert_eq!(&rgba[..4], &[128, 128, 128, 255]);
    }

    #[test]
    fn chroma_extremes_clamp() {
        let (y, u, v) = make_planes(2, 2, 3, 128, 0, 255);
        let rgba = rgba_of_planes(2, 2, 3, 8, &y, &u, &v);
        assert_eq!(rgba[0], 255);
        assert_eq!(rgba[2], 0);
        let (y, u, v) = make_planes(2, 2, 3, 128, 255, 0);
        let rgba = rgba_of_planes(2, 2, 3, 8, &y, &u, &v);
        assert_eq!(rgba[0], 0);
        assert_eq!(rgba[2], 255);
    }

    #[test]
    fn yuv420_packs_planes_and_chroma_dims() {
        let (y, u, v) = make_planes(4, 4, 1, 16, 128, 128);
        let (yuv, cw, ch) = yuv420_of_planes(4, 4, 1, 8, &y, &u, &v);
        assert_eq!((cw, ch), (2, 2));
        assert_eq!(yuv.len(), 16 + 4 + 4);
        assert_eq!(&yuv[..16], &[16u8; 16]);
        assert_eq!(&yuv[16..24], &[128u8; 8]);
    }

    #[test]
    fn yuv420_mono_fills_neutral_chroma() {
        let (y, u, v) = make_planes(2, 2, 0, 126, 0, 0);
        let (yuv, cw, ch) = yuv420_of_planes(2, 2, 0, 8, &y, &u, &v);
        assert_eq!((cw, ch), (1, 1));
        assert_eq!(&yuv[4..], &[128, 128]);
    }
}
