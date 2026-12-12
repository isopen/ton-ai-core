#include "tgs_gradlut.h"
#include "tgs_prof.h"

#define LUT_SIZE TGS_GRADLUT_LUT_SIZE
#define GRADLUT_POOL_MAX 32
#define GRADLUT_MAP_CAP 512
#define GRADLUT_MAP_MAX 256

typedef struct {
    float (*data)[4];
    size_t len;
    size_t cap;
} GradlutF32Vec;

typedef struct {
    uint32_t *data;
    size_t len;
    size_t cap;
} GradlutU32Vec;

struct TgsGradlutLut {
    size_t refs;
    float (*data)[4];
    size_t len;
    size_t cap;
};

struct TgsGradlutLutPix {
    size_t refs;
    uint32_t *data;
    size_t len;
    size_t cap;
};

static GradlutF32Vec g_pool_f32[GRADLUT_POOL_MAX];
static size_t g_pool_f32_len;
static GradlutU32Vec g_pool_u32[GRADLUT_POOL_MAX];
static size_t g_pool_u32_len;

static GradlutF32Vec take_pooled_f32(void)
{
    if (g_pool_f32_len > 0) {
        GradlutF32Vec v = g_pool_f32[--g_pool_f32_len];
        v.len = 0;
        return v;
    }
    GradlutF32Vec v;
    v.data = 0;
    v.len = 0;
    v.cap = 0;
    return v;
}

static GradlutU32Vec take_pooled_u32(void)
{
    if (g_pool_u32_len > 0) {
        GradlutU32Vec v = g_pool_u32[--g_pool_u32_len];
        v.len = 0;
        return v;
    }
    GradlutU32Vec v;
    v.data = 0;
    v.len = 0;
    v.cap = 0;
    return v;
}

static void recycle_u32(GradlutU32Vec v)
{
    if (v.cap >= LUT_SIZE && g_pool_u32_len < GRADLUT_POOL_MAX) {
        v.len = 0;
        g_pool_u32[g_pool_u32_len++] = v;
    } else if (v.data) {
        tgs_free(v.data, v.cap * sizeof(uint32_t));
    }
}

static void recycle_f32(GradlutF32Vec v)
{
    if (v.cap >= LUT_SIZE && g_pool_f32_len < GRADLUT_POOL_MAX) {
        v.len = 0;
        g_pool_f32[g_pool_f32_len++] = v;
    } else if (v.data) {
        tgs_free(v.data, v.cap * sizeof(float[4]));
    }
}

static bool gradlut_grow(void **ptr, size_t *cap, size_t elem, size_t need)
{
    if (*cap >= need) return true;
    size_t next = *cap ? *cap : 64;
    while (next < need) next *= 2;
    void *mem = tgs_realloc_sized(*ptr, *cap * elem, next * elem);
    if (!mem) return false;
    *ptr = mem;
    *cap = next;
    return true;
}

static bool f32_push(GradlutF32Vec *v, const float val[4])
{
    if (!gradlut_grow((void **)&v->data, &v->cap, sizeof(float[4]), v->len + 1)) return false;
    v->data[v->len][0] = val[0];
    v->data[v->len][1] = val[1];
    v->data[v->len][2] = val[2];
    v->data[v->len][3] = val[3];
    v->len++;
    return true;
}

static bool u32_push(GradlutU32Vec *v, uint32_t val)
{
    if (!gradlut_grow((void **)&v->data, &v->cap, sizeof(uint32_t), v->len + 1)) return false;
    v->data[v->len++] = val;
    return true;
}

static uint32_t f32_bits(float v)
{
    uint32_t bits;
    tgs_memcpy(&bits, &v, sizeof bits);
    return bits;
}

static float clampf(float v, float lo, float hi)
{
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

void tgs_gradlut_stops_init(TgsGradlutGradStops *stops)
{
    stops->colors = 0;
    stops->colors_len = 0;
    stops->colors_cap = 0;
    stops->alphas = 0;
    stops->alphas_len = 0;
    stops->alphas_cap = 0;
    stops->alpha = 1.0f;
}

void tgs_gradlut_stops_free(TgsGradlutGradStops *stops)
{
    if (stops->colors) tgs_free(stops->colors, stops->colors_cap * sizeof(TgsGradlutColorStop));
    if (stops->alphas) tgs_free(stops->alphas, stops->alphas_cap * sizeof(TgsGradlutAlphaStop));
    tgs_gradlut_stops_init(stops);
}

bool tgs_gradlut_stops_push_color(TgsGradlutGradStops *stops, float offset, float r, float g, float b)
{
    if (!gradlut_grow((void **)&stops->colors, &stops->colors_cap, sizeof(TgsGradlutColorStop), stops->colors_len + 1)) return false;
    TgsGradlutColorStop *s = &stops->colors[stops->colors_len++];
    s->offset = offset;
    s->rgb[0] = r;
    s->rgb[1] = g;
    s->rgb[2] = b;
    return true;
}

bool tgs_gradlut_stops_push_alpha(TgsGradlutGradStops *stops, float offset, float a)
{
    if (!gradlut_grow((void **)&stops->alphas, &stops->alphas_cap, sizeof(TgsGradlutAlphaStop), stops->alphas_len + 1)) return false;
    TgsGradlutAlphaStop *s = &stops->alphas[stops->alphas_len++];
    s->offset = offset;
    s->a = a;
    return true;
}

static void color_at(const TgsGradlutGradStops *stops, float t, float out[3])
{
    size_t n = stops->colors_len;
    if (n == 0) {
        out[0] = 1.0f;
        out[1] = 1.0f;
        out[2] = 1.0f;
        return;
    }
    TgsGradlutColorStop first = stops->colors[0];
    TgsGradlutColorStop last = stops->colors[n - 1];
    if (t <= first.offset) {
        out[0] = first.rgb[0];
        out[1] = first.rgb[1];
        out[2] = first.rgb[2];
        return;
    }
    if (t >= last.offset) {
        out[0] = last.rgb[0];
        out[1] = last.rgb[1];
        out[2] = last.rgb[2];
        return;
    }
    out[0] = last.rgb[0];
    out[1] = last.rgb[1];
    out[2] = last.rgb[2];
    for (size_t i = 1; i < n; i++) {
        TgsGradlutColorStop p0 = stops->colors[i - 1];
        TgsGradlutColorStop p1 = stops->colors[i];
        if (t <= p1.offset) {
            float f = p1.offset > p0.offset ? clampf((t - p0.offset) / (p1.offset - p0.offset), 0.0f, 1.0f) : 1.0f;
            out[0] = p0.rgb[0] + (p1.rgb[0] - p0.rgb[0]) * f;
            out[1] = p0.rgb[1] + (p1.rgb[1] - p0.rgb[1]) * f;
            out[2] = p0.rgb[2] + (p1.rgb[2] - p0.rgb[2]) * f;
            break;
        }
    }
}

static float alpha_at(const TgsGradlutGradStops *stops, float t)
{
    size_t n = stops->alphas_len;
    if (n == 0) return 1.0f;
    TgsGradlutAlphaStop first = stops->alphas[0];
    TgsGradlutAlphaStop last = stops->alphas[n - 1];
    if (t <= first.offset) return first.a;
    if (t > last.offset) return last.a;
    float out = last.a;
    for (size_t i = 1; i < n; i++) {
        TgsGradlutAlphaStop p0 = stops->alphas[i - 1];
        TgsGradlutAlphaStop p1 = stops->alphas[i];
        if (t <= p1.offset) {
            float f = p1.offset > p0.offset ? clampf((t - p0.offset) / (p1.offset - p0.offset), 0.0f, 1.0f) : 1.0f;
            out = p0.a + (p1.a - p0.a) * f;
            break;
        }
    }
    return out;
}

TgsGradlutRgbaF tgs_gradlut_sample_rgba(const TgsGradlutGradStops *stops, float t)
{
    float c[3];
    color_at(stops, t, c);
    float a = clampf(alpha_at(stops, t) * stops->alpha, 0.0f, 1.0f);
    TgsGradlutRgbaF out;
    out.r = c[0];
    out.g = c[1];
    out.b = c[2];
    out.a = a;
    return out;
}

TgsCovCacheKey tgs_gradlut_stops_key(const TgsGradlutGradStops *stops)
{
    TgsCovCacheHasher128 h;
    tgs_cov_cache_hasher128_init(&h);
    tgs_cov_cache_hasher128_mix(&h, (uint32_t)stops->colors_len);
    for (size_t i = 0; i < stops->colors_len; i++) {
        tgs_cov_cache_hasher128_mix(&h, f32_bits(stops->colors[i].offset));
        tgs_cov_cache_hasher128_mix(&h, f32_bits(stops->colors[i].rgb[0]));
        tgs_cov_cache_hasher128_mix(&h, f32_bits(stops->colors[i].rgb[1]));
        tgs_cov_cache_hasher128_mix(&h, f32_bits(stops->colors[i].rgb[2]));
    }
    tgs_cov_cache_hasher128_mix(&h, (uint32_t)stops->alphas_len);
    for (size_t i = 0; i < stops->alphas_len; i++) {
        tgs_cov_cache_hasher128_mix(&h, f32_bits(stops->alphas[i].offset));
        tgs_cov_cache_hasher128_mix(&h, f32_bits(stops->alphas[i].a));
    }
    tgs_cov_cache_hasher128_mix(&h, f32_bits(stops->alpha));
    return tgs_cov_cache_hasher128_finish(&h);
}

static void build_scan(const TgsGradlutGradStops *stops, GradlutF32Vec *out)
{
    float scale = (float)(LUT_SIZE - 1);
    out->len = 0;
    for (size_t i = 0; i < LUT_SIZE; i++) {
        TgsGradlutRgbaF c = tgs_gradlut_sample_rgba(stops, (float)i / scale);
        float v[4];
        v[0] = c.r;
        v[1] = c.g;
        v[2] = c.b;
        v[3] = c.a;
        f32_push(out, v);
    }
}

static void build_merge(const TgsGradlutGradStops *stops, GradlutF32Vec *out)
{
    float scale = (float)(LUT_SIZE - 1);
    const TgsGradlutColorStop *colors = stops->colors;
    const TgsGradlutAlphaStop *alphas = stops->alphas;
    size_t n = stops->colors_len;
    size_t m = stops->alphas_len;
    size_t ci = 0;
    size_t ai = 0;
    out->len = 0;
    for (size_t i = 0; i < LUT_SIZE; i++) {
        float t = (float)i / scale;
        float c[3];
        if (n == 0) {
            c[0] = 1.0f;
            c[1] = 1.0f;
            c[2] = 1.0f;
        } else if (t <= colors[0].offset) {
            c[0] = colors[0].rgb[0];
            c[1] = colors[0].rgb[1];
            c[2] = colors[0].rgb[2];
        } else if (t >= colors[n - 1].offset) {
            c[0] = colors[n - 1].rgb[0];
            c[1] = colors[n - 1].rgb[1];
            c[2] = colors[n - 1].rgb[2];
        } else {
            while (ci + 2 < n && t > colors[ci + 1].offset) ci++;
            TgsGradlutColorStop p0 = colors[ci];
            TgsGradlutColorStop p1 = colors[ci + 1];
            float f = p1.offset > p0.offset ? clampf((t - p0.offset) / (p1.offset - p0.offset), 0.0f, 1.0f) : 1.0f;
            c[0] = p0.rgb[0] + (p1.rgb[0] - p0.rgb[0]) * f;
            c[1] = p0.rgb[1] + (p1.rgb[1] - p0.rgb[1]) * f;
            c[2] = p0.rgb[2] + (p1.rgb[2] - p0.rgb[2]) * f;
        }
        float a;
        if (m == 0) {
            a = 1.0f;
        } else if (t <= alphas[0].offset) {
            a = alphas[0].a;
        } else if (t > alphas[m - 1].offset) {
            a = alphas[m - 1].a;
        } else {
            while (ai + 2 < m && t > alphas[ai + 1].offset) ai++;
            TgsGradlutAlphaStop p0 = alphas[ai];
            TgsGradlutAlphaStop p1 = alphas[ai + 1];
            float f = p1.offset > p0.offset ? clampf((t - p0.offset) / (p1.offset - p0.offset), 0.0f, 1.0f) : 1.0f;
            a = p0.a + (p1.a - p0.a) * f;
        }
        a = clampf(a * stops->alpha, 0.0f, 1.0f);
        float v[4];
        v[0] = c[0];
        v[1] = c[1];
        v[2] = c[2];
        v[3] = a;
        f32_push(out, v);
    }
}

static bool colors_sorted(const TgsGradlutGradStops *stops)
{
    float last = -__builtin_inff();
    for (size_t i = 0; i < stops->colors_len; i++) {
        float o = stops->colors[i].offset;
        if (o < last) return false;
        last = o;
    }
    return true;
}

static bool alphas_sorted(const TgsGradlutGradStops *stops)
{
    float last = -__builtin_inff();
    for (size_t i = 0; i < stops->alphas_len; i++) {
        float o = stops->alphas[i].offset;
        if (o < last) return false;
        last = o;
    }
    return true;
}

static GradlutF32Vec build(const TgsGradlutGradStops *stops)
{
    TgsProfAprobeGuard g = tgs_prof_aprobe_enter(TGS_PROF_APROBE_LUT);
    GradlutF32Vec out = take_pooled_f32();
    if (colors_sorted(stops) && alphas_sorted(stops)) {
        build_merge(stops, &out);
    } else {
        build_scan(stops, &out);
    }
    tgs_prof_aprobe_guard_drop(g);
    return out;
}

static uint64_t gradlut_avalanche(uint64_t value)
{
    value ^= value >> 33;
    value *= 0xff51afd7ed558ccdull;
    value ^= value >> 33;
    value *= 0xc4ceb9fe1a85ec53ull;
    value ^= value >> 33;
    return value;
}

typedef struct {
    TgsCovCacheKey key;
    TgsGradlutLut *lut;
    bool used;
} LutSlot;

static LutSlot g_luts[GRADLUT_MAP_CAP];
static size_t g_luts_len;

typedef struct {
    TgsCovCacheKey key;
    TgsGradlutLutPix *pix;
    bool opaque;
    bool used;
} LutPixSlot;

static LutPixSlot g_lut_pix[GRADLUT_MAP_CAP];
static size_t g_lut_pix_len;

static bool key_eq(TgsCovCacheKey a, TgsCovCacheKey b)
{
    return a.hi == b.hi && a.lo == b.lo;
}

static size_t key_slot(TgsCovCacheKey key, size_t mask)
{
    return (size_t)gradlut_avalanche(key.lo ^ key.hi) & mask;
}

TgsGradlutLut *tgs_gradlut_lut_retain(TgsGradlutLut *lut)
{
    if (lut) lut->refs++;
    return lut;
}

void tgs_gradlut_lut_release(TgsGradlutLut *lut)
{
    if (!lut) return;
    if (lut->refs > 1) {
        lut->refs--;
        return;
    }
    if (lut->data) tgs_free(lut->data, lut->cap * sizeof(float[4]));
    tgs_free(lut, sizeof(TgsGradlutLut));
}

size_t tgs_gradlut_lut_len(const TgsGradlutLut *lut)
{
    return lut ? lut->len : 0;
}

const float *tgs_gradlut_lut_ptr(const TgsGradlutLut *lut)
{
    return lut && lut->data ? (const float *)lut->data : 0;
}

static TgsGradlutLut *luts_get(TgsCovCacheKey key)
{
    size_t i = key_slot(key, GRADLUT_MAP_CAP - 1);
    while (g_luts[i].used) {
        if (key_eq(g_luts[i].key, key)) return g_luts[i].lut;
        i = (i + 1) & (GRADLUT_MAP_CAP - 1);
    }
    return 0;
}

static void luts_insert(TgsCovCacheKey key, TgsGradlutLut *lut)
{
    size_t i = key_slot(key, GRADLUT_MAP_CAP - 1);
    while (g_luts[i].used) i = (i + 1) & (GRADLUT_MAP_CAP - 1);
    g_luts[i].used = true;
    g_luts[i].key = key;
    g_luts[i].lut = lut;
    g_luts_len++;
}

static void luts_drain(void)
{
    for (size_t i = 0; i < GRADLUT_MAP_CAP; i++) {
        if (!g_luts[i].used) continue;
        TgsGradlutLut *l = g_luts[i].lut;
        if (l->refs == 1) {
            GradlutF32Vec v;
            v.data = l->data;
            v.len = l->len;
            v.cap = l->cap;
            recycle_f32(v);
            tgs_free(l, sizeof(TgsGradlutLut));
        } else {
            tgs_gradlut_lut_release(l);
        }
        g_luts[i].used = false;
    }
    g_luts_len = 0;
}

TgsGradlutLut *tgs_gradlut_lut_of(const TgsGradlutGradStops *stops)
{
    TgsCovCacheKey key = tgs_gradlut_stops_key(stops);
    TgsGradlutLut *found = luts_get(key);
    if (found) return tgs_gradlut_lut_retain(found);
    if (g_luts_len >= GRADLUT_MAP_MAX) luts_drain();
    TgsGradlutLut *lut = (TgsGradlutLut *)tgs_malloc(sizeof(TgsGradlutLut));
    if (!lut) return 0;
    GradlutF32Vec v = build(stops);
    lut->refs = 1;
    lut->data = v.data;
    lut->len = v.len;
    lut->cap = v.cap;
    luts_insert(key, lut);
    return tgs_gradlut_lut_retain(lut);
}

static size_t lut_index_clamped(float v)
{
    if (v < 0.0f) v = 0.0f;
    if (v > 1.0f) v = 1.0f;
    v = v * (float)(LUT_SIZE - 1) + 0.5f;
    if (!(v > 0.0f)) return 0;
    if (v >= (float)(LUT_SIZE - 1)) return LUT_SIZE - 1;
    return (size_t)v;
}

size_t tgs_gradlut_lut_index(float t)
{
    return lut_index_clamped(t);
}

void tgs_gradlut_lut_at(const TgsGradlutLut *lut, float t, float out[4])
{
    size_t i = lut_index_clamped(t);
    out[0] = lut->data[i][0];
    out[1] = lut->data[i][1];
    out[2] = lut->data[i][2];
    out[3] = lut->data[i][3];
}

static uint32_t pack_u8(TgsGradlutRgbaF c)
{
    float ch[4] = {c.r, c.g, c.b, c.a};
    uint32_t v[4];
    for (size_t i = 0; i < 4; i++) {
        float x = ch[i] * 255.0f + 0.5f;
        if (!(x > 0.0f)) {
            v[i] = 0;
        } else if (x >= 255.0f) {
            v[i] = 255;
        } else {
            v[i] = (uint32_t)x;
        }
    }
    return v[0] | (v[1] << 8) | (v[2] << 16) | (v[3] << 24);
}

uint32_t tgs_gradlut_solid_col_u32(const TgsGradlutRgbaF *c)
{
    return pack_u8(*c);
}

static uint32_t u32_from_f32(float v)
{
    if (!(v > 0.0f)) return 0;
    if (v >= 4294967295.0f) return 0xFFFFFFFFu;
    return (uint32_t)v;
}

static void build_pix_scan(const TgsGradlutGradStops *stops, GradlutU32Vec *out)
{
    float scale = (float)(LUT_SIZE - 1);
    out->len = 0;
    for (size_t i = 0; i < LUT_SIZE; i++) {
        float t = (float)i / scale;
        float c[3];
        color_at(stops, t, c);
        float a = clampf(alpha_at(stops, t) * stops->alpha, 0.0f, 1.0f);
        uint32_t pa = u32_from_f32(a * 255.0f + 0.5f);
        uint32_t pr = u32_from_f32(clampf(c[0], 0.0f, 1.0f) * a * 255.0f + 0.5f);
        uint32_t pg = u32_from_f32(clampf(c[1], 0.0f, 1.0f) * a * 255.0f + 0.5f);
        uint32_t pb = u32_from_f32(clampf(c[2], 0.0f, 1.0f) * a * 255.0f + 0.5f);
        u32_push(out, pr | (pg << 8) | (pb << 16) | (pa << 24));
    }
}

#if defined(__wasm_simd128__)

#include <wasm_simd128.h>

typedef struct {
    float *ptr;
    size_t len;
    size_t cap;
} GradlutScratch;

static GradlutScratch g_scr_r;
static GradlutScratch g_scr_g;
static GradlutScratch g_scr_b;
static GradlutScratch g_scr_a;

static void scratch_resize(GradlutScratch *v, size_t n)
{
    if (!gradlut_grow((void **)&v->ptr, &v->cap, sizeof(float), n)) return;
    tgs_memset(v->ptr, 0, n * sizeof(float));
    v->len = n;
}

static v128_t clamp01v(v128_t x)
{
    v128_t zero = wasm_f32x4_splat(0.0f);
    v128_t one = wasm_f32x4_splat(1.0f);
    v128_t a = wasm_v128_bitselect(zero, x, wasm_f32x4_lt(x, zero));
    return wasm_v128_bitselect(one, a, wasm_f32x4_gt(a, one));
}

static void fill_col_const(float *sr, float *sg, float *sb, size_t lo, size_t hi, const float c[3])
{
    if (lo >= hi) return;
    v128_t r = wasm_f32x4_splat(c[0]);
    v128_t g = wasm_f32x4_splat(c[1]);
    v128_t b = wasm_f32x4_splat(c[2]);
    size_t vend = lo + (hi - lo) / 4 * 4;
    size_t i = lo;
    while (i < vend) {
        wasm_v128_store(sr + i, r);
        wasm_v128_store(sg + i, g);
        wasm_v128_store(sb + i, b);
        i += 4;
    }
    size_t j = vend;
    while (j < hi) {
        sr[j] = c[0];
        sg[j] = c[1];
        sb[j] = c[2];
        j++;
    }
}

static void fill_val_const(float *sa, size_t lo, size_t hi, float v)
{
    if (lo >= hi) return;
    v128_t vv = wasm_f32x4_splat(v);
    size_t vend = lo + (hi - lo) / 4 * 4;
    size_t i = lo;
    while (i < vend) {
        wasm_v128_store(sa + i, vv);
        i += 4;
    }
    size_t j = vend;
    while (j < hi) {
        sa[j] = v;
        j++;
    }
}

static void fill_grad_seg(const TgsGradlutColorStop *colors, size_t k, size_t lo, size_t hi, float *sr, float *sg, float *sb, float scale)
{
    if (lo >= hi) return;
    float p0[3] = {colors[k].rgb[0], colors[k].rgb[1], colors[k].rgb[2]};
    float p1[3] = {colors[k + 1].rgb[0], colors[k + 1].rgb[1], colors[k + 1].rgb[2]};
    float o0 = colors[k].offset;
    float o1 = colors[k + 1].offset;
    float d0 = p1[0] - p0[0];
    float d1 = p1[1] - p0[1];
    float d2 = p1[2] - p0[2];
    v128_t v0 = wasm_f32x4_splat(p0[0]);
    v128_t v1 = wasm_f32x4_splat(p0[1]);
    v128_t v2 = wasm_f32x4_splat(p0[2]);
    v128_t w0 = wasm_f32x4_splat(d0);
    v128_t w1 = wasm_f32x4_splat(d1);
    v128_t w2 = wasm_f32x4_splat(d2);
    v128_t oo = wasm_f32x4_splat(o0);
    v128_t dd = wasm_f32x4_splat(o1 - o0);
    v128_t zero = wasm_f32x4_splat(0.0f);
    v128_t one = wasm_f32x4_splat(1.0f);
    size_t vend = lo + (hi - lo) / 4 * 4;
    size_t i = lo;
    while (i < vend) {
        v128_t t = wasm_f32x4_make((float)i / scale, (float)(i + 1) / scale, (float)(i + 2) / scale, (float)(i + 3) / scale);
        v128_t f = wasm_f32x4_div(wasm_f32x4_sub(t, oo), dd);
        f = wasm_v128_bitselect(zero, f, wasm_f32x4_lt(f, zero));
        f = wasm_v128_bitselect(one, f, wasm_f32x4_gt(f, one));
        wasm_v128_store(sr + i, wasm_f32x4_add(v0, wasm_f32x4_mul(w0, f)));
        wasm_v128_store(sg + i, wasm_f32x4_add(v1, wasm_f32x4_mul(w1, f)));
        wasm_v128_store(sb + i, wasm_f32x4_add(v2, wasm_f32x4_mul(w2, f)));
        i += 4;
    }
    size_t j = vend;
    while (j < hi) {
        float t = (float)j / scale;
        float f = clampf((t - o0) / (o1 - o0), 0.0f, 1.0f);
        sr[j] = p0[0] + d0 * f;
        sg[j] = p0[1] + d1 * f;
        sb[j] = p0[2] + d2 * f;
        j++;
    }
}

static void fill_alpha_seg(const TgsGradlutAlphaStop *alphas, size_t k, size_t lo, size_t hi, float *sa, float scale)
{
    if (lo >= hi) return;
    float p0 = alphas[k].a;
    float p1 = alphas[k + 1].a;
    float o0 = alphas[k].offset;
    float o1 = alphas[k + 1].offset;
    float d = p1 - p0;
    v128_t v0 = wasm_f32x4_splat(p0);
    v128_t w0 = wasm_f32x4_splat(d);
    v128_t oo = wasm_f32x4_splat(o0);
    v128_t dd = wasm_f32x4_splat(o1 - o0);
    v128_t zero = wasm_f32x4_splat(0.0f);
    v128_t one = wasm_f32x4_splat(1.0f);
    size_t vend = lo + (hi - lo) / 4 * 4;
    size_t i = lo;
    while (i < vend) {
        v128_t t = wasm_f32x4_make((float)i / scale, (float)(i + 1) / scale, (float)(i + 2) / scale, (float)(i + 3) / scale);
        v128_t f = wasm_f32x4_div(wasm_f32x4_sub(t, oo), dd);
        f = wasm_v128_bitselect(zero, f, wasm_f32x4_lt(f, zero));
        f = wasm_v128_bitselect(one, f, wasm_f32x4_gt(f, one));
        wasm_v128_store(sa + i, wasm_f32x4_add(v0, wasm_f32x4_mul(w0, f)));
        i += 4;
    }
    size_t j = vend;
    while (j < hi) {
        float t = (float)j / scale;
        float f = clampf((t - o0) / (o1 - o0), 0.0f, 1.0f);
        sa[j] = p0 + d * f;
        j++;
    }
}

static void build_pix_merge(const TgsGradlutGradStops *stops, GradlutU32Vec *out)
{
    const TgsGradlutColorStop *colors = stops->colors;
    const TgsGradlutAlphaStop *alphas = stops->alphas;
    size_t n = stops->colors_len;
    size_t m = stops->alphas_len;
    float scale = (float)(LUT_SIZE - 1);
    if (n == 0 || m == 0) {
        build_pix_scan(stops, out);
        return;
    }
    out->len = 0;
    if (!gradlut_grow((void **)&out->data, &out->cap, sizeof(uint32_t), LUT_SIZE)) return;
    tgs_memset(out->data, 0, LUT_SIZE * sizeof(uint32_t));
    out->len = LUT_SIZE;
    size_t *cb = (size_t *)tgs_malloc(n * sizeof(size_t));
    size_t *ab = (size_t *)tgs_malloc(m * sizeof(size_t));
    if (!cb || !ab) {
        if (cb) tgs_free(cb, n * sizeof(size_t));
        if (ab) tgs_free(ab, m * sizeof(size_t));
        return;
    }
    for (size_t k = 0; k < n; k++) {
        float o = colors[k].offset;
        size_t i = k > 0 ? cb[k - 1] : 0;
        while (i < LUT_SIZE && ((float)i / scale) <= o) i++;
        cb[k] = i;
    }
    size_t g2c;
    {
        float o = colors[n - 1].offset;
        size_t i = 0;
        while (i < LUT_SIZE && ((float)i / scale) < o) i++;
        g2c = i;
    }
    for (size_t k = 0; k < m; k++) {
        float o = alphas[k].offset;
        size_t i = k > 0 ? ab[k - 1] : 0;
        while (i < LUT_SIZE && ((float)i / scale) <= o) i++;
        ab[k] = i;
    }
    scratch_resize(&g_scr_r, LUT_SIZE);
    scratch_resize(&g_scr_g, LUT_SIZE);
    scratch_resize(&g_scr_b, LUT_SIZE);
    scratch_resize(&g_scr_a, LUT_SIZE);
    float *sr = g_scr_r.ptr;
    float *sg = g_scr_g.ptr;
    float *sb = g_scr_b.ptr;
    float *sa = g_scr_a.ptr;
    fill_col_const(sr, sg, sb, 0, cb[0], colors[0].rgb);
    for (size_t k = 0; k + 1 < n; k++) {
        size_t lo = cb[k];
        size_t hi = k == n - 2 ? g2c : (cb[k + 1] < g2c ? cb[k + 1] : g2c);
        fill_grad_seg(colors, k, lo, hi, sr, sg, sb, scale);
    }
    size_t clamp_lo = g2c > cb[0] ? g2c : cb[0];
    fill_col_const(sr, sg, sb, clamp_lo, LUT_SIZE, colors[n - 1].rgb);
    fill_val_const(sa, 0, ab[0], alphas[0].a);
    for (size_t k = 0; k + 1 < m; k++) {
        size_t lo = ab[k];
        size_t hi = k == m - 2 ? ab[m - 1] : (ab[k + 1] < ab[m - 1] ? ab[k + 1] : ab[m - 1]);
        fill_alpha_seg(alphas, k, lo, hi, sa, scale);
    }
    fill_val_const(sa, ab[m - 1], LUT_SIZE, alphas[m - 1].a);
    v128_t salpha = wasm_f32x4_splat(stops->alpha);
    v128_t zero4 = wasm_f32x4_splat(0.0f);
    v128_t one4 = wasm_f32x4_splat(1.0f);
    v128_t half4 = wasm_f32x4_splat(0.5f);
    v128_t c255 = wasm_f32x4_splat(255.0f);
    size_t i = 0;
    while (i < LUT_SIZE) {
        v128_t r = wasm_v128_load(sr + i);
        v128_t g = wasm_v128_load(sg + i);
        v128_t b = wasm_v128_load(sb + i);
        v128_t av = wasm_v128_load(sa + i);
        v128_t a1 = wasm_f32x4_mul(av, salpha);
        v128_t a2 = wasm_v128_bitselect(zero4, a1, wasm_f32x4_lt(a1, zero4));
        v128_t a = wasm_v128_bitselect(one4, a2, wasm_f32x4_gt(a2, one4));
        v128_t pa = wasm_f32x4_add(wasm_f32x4_mul(a, c255), half4);
        v128_t rc = clamp01v(r);
        v128_t gc = clamp01v(g);
        v128_t bc = clamp01v(b);
        v128_t pr = wasm_f32x4_add(wasm_f32x4_mul(wasm_f32x4_mul(rc, a), c255), half4);
        v128_t pg = wasm_f32x4_add(wasm_f32x4_mul(wasm_f32x4_mul(gc, a), c255), half4);
        v128_t pb = wasm_f32x4_add(wasm_f32x4_mul(wasm_f32x4_mul(bc, a), c255), half4);
        v128_t pi = wasm_i32x4_trunc_sat_f32x4(pr);
        v128_t gi = wasm_i32x4_trunc_sat_f32x4(pg);
        v128_t bi = wasm_i32x4_trunc_sat_f32x4(pb);
        v128_t ai = wasm_i32x4_trunc_sat_f32x4(pa);
        v128_t px = wasm_v128_or(wasm_v128_or(pi, wasm_i32x4_shl(gi, 8)), wasm_v128_or(wasm_i32x4_shl(bi, 16), wasm_i32x4_shl(ai, 24)));
        wasm_v128_store(out->data + i, px);
        i += 4;
    }
    tgs_free(cb, n * sizeof(size_t));
    tgs_free(ab, m * sizeof(size_t));
}

#else

static void build_pix_merge(const TgsGradlutGradStops *stops, GradlutU32Vec *out)
{
    float scale = (float)(LUT_SIZE - 1);
    const TgsGradlutColorStop *colors = stops->colors;
    const TgsGradlutAlphaStop *alphas = stops->alphas;
    size_t n = stops->colors_len;
    size_t m = stops->alphas_len;
    size_t ci = 0;
    size_t ai = 0;
    out->len = 0;
    for (size_t i = 0; i < LUT_SIZE; i++) {
        float t = (float)i / scale;
        float c[3];
        if (n == 0) {
            c[0] = 1.0f;
            c[1] = 1.0f;
            c[2] = 1.0f;
        } else if (t <= colors[0].offset) {
            c[0] = colors[0].rgb[0];
            c[1] = colors[0].rgb[1];
            c[2] = colors[0].rgb[2];
        } else if (t >= colors[n - 1].offset) {
            c[0] = colors[n - 1].rgb[0];
            c[1] = colors[n - 1].rgb[1];
            c[2] = colors[n - 1].rgb[2];
        } else {
            while (ci + 2 < n && t > colors[ci + 1].offset) ci++;
            TgsGradlutColorStop p0 = colors[ci];
            TgsGradlutColorStop p1 = colors[ci + 1];
            float f = p1.offset > p0.offset ? clampf((t - p0.offset) / (p1.offset - p0.offset), 0.0f, 1.0f) : 1.0f;
            c[0] = p0.rgb[0] + (p1.rgb[0] - p0.rgb[0]) * f;
            c[1] = p0.rgb[1] + (p1.rgb[1] - p0.rgb[1]) * f;
            c[2] = p0.rgb[2] + (p1.rgb[2] - p0.rgb[2]) * f;
        }
        float a;
        if (m == 0) {
            a = 1.0f;
        } else if (t <= alphas[0].offset) {
            a = alphas[0].a;
        } else if (t > alphas[m - 1].offset) {
            a = alphas[m - 1].a;
        } else {
            while (ai + 2 < m && t > alphas[ai + 1].offset) ai++;
            TgsGradlutAlphaStop p0 = alphas[ai];
            TgsGradlutAlphaStop p1 = alphas[ai + 1];
            float f = p1.offset > p0.offset ? clampf((t - p0.offset) / (p1.offset - p0.offset), 0.0f, 1.0f) : 1.0f;
            a = p0.a + (p1.a - p0.a) * f;
        }
        a = clampf(a * stops->alpha, 0.0f, 1.0f);
        uint32_t pa = u32_from_f32(a * 255.0f + 0.5f);
        uint32_t pr = u32_from_f32(clampf(c[0], 0.0f, 1.0f) * a * 255.0f + 0.5f);
        uint32_t pg = u32_from_f32(clampf(c[1], 0.0f, 1.0f) * a * 255.0f + 0.5f);
        uint32_t pb = u32_from_f32(clampf(c[2], 0.0f, 1.0f) * a * 255.0f + 0.5f);
        u32_push(out, pr | (pg << 8) | (pb << 16) | (pa << 24));
    }
}

#endif

static GradlutU32Vec build_pix(const TgsGradlutGradStops *stops)
{
    TgsProfAprobeGuard g = tgs_prof_aprobe_enter(TGS_PROF_APROBE_LUT);
    GradlutU32Vec out = take_pooled_u32();
    if (colors_sorted(stops) && alphas_sorted(stops)) {
        build_pix_merge(stops, &out);
    } else {
        build_pix_scan(stops, &out);
    }
    tgs_prof_aprobe_guard_drop(g);
    return out;
}

TgsGradlutLutPix *tgs_gradlut_lut_pix_retain(TgsGradlutLutPix *pix)
{
    if (pix) pix->refs++;
    return pix;
}

void tgs_gradlut_lut_pix_release(TgsGradlutLutPix *pix)
{
    if (!pix) return;
    if (pix->refs > 1) {
        pix->refs--;
        return;
    }
    if (pix->data) tgs_free(pix->data, pix->cap * sizeof(uint32_t));
    tgs_free(pix, sizeof(TgsGradlutLutPix));
}

size_t tgs_gradlut_lut_pix_len(const TgsGradlutLutPix *pix)
{
    return pix ? pix->len : 0;
}

const uint32_t *tgs_gradlut_lut_pix_data(const TgsGradlutLutPix *pix)
{
    return pix ? pix->data : 0;
}

static TgsGradlutLutPix *lut_pix_get(TgsCovCacheKey key, bool *opaque)
{
    size_t i = key_slot(key, GRADLUT_MAP_CAP - 1);
    while (g_lut_pix[i].used) {
        if (key_eq(g_lut_pix[i].key, key)) {
            if (opaque) *opaque = g_lut_pix[i].opaque;
            return g_lut_pix[i].pix;
        }
        i = (i + 1) & (GRADLUT_MAP_CAP - 1);
    }
    return 0;
}

static void lut_pix_insert(TgsCovCacheKey key, TgsGradlutLutPix *pix, bool opaque)
{
    size_t i = key_slot(key, GRADLUT_MAP_CAP - 1);
    while (g_lut_pix[i].used) i = (i + 1) & (GRADLUT_MAP_CAP - 1);
    g_lut_pix[i].used = true;
    g_lut_pix[i].key = key;
    g_lut_pix[i].pix = pix;
    g_lut_pix[i].opaque = opaque;
    g_lut_pix_len++;
}

static void lut_pix_drain(void)
{
    for (size_t i = 0; i < GRADLUT_MAP_CAP; i++) {
        if (!g_lut_pix[i].used) continue;
        TgsGradlutLutPix *p = g_lut_pix[i].pix;
        if (p->refs == 1) {
            GradlutU32Vec v;
            v.data = p->data;
            v.len = p->len;
            v.cap = p->cap;
            recycle_u32(v);
            tgs_free(p, sizeof(TgsGradlutLutPix));
        } else {
            tgs_gradlut_lut_pix_release(p);
        }
        g_lut_pix[i].used = false;
    }
    g_lut_pix_len = 0;
}

TgsGradlutLutPix *tgs_gradlut_lut_pix_and_opaque(const TgsGradlutGradStops *stops, bool *opaque)
{
    TgsCovCacheKey key = tgs_gradlut_stops_key(stops);
    bool o = false;
    TgsGradlutLutPix *found = lut_pix_get(key, &o);
    if (found) {
        if (opaque) *opaque = o;
        return tgs_gradlut_lut_pix_retain(found);
    }
    if (g_lut_pix_len >= GRADLUT_MAP_MAX) lut_pix_drain();
    TgsGradlutLutPix *pix = (TgsGradlutLutPix *)tgs_malloc(sizeof(TgsGradlutLutPix));
    if (!pix) {
        if (opaque) *opaque = false;
        return 0;
    }
    GradlutU32Vec v = build_pix(stops);
    pix->refs = 1;
    pix->data = v.data;
    pix->len = v.len;
    pix->cap = v.cap;
    bool all_opaque = true;
    for (size_t i = 0; i < pix->len; i++) {
        if ((pix->data[i] >> 24) != 255) {
            all_opaque = false;
            break;
        }
    }
    lut_pix_insert(key, pix, all_opaque);
    if (opaque) *opaque = all_opaque;
    return tgs_gradlut_lut_pix_retain(pix);
}

TgsGradlutLutPix *tgs_gradlut_lut_pix_of(const TgsGradlutGradStops *stops)
{
    return tgs_gradlut_lut_pix_and_opaque(stops, 0);
}
