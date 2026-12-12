#include "../src/tgs_paint_simd.h"
#include <stdio.h>
#include <string.h>

#define MAX_N 64
#define GUARD 32

static int g_failures = 0;

static void check_bytes(const char *label, const uint8_t *got, const uint8_t *want, size_t n)
{
    for (size_t i = 0; i < n; i++) {
        if (got[i] != want[i]) {
            g_failures++;
            printf("FAIL %s at byte %zu: got %u want %u\n", label, i, (unsigned)got[i], (unsigned)want[i]);
            return;
        }
    }
}

static uint32_t g_rng = 0x9E3779B9u;

static uint32_t rnd(void)
{
    g_rng ^= g_rng << 13;
    g_rng ^= g_rng >> 17;
    g_rng ^= g_rng << 5;
    return g_rng;
}

static size_t rnd_range(size_t n)
{
    return n ? (size_t)(rnd() % n) : 0;
}

static uint8_t rnd_u8(void)
{
    return (uint8_t)rnd();
}

static float rnd_float(float lo, float hi)
{
    float t = (float)(rnd() & 0xFFFFFFu) / 16777216.0f;
    return lo + (hi - lo) * t;
}

static uint32_t load_u32le(const uint8_t *p)
{
    return (uint32_t)p[0] | ((uint32_t)p[1] << 8) | ((uint32_t)p[2] << 16) | ((uint32_t)p[3] << 24);
}

static void store_u32le(uint8_t *p, uint32_t v)
{
    p[0] = (uint8_t)v;
    p[1] = (uint8_t)(v >> 8);
    p[2] = (uint8_t)(v >> 16);
    p[3] = (uint8_t)(v >> 24);
}

static uint32_t ref_div255_s(uint32_t x)
{
    return (x + 1u + (x >> 8)) >> 8;
}

static uint32_t ref_div_round(uint32_t x)
{
    return (x + 127u) / 255u;
}

static uint32_t ref_scale_u16(uint32_t v, uint32_t f)
{
    uint16_t x = (uint16_t)((uint16_t)v * (uint16_t)f + (uint16_t)127);
    uint16_t s = (uint16_t)(x + 1u + (x >> 8));
    return (uint32_t)(s >> 8);
}

static uint8_t ref_min255(uint32_t v)
{
    return (uint8_t)(v > 255u ? 255u : v);
}

static float ref_clamp01(float v)
{
    if (v < 0.0f) return 0.0f;
    if (v > 1.0f) return 1.0f;
    return v;
}

static uint8_t ref_byte(float v)
{
    float x = v * 255.0f + 0.5f;
    if (!(x > 0.0f)) return 0;
    if (x >= 255.0f) return 255;
    return (uint8_t)x;
}

static uint8_t ref_round_u8(double v)
{
    if (!(v > 0.0)) return 0;
    if (v >= 255.0) return 255;
    double fl = (double)(uint64_t)v;
    double frac = v - fl;
    uint32_t r = (uint32_t)fl + (frac >= 0.5 ? 1u : 0u);
    return (uint8_t)(r > 255u ? 255u : r);
}

static float ref_next_float(float v)
{
    union { float f; uint32_t u; } c;
    c.f = v;
    c.u += (c.u & 0x80000000u) ? 0xFFFFFFFFu : 1u;
    return c.f;
}

static float ref_prev_float(float v)
{
    union { float f; uint32_t u; } c;
    c.f = v;
    c.u += (c.u & 0x80000000u) ? 1u : 0xFFFFFFFFu;
    return c.f;
}

static float ref_sqrtf(float x)
{
    if (!(x > 0.0f)) return x;
    union { float f; uint32_t u; } c;
    c.f = x;
    c.u = (c.u >> 1) + 0x1FC00000u;
    double d = (double)x;
    double y = (double)c.f;
    for (int i = 0; i < 40; i++) y = 0.5 * (y + d / y);
    float r = (float)y;
    while ((double)r * (double)r > d) r = ref_prev_float(r);
    float nx = ref_next_float(r);
    double mid = ((double)r + (double)nx) * 0.5;
    while (mid * mid < d) {
        r = nx;
        nx = ref_next_float(r);
        mid = ((double)r + (double)nx) * 0.5;
    }
    return r;
}

static uint32_t ref_grad_index(float t)
{
    float tc = ref_clamp01(t);
    float v = tc * 1023.0f + 0.5f;
    if (!(v > 0.0f)) return 0;
    if (v >= 4294967295.0f) return 0xFFFFFFFFu;
    return (uint32_t)v;
}

static void ref_over_prem(uint8_t *q, uint32_t prem, uint32_t inv)
{
    uint32_t x = load_u32le(q);
    uint32_t lo = ((x & 0x00FF00FFu) * inv) >> 8 & 0x00FF00FFu;
    uint32_t hi = (((x >> 8) & 0x00FF00FFu) * inv) >> 8 & 0x00FF00FFu;
    store_u32le(q, prem + (lo | (hi << 8)));
}

static void ref_paint_solid_row(uint8_t *data, const float *cov, float cr, float cg, float cb, float ca, size_t n)
{
    for (size_t i = 0; i < n; i++) {
        float a = ref_clamp01(cov[i]);
        float sa = ref_clamp01(ca * a);
        float inv = 1.0f - sa;
        uint8_t *q = data + i * 4;
        float d0 = (float)q[0] / 255.0f;
        float d1 = (float)q[1] / 255.0f;
        float d2 = (float)q[2] / 255.0f;
        float d3 = (float)q[3] / 255.0f;
        q[0] = ref_byte(cr * sa + d0 * inv);
        q[1] = ref_byte(cg * sa + d1 * inv);
        q[2] = ref_byte(cb * sa + d2 * inv);
        q[3] = ref_byte(sa + d3 * inv);
    }
}

static void ref_blit_srover(const uint8_t *s, uint8_t *d, size_t n, double op, bool full)
{
    for (size_t i = 0; i + 4 <= n; i += 4) {
        float sa = (float)s[i + 3] / 255.0f;
        if (sa <= 0.0f) continue;
        sa *= (float)op;
        double inv = 1.0 - (double)sa;
        if (full) {
            d[i] = ref_round_u8((double)s[i] + (double)d[i] * inv);
            d[i + 1] = ref_round_u8((double)s[i + 1] + (double)d[i + 1] * inv);
            d[i + 2] = ref_round_u8((double)s[i + 2] + (double)d[i + 2] * inv);
            d[i + 3] = ref_round_u8((double)s[i + 3] + (double)d[i + 3] * inv);
        } else {
            d[i] = ref_round_u8((double)s[i] * op + (double)d[i] * inv);
            d[i + 1] = ref_round_u8((double)s[i + 1] * op + (double)d[i + 1] * inv);
            d[i + 2] = ref_round_u8((double)s[i + 2] * op + (double)d[i + 2] * inv);
            d[i + 3] = ref_round_u8((double)sa * 255.0 + (double)d[i + 3] * inv);
        }
    }
}

static void ref_blit_dest_in_u8(const uint8_t *f, uint8_t *d, size_t n)
{
    for (size_t i = 0; i + 4 <= n; i += 4) {
        uint32_t fa = f[i >> 2];
        if (fa == 255) continue;
        for (size_t c = 0; c < 4; c++) d[i + c] = ref_min255((d[i + c] * fa + 127) / 255);
    }
}

static void ref_blit_dest_in(const uint8_t *s, uint8_t *d, size_t n)
{
    for (size_t i = 0; i + 4 <= n; i += 4) {
        uint32_t sa = s[i + 3];
        if (sa == 255) continue;
        for (size_t c = 0; c < 4; c++) d[i + c] = ref_min255((d[i + c] * sa + 127) / 255);
    }
}

static void ref_blit_dest_out(const uint8_t *s, uint8_t *d, size_t n)
{
    for (size_t i = 0; i + 4 <= n; i += 4) {
        float sa = (float)s[i + 3] / 255.0f;
        float inv = 1.0f - sa;
        for (size_t c = 0; c < 4; c++) {
            float dv = (float)d[i + c] / 255.0f;
            d[i + c] = ref_round_u8((double)(dv * inv * 255.0f));
        }
    }
}

static void ref_grad_lut_fill(uint8_t *data, float t0, float dt, size_t n, const uint32_t *lut, uint32_t *out)
{
    size_t nvec = n & ~(size_t)3;
    for (size_t p = 0; p < nvec; p++) {
        float t = t0 + (float)p * dt;
        uint32_t v = lut[ref_grad_index(t)];
        store_u32le(data + p * 4, v);
        if (out) out[p] = v;
    }
}

static void ref_rgrad_lut_fill(uint8_t *data, float base_lx, float base_ly, float ax, float ay, float inv_r, size_t n, const uint32_t *lut, uint32_t *out)
{
    size_t nvec = n & ~(size_t)3;
    for (size_t p = 0; p < nvec; p++) {
        float k = (float)p;
        float lx = base_lx + k * ax;
        float ly = base_ly + k * ay;
        float t = ref_sqrtf(lx * lx + ly * ly) * inv_r;
        uint32_t v = lut[ref_grad_index(t)];
        store_u32le(data + p * 4, v);
        if (out) out[p] = v;
    }
}

static void ref_grad_lut_span(uint8_t *data, float t0, float dt, size_t n, const uint32_t *lut, uint32_t cova, uint32_t *out)
{
    uint32_t c = cova & 0xffffu;
    size_t nvec = n & ~(size_t)3;
    for (size_t p = 0; p < nvec; p++) {
        float t = t0 + (float)p * dt;
        uint32_t pv = lut[ref_grad_index(t)];
        uint8_t s[4];
        if (cova == 255) {
            s[0] = (uint8_t)pv;
            s[1] = (uint8_t)(pv >> 8);
            s[2] = (uint8_t)(pv >> 16);
            s[3] = (uint8_t)(pv >> 24);
            if (out) out[p] = pv;
        } else {
            s[0] = (uint8_t)ref_scale_u16(pv & 0xff, c);
            s[1] = (uint8_t)ref_scale_u16((pv >> 8) & 0xff, c);
            s[2] = (uint8_t)ref_scale_u16((pv >> 16) & 0xff, c);
            s[3] = (uint8_t)ref_scale_u16((pv >> 24) & 0xff, c);
            if (out) out[p] = (uint32_t)s[0] | ((uint32_t)s[1] << 8) | ((uint32_t)s[2] << 16) | ((uint32_t)s[3] << 24);
        }
        uint32_t inv = 256 - s[3];
        for (size_t k = 0; k < 4; k++) {
            uint8_t *q = data + p * 4 + k;
            q[0] = ref_min255(s[k] + ((q[0] * inv) >> 8));
        }
    }
}

static void ref_rgrad_lut_span(uint8_t *data, float base_lx, float base_ly, float ax, float ay, float inv_r, size_t n, const uint32_t *lut, uint32_t cova, uint32_t *out)
{
    uint32_t c = cova & 0xffffu;
    size_t nvec = n & ~(size_t)3;
    for (size_t p = 0; p < nvec; p++) {
        float k = (float)p;
        float lx = base_lx + k * ax;
        float ly = base_ly + k * ay;
        float t = ref_sqrtf(lx * lx + ly * ly) * inv_r;
        uint32_t pv = lut[ref_grad_index(t)];
        uint8_t s[4];
        if (cova == 255) {
            s[0] = (uint8_t)pv;
            s[1] = (uint8_t)(pv >> 8);
            s[2] = (uint8_t)(pv >> 16);
            s[3] = (uint8_t)(pv >> 24);
            if (out) out[p] = pv;
        } else {
            s[0] = (uint8_t)ref_scale_u16(pv & 0xff, c);
            s[1] = (uint8_t)ref_scale_u16((pv >> 8) & 0xff, c);
            s[2] = (uint8_t)ref_scale_u16((pv >> 16) & 0xff, c);
            s[3] = (uint8_t)ref_scale_u16((pv >> 24) & 0xff, c);
            if (out) out[p] = (uint32_t)s[0] | ((uint32_t)s[1] << 8) | ((uint32_t)s[2] << 16) | ((uint32_t)s[3] << 24);
        }
        uint32_t inv = 256 - s[3];
        for (size_t k = 0; k < 4; k++) {
            uint8_t *q = data + p * 4 + k;
            q[0] = ref_min255(s[k] + ((q[0] * inv) >> 8));
        }
    }
}

static void ref_grad_lut_cov_span(uint8_t *data, float t0, float dt, size_t n, const uint32_t *lut, const uint8_t *cov)
{
    size_t nvec = n & ~(size_t)3;
    for (size_t p = 0; p < nvec; p += 4) {
        uint32_t cov4 = load_u32le(cov + p);
        if (cov4 == 0) continue;
        for (size_t lane = 0; lane < 4; lane++) {
            float t = t0 + (float)(p + lane) * dt;
            uint32_t pv = lut[ref_grad_index(t)];
            uint32_t c = (cov4 >> (lane * 8)) & 0xffu;
            uint8_t s[4];
            for (size_t k = 0; k < 4; k++) {
                uint32_t b = (pv >> (k * 8)) & 0xffu;
                s[k] = (uint8_t)(cov4 == 0xFFFFFFFFu ? b : ref_div255_s(b * c + 127));
            }
            uint32_t inv = 256 - s[3];
            uint8_t *q = data + (p + lane) * 4;
            for (size_t k = 0; k < 4; k++) q[k] = ref_min255(s[k] + ((q[k] * inv) >> 8));
        }
    }
}

static void ref_rgrad_lut_cov_span(uint8_t *data, float base_lx, float base_ly, float ax, float ay, float inv_r, size_t n, const uint32_t *lut, const uint8_t *cov)
{
    size_t nvec = n & ~(size_t)3;
    for (size_t p = 0; p < nvec; p += 4) {
        uint32_t cov4 = load_u32le(cov + p);
        if (cov4 == 0) continue;
        for (size_t lane = 0; lane < 4; lane++) {
            float k = (float)(p + lane);
            float lx = base_lx + k * ax;
            float ly = base_ly + k * ay;
            float t = ref_sqrtf(lx * lx + ly * ly) * inv_r;
            uint32_t pv = lut[ref_grad_index(t)];
            uint32_t c = (cov4 >> (lane * 8)) & 0xffu;
            uint8_t s[4];
            for (size_t j = 0; j < 4; j++) {
                uint32_t b = (pv >> (j * 8)) & 0xffu;
                s[j] = (uint8_t)(cov4 == 0xFFFFFFFFu ? b : ref_div255_s(b * c + 127));
            }
            uint32_t inv = 256 - s[3];
            uint8_t *q = data + (p + lane) * 4;
            for (size_t j = 0; j < 4; j++) q[j] = ref_min255(s[j] + ((q[j] * inv) >> 8));
        }
    }
}

static void ref_solid_cov_row(uint8_t *data, const uint8_t *cov, uint32_t col, size_t n)
{
    uint32_t a8 = (col >> 24) & 0xff;
    if (a8 == 0) return;
    for (size_t i = 0; i < n; i++) {
        uint32_t sa = ref_div_round(a8 * cov[i]);
        if (sa == 0) continue;
        uint8_t s[4];
        s[0] = (uint8_t)ref_min255(ref_div_round((col & 0xff) * sa));
        s[1] = (uint8_t)ref_min255(ref_div_round(((col >> 8) & 0xff) * sa));
        s[2] = (uint8_t)ref_min255(ref_div_round(((col >> 16) & 0xff) * sa));
        s[3] = (uint8_t)sa;
        uint32_t inv = 256 - sa;
        uint8_t *q = data + i * 4;
        for (size_t k = 0; k < 4; k++) q[k] = ref_min255(s[k] + ((q[k] * inv) >> 8));
    }
}

static void ref_solid_span_small(uint8_t *data, uint32_t col, uint32_t cova, size_t n)
{
    uint32_t cov8 = cova & 0xff;
    uint32_t a8 = (col >> 24) & 0xff;
    if (cov8 == 0 || a8 == 0) return;
    uint32_t sa = a8 == 255 ? cov8 : ref_div_round(a8 * cov8);
    uint8_t s[4];
    s[0] = (uint8_t)ref_min255(ref_div_round((col & 0xff) * sa));
    s[1] = (uint8_t)ref_min255(ref_div_round(((col >> 8) & 0xff) * sa));
    s[2] = (uint8_t)ref_min255(ref_div_round(((col >> 16) & 0xff) * sa));
    s[3] = (uint8_t)(sa & 0xff);
    uint32_t prem = (uint32_t)s[0] | ((uint32_t)s[1] << 8) | ((uint32_t)s[2] << 16) | ((uint32_t)s[3] << 24);
    if (sa == 255) {
        for (size_t i = 0; i < n; i++) store_u32le(data + i * 4, prem);
        return;
    }
    uint32_t inv = 256 - sa;
    for (size_t i = 0; i < n; i++) ref_over_prem(data + i * 4, prem, inv);
}

static void ref_solid_grad_span(uint8_t *data, uint32_t col, uint32_t cova, size_t n)
{
    uint32_t cov8 = cova & 0xff;
    uint32_t a8 = (col >> 24) & 0xff;
    uint32_t sa = a8 == 255 ? cov8 : ref_div_round(a8 * cov8);
    if (sa == 0) return;
    uint8_t s[4];
    s[0] = (uint8_t)ref_min255(ref_div_round((col & 0xff) * sa));
    s[1] = (uint8_t)ref_min255(ref_div_round(((col >> 8) & 0xff) * sa));
    s[2] = (uint8_t)ref_min255(ref_div_round(((col >> 16) & 0xff) * sa));
    s[3] = (uint8_t)sa;
    if (sa == 255) {
        for (size_t i = 0; i < n; i++) {
            uint8_t *q = data + i * 4;
            q[0] = s[0];
            q[1] = s[1];
            q[2] = s[2];
            q[3] = 255;
        }
        return;
    }
    uint32_t inv = 256 - sa;
    for (size_t i = 0; i < n; i++) {
        uint8_t *q = data + i * 4;
        for (size_t k = 0; k < 4; k++) q[k] = ref_min255(s[k] + ((q[k] * inv) >> 8));
    }
}

static void ref_blend_prem_span(uint8_t *data, uint32_t prem_px, uint32_t cova, size_t n)
{
    uint32_t cov8 = cova & 0xff;
    uint32_t a8 = (prem_px >> 24) & 0xff;
    if (cov8 == 0 || a8 == 0) return;
    uint32_t sa = ref_div_round(a8 * cov8);
    if (sa == 0) return;
    uint8_t s[4];
    s[0] = (uint8_t)ref_div_round((prem_px & 0xff) * cov8);
    s[1] = (uint8_t)ref_div_round(((prem_px >> 8) & 0xff) * cov8);
    s[2] = (uint8_t)ref_div_round(((prem_px >> 16) & 0xff) * cov8);
    s[3] = (uint8_t)sa;
    if (sa == 255) {
        for (size_t i = 0; i < n; i++) {
            uint8_t *q = data + i * 4;
            q[0] = s[0];
            q[1] = s[1];
            q[2] = s[2];
            q[3] = 255;
        }
        return;
    }
    uint32_t prem = (uint32_t)s[0] | ((uint32_t)s[1] << 8) | ((uint32_t)s[2] << 16) | ((uint32_t)sa << 24);
    uint32_t inv = 256 - sa;
    for (size_t i = 0; i < n; i++) ref_over_prem(data + i * 4, prem, inv);
}

static void test_over_prem(void)
{
    for (int trial = 0; trial < 2000; trial++) {
        uint8_t got[4];
        uint8_t want[4];
        for (int i = 0; i < 4; i++) got[i] = want[i] = rnd_u8();
        uint32_t prem = rnd();
        uint32_t inv = rnd_range(2) ? rnd_range(257) : rnd();
        tgs_paint_simd_over_prem_px(got, prem, inv);
        ref_over_prem(want, prem, inv);
        check_bytes("over_prem_px", got, want, 4);
    }
}

static void test_paint_solid_row(void)
{
    static const float cov_edge[] = {-0.5f, -0.0f, 0.0f, 0.25f, 0.5f, 0.75f, 1.0f, 1.5f};
    for (int trial = 0; trial < 800; trial++) {
        size_t n = rnd_range(MAX_N);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        float cov[MAX_N];
        for (size_t i = 0; i < n; i++) {
            cov[i] = rnd_range(3) == 0 ? cov_edge[rnd_range(sizeof cov_edge / sizeof cov_edge[0])] : rnd_float(-0.2f, 1.2f);
        }
        for (size_t i = 0; i < sizeof got; i++) got[i] = want[i] = (i < n * 4) ? rnd_u8() : 0xA5;
        float cr = rnd_range(2) ? rnd_float(0.0f, 1.0f) : (float)rnd_range(2);
        float cg = rnd_range(2) ? rnd_float(0.0f, 1.0f) : (float)rnd_range(2);
        float cb = rnd_range(2) ? rnd_float(0.0f, 1.0f) : (float)rnd_range(2);
        float ca = rnd_range(2) ? rnd_float(0.0f, 1.0f) : (float)rnd_range(2);
        tgs_paint_simd_paint_solid_row(got, cov, cr, cg, cb, ca, n);
        ref_paint_solid_row(want, cov, cr, cg, cb, ca, n);
        check_bytes("paint_solid_row", got, want, sizeof got);
    }
}

static void test_blit_srover(void)
{
    static const double ops[] = {0.0, 0.25, 0.5, 1.0};
    for (int trial = 0; trial < 600; trial++) {
        size_t n = 4 * rnd_range(MAX_N / 4 + 1);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        uint8_t src[MAX_N * 4];
        for (size_t i = 0; i < n; i++) {
            src[i] = rnd_range(3) == 0 ? (uint8_t)(rnd_range(2) ? 0 : 255) : rnd_u8();
            got[i] = want[i] = rnd_u8();
        }
        for (size_t i = n; i < sizeof got; i++) got[i] = want[i] = 0xA5;
        double op = rnd_range(2) ? ops[rnd_range(4)] : (double)rnd_range(101) / 100.0;
        bool full = rnd_range(2) != 0;
        tgs_paint_simd_blit_srover(src, got, n, op, full);
        ref_blit_srover(src, want, n, op, full);
        check_bytes(full ? "blit_srover_full" : "blit_srover_op", got, want, sizeof got);
    }
}

static void test_blit_dest_in_u8(void)
{
    for (int trial = 0; trial < 400; trial++) {
        size_t n = 4 * rnd_range(MAX_N / 4 + 1);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        uint8_t f[MAX_N];
        for (size_t i = 0; i < n / 4; i++) f[i] = rnd_range(3) == 0 ? (uint8_t)(rnd_range(2) ? 0 : 255) : rnd_u8();
        for (size_t i = 0; i < n; i++) got[i] = want[i] = rnd_u8();
        for (size_t i = n; i < sizeof got; i++) got[i] = want[i] = 0xA5;
        tgs_paint_simd_blit_dest_in_u8(f, got, n);
        ref_blit_dest_in_u8(f, want, n);
        check_bytes("blit_dest_in_u8", got, want, sizeof got);
    }
}

static void test_blit_dest_in(void)
{
    for (int trial = 0; trial < 400; trial++) {
        size_t n = 4 * rnd_range(MAX_N / 4 + 1);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        uint8_t src[MAX_N * 4];
        for (size_t i = 0; i < n; i++) {
            src[i] = rnd_u8();
            if ((i & 3) == 3 && rnd_range(3) == 0) src[i] = rnd_range(2) ? 0 : 255;
            got[i] = want[i] = rnd_u8();
        }
        for (size_t i = n; i < sizeof got; i++) got[i] = want[i] = 0xA5;
        tgs_paint_simd_blit_dest_in(src, got, n);
        ref_blit_dest_in(src, want, n);
        check_bytes("blit_dest_in", got, want, sizeof got);
    }
}

static void test_blit_dest_out(void)
{
    for (int trial = 0; trial < 400; trial++) {
        size_t n = 4 * rnd_range(MAX_N / 4 + 1);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        uint8_t src[MAX_N * 4];
        for (size_t i = 0; i < n; i++) {
            src[i] = rnd_u8();
            if ((i & 3) == 3 && rnd_range(3) == 0) src[i] = rnd_range(2) ? 0 : 255;
            got[i] = want[i] = rnd_u8();
        }
        for (size_t i = n; i < sizeof got; i++) got[i] = want[i] = 0xA5;
        tgs_paint_simd_blit_dest_out(src, got, n);
        ref_blit_dest_out(src, want, n);
        check_bytes("blit_dest_out", got, want, sizeof got);
    }
}

static void fill_lut(uint32_t *lut)
{
    for (size_t i = 0; i < 1024; i++) {
        uint32_t v = rnd();
        if (rnd_range(4) == 0) v = (v & 0x00FFFFFFu) | ((uint32_t)rnd_range(2) << 31);
        if (rnd_range(5) == 0) v = (v & 0x00FFFFFFu);
        lut[i] = v;
    }
}

static void test_grad_lut_fill(void)
{
    uint32_t lut[1024];
    fill_lut(lut);
    for (int trial = 0; trial < 400; trial++) {
        size_t n = rnd_range(MAX_N);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        uint32_t got_out[MAX_N + GUARD / 4];
        uint32_t want_out[MAX_N + GUARD / 4];
        for (size_t i = 0; i < sizeof got; i++) got[i] = want[i] = rnd_u8();
        for (size_t i = 0; i < MAX_N + GUARD / 4; i++) got_out[i] = want_out[i] = rnd();
        float t0 = rnd_float(-0.5f, 1.5f);
        float dt = rnd_float(-0.1f, 0.1f);
        bool use_out = rnd_range(2) != 0;
        tgs_paint_simd_grad_lut_fill(got, t0, dt, n, lut, use_out ? got_out : 0);
        ref_grad_lut_fill(want, t0, dt, n, lut, use_out ? want_out : 0);
        check_bytes("grad_lut_fill data", got, want, sizeof got);
        check_bytes("grad_lut_fill out", (const uint8_t *)got_out, (const uint8_t *)want_out, sizeof got_out);
    }
}

static void test_rgrad_lut_fill(void)
{
    uint32_t lut[1024];
    fill_lut(lut);
    for (int trial = 0; trial < 400; trial++) {
        size_t n = rnd_range(MAX_N);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        uint32_t got_out[MAX_N + GUARD / 4];
        uint32_t want_out[MAX_N + GUARD / 4];
        for (size_t i = 0; i < sizeof got; i++) got[i] = want[i] = rnd_u8();
        for (size_t i = 0; i < MAX_N + GUARD / 4; i++) got_out[i] = want_out[i] = rnd();
        float blx = rnd_float(-2.0f, 2.0f);
        float bly = rnd_float(-2.0f, 2.0f);
        float ax = rnd_float(-0.2f, 0.2f);
        float ay = rnd_float(-0.2f, 0.2f);
        float inv_r = rnd_float(0.1f, 3.0f);
        bool use_out = rnd_range(2) != 0;
        tgs_paint_simd_rgrad_lut_fill(got, blx, bly, ax, ay, inv_r, n, lut, use_out ? got_out : 0);
        ref_rgrad_lut_fill(want, blx, bly, ax, ay, inv_r, n, lut, use_out ? want_out : 0);
        check_bytes("rgrad_lut_fill data", got, want, sizeof got);
        check_bytes("rgrad_lut_fill out", (const uint8_t *)got_out, (const uint8_t *)want_out, sizeof got_out);
    }
}

static void test_grad_lut_span(void)
{
    static const uint32_t covas[] = {0, 1, 64, 127, 128, 200, 254, 255, 256, 300};
    uint32_t lut[1024];
    fill_lut(lut);
    for (int trial = 0; trial < 400; trial++) {
        size_t n = rnd_range(MAX_N);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        uint32_t got_out[MAX_N + GUARD / 4];
        uint32_t want_out[MAX_N + GUARD / 4];
        for (size_t i = 0; i < sizeof got; i++) got[i] = want[i] = rnd_u8();
        for (size_t i = 0; i < MAX_N + GUARD / 4; i++) got_out[i] = want_out[i] = rnd();
        float t0 = rnd_float(-0.5f, 1.5f);
        float dt = rnd_float(-0.1f, 0.1f);
        uint32_t cova = rnd_range(2) ? covas[rnd_range(sizeof covas / sizeof covas[0])] : rnd();
        bool use_out = rnd_range(2) != 0;
        tgs_paint_simd_grad_lut_span(got, t0, dt, n, lut, cova, use_out ? got_out : 0);
        ref_grad_lut_span(want, t0, dt, n, lut, cova, use_out ? want_out : 0);
        check_bytes("grad_lut_span data", got, want, sizeof got);
        check_bytes("grad_lut_span out", (const uint8_t *)got_out, (const uint8_t *)want_out, sizeof got_out);
    }
}

static void test_rgrad_lut_span(void)
{
    static const uint32_t covas[] = {0, 1, 64, 127, 128, 200, 254, 255, 256, 300};
    uint32_t lut[1024];
    fill_lut(lut);
    for (int trial = 0; trial < 400; trial++) {
        size_t n = rnd_range(MAX_N);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        uint32_t got_out[MAX_N + GUARD / 4];
        uint32_t want_out[MAX_N + GUARD / 4];
        for (size_t i = 0; i < sizeof got; i++) got[i] = want[i] = rnd_u8();
        for (size_t i = 0; i < MAX_N + GUARD / 4; i++) got_out[i] = want_out[i] = rnd();
        float blx = rnd_float(-2.0f, 2.0f);
        float bly = rnd_float(-2.0f, 2.0f);
        float ax = rnd_float(-0.2f, 0.2f);
        float ay = rnd_float(-0.2f, 0.2f);
        float inv_r = rnd_float(0.1f, 3.0f);
        uint32_t cova = rnd_range(2) ? covas[rnd_range(sizeof covas / sizeof covas[0])] : rnd();
        bool use_out = rnd_range(2) != 0;
        tgs_paint_simd_rgrad_lut_span(got, blx, bly, ax, ay, inv_r, n, lut, cova, use_out ? got_out : 0);
        ref_rgrad_lut_span(want, blx, bly, ax, ay, inv_r, n, lut, cova, use_out ? want_out : 0);
        check_bytes("rgrad_lut_span data", got, want, sizeof got);
        check_bytes("rgrad_lut_span out", (const uint8_t *)got_out, (const uint8_t *)want_out, sizeof got_out);
    }
}

static void fill_cov(uint8_t *cov, size_t n)
{
    uint32_t mode = (uint32_t)rnd_range(5);
    for (size_t i = 0; i < n; i++) {
        switch (mode) {
            case 0: cov[i] = 0; break;
            case 1: cov[i] = 255; break;
            case 2: cov[i] = (uint8_t)(n ? (i * 255) / n : 0); break;
            case 3: cov[i] = (uint8_t)(rnd_range(2) ? 255 : 0); break;
            default: cov[i] = rnd_u8(); break;
        }
    }
}

static void test_grad_lut_cov_span(void)
{
    uint32_t lut[1024];
    fill_lut(lut);
    for (int trial = 0; trial < 500; trial++) {
        size_t n = rnd_range(MAX_N);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        uint8_t cov[MAX_N];
        for (size_t i = 0; i < sizeof got; i++) got[i] = want[i] = rnd_u8();
        fill_cov(cov, n);
        float t0 = rnd_float(-0.5f, 1.5f);
        float dt = rnd_float(-0.1f, 0.1f);
        tgs_paint_simd_grad_lut_cov_span(got, t0, dt, n, lut, cov);
        ref_grad_lut_cov_span(want, t0, dt, n, lut, cov);
        check_bytes("grad_lut_cov_span", got, want, sizeof got);
    }
}

static void test_rgrad_lut_cov_span(void)
{
    uint32_t lut[1024];
    fill_lut(lut);
    for (int trial = 0; trial < 500; trial++) {
        size_t n = rnd_range(MAX_N);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        uint8_t cov[MAX_N];
        for (size_t i = 0; i < sizeof got; i++) got[i] = want[i] = rnd_u8();
        fill_cov(cov, n);
        float blx = rnd_float(-2.0f, 2.0f);
        float bly = rnd_float(-2.0f, 2.0f);
        float ax = rnd_float(-0.2f, 0.2f);
        float ay = rnd_float(-0.2f, 0.2f);
        float inv_r = rnd_float(0.1f, 3.0f);
        tgs_paint_simd_rgrad_lut_cov_span(got, blx, bly, ax, ay, inv_r, n, lut, cov);
        ref_rgrad_lut_cov_span(want, blx, bly, ax, ay, inv_r, n, lut, cov);
        check_bytes("rgrad_lut_cov_span", got, want, sizeof got);
    }
}

static uint32_t rnd_col(void)
{
    uint32_t a;
    switch (rnd_range(3)) {
        case 0: a = 0; break;
        case 1: a = 255; break;
        default: a = rnd_range(256); break;
    }
    return (uint32_t)rnd_u8() | ((uint32_t)rnd_u8() << 8) | ((uint32_t)rnd_u8() << 16) | (a << 24);
}

static void test_solid_cov_row(void)
{
    for (int trial = 0; trial < 500; trial++) {
        size_t n = rnd_range(MAX_N);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        uint8_t cov[MAX_N];
        for (size_t i = 0; i < sizeof got; i++) got[i] = want[i] = rnd_u8();
        fill_cov(cov, n);
        uint32_t col = rnd_col();
        if (rnd_range(4) == 0) col = 0xFFFFFFFFu;
        tgs_paint_simd_solid_cov_row(got, cov, col, n);
        ref_solid_cov_row(want, cov, col, n);
        check_bytes("solid_cov_row", got, want, sizeof got);
    }
}

static void test_solid_span_small(void)
{
    static const uint32_t covas[] = {0, 1, 64, 128, 200, 255, 300};
    for (int trial = 0; trial < 500; trial++) {
        size_t n = rnd_range(MAX_N);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        for (size_t i = 0; i < sizeof got; i++) got[i] = want[i] = rnd_u8();
        uint32_t col = rnd_col();
        uint32_t cova = covas[rnd_range(sizeof covas / sizeof covas[0])];
        tgs_paint_simd_solid_span_small(got, col, cova, n);
        ref_solid_span_small(want, col, cova, n);
        check_bytes("solid_span_small", got, want, sizeof got);
    }
}

static void test_solid_grad_span(void)
{
    static const uint32_t covas[] = {0, 1, 64, 128, 200, 255, 300};
    for (int trial = 0; trial < 500; trial++) {
        size_t n = rnd_range(MAX_N);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        for (size_t i = 0; i < sizeof got; i++) got[i] = want[i] = rnd_u8();
        uint32_t col = rnd_col();
        if (rnd_range(4) == 0) col = 0xFFFFFFFFu;
        uint32_t cova = covas[rnd_range(sizeof covas / sizeof covas[0])];
        tgs_paint_simd_solid_grad_span(got, col, cova, n);
        ref_solid_grad_span(want, col, cova, n);
        check_bytes("solid_grad_span", got, want, sizeof got);
    }
}

static void test_blend_prem_span(void)
{
    static const uint32_t covas[] = {0, 1, 64, 128, 200, 255, 300};
    for (int trial = 0; trial < 500; trial++) {
        size_t n = rnd_range(MAX_N);
        uint8_t got[MAX_N * 4 + GUARD];
        uint8_t want[MAX_N * 4 + GUARD];
        for (size_t i = 0; i < sizeof got; i++) got[i] = want[i] = rnd_u8();
        uint32_t prem_px = rnd();
        switch (rnd_range(4)) {
            case 0: prem_px = 0; break;
            case 1: prem_px = 0xFFFFFFFFu; break;
            case 2: prem_px &= 0x00FFFFFFu; break;
            default: break;
        }
        uint32_t cova = covas[rnd_range(sizeof covas / sizeof covas[0])];
        tgs_paint_simd_blend_prem_span(got, prem_px, cova, n);
        ref_blend_prem_span(want, prem_px, cova, n);
        check_bytes("blend_prem_span", got, want, sizeof got);
    }
}

static void test_edges(void)
{
    uint8_t data[16];
    float covf[4] = {1.0f, 1.0f, 1.0f, 1.0f};
    memset(data, 0, sizeof data);
    tgs_paint_simd_paint_solid_row(data, covf, 1.0f, 0.0f, 0.0f, 1.0f, 4);
    uint8_t full_red[4] = {255, 0, 0, 255};
    check_bytes("paint_solid_row full red", data, full_red, 4);

    memset(data, 0, sizeof data);
    tgs_paint_simd_over_prem_px(data, 0xFFFFFFFFu, 255);
    uint8_t sat[4] = {255, 255, 255, 255};
    check_bytes("over_prem saturation", data, sat, 4);

    memset(data, 0x10, sizeof data);
    tgs_paint_simd_solid_grad_span(data, 0xFFFFFFFFu, 255, 4);
    check_bytes("solid_grad_span opaque", data, sat, 4);

    memset(data, 0x10, sizeof data);
    tgs_paint_simd_solid_span_small(data, 0xFFFFFFFFu, 255, 4);
    check_bytes("solid_span_small opaque", data, sat, 4);

    memset(data, 0x10, sizeof data);
    tgs_paint_simd_blend_prem_span(data, 0xFFFFFFFFu, 255, 4);
    check_bytes("blend_prem_span opaque", data, sat, 4);

    uint8_t opaque[4] = {0x10, 0x10, 0x10, 255};
    uint8_t transparent[4] = {0x10, 0x10, 0x10, 0};

    memcpy(data, opaque, 4);
    tgs_paint_simd_blit_dest_in(data, data, 4);
    check_bytes("blit_dest_in opaque source", data, opaque, 4);

    memcpy(data, transparent, 4);
    tgs_paint_simd_blit_dest_out(data, data, 4);
    check_bytes("blit_dest_out transparent source", data, transparent, 4);

    uint8_t factor255[4] = {255, 0x10, 0x10, 0x10};
    memcpy(data, factor255, 4);
    tgs_paint_simd_blit_dest_in_u8(data, data, 4);
    check_bytes("blit_dest_in_u8 opaque factor", data, factor255, 4);

    memcpy(data, transparent, 4);
    tgs_paint_simd_blit_srover(data, data, 4, 0.5, true);
    check_bytes("blit_srover transparent source", data, transparent, 4);

    memset(data, 0, sizeof data);
    tgs_paint_simd_solid_grad_span(data, 0, 0, 0);
    tgs_paint_simd_solid_span_small(data, 0, 0, 0);
    tgs_paint_simd_blend_prem_span(data, 0, 0, 0);
    tgs_paint_simd_solid_cov_row(data, 0, 0, 0);
    tgs_paint_simd_blit_srover(data, data, 0, 1.0, false);
    tgs_paint_simd_blit_dest_in(data, data, 0);
    tgs_paint_simd_blit_dest_in_u8(data, data, 0);
    tgs_paint_simd_blit_dest_out(data, data, 0);
    tgs_paint_simd_paint_solid_row(data, covf, 0, 0, 0, 0, 0);
}

int main(void)
{
    test_over_prem();
    test_paint_solid_row();
    test_blit_srover();
    test_blit_dest_in_u8();
    test_blit_dest_in();
    test_blit_dest_out();
    test_grad_lut_fill();
    test_rgrad_lut_fill();
    test_grad_lut_span();
    test_rgrad_lut_span();
    test_grad_lut_cov_span();
    test_rgrad_lut_cov_span();
    test_solid_cov_row();
    test_solid_span_small();
    test_solid_grad_span();
    test_blend_prem_span();
    test_edges();
    if (g_failures) {
        printf("paint_simd tests: %d failures\n", g_failures);
        return 1;
    }
    printf("paint_simd tests: ok\n");
    return 0;
}
