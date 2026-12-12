#include "tgs_paint_simd.h"

static uint32_t tgs_paint_simd_load_u32le(const uint8_t *p)
{
#if defined(__wasm__)
    uint32_t v;
    tgs_memcpy(&v, p, sizeof v);
    return v;
#else
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
#endif
}

static void tgs_paint_simd_store_u32le(uint8_t *p, uint32_t v)
{
#if defined(__wasm__)
    tgs_memcpy(p, &v, sizeof v);
#else
    p[0] = (uint8_t)v;
    p[1] = (uint8_t)(v >> 8);
    p[2] = (uint8_t)(v >> 16);
    p[3] = (uint8_t)(v >> 24);
#endif
}

static uint32_t tgs_paint_simd_div255_s(uint32_t x)
{
    return (x + 1u + (x >> 8)) >> 8;
}

static uint32_t tgs_paint_simd_min255(uint32_t v)
{
    return v > 255u ? 255u : v;
}

static float tgs_paint_simd_clamp01(float v)
{
    if (v < 0.0f) return 0.0f;
    if (v > 1.0f) return 1.0f;
    return v;
}

static uint8_t tgs_paint_simd_byte(float v)
{
    float x = v * 255.0f + 0.5f;
    if (!(x > 0.0f)) return 0;
    if (x >= 255.0f) return 255;
    return (uint8_t)x;
}

static uint8_t tgs_paint_simd_round_u8(double v)
{
    if (!(v > 0.0)) return 0;
    if (v >= 255.0) return 255;
    double fl = (double)(uint64_t)v;
    double frac = v - fl;
    uint32_t r = (uint32_t)fl + (frac >= 0.5 ? 1u : 0u);
    return (uint8_t)(r > 255u ? 255u : r);
}

void tgs_paint_simd_over_prem_px(uint8_t *q, uint32_t prem, uint32_t inv)
{
    uint32_t x = tgs_paint_simd_load_u32le(q);
    uint32_t lo = ((x & 0x00FF00FFu) * inv) >> 8 & 0x00FF00FFu;
    uint32_t hi = (((x >> 8) & 0x00FF00FFu) * inv) >> 8 & 0x00FF00FFu;
    tgs_paint_simd_store_u32le(q, prem + (lo | (hi << 8)));
}

#ifdef __wasm_simd128__

#include <wasm_simd128.h>

static const uint8_t tgs_paint_simd_sel_r[16] = {0, 4, 8, 12, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255};
static const uint8_t tgs_paint_simd_sel_g[16] = {1, 5, 9, 13, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255};
static const uint8_t tgs_paint_simd_sel_b[16] = {2, 6, 10, 14, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255};
static const uint8_t tgs_paint_simd_sel_a[16] = {3, 7, 11, 15, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255};
static const uint8_t tgs_paint_simd_sel_trans[16] = {0, 4, 8, 12, 1, 5, 9, 13, 2, 6, 10, 14, 3, 7, 11, 15};
static const uint8_t tgs_paint_simd_sel_arep[16] = {3, 3, 3, 3, 7, 7, 7, 7, 11, 11, 11, 11, 15, 15, 15, 15};
static const uint8_t tgs_paint_simd_sel_rep4[16] = {0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3};
static const uint8_t tgs_paint_simd_sel_dup[16] = {0, 0, 0, 0, 4, 4, 4, 4, 8, 8, 8, 8, 12, 12, 12, 12};

static v128_t tgs_paint_simd_div255(v128_t x, v128_t one)
{
    return wasm_u16x8_shr(wasm_i16x8_add(x, wasm_i16x8_add(one, wasm_u16x8_shr(x, 8))), 8);
}

static uint16_t tgs_paint_simd_op16(double op)
{
    double v = op * 255.0 + 0.5;
    if (!(v > 0.0)) return 0;
    if (v >= 65535.0) return 65535;
    return (uint16_t)v;
}

static v128_t tgs_paint_simd_gather4(v128_t idx, const uint32_t *lut)
{
    return wasm_u32x4_make(
        lut[wasm_u32x4_extract_lane(idx, 0)],
        lut[wasm_u32x4_extract_lane(idx, 1)],
        lut[wasm_u32x4_extract_lane(idx, 2)],
        lut[wasm_u32x4_extract_lane(idx, 3)]);
}

static void tgs_paint_simd_store_prem(uint8_t *data, uint32_t prem, size_t n)
{
    v128_t full = wasm_u32x4_splat(prem);
    size_t nvec = n & ~(size_t)3;
    size_t p = 0;
    for (; p < nvec; p += 4) wasm_v128_store(data + p * 4, full);
    for (; p < n; p++) tgs_paint_simd_store_u32le(data + p * 4, prem);
}

static v128_t tgs_paint_simd_cov_blend4(v128_t pv, v128_t d, uint32_t cov4, v128_t sel_dup, v128_t sel_arep, v128_t one16, v128_t m127, v128_t m256)
{
    v128_t s_lo;
    v128_t s_hi;
    v128_t s8;
    if (cov4 == 0xFFFFFFFFu) {
        s_lo = wasm_u16x8_extend_low_u8x16(pv);
        s_hi = wasm_u16x8_extend_high_u8x16(pv);
        s8 = pv;
    } else {
        v128_t cvv = wasm_u32x4_make(cov4 & 0xffu, (cov4 >> 8) & 0xffu, (cov4 >> 16) & 0xffu, (cov4 >> 24) & 0xffu);
        v128_t cvb = wasm_i8x16_swizzle(cvv, sel_dup);
        v128_t cv_lo = wasm_u16x8_extend_low_u8x16(cvb);
        v128_t cv_hi = wasm_u16x8_extend_high_u8x16(cvb);
        s_lo = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(wasm_u16x8_extend_low_u8x16(pv), cv_lo), m127), one16);
        s_hi = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(wasm_u16x8_extend_high_u8x16(pv), cv_hi), m127), one16);
        s8 = wasm_u8x16_narrow_i16x8(s_lo, s_hi);
    }
    v128_t arep = wasm_i8x16_swizzle(s8, sel_arep);
    v128_t inv_lo = wasm_i16x8_sub(m256, wasm_u16x8_extend_low_u8x16(arep));
    v128_t inv_hi = wasm_i16x8_sub(m256, wasm_u16x8_extend_high_u8x16(arep));
    v128_t dl = wasm_u16x8_extend_low_u8x16(d);
    v128_t dh = wasm_u16x8_extend_high_u8x16(d);
    v128_t o_lo = wasm_i16x8_add(s_lo, wasm_u16x8_shr(wasm_i16x8_mul(dl, inv_lo), 8));
    v128_t o_hi = wasm_i16x8_add(s_hi, wasm_u16x8_shr(wasm_i16x8_mul(dh, inv_hi), 8));
    return wasm_u8x16_narrow_i16x8(o_lo, o_hi);
}

void tgs_paint_simd_paint_solid_row(uint8_t *data, const float *cov, float cr, float cg, float cb, float ca, size_t n)
{
    if (n == 0) return;
    v128_t sel_r = wasm_v128_load(tgs_paint_simd_sel_r);
    v128_t sel_g = wasm_v128_load(tgs_paint_simd_sel_g);
    v128_t sel_b = wasm_v128_load(tgs_paint_simd_sel_b);
    v128_t sel_a = wasm_v128_load(tgs_paint_simd_sel_a);
    v128_t sel_trans = wasm_v128_load(tgs_paint_simd_sel_trans);
    v128_t crv = wasm_f32x4_splat(cr);
    v128_t cgv = wasm_f32x4_splat(cg);
    v128_t cbv = wasm_f32x4_splat(cb);
    v128_t cav = wasm_f32x4_splat(ca);
    v128_t v0 = wasm_f32x4_splat(0.0f);
    v128_t v1 = wasm_f32x4_splat(1.0f);
    v128_t v255 = wasm_f32x4_splat(255.0f);
    v128_t vhalf = wasm_f32x4_splat(0.5f);
    size_t nvec = n & ~(size_t)3;
    size_t p = 0;
    for (; p < nvec; p += 4) {
        v128_t a_vec = wasm_f32x4_min(wasm_f32x4_max(wasm_v128_load(cov + p), v0), v1);
        v128_t sa = wasm_f32x4_min(wasm_f32x4_max(wasm_f32x4_mul(cav, a_vec), v0), v1);
        if (wasm_i32x4_all_true(wasm_f32x4_eq(sa, v0))) continue;
        v128_t inv = wasm_f32x4_sub(v1, sa);
        v128_t raw = wasm_v128_load(data + p * 4);
        v128_t r_u8 = wasm_i8x16_swizzle(raw, sel_r);
        v128_t g_u8 = wasm_i8x16_swizzle(raw, sel_g);
        v128_t b_u8 = wasm_i8x16_swizzle(raw, sel_b);
        v128_t a_u8 = wasm_i8x16_swizzle(raw, sel_a);
        v128_t d_r = wasm_f32x4_div(wasm_f32x4_convert_u32x4(wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(r_u8))), v255);
        v128_t d_g = wasm_f32x4_div(wasm_f32x4_convert_u32x4(wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(g_u8))), v255);
        v128_t d_b = wasm_f32x4_div(wasm_f32x4_convert_u32x4(wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(b_u8))), v255);
        v128_t d_a = wasm_f32x4_div(wasm_f32x4_convert_u32x4(wasm_u32x4_extend_low_u16x8(wasm_u16x8_extend_low_u8x16(a_u8))), v255);
        v128_t r_r = wasm_f32x4_add(wasm_f32x4_mul(crv, sa), wasm_f32x4_mul(d_r, inv));
        v128_t r_g = wasm_f32x4_add(wasm_f32x4_mul(cgv, sa), wasm_f32x4_mul(d_g, inv));
        v128_t r_b = wasm_f32x4_add(wasm_f32x4_mul(cbv, sa), wasm_f32x4_mul(d_b, inv));
        v128_t r_a = wasm_f32x4_add(sa, wasm_f32x4_mul(d_a, inv));
        v128_t q_r = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_floor(wasm_f32x4_add(wasm_f32x4_mul(r_r, v255), vhalf)));
        v128_t q_g = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_floor(wasm_f32x4_add(wasm_f32x4_mul(r_g, v255), vhalf)));
        v128_t q_b = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_floor(wasm_f32x4_add(wasm_f32x4_mul(r_b, v255), vhalf)));
        v128_t q_a = wasm_i32x4_trunc_sat_f32x4(wasm_f32x4_floor(wasm_f32x4_add(wasm_f32x4_mul(r_a, v255), vhalf)));
        v128_t rg = wasm_i16x8_narrow_i32x4(q_r, q_g);
        v128_t ba = wasm_i16x8_narrow_i32x4(q_b, q_a);
        v128_t bytes = wasm_u8x16_narrow_i16x8(rg, ba);
        v128_t packed = wasm_i8x16_swizzle(bytes, sel_trans);
        wasm_v128_store(data + p * 4, packed);
    }
    for (size_t i = nvec; i < n; i++) {
        float a_cov = cov[i];
        float a = tgs_paint_simd_clamp01(a_cov);
        float sa = tgs_paint_simd_clamp01(ca * a);
        if (sa <= 0.0f) continue;
        float inv = 1.0f - sa;
        uint8_t *idx = data + i * 4;
        float d0 = (float)idx[0] / 255.0f;
        float d1 = (float)idx[1] / 255.0f;
        float d2 = (float)idx[2] / 255.0f;
        float d3 = (float)idx[3] / 255.0f;
        idx[0] = tgs_paint_simd_byte(cr * sa + d0 * inv);
        idx[1] = tgs_paint_simd_byte(cg * sa + d1 * inv);
        idx[2] = tgs_paint_simd_byte(cb * sa + d2 * inv);
        idx[3] = tgs_paint_simd_byte(sa + d3 * inv);
    }
}

void tgs_paint_simd_blit_srover(const uint8_t *s, uint8_t *d, size_t n, double op, bool full)
{
    if (n == 0) return;
    v128_t arep_pat = wasm_v128_load(tgs_paint_simd_sel_arep);
    v128_t zero8 = wasm_i8x16_splat(0);
    v128_t m255_8 = wasm_i8x16_splat(-1);
    v128_t one16 = wasm_u16x8_splat(1);
    v128_t m127 = wasm_u16x8_splat(127);
    v128_t m256 = wasm_u16x8_splat(256);
    v128_t op16 = wasm_u16x8_splat(tgs_paint_simd_op16(op));
    float op32 = (float)op;
    size_t nvec = n & ~(size_t)15;
    size_t p = 0;
    for (; p < nvec; p += 16) {
        v128_t s16 = wasm_v128_load(s + p);
        v128_t d16 = wasm_v128_load(d + p);
        v128_t arep = wasm_i8x16_swizzle(s16, arep_pat);
        v128_t z8 = wasm_i8x16_eq(arep, zero8);
        if (wasm_i8x16_all_true(z8)) continue;
        if (full && wasm_i8x16_all_true(wasm_i8x16_eq(arep, m255_8))) {
            wasm_v128_store(d + p, s16);
            continue;
        }
        v128_t by8;
        if (full) {
            by8 = s16;
        } else {
            v128_t s_lo = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(wasm_u16x8_extend_low_u8x16(s16), op16), m127), one16);
            v128_t s_hi = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(wasm_u16x8_extend_high_u8x16(s16), op16), m127), one16);
            by8 = wasm_u8x16_narrow_i16x8(s_lo, s_hi);
        }
        v128_t brep = wasm_i8x16_swizzle(by8, arep_pat);
        v128_t inv_lo = wasm_i16x8_sub(m256, wasm_u16x8_extend_low_u8x16(brep));
        v128_t inv_hi = wasm_i16x8_sub(m256, wasm_u16x8_extend_high_u8x16(brep));
        v128_t d_lo = wasm_u16x8_extend_low_u8x16(d16);
        v128_t d_hi = wasm_u16x8_extend_high_u8x16(d16);
        v128_t o_lo = wasm_i16x8_add(wasm_u16x8_extend_low_u8x16(by8), wasm_u16x8_shr(wasm_i16x8_mul(d_lo, inv_lo), 8));
        v128_t o_hi = wasm_i16x8_add(wasm_u16x8_extend_high_u8x16(by8), wasm_u16x8_shr(wasm_i16x8_mul(d_hi, inv_hi), 8));
        v128_t out8 = wasm_u8x16_narrow_i16x8(o_lo, o_hi);
        wasm_v128_store(d + p, wasm_v128_bitselect(d16, out8, z8));
    }
    if (full) {
        for (size_t i = nvec; i + 4 <= n; i += 4) {
            float sa = (float)s[i + 3] / 255.0f;
            if (sa <= 0.0f) continue;
            sa *= op32;
            double inv = 1.0 - (double)sa;
            d[i] = tgs_paint_simd_round_u8((double)s[i] + (double)d[i] * inv);
            d[i + 1] = tgs_paint_simd_round_u8((double)s[i + 1] + (double)d[i + 1] * inv);
            d[i + 2] = tgs_paint_simd_round_u8((double)s[i + 2] + (double)d[i + 2] * inv);
            d[i + 3] = tgs_paint_simd_round_u8((double)s[i + 3] + (double)d[i + 3] * inv);
        }
    } else {
        for (size_t i = nvec; i + 4 <= n; i += 4) {
            float sa = (float)s[i + 3] / 255.0f;
            if (sa <= 0.0f) continue;
            sa *= op32;
            double inv = 1.0 - (double)sa;
            d[i] = tgs_paint_simd_round_u8((double)s[i] * op + (double)d[i] * inv);
            d[i + 1] = tgs_paint_simd_round_u8((double)s[i + 1] * op + (double)d[i + 1] * inv);
            d[i + 2] = tgs_paint_simd_round_u8((double)s[i + 2] * op + (double)d[i + 2] * inv);
            d[i + 3] = tgs_paint_simd_round_u8((double)sa * 255.0 + (double)d[i + 3] * inv);
        }
    }
}

void tgs_paint_simd_blit_dest_in_u8(const uint8_t *f, uint8_t *d, size_t n)
{
    if (n == 0) return;
    v128_t sel_rep = wasm_v128_load(tgs_paint_simd_sel_rep4);
    v128_t one16 = wasm_u16x8_splat(1);
    v128_t m127 = wasm_u16x8_splat(127);
    v128_t m255 = wasm_u16x8_splat(255);
    size_t nvec = n & ~(size_t)15;
    size_t p = 0;
    for (; p < nvec; p += 16) {
        v128_t fzero = wasm_v128_load32_zero(f + (p >> 2));
        v128_t farep = wasm_i8x16_swizzle(fzero, sel_rep);
        v128_t f_lo = wasm_u16x8_extend_low_u8x16(farep);
        v128_t f_hi = wasm_u16x8_extend_high_u8x16(farep);
        if (wasm_i16x8_all_true(wasm_i16x8_eq(f_lo, m255)) && wasm_i16x8_all_true(wasm_i16x8_eq(f_hi, m255))) continue;
        v128_t d16 = wasm_v128_load(d + p);
        v128_t dl = wasm_u16x8_extend_low_u8x16(d16);
        v128_t dh = wasm_u16x8_extend_high_u8x16(d16);
        v128_t o_lo = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(dl, f_lo), m127), one16);
        v128_t o_hi = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(dh, f_hi), m127), one16);
        wasm_v128_store(d + p, wasm_u8x16_narrow_i16x8(o_lo, o_hi));
    }
    for (size_t i = nvec; i + 4 <= n; i += 4) {
        uint32_t fa = f[i >> 2];
        if (fa == 255) continue;
        for (size_t c = 0; c < 4; c++) {
            uint32_t v = d[i + c];
            d[i + c] = (uint8_t)tgs_paint_simd_min255((v * fa + 127) / 255);
        }
    }
}

void tgs_paint_simd_blit_dest_in(const uint8_t *s, uint8_t *d, size_t n)
{
    if (n == 0) return;
    v128_t sel_arep = wasm_v128_load(tgs_paint_simd_sel_arep);
    v128_t one16 = wasm_u16x8_splat(1);
    v128_t m127 = wasm_u16x8_splat(127);
    v128_t m255 = wasm_u16x8_splat(255);
    size_t nvec = n & ~(size_t)15;
    size_t p = 0;
    for (; p < nvec; p += 16) {
        v128_t s16 = wasm_v128_load(s + p);
        v128_t d16 = wasm_v128_load(d + p);
        v128_t arep = wasm_i8x16_swizzle(s16, sel_arep);
        v128_t f_lo = wasm_u16x8_extend_low_u8x16(arep);
        v128_t f_hi = wasm_u16x8_extend_high_u8x16(arep);
        if (wasm_i16x8_all_true(wasm_i16x8_eq(f_lo, m255)) && wasm_i16x8_all_true(wasm_i16x8_eq(f_hi, m255))) continue;
        v128_t dl = wasm_u16x8_extend_low_u8x16(d16);
        v128_t dh = wasm_u16x8_extend_high_u8x16(d16);
        v128_t o_lo = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(dl, f_lo), m127), one16);
        v128_t o_hi = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(dh, f_hi), m127), one16);
        wasm_v128_store(d + p, wasm_u8x16_narrow_i16x8(o_lo, o_hi));
    }
    for (size_t i = nvec; i + 4 <= n; i += 4) {
        uint32_t sa = s[i + 3];
        if (sa == 255) continue;
        for (size_t c = 0; c < 4; c++) {
            uint32_t dv = d[i + c];
            d[i + c] = (uint8_t)tgs_paint_simd_min255((dv * sa + 127) / 255);
        }
    }
}

void tgs_paint_simd_blit_dest_out(const uint8_t *s, uint8_t *d, size_t n)
{
    if (n == 0) return;
    v128_t sel_arep = wasm_v128_load(tgs_paint_simd_sel_arep);
    v128_t one16 = wasm_u16x8_splat(1);
    v128_t m127 = wasm_u16x8_splat(127);
    v128_t m255 = wasm_u16x8_splat(255);
    size_t nvec = n & ~(size_t)15;
    size_t p = 0;
    for (; p < nvec; p += 16) {
        v128_t s16 = wasm_v128_load(s + p);
        v128_t d16 = wasm_v128_load(d + p);
        v128_t arep = wasm_i8x16_swizzle(s16, sel_arep);
        v128_t f_lo = wasm_i16x8_sub(m255, wasm_u16x8_extend_low_u8x16(arep));
        v128_t f_hi = wasm_i16x8_sub(m255, wasm_u16x8_extend_high_u8x16(arep));
        if (wasm_i16x8_all_true(wasm_i16x8_eq(f_lo, m255)) && wasm_i16x8_all_true(wasm_i16x8_eq(f_hi, m255))) continue;
        v128_t dl = wasm_u16x8_extend_low_u8x16(d16);
        v128_t dh = wasm_u16x8_extend_high_u8x16(d16);
        v128_t o_lo = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(dl, f_lo), m127), one16);
        v128_t o_hi = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(dh, f_hi), m127), one16);
        wasm_v128_store(d + p, wasm_u8x16_narrow_i16x8(o_lo, o_hi));
    }
    for (size_t i = nvec; i + 4 <= n; i += 4) {
        float sa = (float)s[i + 3] / 255.0f;
        float inv = 1.0f - sa;
        float dv[4];
        dv[0] = (float)d[i] / 255.0f;
        dv[1] = (float)d[i + 1] / 255.0f;
        dv[2] = (float)d[i + 2] / 255.0f;
        dv[3] = (float)d[i + 3] / 255.0f;
        d[i] = (uint8_t)tgs_paint_simd_round_u8((double)(dv[0] * inv * 255.0f));
        d[i + 1] = (uint8_t)tgs_paint_simd_round_u8((double)(dv[1] * inv * 255.0f));
        d[i + 2] = (uint8_t)tgs_paint_simd_round_u8((double)(dv[2] * inv * 255.0f));
        d[i + 3] = (uint8_t)tgs_paint_simd_round_u8((double)(dv[3] * inv * 255.0f));
    }
}

void tgs_paint_simd_grad_lut_fill(uint8_t *data, float t0, float dt, size_t n, const uint32_t *lut, uint32_t *out)
{
    v128_t t0v = wasm_f32x4_splat(t0);
    v128_t dtv = wasm_f32x4_splat(dt);
    v128_t zero = wasm_f32x4_splat(0.0f);
    v128_t one_f = wasm_f32x4_splat(1.0f);
    v128_t half_f = wasm_f32x4_splat(0.5f);
    v128_t f255 = wasm_f32x4_splat(1023.0f);
    v128_t four = wasm_f32x4_splat(4.0f);
    v128_t kf = wasm_f32x4_make(0.0f, 1.0f, 2.0f, 3.0f);
    size_t nvec = n & ~(size_t)3;
    size_t p = 0;
    for (; p < nvec; p += 4) {
        v128_t t = wasm_f32x4_add(t0v, wasm_f32x4_mul(kf, dtv));
        v128_t tc = wasm_f32x4_min(wasm_f32x4_max(t, zero), one_f);
        v128_t idx = wasm_u32x4_trunc_sat_f32x4(wasm_f32x4_add(wasm_f32x4_mul(tc, f255), half_f));
        v128_t pv = tgs_paint_simd_gather4(idx, lut);
        wasm_v128_store(data + p * 4, pv);
        if (out) wasm_v128_store(out + p, pv);
        kf = wasm_f32x4_add(kf, four);
    }
}

void tgs_paint_simd_rgrad_lut_fill(uint8_t *data, float base_lx, float base_ly, float ax, float ay, float inv_r, size_t n, const uint32_t *lut, uint32_t *out)
{
    v128_t lx0v = wasm_f32x4_splat(base_lx);
    v128_t ly0v = wasm_f32x4_splat(base_ly);
    v128_t axv = wasm_f32x4_splat(ax);
    v128_t ayv = wasm_f32x4_splat(ay);
    v128_t invv = wasm_f32x4_splat(inv_r);
    v128_t zero = wasm_f32x4_splat(0.0f);
    v128_t one_f = wasm_f32x4_splat(1.0f);
    v128_t half_f = wasm_f32x4_splat(0.5f);
    v128_t f255 = wasm_f32x4_splat(1023.0f);
    v128_t four = wasm_f32x4_splat(4.0f);
    v128_t kf = wasm_f32x4_make(0.0f, 1.0f, 2.0f, 3.0f);
    size_t nvec = n & ~(size_t)3;
    size_t p = 0;
    for (; p < nvec; p += 4) {
        v128_t lx = wasm_f32x4_add(lx0v, wasm_f32x4_mul(kf, axv));
        v128_t ly = wasm_f32x4_add(ly0v, wasm_f32x4_mul(kf, ayv));
        v128_t t = wasm_f32x4_mul(wasm_f32x4_sqrt(wasm_f32x4_add(wasm_f32x4_mul(lx, lx), wasm_f32x4_mul(ly, ly))), invv);
        v128_t tc = wasm_f32x4_min(wasm_f32x4_max(t, zero), one_f);
        v128_t idx = wasm_u32x4_trunc_sat_f32x4(wasm_f32x4_add(wasm_f32x4_mul(tc, f255), half_f));
        v128_t pv = tgs_paint_simd_gather4(idx, lut);
        wasm_v128_store(data + p * 4, pv);
        if (out) wasm_v128_store(out + p, pv);
        kf = wasm_f32x4_add(kf, four);
    }
}

void tgs_paint_simd_grad_lut_span(uint8_t *data, float t0, float dt, size_t n, const uint32_t *lut, uint32_t cova, uint32_t *out)
{
    v128_t arep_pat = wasm_v128_load(tgs_paint_simd_sel_arep);
    v128_t t0v = wasm_f32x4_splat(t0);
    v128_t dtv = wasm_f32x4_splat(dt);
    v128_t zero = wasm_f32x4_splat(0.0f);
    v128_t one_f = wasm_f32x4_splat(1.0f);
    v128_t half_f = wasm_f32x4_splat(0.5f);
    v128_t f255 = wasm_f32x4_splat(1023.0f);
    v128_t four = wasm_f32x4_splat(4.0f);
    v128_t kf = wasm_f32x4_make(0.0f, 1.0f, 2.0f, 3.0f);
    v128_t c16 = wasm_u16x8_splat((uint16_t)cova);
    v128_t one16 = wasm_u16x8_splat(1);
    v128_t m127 = wasm_u16x8_splat(127);
    v128_t m256 = wasm_u16x8_splat(256);
    size_t nvec = n & ~(size_t)3;
    size_t p = 0;
    if (cova == 255) {
        for (; p < nvec; p += 4) {
            v128_t t = wasm_f32x4_add(t0v, wasm_f32x4_mul(kf, dtv));
            v128_t tc = wasm_f32x4_min(wasm_f32x4_max(t, zero), one_f);
            v128_t idx = wasm_u32x4_trunc_sat_f32x4(wasm_f32x4_add(wasm_f32x4_mul(tc, f255), half_f));
            v128_t pv = tgs_paint_simd_gather4(idx, lut);
            if (out) wasm_v128_store(out + p, pv);
            v128_t arepv = wasm_i8x16_swizzle(pv, arep_pat);
            v128_t inv_lo = wasm_i16x8_sub(m256, wasm_u16x8_extend_low_u8x16(arepv));
            v128_t inv_hi = wasm_i16x8_sub(m256, wasm_u16x8_extend_high_u8x16(arepv));
            v128_t d_raw = wasm_v128_load(data + p * 4);
            v128_t d16_lo = wasm_u16x8_extend_low_u8x16(d_raw);
            v128_t d16_hi = wasm_u16x8_extend_high_u8x16(d_raw);
            v128_t o_lo = wasm_i16x8_add(wasm_u16x8_extend_low_u8x16(pv), wasm_u16x8_shr(wasm_i16x8_mul(d16_lo, inv_lo), 8));
            v128_t o_hi = wasm_i16x8_add(wasm_u16x8_extend_high_u8x16(pv), wasm_u16x8_shr(wasm_i16x8_mul(d16_hi, inv_hi), 8));
            wasm_v128_store(data + p * 4, wasm_u8x16_narrow_i16x8(o_lo, o_hi));
            kf = wasm_f32x4_add(kf, four);
        }
    } else {
        for (; p < nvec; p += 4) {
            v128_t t = wasm_f32x4_add(t0v, wasm_f32x4_mul(kf, dtv));
            v128_t tc = wasm_f32x4_min(wasm_f32x4_max(t, zero), one_f);
            v128_t idx = wasm_u32x4_trunc_sat_f32x4(wasm_f32x4_add(wasm_f32x4_mul(tc, f255), half_f));
            v128_t pv = tgs_paint_simd_gather4(idx, lut);
            v128_t s16_lo = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(wasm_u16x8_extend_low_u8x16(pv), c16), m127), one16);
            v128_t s16_hi = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(wasm_u16x8_extend_high_u8x16(pv), c16), m127), one16);
            v128_t s8 = wasm_u8x16_narrow_i16x8(s16_lo, s16_hi);
            if (out) wasm_v128_store(out + p, s8);
            v128_t arepv = wasm_i8x16_swizzle(s8, arep_pat);
            v128_t inv_lo = wasm_i16x8_sub(m256, wasm_u16x8_extend_low_u8x16(arepv));
            v128_t inv_hi = wasm_i16x8_sub(m256, wasm_u16x8_extend_high_u8x16(arepv));
            v128_t d_raw = wasm_v128_load(data + p * 4);
            v128_t d16_lo = wasm_u16x8_extend_low_u8x16(d_raw);
            v128_t d16_hi = wasm_u16x8_extend_high_u8x16(d_raw);
            v128_t o_lo = wasm_i16x8_add(s16_lo, wasm_u16x8_shr(wasm_i16x8_mul(d16_lo, inv_lo), 8));
            v128_t o_hi = wasm_i16x8_add(s16_hi, wasm_u16x8_shr(wasm_i16x8_mul(d16_hi, inv_hi), 8));
            wasm_v128_store(data + p * 4, wasm_u8x16_narrow_i16x8(o_lo, o_hi));
            kf = wasm_f32x4_add(kf, four);
        }
    }
}

void tgs_paint_simd_rgrad_lut_span(uint8_t *data, float base_lx, float base_ly, float ax, float ay, float inv_r, size_t n, const uint32_t *lut, uint32_t cova, uint32_t *out)
{
    v128_t arep_pat = wasm_v128_load(tgs_paint_simd_sel_arep);
    v128_t lx0v = wasm_f32x4_splat(base_lx);
    v128_t ly0v = wasm_f32x4_splat(base_ly);
    v128_t axv = wasm_f32x4_splat(ax);
    v128_t ayv = wasm_f32x4_splat(ay);
    v128_t invv = wasm_f32x4_splat(inv_r);
    v128_t zero = wasm_f32x4_splat(0.0f);
    v128_t one_f = wasm_f32x4_splat(1.0f);
    v128_t half_f = wasm_f32x4_splat(0.5f);
    v128_t f255 = wasm_f32x4_splat(1023.0f);
    v128_t four = wasm_f32x4_splat(4.0f);
    v128_t kf = wasm_f32x4_make(0.0f, 1.0f, 2.0f, 3.0f);
    v128_t c16 = wasm_u16x8_splat((uint16_t)cova);
    v128_t one16 = wasm_u16x8_splat(1);
    v128_t m127 = wasm_u16x8_splat(127);
    v128_t m256 = wasm_u16x8_splat(256);
    size_t nvec = n & ~(size_t)3;
    size_t p = 0;
    if (cova == 255) {
        for (; p < nvec; p += 4) {
            v128_t lx = wasm_f32x4_add(lx0v, wasm_f32x4_mul(kf, axv));
            v128_t ly = wasm_f32x4_add(ly0v, wasm_f32x4_mul(kf, ayv));
            v128_t t = wasm_f32x4_mul(wasm_f32x4_sqrt(wasm_f32x4_add(wasm_f32x4_mul(lx, lx), wasm_f32x4_mul(ly, ly))), invv);
            v128_t tc = wasm_f32x4_min(wasm_f32x4_max(t, zero), one_f);
            v128_t idx = wasm_u32x4_trunc_sat_f32x4(wasm_f32x4_add(wasm_f32x4_mul(tc, f255), half_f));
            v128_t pv = tgs_paint_simd_gather4(idx, lut);
            if (out) wasm_v128_store(out + p, pv);
            v128_t arepv = wasm_i8x16_swizzle(pv, arep_pat);
            v128_t inv_lo = wasm_i16x8_sub(m256, wasm_u16x8_extend_low_u8x16(arepv));
            v128_t inv_hi = wasm_i16x8_sub(m256, wasm_u16x8_extend_high_u8x16(arepv));
            v128_t d_raw = wasm_v128_load(data + p * 4);
            v128_t d16_lo = wasm_u16x8_extend_low_u8x16(d_raw);
            v128_t d16_hi = wasm_u16x8_extend_high_u8x16(d_raw);
            v128_t o_lo = wasm_i16x8_add(wasm_u16x8_extend_low_u8x16(pv), wasm_u16x8_shr(wasm_i16x8_mul(d16_lo, inv_lo), 8));
            v128_t o_hi = wasm_i16x8_add(wasm_u16x8_extend_high_u8x16(pv), wasm_u16x8_shr(wasm_i16x8_mul(d16_hi, inv_hi), 8));
            wasm_v128_store(data + p * 4, wasm_u8x16_narrow_i16x8(o_lo, o_hi));
            kf = wasm_f32x4_add(kf, four);
        }
    } else {
        for (; p < nvec; p += 4) {
            v128_t lx = wasm_f32x4_add(lx0v, wasm_f32x4_mul(kf, axv));
            v128_t ly = wasm_f32x4_add(ly0v, wasm_f32x4_mul(kf, ayv));
            v128_t t = wasm_f32x4_mul(wasm_f32x4_sqrt(wasm_f32x4_add(wasm_f32x4_mul(lx, lx), wasm_f32x4_mul(ly, ly))), invv);
            v128_t tc = wasm_f32x4_min(wasm_f32x4_max(t, zero), one_f);
            v128_t idx = wasm_u32x4_trunc_sat_f32x4(wasm_f32x4_add(wasm_f32x4_mul(tc, f255), half_f));
            v128_t pv = tgs_paint_simd_gather4(idx, lut);
            v128_t s16_lo = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(wasm_u16x8_extend_low_u8x16(pv), c16), m127), one16);
            v128_t s16_hi = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(wasm_u16x8_extend_high_u8x16(pv), c16), m127), one16);
            v128_t s8 = wasm_u8x16_narrow_i16x8(s16_lo, s16_hi);
            if (out) wasm_v128_store(out + p, s8);
            v128_t arepv = wasm_i8x16_swizzle(s8, arep_pat);
            v128_t inv_lo = wasm_i16x8_sub(m256, wasm_u16x8_extend_low_u8x16(arepv));
            v128_t inv_hi = wasm_i16x8_sub(m256, wasm_u16x8_extend_high_u8x16(arepv));
            v128_t d_raw = wasm_v128_load(data + p * 4);
            v128_t d16_lo = wasm_u16x8_extend_low_u8x16(d_raw);
            v128_t d16_hi = wasm_u16x8_extend_high_u8x16(d_raw);
            v128_t o_lo = wasm_i16x8_add(s16_lo, wasm_u16x8_shr(wasm_i16x8_mul(d16_lo, inv_lo), 8));
            v128_t o_hi = wasm_i16x8_add(s16_hi, wasm_u16x8_shr(wasm_i16x8_mul(d16_hi, inv_hi), 8));
            wasm_v128_store(data + p * 4, wasm_u8x16_narrow_i16x8(o_lo, o_hi));
            kf = wasm_f32x4_add(kf, four);
        }
    }
}

void tgs_paint_simd_grad_lut_cov_span(uint8_t *data, float t0, float dt, size_t n, const uint32_t *lut, const uint8_t *cov)
{
    if (n == 0) return;
    v128_t sel_dup = wasm_v128_load(tgs_paint_simd_sel_dup);
    v128_t sel_arep = wasm_v128_load(tgs_paint_simd_sel_arep);
    v128_t t0v = wasm_f32x4_splat(t0);
    v128_t dtv = wasm_f32x4_splat(dt);
    v128_t zero = wasm_f32x4_splat(0.0f);
    v128_t one_f = wasm_f32x4_splat(1.0f);
    v128_t half_f = wasm_f32x4_splat(0.5f);
    v128_t f255 = wasm_f32x4_splat(1023.0f);
    v128_t four = wasm_f32x4_splat(4.0f);
    v128_t kf = wasm_f32x4_make(0.0f, 1.0f, 2.0f, 3.0f);
    v128_t one16 = wasm_u16x8_splat(1);
    v128_t m127 = wasm_u16x8_splat(127);
    v128_t m256 = wasm_u16x8_splat(256);
    size_t nvec = n & ~(size_t)3;
    size_t p = 0;
    for (; p < nvec; p += 4) {
        uint32_t cov4 = tgs_paint_simd_load_u32le(cov + p);
        if (cov4 == 0) {
            kf = wasm_f32x4_add(kf, four);
            continue;
        }
        v128_t t = wasm_f32x4_add(t0v, wasm_f32x4_mul(kf, dtv));
        v128_t tc = wasm_f32x4_min(wasm_f32x4_max(t, zero), one_f);
        v128_t idx = wasm_u32x4_trunc_sat_f32x4(wasm_f32x4_add(wasm_f32x4_mul(tc, f255), half_f));
        v128_t pv = tgs_paint_simd_gather4(idx, lut);
        v128_t d = wasm_v128_load(data + p * 4);
        v128_t o = tgs_paint_simd_cov_blend4(pv, d, cov4, sel_dup, sel_arep, one16, m127, m256);
        wasm_v128_store(data + p * 4, o);
        kf = wasm_f32x4_add(kf, four);
    }
}

void tgs_paint_simd_rgrad_lut_cov_span(uint8_t *data, float base_lx, float base_ly, float ax, float ay, float inv_r, size_t n, const uint32_t *lut, const uint8_t *cov)
{
    if (n == 0) return;
    v128_t sel_dup = wasm_v128_load(tgs_paint_simd_sel_dup);
    v128_t sel_arep = wasm_v128_load(tgs_paint_simd_sel_arep);
    v128_t lx0v = wasm_f32x4_splat(base_lx);
    v128_t ly0v = wasm_f32x4_splat(base_ly);
    v128_t axv = wasm_f32x4_splat(ax);
    v128_t ayv = wasm_f32x4_splat(ay);
    v128_t invv = wasm_f32x4_splat(inv_r);
    v128_t zero = wasm_f32x4_splat(0.0f);
    v128_t one_f = wasm_f32x4_splat(1.0f);
    v128_t half_f = wasm_f32x4_splat(0.5f);
    v128_t f255 = wasm_f32x4_splat(1023.0f);
    v128_t four = wasm_f32x4_splat(4.0f);
    v128_t kf = wasm_f32x4_make(0.0f, 1.0f, 2.0f, 3.0f);
    v128_t one16 = wasm_u16x8_splat(1);
    v128_t m127 = wasm_u16x8_splat(127);
    v128_t m256 = wasm_u16x8_splat(256);
    size_t nvec = n & ~(size_t)3;
    size_t p = 0;
    for (; p < nvec; p += 4) {
        uint32_t cov4 = tgs_paint_simd_load_u32le(cov + p);
        if (cov4 == 0) {
            kf = wasm_f32x4_add(kf, four);
            continue;
        }
        v128_t lx = wasm_f32x4_add(lx0v, wasm_f32x4_mul(kf, axv));
        v128_t ly = wasm_f32x4_add(ly0v, wasm_f32x4_mul(kf, ayv));
        v128_t t = wasm_f32x4_mul(wasm_f32x4_sqrt(wasm_f32x4_add(wasm_f32x4_mul(lx, lx), wasm_f32x4_mul(ly, ly))), invv);
        v128_t tc = wasm_f32x4_min(wasm_f32x4_max(t, zero), one_f);
        v128_t idx = wasm_u32x4_trunc_sat_f32x4(wasm_f32x4_add(wasm_f32x4_mul(tc, f255), half_f));
        v128_t pv = tgs_paint_simd_gather4(idx, lut);
        v128_t d = wasm_v128_load(data + p * 4);
        v128_t o = tgs_paint_simd_cov_blend4(pv, d, cov4, sel_dup, sel_arep, one16, m127, m256);
        wasm_v128_store(data + p * 4, o);
        kf = wasm_f32x4_add(kf, four);
    }
}

void tgs_paint_simd_solid_cov_row(uint8_t *data, const uint8_t *cov, uint32_t col, size_t n)
{
    if (n == 0) return;
    uint32_t a8 = (col >> 24) & 0xff;
    if (a8 == 0) return;
    uint32_t cr = col & 0xff;
    uint32_t cg = (col >> 8) & 0xff;
    uint32_t cb = (col >> 16) & 0xff;
    if (n < 4) {
        for (size_t p = 0; p < n; p++) {
            uint32_t cov8 = cov[p];
            uint32_t sa = tgs_paint_simd_div255_s(a8 * cov8 + 127);
            if (sa == 0) continue;
            if (sa == 255) {
                uint8_t *q = data + p * 4;
                q[0] = (uint8_t)cr;
                q[1] = (uint8_t)cg;
                q[2] = (uint8_t)cb;
                q[3] = 255;
                continue;
            }
            uint32_t s_r = tgs_paint_simd_div255_s(cr * sa + 127);
            uint32_t s_g = tgs_paint_simd_div255_s(cg * sa + 127);
            uint32_t s_b = tgs_paint_simd_div255_s(cb * sa + 127);
            uint32_t prem = s_r | (s_g << 8) | (s_b << 16) | (sa << 24);
            tgs_paint_simd_over_prem_px(data + p * 4, prem, 256 - sa);
        }
        return;
    }
    v128_t rv = wasm_u16x8_splat((uint16_t)cr);
    v128_t gv = wasm_u16x8_splat((uint16_t)cg);
    v128_t bv = wasm_u16x8_splat((uint16_t)cb);
    v128_t av = wasm_u16x8_splat((uint16_t)a8);
    v128_t one16 = wasm_u16x8_splat(1);
    v128_t m127 = wasm_u16x8_splat(127);
    v128_t m256 = wasm_u16x8_splat(256);
    v128_t sel_r = wasm_v128_load(tgs_paint_simd_sel_r);
    v128_t sel_g = wasm_v128_load(tgs_paint_simd_sel_g);
    v128_t sel_b = wasm_v128_load(tgs_paint_simd_sel_b);
    v128_t sel_a = wasm_v128_load(tgs_paint_simd_sel_a);
    v128_t sel_trans = wasm_v128_load(tgs_paint_simd_sel_trans);
    bool opaque = a8 == 255;
    size_t nvec = n & ~(size_t)3;
    size_t p = 0;
    uint32_t last_c = 0xFFFFFFFFu;
    v128_t last_sv = wasm_u16x8_splat(0);
    v128_t last_inv = wasm_u16x8_splat(0);
    for (; p < nvec; p += 4) {
        uint32_t cov4 = tgs_paint_simd_load_u32le(cov + p);
        if (cov4 == 0) continue;
        if (cov4 == 0x01010101u * (cov4 & 0xffu)) {
            uint32_t c = cov4 & 0xffu;
            uint32_t sa = tgs_paint_simd_div255_s(a8 * c + 127);
            if (sa == 0) continue;
            if (sa == 255) {
                for (size_t k = 0; k < 4; k++) tgs_paint_simd_store_u32le(data + p * 4 + k * 4, col);
                continue;
            }
            if (c != last_c) {
                uint16_t s_r = (uint16_t)tgs_paint_simd_div255_s(cr * sa + 127);
                uint16_t s_g = (uint16_t)tgs_paint_simd_div255_s(cg * sa + 127);
                uint16_t s_b = (uint16_t)tgs_paint_simd_div255_s(cb * sa + 127);
                last_sv = wasm_u16x8_make(s_r, s_g, s_b, (uint16_t)sa, s_r, s_g, s_b, (uint16_t)sa);
                last_inv = wasm_u16x8_splat((uint16_t)(256 - sa));
                last_c = c;
            }
            v128_t raw = wasm_v128_load(data + p * 4);
            v128_t d16_lo = wasm_u16x8_extend_low_u8x16(raw);
            v128_t d16_hi = wasm_u16x8_extend_high_u8x16(raw);
            v128_t o_lo = wasm_i16x8_add(last_sv, wasm_u16x8_shr(wasm_i16x8_mul(d16_lo, last_inv), 8));
            v128_t o_hi = wasm_i16x8_add(last_sv, wasm_u16x8_shr(wasm_i16x8_mul(d16_hi, last_inv), 8));
            wasm_v128_store(data + p * 4, wasm_u8x16_narrow_i16x8(o_lo, o_hi));
            continue;
        }
        if (cov4 == 0xFFFFFFFFu && opaque) {
            for (size_t k = 0; k < 4; k++) tgs_paint_simd_store_u32le(data + p * 4 + k * 4, col);
            continue;
        }
        v128_t raw = wasm_v128_load(data + p * 4);
        v128_t cv = wasm_i16x8_make((int16_t)(cov4 & 0xffu), (int16_t)((cov4 >> 8) & 0xffu), (int16_t)((cov4 >> 16) & 0xffu), (int16_t)((cov4 >> 24) & 0xffu), 0, 0, 0, 0);
        v128_t sa = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(av, cv), m127), one16);
        v128_t sr = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(rv, sa), m127), one16);
        v128_t sg = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(gv, sa), m127), one16);
        v128_t sb = tgs_paint_simd_div255(wasm_i16x8_add(wasm_i16x8_mul(bv, sa), m127), one16);
        v128_t inv = wasm_i16x8_sub(m256, sa);
        v128_t dr = wasm_u16x8_extend_low_u8x16(wasm_i8x16_swizzle(raw, sel_r));
        v128_t dg = wasm_u16x8_extend_low_u8x16(wasm_i8x16_swizzle(raw, sel_g));
        v128_t db = wasm_u16x8_extend_low_u8x16(wasm_i8x16_swizzle(raw, sel_b));
        v128_t da = wasm_u16x8_extend_low_u8x16(wasm_i8x16_swizzle(raw, sel_a));
        v128_t orr = wasm_i16x8_add(sr, wasm_u16x8_shr(wasm_i16x8_mul(dr, inv), 8));
        v128_t org = wasm_i16x8_add(sg, wasm_u16x8_shr(wasm_i16x8_mul(dg, inv), 8));
        v128_t orb = wasm_i16x8_add(sb, wasm_u16x8_shr(wasm_i16x8_mul(db, inv), 8));
        v128_t ora = wasm_i16x8_add(sa, wasm_u16x8_shr(wasm_i16x8_mul(da, inv), 8));
        v128_t rg = wasm_u8x16_narrow_i16x8(orr, org);
        v128_t ba = wasm_u8x16_narrow_i16x8(orb, ora);
        v128_t bytes = wasm_i8x16_shuffle(rg, ba, 0, 1, 2, 3, 8, 9, 10, 11, 16, 17, 18, 19, 24, 25, 26, 27);
        v128_t packed = wasm_i8x16_swizzle(bytes, sel_trans);
        wasm_v128_store(data + p * 4, packed);
    }
    for (; p < n; p++) {
        uint32_t cov8 = cov[p];
        uint32_t sa = tgs_paint_simd_div255_s(a8 * cov8 + 127);
        if (sa == 0) continue;
        if (sa == 255) {
            uint8_t *q = data + p * 4;
            q[0] = (uint8_t)cr;
            q[1] = (uint8_t)cg;
            q[2] = (uint8_t)cb;
            q[3] = 255;
            continue;
        }
        uint32_t s_r = tgs_paint_simd_div255_s(cr * sa + 127);
        uint32_t s_g = tgs_paint_simd_div255_s(cg * sa + 127);
        uint32_t s_b = tgs_paint_simd_div255_s(cb * sa + 127);
        uint32_t prem = s_r | (s_g << 8) | (s_b << 16) | (sa << 24);
        tgs_paint_simd_over_prem_px(data + p * 4, prem, 256 - sa);
    }
}

void tgs_paint_simd_solid_span_small(uint8_t *data, uint32_t col, uint32_t cova, size_t n)
{
    uint32_t cov8 = cova & 0xff;
    uint32_t a8 = (col >> 24) & 0xff;
    if (cov8 == 0 || a8 == 0) return;
    uint32_t sa = a8 == 255 ? cov8 : tgs_paint_simd_div255_s(a8 * cov8 + 127);
    uint32_t s_r = tgs_paint_simd_div255_s((col & 0xff) * sa + 127);
    uint32_t s_g = tgs_paint_simd_div255_s(((col >> 8) & 0xff) * sa + 127);
    uint32_t s_b = tgs_paint_simd_div255_s(((col >> 16) & 0xff) * sa + 127);
    uint32_t prem = s_r | (s_g << 8) | (s_b << 16) | ((sa & 0xff) << 24);
    if (sa == 255) {
        for (size_t i = 0; i < n; i++) tgs_paint_simd_store_u32le(data + i * 4, prem);
        return;
    }
    uint32_t inv32 = 256 - sa;
    for (size_t i = 0; i < n; i++) tgs_paint_simd_over_prem_px(data + i * 4, prem, inv32);
}

void tgs_paint_simd_solid_grad_span(uint8_t *data, uint32_t col, uint32_t cova, size_t n)
{
    uint32_t cov8 = cova & 0xff;
    uint32_t a8 = (col >> 24) & 0xff;
    if (cov8 == 0 || a8 == 0) return;
    if (cov8 == 255 && a8 == 255) {
        tgs_paint_simd_store_prem(data, col, n);
        return;
    }
    uint32_t sa = a8 == 255 ? cov8 : tgs_paint_simd_div255_s(a8 * cov8 + 127);
    uint16_t sa8 = (uint16_t)sa;
    uint32_t s_r = tgs_paint_simd_div255_s((col & 0xff) * sa + 127);
    uint32_t s_g = tgs_paint_simd_div255_s(((col >> 8) & 0xff) * sa + 127);
    uint32_t s_b = tgs_paint_simd_div255_s(((col >> 16) & 0xff) * sa + 127);
    uint32_t prem = s_r | (s_g << 8) | (s_b << 16) | ((sa & 0xff) << 24);
    if (sa == 255) {
        tgs_paint_simd_store_prem(data, prem, n);
        return;
    }
    if (n < 8) {
        uint32_t inv32 = 256 - sa;
        for (size_t i = 0; i < n; i++) tgs_paint_simd_over_prem_px(data + i * 4, prem, inv32);
        return;
    }
    v128_t svec = wasm_u32x4_splat(prem);
    v128_t s_lo = wasm_u16x8_extend_low_u8x16(svec);
    v128_t s_hi = wasm_u16x8_extend_high_u8x16(svec);
    v128_t inv = wasm_i16x8_sub(wasm_u16x8_splat(256), wasm_u16x8_splat(sa8));
    size_t nvec = n & ~(size_t)3;
    size_t p = 0;
    for (; p < nvec; p += 4) {
        v128_t raw = wasm_v128_load(data + p * 4);
        v128_t d_lo = wasm_u16x8_extend_low_u8x16(raw);
        v128_t d_hi = wasm_u16x8_extend_high_u8x16(raw);
        v128_t o_lo = wasm_i16x8_add(s_lo, wasm_u16x8_shr(wasm_i16x8_mul(d_lo, inv), 8));
        v128_t o_hi = wasm_i16x8_add(s_hi, wasm_u16x8_shr(wasm_i16x8_mul(d_hi, inv), 8));
        wasm_v128_store(data + p * 4, wasm_u8x16_narrow_i16x8(o_lo, o_hi));
    }
    uint32_t inv32 = 256 - sa;
    for (size_t i = nvec; i < n; i++) tgs_paint_simd_over_prem_px(data + i * 4, prem, inv32);
}

void tgs_paint_simd_blend_prem_span(uint8_t *data, uint32_t prem_px, uint32_t cova, size_t n)
{
    uint32_t cov8 = cova & 0xff;
    uint32_t a8 = (prem_px >> 24) & 0xff;
    if (cov8 == 0 || a8 == 0) return;
    if (cov8 == 255 && a8 == 255) {
        tgs_paint_simd_store_prem(data, prem_px, n);
        return;
    }
    uint32_t sa;
    uint32_t prem;
    if (cov8 == 255) {
        sa = a8;
        prem = prem_px;
    } else {
        sa = tgs_paint_simd_div255_s(a8 * cov8 + 127);
        if (sa == 0) return;
        uint32_t s_r = tgs_paint_simd_div255_s((prem_px & 0xff) * cov8 + 127);
        uint32_t s_g = tgs_paint_simd_div255_s(((prem_px >> 8) & 0xff) * cov8 + 127);
        uint32_t s_b = tgs_paint_simd_div255_s(((prem_px >> 16) & 0xff) * cov8 + 127);
        prem = s_r | (s_g << 8) | (s_b << 16) | ((sa & 0xff) << 24);
    }
    if (sa == 255) {
        tgs_paint_simd_store_prem(data, prem, n);
        return;
    }
    if (n < 8) {
        uint32_t inv32 = 256 - sa;
        for (size_t i = 0; i < n; i++) tgs_paint_simd_over_prem_px(data + i * 4, prem, inv32);
        return;
    }
    v128_t svec = wasm_u32x4_splat(prem);
    v128_t s_lo = wasm_u16x8_extend_low_u8x16(svec);
    v128_t s_hi = wasm_u16x8_extend_high_u8x16(svec);
    v128_t inv = wasm_i16x8_sub(wasm_u16x8_splat(256), wasm_u16x8_splat((uint16_t)sa));
    size_t nvec = n & ~(size_t)3;
    size_t p = 0;
    for (; p < nvec; p += 4) {
        v128_t raw = wasm_v128_load(data + p * 4);
        v128_t d_lo = wasm_u16x8_extend_low_u8x16(raw);
        v128_t d_hi = wasm_u16x8_extend_high_u8x16(raw);
        v128_t o_lo = wasm_i16x8_add(s_lo, wasm_u16x8_shr(wasm_i16x8_mul(d_lo, inv), 8));
        v128_t o_hi = wasm_i16x8_add(s_hi, wasm_u16x8_shr(wasm_i16x8_mul(d_hi, inv), 8));
        wasm_v128_store(data + p * 4, wasm_u8x16_narrow_i16x8(o_lo, o_hi));
    }
    uint32_t inv32 = 256 - sa;
    for (size_t i = nvec; i < n; i++) tgs_paint_simd_over_prem_px(data + i * 4, prem, inv32);
}

#else

static uint32_t tgs_paint_simd_trunc_sat_u32(float v)
{
    if (!(v > 0.0f)) return 0;
    if (v >= 4294967295.0f) return 0xFFFFFFFFu;
    return (uint32_t)v;
}

static uint32_t tgs_paint_simd_grad_index(float t)
{
    float tc = tgs_paint_simd_clamp01(t);
    return tgs_paint_simd_trunc_sat_u32(tc * 1023.0f + 0.5f);
}

static uint32_t tgs_paint_simd_scale_u16(uint32_t v, uint32_t f)
{
    uint16_t x = (uint16_t)((uint16_t)v * (uint16_t)f + (uint16_t)127);
    uint16_t s = (uint16_t)(x + 1u + (x >> 8));
    return (uint32_t)(s >> 8);
}

static float tgs_paint_simd_nan(void)
{
    uint32_t bits = 0x7FC00000u;
    float v;
    tgs_memcpy(&v, &bits, sizeof bits);
    return v;
}

static float tgs_paint_simd_next_float(float v)
{
    uint32_t bits;
    tgs_memcpy(&bits, &v, sizeof bits);
    bits += (bits & 0x80000000u) ? 0xFFFFFFFFu : 1u;
    tgs_memcpy(&v, &bits, sizeof bits);
    return v;
}

static float tgs_paint_simd_prev_float(float v)
{
    uint32_t bits;
    tgs_memcpy(&bits, &v, sizeof bits);
    bits += (bits & 0x80000000u) ? 1u : 0xFFFFFFFFu;
    tgs_memcpy(&v, &bits, sizeof bits);
    return v;
}

static float tgs_paint_simd_sqrt(float x)
{
    uint32_t bits;
    tgs_memcpy(&bits, &x, sizeof bits);
    if ((bits & 0x7FFFFFFFu) == 0) return x;
    if (bits & 0x80000000u) return tgs_paint_simd_nan();
    if ((bits & 0x7F800000u) == 0x7F800000u) return x;
    double d = (double)x;
    uint32_t seed_bits = (bits >> 1) + 0x1FC00000u;
    float seed;
    tgs_memcpy(&seed, &seed_bits, sizeof seed);
    double y = (double)seed;
    for (int i = 0; i < 20; i++) y = 0.5 * (y + d / y);
    float r = (float)y;
    int guard = 0;
    while ((double)r * (double)r > d && guard < 4) {
        r = tgs_paint_simd_prev_float(r);
        guard++;
    }
    guard = 0;
    float nx = tgs_paint_simd_next_float(r);
    double mid = ((double)r + (double)nx) * 0.5;
    double m2 = mid * mid;
    while (m2 < d && guard < 4) {
        r = nx;
        nx = tgs_paint_simd_next_float(r);
        mid = ((double)r + (double)nx) * 0.5;
        m2 = mid * mid;
        guard++;
    }
    if (m2 == d) {
        uint32_t rb;
        tgs_memcpy(&rb, &r, sizeof rb);
        if (rb & 1u) r = nx;
    }
    return r;
}

void tgs_paint_simd_paint_solid_row(uint8_t *data, const float *cov, float cr, float cg, float cb, float ca, size_t n)
{
    for (size_t i = 0; i < n; i++) {
        float a_cov = cov[i];
        float a = tgs_paint_simd_clamp01(a_cov);
        float sa = tgs_paint_simd_clamp01(ca * a);
        float inv = 1.0f - sa;
        uint8_t *idx = data + i * 4;
        float d0 = (float)idx[0] / 255.0f;
        float d1 = (float)idx[1] / 255.0f;
        float d2 = (float)idx[2] / 255.0f;
        float d3 = (float)idx[3] / 255.0f;
        idx[0] = tgs_paint_simd_byte(cr * sa + d0 * inv);
        idx[1] = tgs_paint_simd_byte(cg * sa + d1 * inv);
        idx[2] = tgs_paint_simd_byte(cb * sa + d2 * inv);
        idx[3] = tgs_paint_simd_byte(sa + d3 * inv);
    }
}

void tgs_paint_simd_blit_srover(const uint8_t *s, uint8_t *d, size_t n, double op, bool full)
{
    if (full) {
        for (size_t i = 0; i + 4 <= n; i += 4) {
            float sa = (float)s[i + 3] / 255.0f;
            if (sa <= 0.0f) continue;
            sa *= (float)op;
            double inv = 1.0 - (double)sa;
            d[i] = tgs_paint_simd_round_u8((double)s[i] + (double)d[i] * inv);
            d[i + 1] = tgs_paint_simd_round_u8((double)s[i + 1] + (double)d[i + 1] * inv);
            d[i + 2] = tgs_paint_simd_round_u8((double)s[i + 2] + (double)d[i + 2] * inv);
            d[i + 3] = tgs_paint_simd_round_u8((double)s[i + 3] + (double)d[i + 3] * inv);
        }
    } else {
        for (size_t i = 0; i + 4 <= n; i += 4) {
            float sa = (float)s[i + 3] / 255.0f;
            if (sa <= 0.0f) continue;
            sa *= (float)op;
            double inv = 1.0 - (double)sa;
            d[i] = tgs_paint_simd_round_u8((double)s[i] * op + (double)d[i] * inv);
            d[i + 1] = tgs_paint_simd_round_u8((double)s[i + 1] * op + (double)d[i + 1] * inv);
            d[i + 2] = tgs_paint_simd_round_u8((double)s[i + 2] * op + (double)d[i + 2] * inv);
            d[i + 3] = tgs_paint_simd_round_u8((double)sa * 255.0 + (double)d[i + 3] * inv);
        }
    }
}

void tgs_paint_simd_blit_dest_in_u8(const uint8_t *f, uint8_t *d, size_t n)
{
    for (size_t i = 0; i + 4 <= n; i += 4) {
        uint32_t fa = f[i >> 2];
        if (fa == 255) continue;
        for (size_t c = 0; c < 4; c++) {
            uint32_t v = d[i + c];
            d[i + c] = (uint8_t)tgs_paint_simd_min255((v * fa + 127) / 255);
        }
    }
}

void tgs_paint_simd_blit_dest_in(const uint8_t *s, uint8_t *d, size_t n)
{
    for (size_t i = 0; i + 4 <= n; i += 4) {
        uint32_t sa = s[i + 3];
        if (sa == 255) continue;
        for (size_t c = 0; c < 4; c++) {
            uint32_t v = d[i + c];
            d[i + c] = (uint8_t)tgs_paint_simd_min255((v * sa + 127) / 255);
        }
    }
}

void tgs_paint_simd_blit_dest_out(const uint8_t *s, uint8_t *d, size_t n)
{
    for (size_t i = 0; i + 4 <= n; i += 4) {
        float sa = (float)s[i + 3] / 255.0f;
        float inv = 1.0f - sa;
        float dv[4];
        dv[0] = (float)d[i] / 255.0f;
        dv[1] = (float)d[i + 1] / 255.0f;
        dv[2] = (float)d[i + 2] / 255.0f;
        dv[3] = (float)d[i + 3] / 255.0f;
        d[i] = (uint8_t)tgs_paint_simd_round_u8((double)(dv[0] * inv * 255.0f));
        d[i + 1] = (uint8_t)tgs_paint_simd_round_u8((double)(dv[1] * inv * 255.0f));
        d[i + 2] = (uint8_t)tgs_paint_simd_round_u8((double)(dv[2] * inv * 255.0f));
        d[i + 3] = (uint8_t)tgs_paint_simd_round_u8((double)(dv[3] * inv * 255.0f));
    }
}

void tgs_paint_simd_grad_lut_fill(uint8_t *data, float t0, float dt, size_t n, const uint32_t *lut, uint32_t *out)
{
    size_t nvec = n & ~(size_t)3;
    for (size_t p = 0; p < nvec; p += 4) {
        uint32_t pv[4];
        for (size_t lane = 0; lane < 4; lane++) {
            float t = t0 + (float)(p + lane) * dt;
            pv[lane] = lut[tgs_paint_simd_grad_index(t)];
        }
        tgs_memcpy(data + p * 4, pv, 16);
        if (out) tgs_memcpy(out + p, pv, 16);
    }
}

void tgs_paint_simd_rgrad_lut_fill(uint8_t *data, float base_lx, float base_ly, float ax, float ay, float inv_r, size_t n, const uint32_t *lut, uint32_t *out)
{
    size_t nvec = n & ~(size_t)3;
    for (size_t p = 0; p < nvec; p += 4) {
        uint32_t pv[4];
        for (size_t lane = 0; lane < 4; lane++) {
            float k = (float)(p + lane);
            float lx = base_lx + k * ax;
            float ly = base_ly + k * ay;
            float t = tgs_paint_simd_sqrt(lx * lx + ly * ly) * inv_r;
            pv[lane] = lut[tgs_paint_simd_grad_index(t)];
        }
        tgs_memcpy(data + p * 4, pv, 16);
        if (out) tgs_memcpy(out + p, pv, 16);
    }
}

void tgs_paint_simd_grad_lut_span(uint8_t *data, float t0, float dt, size_t n, const uint32_t *lut, uint32_t cova, uint32_t *out)
{
    uint32_t c16 = cova & 0xffffu;
    size_t nvec = n & ~(size_t)3;
    for (size_t p = 0; p < nvec; p += 4) {
        for (size_t lane = 0; lane < 4; lane++) {
            float t = t0 + (float)(p + lane) * dt;
            uint32_t pv = lut[tgs_paint_simd_grad_index(t)];
            uint8_t *q = data + (p + lane) * 4;
            if (cova == 255) {
                if (out) out[p + lane] = pv;
                uint32_t inv = 256 - ((pv >> 24) & 0xff);
                q[0] = (uint8_t)tgs_paint_simd_min255((pv & 0xff) + ((q[0] * inv) >> 8));
                q[1] = (uint8_t)tgs_paint_simd_min255(((pv >> 8) & 0xff) + ((q[1] * inv) >> 8));
                q[2] = (uint8_t)tgs_paint_simd_min255(((pv >> 16) & 0xff) + ((q[2] * inv) >> 8));
                q[3] = (uint8_t)tgs_paint_simd_min255(((pv >> 24) & 0xff) + ((q[3] * inv) >> 8));
            } else {
                uint32_t s0 = tgs_paint_simd_scale_u16(pv & 0xff, c16);
                uint32_t s1 = tgs_paint_simd_scale_u16((pv >> 8) & 0xff, c16);
                uint32_t s2 = tgs_paint_simd_scale_u16((pv >> 16) & 0xff, c16);
                uint32_t s3 = tgs_paint_simd_scale_u16((pv >> 24) & 0xff, c16);
                if (out) out[p + lane] = s0 | (s1 << 8) | (s2 << 16) | (s3 << 24);
                uint32_t inv = 256 - s3;
                q[0] = (uint8_t)tgs_paint_simd_min255(s0 + ((q[0] * inv) >> 8));
                q[1] = (uint8_t)tgs_paint_simd_min255(s1 + ((q[1] * inv) >> 8));
                q[2] = (uint8_t)tgs_paint_simd_min255(s2 + ((q[2] * inv) >> 8));
                q[3] = (uint8_t)tgs_paint_simd_min255(s3 + ((q[3] * inv) >> 8));
            }
        }
    }
}

void tgs_paint_simd_rgrad_lut_span(uint8_t *data, float base_lx, float base_ly, float ax, float ay, float inv_r, size_t n, const uint32_t *lut, uint32_t cova, uint32_t *out)
{
    uint32_t c16 = cova & 0xffffu;
    size_t nvec = n & ~(size_t)3;
    for (size_t p = 0; p < nvec; p += 4) {
        for (size_t lane = 0; lane < 4; lane++) {
            float k = (float)(p + lane);
            float lx = base_lx + k * ax;
            float ly = base_ly + k * ay;
            float t = tgs_paint_simd_sqrt(lx * lx + ly * ly) * inv_r;
            uint32_t pv = lut[tgs_paint_simd_grad_index(t)];
            uint8_t *q = data + (p + lane) * 4;
            if (cova == 255) {
                if (out) out[p + lane] = pv;
                uint32_t inv = 256 - ((pv >> 24) & 0xff);
                q[0] = (uint8_t)tgs_paint_simd_min255((pv & 0xff) + ((q[0] * inv) >> 8));
                q[1] = (uint8_t)tgs_paint_simd_min255(((pv >> 8) & 0xff) + ((q[1] * inv) >> 8));
                q[2] = (uint8_t)tgs_paint_simd_min255(((pv >> 16) & 0xff) + ((q[2] * inv) >> 8));
                q[3] = (uint8_t)tgs_paint_simd_min255(((pv >> 24) & 0xff) + ((q[3] * inv) >> 8));
            } else {
                uint32_t s0 = tgs_paint_simd_scale_u16(pv & 0xff, c16);
                uint32_t s1 = tgs_paint_simd_scale_u16((pv >> 8) & 0xff, c16);
                uint32_t s2 = tgs_paint_simd_scale_u16((pv >> 16) & 0xff, c16);
                uint32_t s3 = tgs_paint_simd_scale_u16((pv >> 24) & 0xff, c16);
                if (out) out[p + lane] = s0 | (s1 << 8) | (s2 << 16) | (s3 << 24);
                uint32_t inv = 256 - s3;
                q[0] = (uint8_t)tgs_paint_simd_min255(s0 + ((q[0] * inv) >> 8));
                q[1] = (uint8_t)tgs_paint_simd_min255(s1 + ((q[1] * inv) >> 8));
                q[2] = (uint8_t)tgs_paint_simd_min255(s2 + ((q[2] * inv) >> 8));
                q[3] = (uint8_t)tgs_paint_simd_min255(s3 + ((q[3] * inv) >> 8));
            }
        }
    }
}

void tgs_paint_simd_grad_lut_cov_span(uint8_t *data, float t0, float dt, size_t n, const uint32_t *lut, const uint8_t *cov)
{
    size_t nvec = n & ~(size_t)3;
    for (size_t p = 0; p < nvec; p += 4) {
        uint32_t cov4 = tgs_paint_simd_load_u32le(cov + p);
        if (cov4 == 0) continue;
        for (size_t lane = 0; lane < 4; lane++) {
            float t = t0 + (float)(p + lane) * dt;
            uint32_t pv = lut[tgs_paint_simd_grad_index(t)];
            uint32_t c = (cov4 >> (lane * 8)) & 0xffu;
            uint32_t s0;
            uint32_t s1;
            uint32_t s2;
            uint32_t s3;
            if (cov4 == 0xFFFFFFFFu) {
                s0 = pv & 0xff;
                s1 = (pv >> 8) & 0xff;
                s2 = (pv >> 16) & 0xff;
                s3 = (pv >> 24) & 0xff;
            } else {
                s0 = tgs_paint_simd_div255_s((pv & 0xff) * c + 127);
                s1 = tgs_paint_simd_div255_s(((pv >> 8) & 0xff) * c + 127);
                s2 = tgs_paint_simd_div255_s(((pv >> 16) & 0xff) * c + 127);
                s3 = tgs_paint_simd_div255_s(((pv >> 24) & 0xff) * c + 127);
            }
            uint32_t inv = 256 - s3;
            uint8_t *q = data + (p + lane) * 4;
            q[0] = (uint8_t)tgs_paint_simd_min255(s0 + ((q[0] * inv) >> 8));
            q[1] = (uint8_t)tgs_paint_simd_min255(s1 + ((q[1] * inv) >> 8));
            q[2] = (uint8_t)tgs_paint_simd_min255(s2 + ((q[2] * inv) >> 8));
            q[3] = (uint8_t)tgs_paint_simd_min255(s3 + ((q[3] * inv) >> 8));
        }
    }
}

void tgs_paint_simd_rgrad_lut_cov_span(uint8_t *data, float base_lx, float base_ly, float ax, float ay, float inv_r, size_t n, const uint32_t *lut, const uint8_t *cov)
{
    size_t nvec = n & ~(size_t)3;
    for (size_t p = 0; p < nvec; p += 4) {
        uint32_t cov4 = tgs_paint_simd_load_u32le(cov + p);
        if (cov4 == 0) continue;
        for (size_t lane = 0; lane < 4; lane++) {
            float k = (float)(p + lane);
            float lx = base_lx + k * ax;
            float ly = base_ly + k * ay;
            float t = tgs_paint_simd_sqrt(lx * lx + ly * ly) * inv_r;
            uint32_t pv = lut[tgs_paint_simd_grad_index(t)];
            uint32_t c = (cov4 >> (lane * 8)) & 0xffu;
            uint32_t s0;
            uint32_t s1;
            uint32_t s2;
            uint32_t s3;
            if (cov4 == 0xFFFFFFFFu) {
                s0 = pv & 0xff;
                s1 = (pv >> 8) & 0xff;
                s2 = (pv >> 16) & 0xff;
                s3 = (pv >> 24) & 0xff;
            } else {
                s0 = tgs_paint_simd_div255_s((pv & 0xff) * c + 127);
                s1 = tgs_paint_simd_div255_s(((pv >> 8) & 0xff) * c + 127);
                s2 = tgs_paint_simd_div255_s(((pv >> 16) & 0xff) * c + 127);
                s3 = tgs_paint_simd_div255_s(((pv >> 24) & 0xff) * c + 127);
            }
            uint32_t inv = 256 - s3;
            uint8_t *q = data + (p + lane) * 4;
            q[0] = (uint8_t)tgs_paint_simd_min255(s0 + ((q[0] * inv) >> 8));
            q[1] = (uint8_t)tgs_paint_simd_min255(s1 + ((q[1] * inv) >> 8));
            q[2] = (uint8_t)tgs_paint_simd_min255(s2 + ((q[2] * inv) >> 8));
            q[3] = (uint8_t)tgs_paint_simd_min255(s3 + ((q[3] * inv) >> 8));
        }
    }
}

void tgs_paint_simd_solid_cov_row(uint8_t *data, const uint8_t *cov, uint32_t col, size_t n)
{
    uint32_t a8 = (col >> 24) & 0xff;
    if (a8 == 0) return;
    for (size_t i = 0; i < n; i++) {
        uint32_t cov8 = cov[i];
        uint32_t sa = (a8 * cov8 + 127) / 255;
        if (sa == 0) continue;
        uint32_t s_r = tgs_paint_simd_min255(((col & 0xff) * sa + 127) / 255);
        uint32_t s_g = tgs_paint_simd_min255((((col >> 8) & 0xff) * sa + 127) / 255);
        uint32_t s_b = tgs_paint_simd_min255((((col >> 16) & 0xff) * sa + 127) / 255);
        uint32_t inv = 256 - sa;
        uint8_t *q = data + i * 4;
        q[0] = (uint8_t)tgs_paint_simd_min255(s_r + ((q[0] * inv) >> 8));
        q[1] = (uint8_t)tgs_paint_simd_min255(s_g + ((q[1] * inv) >> 8));
        q[2] = (uint8_t)tgs_paint_simd_min255(s_b + ((q[2] * inv) >> 8));
        q[3] = (uint8_t)tgs_paint_simd_min255(sa + ((q[3] * inv) >> 8));
    }
}

void tgs_paint_simd_solid_span_small(uint8_t *data, uint32_t col, uint32_t cova, size_t n)
{
    uint32_t cov8 = cova & 0xff;
    uint32_t a8 = (col >> 24) & 0xff;
    if (cov8 == 0 || a8 == 0) return;
    uint32_t sa = a8 == 255 ? cov8 : (a8 * cov8 + 127) / 255;
    uint32_t s_r = tgs_paint_simd_min255(((col & 0xff) * sa + 127) / 255);
    uint32_t s_g = tgs_paint_simd_min255((((col >> 8) & 0xff) * sa + 127) / 255);
    uint32_t s_b = tgs_paint_simd_min255((((col >> 16) & 0xff) * sa + 127) / 255);
    uint32_t prem = s_r | (s_g << 8) | (s_b << 16) | ((sa & 0xff) << 24);
    if (sa == 255) {
        for (size_t i = 0; i < n; i++) tgs_paint_simd_store_u32le(data + i * 4, prem);
        return;
    }
    uint32_t inv32 = 256 - sa;
    for (size_t i = 0; i < n; i++) tgs_paint_simd_over_prem_px(data + i * 4, prem, inv32);
}

void tgs_paint_simd_solid_grad_span(uint8_t *data, uint32_t col, uint32_t cova, size_t n)
{
    uint32_t cov8 = cova & 0xff;
    uint32_t a8 = (col >> 24) & 0xff;
    uint32_t sa = a8 == 255 ? cov8 : (a8 * cov8 + 127) / 255;
    if (sa == 0) return;
    uint32_t s_r = tgs_paint_simd_min255(((col & 0xff) * sa + 127) / 255);
    uint32_t s_g = tgs_paint_simd_min255((((col >> 8) & 0xff) * sa + 127) / 255);
    uint32_t s_b = tgs_paint_simd_min255((((col >> 16) & 0xff) * sa + 127) / 255);
    if (sa == 255) {
        for (size_t i = 0; i < n; i++) {
            uint8_t *p0 = data + i * 4;
            p0[0] = (uint8_t)s_r;
            p0[1] = (uint8_t)s_g;
            p0[2] = (uint8_t)s_b;
            p0[3] = 255;
        }
        return;
    }
    uint32_t inv32 = 256 - sa;
    for (size_t i = 0; i < n; i++) {
        uint8_t *p0 = data + i * 4;
        p0[0] = (uint8_t)tgs_paint_simd_min255(s_r + ((p0[0] * inv32) >> 8));
        p0[1] = (uint8_t)tgs_paint_simd_min255(s_g + ((p0[1] * inv32) >> 8));
        p0[2] = (uint8_t)tgs_paint_simd_min255(s_b + ((p0[2] * inv32) >> 8));
        p0[3] = (uint8_t)tgs_paint_simd_min255(sa + ((p0[3] * inv32) >> 8));
    }
}

void tgs_paint_simd_blend_prem_span(uint8_t *data, uint32_t prem_px, uint32_t cova, size_t n)
{
    uint32_t cov8 = cova & 0xff;
    uint32_t a8 = (prem_px >> 24) & 0xff;
    if (cov8 == 0 || a8 == 0) return;
    uint32_t sa = (a8 * cov8 + 127) / 255;
    if (sa == 0) return;
    uint32_t s_r = ((prem_px & 0xff) * cov8 + 127) / 255;
    uint32_t s_g = (((prem_px >> 8) & 0xff) * cov8 + 127) / 255;
    uint32_t s_b = (((prem_px >> 16) & 0xff) * cov8 + 127) / 255;
    if (sa == 255) {
        for (size_t i = 0; i < n; i++) {
            uint8_t *p0 = data + i * 4;
            p0[0] = (uint8_t)s_r;
            p0[1] = (uint8_t)s_g;
            p0[2] = (uint8_t)s_b;
            p0[3] = 255;
        }
        return;
    }
    uint32_t prem = s_r | (s_g << 8) | (s_b << 16) | (sa << 24);
    uint32_t inv32 = 256 - sa;
    for (size_t i = 0; i < n; i++) tgs_paint_simd_over_prem_px(data + i * 4, prem, inv32);
}

#endif
