#include "tgs_rast.h"
#include "tgs_cells.h"
#include "tgs_cov_cache.h"
#include "tgs_prof.h"
#include "tgs_accum.h"
#include "tgs_paint_simd.h"

#define RAST_FLATTEN_TOL 0.3
#define RAST_DENSE_MAX_PX ((size_t)160 * 160)
#define RAST_DENSE_BBOX_PX (160.0 * 160.0)
#define RAST_MAX_FLAT_SEGS 128
#define RAST_SPAN_CAPTURE_MAX TGS_COV_CACHE_SPAN_CAPTURE_MAX
#define RAST_STROKE_CACHE_CAP 8
#define RAST_ARC_TOL 0.05f
#define RAST_COS_SMOOTH 0.9951847f
#define RAST_PI 3.14159265358979323846

static double rast_k_sin(double x)
{
    double z = x * x;
    double v = z * x;
    double r = 8.33333333332248946124e-03 + z * (-1.98412698298579493134e-04 + z * (2.75573137070700676789e-06 + z * (-2.50507602534068634195e-08 + z * 1.58969099521155010221e-10)));
    return x + v * (-1.66666666666666324348e-01 + z * r);
}

static double rast_k_cos(double x)
{
    double z = x * x;
    double r = z * (4.16666666666666019037e-02 + z * (-1.38888888888741095749e-03 + z * (2.48015872894767294178e-05 + z * (-2.75573143513906633035e-07 + z * (2.08757232129817482790e-09 + z * -1.13596475577881948265e-11)))));
    double hz = 0.5 * z;
    double w = 1.0 - hz;
    return w + (((1.0 - w) - hz) + z * r);
}

static double rast_reduce_pio2(double x, int *quad)
{
    const double pio2_1 = 1.57079632673412561417e+00;
    const double pio2_1t = 6.07710050650619224932e-11;
    double fn = __builtin_floor(x * (2.0 / RAST_PI) + 0.5);
    double r = x - fn * pio2_1;
    double y = r - fn * pio2_1t;
    *quad = ((int)(int64_t)fn) & 3;
    return y;
}

static double rast_sin(double x)
{
    int q;
    double r = rast_reduce_pio2(x, &q);
    if (q == 0) return rast_k_sin(r);
    if (q == 1) return rast_k_cos(r);
    if (q == 2) return -rast_k_sin(r);
    return -rast_k_cos(r);
}

static double rast_cos(double x)
{
    int q;
    double r = rast_reduce_pio2(x, &q);
    if (q == 0) return rast_k_cos(r);
    if (q == 1) return -rast_k_sin(r);
    if (q == 2) return -rast_k_cos(r);
    return rast_k_sin(r);
}

static double rast_atan(double x)
{
    static const double atanhi[4] = {
        4.63647609000806093515e-01, 7.85398163397448278999e-01,
        9.82793723247329054082e-01, 1.57079632679489655800e+00
    };
    static const double atanlo[4] = {
        2.26987774529616870924e-17, 3.06161699786838301793e-17,
        1.39033110312309984516e-17, 6.12323399573676603587e-17
    };
    static const double aT[11] = {
        3.33333333333329318027e-01, -1.99999999998764832476e-01,
        1.42857142725034663711e-01, -1.11111104054623557880e-01,
        9.09088713343650656196e-02, -7.69187620504482999495e-02,
        6.66107313738753120669e-02, -5.83357013379057348645e-02,
        4.97687799461593236017e-02, -3.65315727442169155270e-02,
        1.62858201153657823623e-02
    };
    double ax = __builtin_fabs(x);
    int id;
    double y = ax;
    if (ax >= 1e300) {
        double r = atanhi[3] + atanlo[3];
        return x < 0.0 ? -r : r;
    }
    if (ax < 0.4375) {
        id = -1;
    } else if (ax < 0.6875) {
        id = 0;
        y = (2.0 * ax - 1.0) / (2.0 + ax);
    } else if (ax < 1.1875) {
        id = 1;
        y = (ax - 1.0) / (ax + 1.0);
    } else if (ax < 2.4375) {
        id = 2;
        y = (ax - 1.5) / (1.0 + 1.5 * ax);
    } else {
        id = 3;
        y = -1.0 / ax;
    }
    double z = y * y;
    double w = z * z;
    double s1 = z * (aT[0] + w * (aT[2] + w * (aT[4] + w * (aT[6] + w * (aT[8] + w * aT[10])))));
    double s2 = w * (aT[1] + w * (aT[3] + w * (aT[5] + w * (aT[7] + w * aT[9]))));
    if (id < 0) {
        double r = y - y * (s1 + s2);
        return x < 0.0 ? -r : r;
    }
    z = atanhi[id] - ((y * (s1 + s2) - atanlo[id]) - y);
    return x < 0.0 ? -z : z;
}

static double rast_atan2(double y, double x)
{
    if (x != x || y != y) return x + y;
    if (x == 0.0) {
        if (y > 0.0) return RAST_PI * 0.5;
        if (y < 0.0) return -RAST_PI * 0.5;
        return 0.0;
    }
    double a = rast_atan(y / x);
    if (x > 0.0) return a;
    if (y >= 0.0) return a + RAST_PI;
    return a - RAST_PI;
}

static float rast_sinf(float x)
{
    return (float)rast_sin((double)x);
}

static float rast_cosf(float x)
{
    return (float)rast_cos((double)x);
}

static float rast_atan2f(float y, float x)
{
    return (float)rast_atan2((double)y, (double)x);
}

static uint32_t f32_bits(float v);

static float f32_from_bits(uint32_t bits)
{
    float v;
    tgs_memcpy(&v, &bits, sizeof v);
    return v;
}

static float rast_hypotf(float x, float y)
{
    uint32_t ux = f32_bits(x) & 0x7fffffffu;
    uint32_t uy = f32_bits(y) & 0x7fffffffu;
    if (ux < uy) {
        uint32_t t = ux;
        ux = uy;
        uy = t;
    }
    float xa = f32_from_bits(ux);
    float ya = f32_from_bits(uy);
    if (uy == 0xffu << 23) return ya;
    if (ux >= 0xffu << 23 || uy == 0 || ux - uy >= 25u << 23) return xa + ya;
    float z = 1.0f;
    if (ux >= (0x7fu + 60u) << 23) {
        z = 0x1p90f;
        xa *= 0x1p-90f;
        ya *= 0x1p-90f;
    } else if (uy < (0x7fu - 60u) << 23) {
        z = 0x1p-90f;
        xa *= 0x1p90f;
        ya *= 0x1p90f;
    }
    return z * (float)__builtin_sqrt((double)xa * xa + (double)ya * ya);
}

static float clampf(float v, float lo, float hi)
{
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

static double clampd(double v, double lo, double hi)
{
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

static float minf2(float a, float b)
{
    return a < b ? a : b;
}

static float maxf2(float a, float b)
{
    return a > b ? a : b;
}

static double maxd2(double a, double b)
{
    return a > b ? a : b;
}

static uint32_t f32_bits(float v)
{
    uint32_t bits;
    tgs_memcpy(&bits, &v, sizeof bits);
    return bits;
}

static bool rast_grow(void **ptr, size_t *cap, size_t elem, size_t need)
{
    if (*cap >= need) return true;
    size_t next = *cap ? *cap : 8;
    while (next < need) next *= 2;
    void *mem = tgs_realloc_sized(*ptr, *cap * elem, next * elem);
    if (!mem) return false;
    *ptr = mem;
    *cap = next;
    return true;
}

bool tgs_rast_pixbuf_init(TgsRastPixBuf *buf, uint32_t w, uint32_t h)
{
    if (w != 0 && h > (uint32_t)(SIZE_MAX / w)) return false;
    size_t px = (size_t)w * (size_t)h;
    if (px > SIZE_MAX / 4) return false;
    buf->width = w;
    buf->height = h;
    buf->data = (uint8_t *)tgs_malloc(px * 4);
    buf->rx0 = (uint32_t *)tgs_malloc((size_t)h * sizeof(uint32_t));
    buf->rx1 = (uint32_t *)tgs_malloc((size_t)h * sizeof(uint32_t));
    if (!buf->data || !buf->rx0 || !buf->rx1) {
        tgs_rast_pixbuf_free(buf);
        return false;
    }
    tgs_memset(buf->data, 0, px * 4);
    for (size_t y = 0; y < h; y++) {
        buf->rx0[y] = UINT32_MAX;
        buf->rx1[y] = 0;
    }
    buf->dx0 = UINT32_MAX;
    buf->dy0 = UINT32_MAX;
    buf->dx1 = 0;
    buf->dy1 = 0;
    return true;
}

void tgs_rast_pixbuf_free(TgsRastPixBuf *buf)
{
    if (!buf) return;
    if (buf->data) tgs_free(buf->data, (size_t)buf->width * buf->height * 4);
    if (buf->rx0) tgs_free(buf->rx0, (size_t)buf->height * sizeof(uint32_t));
    if (buf->rx1) tgs_free(buf->rx1, (size_t)buf->height * sizeof(uint32_t));
    buf->width = 0;
    buf->height = 0;
    buf->data = 0;
    buf->rx0 = 0;
    buf->rx1 = 0;
    buf->dx0 = 0;
    buf->dy0 = 0;
    buf->dx1 = 0;
    buf->dy1 = 0;
}

void tgs_rast_pixbuf_mark(TgsRastPixBuf *buf, size_t y, size_t x0, size_t x1)
{
    if (x0 >= x1) return;
    uint32_t ux1 = (uint32_t)x1;
    if (ux1 > buf->width) ux1 = buf->width;
    uint32_t ux0 = (uint32_t)x0;
    if (ux0 > ux1) ux0 = ux1;
    uint32_t uy = (uint32_t)y;
    if (uy >= buf->height || ux0 >= ux1) return;
    size_t yi = uy;
    if (buf->rx0[yi] > ux0) buf->rx0[yi] = ux0;
    if (buf->rx1[yi] < ux1) buf->rx1[yi] = ux1;
    if (buf->dx0 > ux0) buf->dx0 = ux0;
    if (buf->dx1 < ux1) buf->dx1 = ux1;
    if (buf->dy0 > uy) buf->dy0 = uy;
    if (buf->dy1 <= uy) buf->dy1 = uy + 1;
}

void tgs_rast_pixbuf_mark_all(TgsRastPixBuf *buf)
{
    for (size_t y = 0; y < buf->height; y++) {
        buf->rx0[y] = 0;
        buf->rx1[y] = buf->width;
    }
    buf->dx0 = 0;
    buf->dy0 = 0;
    buf->dx1 = buf->width;
    buf->dy1 = buf->height;
}

bool tgs_rast_pixbuf_row_dirty(const TgsRastPixBuf *buf, size_t y, size_t *x0, size_t *x1)
{
    if (y >= buf->height) return false;
    uint32_t a = buf->rx0[y];
    uint32_t b = buf->rx1[y];
    if (a < b) {
        if (x0) *x0 = a;
        if (x1) *x1 = b;
        return true;
    }
    return false;
}

bool tgs_rast_pixbuf_dirty(const TgsRastPixBuf *buf, size_t *x0, size_t *y0, size_t *x1, size_t *y1)
{
    if (buf->dx0 >= buf->dx1 || buf->dy0 >= buf->dy1) return false;
    if (x0) *x0 = buf->dx0;
    if (y0) *y0 = buf->dy0;
    if (x1) *x1 = buf->dx1;
    if (y1) *y1 = buf->dy1;
    return true;
}

void tgs_rast_pixbuf_clear(TgsRastPixBuf *buf)
{
    if (buf->dy0 < buf->dy1) {
        size_t stride = (size_t)buf->width * 4;
        if (buf->dx0 == 0 && buf->dx1 == buf->width) {
            size_t a = (size_t)buf->dy0 * stride;
            size_t b = (size_t)buf->dy1 * stride;
            tgs_memset(buf->data + a, 0, b - a);
            for (size_t y = buf->dy0; y < buf->dy1; y++) {
                buf->rx0[y] = UINT32_MAX;
                buf->rx1[y] = 0;
            }
        } else {
            for (size_t y = buf->dy0; y < buf->dy1; y++) {
                uint32_t a = buf->rx0[y];
                uint32_t b = buf->rx1[y];
                if (a < b) {
                    size_t base = y * stride;
                    tgs_memset(buf->data + base + (size_t)a * 4, 0, (size_t)(b - a) * 4);
                }
                buf->rx0[y] = UINT32_MAX;
                buf->rx1[y] = 0;
            }
        }
    }
    buf->dx0 = UINT32_MAX;
    buf->dy0 = UINT32_MAX;
    buf->dx1 = 0;
    buf->dy1 = 0;
}

void tgs_rast_pixbuf_fill(TgsRastPixBuf *buf, uint8_t b)
{
    tgs_memset(buf->data, b, (size_t)buf->width * buf->height * 4);
    if (b == 0) {
        if (buf->dy0 < buf->dy1) {
            for (size_t y = buf->dy0; y < buf->dy1; y++) {
                buf->rx0[y] = UINT32_MAX;
                buf->rx1[y] = 0;
            }
        }
        buf->dx0 = UINT32_MAX;
        buf->dy0 = UINT32_MAX;
        buf->dx1 = 0;
        buf->dy1 = 0;
    } else {
        for (size_t y = 0; y < buf->height; y++) {
            buf->rx0[y] = 0;
            buf->rx1[y] = buf->width;
        }
        buf->dx0 = 0;
        buf->dy0 = 0;
        buf->dx1 = buf->width;
        buf->dy1 = buf->height;
    }
}

static void radial_row_origin(const TgsRastRadialMap *map, size_t y, float *ox, float *oy)
{
    float yf = (float)y + 0.5f;
    if (ox) *ox = map->ia * 0.5f + map->ic * yf + map->ox;
    if (oy) *oy = map->ib * 0.5f + map->id * yf + map->oy;
}

void tgs_rast_radial_row_origin(const TgsRastRadialMap *map, size_t y, float *ox, float *oy)
{
    radial_row_origin(map, y, ox, oy);
}

static float radial_at(const TgsRastRadialMap *map, float x, float y)
{
    float lx = map->ia * x + map->ic * y + map->ox;
    float ly = map->ib * x + map->id * y + map->oy;
    return __builtin_sqrtf(lx * lx + ly * ly) * map->inv_r;
}

float tgs_rast_radial_at(const TgsRastRadialMap *map, float x, float y)
{
    return radial_at(map, x, y);
}

void tgs_rast_paint_style_solid(TgsRastPaintStyle *style, TgsRastRgbaF c)
{
    style->kind = TGS_RAST_PAINT_SOLID;
    style->solid = c;
}

void tgs_rast_paint_style_linear(TgsRastPaintStyle *style, float x0, float y0, float x1, float y1, const TgsGradlutGradStops *stops)
{
    style->kind = TGS_RAST_PAINT_LINEAR;
    style->x0 = x0;
    style->y0 = y0;
    style->x1 = x1;
    style->y1 = y1;
    style->stops = *stops;
}

void tgs_rast_paint_style_radial(TgsRastPaintStyle *style, TgsRastRadialMap map, const TgsGradlutGradStops *stops)
{
    style->kind = TGS_RAST_PAINT_RADIAL;
    style->map = map;
    style->stops = *stops;
}

static void paint_style_sample(const TgsRastPaintStyle *style, float x, float y, TgsRastRgbaF *out)
{
    switch (style->kind) {
    case TGS_RAST_PAINT_SOLID:
        *out = style->solid;
        return;
    case TGS_RAST_PAINT_LINEAR: {
        float dx = style->x1 - style->x0;
        float dy = style->y1 - style->y0;
        float len2 = dx * dx + dy * dy;
        float t = len2 <= 1e-9f ? 0.0f : ((x - style->x0) * dx + (y - style->y0) * dy) / len2;
        *out = tgs_gradlut_sample_rgba(&style->stops, t);
        return;
    }
    default:
        *out = tgs_gradlut_sample_rgba(&style->stops, radial_at(&style->map, x, y));
        return;
    }
}

void tgs_rast_paint_style_sample(const TgsRastPaintStyle *style, float x, float y, TgsRastRgbaF *out)
{
    paint_style_sample(style, x, y, out);
}

static float lum3(const float c[3])
{
    return 0.3f * c[0] + 0.59f * c[1] + 0.11f * c[2];
}

static void clip_color3(const float c[3], float out[3])
{
    float l = lum3(c);
    out[0] = c[0];
    out[1] = c[1];
    out[2] = c[2];
    float mn = minf2(minf2(c[0], c[1]), c[2]);
    if (mn < 0.0f) {
        float k = l / (l - mn);
        for (size_t i = 0; i < 3; i++) out[i] = l + (out[i] - l) * k;
    }
    float mx = maxf2(maxf2(out[0], out[1]), out[2]);
    if (mx > 1.0f) {
        float l2 = lum3(out);
        float k = (1.0f - l2) / (mx - l2);
        for (size_t i = 0; i < 3; i++) out[i] = l2 + (out[i] - l2) * k;
    }
}

static void set_lum3(const float c[3], float l, float out[3])
{
    float d = l - lum3(c);
    float tmp[3] = {c[0] + d, c[1] + d, c[2] + d};
    clip_color3(tmp, out);
}

static float sat3(const float c[3])
{
    return maxf2(maxf2(c[0], c[1]), c[2]) - minf2(minf2(c[0], c[1]), c[2]);
}

static void set_sat3(const float c[3], float s, float out[3])
{
    float mx = maxf2(maxf2(c[0], c[1]), c[2]);
    float mn = minf2(minf2(c[0], c[1]), c[2]);
    out[0] = 0.0f;
    out[1] = 0.0f;
    out[2] = 0.0f;
    if (mx > mn) {
        for (size_t i = 0; i < 3; i++) {
            if (c[i] == mn) {
                out[i] = 0.0f;
            } else if (c[i] == mx) {
                out[i] = s;
            } else {
                out[i] = (c[i] - mn) / (mx - mn) * s;
            }
        }
    }
}

static float soft_light_b(float cd, float cs)
{
    if (cs <= 0.5f) {
        return cd - (1.0f - 2.0f * cs) * cd * (1.0f - cd);
    }
    float d = cd <= 0.25f ? ((16.0f * cd - 12.0f) * cd + 4.0f) * cd : __builtin_sqrtf(cd);
    return cd + (2.0f * cs - 1.0f) * (d - cd);
}

static void backdrop3(TgsRastBlend mode, const float cd[3], const float cs[3], float out[3])
{
    switch (mode) {
    case TGS_RAST_BLEND_MULTIPLY:
        for (size_t i = 0; i < 3; i++) out[i] = cd[i] * cs[i];
        return;
    case TGS_RAST_BLEND_SCREEN:
        for (size_t i = 0; i < 3; i++) out[i] = cd[i] + cs[i] - cd[i] * cs[i];
        return;
    case TGS_RAST_BLEND_OVERLAY:
        for (size_t i = 0; i < 3; i++) out[i] = cd[i] <= 0.5f ? 2.0f * cd[i] * cs[i] : 1.0f - 2.0f * (1.0f - cd[i]) * (1.0f - cs[i]);
        return;
    case TGS_RAST_BLEND_DARKEN:
        for (size_t i = 0; i < 3; i++) out[i] = minf2(cd[i], cs[i]);
        return;
    case TGS_RAST_BLEND_LIGHTEN:
        for (size_t i = 0; i < 3; i++) out[i] = maxf2(cd[i], cs[i]);
        return;
    case TGS_RAST_BLEND_COLOR_DODGE:
        for (size_t i = 0; i < 3; i++) out[i] = cd[i] <= 0.0f ? 0.0f : cs[i] >= 1.0f ? 1.0f : minf2(cd[i] / (1.0f - cs[i]), 1.0f);
        return;
    case TGS_RAST_BLEND_COLOR_BURN:
        for (size_t i = 0; i < 3; i++) out[i] = cd[i] >= 1.0f ? 1.0f : cs[i] <= 0.0f ? 0.0f : 1.0f - minf2((1.0f - cd[i]) / cs[i], 1.0f);
        return;
    case TGS_RAST_BLEND_HARD_LIGHT:
        for (size_t i = 0; i < 3; i++) out[i] = cs[i] <= 0.5f ? 2.0f * cd[i] * cs[i] : 1.0f - 2.0f * (1.0f - cd[i]) * (1.0f - cs[i]);
        return;
    case TGS_RAST_BLEND_SOFT_LIGHT:
        for (size_t i = 0; i < 3; i++) out[i] = soft_light_b(cd[i], cs[i]);
        return;
    case TGS_RAST_BLEND_DIFFERENCE:
        for (size_t i = 0; i < 3; i++) out[i] = __builtin_fabsf(cd[i] - cs[i]);
        return;
    case TGS_RAST_BLEND_EXCLUSION:
        for (size_t i = 0; i < 3; i++) out[i] = cd[i] + cs[i] - 2.0f * cd[i] * cs[i];
        return;
    case TGS_RAST_BLEND_HUE: {
        float st[3];
        set_sat3(cs, sat3(cd), st);
        set_lum3(st, lum3(cd), out);
        return;
    }
    case TGS_RAST_BLEND_SATURATION: {
        float st[3];
        set_sat3(cd, sat3(cs), st);
        set_lum3(st, lum3(cd), out);
        return;
    }
    case TGS_RAST_BLEND_COLOR:
        set_lum3(cs, lum3(cd), out);
        return;
    case TGS_RAST_BLEND_LUMINOSITY:
        set_lum3(cd, lum3(cs), out);
        return;
    default:
        out[0] = 0.0f;
        out[1] = 0.0f;
        out[2] = 0.0f;
        return;
    }
}

static void compose(TgsRastBlend mode, const float s[4], const float d[4], float out[4])
{
    if (mode == TGS_RAST_BLEND_DEST_IN) {
        out[0] = d[0] * s[3];
        out[1] = d[1] * s[3];
        out[2] = d[2] * s[3];
        out[3] = d[3] * s[3];
        return;
    }
    if (mode == TGS_RAST_BLEND_DEST_OUT) {
        float inv = 1.0f - s[3];
        out[0] = d[0] * inv;
        out[1] = d[1] * inv;
        out[2] = d[2] * inv;
        out[3] = d[3] * inv;
        return;
    }
    if (mode == TGS_RAST_BLEND_PLUS) {
        if (s[3] <= 0.0f) {
            out[0] = d[0];
            out[1] = d[1];
            out[2] = d[2];
            out[3] = d[3];
            return;
        }
        for (size_t i = 0; i < 4; i++) out[i] = minf2(s[i] + d[i], 1.0f);
        return;
    }
    float sa = s[3];
    if (sa <= 0.0f) {
        out[0] = d[0];
        out[1] = d[1];
        out[2] = d[2];
        out[3] = d[3];
        return;
    }
    float da = d[3];
    float inv_da = 1.0f - da;
    float inv_sa = 1.0f - sa;
    if (mode == TGS_RAST_BLEND_SRC_OVER) {
        out[0] = s[0] + d[0] * inv_sa;
        out[1] = s[1] + d[1] * inv_sa;
        out[2] = s[2] + d[2] * inv_sa;
    } else {
        float cs[3] = {s[0] / sa, s[1] / sa, s[2] / sa};
        if (da > 1e-6f) {
            float cd[3] = {d[0] / da, d[1] / da, d[2] / da};
            float b[3];
            backdrop3(mode, cd, cs, b);
            out[0] = sa * da * b[0] + s[0] * inv_da + d[0] * inv_sa;
            out[1] = sa * da * b[1] + s[1] * inv_da + d[1] * inv_sa;
            out[2] = sa * da * b[2] + s[2] * inv_da + d[2] * inv_sa;
        } else {
            out[0] = s[0];
            out[1] = s[1];
            out[2] = s[2];
        }
    }
    out[3] = sa + da * inv_sa;
}

static uint8_t round_clamp_u8(float v)
{
    float x = v * 255.0f;
    if (!(x > 0.0f)) return 0;
    x = x + 0.5f;
    if (x >= 255.0f) return 255;
    return (uint8_t)x;
}
typedef struct {
    TgsRastPtVec pts;
    bool closed;
} RastPoly;

typedef struct {
    size_t refs;
    RastPoly *items;
    size_t len;
    size_t cap;
} RastPolys;

static void ptvec_push(TgsRastPtVec *v, TgsRastPt p)
{
    if (v->len == v->cap) {
        size_t next = v->cap ? v->cap * 2 : 16;
        TgsRastPt *mem = (TgsRastPt *)tgs_realloc_sized(v->ptr, v->cap * sizeof(TgsRastPt), next * sizeof(TgsRastPt));
        if (!mem) return;
        v->ptr = mem;
        v->cap = next;
    }
    v->ptr[v->len++] = p;
}

static void ptvec_reserve(TgsRastPtVec *v, size_t extra)
{
    (void)rast_grow((void **)&v->ptr, &v->cap, sizeof(TgsRastPt), v->len + extra);
}

static void ptvec_free(TgsRastPtVec *v)
{
    if (v->ptr) tgs_free(v->ptr, v->cap * sizeof(TgsRastPt));
    v->ptr = 0;
    v->len = 0;
    v->cap = 0;
}

static RastPolys *polys_new(void)
{
    RastPolys *p = (RastPolys *)tgs_malloc(sizeof(RastPolys));
    if (!p) return 0;
    p->refs = 1;
    p->items = 0;
    p->len = 0;
    p->cap = 0;
    return p;
}

static RastPolys *polys_retain(RastPolys *p)
{
    if (p) p->refs++;
    return p;
}

static void polys_release(RastPolys *p)
{
    if (!p) return;
    if (p->refs > 1) {
        p->refs--;
        return;
    }
    for (size_t i = 0; i < p->len; i++) ptvec_free(&p->items[i].pts);
    if (p->items) tgs_free(p->items, p->cap * sizeof(RastPoly));
    tgs_free(p, sizeof(RastPolys));
}

static void polys_push(RastPolys *p, TgsRastPtVec pts, bool closed)
{
    if (!rast_grow((void **)&p->items, &p->cap, sizeof(RastPoly), p->len + 1)) return;
    p->items[p->len].pts = pts;
    p->items[p->len].closed = closed;
    p->len++;
}

#define FLAT_POOL_MAX 512
#define FLAT_POOL_BYTES_MAX ((size_t)4 << 20)

static TgsRastPtVec g_flat_pool[FLAT_POOL_MAX];
static size_t g_flat_pool_len;
static size_t g_flat_pool_bytes;

static TgsRastPtVec flat_take_buf(void)
{
    if (g_flat_pool_len > 0) {
        TgsRastPtVec v = g_flat_pool[--g_flat_pool_len];
        g_flat_pool_bytes -= v.cap * sizeof(TgsRastPt);
        v.len = 0;
        return v;
    }
    TgsRastPtVec v;
    v.ptr = 0;
    v.len = 0;
    v.cap = 0;
    return v;
}

static void flat_recycle_buf(TgsRastPtVec v)
{
    v.len = 0;
    size_t sz = v.cap * sizeof(TgsRastPt);
    if (g_flat_pool_len < FLAT_POOL_MAX && g_flat_pool_bytes + sz <= FLAT_POOL_BYTES_MAX) {
        g_flat_pool[g_flat_pool_len++] = v;
        g_flat_pool_bytes += sz;
    } else {
        ptvec_free(&v);
    }
}

typedef struct {
    TgsRenderPc *inp;
    size_t inp_len;
    size_t inp_cap;
    RastPolys *out;
} FlattenCache;

static FlattenCache g_flatten;

static bool rast_bytes_eq(const void *a, const void *b, size_t len)
{
    const uint8_t *pa = (const uint8_t *)a;
    const uint8_t *pb = (const uint8_t *)b;
    for (size_t i = 0; i < len; i++) {
        if (pa[i] != pb[i]) return false;
    }
    return true;
}

static size_t cubic_segments(TgsRastPt p0, TgsRastPt p1, TgsRastPt p2, TgsRastPt p3)
{
    double d2a = maxd2(__builtin_fabs(p0.x - 2.0 * p1.x + p2.x), __builtin_fabs(p0.y - 2.0 * p1.y + p2.y));
    double d2b = maxd2(__builtin_fabs(p1.x - 2.0 * p2.x + p3.x), __builtin_fabs(p1.y - 2.0 * p2.y + p3.y));
    double m_norm = maxd2(d2a, d2b);
    double coefficient = 0.75 / RAST_FLATTEN_TOL;
    double s = __builtin_ceil(__builtin_sqrt(m_norm * coefficient));
    if (!(s >= 1.0)) return 1;
    if (s >= (double)RAST_MAX_FLAT_SEGS) return RAST_MAX_FLAT_SEGS;
    return (size_t)s;
}

static void flatten_cubic(TgsRastPtVec *out, TgsRastPt p0, TgsRastPt p1, TgsRastPt p2, TgsRastPt p3)
{
    size_t n = cubic_segments(p0, p1, p2, p3);
    if (n > 1) ptvec_reserve(out, n - 1);
    double step = 1.0 / (double)n;
    double t = step;
    for (size_t k = 1; k < n; k++) {
        double omt = 1.0 - t;
        double a = omt * omt * omt;
        double b = 3.0 * omt * omt * t;
        double c = 3.0 * omt * t * t;
        double d = t * t * t;
        TgsRastPt p;
        p.x = a * p0.x + b * p1.x + c * p2.x + d * p3.x;
        p.y = a * p0.y + b * p1.y + c * p2.y + d * p3.y;
        ptvec_push(out, p);
        t += step;
    }
    ptvec_push(out, p3);
}

static void flat_flush(RastPolys *polys, TgsRastPtVec *cur, bool closed)
{
    if (cur->len != 0) {
        TgsRastPtVec moved = *cur;
        polys_push(polys, moved, closed);
        *cur = flat_take_buf();
    }
}

static RastPolys *flatten_cmds(const TgsRenderPc *cmds, size_t len)
{
    RastPolys *polys = polys_new();
    TgsRastPtVec cur = flat_take_buf();
    bool closed = false;
    for (size_t i = 0; i < len; i++) {
        const TgsRenderPc *cmd = &cmds[i];
        switch (cmd->kind) {
        case TGS_RENDER_PC_M: {
            flat_flush(polys, &cur, closed);
            closed = false;
            TgsRastPt p;
            p.x = cmd->v[0];
            p.y = cmd->v[1];
            ptvec_push(&cur, p);
            break;
        }
        case TGS_RENDER_PC_L: {
            TgsRastPt p;
            p.x = cmd->v[0];
            p.y = cmd->v[1];
            if (cur.len == 0) {
                ptvec_push(&cur, p);
            } else {
                ptvec_push(&cur, p);
            }
            break;
        }
        case TGS_RENDER_PC_C: {
            TgsRastPt prev;
            if (cur.len == 0) {
                prev.x = cmd->v[4];
                prev.y = cmd->v[5];
            } else {
                prev = cur.ptr[cur.len - 1];
            }
            TgsRastPt p1;
            p1.x = cmd->v[0];
            p1.y = cmd->v[1];
            TgsRastPt p2;
            p2.x = cmd->v[2];
            p2.y = cmd->v[3];
            TgsRastPt p3;
            p3.x = cmd->v[4];
            p3.y = cmd->v[5];
            flatten_cubic(&cur, prev, p1, p2, p3);
            break;
        }
        default:
            closed = true;
            flat_flush(polys, &cur, closed);
            closed = false;
            break;
        }
    }
    flat_flush(polys, &cur, closed);
    flat_recycle_buf(cur);
    return polys;
}

static RastPolys *flatten_shared_impl(const TgsRenderPc *cmds, size_t len)
{
    FlattenCache *c = &g_flatten;
    if (c->out) {
        if (c->inp_len == len && (len == 0 || rast_bytes_eq(c->inp, cmds, len * sizeof(TgsRenderPc)))) {
            return polys_retain(c->out);
        }
    }
    if (c->out) {
        RastPolys *old = c->out;
        c->out = 0;
        if (old->refs == 1) {
            for (size_t i = 0; i < old->len; i++) flat_recycle_buf(old->items[i].pts);
            if (old->items) tgs_free(old->items, old->cap * sizeof(RastPoly));
            tgs_free(old, sizeof(RastPolys));
        } else {
            polys_release(old);
        }
    }
    RastPolys *polys = flatten_cmds(cmds, len);
    if (!rast_grow((void **)&c->inp, &c->inp_cap, sizeof(TgsRenderPc), len)) return polys;
    if (len) tgs_memcpy(c->inp, cmds, len * sizeof(TgsRenderPc));
    c->inp_len = len;
    c->out = polys;
    return polys_retain(polys);
}

static RastPolys *flatten_shared(const TgsRenderPc *cmds, size_t len)
{
    TgsProfAprobeGuard g = tgs_prof_aprobe_enter(TGS_PROF_APROBE_FLAT);
    RastPolys *out = flatten_shared_impl(cmds, len);
    tgs_prof_aprobe_guard_drop(g);
    return out;
}

typedef struct {
    float q[4][2];
} RastQuad;

static RastQuad *g_clip_stack;
static size_t g_clip_len;
static size_t g_clip_cap;

void tgs_rast_clip_push(const float quad[4][2])
{
    if (!rast_grow((void **)&g_clip_stack, &g_clip_cap, sizeof(RastQuad), g_clip_len + 1)) return;
    for (size_t i = 0; i < 4; i++) {
        g_clip_stack[g_clip_len].q[i][0] = quad[i][0];
        g_clip_stack[g_clip_len].q[i][1] = quad[i][1];
    }
    g_clip_len++;
}

void tgs_rast_clip_pop(void)
{
    if (g_clip_len > 0) g_clip_len--;
}

static void mix_clip(TgsCovCacheHasher128 *h)
{
    tgs_cov_cache_hasher128_mix(h, (uint32_t)g_clip_len);
    for (size_t i = 0; i < g_clip_len; i++) {
        for (size_t k = 0; k < 4; k++) {
            tgs_cov_cache_hasher128_mix(h, f32_bits(g_clip_stack[i].q[k][0]));
            tgs_cov_cache_hasher128_mix(h, f32_bits(g_clip_stack[i].q[k][1]));
        }
    }
}

static bool quad_contains_box(const RastQuad *q, float x0, float y0, float x1, float y1)
{
    float area = (q->q[1][0] - q->q[0][0]) * (q->q[2][1] - q->q[0][1]) - (q->q[2][0] - q->q[0][0]) * (q->q[1][1] - q->q[0][1]);
    float sign = area >= 0.0f ? 1.0f : -1.0f;
    for (size_t e = 0; e < 4; e++) {
        const float *a = q->q[e];
        const float *b = q->q[(e + 1) % 4];
        float ex = b[0] - a[0];
        float ey = b[1] - a[1];
        bool in00 = sign * (ex * (y0 - a[1]) - ey * (x0 - a[0])) >= 0.0f;
        bool in10 = sign * (ex * (y0 - a[1]) - ey * (x1 - a[0])) >= 0.0f;
        bool in01 = sign * (ex * (y1 - a[1]) - ey * (x0 - a[0])) >= 0.0f;
        bool in11 = sign * (ex * (y1 - a[1]) - ey * (x1 - a[0])) >= 0.0f;
        if (!(in00 && in10 && in01 && in11)) return false;
    }
    return true;
}

typedef struct {
    float (*data)[2];
    size_t len;
    size_t cap;
} RastF32Vec;

static void f32vec_push(RastF32Vec *v, float x, float y)
{
    if (v->len == v->cap) {
        size_t next = v->cap ? v->cap * 2 : 16;
        float (*mem)[2] = (float (*)[2])tgs_realloc_sized(v->data, v->cap * sizeof(float[2]), next * sizeof(float[2]));
        if (!mem) return;
        v->data = mem;
        v->cap = next;
    }
    v->data[v->len][0] = x;
    v->data[v->len][1] = y;
    v->len++;
}

static void f32vec_free(RastF32Vec *v)
{
    if (v->data) tgs_free(v->data, v->cap * sizeof(float[2]));
    v->data = 0;
    v->len = 0;
    v->cap = 0;
}

static void clip_poly_quad(const TgsRastPt *pts, size_t len, const RastQuad *quad, TgsRastPtVec *out)
{
    out->len = 0;
    float area = (quad->q[1][0] - quad->q[0][0]) * (quad->q[2][1] - quad->q[0][1]) - (quad->q[2][0] - quad->q[0][0]) * (quad->q[1][1] - quad->q[0][1]);
    float sign = area >= 0.0f ? 1.0f : -1.0f;
    RastF32Vec cur;
    cur.data = 0;
    cur.len = 0;
    cur.cap = 0;
    for (size_t i = 0; i < len; i++) f32vec_push(&cur, (float)pts[i].x, (float)pts[i].y);
    for (size_t e = 0; e < 4; e++) {
        if (cur.len < 3) {
            f32vec_free(&cur);
            return;
        }
        const float *a = quad->q[e];
        const float *b = quad->q[(e + 1) % 4];
        float ex = b[0] - a[0];
        float ey = b[1] - a[1];
        bool all_inside = true;
        for (size_t i = 0; i < cur.len; i++) {
            float px = cur.data[i][0];
            float py = cur.data[i][1];
            if (!(sign * (ex * (py - a[1]) - ey * (px - a[0])) >= 0.0f)) {
                all_inside = false;
                break;
            }
        }
        if (all_inside) continue;
        RastF32Vec next;
        next.data = 0;
        next.len = 0;
        next.cap = 0;
        size_t n = cur.len;
        for (size_t i = 0; i < n; i++) {
            float px = cur.data[i][0];
            float py = cur.data[i][1];
            float qx = cur.data[(i + n - 1) % n][0];
            float qy = cur.data[(i + n - 1) % n][1];
            bool cur_in = sign * (ex * (py - a[1]) - ey * (px - a[0])) >= 0.0f;
            bool prev_in = sign * (ex * (qy - a[1]) - ey * (qx - a[0])) >= 0.0f;
            if (cur_in) {
                if (!prev_in) {
                    float dpx = px - qx;
                    float dpy = py - qy;
                    float denom = ex * dpy - ey * dpx;
                    if (__builtin_fabsf(denom) < 1e-12f) {
                        f32vec_push(&next, px, py);
                    } else {
                        float t = (ex * (a[1] - qy) - ey * (a[0] - qx)) / denom;
                        t = clampf(t, 0.0f, 1.0f);
                        f32vec_push(&next, qx + dpx * t, qy + dpy * t);
                    }
                }
                f32vec_push(&next, px, py);
            } else if (prev_in) {
                float dpx = px - qx;
                float dpy = py - qy;
                float denom = ex * dpy - ey * dpx;
                if (__builtin_fabsf(denom) < 1e-12f) {
                    f32vec_push(&next, px, py);
                } else {
                    float t = (ex * (a[1] - qy) - ey * (a[0] - qx)) / denom;
                    t = clampf(t, 0.0f, 1.0f);
                    f32vec_push(&next, qx + dpx * t, qy + dpy * t);
                }
            }
        }
        f32vec_free(&cur);
        cur = next;
    }
    for (size_t i = 0; i < cur.len; i++) {
        TgsRastPt p;
        p.x = (double)cur.data[i][0];
        p.y = (double)cur.data[i][1];
        ptvec_push(out, p);
    }
    f32vec_free(&cur);
}

static RastPolys *clip_polys(RastPolys *polys)
{
    if (g_clip_len == 0) return polys_retain(polys);
    bool need = false;
    for (size_t pi = 0; pi < polys->len && !need; pi++) {
        const RastPoly *poly = &polys->items[pi];
        if (poly->pts.len < 3) {
            need = true;
            break;
        }
        double x0 = __builtin_inf();
        double y0 = __builtin_inf();
        double x1 = -__builtin_inf();
        double y1 = -__builtin_inf();
        for (size_t k = 0; k < poly->pts.len; k++) {
            TgsRastPt p = poly->pts.ptr[k];
            if (p.x < x0) x0 = p.x;
            if (p.x > x1) x1 = p.x;
            if (p.y < y0) y0 = p.y;
            if (p.y > y1) y1 = p.y;
        }
        for (size_t qi = 0; qi < g_clip_len; qi++) {
            if (!quad_contains_box(&g_clip_stack[qi], (float)x0, (float)y0, (float)x1, (float)y1)) {
                need = true;
                break;
            }
        }
    }
    if (!need) return polys_retain(polys);
    RastPolys *out = polys_new();
    for (size_t pi = 0; pi < polys->len; pi++) {
        const RastPoly *poly = &polys->items[pi];
        TgsRastPtVec pts;
        pts.ptr = 0;
        pts.len = 0;
        pts.cap = 0;
        ptvec_reserve(&pts, poly->pts.len);
        for (size_t k = 0; k < poly->pts.len; k++) ptvec_push(&pts, poly->pts.ptr[k]);
        for (size_t qi = 0; qi < g_clip_len; qi++) {
            TgsRastPtVec next;
            next.ptr = 0;
            next.len = 0;
            next.cap = 0;
            clip_poly_quad(pts.ptr, pts.len, &g_clip_stack[qi], &next);
            ptvec_free(&pts);
            pts = next;
            if (pts.len < 3) break;
        }
        polys_push(out, pts, poly->closed);
    }
    return out;
}

static bool poly_in_rect(const TgsRastPt *pts, size_t len, double w, double h)
{
    for (size_t i = 0; i < len; i++) {
        if (!(pts[i].x >= 0.0 && pts[i].x <= w && pts[i].y >= 0.0 && pts[i].y <= h)) return false;
    }
    return true;
}

static void clip_poly_rect(const TgsRastPt *pts, size_t len, float w, float h, TgsRastPtVec *out)
{
    out->len = 0;
    RastF32Vec cur;
    cur.data = 0;
    cur.len = 0;
    cur.cap = 0;
    for (size_t i = 0; i < len; i++) f32vec_push(&cur, (float)pts[i].x, (float)pts[i].y);
    for (uint8_t edge = 0; edge < 4; edge++) {
        if (cur.len < 3) {
            f32vec_free(&cur);
            return;
        }
        bool all_inside = true;
        for (size_t i = 0; i < cur.len; i++) {
            float px = cur.data[i][0];
            float py = cur.data[i][1];
            bool inside = edge == 0 ? px >= 0.0f : edge == 1 ? px <= w : edge == 2 ? py >= 0.0f : py <= h;
            if (!inside) {
                all_inside = false;
                break;
            }
        }
        if (all_inside) continue;
        RastF32Vec next;
        next.data = 0;
        next.len = 0;
        next.cap = 0;
        size_t n = cur.len;
        for (size_t i = 0; i < n; i++) {
            float px = cur.data[i][0];
            float py = cur.data[i][1];
            float qx = cur.data[(i + n - 1) % n][0];
            float qy = cur.data[(i + n - 1) % n][1];
            bool cur_in = edge == 0 ? px >= 0.0f : edge == 1 ? px <= w : edge == 2 ? py >= 0.0f : py <= h;
            bool prev_in = edge == 0 ? qx >= 0.0f : edge == 1 ? qx <= w : edge == 2 ? qy >= 0.0f : qy <= h;
            if (cur_in) {
                if (!prev_in) {
                    float bound = edge == 0 ? 0.0f : edge == 1 ? w : edge == 2 ? 0.0f : h;
                    bool vertical = edge == 0 || edge == 1;
                    if (vertical) {
                        float t = __builtin_fabsf(px - qx) > 1e-9f ? (bound - qx) / (px - qx) : 0.0f;
                        f32vec_push(&next, bound, qy + (py - qy) * t);
                    } else {
                        float t = __builtin_fabsf(py - qy) > 1e-9f ? (bound - qy) / (py - qy) : 0.0f;
                        f32vec_push(&next, qx + (px - qx) * t, bound);
                    }
                }
                f32vec_push(&next, px, py);
            } else if (prev_in) {
                float bound = edge == 0 ? 0.0f : edge == 1 ? w : edge == 2 ? 0.0f : h;
                bool vertical = edge == 0 || edge == 1;
                if (vertical) {
                    float t = __builtin_fabsf(px - qx) > 1e-9f ? (bound - qx) / (px - qx) : 0.0f;
                    f32vec_push(&next, bound, qy + (py - qy) * t);
                } else {
                    float t = __builtin_fabsf(py - qy) > 1e-9f ? (bound - qy) / (py - qy) : 0.0f;
                    f32vec_push(&next, qx + (px - qx) * t, bound);
                }
            }
        }
        f32vec_free(&cur);
        cur = next;
    }
    for (size_t i = 0; i < cur.len; i++) {
        TgsRastPt p;
        p.x = (double)cur.data[i][0];
        p.y = (double)cur.data[i][1];
        ptvec_push(out, p);
    }
    f32vec_free(&cur);
}

static RastPolys *clip_polys_rect(RastPolys *polys, float w, float h)
{
    double wf = (double)w;
    double hf = (double)h;
    bool all_in = true;
    for (size_t i = 0; i < polys->len; i++) {
        if (!poly_in_rect(polys->items[i].pts.ptr, polys->items[i].pts.len, wf, hf)) {
            all_in = false;
            break;
        }
    }
    if (all_in) return polys_retain(polys);
    RastPolys *out = polys_new();
    for (size_t i = 0; i < polys->len; i++) {
        const RastPoly *poly = &polys->items[i];
        TgsRastPtVec pts;
        pts.ptr = 0;
        pts.len = 0;
        pts.cap = 0;
        if (poly_in_rect(poly->pts.ptr, poly->pts.len, wf, hf)) {
            ptvec_reserve(&pts, poly->pts.len);
            for (size_t k = 0; k < poly->pts.len; k++) ptvec_push(&pts, poly->pts.ptr[k]);
        } else {
            clip_poly_rect(poly->pts.ptr, poly->pts.len, w, h, &pts);
        }
        polys_push(out, pts, poly->closed);
    }
    return out;
}

static bool poly_offscreen(const TgsRastPt *pts, size_t len, double w, double h)
{
    double min_x = __builtin_inf();
    double min_y = __builtin_inf();
    double max_y = -__builtin_inf();
    bool cull = true;
    for (size_t i = 0; i < len; i++) {
        TgsRastPt p = pts[i];
        if (p.x < min_x) min_x = p.x;
        if (p.y < min_y) min_y = p.y;
        if (p.y > max_y) max_y = p.y;
        if (min_x < w && min_y < h && max_y > 0.0) {
            cull = false;
            break;
        }
    }
    return cull;
}

typedef struct {
    double wb;
    double hb;
    double perim;
    bool valid;
} ShapeMetrics;

static ShapeMetrics shape_metrics(RastPolys *polys)
{
    ShapeMetrics m;
    double bx0 = __builtin_inf();
    double by0 = __builtin_inf();
    double bx1 = -__builtin_inf();
    double by1 = -__builtin_inf();
    double perim = 0.0;
    for (size_t pi = 0; pi < polys->len; pi++) {
        TgsRastPtVec *pts = &polys->items[pi].pts;
        size_t n = pts->len;
        for (size_t i = 0; i < n; i++) {
            TgsRastPt p = pts->ptr[i];
            if (p.x < bx0) bx0 = p.x;
            if (p.y < by0) by0 = p.y;
            if (p.x > bx1) bx1 = p.x;
            if (p.y > by1) by1 = p.y;
            TgsRastPt q = i + 1 < n ? pts->ptr[i + 1] : pts->ptr[0];
            perim += __builtin_fabs(q.x - p.x) + __builtin_fabs(q.y - p.y);
        }
    }
    m.valid = bx1 > bx0 && by1 > by0;
    m.wb = m.valid ? bx1 - bx0 : 0.0;
    m.hb = m.valid ? by1 - by0 : 0.0;
    m.perim = perim;
    return m;
}

static bool sparse_shape(const ShapeMetrics *m, size_t cpx)
{
    if (!m->valid) return false;
    if (maxd2(m->wb, m->hb) <= 42.0) return false;
    double density;
    if (cpx <= 160 * 160) {
        density = 12.0;
    } else if (cpx <= 448 * 448) {
        density = 18.0;
    } else {
        density = 6.0;
    }
    return m->perim * density < m->wb * m->hb;
}

static bool sparse_wins(RastPolys *polys, size_t wpx, size_t hpx)
{
    ShapeMetrics m = shape_metrics(polys);
    if (!m.valid) return false;
    if (m.wb * m.hb <= (double)(wpx * hpx)) return true;
    return sparse_shape(&m, wpx * hpx);
}

typedef struct {
    TgsRastPaintKind kind;
    uint32_t col;
    float gx0;
    float gy0;
    float gdy;
    float gdtn;
    float gdinv;
    TgsGradlutLutPix *lut;
    bool opaque;
    TgsRastRadialMap map;
} SpanPaint;

static void grad_blend_px(uint8_t *data, size_t p, uint32_t px, uint32_t cov)
{
    uint32_t sa = ((px >> 24) & 0xff) * cov;
    uint32_t sr = (px & 0xff) * cov;
    uint32_t sg = ((px >> 8) & 0xff) * cov;
    uint32_t sb = ((px >> 16) & 0xff) * cov;
    sa = (sa + 127);
    sa = (sa + 1 + (sa >> 8)) >> 8;
    sr = (sr + 127);
    sr = (sr + 1 + (sr >> 8)) >> 8;
    sg = (sg + 127);
    sg = (sg + 1 + (sg >> 8)) >> 8;
    sb = (sb + 127);
    sb = (sb + 1 + (sb >> 8)) >> 8;
    uint32_t prem = sr | (sg << 8) | (sb << 16) | (sa << 24);
    tgs_paint_simd_over_prem_px(data + p, prem, 256 - sa);
}

static void paint_grad_span_bias(TgsRastPixBuf *dst, size_t row, size_t c0, size_t c1, uint8_t cova8, float bias, float gdtn, const uint32_t *lut, bool lut_opaque);

static void paint_grad_span(TgsRastPixBuf *dst, size_t row, size_t c0, size_t c1, uint8_t cova8, float gx0, float gdtn, float gcn, const uint32_t *lut, bool lut_opaque)
{
    paint_grad_span_bias(dst, row, c0, c1, cova8, gcn - gx0 * gdtn, gdtn, lut, lut_opaque);
}

static void paint_rgrad_span(TgsRastPixBuf *dst, size_t row, size_t c0, size_t c1, uint8_t cova8, const TgsRastRadialMap *map, const uint32_t *lut, bool lut_opaque)
{
    size_t base = row * 4 * (size_t)dst->width;
    uint8_t *data = dst->data;
    uint32_t c8 = cova8;
    bool direct = lut_opaque && c8 == 255;
    float bx, by;
    radial_row_origin(map, row, &bx, &by);
    float ax = map->ia;
    float ay = map->ib;
    float inv_r = map->inv_r;
    size_t col0 = c0;
#ifdef __wasm_simd128__
    {
        size_t n = c1 - c0;
        if (n >= 4) {
            size_t head = n & ~(size_t)3;
            float x0 = (float)c0;
            if (direct) {
                tgs_paint_simd_rgrad_lut_fill(data + base + c0 * 4, bx + x0 * ax, by + x0 * ay, ax, ay, inv_r, head, lut, 0);
            } else {
                tgs_paint_simd_rgrad_lut_span(data + base + c0 * 4, bx + x0 * ax, by + x0 * ay, ax, ay, inv_r, head, lut, c8, 0);
            }
            col0 = c0 + head;
        }
    }
#endif
    for (size_t col = col0; col < c1; col++) {
        float lx = bx + (float)col * ax;
        float ly = by + (float)col * ay;
        float t = __builtin_sqrtf(lx * lx + ly * ly) * inv_r;
        size_t idx = tgs_gradlut_lut_index(t);
        uint32_t px = lut[idx];
        if (direct) {
            size_t p = base + col * 4;
            tgs_memcpy(data + p, &px, sizeof px);
            continue;
        }
        if ((px >> 24) != 0) grad_blend_px(data, base + col * 4, px, c8);
    }
}

static void paint_grad_span_bias(TgsRastPixBuf *dst, size_t row, size_t c0, size_t c1, uint8_t cova8, float bias, float gdtn, const uint32_t *lut, bool lut_opaque)
{
    size_t base = row * 4 * (size_t)dst->width;
    uint8_t *data = dst->data;
    uint32_t c8 = cova8;
    bool direct = lut_opaque && c8 == 255;
    size_t n = c1 - c0;
    if (!direct && n > 0) {
        float t0v = ((float)c0 + 0.5f) * gdtn + bias;
        size_t i0 = tgs_gradlut_lut_index(t0v);
        size_t i1 = tgs_gradlut_lut_index(t0v + (float)(n - 1) * gdtn);
        if (i0 == i1) {
            uint32_t px = lut[i0];
            if ((px >> 24) != 0) {
                tgs_paint_simd_blend_prem_span(data + base + c0 * 4, px, c8, n);
            }
            return;
        }
    }
#ifdef __wasm_simd128__
    if (n >= 4) {
        size_t full = n & ~(size_t)3;
        if (direct) {
            tgs_paint_simd_grad_lut_fill(data + base + c0 * 4, ((float)c0 + 0.5f) * gdtn + bias, gdtn, full, lut, 0);
        } else {
            tgs_paint_simd_grad_lut_span(data + base + c0 * 4, ((float)c0 + 0.5f) * gdtn + bias, gdtn, full, lut, c8, 0);
        }
        size_t s1 = c0 + full;
        float t0s = ((float)s1 + 0.5f) * gdtn + bias;
        size_t i = s1;
        while (i < c1) {
            size_t idx = tgs_gradlut_lut_index(t0s + (float)(i - s1) * gdtn);
            uint32_t px = lut[idx];
            if (direct) {
                size_t p = base + i * 4;
                tgs_memcpy(data + p, &px, sizeof px);
                i++;
                continue;
            }
            if ((px >> 24) != 0) grad_blend_px(data, base + i * 4, px, c8);
            i++;
        }
        return;
    }
#endif
    float t0 = ((float)c0 + 0.5f) * gdtn + bias;
    size_t i = 0;
    while (c0 + i < c1) {
        size_t col = c0 + i;
        size_t idx = tgs_gradlut_lut_index(t0 + (float)i * gdtn);
        uint32_t px = lut[idx];
        if (direct) {
            size_t p = base + col * 4;
            tgs_memcpy(data + p, &px, sizeof px);
            i++;
            continue;
        }
        if ((px >> 24) != 0) grad_blend_px(data, base + col * 4, px, c8);
        i++;
    }
}

static void paint_row(TgsRastPixBuf *dst, size_t row, size_t c0, size_t c1, float *cov, const TgsRastPaintStyle *style, TgsRastBlend blend, double mult)
{
    size_t wpx = dst->width;
    if (c0 >= c1) return;
    tgs_rast_pixbuf_mark(dst, row, c0, c1);
    double y = (double)row;
    size_t base = row * 4 * wpx;
    uint8_t *data = dst->data;
    if (blend == TGS_RAST_BLEND_SRC_OVER && mult == 1.0) {
        if (style->kind == TGS_RAST_PAINT_SOLID) {
            TgsRastRgbaF c = style->solid;
            tgs_paint_simd_paint_solid_row(data + base + c0 * 4, cov + c0, c.r, c.g, c.b, c.a, c1 - c0);
            return;
        }
    }
    TgsGradlutLut *lin_lut = 0;
    float lin_gx0 = 0.0f;
    float lin_gdtn = 0.0f;
    float lin_gcn = 0.0f;
    bool has_lin = false;
    if (style->kind == TGS_RAST_PAINT_LINEAR) {
        float dx = style->x1 - style->x0;
        float dy = style->y1 - style->y0;
        float len2 = dx * dx + dy * dy;
        if (len2 > 1e-9f) {
            float ys = (float)y + 0.5f;
            float c = (ys - style->y0) * dy;
            float dinv = 1.0f / len2;
            lin_gx0 = style->x0;
            lin_gdtn = dx * dinv;
            lin_gcn = c * dinv;
            lin_lut = tgs_gradlut_lut_of(&style->stops);
            has_lin = true;
        }
    }
    TgsGradlutLut *rad_lut = 0;
    TgsRastRadialMap rad_map;
    bool has_rad = false;
    rad_map.ia = 0;
    rad_map.ib = 0;
    rad_map.ic = 0;
    rad_map.id = 0;
    rad_map.ox = 0;
    rad_map.oy = 0;
    rad_map.inv_r = 0;
    if (!has_lin && style->kind == TGS_RAST_PAINT_RADIAL) {
        rad_map = style->map;
        rad_lut = tgs_gradlut_lut_of(&style->stops);
        has_rad = true;
    }
    const float *lin_data = has_lin ? tgs_gradlut_lut_ptr(lin_lut) : 0;
    const float *rad_data = has_rad ? tgs_gradlut_lut_ptr(rad_lut) : 0;
    size_t phase = has_lin ? TGS_PROF_FROWG : (mult != 1.0 ? TGS_PROF_FROWM : TGS_PROF_FROWX);
    tgs_prof_count(TGS_PROF_BLEND0 + (size_t)blend, (uint64_t)(c1 - c0));
    double t0x = tgs_prof_now();
    for (size_t col = c0; col < c1; col++) {
        float a_cov = cov[col];
        if (a_cov <= 0.0f) continue;
        double a = clampd((double)a_cov * mult, 0.0, 1.0);
        float x = (float)col + 0.5f;
        float c[4];
        if (has_lin) {
            float t = (x - lin_gx0) * lin_gdtn + lin_gcn;
            size_t idx = tgs_gradlut_lut_index(t);
            c[0] = lin_data[idx * 4];
            c[1] = lin_data[idx * 4 + 1];
            c[2] = lin_data[idx * 4 + 2];
            c[3] = lin_data[idx * 4 + 3];
        } else if (has_rad) {
            float t = radial_at(&rad_map, x, (float)y + 0.5f);
            size_t idx = tgs_gradlut_lut_index(t);
            c[0] = rad_data[idx * 4];
            c[1] = rad_data[idx * 4 + 1];
            c[2] = rad_data[idx * 4 + 2];
            c[3] = rad_data[idx * 4 + 3];
        } else if (style->kind == TGS_RAST_PAINT_SOLID) {
            c[0] = style->solid.r;
            c[1] = style->solid.g;
            c[2] = style->solid.b;
            c[3] = style->solid.a;
        } else {
            TgsRastRgbaF p;
            paint_style_sample(style, x, (float)y + 0.5f, &p);
            c[0] = p.r;
            c[1] = p.g;
            c[2] = p.b;
            c[3] = p.a;
        }
        float sa = clampf(c[3] * (float)a, 0.0f, 1.0f);
        size_t idx = base + col * 4;
        if (sa <= 0.0f && blend == TGS_RAST_BLEND_SRC_OVER) continue;
        float s[4] = {c[0] * sa, c[1] * sa, c[2] * sa, sa};
        float d[4] = {
            (float)data[idx] / 255.0f,
            (float)data[idx + 1] / 255.0f,
            (float)data[idx + 2] / 255.0f,
            (float)data[idx + 3] / 255.0f
        };
        float r[4];
        compose(blend, s, d, r);
        data[idx] = round_clamp_u8(r[0]);
        data[idx + 1] = round_clamp_u8(r[1]);
        data[idx + 2] = round_clamp_u8(r[2]);
        data[idx + 3] = round_clamp_u8(r[3]);
    }
    tgs_prof_count(phase, 1);
    tgs_prof_add(TGS_PROF_PROW, t0x);
    if (lin_lut) tgs_gradlut_lut_release(lin_lut);
    if (rad_lut) tgs_gradlut_lut_release(rad_lut);
}

static TgsCovCacheKey cmds_key(uint32_t kind, bool even_odd, size_t w, size_t h, const TgsRenderPc *cmds, size_t cmds_len, const uint64_t *extra, size_t extra_len)
{
    TgsCovCacheHasher128 hs;
    tgs_cov_cache_hasher128_init(&hs);
    tgs_cov_cache_hasher128_mix(&hs, (uint32_t)w);
    tgs_cov_cache_hasher128_mix(&hs, (uint32_t)h);
    tgs_cov_cache_hasher128_mix(&hs, kind);
    tgs_cov_cache_hasher128_mix(&hs, even_odd ? 2 : 1);
    tgs_cov_cache_hasher128_mix(&hs, (uint32_t)cmds_len);
    for (size_t i = 0; i < cmds_len; i++) {
        const TgsRenderPc *cmd = &cmds[i];
        if (cmd->kind == TGS_RENDER_PC_M) {
            tgs_cov_cache_hasher128_mix(&hs, 1);
            tgs_cov_cache_hasher128_mix_f64(&hs, cmd->v[0]);
            tgs_cov_cache_hasher128_mix_f64(&hs, cmd->v[1]);
        } else if (cmd->kind == TGS_RENDER_PC_L) {
            tgs_cov_cache_hasher128_mix(&hs, 2);
            tgs_cov_cache_hasher128_mix_f64(&hs, cmd->v[0]);
            tgs_cov_cache_hasher128_mix_f64(&hs, cmd->v[1]);
        } else if (cmd->kind == TGS_RENDER_PC_C) {
            tgs_cov_cache_hasher128_mix(&hs, 3);
            for (size_t k = 0; k < 6; k++) tgs_cov_cache_hasher128_mix_f64(&hs, cmd->v[k]);
        } else {
            tgs_cov_cache_hasher128_mix(&hs, 4);
        }
    }
    for (size_t i = 0; i < extra_len; i++) tgs_cov_cache_hasher128_mix_u64(&hs, extra[i]);
    mix_clip(&hs);
    return tgs_cov_cache_hasher128_finish(&hs);
}

TgsCovCacheKey tgs_rast_cmds_key_for_mask(uint32_t kind, bool even_odd, size_t w, size_t h, const TgsRenderPc *cmds, size_t cmds_len, const uint64_t *extra, size_t extra_len)
{
    return cmds_key(kind, even_odd, w, h, cmds, cmds_len, extra, extra_len);
}
typedef struct {
    char *ptr;
    size_t len;
    size_t cap;
} RastText;

static RastText g_probe;
static bool g_probe_on;
static bool g_dbg_shape;

static bool text_grow(RastText *t, size_t need)
{
    if (t->cap >= need) return true;
    size_t next = t->cap ? t->cap : 64;
    while (next < need) next *= 2;
    char *mem = (char *)tgs_realloc_sized(t->ptr, t->cap, next);
    if (!mem) return false;
    t->ptr = mem;
    t->cap = next;
    return true;
}

static void text_ch(RastText *t, char c)
{
    if (!text_grow(t, t->len + 1)) return;
    t->ptr[t->len++] = c;
}

static void text_str(RastText *t, const char *s)
{
    while (*s) text_ch(t, *s++);
}

static void text_u64(RastText *t, uint64_t v)
{
    char buf[24];
    size_t n = 0;
    if (v == 0) {
        text_ch(t, '0');
        return;
    }
    while (v > 0) {
        buf[n++] = (char)('0' + (v % 10));
        v /= 10;
    }
    while (n > 0) text_ch(t, buf[--n]);
}

static void text_fixed(RastText *t, double v, int decimals)
{
    static const uint64_t pow10[5] = {1, 10, 100, 1000, 10000};
    if (decimals < 0) decimals = 0;
    if (decimals > 4) decimals = 4;
    bool neg = v < 0.0;
    double av = neg ? -v : v;
    double scaled = av * (double)pow10[decimals];
    uint64_t n = (uint64_t)(scaled + 0.5);
    if (neg && n != 0) text_ch(t, '-');
    uint64_t div = pow10[decimals];
    text_u64(t, n / div);
    if (decimals > 0) {
        text_ch(t, '.');
        uint64_t frac = n % div;
        uint64_t d = div / 10;
        while (d > 0) {
            text_ch(t, (char)('0' + (frac / d) % 10));
            d /= 10;
        }
    }
}

static void probe_begin_line(void)
{
    if (g_probe.len > 0) text_ch(&g_probe, '\n');
}

void tgs_rast_probe_set(bool on)
{
    g_probe_on = on;
    if (on) g_probe.len = 0;
}

size_t tgs_rast_probe_dump(char *out, size_t cap)
{
    size_t n = g_probe.len;
    if (cap == 0) return n;
    size_t c = n < cap - 1 ? n : cap - 1;
    if (c > 0) tgs_memcpy(out, g_probe.ptr, c);
    out[c] = '\0';
    return n;
}

void tgs_rast_set_dbg_shape(bool on)
{
    g_dbg_shape = on;
}

static bool rast_dbg_shape(void)
{
#ifdef TGS_PROF
    return g_dbg_shape;
#else
    return false;
#endif
}

static void cov_resize(TgsCovCacheCovBuf *cov, size_t need)
{
    if (cov->cap < need) {
        size_t next = cov->cap ? cov->cap : 64;
        while (next < need) next *= 2;
        float *mem = (float *)tgs_realloc_sized(cov->ptr, cov->cap * sizeof(float), next * sizeof(float));
        if (!mem) return;
        cov->ptr = mem;
        cov->cap = next;
    }
    if (need > cov->len) {
        tgs_memset(cov->ptr + cov->len, 0, (need - cov->len) * sizeof(float));
        cov->len = need;
    }
}

static bool span_buf_push(TgsRastSpanVec *v, uint64_t s)
{
    if (v->len == v->cap) {
        size_t next = v->cap ? v->cap * 2 : 64;
        uint64_t *mem = (uint64_t *)tgs_realloc_sized(v->ptr, v->cap * sizeof(uint64_t), next * sizeof(uint64_t));
        if (!mem) return false;
        v->ptr = mem;
        v->cap = next;
    }
    v->ptr[v->len++] = s;
    return true;
}

static void capture_push(TgsRastSpanVec *spans, size_t *px_total, bool *overflow, size_t y, size_t x0, size_t len, uint8_t cv)
{
    if (spans->len < RAST_SPAN_CAPTURE_MAX) {
        span_buf_push(spans, tgs_cov_cache_pack_span(y, x0, len, cv));
        *px_total += len;
    } else {
        *overflow = true;
    }
}

static void paint_span_row(TgsRastPixBuf *dst, size_t row, size_t c0, size_t c1, uint8_t cova8, float *cov, const TgsRastPaintStyle *style, TgsRastBlend blend, double mult)
{
    if (c0 >= c1) return;
    tgs_rast_pixbuf_mark(dst, row, c0, c1);
    if (blend == TGS_RAST_BLEND_SRC_OVER && mult == 1.0) {
        if (style->kind == TGS_RAST_PAINT_SOLID) {
            uint32_t col = tgs_gradlut_solid_col_u32(&style->solid);
            size_t n = c1 - c0;
            size_t base = row * 4 * (size_t)dst->width;
            tgs_paint_simd_solid_grad_span(dst->data + base + c0 * 4, col, cova8, n);
            return;
        }
        if (style->kind == TGS_RAST_PAINT_LINEAR) {
            float dx = style->x1 - style->x0;
            float dy = style->y1 - style->y0;
            float len2 = dx * dx + dy * dy;
            if (len2 > 1e-9f) {
                float dinv = 1.0f / len2;
                float gc = ((float)row + 0.5f - style->y0) * dy;
                bool opaque = false;
                TgsGradlutLutPix *lut = tgs_gradlut_lut_pix_and_opaque(&style->stops, &opaque);
                paint_grad_span(dst, row, c0, c1, cova8, style->x0, dx * dinv, gc * dinv, tgs_gradlut_lut_pix_data(lut), opaque);
                if (lut) tgs_gradlut_lut_pix_release(lut);
                return;
            }
        }
        if (style->kind == TGS_RAST_PAINT_RADIAL) {
            bool opaque = false;
            TgsGradlutLutPix *lut = tgs_gradlut_lut_pix_and_opaque(&style->stops, &opaque);
            paint_rgrad_span(dst, row, c0, c1, cova8, &style->map, tgs_gradlut_lut_pix_data(lut), opaque);
            if (lut) tgs_gradlut_lut_pix_release(lut);
            return;
        }
    }
    paint_row(dst, row, c0, c1, cov, style, blend, mult);
}


static void replay_cov(TgsRastPixBuf *dst, const TgsCovCacheEntry *entry, TgsCovCacheCovBuf *cov, const TgsRastPaintStyle *style, TgsRastBlend blend, double mult)
{
    size_t w = dst->width;
    if (w == 0) {
        cov->len = 0;
    } else if (cov->len < w) {
        cov_resize(cov, w);
    }
    size_t h = dst->height;
    if (blend == TGS_RAST_BLEND_SRC_OVER && mult == 1.0) {
        if (style->kind == TGS_RAST_PAINT_SOLID) {
            uint32_t col = tgs_gradlut_solid_col_u32(&style->solid);
            double t0c = tgs_prof_now();
            if (entry->plane_kind == TGS_COV_CACHE_PLANE_SPANS) {
                size_t stride = 4 * w;
                tgs_prof_count(TGS_PROF_FROWU, entry->data_len);
                uint64_t pxsum = 0;
                size_t mk_y = SIZE_MAX;
                size_t mk0 = 0;
                size_t mk1 = 0;
                for (size_t si = 0; si < entry->data_len; si++) {
                    uint64_t s = entry->spans[si];
                    pxsum += (s >> 8) & 0xffff;
                    size_t y, x0s, len0;
                    uint8_t cv;
                    tgs_cov_cache_unpack_span(s, &y, &x0s, &len0, &cv);
                    size_t e1 = x0s + len0;
                    if (y >= h || e1 > w) continue;
                    if (y != mk_y) {
                        if (mk_y != SIZE_MAX) tgs_rast_pixbuf_mark(dst, mk_y, mk0, mk1);
                        mk_y = y;
                        mk0 = x0s;
                        mk1 = e1;
                    } else {
                        if (x0s < mk0) mk0 = x0s;
                        if (e1 > mk1) mk1 = e1;
                    }
                    uint8_t *p = dst->data + y * stride + x0s * 4;
                    if (len0 < 4) {
                        tgs_paint_simd_solid_span_small(p, col, cv, len0);
                    } else {
                        tgs_paint_simd_solid_grad_span(p, col, cv, len0);
                    }
                }
                if (mk_y != SIZE_MAX) tgs_rast_pixbuf_mark(dst, mk_y, mk0, mk1);
                tgs_prof_count(TGS_PROF_FROWX, pxsum);
                tgs_prof_add(TGS_PROF_FROWUS, t0c);
                return;
            }
        }
        if (style->kind == TGS_RAST_PAINT_LINEAR) {
            float dx = style->x1 - style->x0;
            float dy = style->y1 - style->y0;
            float len2 = dx * dx + dy * dy;
            if (len2 > 1e-9f) {
                float dinv = 1.0f / len2;
                float gdtx = dx * dinv;
                bool grad_opaque = false;
                TgsGradlutLutPix *lut = tgs_gradlut_lut_pix_and_opaque(&style->stops, &grad_opaque);
                const uint32_t *ld = tgs_gradlut_lut_pix_data(lut);
                double t0c = tgs_prof_now();
                if (entry->plane_kind == TGS_COV_CACHE_PLANE_SPANS) {
                    uint64_t pxsum = 0;
                    size_t mk_y = SIZE_MAX;
                    size_t mk0 = 0;
                    size_t mk1 = 0;
                    float row_bias = 0.0f;
                    for (size_t si = 0; si < entry->data_len; si++) {
                        size_t y, x0s, len0;
                        uint8_t cv;
                        tgs_cov_cache_unpack_span(entry->spans[si], &y, &x0s, &len0, &cv);
                        size_t e1 = x0s + len0;
                        if (y >= h || e1 > w) continue;
                        pxsum += len0;
                        if (y != mk_y) {
                            if (mk_y != SIZE_MAX) tgs_rast_pixbuf_mark(dst, mk_y, mk0, mk1);
                            mk_y = y;
                            mk0 = x0s;
                            mk1 = e1;
                            float gc = ((float)y + 0.5f - style->y0) * dy * dinv;
                            row_bias = gc - style->x0 * gdtx;
                        } else {
                            if (x0s < mk0) mk0 = x0s;
                            if (e1 > mk1) mk1 = e1;
                        }
                        paint_grad_span_bias(dst, y, x0s, e1, cv, row_bias, gdtx, ld, grad_opaque);
                    }
                    if (mk_y != SIZE_MAX) tgs_rast_pixbuf_mark(dst, mk_y, mk0, mk1);
                    tgs_prof_count(TGS_PROF_FROWU, entry->data_len);
                    tgs_prof_count(TGS_PROF_RS, pxsum);
                    tgs_prof_add(TGS_PROF_FROWUL, t0c);
                    if (lut) tgs_gradlut_lut_pix_release(lut);
                    return;
                }
                if (lut) tgs_gradlut_lut_pix_release(lut);
            }
        }
        if (style->kind == TGS_RAST_PAINT_RADIAL) {
            bool rad_opaque = false;
            TgsGradlutLutPix *lut = tgs_gradlut_lut_pix_and_opaque(&style->stops, &rad_opaque);
            const uint32_t *ld = tgs_gradlut_lut_pix_data(lut);
            double t0c = tgs_prof_now();
            if (entry->plane_kind == TGS_COV_CACHE_PLANE_SPANS) {
                uint64_t pxsum = 0;
                size_t mk_y = SIZE_MAX;
                size_t mk0 = 0;
                size_t mk1 = 0;
                for (size_t si = 0; si < entry->data_len; si++) {
                    size_t y, x0s, len0;
                    uint8_t cv;
                    tgs_cov_cache_unpack_span(entry->spans[si], &y, &x0s, &len0, &cv);
                    size_t e1 = x0s + len0;
                    if (y >= h || e1 > w) continue;
                    pxsum += len0;
                    if (y != mk_y) {
                        if (mk_y != SIZE_MAX) tgs_rast_pixbuf_mark(dst, mk_y, mk0, mk1);
                        mk_y = y;
                        mk0 = x0s;
                        mk1 = e1;
                    } else {
                        if (x0s < mk0) mk0 = x0s;
                        if (e1 > mk1) mk1 = e1;
                    }
                    paint_rgrad_span(dst, y, x0s, e1, cv, &style->map, ld, rad_opaque);
                }
                if (mk_y != SIZE_MAX) tgs_rast_pixbuf_mark(dst, mk_y, mk0, mk1);
                tgs_prof_count(TGS_PROF_FROWU, entry->data_len);
                tgs_prof_count(TGS_PROF_RW, pxsum);
                tgs_prof_add(TGS_PROF_FROWUR, t0c);
                if (lut) tgs_gradlut_lut_pix_release(lut);
                return;
            }
            if (lut) tgs_gradlut_lut_pix_release(lut);
        }
    }
    if (entry->plane_kind == TGS_COV_CACHE_PLANE_SPANS) {
        for (size_t si = 0; si < entry->data_len; si++) {
            size_t y, x0, len0;
            uint8_t cv;
            tgs_cov_cache_unpack_span(entry->spans[si], &y, &x0, &len0, &cv);
            size_t e1 = x0 + len0;
            if (y >= h || e1 > w) continue;
            float a = (float)cv / 255.0f;
            for (size_t col = x0; col < e1; col++) cov->ptr[col] = a;
            paint_span_row(dst, y, x0, e1, cv, cov->ptr, style, blend, mult);
        }
    } else {
        double t0c = tgs_prof_now();
        size_t off = 0;
        TgsGradlutLutPix *lin8 = 0;
        float lin8_gx0 = 0.0f;
        float lin8_gy0 = 0.0f;
        float lin8_gdnx = 0.0f;
        float lin8_gdny = 0.0f;
        TgsGradlutLutPix *rad8 = 0;
        TgsRastRadialMap rad8_map;
        rad8_map.ia = 0;
        rad8_map.ib = 0;
        rad8_map.ic = 0;
        rad8_map.id = 0;
        rad8_map.ox = 0;
        rad8_map.oy = 0;
        rad8_map.inv_r = 0;
        if (blend == TGS_RAST_BLEND_SRC_OVER && mult == 1.0) {
            if (style->kind == TGS_RAST_PAINT_SOLID) {
                uint32_t col = tgs_gradlut_solid_col_u32(&style->solid);
                size_t stride = 4 * w;
                for (size_t ri = 0; ri < entry->rows_len; ri++) {
                    size_t y = entry->rows[ri].y;
                    size_t x0 = entry->rows[ri].x0;
                    size_t len0 = entry->rows[ri].len;
                    if (y >= h || x0 + len0 > w || len0 > entry->data_len || off > entry->data_len - len0) break;
                    tgs_rast_pixbuf_mark(dst, y, x0, x0 + len0);
                    tgs_paint_simd_solid_cov_row(dst->data + y * stride + x0 * 4, entry->cov + off, col, len0);
                    off += len0;
                }
                tgs_prof_count(TGS_PROF_RZC, entry->rows_len);
                tgs_prof_add(TGS_PROF_COVROW, t0c);
                return;
            }
            if (style->kind == TGS_RAST_PAINT_LINEAR) {
                float dx = style->x1 - style->x0;
                float dy = style->y1 - style->y0;
                float len2 = dx * dx + dy * dy;
                if (len2 > 1e-9f) {
                    lin8_gx0 = style->x0;
                    lin8_gy0 = style->y0;
                    lin8_gdnx = dx / len2;
                    lin8_gdny = dy / len2;
                    lin8 = tgs_gradlut_lut_pix_of(&style->stops);
                }
            }
            if (style->kind == TGS_RAST_PAINT_RADIAL) {
                rad8_map = style->map;
                rad8 = tgs_gradlut_lut_pix_of(&style->stops);
            }
        }
        const uint32_t *lin8_data = lin8 ? tgs_gradlut_lut_pix_data(lin8) : 0;
        const uint32_t *rad8_data = rad8 ? tgs_gradlut_lut_pix_data(rad8) : 0;
        uint64_t nrows = 0;
        uint64_t npxc = 0;
        for (size_t ri = 0; ri < entry->rows_len; ri++) {
            size_t y = entry->rows[ri].y;
            size_t x0 = entry->rows[ri].x0;
            size_t len0 = entry->rows[ri].len;
            if (y >= h || x0 + len0 > w || len0 > entry->data_len || off > entry->data_len - len0) break;
            nrows++;
            npxc += len0;
            tgs_rast_pixbuf_mark(dst, y, x0, x0 + len0);
            const uint8_t *span = entry->cov + off;
            if (lin8) {
                float t0 = ((float)x0 + 0.5f - lin8_gx0) * lin8_gdnx + ((float)y + 0.5f - lin8_gy0) * lin8_gdny;
                size_t base = y * 4 * w;
                size_t n = len0;
                size_t i;
#ifdef __wasm_simd128__
                i = n & ~(size_t)3;
                if (i > 0) {
                    tgs_paint_simd_grad_lut_cov_span(dst->data + base + x0 * 4, t0, lin8_gdnx, i, lin8_data, span);
                }
#else
                i = 0;
#endif
                while (i < n) {
                    uint32_t px = lin8_data[tgs_gradlut_lut_index(t0 + (float)i * lin8_gdnx)];
                    if ((px >> 24) != 0) grad_blend_px(dst->data, base + (x0 + i) * 4, px, span[i]);
                    i++;
                }
                off += len0;
                continue;
            }
            if (rad8) {
                float bx, by;
                radial_row_origin(&rad8_map, y, &bx, &by);
                float ax = rad8_map.ia;
                float ay = rad8_map.ib;
                float inv_r = rad8_map.inv_r;
                size_t base = y * 4 * w;
                size_t n = len0;
                size_t i;
#ifdef __wasm_simd128__
                i = n & ~(size_t)3;
                if (i > 0) {
                    tgs_paint_simd_rgrad_lut_cov_span(dst->data + base + x0 * 4, bx + (float)x0 * ax, by + (float)x0 * ay, ax, ay, inv_r, i, rad8_data, span);
                }
#else
                i = 0;
#endif
                while (i < n) {
                    float lx = bx + (float)(x0 + i) * ax;
                    float ly = by + (float)(x0 + i) * ay;
                    float t = __builtin_sqrtf(lx * lx + ly * ly) * inv_r;
                    uint32_t px = rad8_data[tgs_gradlut_lut_index(t)];
                    if ((px >> 24) != 0) grad_blend_px(dst->data, base + (x0 + i) * 4, px, span[i]);
                    i++;
                }
                off += len0;
                continue;
            }
            for (size_t i = 0; i < len0; i++) cov->ptr[x0 + i] = (float)span[i] / 255.0f;
            paint_row(dst, y, x0, x0 + len0, cov->ptr, style, blend, mult);
            off += len0;
        }
        tgs_prof_count(TGS_PROF_RZC, nrows);
        tgs_prof_count(TGS_PROF_RINIT, npxc);
        tgs_prof_add(TGS_PROF_COVROW, t0c);
        if (lin8) tgs_gradlut_lut_pix_release(lin8);
        if (rad8) tgs_gradlut_lut_pix_release(rad8);
    }
}
static TgsRastSpanVec rast_take_span_buf(void)
{
    TgsCovCacheSpanBuf sb = tgs_cov_cache_take_span_buf();
    TgsRastSpanVec v;
    v.ptr = sb.ptr;
    v.len = sb.len;
    v.cap = sb.cap;
    return v;
}

static void rast_stow_span_buf(TgsRastSpanVec v)
{
    TgsCovCacheSpanBuf sb;
    sb.ptr = v.ptr;
    sb.len = v.len;
    sb.cap = v.cap;
    tgs_cov_cache_stow_span_buf(sb);
}

static void capture_insert(TgsCovCacheKey key, TgsRastSpanVec spans, size_t px_total, bool as_plane){
#ifdef TGS_PROF
    if (as_plane && spans.len >= 8) {
        size_t nrows = 0;
        size_t plane_bytes = 0;
        tgs_cov_cache_plane_stats(spans.ptr, spans.len, &nrows, &plane_bytes);
        tgs_prof_count(TGS_PROF_PCHK, 1);
        size_t px2 = px_total > SIZE_MAX / 2 ? SIZE_MAX : px_total * 2;
        if (spans.len > nrows * 4 && plane_bytes <= px2) {
            tgs_prof_count(TGS_PROF_PCNV, 1);
            tgs_prof_count(TGS_PROF_PCS, spans.len);
            tgs_prof_count(TGS_PROF_PCPX, px_total);
            tgs_prof_count(TGS_PROF_PCBY, plane_bytes);
            tgs_prof_count(TGS_PROF_PCROW, nrows);
        }
    }
#endif
    if (as_plane && tgs_cov_cache_spans_fragmented(spans.ptr, spans.len, px_total)) {
        TgsCovCacheEntry entry;
        if (tgs_cov_cache_spans_to_cov_entry(spans.ptr, spans.len, &entry)) {
            tgs_cov_cache_insert(key, entry);
        }
        rast_stow_span_buf(spans);
    } else {
        TgsCovCacheEntry entry;
        tgs_cov_cache_entry_init(&entry);
        tgs_cov_cache_entry_set_spans(&entry, spans.ptr, spans.len, spans.cap);
        tgs_cov_cache_insert(key, entry);
    }
}

static void paint_span_fast(const SpanPaint *p, TgsRastPixBuf *dst, size_t row, size_t c0, size_t c1, uint8_t cova8)
{
    size_t n = c1 - c0;
    if (p->kind == TGS_RAST_PAINT_SOLID) {
        tgs_prof_count(TGS_PROF_SOLIDPX, n);
        tgs_prof_count(TGS_PROF_SOLIDSP, 1);
    } else {
        tgs_prof_count(TGS_PROF_GRADPX, n);
        tgs_prof_count(TGS_PROF_GRADSP, 1);
    }
    if (n < 8) {
        tgs_prof_count(TGS_PROF_SPANSHORT, 1);
        tgs_prof_count(TGS_PROF_SPANSHORTPX, n);
    }
    tgs_prof_count(TGS_PROF_SPANPXP, n);
    if (p->kind == TGS_RAST_PAINT_SOLID) {
        size_t base = row * 4 * (size_t)dst->width;
        uint8_t *q = dst->data + base + c0 * 4;
        if (n < 4) {
            tgs_paint_simd_solid_span_small(q, p->col, cova8, n);
        } else {
            tgs_paint_simd_solid_grad_span(q, p->col, cova8, n);
        }
    } else if (p->kind == TGS_RAST_PAINT_LINEAR) {
        float gc = ((float)row + 0.5f - p->gy0) * p->gdy;
        paint_grad_span(dst, row, c0, c1, cova8, p->gx0, p->gdtn, gc * p->gdinv, tgs_gradlut_lut_pix_data(p->lut), p->opaque);
    } else {
        paint_rgrad_span(dst, row, c0, c1, cova8, &p->map, tgs_gradlut_lut_pix_data(p->lut), p->opaque);
    }
}

typedef struct {
    TgsRastPixBuf *dst;
    uint8_t *data_ptr;
    size_t stride;
    bool has_solid;
    uint32_t solid_col;
    bool capture;
    bool skip_paint;
    bool scan;
    bool probe_on;
    bool dbg_shape;
    uint64_t *dbg_rows;
    uint64_t *dbg_ext;
    uint64_t *dbg_nz;
    TgsRastSpanVec *spans;
    size_t *px_total;
    bool *overflow;
    uint64_t *nspans;
    uint64_t *npx;
    const SpanPaint *painter;
    float *cov;
    const TgsRastPaintStyle *style;
    TgsRastBlend blend;
    double mult;
} RowPainter;

static void row_painter_span(void *user, size_t y, size_t x0, size_t len, uint8_t cv)
{
    (void)user;
    (void)y;
    (void)x0;
    (void)len;
    (void)cv;
}

static void row_painter_row(void *user, size_t y, size_t x0, const uint8_t *row, size_t len)
{
    RowPainter *self = (RowPainter *)user;
    TgsRastPixBuf *dst = self->dst;
    uint8_t *data_ptr = self->data_ptr;
    size_t stride = self->stride;
    bool scan = self->scan;
    bool probe_on = self->probe_on;
    bool dbg_shape = self->dbg_shape;
    uint64_t *dbg_rows = self->dbg_rows;
    uint64_t *dbg_ext = self->dbg_ext;
    uint64_t *dbg_nz = self->dbg_nz;
    uint32_t solid_col = self->solid_col;
    bool capture = self->capture;
    bool skip_paint = self->skip_paint;
    TgsRastSpanVec *spans = self->spans;
    size_t *px_total = self->px_total;
    bool *overflow = self->overflow;
#ifdef TGS_PROF
    uint64_t *nspans = self->nspans;
    uint64_t *npx = self->npx;
#endif
    const SpanPaint *painter_ref = self->painter;
    float *cov = self->cov;
    const TgsRastPaintStyle *style = self->style;
    TgsRastBlend blend = self->blend;
    double mult = self->mult;
    if (len == 0) return;
    if (probe_on && y == 20) {
        probe_begin_line();
        text_str(&g_probe, "row20 x0=");
        text_u64(&g_probe, x0);
        text_str(&g_probe, " len=");
        text_u64(&g_probe, len);
        size_t i = 0;
        while (i < len) {
            uint8_t cv = row[i];
            size_t s0 = i;
            i++;
            while (i < len && row[i] == cv) i++;
            if (cv != 0) {
                text_str(&g_probe, " [");
                text_u64(&g_probe, x0 + s0);
                text_ch(&g_probe, ',');
                text_u64(&g_probe, x0 + i);
                text_str(&g_probe, " cv=");
                text_u64(&g_probe, cv);
                text_ch(&g_probe, ']');
            }
        }
    }
    if (dbg_shape) {
        *dbg_rows += 1;
        *dbg_ext += len;
        for (size_t i = 0; i < len; i++) {
            if (row[i] != 0) *dbg_nz += 1;
        }
    }
    tgs_rast_pixbuf_mark(dst, y, x0, x0 + len);
    if (self->has_solid) {
        if (!skip_paint && !capture) {
#ifdef TGS_PROF
            *nspans += 1;
            *npx += len;
#endif
            tgs_paint_simd_solid_cov_row(data_ptr + y * stride + x0 * 4, row, solid_col, len);
            return;
        }
        if (!skip_paint && capture) {
            size_t i = 0;
            while (i < len) {
                uint8_t cv = row[i];
                size_t s = i;
                i++;
                while (i < len && row[i] == cv) i++;
                if (cv == 0) continue;
                size_t run = i - s;
#ifdef TGS_PROF
                *nspans += 1;
                *npx += run;
#endif
                capture_push(spans, px_total, overflow, y, x0 + s, run, cv);
                uint8_t *p = data_ptr + y * stride + (x0 + s) * 4;
                uint32_t cov8 = cv;
                if (run < 8) {
                    tgs_paint_simd_solid_span_small(p, solid_col, cov8, run);
                } else {
                    tgs_paint_simd_solid_grad_span(p, solid_col, cov8, run);
                }
            }
            return;
        }
        if (capture) {
            size_t i = 0;
            while (i < len) {
                uint8_t cv = row[i];
                size_t s = i;
                i++;
                while (i < len && row[i] == cv) i++;
                if (cv == 0) continue;
                size_t run = i - s;
#ifdef TGS_PROF
                *nspans += 1;
                *npx += run;
#endif
                capture_push(spans, px_total, overflow, y, x0 + s, run, cv);
            }
        }
        return;
    }
    if (!scan) return;
    size_t i = 0;
    while (i < len) {
        uint8_t cv = row[i];
        size_t s = i;
        i++;
        while (i < len && row[i] == cv) i++;
        if (cv == 0) continue;
        size_t run = i - s;
#ifdef TGS_PROF
        *nspans += 1;
        *npx += run;
#endif
        if (capture) capture_push(spans, px_total, overflow, y, x0 + s, run, cv);
        if (skip_paint) continue;
        size_t xs0 = x0 + s;
        size_t xe = x0 + i;
        if (painter_ref) {
            paint_span_fast(painter_ref, dst, y, xs0, xe, cv);
        } else {
            float a = (float)cv / 255.0f;
            for (size_t k = xs0; k < xe; k++) cov[k] = a;
            paint_row(dst, y, xs0, xe, cov, style, blend, mult);
        }
    }
}

typedef struct {
    TgsRastPixBuf *dst;
    uint8_t *data_ptr;
    size_t stride;
    const uint32_t *prem_tab;
    const SpanPaint *painter;
    bool skip_paint;
    bool capture;
    bool dbg_shape;
    uint64_t *dbg_rows;
    uint64_t *dbg_ext;
    uint64_t *dbg_nz;
    TgsRastSpanVec *spans;
    size_t *px_total;
    bool *overflow;
    uint64_t *nspans;
    uint64_t *npx;
    float *cov;
    const TgsRastPaintStyle *style;
    TgsRastBlend blend;
    double mult;
    size_t mk_y;
    size_t mk0;
    size_t mk1;
} SpanEmit;

static void span_emit_cb(void *user, size_t y, size_t x0, size_t len, uint8_t cv)
{
    SpanEmit *e = (SpanEmit *)user;
    if (len == 0) return;
    if (e->dbg_shape) {
        *e->dbg_rows += 1;
        *e->dbg_ext += len;
        *e->dbg_nz += len;
    }
    if (!tgs_cov_cache_skip_mark()) {
        if (y != e->mk_y) {
            if (e->mk_y != SIZE_MAX) tgs_rast_pixbuf_mark(e->dst, e->mk_y, e->mk0, e->mk1);
            e->mk_y = y;
            e->mk0 = x0;
            e->mk1 = x0 + len;
        } else {
            if (x0 < e->mk0) e->mk0 = x0;
            size_t xe = x0 + len;
            if (xe > e->mk1) e->mk1 = xe;
        }
    }
    if (!e->skip_paint) {
        if (e->prem_tab) {
            if (len < 8) {
                tgs_prof_count(TGS_PROF_PAINTF, len);
                uint32_t prem = e->prem_tab[cv];
                uint32_t inv = 256 - (prem >> 24);
                uint8_t *p = e->data_ptr + y * e->stride + x0 * 4;
                for (size_t i = 0; i < len; i++) tgs_paint_simd_over_prem_px(p + i * 4, prem, inv);
            } else if (e->painter) {
                tgs_prof_count(TGS_PROF_PAINTF, len);
                paint_span_fast(e->painter, e->dst, y, x0, x0 + len, cv);
            }
        } else if (e->painter) {
            tgs_prof_count(TGS_PROF_PAINTF, len);
            paint_span_fast(e->painter, e->dst, y, x0, x0 + len, cv);
        } else {
            tgs_prof_count(TGS_PROF_PAINTSP, len);
            float a = (float)cv / 255.0f;
            for (size_t k = x0; k < x0 + len; k++) e->cov[k] = a;
            paint_row(e->dst, y, x0, x0 + len, e->cov, e->style, e->blend, e->mult);
        }
    }
    if (e->capture) capture_push(e->spans, e->px_total, e->overflow, y, x0, len, cv);
#ifdef TGS_PROF
    *e->nspans += 1;
    *e->npx += len;
#endif
}

static TgsCellsRaster *g_cell_raster;

static TgsCellsRaster *cell_raster(void)
{
    if (!g_cell_raster) g_cell_raster = tgs_cells_raster_new();
    return g_cell_raster;
}

static bool coord_finite(float v)
{
    return v == v && __builtin_fabsf(v) != __builtin_inff();
}

static void deposit_poly(TgsCellsRaster *cells, const TgsRastPt *pts, size_t len, float wf, float hf)
{
    bool has_prev = false;
    bool has_first = false;
    int32_t prev_x = 0;
    int32_t prev_y = 0;
    int32_t first_x = 0;
    int32_t first_y = 0;
    for (size_t idx = 0; idx < len; idx++) {
        float px = (float)pts[idx].x;
        float py = (float)pts[idx].y;
        bool ok = coord_finite(px) && coord_finite(py);
        int32_t sx = 0;
        int32_t sy = 0;
        if (ok) {
            sx = tgs_cells_snap_coord(px, wf);
            sy = tgs_cells_snap_coord(py, hf);
        }
        if (idx == 0) {
            has_first = ok;
            first_x = sx;
            first_y = sy;
        }
        if (has_prev && ok) tgs_cells_raster_draw_line_snapped(cells, prev_x, prev_y, sx, sy);
        has_prev = ok;
        prev_x = sx;
        prev_y = sy;
    }
    if (has_prev && has_first) tgs_cells_raster_draw_line_snapped(cells, prev_x, prev_y, first_x, first_y);
}

static bool span_paint_of(const TgsRastPaintStyle *style, TgsRastBlend blend, double mult, SpanPaint *out)
{
    if (blend != TGS_RAST_BLEND_SRC_OVER || mult != 1.0) return false;
    out->lut = 0;
    if (style->kind == TGS_RAST_PAINT_SOLID) {
        out->kind = TGS_RAST_PAINT_SOLID;
        out->col = tgs_gradlut_solid_col_u32(&style->solid);
        return true;
    }
    if (style->kind == TGS_RAST_PAINT_LINEAR) {
        float dx = style->x1 - style->x0;
        float dy = style->y1 - style->y0;
        float len2 = dx * dx + dy * dy;
        bool opaque = false;
        TgsGradlutLutPix *lut = tgs_gradlut_lut_pix_and_opaque(&style->stops, &opaque);
        if (len2 > 1e-9f) {
            float dinv = 1.0f / len2;
            out->kind = TGS_RAST_PAINT_LINEAR;
            out->gx0 = style->x0;
            out->gy0 = style->y0;
            out->gdy = dy;
            out->gdtn = dx * dinv;
            out->gdinv = dinv;
            out->lut = lut;
            out->opaque = opaque;
            return true;
        }
        uint32_t col = tgs_gradlut_lut_pix_data(lut)[0];
        if (lut) tgs_gradlut_lut_pix_release(lut);
        out->kind = TGS_RAST_PAINT_SOLID;
        out->col = col;
        return true;
    }
    bool opaque = false;
    TgsGradlutLutPix *lut = tgs_gradlut_lut_pix_and_opaque(&style->stops, &opaque);
    if (style->map.inv_r == 0.0f) {
        uint32_t col = tgs_gradlut_lut_pix_data(lut)[0];
        if (lut) tgs_gradlut_lut_pix_release(lut);
        out->kind = TGS_RAST_PAINT_SOLID;
        out->col = col;
        return true;
    }
    out->kind = TGS_RAST_PAINT_RADIAL;
    out->map = style->map;
    out->lut = lut;
    out->opaque = opaque;
    return true;
}

static void raster_cells(TgsRastPixBuf *dst, RastPolys *polys, bool even_odd, const TgsRastPaintStyle *style, TgsRastBlend blend, double mult, TgsCovCacheCovBuf *cov, TgsCovCacheKey key, bool prefer_dense)
{
    tgs_prof_count(TGS_PROF_FROWG, 1);
    size_t w = dst->width;
    size_t h = dst->height;
    if (w == 0 || h == 0 || polys->len == 0) return;
    if (cov->len < w) cov_resize(cov, w);
    bool capture = false;
    if (tgs_cov_cache_capture_enabled()) {
        bool rep = tgs_cov_cache_seen_recent(key);
        tgs_cov_cache_seen_note(key);
        capture = rep;
    }
    SpanPaint painter;
    painter.lut = 0;
    bool has_painter = span_paint_of(style, blend, mult, &painter);
    if (!has_painter) tgs_prof_count(TGS_PROF_PAINTS, 1);
    bool cov_capture = style->kind == TGS_RAST_PAINT_SOLID && blend == TGS_RAST_BLEND_SRC_OVER && mult == 1.0;
    TgsRastSpanVec spans = rast_take_span_buf();
    spans.len = 0;
    size_t px_total = 0;
    bool overflow = false;
    uint64_t nspans = 0;
    uint64_t npx = 0;
    bool dbg_shape = rast_dbg_shape();
    uint64_t dbg_rows = 0;
    uint64_t dbg_ext = 0;
    uint64_t dbg_nz = 0;
    tgs_prof_count(TGS_PROF_RC, 1);
    tgs_prof_count(TGS_PROF_MASKR, 1);
    TgsCellsRaster *cells = cell_raster();
    if (!cells) return;
    tgs_cells_raster_ensure(cells, w, h);
    double t0d = tgs_prof_now();
    double t0s = tgs_prof_now();
    float wf = (float)w * TGS_CELLS_ONE_SCALE;
    float hf = (float)h * TGS_CELLS_ONE_SCALE;
    float bx0 = 3.4028234663852886e+38f;
    float by0 = 3.4028234663852886e+38f;
    float bx1 = -3.4028234663852886e+38f;
    float by1 = -3.4028234663852886e+38f;
    bool small_canvas = w * h <= RAST_DENSE_MAX_PX;
    bool want_bbox = prefer_dense && !small_canvas;
    for (size_t pi = 0; pi < polys->len; pi++) {
        TgsRastPtVec *pts = &polys->items[pi].pts;
        if (pts->len < 3) continue;
        if (poly_offscreen(pts->ptr, pts->len, (double)w, (double)h)) continue;
        if (want_bbox) {
            for (size_t k = 0; k < pts->len; k++) {
                float px = (float)pts->ptr[k].x;
                float py = (float)pts->ptr[k].y;
                if (px < bx0) bx0 = px;
                if (py < by0) by0 = py;
                if (px > bx1) bx1 = px;
                if (py > by1) by1 = py;
            }
        }
        deposit_poly(cells, pts->ptr, pts->len, wf, hf);
    }
    tgs_prof_add(TGS_PROF_RCDEP, t0d);
    tgs_prof_add(TGS_PROF_SRASDL, t0d);
    bool skip_paint = tgs_cov_cache_skip_paint();
    bool has_solid = has_painter && painter.kind == TGS_RAST_PAINT_SOLID;
    uint32_t solid_col = has_solid ? painter.col : 0;
    small_canvas = w * h <= RAST_DENSE_MAX_PX;
    double bbox_px = 0.0;
    if (bx1 > bx0 && by1 > by0) bbox_px = (double)(bx1 - bx0) * (double)(by1 - by0);
    bool dense_shape = want_bbox && has_solid && !capture && bbox_px <= RAST_DENSE_BBOX_PX;
    if (small_canvas || dense_shape) {
        uint8_t *data_ptr = dst->data;
        size_t stride = w * 4;
        bool scan = capture || (!has_solid && !skip_paint);
        RowPainter rp;
        rp.dst = dst;
        rp.data_ptr = data_ptr;
        rp.stride = stride;
        rp.has_solid = has_solid;
        rp.solid_col = solid_col;
        rp.capture = capture;
        rp.skip_paint = skip_paint;
        rp.scan = scan;
        rp.probe_on = g_probe_on;
        rp.dbg_shape = dbg_shape;
        rp.dbg_rows = &dbg_rows;
        rp.dbg_ext = &dbg_ext;
        rp.dbg_nz = &dbg_nz;
        rp.spans = &spans;
        rp.px_total = &px_total;
        rp.overflow = &overflow;
        rp.nspans = &nspans;
        rp.npx = &npx;
        rp.painter = has_painter ? &painter : 0;
        rp.cov = cov->ptr;
        rp.style = style;
        rp.blend = blend;
        rp.mult = mult;
        TgsCellsRowSink sink;
        sink.row = row_painter_row;
        sink.span = row_painter_span;
        double t_sw = tgs_prof_now();
        if (small_canvas) {
            tgs_cells_raster_sweep_rows_sink(cells, even_odd, &sink, &rp);
        } else {
            tgs_cells_raster_sweep_rows_bits_sink(cells, even_odd, &sink, &rp);
        }
        tgs_prof_add(TGS_PROF_RCSW, t_sw);
    } else {
        uint8_t *data_ptr = dst->data;
        size_t stride = w * 4;
        uint32_t solid_prem[256];
        bool has_prem = false;
        if (has_solid && !skip_paint) {
            uint32_t a8 = (solid_col >> 24) & 0xff;
            uint32_t cr = solid_col & 0xff;
            uint32_t cg = (solid_col >> 8) & 0xff;
            uint32_t cb = (solid_col >> 16) & 0xff;
            for (uint32_t cv = 0; cv < 256; cv++) {
                uint32_t c8 = cv;
                uint32_t sa;
                if (a8 == 255) {
                    sa = c8;
                } else {
                    uint32_t x = a8 * c8 + 127;
                    sa = (x + 1 + (x >> 8)) >> 8;
                }
                uint32_t xr = cr * sa + 127;
                uint32_t xg = cg * sa + 127;
                uint32_t xb = cb * sa + 127;
                uint32_t fr = (xr + 1 + (xr >> 8)) >> 8;
                uint32_t fg = (xg + 1 + (xg >> 8)) >> 8;
                uint32_t fb = (xb + 1 + (xb >> 8)) >> 8;
                solid_prem[cv] = fr | (fg << 8) | (fb << 16) | (sa << 24);
            }
            has_prem = true;
        }
        SpanEmit em;
        em.dst = dst;
        em.data_ptr = data_ptr;
        em.stride = stride;
        em.prem_tab = has_prem ? solid_prem : 0;
        em.painter = has_painter ? &painter : 0;
        em.skip_paint = skip_paint;
        em.capture = capture;
        em.dbg_shape = dbg_shape;
        em.dbg_rows = &dbg_rows;
        em.dbg_ext = &dbg_ext;
        em.dbg_nz = &dbg_nz;
        em.spans = &spans;
        em.px_total = &px_total;
        em.overflow = &overflow;
        em.nspans = &nspans;
        em.npx = &npx;
        em.cov = cov->ptr;
        em.style = style;
        em.blend = blend;
        em.mult = mult;
        em.mk_y = SIZE_MAX;
        em.mk0 = 0;
        em.mk1 = 0;
        tgs_cells_raster_sweep_spans(cells, even_odd, span_emit_cb, &em);
        if (em.mk_y != SIZE_MAX && !tgs_cov_cache_skip_mark()) tgs_rast_pixbuf_mark(dst, em.mk_y, em.mk0, em.mk1);
    }
    tgs_prof_add(TGS_PROF_SRASSW, t0s);
    tgs_prof_count(TGS_PROF_RACT, nspans);
    tgs_prof_count(TGS_PROF_FROWM, npx);
    if (dbg_shape) {
        double mbx0 = 1.7976931348623157e+308;
        double mby0 = 1.7976931348623157e+308;
        double mbx1 = -1.7976931348623157e+308;
        double mby1 = -1.7976931348623157e+308;
        for (size_t pi = 0; pi < polys->len; pi++) {
            TgsRastPtVec *pts = &polys->items[pi].pts;
            for (size_t k = 0; k < pts->len; k++) {
                if (pts->ptr[k].x < mbx0) mbx0 = pts->ptr[k].x;
                if (pts->ptr[k].y < mby0) mby0 = pts->ptr[k].y;
                if (pts->ptr[k].x > mbx1) mbx1 = pts->ptr[k].x;
                if (pts->ptr[k].y > mby1) mby1 = pts->ptr[k].y;
            }
        }
        const char *kind = style->kind == TGS_RAST_PAINT_SOLID ? "solid" : "grad";
        probe_begin_line();
        text_str(&g_probe, "[shape] polys=");
        text_u64(&g_probe, polys->len);
        text_str(&g_probe, " rows=");
        text_u64(&g_probe, dbg_rows);
        text_str(&g_probe, " ext=");
        text_u64(&g_probe, dbg_ext);
        text_str(&g_probe, " nz=");
        text_u64(&g_probe, dbg_nz);
        text_str(&g_probe, " bbox=(");
        text_fixed(&g_probe, mbx0, 1);
        text_ch(&g_probe, ',');
        text_fixed(&g_probe, mby0, 1);
        text_str(&g_probe, ")-(");
        text_fixed(&g_probe, mbx1, 1);
        text_ch(&g_probe, ',');
        text_fixed(&g_probe, mby1, 1);
        text_str(&g_probe, ") kind=");
        text_str(&g_probe, kind);
        text_str(&g_probe, " eo=");
        text_u64(&g_probe, even_odd ? 1 : 0);
    }
    if (capture && !overflow) {
        double t_cap = tgs_prof_now();
        capture_insert(key, spans, px_total, cov_capture);
        tgs_prof_add(TGS_PROF_RCCAP, t_cap);
    } else {
        rast_stow_span_buf(spans);
    }
    if (has_painter && painter.lut) tgs_gradlut_lut_pix_release(painter.lut);
}

typedef struct {
    TgsRastPixBuf *dst;
    size_t w;
    size_t h;
    bool has_solid;
    uint32_t solid_col;
    bool skip_paint;
    bool capture;
    const SpanPaint *painter;
    float *cov;
    const TgsRastPaintStyle *style;
    TgsRastBlend blend;
    double mult;
    TgsRastSpanVec *spans;
    size_t *px_total;
    bool *overflow;
    bool even_odd;
    RastPolys *polys;
    size_t polys_len;
} AccumCtx;

static void accum_solid_sink(void *user, size_t y, size_t x0, const uint8_t *slice, size_t len)
{
    AccumCtx *c = (AccumCtx *)user;
    size_t base = y * 4 * c->w + x0 * 4;
    tgs_rast_pixbuf_mark(c->dst, y, x0, x0 + len);
    if (!c->skip_paint) {
        tgs_paint_simd_solid_cov_row(c->dst->data + base, slice, c->solid_col, len);
    }
    if (c->capture) {
        size_t pend_x0 = 0;
        size_t pend_len = 0;
        uint8_t pend_cov = 0;
        bool pend = false;
        for (size_t i = 0; i < len; i++) {
            uint8_t cv = slice[i];
            size_t xe = x0 + i;
            if (pend && pend_cov == cv && pend_x0 + pend_len == xe) {
                pend_len++;
            } else {
                if (pend) capture_push(c->spans, c->px_total, c->overflow, y, pend_x0, pend_len, pend_cov);
                pend = cv != 0;
                if (pend) {
                    pend_x0 = xe;
                    pend_len = 1;
                    pend_cov = cv;
                }
            }
        }
        if (pend) capture_push(c->spans, c->px_total, c->overflow, y, pend_x0, pend_len, pend_cov);
    }
}

static void accum_scan_sink(void *user, size_t y, size_t x0, const uint8_t *slice, size_t len)
{
    AccumCtx *c = (AccumCtx *)user;
    tgs_rast_pixbuf_mark(c->dst, y, x0, x0 + len);
    size_t pend_x0 = 0;
    size_t pend_len = 0;
    uint8_t pend_cov = 0;
    bool pend = false;
    for (size_t i = 0; i < len; i++) {
        uint8_t cv = slice[i];
        size_t xe = x0 + i;
        if (pend && pend_cov == cv && pend_x0 + pend_len == xe) {
            pend_len++;
        } else {
            if (pend) {
                size_t e1 = pend_x0 + pend_len;
                if (!c->skip_paint) {
                    if (c->painter) {
                        paint_span_fast(c->painter, c->dst, y, pend_x0, e1, pend_cov);
                    } else {
                        float a = (float)pend_cov / 255.0f;
                        for (size_t k = pend_x0; k < e1; k++) c->cov[k] = a;
                        paint_row(c->dst, y, pend_x0, e1, c->cov, c->style, c->blend, c->mult);
                    }
                }
            }
            pend = cv != 0;
            if (pend) {
                pend_x0 = xe;
                pend_len = 1;
                pend_cov = cv;
            }
        }
    }
    if (pend) {
        size_t e1 = pend_x0 + pend_len;
        if (!c->skip_paint) {
            if (c->painter) {
                paint_span_fast(c->painter, c->dst, y, pend_x0, e1, pend_cov);
            } else {
                float a = (float)pend_cov / 255.0f;
                for (size_t k = pend_x0; k < e1; k++) c->cov[k] = a;
                paint_row(c->dst, y, pend_x0, e1, c->cov, c->style, c->blend, c->mult);
            }
        }
    }
    if (c->capture) {
        pend = false;
        for (size_t i = 0; i < len; i++) {
            uint8_t cv = slice[i];
            size_t xe = x0 + i;
            if (pend && pend_cov == cv && pend_x0 + pend_len == xe) {
                pend_len++;
            } else {
                if (pend) capture_push(c->spans, c->px_total, c->overflow, y, pend_x0, pend_len, pend_cov);
                pend = cv != 0;
                if (pend) {
                    pend_x0 = xe;
                    pend_len = 1;
                    pend_cov = cv;
                }
            }
        }
        if (pend) capture_push(c->spans, c->px_total, c->overflow, y, pend_x0, pend_len, pend_cov);
    }
}

static double *g_accum_pts;
static size_t g_accum_pts_cap;

static void raster_accum_body(TgsAccum *acc, void *user)
{
    AccumCtx *c = (AccumCtx *)user;
    double t0ad = tgs_prof_now();
    for (size_t pi = 0; pi < c->polys_len; pi++) {
        TgsRastPtVec *pts = &c->polys->items[pi].pts;
        if (pts->len < 2) continue;
        if (pts->len >= 3 && poly_offscreen(pts->ptr, pts->len, (double)c->w, (double)c->h)) continue;
        size_t need = pts->len * 2;
        if (!rast_grow((void **)&g_accum_pts, &g_accum_pts_cap, sizeof(double), need)) continue;
        for (size_t k = 0; k < pts->len; k++) {
            g_accum_pts[k * 2] = pts->ptr[k].x;
            g_accum_pts[k * 2 + 1] = pts->ptr[k].y;
        }
        tgs_accum_fill_contours(acc, g_accum_pts, pts->len);
    }
    tgs_prof_add(TGS_PROF_ADL, t0ad);
    if (c->has_solid) {
        double t0aw = tgs_prof_now();
        tgs_accum_sweep(acc, c->even_odd, accum_solid_sink, c);
        tgs_prof_add(TGS_PROF_ASW, t0aw);
        return;
    }
    double t0aw = tgs_prof_now();
    tgs_accum_sweep(acc, c->even_odd, accum_scan_sink, c);
    tgs_prof_add(TGS_PROF_ASW, t0aw);
}

static void raster_accum(TgsRastPixBuf *dst, RastPolys *polys, bool even_odd, const TgsRastPaintStyle *style, TgsRastBlend blend, double mult, TgsCovCacheCovBuf *cov, TgsCovCacheKey key)
{
    tgs_prof_count(TGS_PROF_FPTS, 1);
    size_t w = dst->width;
    size_t h = dst->height;
    if (w == 0 || h == 0 || polys->len == 0) return;
    if (cov->len < w) cov_resize(cov, w);
    bool capture = false;
    if (tgs_cov_cache_capture_enabled()) {
        bool rep = tgs_cov_cache_seen_recent(key);
        tgs_cov_cache_seen_note(key);
        capture = rep;
    }
    SpanPaint painter;
    painter.lut = 0;
    bool has_painter = span_paint_of(style, blend, mult, &painter);
    if (!has_painter) tgs_prof_count(TGS_PROF_PAINTS, 1);
    bool cov_capture = style->kind == TGS_RAST_PAINT_SOLID && blend == TGS_RAST_BLEND_SRC_OVER && mult == 1.0;
    TgsRastSpanVec spans = rast_take_span_buf();
    spans.len = 0;
    size_t px_total = 0;
    bool overflow = false;
    tgs_prof_count(TGS_PROF_RC, 1);
    bool has_solid = has_painter && painter.kind == TGS_RAST_PAINT_SOLID;
    uint32_t solid_col = has_solid ? painter.col : 0;
    bool skip_paint = tgs_cov_cache_skip_paint();
    AccumCtx ctx;
    ctx.dst = dst;
    ctx.w = w;
    ctx.h = h;
    ctx.has_solid = has_solid;
    ctx.solid_col = solid_col;
    ctx.skip_paint = skip_paint;
    ctx.capture = capture;
    ctx.painter = has_painter ? &painter : 0;
    ctx.cov = cov->ptr;
    ctx.style = style;
    ctx.blend = blend;
    ctx.mult = mult;
    ctx.spans = &spans;
    ctx.px_total = &px_total;
    ctx.overflow = &overflow;
    ctx.even_odd = even_odd;
    ctx.polys = polys;
    ctx.polys_len = polys->len;
    tgs_accum_with(w, h, raster_accum_body, &ctx);
    if (has_painter && painter.lut) tgs_gradlut_lut_pix_release(painter.lut);
    if (capture && !overflow) {
        capture_insert(key, spans, px_total, cov_capture);
    } else {
        rast_stow_span_buf(spans);
    }
}
typedef struct {
    TgsRastPixBuf *dst;
    TgsCovCacheCovBuf *cov;
    const TgsRastPaintStyle *style;
    TgsRastBlend blend;
    double mult;
} ReplayCtx;

static void replay_cov_cb(void *user, const TgsCovCacheEntry *entry)
{
    ReplayCtx *ctx = (ReplayCtx *)user;
    replay_cov(ctx->dst, entry, ctx->cov, ctx->style, ctx->blend, ctx->mult);
}

static void fill_pix_impl(TgsRastPixBuf *dst, const TgsRenderPc *cmds, size_t cmds_len, bool even_odd, const TgsRastPaintStyle *style, TgsRastBlend blend, double mult)
{
    if (dst->width == 0 || dst->height == 0) return;
    double t0k = tgs_prof_now();
    TgsCovCacheKey key = cmds_key(1, even_odd, dst->width, dst->height, cmds, cmds_len, 0, 0);
    tgs_prof_add(TGS_PROF_KEYS, t0k);
    tgs_cov_cache_seen_note(key);
    if (tgs_cov_cache_seen_cur(key)) tgs_prof_count(TGS_PROF_DUPKEY, 1);
    double t0r = tgs_prof_now();
    TgsCovCacheCovBuf cov = tgs_cov_cache_take_cov_buf();
    ReplayCtx rctx;
    rctx.dst = dst;
    rctx.cov = &cov;
    rctx.style = style;
    rctx.blend = blend;
    rctx.mult = mult;
    bool hit = tgs_cov_cache_hit(key, replay_cov_cb, &rctx);
    if (hit) {
        tgs_cov_cache_stow_cov_buf(cov);
        tgs_prof_count(TGS_PROF_COVHIT, 1);
        tgs_prof_add(TGS_PROF_REPC, t0r);
        tgs_prof_add(TGS_PROF_FRAS, t0r);
        return;
    }
    if (tgs_cov_cache_skip_fresh()) {
        tgs_cov_cache_stow_cov_buf(cov);
        tgs_prof_add(TGS_PROF_FRAS, t0r);
        return;
    }
    double t0f = tgs_prof_now();
    RastPolys *raw = flatten_shared(cmds, cmds_len);
    RastPolys *tmp = clip_polys(raw);
    RastPolys *polys = clip_polys_rect(tmp, (float)dst->width, (float)dst->height);
    polys_release(tmp);
    if (g_probe_on) {
        double x0 = __builtin_inf();
        double y0 = __builtin_inf();
        double x1 = -__builtin_inf();
        double y1 = -__builtin_inf();
        for (size_t pi = 0; pi < raw->len; pi++) {
            TgsRastPtVec *pts = &raw->items[pi].pts;
            for (size_t k = 0; k < pts->len; k++) {
                if (pts->ptr[k].x < x0) x0 = pts->ptr[k].x;
                if (pts->ptr[k].x > x1) x1 = pts->ptr[k].x;
                if (pts->ptr[k].y < y0) y0 = pts->ptr[k].y;
                if (pts->ptr[k].y > y1) y1 = pts->ptr[k].y;
            }
        }
        probe_begin_line();
        text_str(&g_probe, "fill depth=");
        text_u64(&g_probe, g_clip_len);
        text_str(&g_probe, " raw=");
        text_u64(&g_probe, raw->len);
        text_str(&g_probe, " clipped=");
        text_u64(&g_probe, polys->len);
        text_str(&g_probe, " rawbox=");
        text_fixed(&g_probe, x0, 1);
        text_ch(&g_probe, ',');
        text_fixed(&g_probe, y0, 1);
        text_str(&g_probe, "..");
        text_fixed(&g_probe, x1, 1);
        text_ch(&g_probe, ',');
        text_fixed(&g_probe, y1, 1);
        text_str(&g_probe, " quads=");
        for (size_t qi = 0; qi < g_clip_len; qi++) {
            if (qi > 0) text_ch(&g_probe, ' ');
            text_ch(&g_probe, '[');
            for (size_t k = 0; k < 4; k++) {
                if (k > 0) text_ch(&g_probe, ' ');
                text_fixed(&g_probe, g_clip_stack[qi].q[k][0], 1);
                text_ch(&g_probe, ',');
                text_fixed(&g_probe, g_clip_stack[qi].q[k][1], 1);
            }
            text_ch(&g_probe, ']');
        }
    }
#ifdef TGS_PROF
    {
        uint64_t fpts = 0;
        for (size_t pi = 0; pi < polys->len; pi++) fpts += polys->items[pi].pts.len;
        tgs_prof_count(TGS_PROF_FPTS, fpts);
    }
#endif
    if (polys->len == 0) {
        polys_release(polys);
        polys_release(raw);
        tgs_cov_cache_stow_cov_buf(cov);
        tgs_prof_add(TGS_PROF_FPREP, t0f);
        tgs_prof_add(TGS_PROF_FRAS, t0r);
        return;
    }
    bool sparse_mode = sparse_wins(polys, dst->width, dst->height);
    tgs_prof_add(TGS_PROF_FPREP, t0f);
    if (tgs_cov_cache_skip_raster()) {
        polys_release(polys);
        polys_release(raw);
        tgs_cov_cache_stow_cov_buf(cov);
        return;
    }
    if (sparse_mode) {
        tgs_prof_count(TGS_PROF_RCALLS, 1);
        tgs_prof_count(TGS_PROF_FROWG, 1);
        raster_cells(dst, polys, even_odd, style, blend, mult, &cov, key, false);
    } else {
        tgs_prof_count(TGS_PROF_RACC, 1);
        tgs_prof_count(TGS_PROF_FPTS, 1);
        raster_accum(dst, polys, even_odd, style, blend, mult, &cov, key);
    }
    polys_release(polys);
    polys_release(raw);
    tgs_cov_cache_stow_cov_buf(cov);
    tgs_prof_add(TGS_PROF_FRAS, t0r);
}

void tgs_rast_fill_pix(TgsRastPixBuf *dst, const TgsRenderPc *cmds, size_t cmds_len, bool even_odd, const TgsRastPaintStyle *style, TgsRastBlend blend, double mult)
{
    TgsProfAprobeGuard g = tgs_prof_aprobe_enter(TGS_PROF_APROBE_AFILL);
    fill_pix_impl(dst, cmds, cmds_len, even_odd, style, blend, mult);
    tgs_prof_aprobe_guard_drop(g);
}

void tgs_rast_fill(TgsRastPixBuf *dst, const TgsRenderPc *cmds, size_t cmds_len, bool even_odd, const TgsRastPaintStyle *style)
{
    tgs_rast_fill_pix(dst, cmds, cmds_len, even_odd, style, TGS_RAST_BLEND_SRC_OVER, 1.0);
}

void tgs_rast_fill_with(TgsRastPixBuf *dst, const TgsRenderPc *cmds, size_t cmds_len, bool even_odd, const TgsRastPaintStyle *style, TgsRastBlend blend, double mult)
{
    tgs_rast_fill_pix(dst, cmds, cmds_len, even_odd, style, blend, mult);
}

typedef struct {
    size_t index;
    double dir[2];
    double len;
} StrokeSeg;

typedef struct {
    StrokeSeg *segs;
    size_t segs_len;
    size_t segs_cap;
    TgsRastPtVec *free;
    size_t free_len;
    size_t free_cap;
    size_t free_bytes;
    RastPoly *outlines;
    size_t outlines_len;
    size_t outlines_cap;
} StrokeScratch;

static StrokeScratch g_stroke;

static double g_out_scale = 1.0;

static void set_out_scale(uint32_t w)
{
    g_out_scale = clampd((double)w / 512.0, 0.05, 1.0);
}

static float arc_step(float r)
{
    float scale = (float)g_out_scale;
    float ms = scale > 0.05f ? scale : 0.05f;
    float tol = RAST_ARC_TOL / ms;
    float max_step = minf2(0.35f / ms, 1.2f);
    float rr = r > 1e-3f ? r : 1e-3f;
    return clampf(__builtin_sqrtf(8.0f * tol / rr), 0.0655f, max_step);
}

static void push_arc(TgsRastPtVec *out, TgsRastPt c, float a0, float sweep, float r)
{
    float step = arc_step(r);
    float nf = __builtin_ceilf(__builtin_fabsf(sweep) / step);
    size_t n = nf >= 1.0f ? (size_t)nf : 1;
    if (n > 48) n = 48;
    for (size_t k = 1; k <= n; k++) {
        float t = (float)k / (float)n;
        float ang = a0 + sweep * t;
        TgsRastPt p;
        p.x = (double)((float)c.x + rast_cosf(ang) * r);
        p.y = (double)((float)c.y + rast_sinf(ang) * r);
        ptvec_push(out, p);
    }
}

typedef struct {
    TgsRastPtVec pts;
    bool movable;
} SBorder;

static void sborder_line_to(SBorder *b, double x, double y, bool movable)
{
    if (b->movable) {
        if (b->pts.len > 0) {
            b->pts.ptr[b->pts.len - 1].x = x;
            b->pts.ptr[b->pts.len - 1].y = y;
        }
    } else if (b->pts.len > 0) {
        TgsRastPt q = b->pts.ptr[b->pts.len - 1];
        if (__builtin_fabs(q.x - x) >= 0.03125 || __builtin_fabs(q.y - y) >= 0.03125) {
            TgsRastPt p = {x, y};
            ptvec_push(&b->pts, p);
        }
    } else {
        TgsRastPt p = {x, y};
        ptvec_push(&b->pts, p);
    }
    b->movable = movable;
}

static void sborder_arc_to(SBorder *b, TgsRastPt c, double r, double a0, double sweep)
{
    b->movable = false;
    double step = (double)arc_step((float)r);
    double nf = __builtin_ceil(__builtin_fabs(sweep) / step);
    size_t n = nf >= 1.0 ? (size_t)nf : 1;
    if (n > 48) n = 48;
    for (size_t k = 1; k <= n; k++) {
        double ang = a0 + sweep * ((double)k / (double)n);
        TgsRastPt p;
        p.x = c.x + rast_cos(ang) * r;
        p.y = c.y + rast_sin(ang) * r;
        ptvec_push(&b->pts, p);
    }
}

static void process_corner(SBorder *b0, SBorder *b1, TgsRastPt p, TgsRastPt d_in, TgsRastPt d_out, double prev_len, double next_len, bool gap, double half, uint8_t join, double mlimit)
{
    double cross = d_in.x * d_out.y - d_in.y * d_out.x;
    double dot = d_in.x * d_out.x + d_in.y * d_out.y;
    if (__builtin_fabs(cross) < 1e-6 && dot >= 0.0 && !gap) return;
    bool reversal = __builtin_fabs(cross) < 1e-6 && dot < 0.0;
    bool inside_is_b0 = reversal ? true : cross > 0.0;
    SBorder *bi = inside_is_b0 ? b0 : b1;
    SBorder *bo = inside_is_b0 ? b1 : b0;
    double si = inside_is_b0 ? 1.0 : -1.0;
    double so = inside_is_b0 ? -1.0 : 1.0;
    double n_in[2] = {-d_in.y, d_in.x};
    double n_out[2] = {-d_out.y, d_out.x};
    double denom = 1.0 + dot;
    bool can_intersect = !reversal && denom > 1e-6 && bi->movable && prev_len > 0.0 && next_len > 0.0;
    if (can_intersect) {
        double t = __builtin_fabs(half * cross / denom);
        if (!(prev_len >= t && next_len >= t)) can_intersect = false;
    }
    if (can_intersect) {
        double k = half / denom;
        sborder_line_to(bi, p.x + si * (n_in[0] + n_out[0]) * k, p.y + si * (n_in[1] + n_out[1]) * k, false);
    } else {
        bi->movable = false;
        sborder_line_to(bi, p.x + si * n_out[0] * half, p.y + si * n_out[1] * half, false);
    }
    bool smooth = !gap && dot >= (double)RAST_COS_SMOOTH && !reversal;
    if (smooth) {
        if (denom > 1e-6) {
            double k = half / denom;
            sborder_line_to(bo, p.x + so * (n_in[0] + n_out[0]) * k, p.y + so * (n_in[1] + n_out[1]) * k, false);
        }
        return;
    }
    if (join == 2) {
        double start[2] = {so * n_in[0], so * n_in[1]};
        double sweep = reversal ? -so * RAST_PI : rast_atan2(cross, dot);
        double a0 = rast_atan2(start[1], start[0]);
        sborder_arc_to(bo, p, half, a0, sweep);
    } else {
        bool within = join == 1 && mlimit > 0.0 && denom > 1e-6 && 0.5 * mlimit * mlimit * denom >= 1.0;
        if (within) {
            double k = half / denom;
            sborder_line_to(bo, p.x + so * (n_in[0] + n_out[0]) * k, p.y + so * (n_in[1] + n_out[1]) * k, false);
            if (next_len <= 0.0) {
                sborder_line_to(bo, p.x + so * n_out[0] * half, p.y + so * n_out[1] * half, false);
            }
        } else {
            bo->movable = false;
            sborder_line_to(bo, p.x + so * n_out[0] * half, p.y + so * n_out[1] * half, false);
        }
    }
}

static TgsRastPtVec stroke_point_buf(StrokeScratch *s)
{
    if (s->free_len > 0) {
        TgsRastPtVec v = s->free[--s->free_len];
        s->free_bytes -= v.cap * sizeof(TgsRastPt);
        v.len = 0;
        return v;
    }
    TgsRastPtVec v;
    v.ptr = 0;
    v.len = 0;
    v.cap = 0;
    return v;
}

#define STROKE_FREE_MAX 256
#define STROKE_FREE_BYTES_MAX ((size_t)2 << 20)

static void stroke_free_push(StrokeScratch *s, TgsRastPtVec v)
{
    size_t sz = v.cap * sizeof(TgsRastPt);
    if (s->free_len >= STROKE_FREE_MAX || s->free_bytes + sz > STROKE_FREE_BYTES_MAX) {
        ptvec_free(&v);
        return;
    }
    if (s->free_len == s->free_cap) {
        size_t next = s->free_cap ? s->free_cap * 2 : 16;
        TgsRastPtVec *mem = (TgsRastPtVec *)tgs_realloc_sized(s->free, s->free_cap * sizeof(TgsRastPtVec), next * sizeof(TgsRastPtVec));
        if (!mem) return;
        s->free = mem;
        s->free_cap = next;
    }
    s->free[s->free_len++] = v;
    s->free_bytes += sz;
}

static void stroke_outline_push(StrokeScratch *s, TgsRastPtVec pts, bool closed)
{
    if (!rast_grow((void **)&s->outlines, &s->outlines_cap, sizeof(RastPoly), s->outlines_len + 1)) return;
    s->outlines[s->outlines_len].pts = pts;
    s->outlines[s->outlines_len].closed = closed;
    s->outlines_len++;
}

static void stroke_recycle(StrokeScratch *s)
{
    for (size_t i = 0; i < s->outlines_len; i++) stroke_free_push(s, s->outlines[i].pts);
    s->outlines_len = 0;
}

static void stroke_borders(StrokeScratch *s, const TgsRastPt *pts, size_t len, bool closed, double half, uint8_t join, double mlimit, TgsRastPtVec *left, TgsRastPtVec *right)
{
    size_t n = len;
    size_t en = closed ? n : n - 1;
    s->segs_len = 0;
    if (!rast_grow((void **)&s->segs, &s->segs_cap, sizeof(StrokeSeg), en)) {
        left->ptr = 0;
        left->len = 0;
        left->cap = 0;
        right->ptr = 0;
        right->len = 0;
        right->cap = 0;
        return;
    }
    for (size_t j = 0; j < en; j++) {
        TgsRastPt a = pts[j];
        TgsRastPt b = pts[(j + 1) % n];
        double dx = b.x - a.x;
        double dy = b.y - a.y;
        double l = __builtin_sqrt(dx * dx + dy * dy);
        if (!(l > 0.015625) || !(l == l && __builtin_fabs(l) != __builtin_inf())) continue;
        StrokeSeg *seg = &s->segs[s->segs_len++];
        seg->index = j;
        seg->dir[0] = dx / l;
        seg->dir[1] = dy / l;
        seg->len = l;
    }
    if (s->segs_len == 0) {
        left->ptr = 0;
        left->len = 0;
        left->cap = 0;
        right->ptr = 0;
        right->len = 0;
        right->cap = 0;
        return;
    }
    size_t reserve = 2 * s->segs_len + 8;
    SBorder b0;
    b0.pts = stroke_point_buf(s);
    b0.movable = false;
    SBorder b1;
    b1.pts = stroke_point_buf(s);
    b1.movable = false;
    ptvec_reserve(&b0.pts, reserve);
    ptvec_reserve(&b1.pts, reserve);
    StrokeSeg seg0 = s->segs[0];
    double n0x = -seg0.dir[1];
    double n0y = seg0.dir[0];
    TgsRastPt fp = pts[seg0.index];
    sborder_line_to(&b0, fp.x + n0x * half, fp.y + n0y * half, false);
    sborder_line_to(&b1, fp.x - n0x * half, fp.y - n0y * half, false);
    if (s->segs_len == 1) {
        TgsRastPt e = pts[(seg0.index + 1) % n];
        sborder_line_to(&b0, e.x + n0x * half, e.y + n0y * half, true);
        sborder_line_to(&b1, e.x - n0x * half, e.y - n0y * half, true);
        *left = b0.pts;
        *right = b1.pts;
        return;
    }
    for (size_t k = 1; k < s->segs_len; k++) {
        StrokeSeg sa = s->segs[k - 1];
        StrokeSeg sb = s->segs[k];
        bool gap = sb.index != sa.index + 1;
        TgsRastPt pb = pts[sb.index];
        TgsRastPt da = {sa.dir[0], sa.dir[1]};
        TgsRastPt db = {sb.dir[0], sb.dir[1]};
        process_corner(&b0, &b1, pb, da, db, sa.len, sb.len, gap, half, join, mlimit);
        TgsRastPt q = pts[(sb.index + 1) % n];
        double nnx = -sb.dir[1];
        double nny = sb.dir[0];
        sborder_line_to(&b0, q.x + nnx * half, q.y + nny * half, true);
        sborder_line_to(&b1, q.x - nnx * half, q.y - nny * half, true);
    }
    StrokeSeg sl = s->segs[s->segs_len - 1];
    if (closed) {
        StrokeSeg sf = s->segs[0];
        SBorder *bs[2] = {&b0, &b1};
        for (int bi = 0; bi < 2; bi++) {
            if (bs[bi]->pts.len > 0) {
                TgsRastPt last = bs[bi]->pts.ptr[bs[bi]->pts.len - 1];
                ptvec_push(&bs[bi]->pts, last);
                bs[bi]->movable = true;
            }
        }
        TgsRastPt dl = {sl.dir[0], sl.dir[1]};
        TgsRastPt df = {sf.dir[0], sf.dir[1]};
        process_corner(&b0, &b1, pts[sf.index], dl, df, sl.len, sf.len, sf.index != sl.index + 1, half, join, mlimit);
        for (int bi = 0; bi < 2; bi++) {
            if (bs[bi]->pts.len > 1) {
                TgsRastPt last = bs[bi]->pts.ptr[bs[bi]->pts.len - 1];
                bs[bi]->pts.ptr[0] = last;
                bs[bi]->pts.len--;
            }
        }
    } else {
        TgsRastPt e = pts[(sl.index + 1) % n];
        double nlx = -sl.dir[1];
        double nly = sl.dir[0];
        sborder_line_to(&b0, e.x + nlx * half, e.y + nly * half, false);
        sborder_line_to(&b1, e.x - nlx * half, e.y - nly * half, false);
    }
    *left = b0.pts;
    *right = b1.pts;
}

static void dedupe_chain(TgsRastPtVec *pts)
{
    size_t n = pts->len;
    if (n < 2) return;
    TgsRastPt q = pts->ptr[0];
    size_t w = 1;
    for (size_t i = 1; i < n; i++) {
        TgsRastPt p = pts->ptr[i];
        double dx = p.x >= q.x ? p.x - q.x : q.x - p.x;
        double dy = p.y >= q.y ? p.y - q.y : q.y - p.y;
        if (dx >= 0.03125 || dy >= 0.03125) {
            pts->ptr[w++] = p;
            q = p;
        }
    }
    if (w < n) pts->len = w;
}

static void offset_chain_pair(StrokeScratch *s, const TgsRastPt *pts, size_t len, bool closed, double half, uint8_t join, double mlimit, TgsRastPtVec *left, TgsRastPtVec *right)
{
    stroke_borders(s, pts, len, closed, half, join, mlimit, left, right);
    dedupe_chain(left);
    dedupe_chain(right);
}

static TgsRastPt unit_dir(TgsRastPt a, TgsRastPt b)
{
    TgsRastPt d;
    d.x = b.x - a.x;
    d.y = b.y - a.y;
    double len = __builtin_sqrt(d.x * d.x + d.y * d.y);
    if (len <= 1e-9) {
        d.x = 1.0;
        d.y = 0.0;
        return d;
    }
    d.x /= len;
    d.y /= len;
    return d;
}

static void push_cap(TgsRastPtVec *pts_out, TgsRastPt center, TgsRastPt lt, TgsRastPt rt, TgsRastPt d, double half, uint8_t cap, int32_t sweep)
{
    float h = (float)half;
    if (cap == 3) {
        double ex = (double)((float)d.x * h);
        double ey = (double)((float)d.y * h);
        TgsRastPt p;
        p.x = center.x + ex + (lt.x - center.x);
        p.y = center.y + ey + (lt.y - center.y);
        ptvec_push(pts_out, p);
        p.x = center.x + ex + (rt.x - center.x);
        p.y = center.y + ey + (rt.y - center.y);
        ptvec_push(pts_out, p);
    } else if (cap == 2) {
        float lx = (float)(lt.x - center.x);
        float ly = (float)(lt.y - center.y);
        float rx = (float)(rt.x - center.x);
        float ry = (float)(rt.y - center.y);
        float a0 = sweep > 0 ? rast_atan2f(ly, lx) : rast_atan2f(ry, rx);
        float r = rast_hypotf(lx, ly);
        push_arc(pts_out, center, a0, -(float)RAST_PI, r);
    }
}

void tgs_rast_stroke_outline_for_bench(const TgsRastPt *pts, size_t len, bool closed, double half, uint8_t join, double miter_limit, TgsRastPtVec *left, TgsRastPtVec *right)
{
    offset_chain_pair(&g_stroke, pts, len, closed, half, join, miter_limit, left, right);
    stroke_recycle(&g_stroke);
}

void tgs_rast_stroke_recycle_pair(TgsRastPtVec left, TgsRastPtVec right)
{
    stroke_free_push(&g_stroke, left);
    stroke_free_push(&g_stroke, right);
}

typedef struct {
    TgsCovCacheKey key;
    RastPolys *out;
} StrokeCacheEntry;

typedef struct {
    StrokeCacheEntry *entries;
    size_t len;
    size_t cap;
} StrokeCache;

static StrokeCache g_stroke_cache;

static void stroke_cache_recycle_out(RastPolys *old)
{
    if (old->refs == 1) {
        for (size_t i = 0; i < old->len; i++) stroke_free_push(&g_stroke, old->items[i].pts);
        if (old->items) tgs_free(old->items, old->cap * sizeof(RastPoly));
        tgs_free(old, sizeof(RastPolys));
    } else {
        polys_release(old);
    }
}

static void stroke_cache_push(TgsCovCacheKey key, RastPolys *out)
{
    StrokeCache *c = &g_stroke_cache;
    if (c->len >= RAST_STROKE_CACHE_CAP) {
        StrokeCacheEntry old = c->entries[0];
        for (size_t i = 1; i < c->len; i++) c->entries[i - 1] = c->entries[i];
        c->len--;
        if (old.out) stroke_cache_recycle_out(old.out);
    }
    if (!rast_grow((void **)&c->entries, &c->cap, sizeof(StrokeCacheEntry), c->len + 1)) return;
    c->entries[c->len].key = key;
    c->entries[c->len].out = polys_retain(out);
    c->len++;
}

static RastPolys *stroke_cache_lookup(TgsCovCacheKey key)
{
    StrokeCache *c = &g_stroke_cache;
    for (size_t i = c->len; i > 0; i--) {
        StrokeCacheEntry *e = &c->entries[i - 1];
        if (e->key.hi == key.hi && e->key.lo == key.lo) {
            RastPolys *hit = 0;
            if (e->out) hit = polys_retain(e->out);
            if (hit) {
                StrokeCacheEntry moved = *e;
                for (size_t k = i - 1; k + 1 < c->len; k++) c->entries[k] = c->entries[k + 1];
                c->entries[c->len - 1] = moved;
            }
            return hit;
        }
    }
    return 0;
}

static uint64_t f64_bits(double v)
{
    uint64_t bits;
    tgs_memcpy(&bits, &v, sizeof bits);
    return bits;
}

static void stroke_impl(TgsRastPixBuf *dst, const TgsRenderPc *cmds, size_t cmds_len, double width, uint8_t cap, uint8_t join, double miter_limit, const TgsRastPaintStyle *style, TgsRastBlend blend)
{
    if (width <= 0.0 || !(width == width && __builtin_fabs(width) != __builtin_inf())) return;
    set_out_scale(dst->width);
    double half = width * 0.5;
    double ml = miter_limit;
    uint64_t extra[3];
    extra[0] = f64_bits(width);
    extra[1] = f64_bits(miter_limit);
    extra[2] = (uint64_t)cap | ((uint64_t)join << 8);
    double t0k = tgs_prof_now();
    TgsCovCacheKey key = cmds_key(2, false, dst->width, dst->height, cmds, cmds_len, extra, 3);
    tgs_prof_add(TGS_PROF_KEYS, t0k);
    tgs_cov_cache_seen_note(key);
    double t0r = tgs_prof_now();
    TgsCovCacheCovBuf cov = tgs_cov_cache_take_cov_buf();
    ReplayCtx rctx;
    rctx.dst = dst;
    rctx.cov = &cov;
    rctx.style = style;
    rctx.blend = blend;
    rctx.mult = 1.0;
    bool hit = tgs_cov_cache_hit(key, replay_cov_cb, &rctx);
    if (hit) {
        tgs_cov_cache_stow_cov_buf(cov);
        tgs_prof_add(TGS_PROF_REPC, t0r);
        tgs_prof_add(TGS_PROF_SRAS, t0r);
        return;
    }
    if (tgs_cov_cache_skip_fresh()) {
        tgs_cov_cache_stow_cov_buf(cov);
        tgs_prof_add(TGS_PROF_SRAS, t0r);
        return;
    }
    double t0g = tgs_prof_now();
    RastPolys *outlines = stroke_cache_lookup(key);
    if (outlines) {
        if (g_probe_on) {
            probe_begin_line();
            text_str(&g_probe, "cached w=");
            text_fixed(&g_probe, width, 4);
            text_str(&g_probe, " half=");
            text_fixed(&g_probe, half, 4);
        }
    } else {
        RastPolys *polys = flatten_shared(cmds, cmds_len);
        StrokeScratch *sc = &g_stroke;
        sc->outlines_len = 0;
        for (size_t pi = 0; pi < polys->len; pi++) {
            RastPoly *poly = &polys->items[pi];
            size_t n = poly->pts.len;
            if (n < 2) continue;
            TgsRastPtVec left;
            TgsRastPtVec right;
            offset_chain_pair(sc, poly->pts.ptr, n, poly->closed, half, join, ml, &left, &right);
            if (left.len == 0 || right.len == 0) {
                stroke_free_push(sc, left);
                stroke_free_push(sc, right);
                continue;
            }
            TgsRastPtVec pts_b = left;
            if (!poly->closed) {
                TgsRastPt ve = poly->pts.ptr[n - 1];
                TgsRastPt d = unit_dir(poly->pts.ptr[n - 2], ve);
                TgsRastPt lt = pts_b.ptr[pts_b.len - 1];
                TgsRastPt rt = right.ptr[right.len - 1];
                push_cap(&pts_b, ve, lt, rt, d, half, cap, 1);
            }
            for (size_t k = right.len; k > 0; k--) ptvec_push(&pts_b, right.ptr[k - 1]);
            if (!poly->closed) {
                TgsRastPt d = unit_dir(poly->pts.ptr[0], poly->pts.ptr[1]);
                d.x = -d.x;
                d.y = -d.y;
                TgsRastPt rt = right.ptr[0];
                TgsRastPt lt = pts_b.ptr[0];
                push_cap(&pts_b, poly->pts.ptr[0], lt, rt, d, half, cap, -1);
            }
            ptvec_push(&pts_b, pts_b.ptr[0]);
            stroke_free_push(sc, right);
            stroke_outline_push(sc, pts_b, true);
        }
        RastPolys *out = polys_new();
        out->items = sc->outlines;
        out->len = sc->outlines_len;
        out->cap = sc->outlines_cap;
        sc->outlines = 0;
        sc->outlines_len = 0;
        sc->outlines_cap = 0;
#ifdef TGS_PROF
        {
            uint64_t spts = 0;
            for (size_t i = 0; i < out->len; i++) spts += out->items[i].pts.len;
            uint64_t sinp = 0;
            for (size_t i = 0; i < polys->len; i++) sinp += polys->items[i].pts.len;
            tgs_prof_count(TGS_PROF_SPTS, spts);
            tgs_prof_count(TGS_PROF_SINP, sinp);
        }
#endif
        stroke_cache_push(key, out);
        stroke_recycle(sc);
        polys_release(polys);
        outlines = out;
    }
    if (g_probe_on) {
        probe_begin_line();
        text_str(&g_probe, "stroke w=");
        text_fixed(&g_probe, width, 4);
        text_str(&g_probe, " half=");
        text_fixed(&g_probe, half, 4);
        text_str(&g_probe, " join=");
        text_u64(&g_probe, join);
        text_str(&g_probe, " cap=");
        text_u64(&g_probe, cap);
        text_str(&g_probe, " cmds=");
        text_u64(&g_probe, cmds_len);
        for (size_t i = 0; i < cmds_len && i < 200; i++) {
            const TgsRenderPc *p = &cmds[i];
            if (p->kind == TGS_RENDER_PC_M) {
                text_str(&g_probe, " M");
                text_fixed(&g_probe, p->v[0], 2);
                text_ch(&g_probe, ',');
                text_fixed(&g_probe, p->v[1], 2);
            } else if (p->kind == TGS_RENDER_PC_L) {
                text_str(&g_probe, " L");
                text_fixed(&g_probe, p->v[0], 2);
                text_ch(&g_probe, ',');
                text_fixed(&g_probe, p->v[1], 2);
            } else if (p->kind == TGS_RENDER_PC_C) {
                text_str(&g_probe, " C");
                for (size_t k = 0; k < 6; k++) {
                    if (k > 0) text_ch(&g_probe, ',');
                    text_fixed(&g_probe, p->v[k], 2);
                }
            } else {
                text_str(&g_probe, " Z");
            }
        }
        text_str(&g_probe, " clipdepth=");
        text_u64(&g_probe, g_clip_len);
        text_str(&g_probe, " clip=");
        for (size_t qi = 0; qi < g_clip_len; qi++) {
            if (qi > 0) text_ch(&g_probe, ' ');
            text_ch(&g_probe, '[');
            for (size_t k = 0; k < 4; k++) {
                if (k > 0) text_ch(&g_probe, ' ');
                text_fixed(&g_probe, g_clip_stack[qi].q[k][0], 6);
                text_ch(&g_probe, ',');
                text_fixed(&g_probe, g_clip_stack[qi].q[k][1], 6);
            }
            text_ch(&g_probe, ']');
        }
        for (size_t pi = 0; pi < outlines->len; pi++) {
            RastPoly *poly = &outlines->items[pi];
            probe_begin_line();
            text_str(&g_probe, "outline closed=");
            text_u64(&g_probe, poly->closed ? 1 : 0);
            text_str(&g_probe, " n=");
            text_u64(&g_probe, poly->pts.len);
            for (size_t k = 0; k < poly->pts.len; k++) {
                text_ch(&g_probe, ' ');
                text_fixed(&g_probe, poly->pts.ptr[k].x, 2);
                text_ch(&g_probe, ',');
                text_fixed(&g_probe, poly->pts.ptr[k].y, 2);
            }
        }
    }
    RastPolys *tmp = clip_polys(outlines);
    RastPolys *clipped = clip_polys_rect(tmp, (float)dst->width, (float)dst->height);
    polys_release(tmp);
    if (clipped->len == 0) {
        polys_release(clipped);
        polys_release(outlines);
        tgs_cov_cache_stow_cov_buf(cov);
        tgs_prof_add(TGS_PROF_SPREP, t0g);
        tgs_prof_add(TGS_PROF_SRAS, t0r);
        return;
    }
    tgs_prof_add(TGS_PROF_SPREP, t0g);
    if (tgs_cov_cache_skip_raster()) {
        polys_release(clipped);
        polys_release(outlines);
        tgs_cov_cache_stow_cov_buf(cov);
        return;
    }
    raster_cells(dst, clipped, false, style, blend, 1.0, &cov, key, true);
    polys_release(clipped);
    polys_release(outlines);
    tgs_cov_cache_stow_cov_buf(cov);
    tgs_prof_add(TGS_PROF_SRAS, t0r);
}

void tgs_rast_stroke(TgsRastPixBuf *dst, const TgsRenderPc *cmds, size_t cmds_len, double width, uint8_t cap, uint8_t join, double miter_limit, const TgsRastPaintStyle *style, TgsRastBlend blend)
{
    TgsProfAprobeGuard g = tgs_prof_aprobe_enter(TGS_PROF_APROBE_ASTROKE);
    stroke_impl(dst, cmds, cmds_len, width, cap, join, miter_limit, style, blend);
    tgs_prof_aprobe_guard_drop(g);
}

uint8_t *tgs_rast_alpha_plane(const TgsRastPixBuf *buf, size_t *out_len)
{
    size_t n = (size_t)buf->width * buf->height;
    uint8_t *out = (uint8_t *)tgs_malloc(n);
    if (!out) {
        if (out_len) *out_len = 0;
        return 0;
    }
    for (size_t i = 0; i < n; i++) out[i] = buf->data[i * 4 + 3];
    if (out_len) *out_len = n;
    return out;
}

void tgs_rast_blit_dest_in_u8(const uint8_t *src_alpha, size_t src_len, TgsRastPixBuf *dst)
{
    size_t w = dst->width;
    size_t h = dst->height;
    if (src_len < w * h) return;
    tgs_rast_pixbuf_mark_all(dst);
    for (size_t y = 0; y < h; y++) {
        size_t base = y * w * 4;
        size_t n = w * 4;
        tgs_paint_simd_blit_dest_in_u8(src_alpha + y * w, dst->data + base, n);
    }
}

void tgs_rast_blit(const TgsRastPixBuf *src, TgsRastPixBuf *dst, TgsRastBlend blend, double opacity)
{
    if (src->width != dst->width || src->height != dst->height) return;
    double op = clampd(opacity, 0.0, 1.0);
    if (op <= 0.0 && blend != TGS_RAST_BLEND_DEST_OUT) return;
    size_t w = dst->width;
    size_t h = dst->height;
    bool full_opacity = op >= 1.0 - 1e-9;
    if (blend == TGS_RAST_BLEND_SRC_OVER && w % 4 == 0) {
        size_t x0, y0, x1, y1;
        if (!tgs_rast_pixbuf_dirty(src, &x0, &y0, &x1, &y1)) return;
        for (size_t y = y0; y < y1; y++) {
            size_t a, b;
            if (!tgs_rast_pixbuf_row_dirty(src, y, &a, &b)) continue;
            size_t rx0 = a & ~(size_t)3;
            size_t rx1 = (b + 3) & ~(size_t)3;
            if (rx1 > w) rx1 = w;
            if (rx0 >= rx1) continue;
            size_t base = (y * w + rx0) * 4;
            size_t n = (rx1 - rx0) * 4;
            tgs_rast_pixbuf_mark(dst, y, rx0, rx1);
            tgs_paint_simd_blit_srover(src->data + base, dst->data + base, n, op, full_opacity);
        }
        return;
    }
    {
        size_t x0, y0, x1, y1;
        if (!tgs_rast_pixbuf_dirty(src, &x0, &y0, &x1, &y1)) return;
    }
    tgs_rast_pixbuf_mark_all(dst);
    bool fast_src_over = blend == TGS_RAST_BLEND_SRC_OVER;
    for (size_t y = 0; y < h; y++) {
        size_t base = y * w * 4;
        size_t n = w * 4;
        const uint8_t *s = src->data + base;
        uint8_t *d = dst->data + base;
        if (fast_src_over) {
            tgs_paint_simd_blit_srover(s, d, n, op, full_opacity);
            continue;
        }
        if (full_opacity) {
            if (blend == TGS_RAST_BLEND_DEST_IN) {
                tgs_paint_simd_blit_dest_in(s, d, n);
                continue;
            }
            if (blend == TGS_RAST_BLEND_DEST_OUT) {
                tgs_paint_simd_blit_dest_out(s, d, n);
                continue;
            }
        }
        for (size_t i = 0; i < n; i += 4) {
            float sa = (float)s[i + 3] / 255.0f;
            if (sa <= 0.0f && blend != TGS_RAST_BLEND_DEST_OUT) continue;
            sa *= (float)op;
            float sv[4] = {(float)s[i] / 255.0f, (float)s[i + 1] / 255.0f, (float)s[i + 2] / 255.0f, sa};
            float dv[4] = {(float)d[i] / 255.0f, (float)d[i + 1] / 255.0f, (float)d[i + 2] / 255.0f, (float)d[i + 3] / 255.0f};
            float r[4];
            compose(blend, sv, dv, r);
            d[i] = round_clamp_u8(r[0]);
            d[i + 1] = round_clamp_u8(r[1]);
            d[i + 2] = round_clamp_u8(r[2]);
            d[i + 3] = round_clamp_u8(r[3]);
        }
    }
}

void tgs_rast_matte_apply(TgsRastPixBuf *matte, const TgsRastPixBuf *src, bool cut)
{
    size_t y0, y1;
    {
        size_t x0, x1;
        if (!tgs_rast_pixbuf_dirty(matte, &x0, &y0, &x1, &y1)) return;
        y0 = x0;
        y1 = x1;
    }
    size_t sd_x0, sd_y0, sd_x1, sd_y1;
    bool has_sdirty = tgs_rast_pixbuf_dirty(src, &sd_x0, &sd_y0, &sd_x1, &sd_y1);
    size_t w = matte->width;
    size_t sw = src->width;
    for (size_t y = y0; y <= y1; y++) {
        size_t a, b;
        if (!tgs_rast_pixbuf_row_dirty(matte, y, &a, &b)) continue;
        size_t ia = 0;
        size_t ib = 0;
        bool has_srow = false;
        if (has_sdirty && y >= sd_y0 && y <= sd_y1) {
            size_t sa_, sb_;
            if (tgs_rast_pixbuf_row_dirty(src, y, &sa_, &sb_)) {
                ia = a > sa_ ? a : sa_;
                ib = b < sb_ ? b : sb_;
                has_srow = true;
            }
        }
        if (!has_srow) {
            ia = a;
            ib = a;
        }
        size_t mbase = y * w * 4;
        size_t sbase = y * sw * 4;
        bool wrote = false;
        if (cut) {
            if (ia > a) tgs_memset(matte->data + mbase + a * 4, 0, (ia - a) * 4);
            if (b > ib) tgs_memset(matte->data + mbase + ib * 4, 0, (b - ib) * 4);
            wrote = true;
        }
        if (ib > ia) {
            size_t n = (ib - ia) * 4;
            uint8_t *d = matte->data + mbase + ia * 4;
            const uint8_t *s = src->data + sbase + ia * 4;
            if (cut) {
                tgs_paint_simd_blit_dest_in(s, d, n);
            } else {
                size_t nv = n & ~(size_t)15;
                tgs_paint_simd_blit_dest_out(s, d, nv);
                size_t i = nv;
                while (i < n) {
                    uint32_t f = 255 - (uint32_t)s[i + 3];
                    for (size_t c = 0; c < 4; c++) {
                        uint32_t v = d[i + c];
                        uint32_t x = v * f + 127;
                        d[i + c] = (uint8_t)((x + 1 + (x >> 8)) >> 8);
                    }
                    i += 4;
                }
            }
            wrote = true;
        }
        if (wrote) tgs_rast_pixbuf_mark(matte, y, a, b);
    }
}

static uint32_t mask_factor(uint32_t cov, bool subtract, bool inverted, uint32_t alpha)
{
    uint32_t contribution = inverted ? 255 - cov : cov;
    contribution = (contribution * alpha + 127) / 255;
    return subtract ? 255 - contribution : contribution;
}

static void modulate_mask_range(TgsRastPixBuf *content, size_t y, size_t x0, size_t x1, uint32_t factor)
{
    if (x0 >= x1 || factor == 255) return;
    size_t base = y * 4 * (size_t)content->width;
    for (size_t x = x0; x < x1; x++) {
        size_t p = base + x * 4;
        if (factor == 0) {
            content->data[p] = 0;
            content->data[p + 1] = 0;
            content->data[p + 2] = 0;
            content->data[p + 3] = 0;
        } else {
            for (size_t c = 0; c < 4; c++) {
                uint32_t v = content->data[p + c];
                uint32_t m = (v * factor + 127) / 255;
                content->data[p + c] = (uint8_t)(m > 255 ? 255 : m);
            }
        }
    }
}

static void mask_span_cb(void *user, size_t y, size_t x0, size_t len, uint8_t cv)
{
    TgsRastSpanVec *v = (TgsRastSpanVec *)user;
    span_buf_push(v, tgs_cov_cache_pack_span(y, x0, len, cv));
}

TgsRastSpanVec tgs_rast_mask_spans(uint32_t w, uint32_t h, const TgsRenderPc *cmds, size_t cmds_len, bool even_odd)
{
    TgsRastSpanVec spans;
    spans.ptr = 0;
    spans.len = 0;
    spans.cap = 0;
    if (w == 0 || h == 0 || cmds_len == 0) return spans;
    RastPolys *raw = flatten_shared(cmds, cmds_len);
    RastPolys *tmp = clip_polys(raw);
    RastPolys *polys = clip_polys_rect(tmp, (float)w, (float)h);
    polys_release(tmp);
    polys_release(raw);
    if (polys->len == 0) {
        polys_release(polys);
        return spans;
    }
    tgs_prof_count(TGS_PROF_RC, 1);
    tgs_prof_count(TGS_PROF_MASKR, 1);
    TgsCellsRaster *cells = cell_raster();
    if (cells) {
        tgs_cells_raster_ensure(cells, w, h);
        float wf = (float)w * TGS_CELLS_ONE_SCALE;
        float hf = (float)h * TGS_CELLS_ONE_SCALE;
        for (size_t pi = 0; pi < polys->len; pi++) {
            TgsRastPtVec *pts = &polys->items[pi].pts;
            if (pts->len < 3) continue;
            if (poly_offscreen(pts->ptr, pts->len, (double)w, (double)h)) continue;
            deposit_poly(cells, pts->ptr, pts->len, wf, hf);
        }
        tgs_cells_raster_sweep_spans(cells, even_odd, mask_span_cb, &spans);
    }
    polys_release(polys);
    return spans;
}

void tgs_rast_span_vec_free(TgsRastSpanVec v)
{
    if (v.ptr) tgs_free(v.ptr, v.cap * sizeof(uint64_t));
}

void tgs_rast_modulate_mask_spans(TgsRastPixBuf *content, const uint64_t *spans, size_t spans_len, bool subtract, bool inverted, uint32_t alpha)
{
    size_t h = content->height;
    uint32_t outside = mask_factor(0, subtract, inverted, alpha);
    size_t i = 0;
    while (i < spans_len) {
        size_t y, dummy0, dummy1;
        uint8_t dummy2;
        tgs_cov_cache_unpack_span(spans[i], &y, &dummy0, &dummy1, &dummy2);
        if (y >= h) break;
        size_t a, b;
        if (!tgs_rast_pixbuf_row_dirty(content, y, &a, &b)) {
            while (i < spans_len) {
                size_t y2, x0, len, cv;
                (void)x0;
                (void)len;
                (void)cv;
                tgs_cov_cache_unpack_span(spans[i], &y2, 0, 0, 0);
                if (y2 != y) break;
                i++;
            }
            continue;
        }
        size_t cursor = a;
        while (i < spans_len) {
            size_t y2, x0, len;
            uint8_t cv;
            tgs_cov_cache_unpack_span(spans[i], &y2, &x0, &len, &cv);
            if (y2 != y) break;
            i++;
            size_t s0 = x0 > a ? x0 : a;
            size_t s1 = x0 + len < b ? x0 + len : b;
            if (s0 >= s1) continue;
            if (cursor < s0) modulate_mask_range(content, y, cursor, s0, outside);
            uint32_t f = mask_factor(cv, subtract, inverted, alpha);
            size_t p0 = cursor > s0 ? cursor : s0;
            modulate_mask_range(content, y, p0, s1, f);
            cursor = cursor > s1 ? cursor : s1;
        }
        if (cursor < b) modulate_mask_range(content, y, cursor, b, outside);
        tgs_rast_pixbuf_mark(content, y, a, b);
    }
}

void tgs_rast_apply_luma(TgsRastPixBuf *buf)
{
    tgs_rast_pixbuf_mark_all(buf);
    uint8_t *d = buf->data;
    size_t n = (size_t)buf->width * buf->height * 4;
    size_t i = 0;
    while (i + 3 < n) {
        uint32_t a = d[i + 3];
        if (a == 0) {
            d[i] = 0;
            d[i + 1] = 0;
            d[i + 2] = 0;
            i += 4;
            continue;
        }
        double af = (double)a / 255.0;
        double r = ((double)d[i] / 255.0) / af;
        double g = ((double)d[i + 1] / 255.0) / af;
        double b = ((double)d[i + 2] / 255.0) / af;
        double lum = clampd(__builtin_trunc(0.299 * r + 0.587 * g + 0.114 * b) * 255.0, 0.0, 255.0);
        d[i] = 0;
        d[i + 1] = 0;
        d[i + 2] = 0;
        d[i + 3] = (uint8_t)lum;
        i += 4;
    }
}
