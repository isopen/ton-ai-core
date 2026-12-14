use std::alloc::{alloc, dealloc, Layout};
use std::cell::RefCell;
use std::collections::HashMap;
use std::slice;
use std::sync::atomic::{AtomicU32, Ordering};

use rusty_h265::{Decoder, Frame};

struct State {
    dec: Decoder,
    rgba: Vec<u8>,
    yuv: Vec<u8>,
    chroma_w: u32,
    chroma_h: u32,
    mode: u32,
    width: u32,
    height: u32,
    pts: i64,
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
        states.borrow_mut().insert(
            handle,
            State {
                dec: Decoder::new(),
                rgba: Vec::new(),
                yuv: Vec::new(),
                chroma_w: 0,
                chroma_h: 0,
                mode: 0,
                width: 0,
                height: 0,
                pts: -1,
            },
        );
    });
    handle
}

#[no_mangle]
pub extern "C" fn hevc_decoder_free(handle: u32) {
    STATES.with(|states| {
        states.borrow_mut().remove(&handle);
    });
}

fn push_length_prefixed(dec: &mut Decoder, data: &[u8], pts: Option<i64>) -> bool {
    let mut off = 0usize;
    let mut first = true;
    while off + 4 <= data.len() {
        let n = u32::from_be_bytes([data[off], data[off + 1], data[off + 2], data[off + 3]]) as usize;
        off += 4;
        if n == 0 {
            continue;
        }
        let Some(nal) = data.get(off..off + n) else {
            return false;
        };
        if dec.push_nal(nal, if first { pts } else { None }).is_err() {
            return false;
        }
        first = false;
        off += n;
    }
    off == data.len()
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
            let ok = if mode == 1 {
                push_length_prefixed(&mut state.dec, data, pts)
            } else if is_annex_b(data) {
                state.dec.push_annexb(data, pts).is_ok()
            } else {
                state.dec.push_nal(data, pts).is_ok()
            };
            if ok { 0 } else { -2 }
        },
        -3,
    )
}

#[no_mangle]
pub extern "C" fn hevc_flush(handle: u32) {
    with_state(handle, |state| state.dec.flush(), ());
}

#[no_mangle]
pub extern "C" fn hevc_next(handle: u32) -> i32 {
    with_state(
        handle,
        |state| match state.dec.next_frame() {
            Ok(frame) => {
                state.width = frame.width as u32;
                state.height = frame.height as u32;
                state.pts = frame.pts.unwrap_or(-1);
                if state.mode == 1 {
                    let (yuv, cw, ch) = frame_to_yuv420(&frame);
                    state.yuv = yuv;
                    state.chroma_w = cw;
                    state.chroma_h = ch;
                } else {
                    state.rgba = frame_to_rgba(&frame);
                }
                1
            }
            Err(_) => 0,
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
    with_state(handle, |state| state.mode = mode, ());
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

fn clamp_u8(v: i32) -> u8 {
    if v < 0 {
        0
    } else if v > 255 {
        255
    } else {
        v as u8
    }
}

fn sample(plane: &rusty_h265::Plane, x: usize, y: usize) -> u16 {
    let px = x.min(plane.width.saturating_sub(1));
    let py = y.min(plane.height.saturating_sub(1));
    plane.data[py * plane.stride + px]
}

fn frame_to_rgba(frame: &Frame) -> Vec<u8> {
    let pic = &frame.picture;
    let (crop_x, crop_y, _, _) = pic.crop;
    let width = frame.width;
    let height = frame.height;
    let Some(size) = width.checked_mul(height).and_then(|n| n.checked_mul(4)) else {
        return Vec::new();
    };
    if size == 0 {
        return Vec::new();
    }
    let shift = pic.bit_depth_luma.saturating_sub(8);
    if shift == 0 && pic.chroma_format_idc == 1 {
        return rgba_420_fast(pic, width, height, crop_x, crop_y);
    }
    let (sx, sy) = match pic.chroma_format_idc {
        1 => (2usize, 2usize),
        2 => (2usize, 1usize),
        3 => (1usize, 1usize),
        _ => (1usize, 1usize),
    };
    let has_chroma = pic.chroma_format_idc != 0;
    let mut out = vec![0u8; size];
    for y in 0..height {
        let ly = crop_y + y;
        for x in 0..width {
            let lx = crop_x + x;
            let yv = (sample(&pic.planes[0], lx, ly) >> shift) as i32;
            let (cb, cr) = if has_chroma {
                let cx = lx / sx;
                let cy = ly / sy;
                (
                    (sample(&pic.planes[1], cx, cy) >> shift) as i32,
                    (sample(&pic.planes[2], cx, cy) >> shift) as i32,
                )
            } else {
                (128, 128)
            };
            let c = yv - 16;
            let d = cb - 128;
            let e = cr - 128;
            let r = clamp_u8((298 * c + 459 * e + 128) >> 8);
            let g = clamp_u8((298 * c - 55 * d - 136 * e + 128) >> 8);
            let b = clamp_u8((298 * c + 541 * d + 128) >> 8);
            let o = (y * width + x) * 4;
            out[o] = r;
            out[o + 1] = g;
            out[o + 2] = b;
            out[o + 3] = 255;
        }
    }
    out
}

fn rgba_420_fast(pic: &rusty_h265::Picture, width: usize, height: usize, crop_x: usize, crop_y: usize) -> Vec<u8> {
    let mut out = vec![0u8; width * height * 4];
    let p0 = &pic.planes[0];
    let p1 = &pic.planes[1];
    let p2 = &pic.planes[2];
    if p0.height == 0 || p1.height == 0 || p2.height == 0 {
        return out;
    }
    let lx_max = p0.width - 1;
    let ly_max = p0.height - 1;
    let cx_max = p1.width - 1;
    let cy_max = p1.height - 1;
    for y in 0..height {
        let ly = (crop_y + y).min(ly_max);
        let cy = ((crop_y + y) / 2).min(cy_max);
        let y_row = &p0.data[ly * p0.stride..];
        let u_row = &p1.data[cy * p1.stride..];
        let v_row = &p2.data[cy * p2.stride..];
        let mut o = y * width * 4;
        for x in 0..width {
            let lx = (crop_x + x).min(lx_max);
            let cx = ((crop_x + x) / 2).min(cx_max);
            let c = y_row[lx] as i32 - 16;
            let d = u_row[cx] as i32 - 128;
            let e = v_row[cx] as i32 - 128;
            out[o] = clamp_u8((298 * c + 459 * e + 128) >> 8);
            out[o + 1] = clamp_u8((298 * c - 55 * d - 136 * e + 128) >> 8);
            out[o + 2] = clamp_u8((298 * c + 541 * d + 128) >> 8);
            out[o + 3] = 255;
            o += 4;
        }
    }
    out
}

fn frame_to_yuv420(frame: &Frame) -> (Vec<u8>, u32, u32) {
    let pic = &frame.picture;
    let (crop_x, crop_y, _, _) = pic.crop;
    let width = frame.width;
    let height = frame.height;
    let Some(luma_len) = width.checked_mul(height) else {
        return (Vec::new(), 0, 0);
    };
    let cw = (width + 1) / 2;
    let ch = (height + 1) / 2;
    let Some(chroma_len) = cw.checked_mul(ch) else {
        return (Vec::new(), 0, 0);
    };
    let Some(total) = luma_len.checked_add(chroma_len.saturating_mul(2)) else {
        return (Vec::new(), 0, 0);
    };
    if total == 0 {
        return (Vec::new(), 0, 0);
    }
    let shift = pic.bit_depth_luma.saturating_sub(8);
    let (sx, sy) = match pic.chroma_format_idc {
        1 => (2usize, 2usize),
        2 => (2usize, 1usize),
        _ => (1usize, 1usize),
    };
    let mut out = vec![0u8; total];
    for y in 0..height {
        for x in 0..width {
            out[y * width + x] = (sample(&pic.planes[0], crop_x + x, crop_y + y) >> shift) as u8;
        }
    }
    if pic.chroma_format_idc == 0 {
        out[luma_len..].fill(128);
        return (out, cw as u32, ch as u32);
    }
    for cy in 0..ch {
        for cx in 0..cw {
            let lx = crop_x + cx * 2;
            let ly = crop_y + cy * 2;
            let u = sample(&pic.planes[1], lx / sx, ly / sy) >> shift;
            let v = sample(&pic.planes[2], lx / sx, ly / sy) >> shift;
            out[luma_len + cy * cw + cx] = u as u8;
            out[luma_len + chroma_len + cy * cw + cx] = v as u8;
        }
    }
    (out, cw as u32, ch as u32)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    use rusty_h265::{Picture, Plane};

    const MONO_INTER: &[u8] = include_bytes!("../../../tests/fixtures/mono400_x265_tiny_inter_8b.hevc");
    const INTRA_444: &[u8] = include_bytes!("../../../tests/fixtures/yuv444_x265_intra_8b.hevc");

    fn decode_annexb(data: &[u8]) -> (usize, usize, usize) {
        let mut dec = Decoder::new();
        dec.push_annexb(data, None).unwrap();
        dec.flush();
        let mut frames = 0;
        let mut width = 0;
        let mut height = 0;
        while let Ok(frame) = dec.next_frame() {
            frames += 1;
            width = frame.width;
            height = frame.height;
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

    fn picture(width: usize, height: usize, chroma: u8, luma: u16, cb: u16, cr: u16) -> Picture {
        let (sx, sy) = match chroma {
            1 => (2usize, 2usize),
            3 => (1usize, 1usize),
            _ => (1usize, 1usize),
        };
        let cw = if chroma == 0 { 0 } else { width.div_ceil(sx) };
        let ch = if chroma == 0 { 0 } else { height.div_ceil(sy) };
        Picture {
            planes: [
                Plane { width, height, stride: width, data: vec![luma; width * height] },
                Plane { width: cw, height: ch, stride: cw, data: vec![cb; cw * ch] },
                Plane { width: cw, height: ch, stride: cw, data: vec![cr; cw * ch] },
            ],
            bit_depth_luma: 8,
            bit_depth_chroma: 8,
            chroma_format_idc: chroma,
            crop: (0, 0, width, height),
            poc: 0,
            motion16: Vec::new(),
            motion16_w: 0,
        }
    }

    fn rgba_of(pic: Picture, width: usize, height: usize) -> Vec<u8> {
        let frame = Frame { picture: Arc::new(pic), poc: 0, pts: None, width, height };
        frame_to_rgba(&frame)
    }

    #[test]
    fn decodes_annexb_fixture() {
        let (frames, width, height) = decode_annexb(MONO_INTER);
        assert!(frames > 0);
        assert!(width > 0 && height > 0);
    }

    #[test]
    fn length_prefixed_matches_annexb() {
        let expected = decode_annexb(INTRA_444);
        let mut dec = Decoder::new();
        assert!(push_length_prefixed(&mut dec, &length_prefixed(INTRA_444), None));
        dec.flush();
        let mut frames = 0;
        while dec.next_frame().is_ok() {
            frames += 1;
        }
        assert_eq!(frames, expected.0);
    }

    #[test]
    fn single_nal_pushes_decode() {
        let mut dec = Decoder::new();
        for (i, nal) in annex_b_nals(INTRA_444).into_iter().enumerate() {
            dec.push_nal(nal, if i == 0 { Some(1234) } else { None }).unwrap();
        }
        dec.flush();
        let frame = dec.next_frame().unwrap();
        assert_eq!(frame.pts, Some(1234));
    }

    #[test]
    fn black_and_white_limits_420() {
        let black = rgba_of(picture(4, 4, 1, 16, 128, 128), 4, 4);
        assert_eq!(&black[..4], &[0, 0, 0, 255]);
        let white = rgba_of(picture(4, 4, 1, 235, 128, 128), 4, 4);
        assert_eq!(&white[..4], &[255, 255, 255, 255]);
    }

    #[test]
    fn mono_uses_neutral_chroma() {
        let rgba = rgba_of(picture(2, 2, 0, 126, 0, 0), 2, 2);
        assert_eq!(&rgba[..4], &[128, 128, 128, 255]);
    }

    #[test]
    fn chroma_extremes_clamp() {
        let rgba = rgba_of(picture(2, 2, 3, 128, 0, 255), 2, 2);
        assert_eq!(rgba[0], 255);
        assert_eq!(rgba[2], 0);
        let rgba = rgba_of(picture(2, 2, 3, 128, 255, 0), 2, 2);
        assert_eq!(rgba[0], 0);
        assert_eq!(rgba[2], 255);
    }

    #[test]
    fn crop_window_is_applied() {
        let mut pic = picture(4, 4, 1, 16, 128, 128);
        for x in 2..4 {
            for y in 2..4 {
                pic.planes[0].data[y * 4 + x] = 235;
            }
        }
        pic.crop = (2, 2, 2, 2);
        let rgba = rgba_of(pic, 2, 2);
        assert_eq!(&rgba[..4], &[255, 255, 255, 255]);
    }

    #[test]
    fn yuv420_packs_planes_and_chroma_dims() {
        let frame = Frame { picture: Arc::new(picture(4, 4, 1, 16, 128, 128)), poc: 0, pts: None, width: 4, height: 4 };
        let (yuv, cw, ch) = frame_to_yuv420(&frame);
        assert_eq!((cw, ch), (2, 2));
        assert_eq!(yuv.len(), 16 + 4 + 4);
        assert_eq!(&yuv[..16], &[16u8; 16]);
        assert_eq!(&yuv[16..24], &[128u8; 8]);
    }

    #[test]
    fn yuv420_mono_fills_neutral_chroma() {
        let frame = Frame { picture: Arc::new(picture(2, 2, 0, 126, 0, 0)), poc: 0, pts: None, width: 2, height: 2 };
        let (yuv, cw, ch) = frame_to_yuv420(&frame);
        assert_eq!((cw, ch), (1, 1));
        assert_eq!(&yuv[4..], &[128, 128]);
    }
}
