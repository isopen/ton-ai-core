use crate::render::RenderInstance;

#[cfg(target_arch = "wasm32")]
use core::arch::wasm32::{
    i8x16_shuffle, u8x16_extract_lane, u32x4_min, u32x4_mul, u32x4_replace_lane, u32x4_shl,
    u32x4_shr, u32x4_splat, v128_and, v128_load, v128_or, v128_store, v128,
};

struct RenderSlot {
    inst: RenderInstance,
    pix: crate::rast::PixBuf,
    straight: Vec<u8>,
}

static mut SLOTS: Option<Vec<Option<RenderSlot>>> = None;

std::thread_local! {
    static LAST_ERR: std::cell::RefCell<Option<Vec<u8>>> = const { std::cell::RefCell::new(None) };
}

fn slots() -> &'static mut Vec<Option<RenderSlot>> {
    unsafe {
        let p = core::ptr::addr_of_mut!(SLOTS);
        (*p).get_or_insert_with(Vec::new)
    }
}

fn set_err(msg: &str) {
    LAST_ERR.with(|e| *e.borrow_mut() = Some(msg.as_bytes().to_vec()));
}

fn pack(ptr: usize, len: u32) -> u64 {
    ((len as u64) << 32) | (ptr as u64 & 0xffff_ffff)
}

fn box_vec(v: Vec<u8>) -> u64 {
    let boxed: Box<[u8]> = v.into_boxed_slice();
    let len = boxed.len() as u32;
    let ptr = Box::into_raw(boxed) as *mut u8;
    pack(ptr as usize, len)
}

fn resp() -> u64 {
    LAST_ERR.with(|e| match e.borrow_mut().take() {
        Some(v) => box_vec(v),
        None => 0,
    })
}

fn range_ok(ptr: u32, len: u32) -> bool {
    if len == 0 {
        return true;
    }
    if ptr == 0 {
        return false;
    }
    let limit = core::arch::wasm32::memory_size::<0>() << 16;
    (ptr as usize) <= limit && (len as usize) <= limit - (ptr as usize)
}

fn json_from(ptr: u32, len: u32) -> Option<&'static str> {
    if len == 0 || !range_ok(ptr, len) {
        return None;
    }
    let bytes = unsafe { core::slice::from_raw_parts(ptr as *const u8, len as usize) };
    core::str::from_utf8(bytes).ok()
}

fn key_from(ptr: u32, len: u32) -> Option<String> {
    if len == 0 {
        return None;
    }
    json_from(ptr, len).map(|s| s.to_string())
}

fn parse_model(json: &str, key: Option<&str>, cache: bool) -> Result<std::sync::Arc<crate::types::ParsedAnimation>, String> {
    let opts = Some(crate::ParseOptions { key: key.map(|s| s.to_string()), cache });
    crate::parse_tgs_shared(json, opts).map_err(|e| e.0)
}

fn parse_and_render(json: &str, key: Option<&str>) -> Option<RenderSlot> {
    match parse_model(json, key, key.is_some()) {
        Ok(anim) => {
            let inst = RenderInstance::new_shared(anim);
            let pix = crate::rast::PixBuf::new(0, 0)?;
            crate::cov_cache::seed_commit();
            Some(RenderSlot { inst, pix, straight: Vec::new() })
        }
        Err(_) => None,
    }
}

fn free_slot(s: usize) {
    let slots = slots();
    if s == 0 {
        return;
    }
    let i = s - 1;
    if i < slots.len() {
        slots[i] = None;
    }
}

fn take_slot(s: usize) -> Option<&'static mut RenderSlot> {
    if s == 0 {
        return None;
    }
    let i = s - 1;
    let slots = slots();
    if i >= slots.len() {
        return None;
    }
    slots[i].as_mut()
}

const SER_FAIL: &str = "tgs serialize failed";
const PARSE_FAIL: &str = "tgs parse failed";
const BAD_SIZE: &str = "tgs render: bad size";
const BAD_HANDLE: &str = "tgs render: bad handle";

const fn unpremul_inv() -> [u32; 256] {
    let mut table = [0u32; 256];
    let mut a = 1usize;
    while a < 256 {
        table[a] = ((2 * 255u64 * 65536 + a as u64) / (2 * a as u64)) as u32;
        a += 1;
    }
    table
}

static UNPREMUL_INV: [u32; 256] = unpremul_inv();

fn unpremul_tail(src: &[u8], dst: &mut [u8]) {
    for (d, s) in dst.chunks_exact_mut(4).zip(src.chunks_exact(4)) {
        let a = s[3];
        if a == 0 {
            d[0] = 0;
            d[1] = 0;
            d[2] = 0;
            d[3] = 0;
        } else if a == 255 {
            d[0] = s[0];
            d[1] = s[1];
            d[2] = s[2];
            d[3] = 255;
        } else {
            let f = UNPREMUL_INV[a as usize];
            d[0] = (((s[0] as u32 * f) >> 16).min(255)) as u8;
            d[1] = (((s[1] as u32 * f) >> 16).min(255)) as u8;
            d[2] = (((s[2] as u32 * f) >> 16).min(255)) as u8;
            d[3] = a;
        }
    }
}

fn unpremultiply(src: &[u8], dst: &mut [u8]) {
    #[cfg(target_arch = "wasm32")]
    {
        let n = src.len().min(dst.len());
        let zero = u32x4_splat(0);
        let mut i = 0;
        unsafe {
            while i + 16 <= n {
                let v = v128_load(src.as_ptr().add(i) as *const v128);
                let a0 = u8x16_extract_lane::<3>(v) as usize;
                let a1 = u8x16_extract_lane::<7>(v) as usize;
                let a2 = u8x16_extract_lane::<11>(v) as usize;
                let a3 = u8x16_extract_lane::<15>(v) as usize;
                let binary = (a0 == 0 || a0 == 255)
                    && (a1 == 0 || a1 == 255)
                    && (a2 == 0 || a2 == 255)
                    && (a3 == 0 || a3 == 255);
                let out = if binary {
                    let mask = i8x16_shuffle::<3, 3, 3, 3, 7, 7, 7, 7, 11, 11, 11, 11, 15, 15, 15, 15>(v, v);
                    v128_and(v, mask)
                } else {
                    let a = i8x16_shuffle::<3, 16, 16, 16, 7, 16, 16, 16, 11, 16, 16, 16, 15, 16, 16, 16>(v, zero);
                    let mut f = zero;
                    f = u32x4_replace_lane::<0>(f, UNPREMUL_INV[a0]);
                    f = u32x4_replace_lane::<1>(f, UNPREMUL_INV[a1]);
                    f = u32x4_replace_lane::<2>(f, UNPREMUL_INV[a2]);
                    f = u32x4_replace_lane::<3>(f, UNPREMUL_INV[a3]);
                    let r = i8x16_shuffle::<0, 16, 16, 16, 4, 16, 16, 16, 8, 16, 16, 16, 12, 16, 16, 16>(v, zero);
                    let g = i8x16_shuffle::<1, 16, 16, 16, 5, 16, 16, 16, 9, 16, 16, 16, 13, 16, 16, 16>(v, zero);
                    let b = i8x16_shuffle::<2, 16, 16, 16, 6, 16, 16, 16, 10, 16, 16, 16, 14, 16, 16, 16>(v, zero);
                    let max = u32x4_splat(255);
                    let rr = u32x4_min(u32x4_shr(u32x4_mul(r, f), 16), max);
                    let gg = u32x4_min(u32x4_shr(u32x4_mul(g, f), 16), max);
                    let bb = u32x4_min(u32x4_shr(u32x4_mul(b, f), 16), max);
                    v128_or(
                        v128_or(rr, u32x4_shl(gg, 8)),
                        v128_or(u32x4_shl(bb, 16), u32x4_shl(a, 24)),
                    )
                };
                v128_store(dst.as_mut_ptr().add(i) as *mut v128, out);
                i += 16;
            }
        }
        unpremul_tail(&src[i..n], &mut dst[i..n]);
    }
    #[cfg(not(target_arch = "wasm32"))]
    unpremul_tail(src, dst);
}

#[no_mangle]
pub extern "C" fn tgs_alloc(len: u32) -> u64 {
    let boxed: Box<[core::mem::MaybeUninit<u8>]> = Box::new_uninit_slice(len as usize);
    pack(Box::into_raw(boxed) as *mut u8 as usize, len)
}

#[no_mangle]
pub extern "C" fn tgs_free(ptr: u32, len: u32) {
    if ptr == 0 || len == 0 || !range_ok(ptr, len) {
        return;
    }
    unsafe {
        drop(Box::from_raw(core::ptr::slice_from_raw_parts_mut(
            ptr as *mut u8,
            len as usize,
        )));
    }
}

#[no_mangle]
pub extern "C" fn tgs_err() -> u64 {
    resp()
}

#[no_mangle]
pub extern "C" fn tgs_parse_json(ptr: u32, len: u32, key_ptr: u32, key_len: u32, cache: u8) -> u64 {
    let key = key_from(key_ptr, key_len);
    let json = match json_from(ptr, len) {
        Some(s) => s,
        None => {
            set_err(PARSE_FAIL);
            return 0;
        }
    };
    match parse_model(json, key.as_deref(), cache != 0)
        .ok()
        .and_then(|a| crate::serialize::serialize_animation(&a).ok())
    {
        Some(s) => box_vec(s.into_bytes()),
        None => {
            set_err(if resp() == 0 { SER_FAIL } else { PARSE_FAIL });
            0
        }
    }
}

#[no_mangle]
pub extern "C" fn tgs_parse_binary(ptr: u32, len: u32, key_ptr: u32, key_len: u32, lex: u8, cache: u8) -> u64 {
    let key = key_from(key_ptr, key_len);
    let json = match json_from(ptr, len) {
        Some(s) => s,
        None => {
            set_err(PARSE_FAIL);
            return 0;
        }
    };
    let opts = Some(crate::ParseOptions { key, cache: cache != 0 });
    let model = if lex != 0 {
        crate::parse_tgs_lex(json, opts).ok()
    } else {
        crate::parse_tgs(json, opts).ok()
    };
    match model {
        Some(a) => box_vec(crate::bridge::encode_animation(&a)),
        None => {
            set_err(PARSE_FAIL);
            0
        }
    }
}

#[no_mangle]
pub extern "C" fn tgs_measure(ptr: u32, len: u32) -> u64 {
    let json = match json_from(ptr, len) {
        Some(s) => s,
        None => {
            set_err(PARSE_FAIL);
            return 0;
        }
    };
    match crate::parse_tgs_parts(json) {
        Ok((a, b, c, d)) => box_vec(format!("{:.2},{:.2},{:.2},{:.2}", a, b, c, d).into_bytes()),
        Err(_) => {
            set_err(PARSE_FAIL);
            0
        }
    }
}

#[no_mangle]
pub extern "C" fn tgs_render_new(ptr: u32, len: u32, w: u32, h: u32, key_ptr: u32, key_len: u32) -> u32 {
    let json = match json_from(ptr, len) {
        Some(s) => s,
        None => {
            set_err(PARSE_FAIL);
            return 0;
        }
    };
    let key = key_from(key_ptr, key_len);
    if w.max(1).checked_mul(h.max(1)).and_then(|x| x.checked_mul(4)).is_none() {
        set_err(BAD_SIZE);
        return 0;
    }
    let slots = slots();
    crate::cov_cache::note_new_instance();
    let mut idx = None;
    for (i, s) in slots.iter().enumerate() {
        if s.is_none() {
            idx = Some(i);
            break;
        }
    }
    match parse_and_render(json, key.as_deref()) {
        Some(slot) => match idx {
            Some(i) => {
                slots[i] = Some(slot);
                (i + 1) as u32
            }
            None => {
                slots.push(Some(slot));
                slots.len() as u32
            }
        },
        None => {
            set_err(BAD_SIZE);
            0
        }
    }
}

#[no_mangle]
pub extern "C" fn tgs_render(handle: u32, frame: f64, w: u32, h: u32) -> u64 {
    let Some(slot) = take_slot(handle as usize) else {
        set_err(BAD_HANDLE);
        return 0;
    };
    if slot.pix.width() != w.max(1) || slot.pix.height() != h.max(1) {
        match crate::rast::PixBuf::new(w.max(1), h.max(1)) {
            Some(pix) => slot.pix = pix,
            None => {
                set_err(BAD_SIZE);
                return 0;
            }
        }
    }
    slot.inst.render_frame_into(&mut slot.pix, frame);
    pack(slot.pix.data().as_ptr() as usize, slot.pix.data().len() as u32)
}

fn render_straight_raw(handle: u32, frame: f64, w: u32, h: u32) -> u64 {
    let Some(slot) = take_slot(handle as usize) else {
        set_err(BAD_HANDLE);
        return 0;
    };
    let w = w.max(1);
    let h = h.max(1);
    if slot.pix.width() != w || slot.pix.height() != h {
        match crate::rast::PixBuf::new(w, h) {
            Some(pix) => slot.pix = pix,
            None => {
                set_err(BAD_SIZE);
                return 0;
            }
        }
    }
    slot.inst.render_frame_into(&mut slot.pix, frame);
    let len = slot.pix.data().len();
    if slot.straight.len() != len {
        slot.straight.resize(len, 0);
    }
    unpremultiply(slot.pix.data(), &mut slot.straight);
    pack(slot.straight.as_ptr() as usize, len as u32)
}

#[no_mangle]
pub extern "C" fn tgs_render_straight(handle: u32, frame: f64, w: u32, h: u32) -> u64 {
    render_straight_raw(handle, frame, w, h)
}

#[no_mangle]
pub extern "C" fn tgs_render_straight_ptr(handle: u32, frame: f64, w: u32, h: u32) -> u32 {
    (render_straight_raw(handle, frame, w, h) & 0xffff_ffff) as u32
}

#[no_mangle]
pub extern "C" fn tgs_render_in_frame(handle: u32) -> f64 {
    take_slot(handle as usize).map(|s| s.inst.anim.in_frame).unwrap_or(f64::NAN)
}

#[no_mangle]
pub extern "C" fn tgs_render_out_frame(handle: u32) -> f64 {
    take_slot(handle as usize).map(|s| s.inst.anim.out_frame).unwrap_or(f64::NAN)
}

#[no_mangle]
pub extern "C" fn tgs_render_frame_count(handle: u32) -> u32 {
    let Some(slot) = take_slot(handle as usize) else { return 0 };
    ((slot.inst.anim.out_frame - slot.inst.anim.in_frame).ceil() as u32).max(1)
}

#[no_mangle]
pub extern "C" fn tgs_render_drop(handle: u32) {
    free_slot(handle as usize);
}

#[no_mangle]
pub extern "C" fn tgs_prof_reset() {
    crate::prof::reset();
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_cache_off(v: u32) {
    crate::cov_cache::capture_off(v != 0);
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_cache_all_off(v: u32) {
    crate::cov_cache::cache_all_off(v != 0);
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_skip_walk(v: u32) {
    crate::cov_cache::set_skip_walk(v != 0);
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_skip_sink(v: u32) {
    crate::cov_cache::set_skip_sink(v != 0);
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_skip_mark(v: u32) {
    crate::cov_cache::set_skip_mark(v != 0);
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_debug_layers(handle: u32, frame: f64) -> u64 {
    let Some(slot) = take_slot(handle as usize) else {
        return 0;
    };
    box_vec(crate::render::debug_layers(&slot.inst.anim, frame).into_bytes())
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_set_draw_log(v: u32) {
    crate::render::set_draw_log(v != 0);
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_draw_log() -> u64 {
    box_vec(crate::render::draw_log_dump().into_bytes())
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_paint_dbg() -> u64 {
    box_vec(crate::render::paint_dbg_dump().into_bytes())
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_paint_dbg_clear() {
    crate::render::paint_dbg_clear();
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_probe(v: u32) {
    crate::rast::probe_set(v != 0);
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_probe_dump() -> u64 {
    box_vec(crate::rast::probe_dump().into_bytes())
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_skip_one(v: u32) {
    crate::cov_cache::set_skip_one(v);
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_only_one(v: u32) {
    crate::cov_cache::set_only_one(v);
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_skip_draw(v: u32) {
    crate::cov_cache::set_skip_draw(v != 0);
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_skip_fresh(v: u32) {
    crate::cov_cache::set_skip_fresh(v != 0);
}

#[doc(hidden)]
#[no_mangle]
pub extern "C" fn tgs_skip_raster(v: u32) {
    crate::cov_cache::set_skip_raster(v != 0);
}

#[no_mangle]
pub extern "C" fn tgs_skip_paint(v: u32) {
    crate::cov_cache::set_skip_paint(v != 0);
}

#[no_mangle]
pub extern "C" fn tgs_cache_stats() -> u64 {
    box_vec(crate::cov_cache::stats_string().into_bytes())
}

#[no_mangle]
pub extern "C" fn tgs_prof_stats() -> u64 {
    let ts = crate::prof::totals();
    let mut s = String::from("{");
    for (i, (ms, name)) in ts.iter().enumerate() {
        if i > 0 {
            s.push(',');
        }
        s.push_str(&format!("\"{}\":{:.3}", name, ms));
    }
    s.push('}');
    box_vec(s.into_bytes())
}
