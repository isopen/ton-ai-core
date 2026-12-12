#include "tgs_keyframes.h"
#include "tgs_bezier.h"
#include "tgs_easing.h"
#include "tgs_jsutil.h"
#include "tgs_keypath.h"

static TgsJsonValue kf_static_null = {TGS_JSON_NULL, {false}};

static TgsJsonStr kf_key_t(void) { return tgs_json_str("t", 1); }
static TgsJsonStr kf_key_s(void) { return tgs_json_str("s", 1); }
static TgsJsonStr kf_key_e(void) { return tgs_json_str("e", 1); }
static TgsJsonStr kf_key_h(void) { return tgs_json_str("h", 1); }
static TgsJsonStr kf_key_n(void) { return tgs_json_str("n", 1); }
static TgsJsonStr kf_key_o(void) { return tgs_json_str("o", 1); }
static TgsJsonStr kf_key_i(void) { return tgs_json_str("i", 1); }
static TgsJsonStr kf_key_to(void) { return tgs_json_str("to", 2); }
static TgsJsonStr kf_key_ti(void) { return tgs_json_str("ti", 2); }
static TgsJsonStr kf_key_k(void) { return tgs_json_str("k", 1); }
static TgsJsonStr kf_key_x(void) { return tgs_json_str("x", 1); }
static TgsJsonStr kf_key_y(void) { return tgs_json_str("y", 1); }
static TgsJsonStr kf_key_v(void) { return tgs_json_str("v", 1); }
static TgsJsonStr kf_key_c(void) { return tgs_json_str("c", 1); }

static double kf_nan(void)
{
    return TGS_TYPES_NO_F64;
}

static bool kf_has(double v)
{
    return v == v;
}

static bool kf_is_finite(double v)
{
    return __builtin_isfinite(v);
}

static double kf_max(double a, double b)
{
    return a > b ? a : b;
}

static double kf_abs(double v)
{
    return v < 0.0 ? -v : v;
}

static double kf_clamp01(double v)
{
    if (v < 0.0) return 0.0;
    if (v > 1.0) return 1.0;
    return v;
}

static TgsJsonValue *kf_null(tgs_arena *arena)
{
    if (!arena) return &kf_static_null;
    TgsJsonValue *v = tgs_json_value_null(arena);
    return v ? v : &kf_static_null;
}

static const TgsJsonValue *kf_value_or_null(const TgsJsonValue *v)
{
    return v ? v : &kf_static_null;
}

TgsJsonValue *tgs_keyframes_clone(tgs_arena *arena, const TgsJsonValue *v)
{
    if (!v) return 0;
    switch (v->kind) {
    case TGS_JSON_NULL:
        return tgs_json_value_null(arena);
    case TGS_JSON_BOOL:
        return tgs_json_value_bool(arena, v->data.boolean);
    case TGS_JSON_NUMBER:
        return tgs_json_value_number(arena, v->data.number);
    case TGS_JSON_STRING:
        return tgs_json_value_string(arena, v->data.string);
    case TGS_JSON_NUMS:
        return tgs_json_value_nums(arena, v->data.nums);
    case TGS_JSON_ARRAY: {
        TgsJsonValue *out = tgs_json_value_array(arena);
        if (!out) return 0;
        for (size_t i = 0; i < v->data.array.len; i++) {
            TgsJsonValue *item = tgs_keyframes_clone(arena, v->data.array.items[i]);
            if (!item || !tgs_json_array_push(arena, &out->data.array, item)) return 0;
        }
        return out;
    }
    case TGS_JSON_OBJECT: {
        TgsJsonValue *out = tgs_json_value_object(arena);
        if (!out) return 0;
        for (size_t i = 0; i < v->data.object.len; i++) {
            const TgsJsonEntry *entry = &v->data.object.entries[i];
            TgsJsonValue *item = tgs_keyframes_clone(arena, entry->value);
            if (!item || !tgs_json_map_insert(arena, &out->data.object, entry->key, item)) return 0;
        }
        return out;
    }
    }
    return 0;
}

static double kf_at_f64(const TgsJsonValue *v, size_t i)
{
    if (!v) return kf_nan();
    if (v->kind == TGS_JSON_NUMS) {
        double out = 0.0;
        return tgs_json_nums_get(&v->data.nums, i, &out) ? out : kf_nan();
    }
    if (v->kind == TGS_JSON_ARRAY) {
        if (i >= v->data.array.len) return kf_nan();
        return tgs_jsutil_number(v->data.array.items[i]);
    }
    return kf_nan();
}

static double kf_num_or_zero(double v)
{
    return kf_is_finite(v) ? v : 0.0;
}

static bool kf_val_num(const TgsJsonValue *v, double *out)
{
    if (!v) return false;
    if (v->kind == TGS_JSON_NUMBER) {
        if (out) *out = v->data.number;
        return true;
    }
    if (v->kind == TGS_JSON_NUMS) {
        double x = 0.0;
        if (!tgs_json_nums_first(&v->data.nums, &x)) x = 0.0;
        if (out) *out = x;
        return true;
    }
    if (v->kind == TGS_JSON_ARRAY) {
        if (v->data.array.len == 0) {
            if (out) *out = 0.0;
            return true;
        }
        if (v->data.array.items[0]->kind == TGS_JSON_NUMBER) {
            if (out) *out = v->data.array.items[0]->data.number;
            return true;
        }
        return false;
    }
    return false;
}

static bool kf_key_time(const TgsJsonValue *raw, double *out)
{
    const TgsJsonValue *t = tgs_json_get(raw, kf_key_t());
    if (t && tgs_json_is_array(t)) {
        double n = 0.0;
        if (!tgs_json_arr_first_num(t, &n)) return false;
        if (out) *out = n;
        return true;
    }
    if (t && t->kind == TGS_JSON_NUMBER) {
        if (out) *out = t->data.number;
        return true;
    }
    return false;
}

static double kf_key_time_of(const TgsJsonValue *raw)
{
    double t = 0.0;
    if (kf_key_time(raw, &t)) return t;
    return 1.0 / 0.0;
}

static bool kf_first_f64(const TgsJsonValue *v, double *out)
{
    if (!v) return false;
    switch (v->kind) {
    case TGS_JSON_NUMBER:
        if (out) *out = v->data.number;
        return true;
    case TGS_JSON_NUMS:
        return tgs_json_nums_first(&v->data.nums, out);
    case TGS_JSON_ARRAY:
        if (v->data.array.len == 0) return false;
        if (out) *out = tgs_jsutil_number(v->data.array.items[0]);
        return true;
    case TGS_JSON_STRING:
    case TGS_JSON_BOOL:
        if (out) *out = tgs_jsutil_number(v);
        return true;
    default:
        return false;
    }
}

static bool kf_bezier_def(const TgsJsonValue *v, TgsEasingBezierDef *out)
{
    if (!v || !tgs_json_is_object(v)) return false;
    out->has_x = false;
    out->has_y = false;
    out->x = 0.0;
    out->y = 0.0;
    double n = 0.0;
    if (kf_first_f64(tgs_json_get(v, kf_key_x()), &n)) {
        out->has_x = true;
        out->x = n;
    }
    if (kf_first_f64(tgs_json_get(v, kf_key_y()), &n)) {
        out->has_y = true;
        out->y = n;
    }
    return true;
}

static bool kf_is_keyframe(const TgsJsonValue *raw)
{
    double t = 0.0;
    return tgs_json_is_object(raw) && kf_key_time(raw, &t) && tgs_json_get(raw, kf_key_s()) != 0;
}

static bool kf_array_has_keyframe(const TgsJsonValue *arr)
{
    for (size_t i = 0; i < arr->data.array.len; i++) {
        if (kf_is_keyframe(arr->data.array.items[i])) return true;
    }
    return false;
}

typedef struct {
    const TgsJsonValue *raw;
    double t;
} KfOrdered;

static bool kf_build_keyframes(tgs_arena *arena, const TgsJsonArray *items, TgsTypesKeyframe **out,
                               size_t *out_len)
{
    *out = 0;
    *out_len = 0;
    if (!items || items->len == 0) return true;
    KfOrdered *ordered = (KfOrdered *)tgs_arena_alloc(arena, items->len * sizeof(KfOrdered), 8);
    if (!ordered) return false;
    for (size_t i = 0; i < items->len; i++) {
        ordered[i].raw = items->items[i];
        ordered[i].t = kf_key_time_of(items->items[i]);
    }
    for (size_t i = 1; i < items->len; i++) {
        KfOrdered key = ordered[i];
        size_t j = i;
        while (j > 0 && ordered[j - 1].t > key.t) {
            ordered[j] = ordered[j - 1];
            j--;
        }
        ordered[j] = key;
    }
    TgsTypesKeyframe *kfs = (TgsTypesKeyframe *)tgs_arena_zalloc(arena, items->len * sizeof(TgsTypesKeyframe), 8);
    if (!kfs) return false;
    size_t count = 0;
    for (size_t i = 0; i < items->len; i++) {
        const TgsJsonValue *raw = ordered[i].raw;
        if (!tgs_json_is_object(raw)) continue;
        double t = 0.0;
        if (!kf_key_time(raw, &t)) continue;
        const TgsJsonValue *s_val = tgs_json_get(raw, kf_key_s());
        if (count > 0) kfs[count - 1].end_frame = t;
        if (!s_val) continue;
        TgsTypesKeyframe *kf = &kfs[count];
        kf->t = t;
        kf->s = (TgsJsonValue *)tgs_jsutil_unwrap_value_owned(s_val);
        kf->end_frame = t;
        const TgsJsonValue *h_val = tgs_json_get(raw, kf_key_h());
        kf->hold = h_val && h_val->kind == TGS_JSON_NUMBER && h_val->data.number == 1.0;
        const TgsJsonValue *e_val = tgs_json_get(raw, kf_key_e());
        kf->e = e_val ? (TgsJsonValue *)tgs_jsutil_unwrap_value_owned(e_val) : 0;
        if (!tgs_jsutil_f64_vec(arena, tgs_json_get(raw, kf_key_to()), &kf->to, &kf->to_len)) {
            kf->to = 0;
            kf->to_len = 0;
        }
        if (!tgs_jsutil_f64_vec(arena, tgs_json_get(raw, kf_key_ti()), &kf->ti, &kf->ti_len)) {
            kf->ti = 0;
            kf->ti_len = 0;
        }
        kf->h = h_val && !tgs_json_is_null(h_val) ? (TgsJsonValue *)h_val : 0;
        const TgsJsonValue *n_val = tgs_json_get(raw, kf_key_n());
        kf->n = n_val && !tgs_json_is_null(n_val) ? (TgsJsonValue *)n_val : 0;
        bool has_o = kf_bezier_def(tgs_json_get(raw, kf_key_o()), &kf->o);
        bool has_i = kf_bezier_def(tgs_json_get(raw, kf_key_i()), &kf->i);
        kf->has_o = has_o;
        kf->has_i = has_i;
        if (tgs_easing_build_easing(has_o ? &kf->o : 0, has_i ? &kf->i : 0, &kf->easing)) {
            kf->has_easing = true;
            TgsEasingCubicBezier *curve = (TgsEasingCubicBezier *)tgs_arena_alloc(arena, sizeof(TgsEasingCubicBezier), 8);
            if (curve) {
                *curve = tgs_easing_cubic_bezier_from_easing(kf->easing);
                kf->easing_curve = curve;
            }
        }
        count++;
    }
    *out = kfs;
    *out_len = count;
    return true;
}

static TgsTypesProperty kf_make_property(tgs_arena *arena, bool animated, TgsJsonValue *value)
{
    TgsTypesProperty prop = {0};
    if (!arena) return prop;
    TgsTypesPropertyData *data = (TgsTypesPropertyData *)tgs_arena_zalloc(arena, sizeof(TgsTypesPropertyData), 8);
    if (!data) return prop;
    data->animated = animated;
    data->value = value;
    prop.data = data;
    return prop;
}

TgsTypesProperty tgs_keyframes_property_from_k(tgs_arena *arena, const TgsJsonValue *k)
{
    if (k && k->kind == TGS_JSON_ARRAY && kf_array_has_keyframe(k)) {
        TgsTypesKeyframe *kfs = 0;
        size_t len = 0;
        if (kf_build_keyframes(arena, &k->data.array, &kfs, &len) && len > 0) {
            TgsTypesProperty prop = kf_make_property(arena, true, kfs[0].s);
            if (prop.data) {
                prop.data->keyframes = kfs;
                prop.data->keyframes_len = len;
            }
            return prop;
        }
    }
    return kf_make_property(arena, false, k ? (TgsJsonValue *)k : kf_null(arena));
}

TgsTypesProperty tgs_keyframes_parse_value(tgs_arena *arena, const TgsJsonValue *v)
{
    if (!v) return kf_make_property(arena, false, kf_null(arena));
    if (!tgs_json_is_object(v)) return kf_make_property(arena, false, (TgsJsonValue *)v);
    TgsTypesProperty prop = tgs_keyframes_property_from_k(arena, tgs_json_get(v, kf_key_k()));
    const TgsJsonValue *xv = tgs_json_get(v, kf_key_x());
    if (tgs_jsutil_truthy(xv) && tgs_jsutil_is_object(xv)) {
        TgsTypesProperty *x = tgs_types_prop_new(arena);
        if (x) {
            *x = tgs_keyframes_parse_value(arena, xv);
            if (prop.data) prop.data->x = x;
        }
    }
    const TgsJsonValue *yv = tgs_json_get(v, kf_key_y());
    if (tgs_jsutil_truthy(yv) && tgs_jsutil_is_object(yv)) {
        TgsTypesProperty *y = tgs_types_prop_new(arena);
        if (y) {
            *y = tgs_keyframes_parse_value(arena, yv);
            if (prop.data) prop.data->y = y;
        }
    }
    return prop;
}

double tgs_keyframes_lerp_number(double a, double b, double t)
{
    return a + (b - a) * t;
}

static double kf_end_frame(const TgsTypesKeyframe *kf, const TgsTypesKeyframe *next)
{
    if (kf_has(kf->end_frame)) return kf->end_frame;
    if (next) return next->t;
    return kf->t;
}

static bool kf_hold(const TgsTypesKeyframe *kf)
{
    if (kf->hold) return true;
    return kf->h && kf->h->kind == TGS_JSON_NUMBER && kf->h->data.number == 1.0;
}

static const TgsJsonValue *kf_end_value(const TgsTypesKeyframe *kf, const TgsTypesKeyframe *next)
{
    if (kf->e && next && next->e) return kf->e;
    if (next) return next->s;
    return kf->e ? kf->e : kf->s;
}

static double kf_ease(const TgsTypesKeyframe *kf, double progress)
{
    if (kf->easing_curve) {
        return tgs_easing_cubic_bezier_value(kf->easing_curve, progress);
    }
    if (kf->has_o || kf->has_i) {
        TgsEasingCubicBezierEasing easing;
        if (tgs_easing_build_easing(kf->has_o ? &kf->o : 0, kf->has_i ? &kf->i : 0, &easing)) {
            return tgs_easing_value(easing, progress);
        }
    }
    return progress;
}

static double kf_progress(const TgsTypesKeyframe *kf, double frame, double end)
{
    double diff = end - kf->t;
    double duration = diff != diff ? diff : kf_max(diff, 1e-6);
    double progress = kf_clamp01((frame - kf->t) / duration);
    return kf_ease(kf, progress);
}

static bool kf_interp_num_core(const TgsTypesProperty *prop, double frame, double *out)
{
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    if (!data->animated || !data->keyframes || data->keyframes_len == 0) return false;
    const TgsTypesKeyframe *kfs = data->keyframes;
    size_t len = data->keyframes_len;
    const TgsTypesKeyframe *first = &kfs[0];
    const TgsTypesKeyframe *last = &kfs[len - 1];
    if (frame <= first->t) return kf_val_num(first->s, out);
    double last_end = kf_end_frame(last, 0);
    if (frame >= last_end) return kf_val_num(last->e ? last->e : last->s, out);
    int64_t lo = 0;
    int64_t hi = (int64_t)len - 1;
    while (lo <= hi) {
        int64_t mid = (lo + hi) >> 1;
        const TgsTypesKeyframe *kf = &kfs[mid];
        const TgsTypesKeyframe *next = (size_t)(mid + 1) < len ? &kfs[mid + 1] : 0;
        double end = kf_end_frame(kf, next);
        if (frame < kf->t) {
            hi = mid - 1;
        } else if (frame >= end) {
            lo = mid + 1;
        } else {
            if (kf_hold(kf)) return kf_val_num(kf->s, out);
            if (kf->to || kf->ti) return false;
            double sv = 0.0;
            double ev = 0.0;
            if (!kf_val_num(kf->s, &sv) || !kf_val_num(kf_end_value(kf, next), &ev)) return false;
            double progress = kf_progress(kf, frame, end);
            if (out) *out = tgs_keyframes_lerp_number(sv, ev, progress);
            return true;
        }
    }
    return kf_val_num(last->e ? last->e : last->s, out);
}

bool tgs_keyframes_interp_num(const TgsTypesProperty *prop, double frame, double *out)
{
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    if (data->override_value.kind != 0) return false;
    if (!data->x && !data->y) return kf_interp_num_core(prop, frame, out);
    double b0 = 0.0;
    double b1 = 0.0;
    const TgsJsonValue *value = kf_value_or_null(data->value);
    if (value->kind == TGS_JSON_ARRAY) {
        if (value->data.array.len > 0) {
            double n = 0.0;
            b0 = tgs_json_as_f64(value->data.array.items[0], &n) ? n : 0.0;
        }
        if (value->data.array.len > 1) {
            double n = 0.0;
            b1 = tgs_json_as_f64(value->data.array.items[1], &n) ? n : 0.0;
        }
    } else if (value->kind == TGS_JSON_NUMS) {
        double n = 0.0;
        b0 = tgs_json_nums_get(&value->data.nums, 0, &n) ? n : 0.0;
        b1 = tgs_json_nums_get(&value->data.nums, 1, &n) ? n : 0.0;
    } else if (value->kind == TGS_JSON_NUMBER) {
        b0 = value->data.number;
    }
    if (data->x) {
        if (!tgs_keyframes_interp_num(data->x, frame, &b0)) return false;
    }
    if (data->y) {
        if (!tgs_keyframes_interp_num(data->y, frame, &b1)) return false;
    }
    (void)b1;
    if (out) *out = b0;
    return true;
}

static bool kf_axis_interp(const TgsJsonValue *v, double *out)
{
    if (tgs_json_is_num_array(v)) {
        size_t len = 0;
        if (!tgs_json_arr_len(v, &len) || len == 0) return false;
        return tgs_json_arr_first_num(v, out);
    }
    return tgs_json_as_f64(v, out);
}

static const TgsJsonValue *kf_interpolate_cow(tgs_arena *arena, const TgsTypesProperty *prop, double frame,
                                             bool *owned);
static TgsJsonValue *kf_lerp_position(tgs_arena *arena, const TgsJsonValue *start, const TgsJsonValue *end,
                                     const double *to, size_t to_len, const double *ti, size_t ti_len,
                                     double t);

static inline __attribute__((always_inline)) TgsJsonValue *kf_resolve_split(tgs_arena *arena, const TgsTypesProperty *prop,
                                     const TgsJsonValue *value, double frame)
{
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    bool numeric = tgs_json_is_num_array(value);
    size_t len = 0;
    if (numeric) tgs_json_arr_len(value, &len);
    size_t total = len < 2 ? 2 : len;
    double *base = (double *)tgs_arena_alloc(arena, total * sizeof(double), 8);
    if (!base) return 0;
    if (numeric) {
        for (size_t i = 0; i < len; i++) {
            if (!tgs_json_arr_at(value, i, &base[i])) base[i] = kf_nan();
        }
    }
    for (size_t i = len; i < total; i++) base[i] = 0.0;
    if (data->x) {
        bool owned = false;
        const TgsJsonValue *xv = kf_interpolate_cow(arena, data->x, frame, &owned);
        double x0 = 0.0;
        if (kf_axis_interp(xv, &x0)) base[0] = x0;
    }
    if (data->y) {
        bool owned = false;
        const TgsJsonValue *yv = kf_interpolate_cow(arena, data->y, frame, &owned);
        double y0 = 0.0;
        if (kf_axis_interp(yv, &y0)) base[1] = y0;
    }
    TgsJsonValue *out = tgs_json_value_array(arena);
    if (!out) return 0;
    for (size_t i = 0; i < total; i++) {
        TgsJsonValue *item = tgs_jsutil_num_value(arena, base[i]);
        if (!item || !tgs_json_array_push(arena, &out->data.array, item)) return 0;
    }
    return out;
}

static const TgsJsonValue *kf_resolve_split_cow(tgs_arena *arena, const TgsTypesProperty *prop,
                                               const TgsJsonValue *value, double frame, bool *owned)
{
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    if (!data->x && !data->y) {
        *owned = false;
        return value;
    }
    *owned = true;
    return kf_resolve_split(arena, prop, value, frame);
}

static const TgsJsonValue *kf_interpolate_cow(tgs_arena *arena, const TgsTypesProperty *prop, double frame,
                                             bool *owned)
{
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    *owned = false;
    if (data->override_value.kind != 0) {
        TgsJsonValue *ov = tgs_keypath_override_value(arena, prop);
        if (!ov) ov = kf_null(arena);
        *owned = true;
        return ov;
    }
    const TgsTypesKeyframe *kfs = data->keyframes;
    size_t len = data->keyframes_len;
    if (!data->animated || !kfs || len == 0) {
        return kf_resolve_split_cow(arena, prop, kf_value_or_null(data->value), frame, owned);
    }
    const TgsTypesKeyframe *first = &kfs[0];
    const TgsTypesKeyframe *last = &kfs[len - 1];
    if (frame <= first->t) return kf_resolve_split_cow(arena, prop, first->s, frame, owned);
    double last_end = kf_end_frame(last, 0);
    if (frame >= last_end) {
        return kf_resolve_split_cow(arena, prop, last->e ? last->e : last->s, frame, owned);
    }
    int64_t lo = 0;
    int64_t hi = (int64_t)len - 1;
    while (lo <= hi) {
        int64_t mid = (lo + hi) >> 1;
        const TgsTypesKeyframe *kf = &kfs[mid];
        const TgsTypesKeyframe *next = (size_t)(mid + 1) < len ? &kfs[mid + 1] : 0;
        double end = kf_end_frame(kf, next);
        if (frame < kf->t) {
            hi = mid - 1;
        } else if (frame >= end) {
            lo = mid + 1;
        } else {
            if (kf_hold(kf)) return kf->s;
            const TgsJsonValue *start_val = kf->s;
            const TgsJsonValue *end_val = kf_end_value(kf, next);
            double diff = end - kf->t;
            double duration = diff != diff ? diff : kf_max(diff, 1e-6);
            double progress = kf_clamp01((frame - kf->t) / duration);
            if (tgs_json_value_eq(start_val, end_val)) {
                if (!data->x && !data->y) return kf->s;
                *owned = true;
                return kf_resolve_split(arena, prop, kf->s, frame);
            }
            progress = kf_ease(kf, progress);
            TgsJsonValue *result;
            if (kf->to && kf->ti && tgs_json_is_num_array(start_val) && tgs_json_is_num_array(end_val)) {
                result = kf_lerp_position(arena, start_val, end_val, kf->to, kf->to_len, kf->ti, kf->ti_len,
                                          progress);
            } else {
                result = tgs_keyframes_lerp_value(arena, start_val, end_val, progress);
            }
            if (!result) return 0;
            if (!data->x && !data->y) {
                *owned = true;
                return result;
            }
            *owned = true;
            return kf_resolve_split(arena, prop, result, frame);
        }
    }
    return kf_resolve_split_cow(arena, prop, last->e ? last->e : last->s, frame, owned);
}

TgsJsonValue *tgs_keyframes_interpolate(tgs_arena *arena, const TgsTypesProperty *prop, double frame)
{
    bool owned = false;
    const TgsJsonValue *v = kf_interpolate_cow(arena, prop, frame, &owned);
    if (!v) return 0;
    if (owned) return (TgsJsonValue *)v;
    return tgs_keyframes_clone(arena, v);
}

const TgsJsonValue *tgs_keyframes_interpolate_cow(tgs_arena *arena, const TgsTypesProperty *prop, double frame)
{
    bool owned = false;
    return kf_interpolate_cow(arena, prop, frame, &owned);
}

static double kf_tangent(const double *tangents, size_t len, size_t i)
{
    return i < len ? tangents[i] : kf_nan();
}

static TgsJsonValue *kf_num_array2(tgs_arena *arena, double a, double b)
{
    TgsJsonValue *out = tgs_json_value_array(arena);
    if (!out) return 0;
    TgsJsonValue *v0 = tgs_jsutil_num_value(arena, a);
    if (!v0 || !tgs_json_array_push(arena, &out->data.array, v0)) return 0;
    TgsJsonValue *v1 = tgs_jsutil_num_value(arena, b);
    if (!v1 || !tgs_json_array_push(arena, &out->data.array, v1)) return 0;
    return out;
}

static TgsJsonValue *kf_num_array3(tgs_arena *arena, double a, double b, double c)
{
    TgsJsonValue *out = tgs_json_value_array(arena);
    if (!out) return 0;
    TgsJsonValue *v0 = tgs_jsutil_num_value(arena, a);
    if (!v0 || !tgs_json_array_push(arena, &out->data.array, v0)) return 0;
    TgsJsonValue *v1 = tgs_jsutil_num_value(arena, b);
    if (!v1 || !tgs_json_array_push(arena, &out->data.array, v1)) return 0;
    TgsJsonValue *v2 = tgs_jsutil_num_value(arena, c);
    if (!v2 || !tgs_json_array_push(arena, &out->data.array, v2)) return 0;
    return out;
}

static TgsJsonValue *kf_lerp_position(tgs_arena *arena, const TgsJsonValue *start, const TgsJsonValue *end,
                                     const double *to, size_t to_len, const double *ti, size_t ti_len,
                                     double t)
{
    TgsBezierCubicSeg seg;
    double sx0 = kf_at_f64(start, 0);
    double sy0 = kf_at_f64(start, 1);
    double ex0 = kf_at_f64(end, 0);
    double ey0 = kf_at_f64(end, 1);
    seg.p0.v[0] = sx0;
    seg.p0.v[1] = sy0;
    seg.p1.v[0] = sx0 + kf_tangent(to, to_len, 0);
    seg.p1.v[1] = sy0 + kf_tangent(to, to_len, 1);
    seg.p2.v[0] = ex0 + kf_tangent(ti, ti_len, 0);
    seg.p2.v[1] = ey0 + kf_tangent(ti, ti_len, 1);
    seg.p3.v[0] = ex0;
    seg.p3.v[1] = ey0;
    double len = tgs_bezier_length(&seg);
    size_t start_len = 0;
    size_t end_len = 0;
    if (!tgs_json_arr_len(start, &start_len)) start_len = 0;
    if (!tgs_json_arr_len(end, &end_len)) end_len = 0;
    bool has_z = start_len > 2 || end_len > 2;
    if (len < 1e-6) {
        double bx = tgs_keyframes_lerp_number(kf_at_f64(start, 0), kf_at_f64(end, 0), t);
        double by = tgs_keyframes_lerp_number(kf_at_f64(start, 1), kf_at_f64(end, 1), t);
        if (has_z) {
            double z = tgs_keyframes_lerp_number(kf_num_or_zero(kf_at_f64(start, 2)),
                                                kf_num_or_zero(kf_at_f64(end, 2)), t);
            return kf_num_array3(arena, bx, by, z);
        }
        return kf_num_array2(arena, bx, by);
    }
    double tt = tgs_bezier_t_at_length(&seg, t * len, len);
    TgsBezierPoint pt = tgs_bezier_point_at(&seg, tt);
    if (has_z) {
        double z = tgs_keyframes_lerp_number(kf_num_or_zero(kf_at_f64(start, 2)),
                                            kf_num_or_zero(kf_at_f64(end, 2)), t);
        if (kf_is_finite(pt.v[0]) && kf_is_finite(pt.v[1]) && kf_is_finite(z)) {
            return tgs_json_value_nums(arena, tgs_json_nums3(pt.v[0], pt.v[1], z));
        }
        return kf_num_array3(arena, pt.v[0], pt.v[1], z);
    }
    if (kf_is_finite(pt.v[0]) && kf_is_finite(pt.v[1])) {
        return tgs_json_value_nums(arena, tgs_json_nums2(pt.v[0], pt.v[1]));
    }
    return kf_num_array2(arena, pt.v[0], pt.v[1]);
}

static inline __attribute__((always_inline)) TgsJsonValue *kf_lerp_value_array(tgs_arena *arena, const TgsJsonValue *a, const TgsJsonValue *b,
                                        double t)
{
    TgsJsonValue *out = tgs_json_value_array(arena);
    if (!out) return 0;
    const TgsJsonNums *na = tgs_json_as_nums(a);
    const TgsJsonNums *nb = tgs_json_as_nums(b);
    if (na && nb) {
        size_t la = tgs_json_nums_len(na);
        size_t lb = tgs_json_nums_len(nb);
        size_t len = la < lb ? la : lb;
        for (size_t i = 0; i < len; i++) {
            TgsJsonValue *item = tgs_jsutil_num_value(arena, tgs_keyframes_lerp_number(na->v[i], nb->v[i], t));
            if (!item || !tgs_json_array_push(arena, &out->data.array, item)) return 0;
        }
        return out;
    }
    const TgsJsonArray *aa = tgs_json_as_array(a);
    const TgsJsonArray *bb = tgs_json_as_array(b);
    if (aa && bb) {
        size_t len = aa->len < bb->len ? aa->len : bb->len;
        for (size_t i = 0; i < len; i++) {
            TgsJsonValue *item = tgs_keyframes_lerp_value(arena, aa->items[i], bb->items[i], t);
            if (!item || !tgs_json_array_push(arena, &out->data.array, item)) return 0;
        }
    }
    return out;
}

TgsJsonValue *tgs_keyframes_lerp_value(tgs_arena *arena, const TgsJsonValue *start, const TgsJsonValue *end,
                                      double t)
{
    double sa = 0.0;
    double ea = 0.0;
    if (tgs_json_as_f64(start, &sa) && tgs_json_as_f64(end, &ea)) {
        return tgs_jsutil_num_value(arena, tgs_keyframes_lerp_number(sa, ea, t));
    }
    if (tgs_json_is_num_array(start) && tgs_json_is_num_array(end)) {
        size_t sl = 0;
        size_t el = 0;
        tgs_json_arr_len(start, &sl);
        tgs_json_arr_len(end, &el);
        size_t len = sl < el ? sl : el;
        if (len == 2 || len == 3) {
            double v0 = tgs_keyframes_lerp_number(kf_at_f64(start, 0), kf_at_f64(end, 0), t);
            double v1 = tgs_keyframes_lerp_number(kf_at_f64(start, 1), kf_at_f64(end, 1), t);
            if (len == 2) {
                if (kf_is_finite(v0) && kf_is_finite(v1)) {
                    return tgs_json_value_nums(arena, tgs_json_nums2(v0, v1));
                }
            } else {
                double v2 = tgs_keyframes_lerp_number(kf_at_f64(start, 2), kf_at_f64(end, 2), t);
                if (kf_is_finite(v0) && kf_is_finite(v1) && kf_is_finite(v2)) {
                    return tgs_json_value_nums(arena, tgs_json_nums3(v0, v1, v2));
                }
            }
        }
        TgsJsonValue *out = tgs_json_value_array(arena);
        if (!out) return 0;
        for (size_t i = 0; i < len; i++) {
            TgsJsonValue *item = tgs_jsutil_num_value(arena, tgs_keyframes_lerp_number(kf_at_f64(start, i),
                                                                                      kf_at_f64(end, i), t));
            if (!item || !tgs_json_array_push(arena, &out->data.array, item)) return 0;
        }
        return out;
    }
    if (start && end && start->kind == TGS_JSON_OBJECT && end->kind == TGS_JSON_OBJECT) {
        const TgsJsonValue *sv = tgs_json_get(start, kf_key_v());
        const TgsJsonValue *ev = tgs_json_get(end, kf_key_v());
        if (sv && !tgs_json_is_array(sv)) sv = 0;
        if (ev && !tgs_json_is_array(ev)) ev = 0;
        if (sv && ev) {
            const TgsJsonValue *c = tgs_json_get(end, kf_key_c());
            if (!c) c = tgs_json_get(start, kf_key_c());
            TgsJsonValue *cv = c ? tgs_keyframes_clone(arena, c) : kf_null(arena);
            TgsJsonValue *vv = kf_lerp_value_array(arena, sv, ev, t);
            TgsJsonValue *iv = kf_lerp_value_array(arena, tgs_json_get(start, kf_key_i()),
                                                  tgs_json_get(end, kf_key_i()), t);
            TgsJsonValue *ov = kf_lerp_value_array(arena, tgs_json_get(start, kf_key_o()),
                                                  tgs_json_get(end, kf_key_o()), t);
            TgsJsonValue *obj = tgs_json_value_object(arena);
            if (!cv || !vv || !iv || !ov || !obj) return 0;
            if (!tgs_json_map_insert(arena, &obj->data.object, kf_key_c(), cv)
                || !tgs_json_map_insert(arena, &obj->data.object, kf_key_v(), vv)
                || !tgs_json_map_insert(arena, &obj->data.object, kf_key_i(), iv)
                || !tgs_json_map_insert(arena, &obj->data.object, kf_key_o(), ov)) {
                return 0;
            }
            return obj;
        }
    }
    return tgs_keyframes_clone(arena, t >= 0.5 ? end : start);
}

bool tgs_keyframes_state(const TgsTypesProperty *prop, double frame, uint32_t *index,
                         uint64_t *progress_bits)
{
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    if (!data->animated || !data->keyframes || data->keyframes_len == 0) return false;
    const TgsTypesKeyframe *kfs = data->keyframes;
    size_t len = data->keyframes_len;
    const TgsTypesKeyframe *first = &kfs[0];
    if (frame <= first->t) {
        if (index) *index = 0;
        if (progress_bits) *progress_bits = 0;
        return true;
    }
    const TgsTypesKeyframe *last = &kfs[len - 1];
    double last_end = kf_end_frame(last, 0);
    if (frame >= last_end) {
        if (index) *index = UINT32_MAX;
        if (progress_bits) *progress_bits = UINT64_MAX;
        return true;
    }
    int64_t lo = 0;
    int64_t hi = (int64_t)len - 1;
    while (lo <= hi) {
        int64_t mid = (lo + hi) >> 1;
        const TgsTypesKeyframe *kf = &kfs[mid];
        const TgsTypesKeyframe *next = (size_t)(mid + 1) < len ? &kfs[mid + 1] : 0;
        double end = kf_end_frame(kf, next);
        if (frame < kf->t) {
            hi = mid - 1;
        } else if (frame >= end) {
            lo = mid + 1;
        } else {
            double diff = end - kf->t;
            double duration = diff != diff ? diff : kf_max(diff, 1e-6);
            double p = (frame - kf->t) / duration;
            double progress = p < 0.0 ? 0.0 : (p > 1.0 ? 1.0 : p);
            if (index) *index = (uint32_t)mid;
            if (progress_bits) {
                uint64_t bits = 0;
                tgs_memcpy(&bits, &progress, sizeof bits);
                *progress_bits = bits;
            }
            return true;
        }
    }
    if (index) *index = UINT32_MAX;
    if (progress_bits) *progress_bits = UINT64_MAX;
    return true;
}

static void kf_walk_diff(const TgsJsonValue *a, const TgsJsonValue *b, double *diff)
{
    if (!a || !b) return;
    if (a->kind == TGS_JSON_NUMBER && b->kind == TGS_JSON_NUMBER) {
        double v = kf_abs(a->data.number - b->data.number);
        if (v > *diff) *diff = v;
        return;
    }
    if (a->kind == TGS_JSON_NUMS && b->kind == TGS_JSON_NUMS) {
        size_t la = tgs_json_nums_len(&a->data.nums);
        size_t lb = tgs_json_nums_len(&b->data.nums);
        size_t len = la < lb ? la : lb;
        for (size_t i = 0; i < len; i++) {
            double v = kf_abs(a->data.nums.v[i] - b->data.nums.v[i]);
            if (v > *diff) *diff = v;
        }
        return;
    }
    if (a->kind == TGS_JSON_ARRAY && b->kind == TGS_JSON_ARRAY) {
        size_t len = a->data.array.len < b->data.array.len ? a->data.array.len : b->data.array.len;
        for (size_t i = 0; i < len; i++) kf_walk_diff(a->data.array.items[i], b->data.array.items[i], diff);
        return;
    }
    if (a->kind == TGS_JSON_OBJECT && b->kind == TGS_JSON_OBJECT) {
        for (size_t i = 0; i < a->data.object.len; i++) {
            const TgsJsonEntry *entry = &a->data.object.entries[i];
            const TgsJsonValue *w = tgs_json_get(b, entry->key);
            if (w) kf_walk_diff(entry->value, w, diff);
        }
    }
}

size_t tgs_keyframes_end_value_diff(const TgsTypesProperty *prop, double *diff)
{
    size_t n = 0;
    double d = 0.0;
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    if (data->keyframes) {
        for (size_t i = 0; i + 1 < data->keyframes_len; i++) {
            if (data->keyframes[i].e) {
                n++;
                kf_walk_diff(data->keyframes[i].e, data->keyframes[i + 1].s, &d);
            }
        }
    }
    if (diff) *diff = d;
    return n;
}

const TgsJsonValue *tgs_keyframes_end(const TgsTypesKeyframe *kfs, size_t len, size_t i)
{
    if (!kfs || i >= len) return 0;
    const TgsTypesKeyframe *kf = &kfs[i];
    const TgsJsonValue *own = kf->hold ? kf->s : kf->e;
    if (i + 1 < len) {
        const TgsTypesKeyframe *next = &kfs[i + 1];
        if (next->e) return own;
        return next->s;
    }
    return own;
}
