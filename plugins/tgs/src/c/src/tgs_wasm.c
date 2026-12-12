#include "tgs.h"
#include "tgs_bridge.h"
#include "tgs_cov_cache.h"
#include "tgs_parser.h"
#include "tgs_rast.h"
#include "tgs_render.h"
#include "tgs_serialize.h"
#include "tgs_wasm.h"

#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#endif

#ifdef __wasm__

#define TGS_EXPORT(name) __attribute__((export_name(name)))

static uint8_t *error_bytes = 0;
static uint32_t error_len = 0;

static uint64_t pack(uint32_t ptr, uint32_t len)
{
    return ((uint64_t)len << 32) | (uint64_t)ptr;
}

static bool range_ok(uint32_t ptr, uint32_t len)
{
    if (len == 0) return true;
    if (ptr == 0) return false;
    size_t limit = (size_t)__builtin_wasm_memory_size(0) << 16;
    return (size_t)ptr <= limit && (size_t)len <= limit - (size_t)ptr;
}

static void set_error(const char *msg, size_t len)
{
    if (error_bytes) {
        tgs_free(error_bytes, error_len);
        error_bytes = 0;
        error_len = 0;
    }
    if (!msg || len == 0) return;
    uint8_t *copy = (uint8_t *)tgs_malloc(len);
    if (!copy) return;
    tgs_memcpy(copy, msg, len);
    error_bytes = copy;
    error_len = (uint32_t)len;
}

static uint64_t take_error(void)
{
    if (!error_bytes) return 0;
    uint64_t out = pack((uint32_t)(size_t)error_bytes, error_len);
    error_bytes = 0;
    error_len = 0;
    return out;
}

TGS_EXPORT("tgs_alloc") uint64_t tgs_abi_alloc(uint32_t len)
{
    uint8_t *ptr = (uint8_t *)tgs_malloc(len ? len : 1);
    if (!ptr) return 0;
    return pack((uint32_t)(size_t)ptr, len);
}

TGS_EXPORT("tgs_free") void tgs_abi_free(uint32_t ptr, uint32_t len)
{
    if (ptr == 0 || len == 0 || !range_ok(ptr, len)) return;
    tgs_free((void *)(size_t)ptr, len);
}

TGS_EXPORT("tgs_err") uint64_t tgs_abi_err(void)
{
    return take_error();
}

static uint64_t box_buf(tgs_buf *buf)
{
    if (!buf->data) return 0;
    uint64_t out = pack((uint32_t)(size_t)buf->data, (uint32_t)buf->len);
    buf->data = 0;
    buf->len = 0;
    buf->cap = 0;
    return out;
}

TGS_EXPORT("tgs_parse_json") uint64_t tgs_abi_parse_json(uint32_t ptr, uint32_t len, uint32_t key_ptr, uint32_t key_len, uint8_t cache)
{
    if (len == 0 || !range_ok(ptr, len) || !range_ok(key_ptr, key_len)) {
        set_error("tgs parse failed", 15);
        return 0;
    }
    TgsParserOptions opts = {0};
    opts.key = key_len ? (const char *)(size_t)key_ptr : 0;
    opts.key_len = key_len;
    opts.cache = cache != 0;
    TgsParserModel *model = tgs_parser_parse((const char *)(size_t)ptr, len, &opts);
    if (!model) {
        set_error("tgs parse failed", 15);
        return 0;
    }
    tgs_buf out = {0};
    bool ok = tgs_serialize_animation(&out, tgs_parser_model_animation(model));
    tgs_parser_model_free(model);
    if (!ok) {
        tgs_buf_free(&out);
        set_error("tgs serialize failed", 20);
        return 0;
    }
    return box_buf(&out);
}

TGS_EXPORT("tgs_parse_binary") uint64_t tgs_abi_parse_binary(uint32_t ptr, uint32_t len, uint32_t key_ptr, uint32_t key_len, uint8_t lex, uint8_t cache)
{
    if (len == 0 || !range_ok(ptr, len) || !range_ok(key_ptr, key_len)) {
        set_error("tgs parse failed", 15);
        return 0;
    }
    TgsParserOptions opts = {0};
    opts.key = key_len ? (const char *)(size_t)key_ptr : 0;
    opts.key_len = key_len;
    opts.cache = cache != 0;
    const char *json = (const char *)(size_t)ptr;
    if (lex && !tgs_parser_parse_lex(json, len, &opts)) {
        set_error("tgs parse failed", 15);
        return 0;
    }
    TgsParserModel *model = tgs_parser_parse(json, len, &opts);
    if (!model) {
        set_error("tgs parse failed", 15);
        return 0;
    }
    tgs_buf out = {0};
    bool ok = tgs_bridge_encode_animation(&out, tgs_parser_model_animation(model));
    tgs_parser_model_free(model);
    if (!ok) {
        tgs_buf_free(&out);
        set_error("tgs parse failed", 15);
        return 0;
    }
    return box_buf(&out);
}

static bool append_fixed2(tgs_buf *out, double v)
{
    if (!(v > 0)) v = 0;
    uint64_t q = (uint64_t)(v * 100.0 + 0.5);
    uint64_t ip = q / 100;
    uint64_t fp = q % 100;
    char digits[24];
    size_t n = 0;
    if (ip == 0) digits[n++] = '0';
    while (ip) {
        digits[n++] = (char)('0' + (int)(ip % 10));
        ip /= 10;
    }
    for (size_t i = n; i > 0; i--) {
        if (!tgs_buf_push(out, &digits[i - 1], 1)) return false;
    }
    char tail[3] = {'.', (char)('0' + (int)(fp / 10)), (char)('0' + (int)(fp % 10))};
    return tgs_buf_push(out, tail, 3);
}

TGS_EXPORT("tgs_measure") uint64_t tgs_abi_measure(uint32_t ptr, uint32_t len)
{
    if (len == 0 || !range_ok(ptr, len)) {
        set_error("tgs parse failed", 15);
        return 0;
    }
    double parts[4] = {0, 0, 0, 0};
    if (!tgs_parser_parts((const char *)(size_t)ptr, len, parts)) {
        set_error("tgs parse failed", 15);
        return 0;
    }
    tgs_buf out = {0};
    for (int i = 0; i < 4; i++) {
        if (i && !tgs_buf_push(&out, ",", 1)) break;
        if (!append_fixed2(&out, parts[i])) break;
    }
    return box_buf(&out);
}

typedef struct {
    TgsRenderInstance *inst;
    TgsParserModel *model;
    TgsRastPixBuf pix;
    uint8_t *straight;
    size_t straight_len;
} RenderSlot;

static RenderSlot **slots;
static size_t slots_len;
static size_t slots_cap;

static bool slots_reserve(size_t need)
{
    if (need <= slots_cap) return true;
    size_t next = slots_cap ? slots_cap : 8;
    while (next < need) next *= 2;
    RenderSlot **items = (RenderSlot **)tgs_malloc(next * sizeof(RenderSlot *));
    if (!items) return false;
    if (slots) {
        tgs_memcpy(items, slots, slots_len * sizeof(RenderSlot *));
        tgs_free(slots, slots_cap * sizeof(RenderSlot *));
    }
    slots = items;
    slots_cap = next;
    return true;
}

static RenderSlot *slot_take(uint32_t handle)
{
    if (handle == 0) return 0;
    size_t i = (size_t)handle - 1;
    if (i >= slots_len) return 0;
    return slots[i];
}

static void slot_free(uint32_t handle)
{
    if (handle == 0) return;
    size_t i = (size_t)handle - 1;
    if (i >= slots_len) return;
    RenderSlot *slot = slots[i];
    if (!slot) return;
    if (slot->inst) tgs_render_instance_free(slot->inst);
    if (slot->model) tgs_parser_model_free(slot->model);
    tgs_rast_pixbuf_free(&slot->pix);
    if (slot->straight) tgs_free(slot->straight, slot->straight_len);
    tgs_free(slot, sizeof(RenderSlot));
    slots[i] = 0;
}

static uint32_t unpremul_inv_table[256];
static bool unpremul_inv_ready;

static void unpremul_inv_init(void)
{
    if (unpremul_inv_ready) return;
    for (uint32_t a = 1; a < 256; a++) {
        unpremul_inv_table[a] = (uint32_t)(((uint64_t)2 * 255u * 65536u + a) / ((uint64_t)2 * a));
    }
    unpremul_inv_ready = true;
}

static void unpremultiply_px(const uint8_t *s, uint8_t *d)
{
    uint8_t a = s[3];
    if (a == 0) {
        d[0] = 0;
        d[1] = 0;
        d[2] = 0;
        d[3] = 0;
    } else if (a == 255) {
        d[0] = s[0];
        d[1] = s[1];
        d[2] = s[2];
        d[3] = 255;
    } else {
        uint32_t f = unpremul_inv_table[a];
        for (int k = 0; k < 3; k++) {
            uint32_t v = ((uint32_t)s[k] * f) >> 16;
            d[k] = (uint8_t)(v > 255u ? 255u : v);
        }
        d[3] = a;
    }
}

static void unpremultiply(const uint8_t *src, uint8_t *dst, size_t len)
{
    size_t n = len / 4;
    size_t i = 0;
    unpremul_inv_init();
#if defined(__wasm_simd128__)
    for (; i + 4 <= n; i += 4) {
        v128_t v = wasm_v128_load(src + i * 4);
        uint32_t a0 = wasm_u8x16_extract_lane(v, 3);
        uint32_t a1 = wasm_u8x16_extract_lane(v, 7);
        uint32_t a2 = wasm_u8x16_extract_lane(v, 11);
        uint32_t a3 = wasm_u8x16_extract_lane(v, 15);
        bool binary = (a0 == 0 || a0 == 255) && (a1 == 0 || a1 == 255) && (a2 == 0 || a2 == 255) && (a3 == 0 || a3 == 255);
        v128_t out;
        if (binary) {
            v128_t mask = wasm_i8x16_shuffle(v, v, 3, 3, 3, 3, 7, 7, 7, 7, 11, 11, 11, 11, 15, 15, 15, 15);
            out = wasm_v128_and(v, mask);
        } else {
            v128_t zero = wasm_i32x4_splat(0);
            v128_t a = wasm_i8x16_shuffle(v, zero, 3, 16, 16, 16, 7, 16, 16, 16, 11, 16, 16, 16, 15, 16, 16, 16);
            v128_t f = wasm_u32x4_make(unpremul_inv_table[a0], unpremul_inv_table[a1], unpremul_inv_table[a2], unpremul_inv_table[a3]);
            v128_t r = wasm_i8x16_shuffle(v, zero, 0, 16, 16, 16, 4, 16, 16, 16, 8, 16, 16, 16, 12, 16, 16, 16);
            v128_t g = wasm_i8x16_shuffle(v, zero, 1, 16, 16, 16, 5, 16, 16, 16, 9, 16, 16, 16, 13, 16, 16, 16);
            v128_t b = wasm_i8x16_shuffle(v, zero, 2, 16, 16, 16, 6, 16, 16, 16, 10, 16, 16, 16, 14, 16, 16, 16);
            v128_t maxv = wasm_u32x4_splat(255);
            v128_t rr = wasm_u32x4_min(wasm_u32x4_shr(wasm_i32x4_mul(r, f), 16), maxv);
            v128_t gg = wasm_u32x4_min(wasm_u32x4_shr(wasm_i32x4_mul(g, f), 16), maxv);
            v128_t bb = wasm_u32x4_min(wasm_u32x4_shr(wasm_i32x4_mul(b, f), 16), maxv);
            out = wasm_v128_or(wasm_v128_or(rr, wasm_i32x4_shl(gg, 8)), wasm_v128_or(wasm_i32x4_shl(bb, 16), wasm_i32x4_shl(a, 24)));
        }
        wasm_v128_store(dst + i * 4, out);
    }
#endif
    for (; i < n; i++) unpremultiply_px(src + i * 4, dst + i * 4);
}

static bool render_resize(RenderSlot *slot, uint32_t w, uint32_t h)
{
    uint32_t ww = w ? w : 1;
    uint32_t hh = h ? h : 1;
    if (slot->pix.width == ww && slot->pix.height == hh) return true;
    TgsRastPixBuf next;
    if (!tgs_rast_pixbuf_init(&next, ww, hh)) return false;
    tgs_rast_pixbuf_free(&slot->pix);
    slot->pix = next;
    return true;
}

TGS_EXPORT("tgs_render_new") uint32_t tgs_abi_render_new(uint32_t ptr, uint32_t len, uint32_t w, uint32_t h, uint32_t key_ptr, uint32_t key_len)
{
    if (len == 0 || !range_ok(ptr, len) || !range_ok(key_ptr, key_len)) {
        set_error("tgs parse failed", 15);
        return 0;
    }
    uint64_t px = (uint64_t)(w ? w : 1) * (uint64_t)(h ? h : 1);
    if (px > UINT32_MAX / 4) {
        set_error("tgs render: bad size", 20);
        return 0;
    }
    TgsParserOptions opts = {0};
    opts.key = key_len ? (const char *)(size_t)key_ptr : 0;
    opts.key_len = key_len;
    opts.cache = key_len != 0;
    tgs_cov_cache_note_new_instance();
    TgsParserModel *model = tgs_parser_parse((const char *)(size_t)ptr, len, &opts);
    if (!model) {
        set_error("tgs render: bad size", 20);
        return 0;
    }
    TgsRenderInstance *inst = tgs_render_instance_new_shared(tgs_parser_model_animation(model));
    if (!inst) {
        tgs_parser_model_free(model);
        set_error("tgs render: bad size", 20);
        return 0;
    }
    RenderSlot *slot = (RenderSlot *)tgs_malloc(sizeof(RenderSlot));
    if (!slot) {
        tgs_render_instance_free(inst);
        tgs_parser_model_free(model);
        set_error("tgs render: bad size", 20);
        return 0;
    }
    tgs_memset(slot, 0, sizeof(*slot));
    slot->inst = inst;
    slot->model = model;
    if (!tgs_rast_pixbuf_init(&slot->pix, 0, 0)) {
        tgs_render_instance_free(inst);
        tgs_parser_model_free(model);
        tgs_free(slot, sizeof(RenderSlot));
        set_error("tgs render: bad size", 20);
        return 0;
    }
    tgs_cov_cache_seed_commit();
    size_t idx = slots_len;
    for (size_t i = 0; i < slots_len; i++) {
        if (!slots[i]) {
            idx = i;
            break;
        }
    }
    if (idx == slots_len) {
        if (!slots_reserve(slots_len + 1)) {
            tgs_render_instance_free(inst);
            tgs_parser_model_free(model);
            tgs_rast_pixbuf_free(&slot->pix);
            tgs_free(slot, sizeof(RenderSlot));
            set_error("tgs render: bad size", 20);
            return 0;
        }
        slots_len++;
    }
    slots[idx] = slot;
    return (uint32_t)(idx + 1);
}

TGS_EXPORT("tgs_render") uint64_t tgs_abi_render(uint32_t handle, double frame, uint32_t w, uint32_t h)
{
    RenderSlot *slot = slot_take(handle);
    if (!slot) {
        set_error("tgs render: bad handle", 22);
        return 0;
    }
    if (!render_resize(slot, w, h)) {
        set_error("tgs render: bad size", 20);
        return 0;
    }
    tgs_render_instance_render_frame_into(slot->inst, &slot->pix, frame);
    size_t len = (size_t)slot->pix.width * slot->pix.height * 4;
    return pack((uint32_t)(size_t)slot->pix.data, (uint32_t)len);
}

static uint64_t render_straight_raw(uint32_t handle, double frame, uint32_t w, uint32_t h)
{
    RenderSlot *slot = slot_take(handle);
    if (!slot) {
        set_error("tgs render: bad handle", 22);
        return 0;
    }
    if (!render_resize(slot, w, h)) {
        set_error("tgs render: bad size", 20);
        return 0;
    }
    tgs_render_instance_render_frame_into(slot->inst, &slot->pix, frame);
    size_t len = (size_t)slot->pix.width * slot->pix.height * 4;
    if (slot->straight_len != len) {
        if (slot->straight) tgs_free(slot->straight, slot->straight_len);
        slot->straight = (uint8_t *)tgs_malloc(len);
        slot->straight_len = slot->straight ? len : 0;
        if (!slot->straight) {
            set_error("tgs render: bad size", 20);
            return 0;
        }
    }
    unpremultiply(slot->pix.data, slot->straight, len);
    return pack((uint32_t)(size_t)slot->straight, (uint32_t)len);
}

TGS_EXPORT("tgs_render_straight") uint64_t tgs_abi_render_straight(uint32_t handle, double frame, uint32_t w, uint32_t h)
{
    return render_straight_raw(handle, frame, w, h);
}

TGS_EXPORT("tgs_render_straight_ptr") uint32_t tgs_abi_render_straight_ptr(uint32_t handle, double frame, uint32_t w, uint32_t h)
{
    return (uint32_t)(render_straight_raw(handle, frame, w, h) & 0xffffffffu);
}

TGS_EXPORT("tgs_render_in_frame") double tgs_abi_render_in_frame(uint32_t handle)
{
    RenderSlot *slot = slot_take(handle);
    const TgsTypesAnimation *anim = slot ? tgs_render_instance_animation(slot->inst) : 0;
    return anim ? anim->in_frame : __builtin_nan("");
}

TGS_EXPORT("tgs_render_out_frame") double tgs_abi_render_out_frame(uint32_t handle)
{
    RenderSlot *slot = slot_take(handle);
    const TgsTypesAnimation *anim = slot ? tgs_render_instance_animation(slot->inst) : 0;
    return anim ? anim->out_frame : __builtin_nan("");
}

TGS_EXPORT("tgs_render_frame_count") uint32_t tgs_abi_render_frame_count(uint32_t handle)
{
    RenderSlot *slot = slot_take(handle);
    const TgsTypesAnimation *anim = slot ? tgs_render_instance_animation(slot->inst) : 0;
    if (!anim) return 0;
    double v = __builtin_ceil(anim->out_frame - anim->in_frame);
    uint32_t count;
    if (!(v > 0.0)) count = 0;
    else if (v >= 4294967295.0) count = UINT32_MAX;
    else count = (uint32_t)v;
    return count < 1 ? 1 : count;
}

TGS_EXPORT("tgs_render_drop") void tgs_abi_render_drop(uint32_t handle)
{
    slot_free(handle);
}

static size_t abi_strlen(const char *s)
{
    size_t n = 0;
    while (s[n]) n++;
    return n;
}

static void push_fixed3(tgs_buf *out, double v)
{
    if (!(v == v)) v = 0.0;
    bool neg = v < 0.0;
    double av = neg ? -v : v;
    if (av > 1e15) av = 1e15;
    uint64_t q = (uint64_t)(av * 1000.0 + 0.5);
    uint64_t ip = q / 1000;
    uint64_t fp = q % 1000;
    char digits[24];
    size_t n = 0;
    if (ip == 0) digits[n++] = '0';
    while (ip) {
        digits[n++] = (char)('0' + (int)(ip % 10));
        ip /= 10;
    }
    if (neg) tgs_buf_push(out, "-", 1);
    for (size_t i = n; i > 0; i--) tgs_buf_push(out, &digits[i - 1], 1);
    char tail[4] = {'.', (char)('0' + (int)(fp / 100)), (char)('0' + (int)((fp / 10) % 10)), (char)('0' + (int)(fp % 10))};
    tgs_buf_push(out, tail, 4);
}

TGS_EXPORT("tgs_prof_reset") void tgs_abi_prof_reset(void)
{
    tgs_prof_reset();
}

TGS_EXPORT("tgs_prof_stats") uint64_t tgs_abi_prof_stats(void)
{
    TgsProfTotal totals[TGS_PROF_COUNT];
    tgs_prof_totals(totals);
    tgs_buf out = {0};
    tgs_buf_push(&out, "{", 1);
    for (size_t i = 0; i < (size_t)TGS_PROF_COUNT; i++) {
        const char *name = totals[i].name ? totals[i].name : "";
        if (!name[0]) continue;
        if (out.len > 1) tgs_buf_push(&out, ",", 1);
        tgs_json_write_string(&out, tgs_json_str(name, abi_strlen(name)));
        tgs_buf_push(&out, ":", 1);
        push_fixed3(&out, totals[i].ms);
    }
    tgs_buf_push(&out, "}", 1);
    return box_buf(&out);
}


typedef size_t (*AbiWriter)(char *out, size_t cap);

static uint64_t box_text(AbiWriter fn)
{
    size_t need = fn(0, 0);
    char *tmp = (char *)tgs_malloc(need + 1);
    if (!tmp) return 0;
    fn(tmp, need + 1);
    tgs_buf out = {0};
    if (!tgs_buf_push(&out, tmp, need)) {
        tgs_free(tmp, need + 1);
        return 0;
    }
    tgs_free(tmp, need + 1);
    return box_buf(&out);
}

TGS_EXPORT("tgs_debug_layers") uint64_t tgs_abi_debug_layers(uint32_t handle, double frame)
{
    RenderSlot *slot = slot_take(handle);
    if (!slot) return 0;
    const TgsTypesAnimation *anim = tgs_render_instance_animation(slot->inst);
    size_t need = tgs_render_debug_layers(anim, frame, 0, 0);
    char *tmp = (char *)tgs_malloc(need + 1);
    if (!tmp) return 0;
    tgs_render_debug_layers(anim, frame, tmp, need + 1);
    tgs_buf out = {0};
    if (!tgs_buf_push(&out, tmp, need)) {
        tgs_free(tmp, need + 1);
        return 0;
    }
    tgs_free(tmp, need + 1);
    return box_buf(&out);
}

TGS_EXPORT("tgs_cache_off") void tgs_abi_cache_off(uint32_t v)
{
    tgs_cov_cache_capture_off(v != 0);
}

TGS_EXPORT("tgs_cache_all_off") void tgs_abi_cache_all_off(uint32_t v)
{
    tgs_cov_cache_cache_all_off(v != 0);
}

TGS_EXPORT("tgs_cache_stats") uint64_t tgs_abi_cache_stats(void)
{
    return box_text(tgs_cov_cache_stats_string);
}

static uint32_t g_heap_diag[8];

TGS_EXPORT("tgs_diag_heap") uint64_t tgs_abi_diag_heap(void)
{
    tgs_heap_stats(g_heap_diag);
    return pack((uint32_t)(size_t)g_heap_diag, 8);
}

TGS_EXPORT("tgs_diag_alloc") uint64_t tgs_abi_diag_alloc(void)
{
    tgs_heap_stats(g_heap_diag);
    return pack(g_heap_diag[0], g_heap_diag[1]);
}

static uint32_t g_call_diag[6];

TGS_EXPORT("tgs_diag_calls") uint64_t tgs_abi_diag_calls(void)
{
    tgs_render_call_stats(g_call_diag);
    return pack((uint32_t)(size_t)g_call_diag, 6);
}

static uint32_t g_heap_hist[48];

TGS_EXPORT("tgs_diag_hist") uint64_t tgs_abi_diag_hist(void)
{
    tgs_heap_hist(g_heap_hist);
    return pack((uint32_t)(size_t)g_heap_hist, 48);
}

TGS_EXPORT("tgs_set_draw_log") void tgs_abi_set_draw_log(uint32_t v)
{
    tgs_render_set_draw_log(v != 0);
}

TGS_EXPORT("tgs_draw_log") uint64_t tgs_abi_draw_log(void)
{
    return box_text(tgs_render_draw_log_dump);
}

TGS_EXPORT("tgs_paint_dbg") uint64_t tgs_abi_paint_dbg(void)
{
    return box_text(tgs_render_paint_dbg_dump);
}

TGS_EXPORT("tgs_paint_dbg_clear") void tgs_abi_paint_dbg_clear(void)
{
    tgs_render_paint_dbg_clear();
}

TGS_EXPORT("tgs_probe") void tgs_abi_probe(uint32_t v)
{
    tgs_rast_probe_set(v != 0);
}

TGS_EXPORT("tgs_probe_dump") uint64_t tgs_abi_probe_dump(void)
{
    return box_text(tgs_rast_probe_dump);
}

TGS_EXPORT("tgs_skip_one") void tgs_abi_skip_one(uint32_t v)
{
    tgs_cov_cache_set_skip_one(v);
}

TGS_EXPORT("tgs_only_one") void tgs_abi_only_one(uint32_t v)
{
    tgs_cov_cache_set_only_one(v);
}

TGS_EXPORT("tgs_skip_draw") void tgs_abi_skip_draw(uint32_t v)
{
    tgs_cov_cache_set_skip_draw(v != 0);
}

TGS_EXPORT("tgs_skip_fresh") void tgs_abi_skip_fresh(uint32_t v)
{
    tgs_cov_cache_set_skip_fresh(v != 0);
}

TGS_EXPORT("tgs_skip_mark") void tgs_abi_skip_mark(uint32_t v)
{
    tgs_cov_cache_set_skip_mark(v != 0);
}

TGS_EXPORT("tgs_skip_paint") void tgs_abi_skip_paint(uint32_t v)
{
    tgs_cov_cache_set_skip_paint(v != 0);
}

TGS_EXPORT("tgs_skip_raster") void tgs_abi_skip_raster(uint32_t v)
{
    tgs_cov_cache_set_skip_raster(v != 0);
}

TGS_EXPORT("tgs_skip_sink") void tgs_abi_skip_sink(uint32_t v)
{
    tgs_cov_cache_set_skip_sink(v != 0);
}

TGS_EXPORT("tgs_skip_walk") void tgs_abi_skip_walk(uint32_t v)
{
    tgs_cov_cache_set_skip_walk(v != 0);
}

#endif
