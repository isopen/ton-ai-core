#include "tgs_render.h"
#include "tgs_bezier.h"
#include "tgs_framesig.h"
#include "tgs_keyframes.h"
#include "tgs_jsutil.h"
#include "tgs_easing.h"
#include "tgs_prof.h"
#include "tgs_cov_cache.h"
#include "tgs_static_check.h"

#define FRAME_CACHE_BUDGET ((size_t)2 << 20)
#define FRAME_CACHE_MAX ((size_t)32 << 20)
#define FRAME_CACHE_SHARED ((size_t)64 << 20)
#define FRAME_CACHE_MIN ((size_t)256 << 10)

#define RENDER_PI 3.14159265358979323846
#define RENDER_SQRT_2 1.41421356237309504880
#define DASH_TOLERANCE 0.1
#define DASH_ITER_CAP 10000u
#define STAR_POINTS_CAP 10000.0
#define MAX_PARENT_DEPTH 64
#define MAX_PRECOMP_RENDER_DEPTH 32
#define REPEATER_DRAW_BUDGET 200000
#define BEZIER_MAGIC 0.5522847498

typedef struct {
    TgsRenderVert *items;
    size_t len;
    size_t cap;
} RenderVertVec;

static double render_nan(void) { return __builtin_nan(""); }
static double render_inf(void) { return __builtin_inf(); }
static size_t render_strlen(const char *s)
{
    size_t n = 0;
    while (s[n]) n++;
    return n;
}
static double render_floor(double x) { return __builtin_floor(x); }
static double render_ceil(double x) { return __builtin_ceil(x); }
static double render_trunc(double x) { return __builtin_trunc(x); }
static double render_sqrt(double x) { return __builtin_sqrt(x); }
static double render_fabs(double x) { return __builtin_fabs(x); }

static bool render_is_finite(double x)
{
    return __builtin_isfinite(x);
}

static bool veq(double a, double b)
{
    return render_fabs(a - b) < TGS_RENDER_EPS;
}

static bool vzero(double a)
{
    return render_fabs(a) <= TGS_RENDER_EPS;
}

static double clamp01(double v)
{
    if (v < 0.0) return 0.0;
    if (v > 1.0) return 1.0;
    return v;
}

static double render_min(double a, double b) { return a < b ? a : b; }
static double render_max(double a, double b) { return a > b ? a : b; }

static double render_round(double x)
{
    if (x != x) return x;
    if (x == render_inf() || x == -render_inf()) return x;
    double f = render_floor(x);
    double diff = x - f;
    return diff >= 0.5 ? f + 1.0 : f;
}

static int64_t render_f64_to_i64(double n)
{
    if (n != n) return 0;
    if (n >= 9223372036854775807.0) return INT64_MAX;
    if (n <= -9223372036854775808.0) return INT64_MIN;
    return (int64_t)n;
}

static size_t render_f64_to_usize(double n)
{
    if (n != n || n <= 0.0) return 0;
    if (n >= (double)SIZE_MAX) return SIZE_MAX;
    return (size_t)n;
}

static int32_t render_f64_to_i32_local(double n)
{
    if (n != n) return 0;
    if (n >= 2147483647.0) return INT32_MAX;
    if (n <= -2147483648.0) return INT32_MIN;
    return (int32_t)n;
}

static double render_k_sin(double x)
{
    double z = x * x;
    double v = z * x;
    double r = 8.33333333332248946124e-03 + z * (-1.98412698298579493134e-04 + z * (2.75573137070700676789e-06 + z * (-2.50507602534068634195e-08 + z * 1.58969099521155010221e-10)));
    return x + v * (-1.66666666666666324348e-01 + z * r);
}

static double render_k_cos(double x)
{
    double z = x * x;
    double r = z * (4.16666666666666019037e-02 + z * (-1.38888888888741095749e-03 + z * (2.48015872894767294178e-05 + z * (-2.75573143513906633035e-07 + z * (2.08757232129817482790e-09 + z * -1.13596475577881948265e-11)))));
    double hz = 0.5 * z;
    double w = 1.0 - hz;
    return w + (((1.0 - w) - hz) + z * r);
}

static double render_reduce_pio2(double x, int *quad)
{
    const double pio2_1 = 1.57079632673412561417e+00;
    const double pio2_1t = 6.07710050650619224932e-11;
    double fn = render_floor(x * (2.0 / RENDER_PI) + 0.5);
    double r = x - fn * pio2_1;
    double y = r - fn * pio2_1t;
    *quad = ((int)(int64_t)fn) & 3;
    return y;
}

static double render_sin(double x)
{
    int q;
    double r = render_reduce_pio2(x, &q);
    if (q == 0) return render_k_sin(r);
    if (q == 1) return render_k_cos(r);
    if (q == 2) return -render_k_sin(r);
    return -render_k_cos(r);
}

static double render_cos(double x)
{
    int q;
    double r = render_reduce_pio2(x, &q);
    if (q == 0) return render_k_cos(r);
    if (q == 1) return -render_k_sin(r);
    if (q == 2) return -render_k_cos(r);
    return render_k_sin(r);
}

static double render_atan(double x)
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
    double ax = render_fabs(x);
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

static double render_atan2(double y, double x)
{
    if (x != x || y != y) return x + y;
    if (x == 0.0) {
        if (y > 0.0) return RENDER_PI * 0.5;
        if (y < 0.0) return -RENDER_PI * 0.5;
        return 0.0;
    }
    double a = render_atan(y / x);
    if (x > 0.0) return a;
    if (y >= 0.0) return a + RENDER_PI;
    return a - RENDER_PI;
}

static double render_tan(double x)
{
    return render_sin(x) / render_cos(x);
}

static double render_powi(double a, int32_t b)
{
    bool recip = b < 0;
    double r = 1.0;
    for (;;) {
        if (b & 1) r *= a;
        b /= 2;
        if (b == 0) break;
        a *= a;
    }
    return recip ? 1.0 / r : r;
}

static const TgsJsonValue *prop_value_or_null(const TgsTypesPropertyData *data)
{
    static TgsJsonValue null_value = {TGS_JSON_NULL, {false}};
    return data->value ? data->value : &null_value;
}

static TgsJsonStr json_key(const char *s)
{
    return tgs_json_str(s, render_strlen(s));
}

static const TgsJsonValue *json_get_key(const TgsJsonValue *v, const char *key)
{
    return tgs_json_get(v, json_key(key));
}

static bool json_str_is(TgsJsonStr s, const char *lit)
{
    return tgs_json_str_eq_bytes(s, lit, render_strlen(lit));
}

static double js_f64(const TgsJsonValue *v)
{
    if (!v) return render_nan();
    switch (v->kind) {
    case TGS_JSON_NUMBER:
        return v->data.number;
    case TGS_JSON_STRING:
        return tgs_jsutil_number(v);
    case TGS_JSON_NUMS: {
        double out = 0.0;
        return tgs_json_nums_first(&v->data.nums, &out) ? out : render_nan();
    }
    case TGS_JSON_ARRAY: {
        if (v->data.array.len == 0) return render_nan();
        const TgsJsonValue *first = v->data.array.items[0];
        return first && first->kind == TGS_JSON_NUMBER ? first->data.number : render_nan();
    }
    default:
        return render_nan();
    }
}

static bool prop_static_plain(const TgsTypesPropertyData *data)
{
    return data->keyframes == 0 && data->x == 0 && data->y == 0 && data->override_value.kind == 0 && !data->animated;
}

static uint32_t g_call_prop_num;
static uint32_t g_call_prop_pair;
static uint32_t g_call_shape_cmds;
static uint32_t g_call_draw_paints;

static tgs_arena g_scratch;
static bool g_scratch_init;
static unsigned g_scratch_depth;

void tgs_render_call_stats(uint32_t out[6])
{
    out[0] = g_call_prop_num;
    out[1] = g_call_prop_pair;
    out[2] = g_call_shape_cmds;
    out[3] = g_call_draw_paints;
    out[4] = (uint32_t)tgs_arena_block_count(&g_scratch);
    out[5] = (uint32_t)g_scratch_depth;
}


static tgs_arena *scratch_enter(void)
{
    if (!g_scratch_init) {
        tgs_arena_init(&g_scratch, 8192);
        g_scratch_init = true;
    }
    if (g_scratch_depth == 0) tgs_arena_reset(&g_scratch);
    g_scratch_depth++;
    return &g_scratch;
}

static void scratch_leave(void)
{
    g_scratch_depth--;
}

TgsJsonValue *tgs_render_prop_json(tgs_arena *arena, const TgsTypesProperty *prop, double frame)
{
    const TgsJsonValue *v = tgs_render_prop_json_ref(arena, prop, frame);
    return tgs_keyframes_clone(arena, v);
}

const TgsJsonValue *tgs_render_prop_json_ref(tgs_arena *arena, const TgsTypesProperty *prop, double frame)
{
    static TgsJsonValue null_value = {TGS_JSON_NULL, {false}};
    if (!prop) return &null_value;
    double t0 = tgs_prof_now();
    const TgsJsonValue *v = tgs_keyframes_interpolate_cow(arena, prop, frame);
    tgs_prof_add(TGS_PROF_INTERP, t0);
    return v;
}

double tgs_render_prop_num(const TgsTypesProperty *prop, double frame, double def)
{
    g_call_prop_num++;
    if (prop) {
        const TgsTypesPropertyData *data = tgs_types_prop(prop);
        if (prop_static_plain(data)) {
            const TgsJsonValue *value = prop_value_or_null(data);
            if (value->kind == TGS_JSON_NUMBER) {
                return render_is_finite(value->data.number) ? value->data.number : def;
            }
            if (value->kind == TGS_JSON_NUMS) {
                double n = 0.0;
                if (tgs_json_nums_first(&value->data.nums, &n)) {
                    return render_is_finite(n) ? n : def;
                }
            }
            if (value->kind == TGS_JSON_ARRAY && value->data.array.len > 0) {
                const TgsJsonValue *first = value->data.array.items[0];
                if (first && first->kind == TGS_JSON_NUMBER) {
                    return render_is_finite(first->data.number) ? first->data.number : def;
                }
            }
        }
        double n = 0.0;
        if (tgs_keyframes_interp_num(prop, frame, &n)) {
            return render_is_finite(n) ? n : def;
        }
    }
    tgs_arena *arena = scratch_enter();
    const TgsJsonValue *v = tgs_render_prop_json_ref(arena, prop, frame);
    double out;
    if (v->kind == TGS_JSON_NUMBER) {
        out = v->data.number;
    } else if (v->kind == TGS_JSON_NUMS) {
        double n = 0.0;
        out = tgs_json_nums_first(&v->data.nums, &n) ? n : def;
    } else if (v->kind == TGS_JSON_ARRAY) {
        double n = 0.0;
        out = (v->data.array.len > 0 && tgs_json_as_f64(v->data.array.items[0], &n)) ? n : def;
    } else {
        double n = js_f64(v);
        out = render_is_finite(n) ? n : def;
    }
    scratch_leave();
    return out;
}

static bool nums_vec(tgs_arena *arena, const TgsJsonValue *v, double **out, size_t *out_len)
{
    if (!v) return false;
    if (v->kind == TGS_JSON_ARRAY) {
        size_t n = v->data.array.len;
        double *buf = (double *)tgs_arena_alloc(arena, (n ? n : 1) * sizeof(double), 8);
        if (!buf) return false;
        for (size_t i = 0; i < n; i++) buf[i] = js_f64(v->data.array.items[i]);
        *out = buf;
        *out_len = n;
        return true;
    }
    if (v->kind == TGS_JSON_NUMS) {
        size_t n = tgs_json_nums_len(&v->data.nums);
        double *buf = (double *)tgs_arena_alloc(arena, (n ? n : 1) * sizeof(double), 8);
        if (!buf) return false;
        for (size_t i = 0; i < n; i++) tgs_json_nums_get(&v->data.nums, i, &buf[i]);
        *out = buf;
        *out_len = n;
        return true;
    }
    return false;
}

bool tgs_render_prop_arr(tgs_arena *arena, const TgsTypesProperty *prop, double frame,
                         const double *def, size_t def_len, double **out, size_t *out_len)
{
    if (prop) {
        const TgsTypesPropertyData *data = tgs_types_prop(prop);
        if (prop_static_plain(data)) {
            double *vals = 0;
            size_t n = 0;
            if (nums_vec(arena, prop_value_or_null(data), &vals, &n)) {
                bool all = n > 0;
                for (size_t i = 0; i < n && all; i++) if (!render_is_finite(vals[i])) all = false;
                if (all) {
                    *out = vals;
                    *out_len = n;
                    return true;
                }
            }
        }
    }
    const TgsJsonValue *v = tgs_render_prop_json_ref(arena, prop, frame);
    double *vals = 0;
    size_t n = 0;
    if (nums_vec(arena, v, &vals, &n)) {
        bool all = true;
        for (size_t i = 0; i < n; i++) if (!render_is_finite(vals[i])) all = false;
        if (all) {
            *out = vals;
            *out_len = n;
            return true;
        }
    }
    double *copy = (double *)tgs_arena_alloc(arena, (def_len ? def_len : 1) * sizeof(double), 8);
    if (!copy) {
        *out = 0;
        *out_len = 0;
        return false;
    }
    for (size_t i = 0; i < def_len; i++) copy[i] = def[i];
    *out = copy;
    *out_len = def_len;
    return true;
}

static bool arr_pair(const TgsJsonValue *a, const double def[2], double out[2])
{
    if (!a || a->kind != TGS_JSON_ARRAY) return false;
    size_t len = a->data.array.len;
    if (len == 0) return false;
    out[0] = def[0];
    out[1] = def[1];
    for (size_t i = 0; i < len && i < 2; i++) {
        double f = js_f64(a->data.array.items[i]);
        if (!render_is_finite(f)) return false;
        out[i] = f;
    }
    for (size_t i = 2; i < len; i++) {
        if (!render_is_finite(js_f64(a->data.array.items[i]))) return false;
    }
    return true;
}

static bool arr_pair_val(const TgsJsonValue *v, const double def[2], double out[2])
{
    if (!v) return false;
    if (v->kind == TGS_JSON_ARRAY) return arr_pair(v, def, out);
    if (v->kind == TGS_JSON_NUMS) {
        size_t len = tgs_json_nums_len(&v->data.nums);
        if (len == 0) return false;
        out[0] = def[0];
        out[1] = def[1];
        for (size_t i = 0; i < len && i < 2; i++) {
            double x = 0.0;
            tgs_json_nums_get(&v->data.nums, i, &x);
            if (!render_is_finite(x)) return false;
            out[i] = x;
        }
        return true;
    }
    return false;
}

static void prop_pair(const TgsTypesProperty *prop, double frame, const double def[2], double out[2])
{
    g_call_prop_pair++;
    out[0] = def[0];
    out[1] = def[1];
    if (prop) {
        const TgsTypesPropertyData *data = tgs_types_prop(prop);
        if (prop_static_plain(data)) {
            double v[2];
            if (arr_pair_val(prop_value_or_null(data), def, v)) {
                out[0] = v[0];
                out[1] = v[1];
                return;
            }
        }
    }
    tgs_arena *arena = scratch_enter();
    const TgsJsonValue *v = tgs_render_prop_json_ref(arena, prop, frame);
    double pair[2];
    if (arr_pair_val(v, def, pair)) {
        out[0] = pair[0];
        out[1] = pair[1];
    }
    scratch_leave();
}

TgsRenderMat3 tgs_render_mat_identity(void)
{
    TgsRenderMat3 m = {{1.0, 0.0, 0.0, 1.0, 0.0, 0.0}};
    return m;
}

TgsRenderMat3 tgs_render_mat_translate(double x, double y)
{
    TgsRenderMat3 m = {{1.0, 0.0, 0.0, 1.0, x, y}};
    return m;
}

TgsRenderMat3 tgs_render_mat_scale(double sx, double sy)
{
    TgsRenderMat3 m = {{sx, 0.0, 0.0, sy, 0.0, 0.0}};
    return m;
}

TgsRenderMat3 tgs_render_mat_rotate(double deg)
{
    double r = deg * RENDER_PI / 180.0;
    double s = render_sin(r);
    double c = render_cos(r);
    TgsRenderMat3 m = {{c, s, -s, c, 0.0, 0.0}};
    return m;
}

TgsRenderMat3 tgs_render_mat_mul(TgsRenderMat3 m1, TgsRenderMat3 m2)
{
    TgsRenderMat3 m = {{
        m1.v[0] * m2.v[0] + m1.v[2] * m2.v[1],
        m1.v[1] * m2.v[0] + m1.v[3] * m2.v[1],
        m1.v[0] * m2.v[2] + m1.v[2] * m2.v[3],
        m1.v[1] * m2.v[2] + m1.v[3] * m2.v[3],
        m1.v[0] * m2.v[4] + m1.v[2] * m2.v[5] + m1.v[4],
        m1.v[1] * m2.v[4] + m1.v[3] * m2.v[5] + m1.v[5],
    }};
    return m;
}

void tgs_render_mat_apply(TgsRenderMat3 m, double x, double y, double *ox, double *oy)
{
    if (ox) *ox = m.v[0] * x + m.v[2] * y + m.v[4];
    if (oy) *oy = m.v[1] * x + m.v[3] * y + m.v[5];
}

double tgs_render_mat_scale_of(TgsRenderMat3 m)
{
    double p1x, p1y, p2x, p2y;
    tgs_render_mat_apply(m, 0.0, 0.0, &p1x, &p1y);
    tgs_render_mat_apply(m, RENDER_SQRT_2, RENDER_SQRT_2, &p2x, &p2y);
    double dx = p2x - p1x;
    double dy = p2y - p1y;
    return render_sqrt(dx * dx + dy * dy) / 2.0;
}

double tgs_render_seg_len_rlottie(double dx, double dy)
{
    double ax = render_fabs(dx);
    double ay = render_fabs(dy);
    if (ax > ay) return ax + 0.375 * ay;
    return ay + 0.375 * ax;
}

static double position_angle(const TgsTypesProperty *prop, double frame)
{
    if (!prop) return 0.0;
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    if (!(data->animated && data->keyframes && data->keyframes_len > 0)) return 0.0;
    const TgsTypesKeyframe *kfs = data->keyframes;
    size_t len = data->keyframes_len;
    const TgsTypesKeyframe *first = &kfs[0];
    const TgsTypesKeyframe *last = &kfs[len - 1];
    if (frame <= first->t) return 0.0;
    double last_end = render_is_finite(last->end_frame) ? last->end_frame : last->t;
    if (frame >= last_end) return 0.0;
    int64_t lo = 0;
    int64_t hi = (int64_t)len - 1;
    while (lo <= hi) {
        int64_t mid = (lo + hi) >> 1;
        const TgsTypesKeyframe *kf = &kfs[mid];
        const TgsTypesKeyframe *next = (size_t)(mid + 1) < len ? &kfs[mid + 1] : 0;
        double end = render_is_finite(kf->end_frame) ? kf->end_frame : (next ? next->t : kf->t);
        if (frame < kf->t) {
            hi = mid - 1;
        } else if (frame >= end) {
            lo = mid + 1;
        } else {
            if (!kf->to || !kf->ti) return 0.0;
            double sv[2];
            double ev[2];
            bool have_sv = false;
            bool have_ev = false;
            if (kf->s && kf->s->kind == TGS_JSON_NUMS) {
                have_sv = tgs_json_nums_get(&kf->s->data.nums, 0, &sv[0]) && tgs_json_nums_get(&kf->s->data.nums, 1, &sv[1]);
            } else if (kf->s && kf->s->kind == TGS_JSON_ARRAY && kf->s->data.array.len >= 2) {
                sv[0] = js_f64(kf->s->data.array.items[0]);
                sv[1] = js_f64(kf->s->data.array.items[1]);
                have_sv = true;
            }
            const TgsJsonValue *end_v = tgs_keyframes_end(kfs, len, (size_t)mid);
            if (end_v && end_v->kind == TGS_JSON_NUMS) {
                have_ev = tgs_json_nums_get(&end_v->data.nums, 0, &ev[0]) && tgs_json_nums_get(&end_v->data.nums, 1, &ev[1]);
            } else if (end_v && end_v->kind == TGS_JSON_ARRAY && end_v->data.array.len >= 2) {
                ev[0] = js_f64(end_v->data.array.items[0]);
                ev[1] = js_f64(end_v->data.array.items[1]);
                have_ev = true;
            }
            if (!have_sv || !have_ev) return 0.0;
            double duration = render_max(end - kf->t, 1e-6);
            double progress = clamp01((frame - kf->t) / duration);
            if (kf->easing_curve) {
                progress = tgs_easing_cubic_bezier_value(kf->easing_curve, progress);
            } else if (kf->has_o || kf->has_i) {
                TgsEasingCubicBezierEasing e;
                if (tgs_easing_build_easing(kf->has_o ? &kf->o : 0, kf->has_i ? &kf->i : 0, &e)) {
                    progress = tgs_easing_value(e, progress);
                }
            }
            TgsBezierCubicSeg seg;
            seg.p0.v[0] = sv[0];
            seg.p0.v[1] = sv[1];
            seg.p1.v[0] = sv[0] + (kf->to_len > 0 ? kf->to[0] : 0.0);
            seg.p1.v[1] = sv[1] + (kf->to_len > 1 ? kf->to[1] : 0.0);
            seg.p2.v[0] = ev[0] + (kf->ti_len > 0 ? kf->ti[0] : 0.0);
            seg.p2.v[1] = ev[1] + (kf->ti_len > 1 ? kf->ti[1] : 0.0);
            seg.p3.v[0] = ev[0];
            seg.p3.v[1] = ev[1];
            double seg_len = tgs_bezier_length(&seg);
            if (seg_len < 1e-6) return 0.0;
            double t = tgs_bezier_t_at_length(&seg, progress * seg_len, seg_len);
            double mt = 1.0 - t;
            double d = t * t;
            double a = -mt * mt;
            double b = 1.0 - 4.0 * t + 3.0 * d;
            double c = 2.0 * t - 3.0 * d;
            double dx = a * seg.p0.v[0] + b * seg.p1.v[0] + c * seg.p2.v[0] + d * seg.p3.v[0];
            double dy = a * seg.p0.v[1] + b * seg.p1.v[1] + c * seg.p2.v[1] + d * seg.p3.v[1];
            return render_atan2(dy, dx) * (180.0 / RENDER_PI);
        }
    }
    return 0.0;
}

TgsRenderMat3 tgs_render_mat_from_transform(const TgsTypesTransform *tr, double frame, bool auto_orient)
{
    const TgsTypesProperty *position = tr ? tr->position : 0;
    const TgsTypesProperty *rotation = tr ? tr->rotation : 0;
    const TgsTypesProperty *scale = tr ? tr->scale : 0;
    const TgsTypesProperty *anchor = tr ? tr->anchor : 0;
    const TgsTypesProperty *skew = tr ? tr->skew : 0;
    const TgsTypesProperty *skew_axis = tr ? tr->skew_axis : 0;
    const double def_pos[2] = {0.0, 0.0};
    const double def_scale[2] = {100.0, 100.0};
    double pos[2];
    double sc[2];
    double anc[2];
    prop_pair(position, frame, def_pos, pos);
    double rot = tgs_render_prop_num(rotation, frame, 0.0);
    if (auto_orient) rot += position_angle(position, frame);
    prop_pair(scale, frame, def_scale, sc);
    double sx = sc[0];
    double sy = sc[1];
    prop_pair(anchor, frame, def_pos, anc);
    TgsRenderMat3 m = tgs_render_mat_translate(pos[0], pos[1]);
    m = tgs_render_mat_mul(m, tgs_render_mat_rotate(rot));
    double skew_v = tgs_render_prop_num(skew, frame, 0.0);
    if (!vzero(skew_v)) {
        double axis = tgs_render_prop_num(skew_axis, frame, 0.0) * RENDER_PI / 180.0;
        double tan_v = render_tan(skew_v * RENDER_PI / 180.0);
        double c = render_cos(axis);
        double s = render_sin(axis);
        TgsRenderMat3 shear = {{1.0 - tan_v * s * c, -tan_v * s * s, tan_v * c * c, 1.0 + tan_v * s * c, 0.0, 0.0}};
        m = tgs_render_mat_mul(m, shear);
    }
    m = tgs_render_mat_mul(m, tgs_render_mat_scale(sx / 100.0, sy / 100.0));
    m = tgs_render_mat_mul(m, tgs_render_mat_translate(-anc[0], -anc[1]));
    return m;
}

static TgsRenderMat3 mat_from_shape_transform(const TgsTypesShape *shape, double frame)
{
    const TgsTypesProperty *position = shape->position;
    const TgsTypesProperty *rotation = shape->rotation;
    const TgsTypesProperty *scale = shape->scale;
    const TgsTypesProperty *anchor = shape->anchor;
    const double def_pos[2] = {0.0, 0.0};
    const double def_scale[2] = {100.0, 100.0};
    double pos[2];
    double sc[2];
    double anc[2];
    prop_pair(position, frame, def_pos, pos);
    double rot = tgs_render_prop_num(rotation, frame, 0.0);
    prop_pair(scale, frame, def_scale, sc);
    prop_pair(anchor, frame, def_pos, anc);
    TgsRenderMat3 m = tgs_render_mat_translate(pos[0], pos[1]);
    m = tgs_render_mat_mul(m, tgs_render_mat_rotate(rot));
    m = tgs_render_mat_mul(m, tgs_render_mat_scale(sc[0] / 100.0, sc[1] / 100.0));
    m = tgs_render_mat_mul(m, tgs_render_mat_translate(-anc[0], -anc[1]));
    return m;
}

static bool vert_vec_push(RenderVertVec *v, TgsRenderVert vert)
{
    if (v->len == v->cap) {
        size_t next = v->cap ? v->cap * 2 : 8;
        TgsRenderVert *items = (TgsRenderVert *)tgs_malloc(next * sizeof(TgsRenderVert));
        if (!items) return false;
        for (size_t i = 0; i < v->len; i++) items[i] = v->items[i];
        if (v->items) tgs_free(v->items, v->cap * sizeof(TgsRenderVert));
        v->items = items;
        v->cap = next;
    }
    v->items[v->len++] = vert;
    return true;
}

static void vert_vec_free(RenderVertVec *v)
{
    if (v->items) tgs_free(v->items, v->cap * sizeof(TgsRenderVert));
    v->items = 0;
    v->len = 0;
    v->cap = 0;
}

bool tgs_render_path_cmds_reserve(TgsRenderPathCmds *cmds, size_t extra)
{
    if (extra > SIZE_MAX - cmds->len) return false;
    size_t need = cmds->len + extra;
    if (need <= cmds->cap) return true;
    size_t next = cmds->cap ? cmds->cap : 8;
    while (next < need) {
        if (next > SIZE_MAX / 2) {
            next = need;
            break;
        }
        next *= 2;
    }
    TgsRenderPc *items = (TgsRenderPc *)tgs_malloc(next * sizeof(TgsRenderPc));
    if (!items) return false;
    for (size_t i = 0; i < cmds->len; i++) items[i] = cmds->items[i];
    if (cmds->items) tgs_free(cmds->items, cmds->cap * sizeof(TgsRenderPc));
    cmds->items = items;
    cmds->cap = next;
    return true;
}

bool tgs_render_path_cmds_push(TgsRenderPathCmds *cmds, TgsRenderPc pc)
{
    if (!tgs_render_path_cmds_reserve(cmds, 1)) return false;
    cmds->items[cmds->len++] = pc;
    return true;
}

void tgs_render_path_cmds_free(TgsRenderPathCmds *cmds)
{
    if (!cmds) return;
    if (cmds->items) tgs_free(cmds->items, cmds->cap * sizeof(TgsRenderPc));
    cmds->items = 0;
    cmds->len = 0;
    cmds->cap = 0;
}

static bool cmds_push_m(TgsRenderPathCmds *cmds, double x, double y)
{
    TgsRenderPc pc;
    pc.kind = TGS_RENDER_PC_M;
    pc.v[0] = x;
    pc.v[1] = y;
    for (int i = 2; i < 6; i++) pc.v[i] = 0.0;
    return tgs_render_path_cmds_push(cmds, pc);
}

static bool cmds_push_l(TgsRenderPathCmds *cmds, double x, double y)
{
    TgsRenderPc pc;
    pc.kind = TGS_RENDER_PC_L;
    pc.v[0] = x;
    pc.v[1] = y;
    for (int i = 2; i < 6; i++) pc.v[i] = 0.0;
    return tgs_render_path_cmds_push(cmds, pc);
}

static bool cmds_push_c(TgsRenderPathCmds *cmds, double x1, double y1, double x2, double y2, double x3, double y3)
{
    TgsRenderPc pc;
    pc.kind = TGS_RENDER_PC_C;
    pc.v[0] = x1;
    pc.v[1] = y1;
    pc.v[2] = x2;
    pc.v[3] = y2;
    pc.v[4] = x3;
    pc.v[5] = y3;
    return tgs_render_path_cmds_push(cmds, pc);
}

static bool cmds_push_z(TgsRenderPathCmds *cmds)
{
    TgsRenderPc pc;
    pc.kind = TGS_RENDER_PC_Z;
    for (int i = 0; i < 6; i++) pc.v[i] = 0.0;
    return tgs_render_path_cmds_push(cmds, pc);
}

bool tgs_render_verts_to_cmds(const TgsRenderVert *verts, size_t len, bool closed, TgsRenderPathCmds *out)
{
    if (len == 0) return true;
    if (!tgs_render_path_cmds_reserve(out, len * 2 + 2)) return false;
    for (size_t idx = 0; idx < len; idx++) {
        const TgsRenderVert *v = &verts[idx];
        if (idx == 0) {
            if (!cmds_push_m(out, v->v[0], v->v[1])) return false;
        } else {
            const TgsRenderVert *prev = &verts[idx - 1];
            if (!cmds_push_c(out,
                             prev->v[0] + prev->o[0], prev->v[1] + prev->o[1],
                             v->v[0] + v->i[0], v->v[1] + v->i[1],
                             v->v[0], v->v[1])) return false;
        }
    }
    if (closed && len > 1) {
        const TgsRenderVert *first = &verts[0];
        const TgsRenderVert *last = &verts[len - 1];
        if (!cmds_push_c(out,
                         last->v[0] + last->o[0], last->v[1] + last->o[1],
                         first->v[0] + first->i[0], first->v[1] + first->i[1],
                         first->v[0], first->v[1])) return false;
        if (!cmds_push_z(out)) return false;
    }
    return true;
}

static bool rect_to_verts(const double p[2], const double s[2], double r, RenderVertVec *out)
{
    double cx = p[0];
    double cy = p[1];
    double w = s[0] / 2.0;
    double h = s[1] / 2.0;
    double maxr = render_min(w, h);
    double cr = r;
    if (cr < 0.0) cr = 0.0;
    if (cr > maxr) cr = maxr;
    double left = cx - w;
    double right = cx + w;
    double top = cy - h;
    double bottom = cy + h;
    if (cr <= 0.0) {
        TgsRenderVert a = {{right, top}, {0.0, 0.0}, {0.0, 0.0}};
        TgsRenderVert b = {{right, bottom}, {0.0, 0.0}, {0.0, 0.0}};
        TgsRenderVert c = {{left, bottom}, {0.0, 0.0}, {0.0, 0.0}};
        TgsRenderVert d = {{left, top}, {0.0, 0.0}, {0.0, 0.0}};
        return vert_vec_push(out, a) && vert_vec_push(out, b) && vert_vec_push(out, c) && vert_vec_push(out, d);
    }
    double k = cr * BEZIER_MAGIC;
    TgsRenderVert v0 = {{right, top + cr}, {0.0, -k}, {0.0, k}};
    TgsRenderVert v1 = {{right, bottom - cr}, {0.0, -k}, {0.0, k}};
    TgsRenderVert v2 = {{right - cr, bottom}, {k, 0.0}, {-k, 0.0}};
    TgsRenderVert v3 = {{left + cr, bottom}, {-k, 0.0}, {-k, 0.0}};
    TgsRenderVert v4 = {{left, bottom - cr}, {0.0, k}, {0.0, -k}};
    TgsRenderVert v5 = {{left, top + cr}, {0.0, k}, {0.0, -k}};
    TgsRenderVert v6 = {{left + cr, top}, {-k, 0.0}, {k, 0.0}};
    TgsRenderVert v7 = {{right - cr, top}, {k, 0.0}, {k, 0.0}};
    return vert_vec_push(out, v0) && vert_vec_push(out, v1) && vert_vec_push(out, v2)
        && vert_vec_push(out, v3) && vert_vec_push(out, v4) && vert_vec_push(out, v5)
        && vert_vec_push(out, v6) && vert_vec_push(out, v7);
}

static bool ellipse_to_verts(const double p[2], const double s[2], RenderVertVec *out)
{
    double cx = p[0];
    double cy = p[1];
    double rx = s[0] / 2.0;
    double ry = s[1] / 2.0;
    double kx = rx * BEZIER_MAGIC;
    double ky = ry * BEZIER_MAGIC;
    TgsRenderVert v0 = {{cx, cy - ry}, {-kx, 0.0}, {kx, 0.0}};
    TgsRenderVert v1 = {{cx + rx, cy}, {0.0, -ky}, {0.0, ky}};
    TgsRenderVert v2 = {{cx, cy + ry}, {kx, 0.0}, {-kx, 0.0}};
    TgsRenderVert v3 = {{cx - rx, cy}, {0.0, ky}, {0.0, -ky}};
    return vert_vec_push(out, v0) && vert_vec_push(out, v1) && vert_vec_push(out, v2) && vert_vec_push(out, v3);
}

static bool reverse_verts(const TgsRenderVert *verts, size_t len, RenderVertVec *out)
{
    for (size_t i = len; i-- > 0;) {
        TgsRenderVert v;
        v.v[0] = verts[i].v[0];
        v.v[1] = verts[i].v[1];
        v.i[0] = verts[i].o[0];
        v.i[1] = verts[i].o[1];
        v.o[0] = verts[i].i[0];
        v.o[1] = verts[i].i[1];
        if (!vert_vec_push(out, v)) return false;
    }
    return true;
}

static bool star_to_verts(const TgsTypesShape *shape, double frame, RenderVertVec *out)
{
    double raw_points = tgs_render_prop_num(shape->points, frame, 5.0);
    if (!render_is_finite(raw_points) || raw_points <= 0.0) return true;
    double points = render_min(raw_points, STAR_POINTS_CAP);
    double inner_r = tgs_render_prop_num(shape->inner_radius, frame, 0.0);
    double outer_r = tgs_render_prop_num(shape->outer_radius, frame, 0.0);
    double inner_round = tgs_render_prop_num(shape->inner_roundness, frame, 0.0) / 100.0;
    double outer_round = tgs_render_prop_num(shape->outer_roundness, frame, 0.0) / 100.0;
    double rotation = tgs_render_prop_num(shape->rotation, frame, 0.0);
    tgs_arena *arena = scratch_enter();
    double *pos = 0;
    size_t pos_len = 0;
    const double def_pos[2] = {0.0, 0.0};
    tgs_render_prop_arr(arena, shape->position, frame, def_pos, 2, &pos, &pos_len);
    double cx = pos_len > 0 ? pos[0] : 0.0;
    double cy = pos_len > 1 ? pos[1] : 0.0;
    scratch_leave();

    if (shape->star_type == 2.0) {
        const double POLYGON_MAGIC = 0.25;
        double current_angle = -90.0 * (RENDER_PI / 180.0);
        double angle_per_point = (2.0 * RENDER_PI) / render_floor(points);
        size_t num_points = render_f64_to_usize(render_floor(points));
        double roundness = inner_round + outer_round;
        double x = outer_r * render_cos(current_angle);
        double y = outer_r * render_sin(current_angle);
        current_angle += angle_per_point;
        TgsRenderVert first = {{x, y}, {0.0, 0.0}, {0.0, 0.0}};
        if (!vert_vec_push(out, first)) return false;
        bool has_round = !vzero(roundness);
        for (size_t k = 0; k < num_points; k++) {
            double px = x;
            double py = y;
            x = outer_r * render_cos(current_angle);
            y = outer_r * render_sin(current_angle);
            if (has_round) {
                double cp1_theta = render_atan2(py, px) - RENDER_PI / 2.0;
                double cp2_theta = render_atan2(y, x) - RENDER_PI / 2.0;
                double cp1dx = render_cos(cp1_theta);
                double cp1dy = render_sin(cp1_theta);
                double cp2dx = render_cos(cp2_theta);
                double cp2dy = render_sin(cp2_theta);
                double cpx = outer_r * roundness * POLYGON_MAGIC;
                out->items[out->len - 1].o[0] = -cpx * cp1dx;
                out->items[out->len - 1].o[1] = -cpx * cp1dy;
                TgsRenderVert v = {{x, y}, {cpx * cp2dx, cpx * cp2dy}, {0.0, 0.0}};
                if (!vert_vec_push(out, v)) return false;
            } else {
                TgsRenderVert v = {{x, y}, {0.0, 0.0}, {0.0, 0.0}};
                if (!vert_vec_push(out, v)) return false;
            }
            current_angle += angle_per_point;
        }
    } else {
        const double POLYSTAR_MAGIC = 0.47829 / 0.28;
        double current_angle = -90.0 * (RENDER_PI / 180.0);
        double x = 0.0;
        double y = 0.0;
        double partial_radius = 0.0;
        double angle_per_point = (2.0 * RENDER_PI) / points;
        double half_angle = angle_per_point / 2.0;
        double partial_amount = points - render_floor(points);
        bool long_segment = false;
        size_t num_points = render_f64_to_usize(render_ceil(points)) * 2;
        bool has_round = !vzero(inner_round) || !vzero(outer_round);
        if (!veq(partial_amount, 0.0)) current_angle += half_angle * (1.0 - partial_amount);
        if (!veq(partial_amount, 0.0)) {
            partial_radius = inner_r + partial_amount * (outer_r - inner_r);
            x = partial_radius * render_cos(current_angle);
            y = partial_radius * render_sin(current_angle);
            current_angle += angle_per_point * partial_amount / 2.0;
        } else {
            x = outer_r * render_cos(current_angle);
            y = outer_r * render_sin(current_angle);
            current_angle += half_angle;
        }
        TgsRenderVert first = {{x, y}, {0.0, 0.0}, {0.0, 0.0}};
        if (!vert_vec_push(out, first)) return false;
        for (size_t i = 0; i < num_points; i++) {
            double radius = long_segment ? outer_r : inner_r;
            double d_theta = half_angle;
            if (!veq(partial_radius, 0.0) && i == num_points - 2) d_theta = angle_per_point * partial_amount / 2.0;
            if (!veq(partial_radius, 0.0) && i == num_points - 1) radius = partial_radius;
            double px = x;
            double py = y;
            x = radius * render_cos(current_angle);
            y = radius * render_sin(current_angle);
            if (has_round) {
                double cp1_theta = render_atan2(py, px) - RENDER_PI / 2.0;
                double cp2_theta = render_atan2(y, x) - RENDER_PI / 2.0;
                double cp1dx = render_cos(cp1_theta);
                double cp1dy = render_sin(cp1_theta);
                double cp2dx = render_cos(cp2_theta);
                double cp2dy = render_sin(cp2_theta);
                double cp1_round = long_segment ? inner_round : outer_round;
                double cp2_round = long_segment ? outer_round : inner_round;
                double cp1_r = long_segment ? inner_r : outer_r;
                double cp2_r = long_segment ? outer_r : inner_r;
                double cp1x = cp1_r * cp1_round * POLYSTAR_MAGIC * cp1dx / points;
                double cp1y = cp1_r * cp1_round * POLYSTAR_MAGIC * cp1dy / points;
                double cp2x = cp2_r * cp2_round * POLYSTAR_MAGIC * cp2dx / points;
                double cp2y = cp2_r * cp2_round * POLYSTAR_MAGIC * cp2dy / points;
                if (!veq(partial_amount, 0.0) && (i == 0 || i == num_points - 1)) {
                    cp1x *= partial_amount;
                    cp1y *= partial_amount;
                }
                out->items[out->len - 1].o[0] = -cp1x;
                out->items[out->len - 1].o[1] = -cp1y;
                TgsRenderVert v = {{x, y}, {cp2x, cp2y}, {0.0, 0.0}};
                if (!vert_vec_push(out, v)) return false;
            } else {
                TgsRenderVert v = {{x, y}, {0.0, 0.0}, {0.0, 0.0}};
                if (!vert_vec_push(out, v)) return false;
            }
            current_angle += d_theta;
            long_segment = !long_segment;
        }
    }

    double b = rotation * RENDER_PI / 180.0;
    double s = render_sin(b);
    double c = render_cos(b);
    for (size_t i = 0; i < out->len; i++) {
        TgsRenderVert *vtx = &out->items[i];
        double px = vtx->v[0];
        double py = vtx->v[1];
        vtx->v[0] = c * px - s * py + cx;
        vtx->v[1] = s * px + c * py + cy;
        double ix = vtx->i[0];
        double iy = vtx->i[1];
        vtx->i[0] = c * ix - s * iy;
        vtx->i[1] = s * ix + c * iy;
        double ox = vtx->o[0];
        double oy = vtx->o[1];
        vtx->o[0] = c * ox - s * oy;
        vtx->o[1] = s * ox + c * oy;
    }
    return true;
}

static double line_length(double x1, double y1, double x2, double y2)
{
    double x = render_fabs(x2 - x1);
    double y = render_fabs(y2 - y1);
    if (x > y) return x + 0.375 * y;
    return y + 0.375 * x;
}

double tgs_render_path_length(const TgsRenderPc *cmds, size_t len)
{
    double out = 0.0;
    double px = 0.0;
    double py = 0.0;
    for (size_t i = 0; i < len; i++) {
        const TgsRenderPc *cmd = &cmds[i];
        switch (cmd->kind) {
        case TGS_RENDER_PC_M:
            px = cmd->v[0];
            py = cmd->v[1];
            break;
        case TGS_RENDER_PC_L:
            out += line_length(px, py, cmd->v[0], cmd->v[1]);
            px = cmd->v[0];
            py = cmd->v[1];
            break;
        case TGS_RENDER_PC_C: {
            TgsBezierCubicSeg seg;
            seg.p0.v[0] = px;
            seg.p0.v[1] = py;
            seg.p1.v[0] = cmd->v[0];
            seg.p1.v[1] = cmd->v[1];
            seg.p2.v[0] = cmd->v[2];
            seg.p2.v[1] = cmd->v[3];
            seg.p3.v[0] = cmd->v[4];
            seg.p3.v[1] = cmd->v[5];
            out += tgs_bezier_length(&seg);
            px = cmd->v[4];
            py = cmd->v[5];
            break;
        }
        case TGS_RENDER_PC_Z:
            break;
        }
    }
    return out;
}

typedef struct {
    TgsRenderPathCmds out;
    const double *dash;
    size_t dash_len;
    double phase;
    size_t index;
    double current_length;
    bool start_new_segment;
    double cur_x;
    double cur_y;
    bool discard;
} RenderDasher;

static double dasher_dash_get(const RenderDasher *d, size_t i)
{
    return i < d->dash_len ? d->dash[i] : render_nan();
}

static void dasher_update_active_segment(RenderDasher *d)
{
    for (;;) {
        d->start_new_segment = true;
        if (d->discard) {
            d->discard = false;
            d->index = (d->index + 1) % 2;
            d->current_length = dasher_dash_get(d, d->index * 2);
        } else {
            d->discard = true;
            d->current_length = dasher_dash_get(d, d->index * 2 + 1);
        }
        if (!(render_is_finite(d->current_length) && vzero(d->current_length))) break;
    }
}

static bool dasher_add_line(RenderDasher *d, double x, double y)
{
    if (d->discard) return true;
    if (d->start_new_segment) {
        if (!cmds_push_m(&d->out, d->cur_x, d->cur_y)) return false;
        d->start_new_segment = false;
    }
    return cmds_push_l(&d->out, x, y);
}

static bool dasher_add_cubic(RenderDasher *d, const double c1[2], const double c2[2], const double e[2])
{
    if (d->discard) return true;
    if (d->start_new_segment) {
        if (!cmds_push_m(&d->out, d->cur_x, d->cur_y)) return false;
        d->start_new_segment = false;
    }
    return cmds_push_c(&d->out, c1[0], c1[1], c2[0], c2[1], e[0], e[1]);
}

static void dasher_advance_phase(RenderDasher *d)
{
    double cycle = dasher_dash_get(d, 0) + dasher_dash_get(d, 1);
    if (!render_is_finite(cycle) || cycle <= 1e-9) return;
    double phase = render_is_finite(d->phase) ? d->phase : 0.0;
    double p = phase - render_trunc(phase / cycle) * cycle;
    if (p < 0.0) p += cycle;
    size_t guard = 0;
    while (p > 1e-9 && guard < 16384) {
        guard++;
        double cl = d->current_length;
        if (!render_is_finite(cl)) return;
        if (p < cl) {
            d->current_length = cl - p;
            p = 0.0;
        } else {
            p -= cl;
            dasher_update_active_segment(d);
        }
    }
}

static void dasher_move_to(RenderDasher *d, double x, double y)
{
    d->discard = false;
    d->start_new_segment = true;
    d->cur_x = x;
    d->cur_y = y;
    d->index = 0;
    d->current_length = dasher_dash_get(d, 0);
    if (vzero(d->current_length)) dasher_update_active_segment(d);
    if (render_fabs(d->phase) > 1e-9) dasher_advance_phase(d);
}

static bool dasher_line_to(RenderDasher *d, double x, double y)
{
    double len = line_length(d->cur_x, d->cur_y, x, y);
    if (len <= d->current_length) {
        d->current_length -= len;
        if (!dasher_add_line(d, x, y)) return false;
    } else {
        double length = len;
        double lx0 = d->cur_x;
        double ly0 = d->cur_y;
        double lx1 = x;
        double ly1 = y;
        size_t iter = 0;
        while (length > d->current_length && iter < DASH_ITER_CAP) {
            iter++;
            length -= d->current_length;
            double t = d->current_length / (d->current_length + length);
            double split_x = lx0 + (lx1 - lx0) * t;
            double split_y = ly0 + (ly1 - ly0) * t;
            if (!dasher_add_line(d, split_x, split_y)) return false;
            dasher_update_active_segment(d);
            lx0 = split_x;
            ly0 = split_y;
            d->cur_x = lx0;
            d->cur_y = ly0;
        }
        if (length > DASH_TOLERANCE) {
            d->current_length -= length;
            if (!dasher_add_line(d, lx1, ly1)) return false;
        }
    }
    if (render_is_finite(d->current_length) && d->current_length < DASH_TOLERANCE) dasher_update_active_segment(d);
    d->cur_x = x;
    d->cur_y = y;
    return true;
}

static bool dasher_cubic_to(RenderDasher *d, const double c1[2], const double c2[2], const double e[2])
{
    TgsBezierCubicSeg bez;
    bez.p0.v[0] = d->cur_x;
    bez.p0.v[1] = d->cur_y;
    bez.p1.v[0] = c1[0];
    bez.p1.v[1] = c1[1];
    bez.p2.v[0] = c2[0];
    bez.p2.v[1] = c2[1];
    bez.p3.v[0] = e[0];
    bez.p3.v[1] = e[1];
    double bez_len = tgs_bezier_length(&bez);
    double full_len = bez_len;
    if (bez_len <= d->current_length) {
        d->current_length -= bez_len;
        if (!dasher_add_cubic(d, c1, c2, e)) return false;
    } else {
        size_t iter = 0;
        while (bez_len > d->current_length && iter < DASH_ITER_CAP) {
            double total = iter == 0 ? full_len : tgs_bezier_length(&bez);
            iter++;
            bez_len -= d->current_length;
            double t = tgs_bezier_t_at_length(&bez, d->current_length, total);
            TgsBezierCubicSeg left;
            TgsBezierCubicSeg right;
            tgs_bezier_split(&bez, t, &left, &right);
            double lp1[2] = {left.p1.v[0], left.p1.v[1]};
            double lp2[2] = {left.p2.v[0], left.p2.v[1]};
            double lp3[2] = {left.p3.v[0], left.p3.v[1]};
            if (!dasher_add_cubic(d, lp1, lp2, lp3)) return false;
            dasher_update_active_segment(d);
            bez = right;
            d->cur_x = bez.p0.v[0];
            d->cur_y = bez.p0.v[1];
        }
        if (bez_len > DASH_TOLERANCE) {
            d->current_length -= bez_len;
            double rp1[2] = {bez.p1.v[0], bez.p1.v[1]};
            double rp2[2] = {bez.p2.v[0], bez.p2.v[1]};
            double rp3[2] = {bez.p3.v[0], bez.p3.v[1]};
            if (!dasher_add_cubic(d, rp1, rp2, rp3)) return false;
        }
    }
    if (render_is_finite(d->current_length) && d->current_length < DASH_TOLERANCE) dasher_update_active_segment(d);
    d->cur_x = e[0];
    d->cur_y = e[1];
    return true;
}

bool tgs_render_dasher(const TgsRenderPc *cmds, size_t len, const double *dash, size_t dash_len,
                       double offset, TgsRenderPathCmds *out)
{
    if (dash_len == 0) {
        if (!tgs_render_path_cmds_reserve(out, len)) return false;
        for (size_t i = 0; i < len; i++) out->items[out->len++] = cmds[i];
        return true;
    }
    bool any_positive = false;
    for (size_t i = 0; i < dash_len; i++) {
        if (!render_is_finite(dash[i]) || dash[i] < 0.0) {
            if (!tgs_render_path_cmds_reserve(out, len)) return false;
            for (size_t j = 0; j < len; j++) out->items[out->len++] = cmds[j];
            return true;
        }
        if (dash[i] > 0.0) any_positive = true;
    }
    if (!any_positive) {
        if (!tgs_render_path_cmds_reserve(out, len)) return false;
        for (size_t i = 0; i < len; i++) out->items[out->len++] = cmds[i];
        return true;
    }
    RenderDasher d;
    d.out.items = 0;
    d.out.len = 0;
    d.out.cap = 0;
    d.dash = dash;
    d.dash_len = dash_len;
    d.phase = offset;
    d.index = 0;
    d.current_length = 0.0;
    d.start_new_segment = true;
    d.cur_x = 0.0;
    d.cur_y = 0.0;
    d.discard = false;
    for (size_t i = 0; i < len; i++) {
        const TgsRenderPc *cmd = &cmds[i];
        bool ok = true;
        switch (cmd->kind) {
        case TGS_RENDER_PC_M:
            dasher_move_to(&d, cmd->v[0], cmd->v[1]);
            break;
        case TGS_RENDER_PC_L:
            ok = dasher_line_to(&d, cmd->v[0], cmd->v[1]);
            break;
        case TGS_RENDER_PC_C:
            ok = dasher_cubic_to(&d, &cmd->v[0], &cmd->v[2], &cmd->v[4]);
            break;
        case TGS_RENDER_PC_Z:
            break;
        }
        if (!ok) {
            tgs_render_path_cmds_free(&d.out);
            return false;
        }
    }
    if (out->items) tgs_free(out->items, out->cap * sizeof(TgsRenderPc));
    *out = d.out;
    return true;
}

bool tgs_render_trim_path(const TgsRenderPc *cmds, size_t len, double start, double end,
                          double length, TgsRenderPathCmds *out)
{
    if (veq(start, end)) return true;
    if ((veq(start, 0.0) && veq(end, 1.0)) || (veq(start, 1.0) && veq(end, 0.0))) {
        if (!tgs_render_path_cmds_reserve(out, len)) return false;
        for (size_t i = 0; i < len; i++) out->items[out->len++] = cmds[i];
        return true;
    }
    if (length <= 0.0) return true;
    const double MAX = 1.7976931348623157e308;
    double dash[4];
    if (start < end) {
        dash[0] = 0.0;
        dash[1] = length * start;
        dash[2] = (end - start) * length;
        dash[3] = MAX;
    } else {
        dash[0] = length * end;
        dash[1] = (start - end) * length;
        dash[2] = (1.0 - start) * length;
        dash[3] = MAX;
    }
    return tgs_render_dasher(cmds, len, dash, 4, 0.0, out);
}

static bool mat_is_identity(TgsRenderMat3 m)
{
    return m.v[0] == 1.0 && m.v[1] == 0.0 && m.v[2] == 0.0 && m.v[3] == 1.0 && m.v[4] == 0.0 && m.v[5] == 0.0;
}

static double snap(double v)
{
    double scaled = v * 16.0;
    double f = render_floor(scaled);
    double diff = scaled - f;
    double rounded;
    if (diff > 0.5) {
        rounded = f + 1.0;
    } else if (diff < 0.5) {
        rounded = f;
    } else {
        double half = f / 2.0;
        rounded = (half == render_floor(half)) ? f : f + 1.0;
    }
    return rounded * 0.0625;
}

static bool transform_cmds_ext_into(const TgsRenderPc *cmds, size_t len, TgsRenderMat3 m,
                                   TgsRenderPathCmds *out, double bbox[4])
{
    if (!tgs_render_path_cmds_reserve(out, len)) return false;
    double x0 = render_inf();
    double y0 = render_inf();
    double x1 = -render_inf();
    double y1 = -render_inf();
    if (mat_is_identity(m)) {
        for (size_t i = 0; i < len; i++) {
            const TgsRenderPc *cmd = &cmds[i];
            switch (cmd->kind) {
            case TGS_RENDER_PC_M:
            case TGS_RENDER_PC_L: {
                double x = cmd->v[0];
                double y = cmd->v[1];
                if (x < x0) x0 = x;
                if (y < y0) y0 = y;
                if (x > x1) x1 = x;
                if (y > y1) y1 = y;
                break;
            }
            case TGS_RENDER_PC_C:
                for (int k = 0; k < 3; k++) {
                    double x = cmd->v[k * 2];
                    double y = cmd->v[k * 2 + 1];
                    if (x < x0) x0 = x;
                    if (y < y0) y0 = y;
                    if (x > x1) x1 = x;
                    if (y > y1) y1 = y;
                }
                break;
            case TGS_RENDER_PC_Z:
                break;
            }
            out->items[out->len++] = *cmd;
        }
    } else {
        bool do_snap = len <= 2;
        for (size_t i = 0; i < len; i++) {
            const TgsRenderPc *cmd = &cmds[i];
            TgsRenderPc pc = *cmd;
            switch (cmd->kind) {
            case TGS_RENDER_PC_M:
            case TGS_RENDER_PC_L: {
                double x, y;
                tgs_render_mat_apply(m, cmd->v[0], cmd->v[1], &x, &y);
                if (do_snap) {
                    x = snap(x);
                    y = snap(y);
                }
                if (x < x0) x0 = x;
                if (y < y0) y0 = y;
                if (x > x1) x1 = x;
                if (y > y1) y1 = y;
                pc.v[0] = x;
                pc.v[1] = y;
                break;
            }
            case TGS_RENDER_PC_C: {
                double xs[3];
                double ys[3];
                for (int k = 0; k < 3; k++) {
                    tgs_render_mat_apply(m, cmd->v[k * 2], cmd->v[k * 2 + 1], &xs[k], &ys[k]);
                    if (do_snap) {
                        xs[k] = snap(xs[k]);
                        ys[k] = snap(ys[k]);
                    }
                    if (xs[k] < x0) x0 = xs[k];
                    if (ys[k] < y0) y0 = ys[k];
                    if (xs[k] > x1) x1 = xs[k];
                    if (ys[k] > y1) y1 = ys[k];
                }
                pc.v[0] = xs[0];
                pc.v[1] = ys[0];
                pc.v[2] = xs[1];
                pc.v[3] = ys[1];
                pc.v[4] = xs[2];
                pc.v[5] = ys[2];
                break;
            }
            case TGS_RENDER_PC_Z:
                break;
            }
            out->items[out->len++] = pc;
        }
    }
    if (render_is_finite(x0)) {
        bbox[0] = x0;
        bbox[1] = y0;
        bbox[2] = x1;
        bbox[3] = y1;
        return true;
    }
    return false;
}

static bool transform_cmds(const TgsRenderPc *cmds, size_t len, TgsRenderMat3 m, TgsRenderPathCmds *out)
{
    double bbox[4];
    return transform_cmds_ext_into(cmds, len, m, out, bbox);
}

typedef struct {
    char *ptr;
    size_t len;
    size_t cap;
} RenderStrBuf;

static bool sb_reserve(RenderStrBuf *b, size_t extra)
{
    if (extra > SIZE_MAX - b->len) return false;
    size_t need = b->len + extra;
    if (need <= b->cap) return true;
    size_t next = b->cap ? b->cap : 32;
    while (next < need) {
        if (next > SIZE_MAX / 2) {
            next = need;
            break;
        }
        next *= 2;
    }
    char *ptr = (char *)tgs_malloc(next);
    if (!ptr) return false;
    if (b->ptr) {
        tgs_memcpy(ptr, b->ptr, b->len);
        tgs_free(b->ptr, b->cap);
    }
    b->ptr = ptr;
    b->cap = next;
    return true;
}

static bool sb_push(RenderStrBuf *b, const char *s, size_t n)
{
    if (!sb_reserve(b, n)) return false;
    tgs_memcpy(b->ptr + b->len, s, n);
    b->len += n;
    return true;
}

static bool sb_push_str(RenderStrBuf *b, const char *s)
{
    return sb_push(b, s, render_strlen(s));
}

static bool sb_push_json_str(RenderStrBuf *b, TgsJsonStr s)
{
    if (s.ptr && s.len) return sb_push(b, s.ptr, s.len);
    return sb_push(b, "-", 1);
}

static bool sb_push_u64(RenderStrBuf *b, uint64_t v)
{
    char tmp[24];
    size_t n = 0;
    do {
        tmp[n++] = (char)('0' + (int)(v % 10));
        v /= 10;
    } while (v);
    for (size_t i = 0; i < n / 2; i++) {
        char t = tmp[i];
        tmp[i] = tmp[n - 1 - i];
        tmp[n - 1 - i] = t;
    }
    return sb_push(b, tmp, n);
}

static bool sb_push_i64(RenderStrBuf *b, int64_t v)
{
    if (v < 0) {
        if (!sb_push(b, "-", 1)) return false;
        return sb_push_u64(b, (uint64_t)(-(v + 1)) + 1);
    }
    return sb_push_u64(b, (uint64_t)v);
}

static bool sb_push_fixed(RenderStrBuf *b, double v, int prec)
{
    if (v != v) return sb_push_str(b, "NaN");
    if (v == render_inf()) return sb_push_str(b, "inf");
    if (v == -render_inf()) return sb_push_str(b, "-inf");
    bool neg = v < 0.0;
    if (neg) v = -v;
    uint64_t scale = 1;
    for (int i = 0; i < prec; i++) scale *= 10;
    double scaled = render_round(v * (double)scale);
    if (!(scaled < 9.2e18)) {
        if (neg) return sb_push_str(b, "-big");
        return sb_push_str(b, "big");
    }
    uint64_t iv = (uint64_t)scaled;
    uint64_t ip = iv / scale;
    uint64_t fp = iv % scale;
    if (neg) {
        if (!sb_push(b, "-", 1)) return false;
    }
    if (!sb_push_u64(b, ip)) return false;
    if (prec > 0) {
        if (!sb_push(b, ".", 1)) return false;
        uint64_t div = scale / 10;
        for (int i = 0; i < prec; i++) {
            char c = (char)('0' + (int)((fp / div) % 10));
            if (!sb_push(b, &c, 1)) return false;
            div /= 10;
        }
    }
    return true;
}

typedef struct {
    char **lines;
    size_t len;
    size_t cap;
} RenderLog;

static bool g_draw_log_on;
static char g_cur_layer_tag[128];
static size_t g_cur_layer_tag_len;
static RenderLog g_draw_log;
static RenderLog g_paint_dbg;

static void render_log_clear(RenderLog *log)
{
    for (size_t i = 0; i < log->len; i++) {
        size_t n = render_strlen(log->lines[i]) + 1;
        tgs_free(log->lines[i], n);
    }
    if (log->lines) tgs_free(log->lines, log->cap * sizeof(char *));
    log->lines = 0;
    log->len = 0;
    log->cap = 0;
}

static void render_log_push(RenderLog *log, RenderStrBuf *line)
{
    if (!sb_reserve(line, 1)) return;
    line->ptr[line->len] = 0;
    char *text = line->ptr;
    size_t text_cap = line->cap;
    line->ptr = 0;
    line->len = 0;
    line->cap = 0;
    if (log->len == log->cap) {
        size_t next = log->cap ? log->cap * 2 : 8;
        char **items = (char **)tgs_malloc(next * sizeof(char *));
        if (!items) {
            tgs_free(text, text_cap);
            return;
        }
        for (size_t i = 0; i < log->len; i++) items[i] = log->lines[i];
        if (log->lines) tgs_free(log->lines, log->cap * sizeof(char *));
        log->lines = items;
        log->cap = next;
    }
    (void)text_cap;
    log->lines[log->len++] = text;
}

static void set_cur_layer_tag(const TgsTypesLayer *layer)
{
    RenderStrBuf b = {0};
    sb_push_json_str(&b, layer->name);
    sb_push(&b, "#", 1);
    sb_push_i64(&b, tgs_types_has_f64(layer->index) ? (int64_t)layer->index : -1);
    size_t n = b.len < sizeof(g_cur_layer_tag) - 1 ? b.len : sizeof(g_cur_layer_tag) - 1;
    if (b.ptr) tgs_memcpy(g_cur_layer_tag, b.ptr, n);
    g_cur_layer_tag[n] = 0;
    g_cur_layer_tag_len = n;
    if (b.ptr) tgs_free(b.ptr, b.cap);
}

void tgs_render_set_draw_log(bool on)
{
    g_draw_log_on = on;
    if (on) render_log_clear(&g_draw_log);
}

size_t tgs_render_draw_log_dump(char *out, size_t cap)
{
    size_t n = 0;
    for (size_t i = 0; i < g_draw_log.len; i++) {
        if (i) {
            if (out && n < cap) out[n] = '\n';
            n++;
        }
        const char *s = g_draw_log.lines[i];
        size_t sl = render_strlen(s);
        for (size_t k = 0; k < sl; k++, n++) {
            if (out && n < cap) out[n] = s[k];
        }
    }
    if (out && cap) out[n < cap ? n : cap - 1] = 0;
    return n;
}

size_t tgs_render_paint_dbg_dump(char *out, size_t cap)
{
    size_t n = 0;
    for (size_t i = 0; i < g_paint_dbg.len; i++) {
        if (i) {
            if (out && n < cap) out[n] = '\n';
            n++;
        }
        const char *s = g_paint_dbg.lines[i];
        size_t sl = render_strlen(s);
        for (size_t k = 0; k < sl; k++, n++) {
            if (out && n < cap) out[n] = s[k];
        }
    }
    if (out && cap) out[n < cap ? n : cap - 1] = 0;
    return n;
}

void tgs_render_paint_dbg_clear(void)
{
    render_log_clear(&g_paint_dbg);
}

typedef struct {
    double r;
    double g;
    double b;
    double a;
} RenderRgba;

static bool num_elem(const TgsJsonValue *v, size_t i, double *out)
{
    if (!v) return false;
    if (v->kind == TGS_JSON_NUMS) return tgs_json_nums_get(&v->data.nums, i, out);
    if (v->kind == TGS_JSON_ARRAY) {
        if (i >= v->data.array.len) return false;
        *out = js_f64(v->data.array.items[i]);
        return true;
    }
    return false;
}

static double num_elem_or(const TgsJsonValue *v, size_t i, double def)
{
    double x = 0.0;
    return num_elem(v, i, &x) ? x : def;
}

static size_t value_arr_len(const TgsJsonValue *v)
{
    size_t n = 0;
    return tgs_json_arr_len(v, &n) ? n : 0;
}

static RenderRgba color_at(const TgsJsonValue *v, double alpha)
{
    RenderRgba out = {0.0, 0.0, 0.0, alpha};
    if (!v) return out;
    if (v->kind == TGS_JSON_ARRAY && v->data.array.len > 0) {
        const TgsJsonArray *a = &v->data.array;
        out.r = js_f64(a->items[0]);
        out.g = a->len > 1 ? js_f64(a->items[1]) : 0.0;
        out.b = a->len > 2 ? js_f64(a->items[2]) : 0.0;
        double a2 = a->len > 3 ? js_f64(a->items[3]) : 1.0;
        out.a = a2 * alpha;
        return out;
    }
    if (v->kind == TGS_JSON_NUMS) {
        const TgsJsonNums *n = &v->data.nums;
        double x = 0.0;
        out.r = tgs_json_nums_get(n, 0, &x) ? x : render_nan();
        out.g = tgs_json_nums_get(n, 1, &x) ? x : 0.0;
        out.b = tgs_json_nums_get(n, 2, &x) ? x : 0.0;
        double a2 = 1.0;
        if (tgs_json_nums_len(n) > 3) a2 = tgs_json_nums_get(n, 3, &x) ? x : 1.0;
        out.a = a2 * alpha;
        return out;
    }
    if (v->kind == TGS_JSON_NUMBER) {
        int64_t bits = render_f64_to_i64(v->data.number);
        if (bits < 0) bits += 0x100000000LL;
        if (bits > 0xFFFFFFFFLL || bits < 0) bits = 0;
        out.r = (double)((bits >> 16) & 0xff) / 255.0;
        out.g = (double)((bits >> 8) & 0xff) / 255.0;
        out.b = (double)(bits & 0xff) / 255.0;
        out.a = alpha;
        return out;
    }
    return out;
}

static float clamp_unit_f32(double v)
{
    if (v < 0.0) v = 0.0;
    else if (v > 1.0) v = 1.0;
    return (float)v;
}

static TgsRastRgbaF rgba_f(RenderRgba c)
{
    TgsRastRgbaF out;
    out.r = clamp_unit_f32(c.r);
    out.g = clamp_unit_f32(c.g);
    out.b = clamp_unit_f32(c.b);
    out.a = clamp_unit_f32(c.a);
    return out;
}

static void gradient_stops_build(const TgsTypesGradient *g, double frame, TgsGradlutGradStops *out)
{
    tgs_gradlut_stops_init(out);
    out->alpha = 1.0f;
    tgs_arena *arena = scratch_enter();
    const TgsJsonValue *sr = tgs_render_prop_json_ref(arena, &g->stops, frame);
    if (sr->kind != TGS_JSON_ARRAY) {
        scratch_leave();
        return;
    }
    if (sr->data.array.len > 0) {
        const TgsJsonValue *first = sr->data.array.items[0];
        if (first && first->kind == TGS_JSON_ARRAY) {
            bool any_alpha = false;
            for (size_t i = 0; i < sr->data.array.len; i++) {
                const TgsJsonValue *entry = sr->data.array.items[i];
                size_t elen = value_arr_len(entry);
                if (elen == 0) continue;
                double off = num_elem_or(entry, 0, 0.0);
                double r = num_elem_or(entry, 1, 0.0);
                double gg = num_elem_or(entry, 2, 0.0);
                double b = num_elem_or(entry, 3, 0.0);
                double a = 1.0;
                if (elen > 4) {
                    any_alpha = true;
                    a = num_elem_or(entry, 4, 1.0);
                }
                tgs_gradlut_stops_push_color(out, (float)off, (float)r, (float)gg, (float)b);
                tgs_gradlut_stops_push_alpha(out, (float)off, (float)a);
            }
            if (!any_alpha) out->alphas_len = 0;
            scratch_leave();
            return;
        }
    }
    size_t total = value_arr_len(sr);
    if (total == 0) {
        scratch_leave();
        return;
    }
    double count = tgs_types_has_f64(g->color_points) ? g->color_points : 0.0;
    if (!(count > 0.0)) count = (double)(total / 4);
    size_t n = render_f64_to_usize(count);
    if (n > 64) n = 64;
    if (n > total / 4) n = total / 4;
    for (size_t i = 0; i < n; i++) {
        size_t base = i * 4;
        tgs_gradlut_stops_push_color(out,
                                      (float)num_elem_or(sr, base, 0.0),
                                      (float)num_elem_or(sr, base + 1, 0.0),
                                      (float)num_elem_or(sr, base + 2, 0.0),
                                      (float)num_elem_or(sr, base + 3, 0.0));
    }
    size_t i = n * 4;
    while (i + 1 < total) {
        tgs_gradlut_stops_push_alpha(out,
                                     (float)num_elem_or(sr, i, 0.0),
                                     (float)num_elem_or(sr, i + 1, 1.0));
        i += 2;
    }
    scratch_leave();
}

static void gradient_stops(const TgsTypesGradient *g, double frame, double alpha, TgsGradlutGradStops *out)
{
    gradient_stops_build(g, frame, out);
    out->alpha = (float)alpha;
}

static bool render_vec_reserve(void **items, size_t len, size_t *cap, size_t elem, size_t need)
{
    if (need <= *cap) return true;
    size_t next = *cap ? *cap : 8;
    while (next < need) {
        if (next > SIZE_MAX / 2) {
            next = need;
            break;
        }
        next *= 2;
    }
    if (elem && next > SIZE_MAX / elem) return false;
    void *mem = tgs_malloc(next * elem);
    if (!mem) return false;
    if (*items) {
        tgs_memcpy(mem, *items, len * elem);
        tgs_free(*items, (*cap) * elem);
    }
    *items = mem;
    *cap = next;
    return true;
}

typedef struct {
    TgsRenderPathCmds cmds;
    TgsRenderMat3 matrix;
    bool cmds_shared;
} RenderCapturedPath;

typedef struct {
    const TgsTypesShape *shape;
    size_t start;
    size_t len;
    TgsRenderMat3 matrix;
    double alpha;
} RenderPaintRec;

typedef struct {
    const TgsTypesShape *shape;
    const TgsTypesShape *content;
    size_t content_len;
    TgsRenderMat3 mat;
    double alpha;
} RenderRepeatCopyRec;

typedef struct {
    RenderCapturedPath *paths;
    size_t paths_len;
    size_t paths_cap;
    RenderPaintRec *paints;
    size_t paints_len;
    size_t paints_cap;
    RenderRepeatCopyRec *repeat_copies;
    size_t repeat_copies_len;
    size_t repeat_copies_cap;
} RenderWalkState;

static void walk_state_clear(RenderWalkState *w)
{
    for (size_t i = 0; i < w->paths_len; i++) {
        if (!w->paths[i].cmds_shared) tgs_render_path_cmds_free(&w->paths[i].cmds);
    }
    w->paths_len = 0;
    w->paints_len = 0;
    w->repeat_copies_len = 0;
}

static void walk_state_free(RenderWalkState *w)
{
    walk_state_clear(w);
    if (w->paths) tgs_free(w->paths, w->paths_cap * sizeof(RenderCapturedPath));
    if (w->paints) tgs_free(w->paints, w->paints_cap * sizeof(RenderPaintRec));
    if (w->repeat_copies) tgs_free(w->repeat_copies, w->repeat_copies_cap * sizeof(RenderRepeatCopyRec));
    w->paths = 0;
    w->paths_cap = 0;
    w->paints = 0;
    w->paints_cap = 0;
    w->repeat_copies = 0;
    w->repeat_copies_cap = 0;
}

static bool walk_paths_push(RenderWalkState *w, RenderCapturedPath v)
{
    if (!render_vec_reserve((void **)&w->paths, w->paths_len, &w->paths_cap, sizeof(RenderCapturedPath), w->paths_len + 1)) return false;
    w->paths[w->paths_len++] = v;
    return true;
}

static bool walk_paints_push(RenderWalkState *w, RenderPaintRec v)
{
    if (!render_vec_reserve((void **)&w->paints, w->paints_len, &w->paints_cap, sizeof(RenderPaintRec), w->paints_len + 1)) return false;
    w->paints[w->paints_len++] = v;
    return true;
}

static bool walk_repeats_push(RenderWalkState *w, RenderRepeatCopyRec v)
{
    if (!render_vec_reserve((void **)&w->repeat_copies, w->repeat_copies_len, &w->repeat_copies_cap, sizeof(RenderRepeatCopyRec), w->repeat_copies_len + 1)) return false;
    w->repeat_copies[w->repeat_copies_len++] = v;
    return true;
}

static TgsRenderMat3 repeater_matrix(const TgsTypesTransform *tr, double frame, double n)
{
    const double def_pos[2] = {0.0, 0.0};
    const double def_scale[2] = {100.0, 100.0};
    double pos[2];
    double anchor[2];
    double scale[2];
    prop_pair(tr ? tr->position : 0, frame, def_pos, pos);
    prop_pair(tr ? tr->anchor : 0, frame, def_pos, anchor);
    double rot = tgs_render_prop_num(tr ? tr->rotation : 0, frame, 0.0);
    prop_pair(tr ? tr->scale : 0, frame, def_scale, scale);
    int32_t ni = render_f64_to_i32_local(n);
    double sx = render_powi(scale[0] / 100.0, ni);
    double sy = render_powi(scale[1] / 100.0, ni);
    TgsRenderMat3 m = tgs_render_mat_translate(pos[0] * n + anchor[0], pos[1] * n + anchor[1]);
    m = tgs_render_mat_mul(m, tgs_render_mat_scale(sx, sy));
    m = tgs_render_mat_mul(m, tgs_render_mat_rotate(rot * n));
    m = tgs_render_mat_mul(m, tgs_render_mat_translate(-anchor[0], -anchor[1]));
    return m;
}

static double max_property_number(const TgsTypesProperty *prop, double fallback)
{
    if (!prop) return fallback;
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    double m = fallback;
    double n = js_f64(prop_value_or_null(data));
    if (render_is_finite(n) && n > m) m = n;
    for (size_t i = 0; i < data->keyframes_len; i++) {
        const TgsTypesKeyframe *k = &data->keyframes[i];
        n = js_f64(k->s);
        if (render_is_finite(n) && n > m) m = n;
        if (k->e) {
            n = js_f64(k->e);
            if (render_is_finite(n) && n > m) m = n;
        }
    }
    return m;
}

typedef struct RenderGeomEntry {
    const TgsTypesShape *key;
    bool has;
    TgsRenderPathCmds cmds;
    struct RenderGeomEntry *next;
} RenderGeomEntry;

typedef struct {
    RenderGeomEntry **buckets;
    size_t cap;
    size_t len;
} RenderGeomMap;

typedef struct {
    RenderGeomMap stat;
    RenderGeomMap anim;
    uint64_t frame_bits;
} RenderGeomCaches;

static size_t geom_hash(const void *p)
{
    uintptr_t v = (uintptr_t)p;
    return (size_t)((v >> 4) * 2654435761u);
}

static RenderGeomEntry *geom_map_get(RenderGeomMap *map, const TgsTypesShape *key)
{
    if (!map->cap) return 0;
    RenderGeomEntry *e = map->buckets[geom_hash(key) & (map->cap - 1)];
    while (e) {
        if (e->key == key) return e;
        e = e->next;
    }
    return 0;
}

static RenderGeomEntry *geom_map_put(RenderGeomMap *map, const TgsTypesShape *key)
{
    if (!map->cap || map->len * 2 >= map->cap) {
        size_t next = map->cap ? map->cap * 2 : 16;
        RenderGeomEntry **buckets = (RenderGeomEntry **)tgs_malloc(next * sizeof(RenderGeomEntry *));
        if (!buckets) return 0;
        for (size_t i = 0; i < next; i++) buckets[i] = 0;
        for (size_t i = 0; i < map->cap; i++) {
            RenderGeomEntry *e = map->buckets[i];
            while (e) {
                RenderGeomEntry *n = e->next;
                size_t b = geom_hash(e->key) & (next - 1);
                e->next = buckets[b];
                buckets[b] = e;
                e = n;
            }
        }
        if (map->buckets) tgs_free(map->buckets, map->cap * sizeof(RenderGeomEntry *));
        map->buckets = buckets;
        map->cap = next;
    }
    RenderGeomEntry *e = (RenderGeomEntry *)tgs_malloc(sizeof(RenderGeomEntry));
    if (!e) return 0;
    e->key = key;
    e->has = false;
    e->cmds.items = 0;
    e->cmds.len = 0;
    e->cmds.cap = 0;
    size_t b = geom_hash(key) & (map->cap - 1);
    e->next = map->buckets[b];
    map->buckets[b] = e;
    map->len++;
    return e;
}

static void geom_map_clear(RenderGeomMap *map)
{
    for (size_t i = 0; i < map->cap; i++) {
        RenderGeomEntry *e = map->buckets[i];
        while (e) {
            RenderGeomEntry *n = e->next;
            tgs_render_path_cmds_free(&e->cmds);
            tgs_free(e, sizeof(RenderGeomEntry));
            e = n;
        }
        map->buckets[i] = 0;
    }
    map->len = 0;
}

static void geom_map_free(RenderGeomMap *map)
{
    geom_map_clear(map);
    if (map->buckets) tgs_free(map->buckets, map->cap * sizeof(RenderGeomEntry *));
    map->buckets = 0;
    map->cap = 0;
}

static bool prop_is_static(const TgsTypesProperty *prop)
{
    if (!prop) return true;
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    return !data->animated && data->keyframes == 0 && data->override_value.kind == 0;
}

static bool shape_is_static(const TgsTypesShape *shape)
{
    if (json_str_is(shape->shape_type, "path")) return prop_is_static(shape->vertices);
    if (json_str_is(shape->shape_type, "ellipse")) return prop_is_static(shape->position) && prop_is_static(shape->size);
    if (json_str_is(shape->shape_type, "rect")) {
        if (!prop_is_static(shape->position) || !prop_is_static(shape->size)) return false;
        if (shape->rd) return prop_is_static(shape->rd->radius);
        return prop_is_static(shape->radius);
    }
    if (json_str_is(shape->shape_type, "star")) {
        return prop_is_static(shape->points) && prop_is_static(shape->inner_radius)
            && prop_is_static(shape->outer_radius) && prop_is_static(shape->inner_roundness)
            && prop_is_static(shape->outer_roundness) && prop_is_static(shape->rotation)
            && prop_is_static(shape->position);
    }
    return false;
}

static bool shape_cmds_impl(const TgsTypesShape *shape, double frame, TgsRenderPathCmds *out);

static bool cmds_copy_into(TgsRenderPathCmds *dst, const TgsRenderPathCmds *src)
{
    if (src->len == 0) return true;
    if (!tgs_render_path_cmds_reserve(dst, src->len)) return false;
    for (size_t i = 0; i < src->len; i++) dst->items[dst->len++] = src->items[i];
    return true;
}

static TgsRenderPathCmds *shape_cmds_inner(const TgsTypesShape *shape, double frame, RenderGeomCaches *cache)
{
    if (!shape_is_static(shape)) {
        uint64_t fb = 0;
        tgs_memcpy(&fb, &frame, sizeof fb);
        if (cache->frame_bits != fb) {
            geom_map_clear(&cache->anim);
            cache->frame_bits = fb;
        }
        RenderGeomEntry *entry = geom_map_get(&cache->anim, shape);
        if (entry) return entry->has ? &entry->cmds : 0;
        entry = geom_map_put(&cache->anim, shape);
        if (!entry) return 0;
        entry->has = shape_cmds_impl(shape, frame, &entry->cmds);
        return entry->has ? &entry->cmds : 0;
    }
    RenderGeomEntry *entry = geom_map_get(&cache->stat, shape);
    if (entry) return entry->has ? &entry->cmds : 0;
    entry = geom_map_put(&cache->stat, shape);
    if (!entry) return 0;
    entry->has = shape_cmds_impl(shape, frame, &entry->cmds);
    return entry->has ? &entry->cmds : 0;
}

static TgsRenderPathCmds *shape_cmds(const TgsTypesShape *shape, double frame, RenderGeomCaches *cache)
{
    double t0 = tgs_prof_now();
    TgsRenderPathCmds *cmds = shape_cmds_inner(shape, frame, cache);
    tgs_prof_add(TGS_PROF_SHAPE, t0);
    return cmds;
}

typedef struct {
    double *ptr;
    size_t len;
    size_t cap;
} RenderFlatBuf;

#define VERT_POOL_MAX 64
#define VERT_POOL_BYTES_MAX ((size_t)2 << 20)

static RenderFlatBuf g_vert_pool[VERT_POOL_MAX];
static size_t g_vert_pool_len;
static size_t g_vert_pool_bytes;

static RenderFlatBuf vert_pool_take(void)
{
    RenderFlatBuf b;
    if (g_vert_pool_len > 0) {
        b = g_vert_pool[--g_vert_pool_len];
        g_vert_pool_bytes -= b.cap * sizeof(double);
        b.len = 0;
        return b;
    }
    b.ptr = 0;
    b.len = 0;
    b.cap = 0;
    return b;
}

static void vert_pool_give(RenderFlatBuf b)
{
    size_t sz = b.cap * sizeof(double);
    if (b.cap > 0 && g_vert_pool_len < VERT_POOL_MAX && g_vert_pool_bytes + sz <= VERT_POOL_BYTES_MAX) {
        g_vert_pool[g_vert_pool_len++] = b;
        g_vert_pool_bytes += sz;
    } else if (b.ptr) {
        tgs_free(b.ptr, sz);
    }
}

static void verts_emit_contour(TgsRenderPathCmds *cmds, const double *flat, size_t nv, size_t ni, size_t no, bool closed)
{
    if (nv == 0) return;
    size_t ib = nv * 2;
    size_t ob = ib + ni * 2;
    double v0x = flat[0];
    double v0y = flat[1];
    tgs_render_path_cmds_reserve(cmds, nv * 2 + 2);
    cmds_push_m(cmds, v0x, v0y);
    double prev_vx = v0x;
    double prev_vy = v0y;
    double prev_ox = 0 < no ? flat[ob] : 0.0;
    double prev_oy = 0 < no ? flat[ob + 1] : 0.0;
    for (size_t j = 1; j < nv; j++) {
        double vjx = flat[j * 2];
        double vjy = flat[j * 2 + 1];
        double ijx = j < ni ? flat[ib + j * 2] : 0.0;
        double ijy = j < ni ? flat[ib + j * 2 + 1] : 0.0;
        cmds_push_c(cmds, prev_vx + prev_ox, prev_vy + prev_oy, vjx + ijx, vjy + ijy, vjx, vjy);
        prev_vx = vjx;
        prev_vy = vjy;
        prev_ox = j < no ? flat[ob + j * 2] : 0.0;
        prev_oy = j < no ? flat[ob + j * 2 + 1] : 0.0;
    }
    if (closed && nv > 1) {
        double i0x = 0 < ni ? flat[ib] : 0.0;
        double i0y = 0 < ni ? flat[ib + 1] : 0.0;
        cmds_push_c(cmds, prev_vx + prev_ox, prev_vy + prev_oy, v0x + i0x, v0y + i0y, v0x, v0y);
        cmds_push_z(cmds);
    }
}

static void verts_emit_shape(TgsRenderPathCmds *cmds, const TgsTypesVertShape *sh)
{
    for (size_t i = 0; i < sh->contours_len; i++) {
        const TgsTypesVertContour *c = &sh->contours[i];
        verts_emit_contour(cmds, c->flat, c->nv, c->ni, c->no, c->closed != 0);
    }
}

static bool verts_cmds_at_impl(const TgsTypesVertFast *vf, double frame, TgsRenderPathCmds *cmds)
{
    if (!vf->animated) {
        verts_emit_shape(cmds, &vf->value);
        return cmds->len > 0;
    }
    const TgsTypesVertKf *kfs = vf->keyframes;
    size_t len = vf->keyframes_len;
    if (len == 0) return false;
    const TgsTypesVertKf *first = &kfs[0];
    const TgsTypesVertKf *last = &kfs[len - 1];
    if (frame <= first->t) {
        verts_emit_shape(cmds, &first->s);
        return cmds->len > 0;
    }
    double last_end = tgs_types_has_f64(last->end_frame) ? last->end_frame : last->t;
    if (frame >= last_end) {
        verts_emit_shape(cmds, last->e ? last->e : &last->s);
        return cmds->len > 0;
    }
    int64_t lo = 0;
    int64_t hi = (int64_t)len - 1;
    while (lo <= hi) {
        int64_t mid = (lo + hi) >> 1;
        const TgsTypesVertKf *kf = &kfs[mid];
        const TgsTypesVertKf *next = (size_t)(mid + 1) < len ? &kfs[mid + 1] : 0;
        double end = tgs_types_has_f64(kf->end_frame) ? kf->end_frame : (next ? next->t : kf->t);
        if (frame < kf->t) {
            hi = mid - 1;
        } else if (frame >= end) {
            lo = mid + 1;
        } else {
            if (kf->hold) {
                verts_emit_shape(cmds, &kf->s);
                return cmds->len > 0;
            }
            double diff = end - kf->t;
            double duration = diff != diff ? diff : render_max(diff, 1e-6);
            double t = clamp01((frame - kf->t) / duration);
            if (kf->easing_curve) t = tgs_easing_cubic_bezier_value(kf->easing_curve, t);
            const TgsTypesVertShape *e_sh = kf->e ? kf->e : &kf->s;
            if (kf->snap) {
                const TgsTypesVertShape *sh = t >= 0.5 ? e_sh : &kf->s;
                verts_emit_shape(cmds, sh);
                return cmds->len > 0;
            }
            if (kf->s.contours_len == 0 || e_sh->contours_len == 0) return false;
            const TgsTypesVertContour *sc = &kf->s.contours[0];
            const TgsTypesVertContour *ec = &e_sh->contours[0];
            size_t nv = sc->nv < ec->nv ? sc->nv : ec->nv;
            size_t ni = (sc->ni > 0 && ec->ni > 0) ? (sc->ni < ec->ni ? sc->ni : ec->ni) : 0;
            size_t no = (sc->no > 0 && ec->no > 0) ? (sc->no < ec->no ? sc->no : ec->no) : 0;
            RenderFlatBuf flat = vert_pool_take();
            if (!render_vec_reserve((void **)&flat.ptr, flat.len, &flat.cap, sizeof(double), (nv + ni + no) * 2)) {
                vert_pool_give(flat);
                return false;
            }
            flat.len = (nv + ni + no) * 2;
            for (size_t j = 0; j < nv; j++) {
                double a = sc->flat[j * 2];
                double b = ec->flat[j * 2];
                flat.ptr[j * 2] = a + (b - a) * t;
                a = sc->flat[j * 2 + 1];
                b = ec->flat[j * 2 + 1];
                flat.ptr[j * 2 + 1] = a + (b - a) * t;
            }
            size_t sb = sc->nv * 2;
            size_t eb = ec->nv * 2;
            for (size_t j = 0; j < ni; j++) {
                size_t o = nv * 2 + j * 2;
                double a = sc->flat[sb + j * 2];
                double b = ec->flat[eb + j * 2];
                flat.ptr[o] = a + (b - a) * t;
                a = sc->flat[sb + j * 2 + 1];
                b = ec->flat[eb + j * 2 + 1];
                flat.ptr[o + 1] = a + (b - a) * t;
            }
            size_t so = (sc->nv + sc->ni) * 2;
            size_t eo = (ec->nv + ec->ni) * 2;
            for (size_t j = 0; j < no; j++) {
                size_t o = (nv + ni) * 2 + j * 2;
                double a = sc->flat[so + j * 2];
                double b = ec->flat[eo + j * 2];
                flat.ptr[o] = a + (b - a) * t;
                a = sc->flat[so + j * 2 + 1];
                b = ec->flat[eo + j * 2 + 1];
                flat.ptr[o + 1] = a + (b - a) * t;
            }
            bool closed;
            if (ec->closed >= 0) closed = ec->closed != 0;
            else if (sc->closed >= 0) closed = sc->closed != 0;
            else closed = true;
            verts_emit_contour(cmds, flat.ptr, nv, ni, no, closed);
            vert_pool_give(flat);
            return cmds->len > 0;
        }
    }
    return false;
}

static void pt2(const TgsJsonValue *v, double out[2])
{
    out[0] = 0.0;
    out[1] = 0.0;
    if (!v) return;
    if (v->kind == TGS_JSON_NUMS) {
        tgs_json_nums_get(&v->data.nums, 0, &out[0]);
        tgs_json_nums_get(&v->data.nums, 1, &out[1]);
        return;
    }
    if (v->kind == TGS_JSON_ARRAY) {
        const TgsJsonArray *a = &v->data.array;
        if (a->len > 0) {
            const TgsJsonValue *x = a->items[0];
            out[0] = x->kind == TGS_JSON_NUMBER ? x->data.number : js_f64(x);
        }
        if (a->len > 1) {
            const TgsJsonValue *y = a->items[1];
            out[1] = y->kind == TGS_JSON_NUMBER ? y->data.number : js_f64(y);
        }
        return;
    }
    out[0] = num_elem_or(v, 0, 0.0);
    out[1] = num_elem_or(v, 1, 0.0);
}

static void pair_opt_pt(const TgsJsonArray *arr, size_t j, double out[2])
{
    out[0] = 0.0;
    out[1] = 0.0;
    if (arr && j < arr->len) pt2(arr->items[j], out);
}

static void push_path_entry(const TgsJsonValue *ct, TgsRenderPathCmds *cmds)
{
    const TgsJsonValue *v = json_get_key(ct, "v");
    if (!v || v->kind != TGS_JSON_ARRAY || v->data.array.len == 0) return;
    const TgsJsonArray *varr = &v->data.array;
    const TgsJsonValue *iv = json_get_key(ct, "i");
    const TgsJsonValue *ov = json_get_key(ct, "o");
    const TgsJsonArray *iarr = (iv && iv->kind == TGS_JSON_ARRAY) ? &iv->data.array : 0;
    const TgsJsonArray *oarr = (ov && ov->kind == TGS_JSON_ARRAY) ? &ov->data.array : 0;
    const TgsJsonValue *cv = json_get_key(ct, "c");
    bool closed = true;
    if (cv && cv->kind == TGS_JSON_BOOL) closed = cv->data.boolean;
    size_t n = varr->len;
    tgs_render_path_cmds_reserve(cmds, n * 2 + 2);
    double v0[2];
    pt2(varr->items[0], v0);
    cmds_push_m(cmds, v0[0], v0[1]);
    double prev_v[2] = {v0[0], v0[1]};
    double prev_o[2];
    pair_opt_pt(oarr, 0, prev_o);
    for (size_t j = 1; j < n; j++) {
        double vj[2];
        double ij[2];
        pt2(varr->items[j], vj);
        pair_opt_pt(iarr, j, ij);
        cmds_push_c(cmds, prev_v[0] + prev_o[0], prev_v[1] + prev_o[1], vj[0] + ij[0], vj[1] + ij[1], vj[0], vj[1]);
        prev_v[0] = vj[0];
        prev_v[1] = vj[1];
        pair_opt_pt(oarr, j, prev_o);
    }
    if (closed && n > 1) {
        double i0[2];
        pair_opt_pt(iarr, 0, i0);
        cmds_push_c(cmds, prev_v[0] + prev_o[0], prev_v[1] + prev_o[1], v0[0] + i0[0], v0[1] + i0[1], v0[0], v0[1]);
        cmds_push_z(cmds);
    }
}

static bool shape_cmds_impl(const TgsTypesShape *shape, double frame, TgsRenderPathCmds *out)
{
    g_call_shape_cmds++;
    if (json_str_is(shape->shape_type, "roundedCorner")) return false;
    if (json_str_is(shape->shape_type, "path")) {
        if (shape->verts_fast) return verts_cmds_at_impl(shape->verts_fast, frame, out);
        tgs_arena *arena = scratch_enter();
        const TgsJsonValue *raw = tgs_render_prop_json_ref(arena, shape->vertices, frame);
        if (raw->kind == TGS_JSON_NULL || raw->kind == TGS_JSON_STRING) {
            scratch_leave();
            return false;
        }
        if (raw->kind == TGS_JSON_ARRAY) {
            for (size_t i = 0; i < raw->data.array.len; i++) {
                const TgsJsonValue *it = raw->data.array.items[i];
                if (tgs_json_is_object(it) && json_get_key(it, "v")) push_path_entry(it, out);
            }
        } else if (tgs_json_is_object(raw) && json_get_key(raw, "v")) {
            push_path_entry(raw, out);
        } else {
            scratch_leave();
            return false;
        }
        scratch_leave();
        return out->len > 0;
    }
    if (json_str_is(shape->shape_type, "ellipse")) {
        const double def_pos[2] = {0.0, 0.0};
        const double def_size[2] = {100.0, 100.0};
        double p[2];
        double s[2];
        prop_pair(shape->position, frame, def_pos, p);
        prop_pair(shape->size, frame, def_size, s);
        RenderVertVec verts = {0};
        if (!ellipse_to_verts(p, s, &verts)) {
            vert_vec_free(&verts);
            return false;
        }
        if (shape->direction == 3.0) {
            RenderVertVec rev = {0};
            bool ok = reverse_verts(verts.items, verts.len, &rev);
            vert_vec_free(&verts);
            verts = rev;
            if (!ok) {
                vert_vec_free(&verts);
                return false;
            }
        }
        bool ok = tgs_render_verts_to_cmds(verts.items, verts.len, true, out);
        vert_vec_free(&verts);
        return ok;
    }
    if (json_str_is(shape->shape_type, "rect")) {
        const double def_pos[2] = {0.0, 0.0};
        const double def_size[2] = {100.0, 100.0};
        double p[2];
        double s[2];
        prop_pair(shape->position, frame, def_pos, p);
        prop_pair(shape->size, frame, def_size, s);
        double r = 0.0;
        if (shape->rd) r = tgs_render_prop_num(shape->rd->radius, frame, 0.0);
        else if (shape->radius) r = tgs_render_prop_num(shape->radius, frame, 0.0);
        RenderVertVec verts = {0};
        if (!rect_to_verts(p, s, r, &verts)) {
            vert_vec_free(&verts);
            return false;
        }
        if (shape->direction == 3.0) {
            RenderVertVec rev = {0};
            bool ok = reverse_verts(verts.items, verts.len, &rev);
            vert_vec_free(&verts);
            verts = rev;
            if (!ok) {
                vert_vec_free(&verts);
                return false;
            }
        }
        bool ok = tgs_render_verts_to_cmds(verts.items, verts.len, true, out);
        vert_vec_free(&verts);
        return ok;
    }
    if (json_str_is(shape->shape_type, "star")) {
        RenderVertVec verts = {0};
        if (!star_to_verts(shape, frame, &verts)) {
            vert_vec_free(&verts);
            return false;
        }
        bool ok = tgs_render_verts_to_cmds(verts.items, verts.len, true, out);
        vert_vec_free(&verts);
        return ok;
    }
    return false;
}

bool tgs_render_shape_cmds(const TgsTypesShape *shape, double frame, TgsRenderPathCmds *out)
{
    return shape_cmds_impl(shape, frame, out);
}

typedef struct {
    const TgsTypesShape *shape;
    TgsRenderMat3 matrix;
    double alpha;
    size_t cutoff;
} RenderPendingPaint;

typedef struct {
    RenderPendingPaint *items;
    size_t len;
    size_t cap;
} RenderPendingVec;

#define PENDING_POOL_MAX 64
#define PENDING_POOL_BYTES_MAX ((size_t)2 << 20)

static RenderPendingVec g_pending_pool[PENDING_POOL_MAX];
static size_t g_pending_pool_len;
static size_t g_pending_pool_bytes;

static RenderPendingVec pending_pool_take(void)
{
    RenderPendingVec v;
    if (g_pending_pool_len > 0) {
        v = g_pending_pool[--g_pending_pool_len];
        g_pending_pool_bytes -= v.cap * sizeof(RenderPendingPaint);
        v.len = 0;
        return v;
    }
    v.items = 0;
    v.len = 0;
    v.cap = 0;
    return v;
}

static void pending_pool_give(RenderPendingVec v)
{
    size_t sz = v.cap * sizeof(RenderPendingPaint);
    if (g_pending_pool_len < PENDING_POOL_MAX && g_pending_pool_bytes + sz <= PENDING_POOL_BYTES_MAX) {
        g_pending_pool[g_pending_pool_len++] = v;
        g_pending_pool_bytes += sz;
    } else if (v.items) {
        tgs_free(v.items, sz);
    }
}

static void walk_shape_group(const TgsTypesShape *shapes, size_t shapes_len, double frame,
                             TgsRenderMat3 mat, double alpha, RenderWalkState *walk, size_t start,
                             RenderGeomCaches *cache);

typedef struct {
    double start;
    double end;
    double offset;
} RenderTrimProps;

static double render_fmod(double x, double y)
{
    if (y == 0.0 || x != x || y != y) return render_nan();
    if (!render_is_finite(x)) return render_nan();
    if (!render_is_finite(y)) return x;
    bool neg = x < 0.0;
    double ay = render_fabs(y);
    double r = render_fabs(x);
    while (r >= ay) {
        double t = ay;
        while (t * 2.0 <= r) t *= 2.0;
        r -= t;
    }
    return neg ? -r : r;
}

static RenderTrimProps trim_props(const TgsTypesShape *trim, double frame)
{
    RenderTrimProps p;
    p.start = tgs_render_prop_num(trim->start, frame, 0.0) / 100.0;
    p.end = tgs_render_prop_num(trim->end, frame, 100.0) / 100.0;
    p.offset = render_fmod(tgs_render_prop_num(trim->offset, frame, 0.0), 360.0) / 360.0;
    return p;
}

static size_t trim_ranges(const RenderTrimProps *p, double ranges[2][2])
{
    ranges[0][0] = 0.0;
    ranges[0][1] = 0.0;
    ranges[1][0] = 0.0;
    ranges[1][1] = 0.0;
    double diff = render_fabs(p->start - p->end);
    if (veq(diff, 0.0)) return 1;
    if (veq(diff, 1.0)) {
        ranges[0][0] = 0.0;
        ranges[0][1] = 1.0;
        return 1;
    }
    double s = p->start + p->offset;
    double e = p->end + p->offset;
    double ss;
    double ee;
    if (p->offset >= 0.0) {
        if (s <= 1.0 && e <= 1.0) {
            ss = render_min(s, e);
            ee = render_max(s, e);
        } else if (s > 1.0 && e > 1.0) {
            ss = render_min(s - 1.0, e - 1.0);
            ee = render_max(s - 1.0, e - 1.0);
        } else if (s > 1.0) {
            ss = render_max(s - 1.0, e);
            ee = render_min(s - 1.0, e);
        } else {
            ss = render_max(s, e - 1.0);
            ee = render_min(s, e - 1.0);
        }
    } else if (s >= 0.0 && e >= 0.0) {
        ss = render_min(s, e);
        ee = render_max(s, e);
    } else if (s < 0.0 && e < 0.0) {
        ss = render_min(1.0 + s, 1.0 + e);
        ee = render_max(1.0 + s, 1.0 + e);
    } else if (s < 0.0) {
        ss = render_max(1.0 + s, e);
        ee = render_min(1.0 + s, e);
    } else {
        ss = render_max(s, 1.0 + e);
        ee = render_min(s, 1.0 + e);
    }
    if (ss <= ee) {
        ranges[0][0] = ss;
        ranges[0][1] = ee;
        return 1;
    }
    ranges[0][0] = 0.0;
    ranges[0][1] = ee;
    ranges[1][0] = ss;
    ranges[1][1] = 1.0;
    return 2;
}

static bool path_cmds_detach(RenderCapturedPath *p)
{
    if (!p->cmds_shared) return true;
    TgsRenderPathCmds own = {0};
    if (!cmds_copy_into(&own, &p->cmds)) return false;
    p->cmds = own;
    p->cmds_shared = false;
    return true;
}

static void apply_trim_to_paths(RenderCapturedPath *paths, size_t paths_len, const TgsTypesShape *trim, RenderTrimProps p)
{
    double ranges[2][2];
    size_t count = trim_ranges(&p, ranges);
    if (g_draw_log_on) {
        RenderStrBuf line = {0};
        sb_push_str(&line, "TRIM ");
        if (g_cur_layer_tag_len) sb_push(&line, g_cur_layer_tag, g_cur_layer_tag_len);
        sb_push_str(&line, " name=");
        sb_push_json_str(&line, trim->name);
        sb_push_str(&line, " => ");
        sb_push_fixed(&line, ranges[0][0], 4);
        sb_push_str(&line, "..");
        sb_push_fixed(&line, ranges[count - 1][1], 4);
        sb_push_str(&line, " n=");
        sb_push_u64(&line, count);
        sb_push_str(&line, " scope=");
        sb_push_u64(&line, paths_len);
        sb_push_str(&line, " mode=");
        if (trim->trim_mode == TGS_TYPES_TRIM_INDIVIDUALLY) sb_push_str(&line, "Individually");
        else sb_push_str(&line, "Simultaneously");
        render_log_push(&g_draw_log, &line);
    }
    if (count == 1) {
        double span = ranges[0][1] - ranges[0][0];
        if (veq(span, 0.0)) {
            for (size_t i = 0; i < paths_len; i++) paths[i].cmds.len = 0;
            return;
        }
        if (veq(span, 1.0)) return;
    }
    bool simultaneous = trim->trim_mode != TGS_TYPES_TRIM_INDIVIDUALLY;
    double *lengths = (double *)tgs_malloc((paths_len ? paths_len : 1) * sizeof(double));
    if (!lengths) return;
    double total_len = 0.0;
    for (size_t i = 0; i < paths_len; i++) {
        lengths[i] = tgs_render_path_length(paths[i].cmds.items, paths[i].cmds.len);
        if (!simultaneous) total_len += lengths[i];
    }
    if (!simultaneous && total_len <= 0.0) {
        tgs_free(lengths, (paths_len ? paths_len : 1) * sizeof(double));
        return;
    }
    double acc = 0.0;
    for (size_t i = 0; i < paths_len; i++) {
        double len = lengths[i];
        double unit = simultaneous ? len : total_len;
        double base = simultaneous ? 0.0 : acc;
        acc += len;
        if (len <= 0.0) {
            if (paths[i].cmds_shared) {
                paths[i].cmds.items = 0;
                paths[i].cmds.len = 0;
                paths[i].cmds.cap = 0;
            } else {
                tgs_render_path_cmds_free(&paths[i].cmds);
            }
            continue;
        }
        if (!path_cmds_detach(&paths[i])) continue;
        TgsRenderPathCmds out = {0};
        for (size_t k = 0; k < count; k++) {
            double c0 = ranges[k][0] * unit - base;
            double c1 = ranges[k][1] * unit - base;
            if (c0 < 0.0) c0 = 0.0;
            if (c0 > len) c0 = len;
            if (c1 < 0.0) c1 = 0.0;
            if (c1 > len) c1 = len;
            if (c1 - c0 > 0.0) {
                TgsRenderPathCmds tmp = {0};
                tgs_render_trim_path(paths[i].cmds.items, paths[i].cmds.len, c0 / len, c1 / len, len, &tmp);
                for (size_t q = 0; q < tmp.len; q++) tgs_render_path_cmds_push(&out, tmp.items[q]);
                tgs_render_path_cmds_free(&tmp);
            }
        }
        tgs_render_path_cmds_free(&paths[i].cmds);
        paths[i].cmds = out;
    }
    tgs_free(lengths, (paths_len ? paths_len : 1) * sizeof(double));
}

static void walk_shape_group(const TgsTypesShape *shapes, size_t shapes_len, double frame,
                             TgsRenderMat3 mat, double alpha, RenderWalkState *walk, size_t start,
                             RenderGeomCaches *cache)
{
    size_t repeater_idx = SIZE_MAX;
    for (size_t i = shapes_len; i-- > 0;) {
        if (json_str_is(shapes[i].shape_type, "repeater")) {
            repeater_idx = i;
            break;
        }
    }
    if (repeater_idx != SIZE_MAX) {
        RenderRepeatCopyRec rec;
        rec.shape = &shapes[repeater_idx];
        rec.content = shapes;
        rec.content_len = repeater_idx;
        rec.mat = mat;
        rec.alpha = alpha;
        walk_repeats_push(walk, rec);
        size_t after_start = repeater_idx + 1 < shapes_len ? repeater_idx + 1 : shapes_len;
        size_t after_len = shapes_len - after_start;
        if (after_len > 0) walk_shape_group(shapes + after_start, after_len, frame, mat, alpha, walk, walk->paths_len, cache);
        return;
    }

    RenderPendingVec pending = pending_pool_take();
    for (size_t si = 0; si < shapes_len; si++) {
        const TgsTypesShape *shape = &shapes[si];
        if (json_str_is(shape->shape_type, "transform")) continue;
        if (json_str_is(shape->shape_type, "group")) {
            if (!shape->children) continue;
            TgsRenderMat3 g_mat = mat;
            double g_alpha = alpha;
            for (size_t ci = 0; ci < shape->children_len; ci++) {
                const TgsTypesShape *child = &shape->children[ci];
                if (json_str_is(child->shape_type, "transform")) {
                    g_mat = tgs_render_mat_mul(mat, mat_from_shape_transform(child, frame));
                    g_alpha = alpha * (tgs_render_prop_num(child->opacity, frame, 100.0) / 100.0);
                }
            }
            walk_shape_group(shape->children, shape->children_len, frame, g_mat, g_alpha, walk, walk->paths_len, cache);
            continue;
        }
        if (json_str_is(shape->shape_type, "trim")) {
            if (walk->paths_len > start) {
                apply_trim_to_paths(&walk->paths[start], walk->paths_len - start, shape, trim_props(shape, frame));
            }
            continue;
        }
        if (json_str_is(shape->shape_type, "fill") || json_str_is(shape->shape_type, "stroke")
            || json_str_is(shape->shape_type, "gradientFill") || json_str_is(shape->shape_type, "gradientStroke")) {
            RenderPendingPaint pp;
            pp.shape = shape;
            pp.matrix = mat;
            pp.alpha = alpha * (tgs_render_prop_num(shape->opacity, frame, 100.0) / 100.0);
            pp.cutoff = walk->paths_len;
            if (render_vec_reserve((void **)&pending.items, pending.len, &pending.cap, sizeof(RenderPendingPaint), pending.len + 1)) {
                pending.items[pending.len++] = pp;
            }
            continue;
        }
        if (json_str_is(shape->shape_type, "merge")) continue;
        TgsRenderPathCmds *cmds = shape_cmds(shape, frame, cache);
        if (cmds) {
            RenderCapturedPath cp;
            cp.cmds = *cmds;
            cp.matrix = mat;
            cp.cmds_shared = true;
            walk_paths_push(walk, cp);
        }
    }
    for (size_t i = 0; i < pending.len; i++) {
        const RenderPendingPaint *p = &pending.items[i];
        RenderPaintRec rec;
        rec.shape = p->shape;
        rec.start = start;
        rec.len = p->cutoff > start ? p->cutoff - start : 0;
        rec.matrix = p->matrix;
        rec.alpha = p->alpha;
        walk_paints_push(walk, rec);
    }
    pending.len = 0;
    pending_pool_give(pending);
}

static void stroke_of(const RenderPaintRec *paint, double frame, TgsRenderStrokeCfg *cfg,
                      bool *has_pattern, double **dash_out, size_t *dash_len_out, double *dash_offset_out)
{
    double scale = tgs_render_mat_scale_of(paint->matrix);
    cfg->width = render_max(tgs_render_prop_num(paint->shape->stroke_width, frame, 0.0) * scale, 0.0);
    cfg->cap = 1;
    cfg->join = 1;
    cfg->miter_limit = 4.0;
    double lc = tgs_types_has_f64(paint->shape->line_cap) ? paint->shape->line_cap : 1.0;
    int32_t lci = render_f64_to_i32_local(lc);
    cfg->cap = lci == 2 ? 2 : (lci == 3 ? 3 : 1);
    double lj = tgs_types_has_f64(paint->shape->line_join) ? paint->shape->line_join : 1.0;
    int32_t lji = render_f64_to_i32_local(lj);
    cfg->join = lji == 2 ? 2 : (lji == 3 ? 3 : 1);
    if (tgs_types_has_f64(paint->shape->miter_limit)) cfg->miter_limit = paint->shape->miter_limit;

    double *dash_values = 0;
    size_t dash_len = 0;
    size_t dash_cap = 0;
    double dash_offset = 0.0;
    bool invalid = false;
    for (size_t i = 0; i < paint->shape->dashes_len; i++) {
        const TgsTypesDash *d = &paint->shape->dashes[i];
        double v = tgs_render_prop_num(&d->value, frame, 0.0);
        if (!render_is_finite(v) || v < 0.0) {
            invalid = true;
            break;
        }
        if (json_str_is(d->name, "o")) {
            dash_offset = v * scale;
        } else if (!render_vec_reserve((void **)&dash_values, dash_len, &dash_cap, sizeof(double), dash_len + 1)) {
            invalid = true;
            break;
        } else {
            dash_values[dash_len++] = v * scale;
        }
    }
    *has_pattern = false;
    *dash_out = 0;
    *dash_len_out = 0;
    *dash_offset_out = dash_offset;
    if (invalid || dash_len < 2) {
        if (dash_values) tgs_free(dash_values, dash_cap * sizeof(double));
        return;
    }
    bool no_length = true;
    bool no_gap = true;
    for (size_t i = 0; i + 1 < dash_len; i += 2) {
        if (!vzero(dash_values[i])) no_length = false;
        if (!vzero(dash_values[i + 1])) no_gap = false;
    }
    if (no_length) {
        tgs_free(dash_values, dash_cap * sizeof(double));
        return;
    }
    if (no_gap) {
        tgs_free(dash_values, dash_cap * sizeof(double));
        return;
    }
    *has_pattern = true;
    *dash_out = dash_values;
    *dash_len_out = dash_len;
}

static bool paint_style(const RenderPaintRec *paint, double frame, TgsRastPaintStyle *style)
{
    tgs_gradlut_stops_init(&style->stops);
    const TgsTypesGradient *g = paint->shape->gradient;
    if (g) {
        const double def[2] = {0.0, 0.0};
        double s[2];
        double e[2];
        prop_pair(&g->start_point, frame, def, s);
        prop_pair(&g->end_point, frame, def, e);
        double sx, sy, ex, ey;
        tgs_render_mat_apply(paint->matrix, s[0], s[1], &sx, &sy);
        tgs_render_mat_apply(paint->matrix, e[0], e[1], &ex, &ey);
        gradient_stops(g, frame, paint->alpha, &style->stops);
        if (style->stops.colors_len == 0) return false;
        if (g->gradient_type == TGS_TYPES_GRADIENT_RADIAL) {
            double r = tgs_render_seg_len_rlottie(e[0] - s[0], e[1] - s[1]);
            TgsRenderMat3 m = paint->matrix;
            double det = m.v[0] * m.v[3] - m.v[1] * m.v[2];
            if (render_fabs(det) <= 1e-12) return false;
            TgsRastRadialMap map;
            map.ia = (float)(m.v[3] / det);
            map.ib = (float)(-m.v[1] / det);
            map.ic = (float)(-m.v[2] / det);
            map.id = (float)(m.v[0] / det);
            map.ox = (float)((m.v[2] * m.v[5] - m.v[3] * m.v[4]) / det - s[0]);
            map.oy = (float)((m.v[1] * m.v[4] - m.v[0] * m.v[5]) / det - s[1]);
            map.inv_r = r > 1e-6 ? (float)(1.0 / r) : 0.0f;
            tgs_rast_paint_style_radial(style, map, &style->stops);
            return true;
        }
        tgs_rast_paint_style_linear(style, (float)sx, (float)sy, (float)ex, (float)ey, &style->stops);
        return true;
    }
    tgs_arena *arena = scratch_enter();
    const TgsJsonValue *color = tgs_render_prop_json_ref(arena, paint->shape->color, frame);
    RenderRgba rgba = color_at(color, paint->alpha);
    scratch_leave();
    tgs_rast_paint_style_solid(style, rgba_f(rgba));
    return true;
}

static void draw_paint_impl(TgsRastPixBuf *pixmap, const RenderPaintRec *paint,
                            const RenderCapturedPath *paths, size_t paths_len, double frame,
                            TgsRastBlend blend, TgsRenderPathCmds *scratch);

static void draw_paints_impl(TgsRastPixBuf *pixmap, const RenderPaintRec *paints, size_t paints_len,
                        const RenderCapturedPath *paths, size_t paths_len, double frame,
                        TgsRastBlend blend, TgsRenderPathCmds *scratch)
{
    for (size_t i = paints_len; i-- > 0;) {
        draw_paint_impl(pixmap, &paints[i], paths, paths_len, frame, blend, scratch);
    }
}

static void draw_paints(TgsRastPixBuf *pixmap, const RenderPaintRec *paints, size_t paints_len,
                        const RenderCapturedPath *paths, size_t paths_len, double frame,
                        TgsRastBlend blend, TgsRenderPathCmds *scratch)
{
    g_call_draw_paints++;
    draw_paints_impl(pixmap, paints, paints_len, paths, paths_len, frame, blend, scratch);
}

static void add_paint_item(const TgsRenderPathCmds *cmds, TgsRenderMat3 matrix,
                           TgsRenderPathCmds *scratch, bool *has_bounds, double bounds[4])
{
    if (cmds->len == 0) return;
    double bbox[4];
    if (transform_cmds_ext_into(cmds->items, cmds->len, matrix, scratch, bbox)) {
        if (*has_bounds) {
            bounds[0] = render_min(bounds[0], bbox[0]);
            bounds[1] = render_min(bounds[1], bbox[1]);
            bounds[2] = render_max(bounds[2], bbox[2]);
            bounds[3] = render_max(bounds[3], bbox[3]);
        } else {
            bounds[0] = bbox[0];
            bounds[1] = bbox[1];
            bounds[2] = bbox[2];
            bounds[3] = bbox[3];
            *has_bounds = true;
        }
    }
}

static void draw_paint_impl(TgsRastPixBuf *pixmap, const RenderPaintRec *paint,
                            const RenderCapturedPath *paths, size_t paths_len, double frame,
                            TgsRastBlend blend, TgsRenderPathCmds *scratch)
{
    if (tgs_cov_cache_skip_draw()) return;
    if (tgs_cov_cache_skip_one_now()) return;
    if (g_draw_log_on) {
        RenderStrBuf line = {0};
        sb_push_u64(&line, tgs_cov_cache_cur_draw_index());
        sb_push_str(&line, " ");
        if (g_cur_layer_tag_len) sb_push(&line, g_cur_layer_tag, g_cur_layer_tag_len);
        sb_push_str(&line, " ");
        sb_push_json_str(&line, paint->shape->shape_type);
        sb_push_str(&line, " ");
        sb_push_json_str(&line, paint->shape->name);
        sb_push_str(&line, " a=");
        sb_push_fixed(&line, paint->alpha, 3);
        render_log_push(&g_draw_log, &line);
    }
    tgs_prof_count(TGS_PROF_DRAW, 1);
    bool is_fill = json_str_is(paint->shape->shape_type, "fill") || json_str_is(paint->shape->shape_type, "gradientFill");
    scratch->len = 0;
    bool has_bounds = false;
    double bounds[4] = {0.0, 0.0, 0.0, 0.0};
    size_t end = paint->start + paint->len;
    if (end < paint->start) end = SIZE_MAX;
    if (paint->start <= paths_len) {
        if (end > paths_len) end = paths_len;
        double t0c = tgs_prof_now();
        for (size_t i = paint->start; i < end; i++) {
            add_paint_item(&paths[i].cmds, paths[i].matrix, scratch, &has_bounds, bounds);
        }
        tgs_prof_add(TGS_PROF_PCMD, t0c);
    }
    if (scratch->len == 0) return;
    TgsRastPaintStyle style;
    double t0s = tgs_prof_now();
    bool styled = paint_style(paint, frame, &style);
    tgs_prof_add(TGS_PROF_PSTYLE, t0s);
    if (!styled) {
        tgs_gradlut_stops_free(&style.stops);
        return;
    }
    if (blend == TGS_RAST_BLEND_SRC_OVER && style.kind == TGS_RAST_PAINT_SOLID && style.solid.a <= 0.0f) {
        tgs_gradlut_stops_free(&style.stops);
        return;
    }
    bool even_odd = paint->shape->fill_rule == TGS_TYPES_FILL_EVENODD;
    double w = (double)pixmap->width;
    double h = (double)pixmap->height;
    if (is_fill) {
        if (has_bounds && (bounds[2] <= 0.0 || bounds[3] <= 0.0 || bounds[0] >= w || bounds[1] >= h)) {
            tgs_gradlut_stops_free(&style.stops);
            return;
        }
        double t0f = tgs_prof_now();
        tgs_rast_fill_with(pixmap, scratch->items, scratch->len, even_odd, &style, blend, 1.0);
        tgs_prof_add(TGS_PROF_FILL, t0f);
    } else {
        TgsRenderStrokeCfg cfg;
        bool has_pattern = false;
        double *dash = 0;
        size_t dash_len = 0;
        double dash_offset = 0.0;
        stroke_of(paint, frame, &cfg, &has_pattern, &dash, &dash_len, &dash_offset);
        if (g_draw_log_on) {
            TgsRenderMat3 m = paint->matrix;
            RenderStrBuf line = {0};
            sb_push_str(&line, "stroke w=");
            sb_push_fixed(&line, cfg.width, 4);
            sb_push_str(&line, " scale=");
            sb_push_fixed(&line, tgs_render_mat_scale_of(m), 4);
            sb_push_str(&line, " raw=");
            sb_push_fixed(&line, tgs_render_prop_num(paint->shape->stroke_width, frame, 0.0), 4);
            sb_push_str(&line, " m=[");
            for (int q = 0; q < 6; q++) {
                if (q) sb_push_str(&line, ",");
                sb_push_fixed(&line, m.v[q], 4);
            }
            sb_push_str(&line, "] cmds=");
            sb_push_u64(&line, scratch->len);
            sb_push_str(&line, " cbbox=");
            sb_push_fixed(&line, has_bounds ? bounds[0] : 0.0, 1);
            sb_push_str(&line, ",");
            sb_push_fixed(&line, has_bounds ? bounds[1] : 0.0, 1);
            sb_push_str(&line, "..");
            sb_push_fixed(&line, has_bounds ? bounds[2] : 0.0, 1);
            sb_push_str(&line, ",");
            sb_push_fixed(&line, has_bounds ? bounds[3] : 0.0, 1);
            render_log_push(&g_paint_dbg, &line);
        }
        double pad = render_max(cfg.width * 0.5 * render_max(cfg.miter_limit, 1.0), 0.0) + 1.0;
        if (has_bounds && (bounds[2] + pad <= 0.0 || bounds[3] + pad <= 0.0 || bounds[0] - pad >= w || bounds[1] - pad >= h)) {
            if (dash) tgs_free(dash, dash_len * sizeof(double));
            tgs_gradlut_stops_free(&style.stops);
            return;
        }
        if (!has_pattern) {
            double t0f = tgs_prof_now();
            tgs_rast_stroke(pixmap, scratch->items, scratch->len, cfg.width, cfg.cap, cfg.join, cfg.miter_limit, &style, blend);
            tgs_prof_add(TGS_PROF_STRK, t0f);
        } else {
            TgsRenderPathCmds dashing = {0};
            tgs_render_dasher(scratch->items, scratch->len, dash, dash_len, dash_offset, &dashing);
            if (dashing.len > 0) {
                double t0f = tgs_prof_now();
                tgs_rast_stroke(pixmap, dashing.items, dashing.len, cfg.width, cfg.cap, cfg.join, cfg.miter_limit, &style, blend);
                tgs_prof_add(TGS_PROF_STRK, t0f);
            }
            tgs_render_path_cmds_free(&dashing);
        }
        if (dash) tgs_free(dash, dash_len * sizeof(double));
    }
    tgs_gradlut_stops_free(&style.stops);
}

static void render_repeat_copies(TgsRastPixBuf *pixmap, const RenderRepeatCopyRec *rec, double frame,
                                 TgsRastBlend blend, TgsRenderPathCmds *scratch, RenderGeomCaches *cache)
{
    const TgsTypesShape *r = rec->shape;
    double copies_float = tgs_render_prop_num(r->copies, frame, 0.0);
    if (!render_is_finite(copies_float) || copies_float <= 0.0) return;
    double max_raw = max_property_number(r->copies, 0.0);
    size_t max_copies = 0;
    if (render_is_finite(max_raw) && max_raw > 0.0) {
        max_copies = render_f64_to_usize(render_trunc(max_raw));
        if (max_copies > 10000) max_copies = 10000;
    }
    if (max_copies == 0) return;
    double offset_raw = tgs_render_prop_num(r->copies_offset, frame, 0.0);
    double offset = render_is_finite(offset_raw) ? offset_raw : 0.0;
    const TgsTypesTransform *tr = r->transform;
    double so = tgs_render_prop_num(tr ? tr->start_opacity : 0, frame, 100.0) / 100.0;
    double eo = tgs_render_prop_num(tr ? tr->end_opacity : 0, frame, 100.0) / 100.0;
    int64_t visible = render_f64_to_i64(render_trunc(copies_float));
    size_t count = 0;
    RenderWalkState walk = {0};
    for (size_t i = 0; i < max_copies; i++) {
        if (count >= REPEATER_DRAW_BUDGET) break;
        count++;
        double alpha = rec->alpha * (so + (eo - so) * ((double)i / copies_float));
        if ((int64_t)i >= visible) alpha = 0.0;
        if (alpha <= 0.0) continue;
        TgsRenderMat3 copy_mat = tgs_render_mat_mul(rec->mat, repeater_matrix(tr, frame, (double)i + 1.0 + offset));
        walk_state_clear(&walk);
        walk_shape_group(rec->content, rec->content_len, frame, copy_mat, alpha, &walk, 0, cache);
        for (size_t k = 0; k < walk.repeat_copies_len; k++) {
            render_repeat_copies(pixmap, &walk.repeat_copies[k], frame, blend, scratch, cache);
        }
        draw_paints(pixmap, walk.paints, walk.paints_len, walk.paths, walk.paths_len, frame, blend, scratch);
    }
    walk_state_free(&walk);
}

typedef struct {
    const TgsTypesLayer *key;
    TgsRenderMat3 mat;
} RenderMatEntry;

typedef struct {
    RenderMatEntry *items;
    size_t len;
    size_t cap;
} RenderMatMap;

static void render_mat_map_clear(RenderMatMap *map)
{
    map->len = 0;
}

static void render_mat_map_free(RenderMatMap *map)
{
    if (map->items) tgs_free(map->items, map->cap * sizeof(RenderMatEntry));
    map->items = 0;
    map->len = 0;
    map->cap = 0;
}

static TgsRenderMat3 *render_mat_map_get(RenderMatMap *map, const TgsTypesLayer *key)
{
    for (size_t i = 0; i < map->len; i++) {
        if (map->items[i].key == key) return &map->items[i].mat;
    }
    return 0;
}

static bool render_mat_map_put(RenderMatMap *map, const TgsTypesLayer *key, TgsRenderMat3 mat)
{
    if (!render_vec_reserve((void **)&map->items, map->len, &map->cap, sizeof(RenderMatEntry), map->len + 1)) return false;
    map->items[map->len].key = key;
    map->items[map->len].mat = mat;
    map->len++;
    return true;
}

struct TgsRenderFrameCtx {
    TgsRastPixBuf *pool;
    size_t pool_len;
    size_t pool_cap;
    TgsRenderPathCmds scratch;
    RenderGeomCaches geom;
    RenderMatMap *parent_mats;
    size_t precomp_depth;
    double root_fps;
    double root_frames;
};

TgsRenderFrameCtx *tgs_render_frame_ctx_new(void)
{
    TgsRenderFrameCtx *ctx = (TgsRenderFrameCtx *)tgs_malloc(sizeof(TgsRenderFrameCtx));
    if (!ctx) return 0;
    tgs_memset(ctx, 0, sizeof(*ctx));
    ctx->parent_mats = (RenderMatMap *)tgs_malloc(sizeof(RenderMatMap));
    if (!ctx->parent_mats) {
        tgs_free(ctx, sizeof(TgsRenderFrameCtx));
        return 0;
    }
    tgs_memset(ctx->parent_mats, 0, sizeof(RenderMatMap));
    ctx->root_fps = 30.0;
    ctx->root_frames = 0.0;
    return ctx;
}

void tgs_render_frame_ctx_free(TgsRenderFrameCtx *ctx)
{
    if (!ctx) return;
    for (size_t i = 0; i < ctx->pool_len; i++) tgs_rast_pixbuf_free(&ctx->pool[i]);
    if (ctx->pool) tgs_free(ctx->pool, ctx->pool_cap * sizeof(TgsRastPixBuf));
    tgs_render_path_cmds_free(&ctx->scratch);
    geom_map_free(&ctx->geom.stat);
    geom_map_free(&ctx->geom.anim);
    if (ctx->parent_mats) {
        render_mat_map_free(ctx->parent_mats);
        tgs_free(ctx->parent_mats, sizeof(RenderMatMap));
    }
    tgs_free(ctx, sizeof(TgsRenderFrameCtx));
}

static bool frame_ctx_take(TgsRenderFrameCtx *ctx, uint32_t w, uint32_t h, TgsRastPixBuf *out)
{
    for (size_t i = ctx->pool_len; i-- > 0;) {
        if (ctx->pool[i].width == w && ctx->pool[i].height == h) {
            *out = ctx->pool[i];
            ctx->pool[i] = ctx->pool[ctx->pool_len - 1];
            ctx->pool_len--;
            tgs_rast_pixbuf_clear(out);
            return true;
        }
    }
    return tgs_rast_pixbuf_init(out, w, h);
}

static bool frame_ctx_give(TgsRenderFrameCtx *ctx, TgsRastPixBuf buf)
{
    if (!render_vec_reserve((void **)&ctx->pool, ctx->pool_len, &ctx->pool_cap, sizeof(TgsRastPixBuf), ctx->pool_len + 1)) {
        tgs_rast_pixbuf_free(&buf);
        return false;
    }
    ctx->pool[ctx->pool_len++] = buf;
    return true;
}

void tgs_render_render_shapes(const TgsTypesLayer *shape_layer, double frame, TgsRenderMat3 mat,
                              TgsRastPixBuf *pixmap, TgsRastBlend blend, double seed_alpha,
                              TgsRenderFrameCtx *ctx)
{
    const TgsTypesShape *shapes = shape_layer->shapes;
    size_t shapes_len = shape_layer->shapes_len;
    if (!shapes) return;
    RenderWalkState walk = {0};
    walk_shape_group(shapes, shapes_len, frame, mat, seed_alpha, &walk, 0, &ctx->geom);
    TgsRenderPathCmds scratch = ctx->scratch;
    ctx->scratch.items = 0;
    ctx->scratch.len = 0;
    ctx->scratch.cap = 0;
    if (blend == TGS_RAST_BLEND_SRC_OVER && seed_alpha < 1.0 && walk.paints_len > 1) {
        for (size_t k = 0; k < walk.repeat_copies_len; k++) {
            render_repeat_copies(pixmap, &walk.repeat_copies[k], frame, blend, &scratch, &ctx->geom);
        }
        TgsRastPixBuf buf;
        if (frame_ctx_take(ctx, pixmap->width, pixmap->height, &buf)) {
            draw_paints(&buf, walk.paints, walk.paints_len, walk.paths, walk.paths_len, frame, blend, &scratch);
            tgs_rast_blit(&buf, pixmap, TGS_RAST_BLEND_SRC_OVER, 1.0);
            frame_ctx_give(ctx, buf);
        } else {
            draw_paints(pixmap, walk.paints, walk.paints_len, walk.paths, walk.paths_len, frame, blend, &scratch);
        }
        scratch.len = 0;
        ctx->scratch = scratch;
        walk_state_free(&walk);
        return;
    }
    for (size_t k = 0; k < walk.repeat_copies_len; k++) {
        render_repeat_copies(pixmap, &walk.repeat_copies[k], frame, blend, &scratch, &ctx->geom);
    }
    draw_paints(pixmap, walk.paints, walk.paints_len, walk.paths, walk.paths_len, frame, blend, &scratch);
    scratch.len = 0;
    ctx->scratch = scratch;
    walk_state_free(&walk);
}

static bool layer_visible(const TgsTypesLayer *layer, double frame)
{
    if (tgs_types_has_f64(layer->in_frame) && frame < layer->in_frame) return false;
    if (tgs_types_has_f64(layer->out_frame) && frame > layer->out_frame) return false;
    return true;
}

static const TgsTypesLayer *lookup_layer(const TgsTypesLayer *layers, size_t layers_len, double index)
{
    for (size_t i = 0; i < layers_len; i++) {
        if (layers[i].index == index) return &layers[i];
    }
    return 0;
}

static const TgsTypesLayer *layer_parent(const TgsTypesLayer *layer, const TgsTypesLayer *layers, size_t layers_len)
{
    if (!tgs_types_has_f64(layer->parent_index)) return 0;
    return lookup_layer(layers, layers_len, layer->parent_index);
}

static TgsRenderMat3 layer_combined_matrix(const TgsTypesLayer *layer, double frame,
                                           const TgsTypesLayer *layers, size_t layers_len,
                                           TgsRenderMat3 base, RenderMatMap *cache)
{
    TgsRenderMat3 chain[MAX_PARENT_DEPTH];
    size_t n = 0;
    const TgsTypesLayer *parent = layer_parent(layer, layers, layers_len);
    while (parent) {
        if (n >= MAX_PARENT_DEPTH) break;
        TgsRenderMat3 *cached = render_mat_map_get(cache, parent);
        if (cached) {
            chain[n] = *cached;
        } else {
            TgsRenderMat3 m = tgs_render_mat_from_transform(&parent->transform, frame, false);
            render_mat_map_put(cache, parent, m);
            chain[n] = m;
        }
        n++;
        parent = layer_parent(parent, layers, layers_len);
    }
    TgsRenderMat3 m = base;
    while (n > 0) {
        n--;
        m = tgs_render_mat_mul(m, chain[n]);
    }
    return tgs_render_mat_mul(m, tgs_render_mat_from_transform(&layer->transform, frame, layer->auto_orient == 1.0));
}

TgsRenderMat3 tgs_render_layer_matrix(const TgsTypesLayer *layer, double frame,
                                      const TgsTypesLayer *layers, size_t layers_len,
                                      TgsRenderMat3 base)
{
    RenderMatMap cache = {0};
    TgsRenderMat3 m = layer_combined_matrix(layer, frame, layers, layers_len, base, &cache);
    render_mat_map_free(&cache);
    return m;
}

TgsRenderMat3 tgs_render_composition_matrix(const TgsTypesAnimation *anim, uint32_t w, uint32_t h)
{
    double sx = (double)w / anim->width;
    double sy = (double)h / anim->height;
    double scale = render_min(sx, sy);
    double tx = ((double)w - anim->width * scale) / 2.0;
    double ty = ((double)h - anim->height * scale) / 2.0;
    return tgs_render_mat_mul(tgs_render_mat_translate(tx, ty), tgs_render_mat_scale(scale, scale));
}

static void mask_cmds(const TgsJsonValue *raw, TgsRenderPathCmds *out)
{
    if (!raw || raw->kind == TGS_JSON_NULL || raw->kind == TGS_JSON_STRING) return;
    size_t count = raw->kind == TGS_JSON_ARRAY ? raw->data.array.len : 1;
    for (size_t ei = 0; ei < count; ei++) {
        const TgsJsonValue *ct = raw->kind == TGS_JSON_ARRAY ? raw->data.array.items[ei] : raw;
        if (!ct || ct->kind != TGS_JSON_OBJECT) continue;
        const TgsJsonValue *vv = json_get_key(ct, "v");
        const TgsJsonArray *varr = vv ? tgs_json_as_array(vv) : 0;
        if (!varr || varr->len == 0) continue;
        const TgsJsonValue *iv = json_get_key(ct, "i");
        const TgsJsonValue *ov = json_get_key(ct, "o");
        const TgsJsonArray *iarr = iv ? tgs_json_as_array(iv) : 0;
        const TgsJsonArray *oarr = ov ? tgs_json_as_array(ov) : 0;
        const TgsJsonValue *cv = json_get_key(ct, "c");
        bool closed = cv && cv->kind == TGS_JSON_BOOL ? cv->data.boolean : true;
        RenderVertVec verts = {0};
        bool ok = true;
        for (size_t j = 0; j < varr->len; j++) {
            TgsRenderVert vert;
            vert.v[0] = num_elem_or(varr->items[j], 0, 0.0);
            vert.v[1] = num_elem_or(varr->items[j], 1, 0.0);
            const TgsJsonValue *ii = iarr && j < iarr->len ? iarr->items[j] : 0;
            const TgsJsonValue *oo = oarr && j < oarr->len ? oarr->items[j] : 0;
            vert.i[0] = num_elem_or(ii, 0, 0.0);
            vert.i[1] = num_elem_or(ii, 1, 0.0);
            vert.o[0] = num_elem_or(oo, 0, 0.0);
            vert.o[1] = num_elem_or(oo, 1, 0.0);
            if (!vert_vec_push(&verts, vert)) {
                ok = false;
                break;
            }
        }
        if (ok) tgs_render_verts_to_cmds(verts.items, verts.len, closed, out);
        if (verts.items) tgs_free(verts.items, verts.cap * sizeof(TgsRenderVert));
    }
}

static int hex_digit(int c)
{
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    if (c >= 'A' && c <= 'F') return c - 'A' + 10;
    return -1;
}

static bool ascii_space(char c)
{
    return c == ' ' || c == '\t' || c == '\n' || c == '\r' || c == '\v' || c == '\f';
}

static bool parse_hex_color(TgsJsonStr s, RenderRgba *out)
{
    if (!s.ptr) return false;
    size_t start = 0;
    size_t end = s.len;
    while (start < end && ascii_space(s.ptr[start])) start++;
    while (end > start && ascii_space(s.ptr[end - 1])) end--;
    while (start < end && s.ptr[start] == '#') start++;
    if (end - start != 6) return false;
    uint32_t n = 0;
    for (size_t i = start; i < end; i++) {
        int d = hex_digit((unsigned char)s.ptr[i]);
        if (d < 0) return false;
        n = (n << 4) | (uint32_t)d;
    }
    out->r = (double)((n >> 16) & 0xff) / 255.0;
    out->g = (double)((n >> 8) & 0xff) / 255.0;
    out->b = (double)(n & 0xff) / 255.0;
    out->a = 1.0;
    return true;
}

typedef struct {
    TgsCovCacheKey sig;
    uint32_t w;
    uint32_t h;
    uint64_t used;
    uint8_t *data;
    size_t data_len;
} RenderFrameEntry;

struct TgsRenderInstance {
    const TgsTypesAnimation *anim;
    TgsRenderFrameCtx *ctx;
    int static_flag;
    uint8_t *static_data;
    size_t static_len;
    uint32_t static_w;
    uint32_t static_h;
    const uint8_t *static_dst_ptr;
    size_t static_dst_len;
    int frame_cache;
    TgsFramesigPlan *frame_plan;
    RenderFrameEntry *frame_entries;
    size_t frame_entries_len;
    size_t frame_entries_cap;
    size_t frame_bytes;
    size_t frame_budget;
    uint64_t frame_clock;
    uint32_t frame_hits;
    uint32_t frame_misses;
};

static void render_comp(TgsRenderInstance *inst, TgsRastPixBuf *dst, const TgsTypesLayer *layers,
                        size_t layers_len, double frame, TgsRenderMat3 base, double parent_alpha,
                        uint32_t canvas_w, uint32_t canvas_h);
static void render_layer(TgsRenderInstance *inst, TgsRastPixBuf *dst, const TgsTypesLayer *layer,
                         const TgsTypesLayer *layers, size_t layers_len, double frame, TgsRenderMat3 base,
                         double parent_alpha, uint32_t canvas_w, uint32_t canvas_h);

static const TgsTypesLayer *assets_of(const TgsTypesAnimation *anim, TgsJsonStr ref_id, size_t *out_len)
{
    *out_len = 0;
    if (!anim || !tgs_types_has_str(ref_id)) return 0;
    for (size_t i = anim->assets_len; i-- > 0;) {
        const TgsTypesAsset *a = &anim->assets[i];
        if (tgs_types_has_str(a->id) && a->layers && tgs_json_str_eq(a->id, ref_id)) {
            *out_len = a->layers_len;
            return a->layers;
        }
    }
    return 0;
}

static void render_precomp(TgsRenderInstance *inst, TgsRastPixBuf *dst, const TgsTypesLayer *layer,
                           double frame, TgsRenderMat3 m, double opacity, TgsRastBlend blend,
                           uint32_t canvas_w, uint32_t canvas_h)
{
    size_t children_len = 0;
    const TgsTypesLayer *children = assets_of(inst->anim, layer->ref_id, &children_len);
    if (!children) return;
    TgsRenderFrameCtx *ctx = inst->ctx;
    if (ctx->precomp_depth >= MAX_PRECOMP_RENDER_DEPTH) return;
    double mapped_frame;
    if (layer->time_remap) {
        if (ctx->root_frames > 0.0) {
            double t = tgs_render_prop_num(layer->time_remap, frame, 0.0);
            double v = t * ctx->root_fps;
            if (v < 0.0) v = 0.0;
            if (v > ctx->root_frames) v = ctx->root_frames;
            mapped_frame = render_round(v);
        } else {
            mapped_frame = 0.0;
        }
    } else {
        mapped_frame = frame - (tgs_types_has_f64(layer->start_time) ? layer->start_time : 0.0);
    }
    if (tgs_types_has_f64(layer->stretch)) mapped_frame = render_trunc(mapped_frame / layer->stretch);
    bool complex = children_len > 1;
    bool direct = blend == TGS_RAST_BLEND_SRC_OVER && (veq(opacity, 1.0) || !complex);
    double child_alpha = direct ? opacity : 1.0;
    bool has_clip = tgs_types_has_f64(layer->layer_width) && tgs_types_has_f64(layer->layer_height)
        && layer->layer_width > 0.0 && layer->layer_height > 0.0;
    float clip[4][2];
    if (has_clip) {
        double x, y;
        tgs_render_mat_apply(m, 0.0, 0.0, &x, &y);
        clip[0][0] = (float)x;
        clip[0][1] = (float)y;
        tgs_render_mat_apply(m, layer->layer_width, 0.0, &x, &y);
        clip[1][0] = (float)x;
        clip[1][1] = (float)y;
        tgs_render_mat_apply(m, layer->layer_width, layer->layer_height, &x, &y);
        clip[2][0] = (float)x;
        clip[2][1] = (float)y;
        tgs_render_mat_apply(m, 0.0, layer->layer_height, &x, &y);
        clip[3][0] = (float)x;
        clip[3][1] = (float)y;
    }
    ctx->precomp_depth++;
    if (has_clip) tgs_rast_clip_push(clip);
    if (direct) {
        render_comp(inst, dst, children, children_len, mapped_frame, m, child_alpha, canvas_w, canvas_h);
        if (has_clip) tgs_rast_clip_pop();
        ctx->precomp_depth--;
        return;
    }
    TgsRastPixBuf buf;
    if (frame_ctx_take(ctx, canvas_w, canvas_h, &buf)) {
        render_comp(inst, &buf, children, children_len, mapped_frame, m, 1.0, canvas_w, canvas_h);
        if (has_clip) tgs_rast_clip_pop();
        tgs_rast_blit(&buf, dst, blend, opacity);
        frame_ctx_give(ctx, buf);
    } else if (has_clip) {
        tgs_rast_clip_pop();
    }
    ctx->precomp_depth--;
}

static void render_layer_inner(TgsRenderInstance *inst, TgsRastPixBuf *dst, const TgsTypesLayer *layer,
                               const TgsTypesLayer *layers, size_t layers_len, double frame, TgsRenderMat3 base,
                               double parent_alpha, uint32_t canvas_w, uint32_t canvas_h)
{
    if (!layer_visible(layer, frame)) return;
    TgsRenderFrameCtx *ctx = inst->ctx;
    double tx = tgs_prof_now();
    TgsRenderMat3 m = layer_combined_matrix(layer, frame, layers, layers_len, base, ctx->parent_mats);
    tgs_prof_add(TGS_PROF_XFRM, tx);
    double opacity = parent_alpha * (tgs_render_prop_num(layer->transform.opacity, frame, 100.0) / 100.0);
    if (vzero(opacity)) return;
    if (g_draw_log_on) set_cur_layer_tag(layer);
    switch (layer->layer_type) {
    case TGS_TYPES_LAYER_SHAPE:
        tgs_render_render_shapes(layer, frame, m, dst, TGS_RAST_BLEND_SRC_OVER, opacity, ctx);
        break;
    case TGS_TYPES_LAYER_NULL:
        break;
    case TGS_TYPES_LAYER_TEXT:
    case TGS_TYPES_LAYER_IMAGE:
        break;
    case TGS_TYPES_LAYER_SOLID: {
        double sw = tgs_types_has_f64(layer->solid_width) ? layer->solid_width : 0.0;
        double sh = tgs_types_has_f64(layer->solid_height) ? layer->solid_height : 0.0;
        TgsRenderPathCmds cmds = {0};
        TgsRenderPc pcs[5];
        pcs[0].kind = TGS_RENDER_PC_M;
        pcs[0].v[0] = sw;
        pcs[0].v[1] = 0.0;
        pcs[1].kind = TGS_RENDER_PC_L;
        pcs[1].v[0] = sw;
        pcs[1].v[1] = sh;
        pcs[2].kind = TGS_RENDER_PC_L;
        pcs[2].v[0] = 0.0;
        pcs[2].v[1] = sh;
        pcs[3].kind = TGS_RENDER_PC_L;
        pcs[3].v[0] = 0.0;
        pcs[3].v[1] = 0.0;
        pcs[4].kind = TGS_RENDER_PC_Z;
        for (size_t i = 0; i < 5; i++) tgs_render_path_cmds_push(&cmds, pcs[i]);
        TgsRenderPathCmds transformed = {0};
        transform_cmds(cmds.items, cmds.len, m, &transformed);
        tgs_render_path_cmds_free(&cmds);
        RenderRgba rgba = {0.0, 0.0, 0.0, opacity};
        if (!parse_hex_color(layer->solid_color, &rgba)) rgba.a = opacity;
        TgsRastPaintStyle style;
        tgs_memset(&style, 0, sizeof(style));
        RenderRgba styled = {rgba.r, rgba.g, rgba.b, rgba.a * opacity};
        tgs_rast_paint_style_solid(&style, rgba_f(styled));
        tgs_rast_fill_with(dst, transformed.items, transformed.len, false, &style, TGS_RAST_BLEND_SRC_OVER, 1.0);
        tgs_render_path_cmds_free(&transformed);
        break;
    }
    case TGS_TYPES_LAYER_PRECOMP:
        render_precomp(inst, dst, layer, frame, m, opacity, TGS_RAST_BLEND_SRC_OVER, canvas_w, canvas_h);
        break;
    }
}

typedef struct {
    TgsTypesMaskMode mode;
    bool inverted;
    double alpha;
    TgsRenderPathCmds cmds;
} RenderMaskOp;

static void render_layer_with_masks(TgsRenderInstance *inst, TgsRastPixBuf *dst, const TgsTypesLayer *layer,
                                    const TgsTypesLayer *layers, size_t layers_len, const TgsTypesMask *masks,
                                    size_t masks_len, double frame, TgsRenderMat3 base, double parent_alpha,
                                    uint32_t canvas_w, uint32_t canvas_h)
{
    TgsRenderFrameCtx *ctx = inst->ctx;
    TgsRastPixBuf content;
    if (!frame_ctx_take(ctx, canvas_w, canvas_h, &content)) return;
    render_layer_inner(inst, &content, layer, layers, layers_len, frame, base, parent_alpha, canvas_w, canvas_h);
    double tx = tgs_prof_now();
    TgsRenderMat3 layer_mat = layer_combined_matrix(layer, frame, layers, layers_len, base, ctx->parent_mats);
    tgs_prof_add(TGS_PROF_XFRM, tx);
    if (masks_len == 1) {
        const TgsTypesMask *mk = &masks[0];
        tgs_arena *arena = scratch_enter();
        const TgsJsonValue *raw = tgs_render_prop_json_ref(arena, &mk->path, frame);
        TgsRenderPathCmds cmds = {0};
        mask_cmds(raw, &cmds);
        scratch_leave();
        if (cmds.len > 0) {
            TgsRenderPathCmds transformed = {0};
            transform_cmds(cmds.items, cmds.len, layer_mat, &transformed);
            tgs_render_path_cmds_free(&cmds);
            double alpha = tgs_render_prop_num(&mk->opacity, frame, 100.0) / 100.0;
            alpha = clamp01(alpha);
            TgsRastSpanVec spans = tgs_rast_mask_spans(canvas_w, canvas_h, transformed.items, transformed.len, false);
            tgs_rast_modulate_mask_spans(&content, spans.ptr, spans.len, mk->mode == TGS_TYPES_MASK_SUBTRACT,
                                         mk->inverted, (uint32_t)(alpha * 255.0 + 0.5));
            tgs_rast_span_vec_free(spans);
            tgs_render_path_cmds_free(&transformed);
            tgs_rast_blit(&content, dst, TGS_RAST_BLEND_SRC_OVER, 1.0);
            frame_ctx_give(ctx, content);
            return;
        }
    }
    RenderMaskOp *ops = 0;
    size_t ops_len = 0;
    size_t ops_cap = 0;
    TgsCovCacheHasher128 chain_key;
    tgs_cov_cache_hasher128_init(&chain_key);
    tgs_cov_cache_hasher128_mix(&chain_key, canvas_w);
    tgs_cov_cache_hasher128_mix(&chain_key, canvas_h);
    for (size_t mi = 0; mi < masks_len; mi++) {
        const TgsTypesMask *mk = &masks[mi];
        tgs_arena *arena = scratch_enter();
        const TgsJsonValue *raw = tgs_render_prop_json_ref(arena, &mk->path, frame);
        TgsRenderPathCmds cmds = {0};
        mask_cmds(raw, &cmds);
        scratch_leave();
        if (cmds.len == 0) continue;
        TgsRenderPathCmds transformed = {0};
        transform_cmds(cmds.items, cmds.len, layer_mat, &transformed);
        tgs_render_path_cmds_free(&cmds);
        double alpha = tgs_render_prop_num(&mk->opacity, frame, 100.0) / 100.0;
        alpha = clamp01(alpha);
        TgsCovCacheKey ckey = tgs_rast_cmds_key_for_mask(3, false, canvas_w, canvas_h, transformed.items, transformed.len, 0, 0);
        tgs_cov_cache_hasher128_mix(&chain_key, (uint32_t)mk->mode);
        tgs_cov_cache_hasher128_mix(&chain_key, mk->inverted ? 1u : 0u);
        tgs_cov_cache_hasher128_mix_f64(&chain_key, alpha);
        tgs_cov_cache_hasher128_mix(&chain_key, (uint32_t)(ckey.lo & 0xffffffffu));
        tgs_cov_cache_hasher128_mix(&chain_key, (uint32_t)(ckey.lo >> 32));
        tgs_cov_cache_hasher128_mix(&chain_key, (uint32_t)(ckey.hi & 0xffffffffu));
        tgs_cov_cache_hasher128_mix(&chain_key, (uint32_t)(ckey.hi >> 32));
        if (!render_vec_reserve((void **)&ops, ops_len, &ops_cap, sizeof(RenderMaskOp), ops_len + 1)) {
            tgs_render_path_cmds_free(&transformed);
            break;
        }
        ops[ops_len].mode = mk->mode;
        ops[ops_len].inverted = mk->inverted;
        ops[ops_len].alpha = alpha;
        ops[ops_len].cmds = transformed;
        ops_len++;
    }
    if (ops_len == 0) {
        render_layer_inner(inst, dst, layer, layers, layers_len, frame, base, parent_alpha, canvas_w, canvas_h);
        frame_ctx_give(ctx, content);
        if (ops) tgs_free(ops, ops_cap * sizeof(RenderMaskOp));
        return;
    }
    TgsCovCacheKey chain = tgs_cov_cache_hasher128_finish(&chain_key);
    TgsCovCachePlane *plane = tgs_cov_cache_mask_plane_hit(chain);
    if (plane) {
        tgs_rast_blit_dest_in_u8(tgs_cov_cache_plane_data(plane), tgs_cov_cache_plane_len(plane), &content);
        tgs_cov_cache_plane_release(plane);
        tgs_rast_blit(&content, dst, TGS_RAST_BLEND_SRC_OVER, 1.0);
        frame_ctx_give(ctx, content);
        for (size_t i = 0; i < ops_len; i++) tgs_render_path_cmds_free(&ops[i].cmds);
        tgs_free(ops, ops_cap * sizeof(RenderMaskOp));
        return;
    }
    TgsRastPixBuf mask_buf;
    if (!frame_ctx_take(ctx, canvas_w, canvas_h, &mask_buf)) {
        tgs_rast_blit(&content, dst, TGS_RAST_BLEND_SRC_OVER, 1.0);
        frame_ctx_give(ctx, content);
        for (size_t i = 0; i < ops_len; i++) tgs_render_path_cmds_free(&ops[i].cmds);
        tgs_free(ops, ops_cap * sizeof(RenderMaskOp));
        return;
    }
    bool seeded = false;
    for (size_t i = 0; i < ops_len; i++) {
        const RenderMaskOp *op = &ops[i];
        TgsRastPaintStyle white;
        TgsRastRgbaF wc = {1.0f, 1.0f, 1.0f, 1.0f};
        tgs_memset(&white, 0, sizeof(white));
        if (op->mode == TGS_TYPES_MASK_SUBTRACT) {
            if (!seeded) {
                tgs_rast_pixbuf_fill(&mask_buf, 0xff);
                seeded = true;
            }
            tgs_rast_paint_style_solid(&white, wc);
            tgs_rast_fill_with(&mask_buf, op->cmds.items, op->cmds.len, false, &white, TGS_RAST_BLEND_DEST_OUT, 1.0);
        } else if (op->mode == TGS_TYPES_MASK_INTERSECT) {
            if (op->inverted) {
                if (!seeded) {
                    tgs_rast_pixbuf_fill(&mask_buf, 0xff);
                    seeded = true;
                }
                tgs_rast_paint_style_solid(&white, wc);
                tgs_rast_fill_with(&mask_buf, op->cmds.items, op->cmds.len, false, &white, TGS_RAST_BLEND_DEST_OUT, 1.0);
            } else if (!seeded) {
                wc.a = (float)clamp01(op->alpha);
                tgs_rast_paint_style_solid(&white, wc);
                tgs_rast_fill_with(&mask_buf, op->cmds.items, op->cmds.len, false, &white, TGS_RAST_BLEND_SRC_OVER, 1.0);
                seeded = true;
            } else {
                wc.a = (float)clamp01(op->alpha);
                tgs_rast_paint_style_solid(&white, wc);
                tgs_rast_fill_with(&mask_buf, op->cmds.items, op->cmds.len, false, &white, TGS_RAST_BLEND_DEST_IN, 1.0);
            }
        } else if (op->inverted) {
            if (!seeded) {
                tgs_rast_pixbuf_fill(&mask_buf, 0xff);
                seeded = true;
            }
            tgs_rast_paint_style_solid(&white, wc);
            tgs_rast_fill_with(&mask_buf, op->cmds.items, op->cmds.len, false, &white, TGS_RAST_BLEND_DEST_OUT, 1.0);
        } else {
            wc.a = (float)clamp01(op->alpha);
            tgs_rast_paint_style_solid(&white, wc);
            tgs_rast_fill_with(&mask_buf, op->cmds.items, op->cmds.len, false, &white, TGS_RAST_BLEND_SRC_OVER, 1.0);
            seeded = true;
        }
    }
    if (seeded) {
        tgs_rast_blit(&mask_buf, &content, TGS_RAST_BLEND_DEST_IN, 1.0);
        size_t plane_len = 0;
        uint8_t *alpha = tgs_rast_alpha_plane(&mask_buf, &plane_len);
        if (alpha) {
            TgsCovCachePlane *new_plane = tgs_cov_cache_plane_new(plane_len);
            if (new_plane) {
                tgs_memcpy(tgs_cov_cache_plane_data(new_plane), alpha, plane_len);
                tgs_cov_cache_mask_plane_insert(chain, new_plane);
            }
            tgs_free(alpha, plane_len);
        }
        tgs_rast_blit(&content, dst, TGS_RAST_BLEND_SRC_OVER, 1.0);
    } else {
        render_layer_inner(inst, dst, layer, layers, layers_len, frame, base, parent_alpha, canvas_w, canvas_h);
    }
    frame_ctx_give(ctx, mask_buf);
    frame_ctx_give(ctx, content);
    for (size_t i = 0; i < ops_len; i++) tgs_render_path_cmds_free(&ops[i].cmds);
    tgs_free(ops, ops_cap * sizeof(RenderMaskOp));
}

static void render_layer(TgsRenderInstance *inst, TgsRastPixBuf *dst, const TgsTypesLayer *layer,
                         const TgsTypesLayer *layers, size_t layers_len, double frame, TgsRenderMat3 base,
                         double parent_alpha, uint32_t canvas_w, uint32_t canvas_h)
{
    bool has_masks = layer->layer_type != TGS_TYPES_LAYER_NULL && layer->masks;
    if (has_masks) {
        bool any = false;
        for (size_t i = 0; i < layer->masks_len; i++) {
            if (layer->masks[i].mode != TGS_TYPES_MASK_NONE) {
                any = true;
                break;
            }
        }
        has_masks = any;
    }
    if (has_masks) {
        render_layer_with_masks(inst, dst, layer, layers, layers_len, layer->masks, layer->masks_len, frame,
                                base, parent_alpha, canvas_w, canvas_h);
        return;
    }
    render_layer_inner(inst, dst, layer, layers, layers_len, frame, base, parent_alpha, canvas_w, canvas_h);
}

static void render_matte_pair(TgsRenderInstance *inst, TgsRastPixBuf *dst, size_t matte_i, size_t src_i,
                              const TgsTypesLayer *layers, size_t layers_len, double frame, TgsRenderMat3 base,
                              double parent_alpha, uint32_t canvas_w, uint32_t canvas_h)
{
    TgsRenderFrameCtx *ctx = inst->ctx;
    TgsRastPixBuf src_buf;
    TgsRastPixBuf matte_buf;
    bool has_src = frame_ctx_take(ctx, canvas_w, canvas_h, &src_buf);
    bool has_matte = frame_ctx_take(ctx, canvas_w, canvas_h, &matte_buf);
    if (!has_src || !has_matte) {
        if (has_src) frame_ctx_give(ctx, src_buf);
        if (has_matte) frame_ctx_give(ctx, matte_buf);
        return;
    }
    render_layer(inst, &src_buf, &layers[src_i], layers, layers_len, frame, base, parent_alpha, canvas_w, canvas_h);
    render_layer(inst, &matte_buf, &layers[matte_i], layers, layers_len, frame, base, parent_alpha, canvas_w, canvas_h);
    TgsTypesMatteType matte_type = layers[matte_i].matte_type;
    if (matte_type == TGS_TYPES_MATTE_LUMA || matte_type == TGS_TYPES_MATTE_LUMA_INV) {
        tgs_rast_apply_luma(&src_buf);
    }
    bool cut = matte_type == TGS_TYPES_MATTE_ALPHA || matte_type == TGS_TYPES_MATTE_LUMA;
    tgs_rast_matte_apply(&matte_buf, &src_buf, cut);
    frame_ctx_give(ctx, src_buf);
    tgs_rast_blit(&matte_buf, dst, TGS_RAST_BLEND_SRC_OVER, 1.0);
    frame_ctx_give(ctx, matte_buf);
}

static void render_comp(TgsRenderInstance *inst, TgsRastPixBuf *dst, const TgsTypesLayer *layers,
                        size_t layers_len, double frame, TgsRenderMat3 base, double parent_alpha,
                        uint32_t canvas_w, uint32_t canvas_h)
{
    bool has_matte = false;
    size_t matte_idx = 0;
    for (size_t i = layers_len; i-- > 0;) {
        const TgsTypesLayer *layer = &layers[i];
        if (layer->matte_type != TGS_TYPES_MATTE_NONE) {
            has_matte = true;
            matte_idx = i;
            continue;
        }
        if (!has_matte && layer->matte_target == 1) continue;
        if (!layer_visible(layer, frame)) {
            has_matte = false;
            continue;
        }
        if (has_matte) {
            if (layer_visible(&layers[matte_idx], frame)) {
                render_matte_pair(inst, dst, matte_idx, i, layers, layers_len, frame, base, parent_alpha,
                                  canvas_w, canvas_h);
            }
        } else {
            render_layer(inst, dst, layer, layers, layers_len, frame, base, parent_alpha, canvas_w, canvas_h);
        }
        has_matte = false;
    }
}

static size_t g_live_render_instances;

TgsRenderInstance *tgs_render_instance_new(const TgsTypesAnimation *anim)
{
    if (!anim) return 0;
    TgsRenderInstance *inst = (TgsRenderInstance *)tgs_malloc(sizeof(TgsRenderInstance));
    if (!inst) return 0;
    tgs_memset(inst, 0, sizeof(*inst));
    inst->anim = anim;
    inst->ctx = tgs_render_frame_ctx_new();
    if (!inst->ctx) {
        tgs_free(inst, sizeof(TgsRenderInstance));
        return 0;
    }
    inst->ctx->root_fps = anim->fps;
    double frames = anim->out_frame - anim->in_frame;
    inst->ctx->root_frames = frames > 0.0 ? frames : 0.0;
    inst->static_flag = -1;
    inst->frame_cache = -1;
    g_live_render_instances++;
    return inst;
}

TgsRenderInstance *tgs_render_instance_new_shared(const TgsTypesAnimation *anim)
{
    return tgs_render_instance_new(anim);
}

static void frame_cache_trim(TgsRenderInstance *inst, size_t budget)
{
    while (inst->frame_bytes > budget && inst->frame_entries_len > 0) {
        size_t oldest = 0;
        for (size_t i = 1; i < inst->frame_entries_len; i++) {
            if (inst->frame_entries[i].used < inst->frame_entries[oldest].used) oldest = i;
        }
        RenderFrameEntry *e = &inst->frame_entries[oldest];
        inst->frame_bytes -= e->data_len;
        if (e->data) tgs_free(e->data, e->data_len);
        inst->frame_entries[oldest] = inst->frame_entries[inst->frame_entries_len - 1];
        inst->frame_entries_len--;
    }
}

bool tgs_render_instance_render_frame(TgsRenderInstance *inst, double frame, uint32_t w, uint32_t h,
                                      TgsRastPixBuf *out)
{
    if (!inst || !out) return false;
    if (!tgs_rast_pixbuf_init(out, w, h)) return false;
    tgs_render_instance_render_frame_into(inst, out, frame);
    return true;
}

void tgs_render_instance_render_frame_into(TgsRenderInstance *inst, TgsRastPixBuf *pix, double frame)
{
    if (!inst || !pix || !pix->data || pix->width == 0 || pix->height == 0) return;
    uint32_t w = pix->width;
    uint32_t h = pix->height;
    size_t dst_len = (size_t)w * h * 4;
    if (inst->static_flag < 0) {
        inst->static_flag = (inst->anim->layers_len > 0 && tgs_static_check_is_frame_invariant(inst->anim)) ? 1 : 0;
    }
    bool is_static = inst->static_flag == 1;
    if (is_static && inst->static_data && inst->static_w == w && inst->static_h == h && inst->static_len == dst_len) {
        if (inst->static_dst_ptr != pix->data || inst->static_dst_len != dst_len) {
            tgs_memcpy(pix->data, inst->static_data, dst_len);
            tgs_rast_pixbuf_mark_all(pix);
            inst->static_dst_ptr = pix->data;
            inst->static_dst_len = dst_len;
        }
        return;
    }
    inst->static_dst_ptr = 0;
    inst->static_dst_len = 0;
    if (inst->frame_cache < 0) {
        double tb = tgs_prof_now();
        size_t frame_sz = dst_len;
        size_t cycle = frame_sz > SIZE_MAX / 12 ? SIZE_MAX : frame_sz * 12;
        size_t budget = cycle < FRAME_CACHE_BUDGET ? FRAME_CACHE_BUDGET : (cycle > FRAME_CACHE_MAX ? FRAME_CACHE_MAX : cycle);
        size_t max_props = cycle <= budget ? 1024 : 64;
        TgsFramesigPlan *built = tgs_framesig_plan_build(inst->anim, max_props);
        tgs_prof_add(TGS_PROF_SIGB, tb);
        bool on = cycle <= FRAME_CACHE_MAX && built != 0;
        if (on) {
            inst->frame_plan = built;
        } else if (built) {
            tgs_framesig_plan_free(built);
        }
        inst->frame_budget = budget;
        inst->frame_cache = on ? 1 : 0;
    }
    bool has_sig = false;
    TgsCovCacheKey sig = {0, 0};
    if (inst->frame_cache == 1) {
        double t0 = tgs_prof_now();
        sig = inst->frame_plan ? tgs_framesig_plan_signature(inst->frame_plan, frame) : (TgsCovCacheKey){0, 0};
        tgs_prof_add(TGS_PROF_SIGP, t0);
        has_sig = true;
    }
    if (has_sig) {
        for (size_t i = 0; i < inst->frame_entries_len; i++) {
            RenderFrameEntry *e = &inst->frame_entries[i];
            if (e->sig.hi == sig.hi && e->sig.lo == sig.lo && e->w == w && e->h == h && e->data_len == dst_len) {
                inst->frame_clock++;
                e->used = inst->frame_clock;
                tgs_memcpy(pix->data, e->data, dst_len);
                tgs_rast_pixbuf_mark_all(pix);
                inst->frame_hits++;
                tgs_prof_count(TGS_PROF_SIGHIT, 1);
                return;
            }
        }
    }
    tgs_cov_cache_frame_tick(w, h);
    tgs_rast_pixbuf_fill(pix, 0);
    render_mat_map_clear(inst->ctx->parent_mats);
    TgsRenderMat3 base = tgs_render_composition_matrix(inst->anim, w, h);
    render_comp(inst, pix, inst->anim->layers, inst->anim->layers_len, frame, base, 1.0, w, h);
    if (has_sig) {
        size_t live = g_live_render_instances ? g_live_render_instances : 1;
        size_t shared = FRAME_CACHE_SHARED / live;
        if (shared < FRAME_CACHE_MIN) shared = FRAME_CACHE_MIN;
        size_t budget = inst->frame_budget < shared ? inst->frame_budget : shared;
        frame_cache_trim(inst, budget > dst_len ? budget - dst_len : 0);
        if (dst_len <= budget) {
            inst->frame_clock++;
            if (render_vec_reserve((void **)&inst->frame_entries, inst->frame_entries_len,
                                   &inst->frame_entries_cap, sizeof(RenderFrameEntry),
                                   inst->frame_entries_len + 1)) {
                uint8_t *copy = (uint8_t *)tgs_malloc(dst_len);
                if (copy) {
                    tgs_memcpy(copy, pix->data, dst_len);
                    RenderFrameEntry *e = &inst->frame_entries[inst->frame_entries_len++];
                    e->sig = sig;
                    e->w = w;
                    e->h = h;
                    e->used = inst->frame_clock;
                    e->data = copy;
                    e->data_len = dst_len;
                    inst->frame_bytes += dst_len;
                }
            }
        }
        inst->frame_misses++;
        if (inst->frame_misses >= 32 && (uint64_t)inst->frame_hits * 8 < (uint64_t)inst->frame_misses) {
            inst->frame_cache = 0;
            if (inst->frame_plan) {
                tgs_framesig_plan_free(inst->frame_plan);
                inst->frame_plan = 0;
            }
            for (size_t i = 0; i < inst->frame_entries_len; i++) {
                if (inst->frame_entries[i].data) tgs_free(inst->frame_entries[i].data, inst->frame_entries[i].data_len);
            }
            inst->frame_entries_len = 0;
            inst->frame_bytes = 0;
        }
    }
    if (is_static) {
        if (inst->static_data && inst->static_len != dst_len) {
            tgs_free(inst->static_data, inst->static_len);
            inst->static_data = 0;
        }
        if (!inst->static_data) inst->static_data = (uint8_t *)tgs_malloc(dst_len);
        if (inst->static_data) {
            tgs_memcpy(inst->static_data, pix->data, dst_len);
            inst->static_len = dst_len;
            inst->static_w = w;
            inst->static_h = h;
            inst->static_dst_ptr = pix->data;
            inst->static_dst_len = dst_len;
        }
    }
}

void tgs_render_instance_free(TgsRenderInstance *inst)
{
    if (!inst) return;
    if (g_live_render_instances > 0) g_live_render_instances--;
    if (inst->ctx) tgs_render_frame_ctx_free(inst->ctx);
    if (inst->static_data) tgs_free(inst->static_data, inst->static_len);
    if (inst->frame_plan) tgs_framesig_plan_free(inst->frame_plan);
    for (size_t i = 0; i < inst->frame_entries_len; i++) {
        if (inst->frame_entries[i].data) tgs_free(inst->frame_entries[i].data, inst->frame_entries[i].data_len);
    }
    if (inst->frame_entries) tgs_free(inst->frame_entries, inst->frame_entries_cap * sizeof(RenderFrameEntry));
    tgs_free(inst, sizeof(TgsRenderInstance));
}

const TgsTypesAnimation *tgs_render_instance_animation(const TgsRenderInstance *inst)
{
    return inst ? inst->anim : 0;
}

static const char *layer_type_name(TgsTypesLayerType t)
{
    switch (t) {
    case TGS_TYPES_LAYER_PRECOMP: return "Precomp";
    case TGS_TYPES_LAYER_SOLID: return "Solid";
    case TGS_TYPES_LAYER_IMAGE: return "Image";
    case TGS_TYPES_LAYER_NULL: return "Null";
    case TGS_TYPES_LAYER_SHAPE: return "Shape";
    case TGS_TYPES_LAYER_TEXT: return "Text";
    }
    return "?";
}

static const char *matte_name(TgsTypesMatteType t)
{
    switch (t) {
    case TGS_TYPES_MATTE_NONE: return "None";
    case TGS_TYPES_MATTE_ALPHA: return "Alpha";
    case TGS_TYPES_MATTE_ALPHA_INV: return "AlphaInv";
    case TGS_TYPES_MATTE_LUMA: return "Luma";
    case TGS_TYPES_MATTE_LUMA_INV: return "LumaInv";
    }
    return "?";
}

static void dbg_opt_f64(RenderStrBuf *b, double v)
{
    if (tgs_types_has_f64(v)) sb_push_fixed(b, v, 4);
    else sb_push_str(b, "-");
}

static void dbg_opt_enum(RenderStrBuf *b, bool has, const char *name)
{
    if (!has) {
        sb_push_str(b, "-");
        return;
    }
    sb_push_str(b, name);
}

static void dbg_pad(RenderStrBuf *b, size_t depth)
{
    for (size_t i = 0; i < depth; i++) sb_push_str(b, "  ");
}

static void dbg_shape(const TgsTypesShape *s, size_t depth, double frame, RenderStrBuf *b)
{
    dbg_pad(b, depth);
    sb_push_str(b, "shape ");
    sb_push_json_str(b, s->shape_type);
    sb_push_str(b, " name=");
    sb_push_json_str(b, s->name);
    if (json_str_is(s->shape_type, "trim")) {
        sb_push_str(b, " s=");
        sb_push_fixed(b, tgs_render_prop_num(s->start, frame, 0.0), 2);
        sb_push_str(b, " e=");
        sb_push_fixed(b, tgs_render_prop_num(s->end, frame, 100.0), 2);
        sb_push_str(b, " o=");
        sb_push_fixed(b, tgs_render_prop_num(s->offset, frame, 0.0), 2);
        sb_push_str(b, " mode=");
        sb_push_i64(b, (int64_t)s->trim_mode);
    } else if (json_str_is(s->shape_type, "stroke") || json_str_is(s->shape_type, "gradientStroke")) {
        sb_push_str(b, " op=");
        sb_push_fixed(b, tgs_render_prop_num(s->opacity, frame, 100.0), 2);
        sb_push_str(b, " w=");
        sb_push_fixed(b, tgs_render_prop_num(s->stroke_width, frame, 0.0), 2);
        sb_push_str(b, " cap=");
        sb_push_i64(b, (int64_t)s->line_cap);
        sb_push_str(b, " join=");
        sb_push_i64(b, (int64_t)s->line_join);
        sb_push_str(b, " ml=");
        if (tgs_types_has_f64(s->miter_limit)) sb_push_fixed(b, s->miter_limit, 2);
        else sb_push_str(b, "-");
        sb_push_str(b, " dash=");
        if (s->dashes_len == 0) {
            sb_push_str(b, "-");
        } else {
            sb_push_str(b, "[");
            for (size_t i = 0; i < s->dashes_len; i++) {
                if (i) sb_push_str(b, ",");
                double v = tgs_render_prop_num(&s->dashes[i].value, frame, 0.0) * 100.0;
                sb_push_fixed(b, render_round(v) / 100.0, 2);
            }
            sb_push_str(b, "]");
        }
    } else if (json_str_is(s->shape_type, "path")) {
        TgsRenderPathCmds cmds = {0};
        tgs_render_shape_cmds(s, frame, &cmds);
        double x0 = 1.7976931348623157e308;
        double y0 = x0;
        double x1 = -x0;
        double y1 = -x0;
        size_t n = 0;
        for (size_t i = 0; i < cmds.len; i++) {
            const TgsRenderPc *pc = &cmds.items[i];
            size_t pts = pc->kind == TGS_RENDER_PC_C ? 3 : (pc->kind == TGS_RENDER_PC_Z ? 0 : 1);
            for (size_t k = 0; k < pts; k++) {
                double qx = pc->v[k * 2];
                double qy = pc->v[k * 2 + 1];
                n++;
                if (qx < x0) x0 = qx;
                if (qy < y0) y0 = qy;
                if (qx > x1) x1 = qx;
                if (qy > y1) y1 = qy;
            }
        }
        tgs_render_path_cmds_free(&cmds);
        sb_push_str(b, " op=");
        sb_push_fixed(b, tgs_render_prop_num(s->opacity, frame, 100.0), 2);
        sb_push_str(b, " n=");
        sb_push_u64(b, n);
        sb_push_str(b, " bbox=");
        sb_push_fixed(b, x0, 1);
        sb_push_str(b, ",");
        sb_push_fixed(b, y0, 1);
        sb_push_str(b, "..");
        sb_push_fixed(b, x1, 1);
        sb_push_str(b, ",");
        sb_push_fixed(b, y1, 1);
        sb_push_str(b, " anim=");
        sb_push_i64(b, s->verts_fast && s->verts_fast->animated ? 1 : 0);
        sb_push_str(b, " edv=");
        double diff = 0.0;
        size_t en = s->vertices ? tgs_keyframes_end_value_diff(s->vertices, &diff) : 0;
        sb_push_u64(b, en);
        sb_push_str(b, "/");
        sb_push_fixed(b, diff, 3);
        sb_push_str(b, " kf=");
        const TgsTypesPropertyData *vd = s->vertices ? tgs_types_prop(s->vertices) : 0;
        if (vd && vd->keyframes) {
            for (size_t i = 0; i < vd->keyframes_len; i++) {
                const TgsTypesKeyframe *kf = &vd->keyframes[i];
                if (i) sb_push_str(b, ",");
                sb_push_fixed(b, kf->t, 1);
                sb_push_str(b, "/");
                if (tgs_types_has_f64(kf->end_frame)) sb_push_fixed(b, kf->end_frame, 1);
                else sb_push_str(b, "-");
                sb_push_str(b, "/");
                sb_push_str(b, kf->has_o || kf->has_i ? "e" : "-");
                sb_push_str(b, "/");
                sb_push_str(b, kf->hold ? "h" : "-");
            }
        }
    } else if (json_str_is(s->shape_type, "transform")) {
        const double def_pos[2] = {0.0, 0.0};
        const double def_scale[2] = {100.0, 100.0};
        double anc[2];
        double pos[2];
        double sc[2];
        prop_pair(s->anchor, frame, def_pos, anc);
        prop_pair(s->position, frame, def_pos, pos);
        prop_pair(s->scale, frame, def_scale, sc);
        sb_push_str(b, " op=");
        sb_push_fixed(b, tgs_render_prop_num(s->opacity, frame, 100.0), 2);
        sb_push_str(b, " anc=");
        sb_push_fixed(b, anc[0], 3);
        sb_push_str(b, ",");
        sb_push_fixed(b, anc[1], 3);
        sb_push_str(b, " pos=");
        sb_push_fixed(b, pos[0], 3);
        sb_push_str(b, ",");
        sb_push_fixed(b, pos[1], 3);
        sb_push_str(b, " sc=");
        sb_push_fixed(b, sc[0], 3);
        sb_push_str(b, ",");
        sb_push_fixed(b, sc[1], 3);
        sb_push_str(b, " rot=");
        sb_push_fixed(b, tgs_render_prop_num(s->rotation, frame, 0.0), 3);
    } else {
        sb_push_str(b, " op=");
        sb_push_fixed(b, tgs_render_prop_num(s->opacity, frame, 100.0), 2);
    }
    sb_push_str(b, "\n");
    for (size_t i = 0; i < s->children_len; i++) dbg_shape(&s->children[i], depth + 1, frame, b);
}

static void dbg_layer(const TgsTypesLayer *l, double frame, RenderStrBuf *b)
{
    sb_push_str(b, "layer idx=");
    dbg_opt_f64(b, l->index);
    sb_push_str(b, " ty=");
    sb_push_str(b, layer_type_name(l->layer_type));
    sb_push_str(b, " name=");
    sb_push_json_str(b, l->name);
    sb_push_str(b, " in=");
    dbg_opt_f64(b, l->in_frame);
    sb_push_str(b, " out=");
    dbg_opt_f64(b, l->out_frame);
    sb_push_str(b, " st=");
    dbg_opt_f64(b, l->start_time);
    sb_push_str(b, " stretch=");
    dbg_opt_f64(b, l->stretch);
    sb_push_str(b, " hidden=");
    sb_push_i64(b, l->hidden == 1 ? 1 : 0);
    sb_push_str(b, " matte=");
    dbg_opt_enum(b, l->matte_type != TGS_TYPES_MATTE_NONE, matte_name(l->matte_type));
    sb_push_str(b, " mt=");
    if (l->matte_target < 0) sb_push_str(b, "-");
    else sb_push_str(b, l->matte_target ? "true" : "false");
    sb_push_str(b, " masks=");
    sb_push_u64(b, l->masks_len);
    sb_push_str(b, " op=");
    sb_push_fixed(b, tgs_render_prop_num(l->transform.opacity, frame, 100.0), 2);
    sb_push_str(b, " ao=");
    dbg_opt_f64(b, l->auto_orient);
    sb_push_str(b, "\n");
    const double def_pos[2] = {0.0, 0.0};
    const double def_scale[2] = {100.0, 100.0};
    double anc[2];
    double pos[2];
    double sc[2];
    prop_pair(l->transform.anchor, frame, def_pos, anc);
    prop_pair(l->transform.position, frame, def_pos, pos);
    prop_pair(l->transform.scale, frame, def_scale, sc);
    sb_push_str(b, "  xf parent=");
    dbg_opt_f64(b, l->parent_index);
    sb_push_str(b, " anc=");
    sb_push_fixed(b, anc[0], 3);
    sb_push_str(b, ",");
    sb_push_fixed(b, anc[1], 3);
    sb_push_str(b, " pos=");
    sb_push_fixed(b, pos[0], 3);
    sb_push_str(b, ",");
    sb_push_fixed(b, pos[1], 3);
    sb_push_str(b, " sc=");
    sb_push_fixed(b, sc[0], 3);
    sb_push_str(b, ",");
    sb_push_fixed(b, sc[1], 3);
    sb_push_str(b, " rot=");
    sb_push_fixed(b, tgs_render_prop_num(l->transform.rotation, frame, 0.0), 3);
    sb_push_str(b, " sk=");
    sb_push_fixed(b, tgs_render_prop_num(l->transform.skew, frame, 0.0), 3);
    sb_push_str(b, " sa=");
    sb_push_fixed(b, tgs_render_prop_num(l->transform.skew_axis, frame, 0.0), 3);
    sb_push_str(b, "\n");
    for (size_t i = 0; i < l->shapes_len; i++) dbg_shape(&l->shapes[i], 1, frame, b);
}

size_t tgs_render_debug_layers(const TgsTypesAnimation *anim, double frame, char *out, size_t cap)
{
    RenderStrBuf b = {0};
    for (size_t i = 0; i < anim->layers_len; i++) dbg_layer(&anim->layers[i], frame, &b);
    for (size_t i = 0; i < anim->assets_len; i++) {
        const TgsTypesAsset *a = &anim->assets[i];
        sb_push_str(&b, "asset ");
        sb_push_json_str(&b, a->id);
        sb_push_str(&b, "\n");
        for (size_t k = 0; k < a->layers_len; k++) dbg_layer(&a->layers[k], frame, &b);
    }
    size_t n = b.len;
    if (out && cap) {
        size_t copy = n < cap - 1 ? n : cap - 1;
        tgs_memcpy(out, b.ptr, copy);
        out[copy] = 0;
    }
    if (b.ptr) tgs_free(b.ptr, b.cap);
    return n;
}
