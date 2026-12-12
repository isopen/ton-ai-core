#include "tgs_direct.h"

#include "tgs_easing.h"
#include "tgs_jsutil.h"
#include "tgs_keyframes.h"
#include "tgs_parser.h"

#define DKEY(lit) tgs_json_str(lit, sizeof(lit) - 1)

#define DJ_SLOTS 17
#define SP_P 0
#define SP_A 1
#define SP_S 2
#define SP_E 3
#define SP_O 4
#define SP_C 5
#define SP_W 6
#define SP_PT 7
#define SP_OR 8
#define SP_IR 9
#define SP_OS 10
#define SP_IS 11
#define SP_KS 12
#define SP_RD 13
#define SP_R 14
#define SP_D 15
#define SP_H 16

typedef struct {
    TgsTypesProperty prop;
    bool present;
    bool truthy;
    bool nonnull;
    bool has_number;
    double number;
    bool is_array;
} DjPVal;

typedef struct {
    bool has_t_exact;
    double t_exact;
    double t_of;
    bool keyframe;
    TgsJsonValue *s;
    TgsJsonValue *e;
    double *to;
    size_t to_len;
    double *ti;
    size_t ti_len;
    TgsJsonValue *h;
    TgsJsonValue *n;
    bool has_o;
    TgsEasingBezierDef o;
    bool has_i;
    TgsEasingBezierDef i;
} DjKfRaw;

static double dj_infinity(void)
{
    uint64_t bits = 0x7ff0000000000000ull;
    double v;
    tgs_memcpy(&v, &bits, sizeof v);
    return v;
}

static bool dj_is_object(const TgsJsonValue *v)
{
    return v && v->kind == TGS_JSON_OBJECT;
}

static bool dj_is_array(const TgsJsonValue *v)
{
    return v && (v->kind == TGS_JSON_ARRAY || v->kind == TGS_JSON_NUMS);
}

static bool dj_str_is(TgsJsonStr s, const char *lit, size_t len)
{
    return tgs_json_str_eq_bytes(s, lit, len);
}

static double dj_truthy_or(const TgsJsonValue *v, double def)
{
    if (tgs_jsutil_truthy(v)) return tgs_jsutil_number(v);
    return def;
}

static TgsTypesProperty dj_null_prop(void)
{
    TgsTypesProperty p;
    tgs_memset(&p, 0, sizeof p);
    return p;
}

static TgsTypesProperty *dj_empty_prop(tgs_arena *arena)
{
    return tgs_types_prop_new(arena);
}

static TgsTypesProperty *dj_prop_box(tgs_arena *arena, TgsTypesProperty prop)
{
    TgsTypesProperty *p = (TgsTypesProperty *)tgs_arena_alloc(arena, sizeof *p, 8);
    if (!p) return 0;
    *p = prop;
    return p;
}

static void dj_default_transform(tgs_arena *arena, TgsTypesTransform *t)
{
    tgs_memset(t, 0, sizeof *t);
    t->opacity = dj_empty_prop(arena);
    t->rotation = dj_empty_prop(arena);
    t->position = dj_empty_prop(arena);
    t->anchor = dj_empty_prop(arena);
    t->scale = dj_empty_prop(arena);
}

static void dj_layer_init(TgsTypesLayer *l)
{
    tgs_memset(l, 0, sizeof *l);
    l->index = TGS_TYPES_NO_F64;
    l->parent_index = TGS_TYPES_NO_F64;
    l->in_frame = TGS_TYPES_NO_F64;
    l->out_frame = TGS_TYPES_NO_F64;
    l->start_time = TGS_TYPES_NO_F64;
    l->stretch = TGS_TYPES_NO_F64;
    l->auto_orient = TGS_TYPES_NO_F64;
    l->is3d = TGS_TYPES_NO_BOOL;
    l->blend_mode = TGS_TYPES_NO_F64;
    l->solid_width = TGS_TYPES_NO_F64;
    l->solid_height = TGS_TYPES_NO_F64;
    l->layer_width = TGS_TYPES_NO_F64;
    l->layer_height = TGS_TYPES_NO_F64;
    l->matte_type = TGS_TYPES_MATTE_NONE;
    l->matte_target = TGS_TYPES_NO_BOOL;
    l->hidden = TGS_TYPES_NO_BOOL;
    l->layer_type = TGS_TYPES_LAYER_SHAPE;
}

static void dj_asset_init(TgsTypesAsset *a)
{
    tgs_memset(a, 0, sizeof *a);
    a->width = TGS_TYPES_NO_F64;
    a->height = TGS_TYPES_NO_F64;
}

static void dj_shape_init(TgsTypesShape *s)
{
    tgs_memset(s, 0, sizeof *s);
    s->index = TGS_TYPES_NO_F64;
    s->star_type = TGS_TYPES_NO_F64;
    s->direction = TGS_TYPES_NO_F64;
    s->line_cap = TGS_TYPES_NO_F64;
    s->line_join = TGS_TYPES_NO_F64;
    s->miter_limit = TGS_TYPES_NO_F64;
    s->composite = TGS_TYPES_NO_F64;
    s->merge_mode = TGS_TYPES_NO_F64;
    s->fill_rule = TGS_TYPES_NO_I32;
    s->trim_mode = TGS_TYPES_NO_I32;
}

static bool dj_owned_first_f64(const TgsJsonValue *v, double *out)
{
    if (!v) return false;
    switch (v->kind) {
    case TGS_JSON_NUMBER:
        *out = v->data.number;
        return true;
    case TGS_JSON_NUMS:
        return tgs_json_nums_first(&v->data.nums, out);
    case TGS_JSON_ARRAY:
        if (v->data.array.len == 0) return false;
        *out = tgs_jsutil_number(v->data.array.items[0]);
        return true;
    case TGS_JSON_STRING:
    case TGS_JSON_BOOL:
        *out = tgs_jsutil_number(v);
        return true;
    default:
        return false;
    }
}

static bool dj_time_of_value(const TgsJsonValue *v, double *out)
{
    if (!v) return false;
    if (v->kind == TGS_JSON_NUMBER) {
        *out = v->data.number;
        return true;
    }
    if (dj_is_array(v)) return tgs_json_arr_first_num(v, out);
    return false;
}

static bool dj_owned_f64_vec(tgs_arena *arena, const TgsJsonValue *v, double **out, size_t *out_len)
{
    *out = 0;
    *out_len = 0;
    if (!v) return false;
    if (v->kind == TGS_JSON_NUMS) {
        size_t len = tgs_json_nums_len(&v->data.nums);
        double *items = (double *)tgs_arena_alloc(arena, (len ? len : 1) * sizeof(double), 8);
        if (!items) return false;
        for (size_t i = 0; i < len; i++) {
            if (!tgs_json_nums_get(&v->data.nums, i, &items[i])) items[i] = TGS_TYPES_NO_F64;
        }
        *out = items;
        *out_len = len;
        return true;
    }
    if (v->kind == TGS_JSON_ARRAY) {
        size_t len = v->data.array.len;
        double *items = (double *)tgs_arena_alloc(arena, (len ? len : 1) * sizeof(double), 8);
        if (!items) return false;
        for (size_t i = 0; i < len; i++) items[i] = tgs_jsutil_number(v->data.array.items[i]);
        *out = items;
        *out_len = len;
        return true;
    }
    return false;
}

static bool dj_easing_object(TgsJsonValue *v, TgsEasingBezierDef *out)
{
    if (!dj_is_object(v)) return false;
    tgs_memset(out, 0, sizeof *out);
    for (size_t i = 0; i < v->data.object.len; i++) {
        TgsJsonEntry *entry = &v->data.object.entries[i];
        double n = 0.0;
        if (tgs_json_str_eq_bytes(entry->key, "x", 1)) {
            bool has = dj_owned_first_f64(entry->value, &n);
            out->has_x = has;
            if (has) out->x = n;
        } else if (tgs_json_str_eq_bytes(entry->key, "y", 1)) {
            bool has = dj_owned_first_f64(entry->value, &n);
            out->has_y = has;
            if (has) out->y = n;
        }
    }
    return true;
}

static bool dj_kf_object(tgs_arena *arena, TgsJsonValue *v, DjKfRaw *out)
{
    tgs_memset(out, 0, sizeof *out);
    out->t_of = dj_infinity();
    bool has_t = false;
    bool has_s = false;
    if (dj_is_object(v)) {
        for (size_t i = 0; i < v->data.object.len; i++) {
            TgsJsonEntry *entry = &v->data.object.entries[i];
            TgsJsonValue *val = entry->value;
            if (tgs_json_str_eq_bytes(entry->key, "t", 1)) {
                double t = 0.0;
                out->has_t_exact = dj_time_of_value(val, &t);
                if (out->has_t_exact) {
                    out->t_exact = t;
                    out->t_of = t;
                } else {
                    out->t_of = dj_infinity();
                }
                has_t = out->has_t_exact;
            } else if (tgs_json_str_eq_bytes(entry->key, "s", 1)) {
                out->s = val;
                has_s = true;
            } else if (tgs_json_str_eq_bytes(entry->key, "e", 1)) {
                out->e = val;
            } else if (tgs_json_str_eq_bytes(entry->key, "h", 1)) {
                out->h = val;
            } else if (tgs_json_str_eq_bytes(entry->key, "n", 1)) {
                out->n = val;
            } else if (tgs_json_str_eq_bytes(entry->key, "to", 2)) {
                if (!dj_owned_f64_vec(arena, val, &out->to, &out->to_len)) {
                    out->to = 0;
                    out->to_len = 0;
                }
            } else if (tgs_json_str_eq_bytes(entry->key, "ti", 2)) {
                if (!dj_owned_f64_vec(arena, val, &out->ti, &out->ti_len)) {
                    out->ti = 0;
                    out->ti_len = 0;
                }
            } else if (tgs_json_str_eq_bytes(entry->key, "o", 1)) {
                out->has_o = dj_easing_object(val, &out->o);
            } else if (tgs_json_str_eq_bytes(entry->key, "i", 1)) {
                out->has_i = dj_easing_object(val, &out->i);
            }
        }
    }
    out->keyframe = has_t && has_s;
    return true;
}

static void dj_build_keyframes(tgs_arena *arena, DjKfRaw *items, size_t count, TgsTypesKeyframe **out,
                               size_t *out_len)
{
    *out = 0;
    *out_len = 0;
    bool sorted = true;
    for (size_t i = 1; i < count; i++) {
        if (items[i - 1].t_of > items[i].t_of) {
            sorted = false;
            break;
        }
    }
    if (!sorted) {
        for (size_t i = 1; i < count; i++) {
            DjKfRaw key = items[i];
            size_t j = i;
            while (j > 0 && items[j - 1].t_of > key.t_of) {
                items[j] = items[j - 1];
                j--;
            }
            items[j] = key;
        }
    }
    TgsTypesKeyframe *kfs = (TgsTypesKeyframe *)tgs_arena_zalloc(
        arena, (count ? count : 1) * sizeof(TgsTypesKeyframe), 8);
    if (!kfs) return;
    size_t n = 0;
    for (size_t i = 0; i < count; i++) {
        DjKfRaw *raw = &items[i];
        if (!raw->has_t_exact) continue;
        double t = raw->t_exact;
        if (n > 0) kfs[n - 1].end_frame = t;
        if (!raw->s) continue;
        TgsTypesKeyframe *kf = &kfs[n];
        kf->t = t;
        kf->s = (TgsJsonValue *)tgs_jsutil_unwrap_value_owned(raw->s);
        kf->end_frame = t;
        kf->hold = raw->h && raw->h->kind == TGS_JSON_NUMBER && raw->h->data.number == 1.0;
        kf->e = raw->e ? (TgsJsonValue *)tgs_jsutil_unwrap_value_owned(raw->e) : 0;
        kf->to = raw->to;
        kf->to_len = raw->to_len;
        kf->ti = raw->ti;
        kf->ti_len = raw->ti_len;
        kf->h = raw->h && !tgs_json_is_null(raw->h) ? raw->h : 0;
        kf->n = raw->n && !tgs_json_is_null(raw->n) ? raw->n : 0;
        kf->has_o = raw->has_o;
        kf->o = raw->o;
        kf->has_i = raw->has_i;
        kf->i = raw->i;
        if (tgs_easing_build_easing(raw->has_o ? &raw->o : 0, raw->has_i ? &raw->i : 0, &kf->easing)) {
            kf->has_easing = true;
            TgsEasingCubicBezier *curve = (TgsEasingCubicBezier *)tgs_arena_alloc(
                arena, sizeof(TgsEasingCubicBezier), 8);
            if (curve) {
                *curve = tgs_easing_cubic_bezier_from_easing(kf->easing);
                kf->easing_curve = curve;
            }
        }
        n++;
    }
    *out = kfs;
    *out_len = n;
}

static bool dj_k_property(tgs_arena *arena, TgsJsonValue *v, TgsTypesProperty *out)
{
    if (!dj_is_array(v)) {
        *out = tgs_keyframes_property_from_k(arena, v);
        return true;
    }
    if (v->kind == TGS_JSON_ARRAY && v->data.array.len > 0 && dj_is_object(v->data.array.items[0])) {
        DjKfRaw first;
        if (!dj_kf_object(arena, v->data.array.items[0], &first)) return false;
        if (first.keyframe) {
            size_t len = v->data.array.len;
            DjKfRaw *items = (DjKfRaw *)tgs_arena_alloc(arena, len * sizeof(DjKfRaw), 8);
            if (!items) return false;
            size_t count = 1;
            items[0] = first;
            for (size_t i = 1; i < len; i++) {
                TgsJsonValue *it = v->data.array.items[i];
                if (dj_is_object(it)) {
                    if (!dj_kf_object(arena, it, &items[count])) return false;
                    count++;
                }
            }
            TgsTypesKeyframe *kfs = 0;
            size_t kfs_len = 0;
            dj_build_keyframes(arena, items, count, &kfs, &kfs_len);
            if (kfs_len == 0) {
                *out = tgs_keyframes_property_from_k(arena, v);
                return true;
            }
            TgsTypesPropertyData *d = (TgsTypesPropertyData *)tgs_arena_zalloc(
                arena, sizeof(TgsTypesPropertyData), 8);
            if (!d) return false;
            d->animated = true;
            d->value = kfs[0].s;
            d->keyframes = kfs;
            d->keyframes_len = kfs_len;
            out->data = d;
            return true;
        }
    }
    *out = tgs_keyframes_property_from_k(arena, v);
    return true;
}

static bool dj_property_here(tgs_arena *arena, TgsJsonValue *v, DjPVal *out)
{
    tgs_memset(out, 0, sizeof *out);
    if (!dj_is_object(v)) {
        out->truthy = tgs_jsutil_truthy(v);
        out->nonnull = v && !tgs_json_is_null(v);
        double n = 0.0;
        out->has_number = tgs_json_as_f64(v, &n);
        if (out->has_number) out->number = n;
        out->is_array = v && v->kind == TGS_JSON_ARRAY;
        TgsTypesPropertyData *d = (TgsTypesPropertyData *)tgs_arena_zalloc(
            arena, sizeof(TgsTypesPropertyData), 8);
        if (!d) return false;
        d->value = v;
        out->prop.data = d;
        return true;
    }
    TgsTypesProperty prop = dj_null_prop();
    bool has_k = false;
    TgsJsonValue *xv = 0;
    TgsJsonValue *yv = 0;
    for (size_t i = 0; i < v->data.object.len; i++) {
        TgsJsonEntry *entry = &v->data.object.entries[i];
        if (tgs_json_str_eq_bytes(entry->key, "k", 1)) {
            if (!dj_k_property(arena, entry->value, &prop)) return false;
            has_k = true;
        } else if (tgs_json_str_eq_bytes(entry->key, "x", 1)) {
            xv = entry->value;
        } else if (tgs_json_str_eq_bytes(entry->key, "y", 1)) {
            yv = entry->value;
        }
    }
    if (!has_k) prop = dj_null_prop();
    if (xv && tgs_jsutil_truthy(xv) && tgs_jsutil_is_object(xv)) {
        TgsTypesProperty *x = tgs_types_prop_new(arena);
        if (!x) return false;
        *x = tgs_keyframes_parse_value(arena, xv);
        TgsTypesPropertyData *d = tgs_types_prop_mut(&prop, arena);
        if (!d) return false;
        d->x = x;
    }
    if (yv && tgs_jsutil_truthy(yv) && tgs_jsutil_is_object(yv)) {
        TgsTypesProperty *y = tgs_types_prop_new(arena);
        if (!y) return false;
        *y = tgs_keyframes_parse_value(arena, yv);
        TgsTypesPropertyData *d = tgs_types_prop_mut(&prop, arena);
        if (!d) return false;
        d->y = y;
    }
    out->prop = prop;
    out->truthy = true;
    out->nonnull = true;
    return true;
}

static bool dj_transform_here(tgs_arena *arena, TgsJsonValue *v, TgsTypesTransform *out)
{
    dj_default_transform(arena, out);
    if (!dj_is_object(v)) return true;
    for (size_t i = 0; i < v->data.object.len; i++) {
        TgsJsonEntry *entry = &v->data.object.entries[i];
        DjPVal pv;
        if (tgs_json_str_eq_bytes(entry->key, "o", 1)) {
            if (!dj_property_here(arena, entry->value, &pv)) return false;
            out->opacity = dj_prop_box(arena, pv.prop);
        } else if (tgs_json_str_eq_bytes(entry->key, "r", 1)) {
            if (!dj_property_here(arena, entry->value, &pv)) return false;
            out->rotation = dj_prop_box(arena, pv.prop);
        } else if (tgs_json_str_eq_bytes(entry->key, "p", 1)) {
            if (!dj_property_here(arena, entry->value, &pv)) return false;
            out->position = dj_prop_box(arena, pv.prop);
        } else if (tgs_json_str_eq_bytes(entry->key, "a", 1)) {
            if (!dj_property_here(arena, entry->value, &pv)) return false;
            out->anchor = dj_prop_box(arena, pv.prop);
        } else if (tgs_json_str_eq_bytes(entry->key, "s", 1)) {
            if (!dj_property_here(arena, entry->value, &pv)) return false;
            out->scale = dj_prop_box(arena, pv.prop);
        } else if (tgs_json_str_eq_bytes(entry->key, "sk", 2)) {
            if (!dj_property_here(arena, entry->value, &pv)) return false;
            out->skew = pv.truthy ? dj_prop_box(arena, pv.prop) : 0;
        } else if (tgs_json_str_eq_bytes(entry->key, "sa", 2)) {
            if (!dj_property_here(arena, entry->value, &pv)) return false;
            out->skew_axis = pv.truthy ? dj_prop_box(arena, pv.prop) : 0;
        } else if (tgs_json_str_eq_bytes(entry->key, "so", 2)) {
            if (!dj_property_here(arena, entry->value, &pv)) return false;
            out->start_opacity = pv.truthy ? dj_prop_box(arena, pv.prop) : 0;
        } else if (tgs_json_str_eq_bytes(entry->key, "eo", 2)) {
            if (!dj_property_here(arena, entry->value, &pv)) return false;
            out->end_opacity = pv.truthy ? dj_prop_box(arena, pv.prop) : 0;
        }
    }
    return true;
}

static bool dj_gradient_here(tgs_arena *arena, TgsJsonValue *v, bool *has, double *color_points,
                             TgsTypesProperty *stops)
{
    *has = false;
    *color_points = TGS_TYPES_NO_F64;
    *stops = dj_null_prop();
    if (!dj_is_object(v)) return true;
    *has = true;
    for (size_t i = 0; i < v->data.object.len; i++) {
        TgsJsonEntry *entry = &v->data.object.entries[i];
        if (tgs_json_str_eq_bytes(entry->key, "p", 1)) {
            double n = 0.0;
            *color_points = tgs_json_as_f64(entry->value, &n) ? n : TGS_TYPES_NO_F64;
        } else if (tgs_json_str_eq_bytes(entry->key, "k", 1)) {
            DjPVal pv;
            if (!dj_property_here(arena, entry->value, &pv)) return false;
            *stops = pv.prop;
        }
    }
    return true;
}

static bool dj_dashes_from(tgs_arena *arena, TgsJsonValue *v, TgsTypesDash **out, size_t *out_len)
{
    *out = 0;
    *out_len = 0;
    if (!v || v->kind != TGS_JSON_ARRAY) return false;
    size_t len = v->data.array.len;
    TgsTypesDash *items = (TgsTypesDash *)tgs_arena_alloc(
        arena, (len ? len : 1) * sizeof(TgsTypesDash), 8);
    if (!items) return false;
    for (size_t i = 0; i < len; i++) {
        TgsJsonValue *d = v->data.array.items[i];
        tgs_memset(&items[i], 0, sizeof items[i]);
        tgs_jsutil_owned_opt_str(arena, tgs_json_get(d, DKEY("n")), &items[i].name);
        items[i].value = tgs_keyframes_parse_value(arena, tgs_json_take(arena, d, DKEY("v")));
    }
    *out = items;
    *out_len = len;
    return true;
}

static bool dj_layers_value(tgs_arena *arena, TgsJsonValue *v, TgsTypesLayer **out, size_t *out_len,
                            bool *is_some);
static bool dj_assets_value(tgs_arena *arena, TgsJsonValue *v, TgsTypesAsset **out, size_t *out_len,
                            bool *is_some);
static bool dj_shapes_value(tgs_arena *arena, TgsJsonValue *v, TgsTypesShape **out, size_t *out_len,
                            bool *is_some);
static bool dj_masks_value(tgs_arena *arena, TgsJsonValue *v, TgsTypesMask **out, size_t *out_len,
                           bool *is_some);
static bool dj_layer(tgs_arena *arena, TgsJsonValue *v, TgsTypesLayer *out, bool *is_some);
static bool dj_asset(tgs_arena *arena, TgsJsonValue *v, TgsTypesAsset *out);
static bool dj_shape(tgs_arena *arena, TgsJsonValue *v, TgsTypesShape *out, bool *is_some);

static bool dj_layers_from_value(tgs_arena *arena, TgsJsonValue *v, TgsTypesLayer **out, size_t *out_len)
{
    *out = 0;
    *out_len = 0;
    if (!v || v->kind != TGS_JSON_ARRAY) return false;
    size_t len = v->data.array.len;
    TgsTypesLayer *items = (TgsTypesLayer *)tgs_arena_alloc(
        arena, (len ? len : 1) * sizeof(TgsTypesLayer), 8);
    if (!items) return false;
    size_t kept = 0;
    for (size_t i = 0; i < len; i++) {
        if (tgs_parser_parse_layer(arena, v->data.array.items[i], &items[kept])) kept++;
    }
    *out = items;
    *out_len = kept;
    return true;
}

static bool dj_assets_from_value(tgs_arena *arena, TgsJsonValue *v, TgsTypesAsset **out, size_t *out_len)
{
    *out = 0;
    *out_len = 0;
    if (!v || v->kind != TGS_JSON_ARRAY) return false;
    size_t len = v->data.array.len;
    TgsTypesAsset *items = (TgsTypesAsset *)tgs_arena_alloc(
        arena, (len ? len : 1) * sizeof(TgsTypesAsset), 8);
    if (!items) return false;
    for (size_t i = 0; i < len; i++) {
        if (!tgs_parser_parse_asset(arena, v->data.array.items[i], &items[i])) return false;
    }
    *out = items;
    *out_len = len;
    return true;
}

static bool dj_shapes_from_value(tgs_arena *arena, TgsJsonValue *v, TgsTypesShape **out, size_t *out_len)
{
    *out = 0;
    *out_len = 0;
    if (!v || v->kind != TGS_JSON_ARRAY) return false;
    size_t len = v->data.array.len;
    TgsTypesShape *items = (TgsTypesShape *)tgs_arena_alloc(
        arena, (len ? len : 1) * sizeof(TgsTypesShape), 8);
    if (!items) return false;
    size_t kept = 0;
    for (size_t i = 0; i < len; i++) {
        if (tgs_parser_parse_shape(arena, v->data.array.items[i], &items[kept])) kept++;
    }
    *out = items;
    *out_len = kept;
    return true;
}

static bool dj_masks_from_value(tgs_arena *arena, TgsJsonValue *v, TgsTypesMask **out, size_t *out_len)
{
    *out = 0;
    *out_len = 0;
    if (!v || v->kind != TGS_JSON_ARRAY) return false;
    size_t len = v->data.array.len;
    TgsTypesMask *items = (TgsTypesMask *)tgs_arena_alloc(
        arena, (len ? len : 1) * sizeof(TgsTypesMask), 8);
    if (!items) return false;
    for (size_t i = 0; i < len; i++) {
        items[i] = tgs_parser_parse_mask(arena, v->data.array.items[i]);
    }
    *out = items;
    *out_len = len;
    return true;
}

static bool dj_layers_value(tgs_arena *arena, TgsJsonValue *v, TgsTypesLayer **out, size_t *out_len,
                            bool *is_some)
{
    *out = 0;
    *out_len = 0;
    *is_some = false;
    if (!dj_is_array(v)) return false;
    if (v->kind != TGS_JSON_ARRAY) return true;
    size_t len = v->data.array.len;
    if (len == 0) {
        TgsTypesLayer *items = (TgsTypesLayer *)tgs_arena_alloc(arena, sizeof(TgsTypesLayer), 8);
        if (!items) return false;
        *out = items;
        *is_some = true;
        return true;
    }
    if (!dj_is_object(v->data.array.items[0])) {
        *is_some = dj_layers_from_value(arena, v, out, out_len);
        return true;
    }
    TgsTypesLayer *items = (TgsTypesLayer *)tgs_arena_alloc(arena, len * sizeof(TgsTypesLayer), 8);
    if (!items) return false;
    size_t kept = 0;
    for (size_t i = 0; i < len; i++) {
        TgsJsonValue *item = v->data.array.items[i];
        if (dj_is_object(item)) {
            bool some = false;
            if (!dj_layer(arena, item, &items[kept], &some)) return false;
            if (some) kept++;
        } else {
            dj_layer_init(&items[kept]);
            dj_default_transform(arena, &items[kept].transform);
            kept++;
        }
    }
    *out = items;
    *out_len = kept;
    *is_some = true;
    return true;
}

static bool dj_assets_value(tgs_arena *arena, TgsJsonValue *v, TgsTypesAsset **out, size_t *out_len,
                            bool *is_some)
{
    *out = 0;
    *out_len = 0;
    *is_some = false;
    if (!dj_is_array(v)) return false;
    if (v->kind != TGS_JSON_ARRAY) return true;
    size_t len = v->data.array.len;
    if (len == 0) {
        TgsTypesAsset *items = (TgsTypesAsset *)tgs_arena_alloc(arena, sizeof(TgsTypesAsset), 8);
        if (!items) return false;
        *out = items;
        *is_some = true;
        return true;
    }
    if (!dj_is_object(v->data.array.items[0])) {
        *is_some = dj_assets_from_value(arena, v, out, out_len);
        return true;
    }
    TgsTypesAsset *items = (TgsTypesAsset *)tgs_arena_alloc(arena, len * sizeof(TgsTypesAsset), 8);
    if (!items) return false;
    for (size_t i = 0; i < len; i++) {
        if (!dj_asset(arena, v->data.array.items[i], &items[i])) return false;
    }
    *out = items;
    *out_len = len;
    *is_some = true;
    return true;
}

static bool dj_shapes_value(tgs_arena *arena, TgsJsonValue *v, TgsTypesShape **out, size_t *out_len,
                            bool *is_some)
{
    *out = 0;
    *out_len = 0;
    *is_some = false;
    if (!dj_is_array(v)) return false;
    if (v->kind != TGS_JSON_ARRAY) return true;
    size_t len = v->data.array.len;
    if (len == 0) {
        TgsTypesShape *items = (TgsTypesShape *)tgs_arena_alloc(arena, sizeof(TgsTypesShape), 8);
        if (!items) return false;
        *out = items;
        *is_some = true;
        return true;
    }
    if (!dj_is_object(v->data.array.items[0])) {
        *is_some = dj_shapes_from_value(arena, v, out, out_len);
        return true;
    }
    TgsTypesShape *items = (TgsTypesShape *)tgs_arena_alloc(arena, len * sizeof(TgsTypesShape), 8);
    if (!items) return false;
    size_t kept = 0;
    for (size_t i = 0; i < len; i++) {
        TgsJsonValue *item = v->data.array.items[i];
        if (!dj_is_object(item)) continue;
        bool some = false;
        if (!dj_shape(arena, item, &items[kept], &some)) return false;
        if (some) kept++;
    }
    *out = items;
    *out_len = kept;
    *is_some = true;
    return true;
}

static bool dj_masks_value(tgs_arena *arena, TgsJsonValue *v, TgsTypesMask **out, size_t *out_len,
                           bool *is_some)
{
    *out = 0;
    *out_len = 0;
    *is_some = false;
    if (!dj_is_array(v)) return true;
    if (v->kind != TGS_JSON_ARRAY) return true;
    *is_some = dj_masks_from_value(arena, v, out, out_len);
    return true;
}

static bool dj_is_finite(double v)
{
    uint64_t bits = 0;
    tgs_memcpy(&bits, &v, sizeof bits);
    return ((bits >> 52) & 0x7ffu) != 0x7ffu;
}

static bool dj_vert_pair_ok(const TgsJsonValue *el, double out[2])
{
    if (!el) {
        out[0] = 0.0;
        out[1] = 0.0;
        return true;
    }
    if (el->kind == TGS_JSON_NUMS) {
        if (tgs_json_nums_len(&el->data.nums) != 2) return false;
        double x = 0.0;
        double y = 0.0;
        if (!tgs_json_nums_get(&el->data.nums, 0, &x)) return false;
        if (!tgs_json_nums_get(&el->data.nums, 1, &y)) return false;
        if (!dj_is_finite(x) || !dj_is_finite(y)) return false;
        out[0] = x;
        out[1] = y;
        return true;
    }
    if (el->kind == TGS_JSON_ARRAY) {
        if (el->data.array.len != 2) return false;
        double x = 0.0;
        double y = 0.0;
        if (!tgs_json_as_f64(el->data.array.items[0], &x)) return false;
        if (!tgs_json_as_f64(el->data.array.items[1], &y)) return false;
        if (!dj_is_finite(x) || !dj_is_finite(y)) return false;
        out[0] = x;
        out[1] = y;
        return true;
    }
    return false;
}

static bool dj_vert_contour_from(tgs_arena *arena, const TgsJsonValue *v, TgsTypesVertContour *out)
{
    tgs_memset(out, 0, sizeof *out);
    out->closed = TGS_TYPES_NO_I32;
    const TgsJsonArray *varr = tgs_json_as_array(tgs_json_get(v, DKEY("v")));
    if (!varr) return false;
    const TgsJsonArray *iarr = tgs_json_as_array(tgs_json_get(v, DKEY("i")));
    const TgsJsonArray *oarr = tgs_json_as_array(tgs_json_get(v, DKEY("o")));
    const TgsJsonValue *cv = tgs_json_get(v, DKEY("c"));
    if (cv) out->closed = (cv->kind == TGS_JSON_BOOL) ? (cv->data.boolean ? 1 : 0) : 1;
    size_t nv = varr->len;
    size_t ni = iarr ? iarr->len : 0;
    size_t no = oarr ? oarr->len : 0;
    out->nv = nv;
    out->ni = ni;
    out->no = no;
    size_t total = (nv + ni + no) * 2;
    double *flat = 0;
    if (total) {
        flat = (double *)tgs_arena_alloc(arena, total * sizeof(double), 8);
        if (!flat) return false;
    }
    size_t k = 0;
    double pair[2];
    for (size_t j = 0; j < nv; j++) {
        if (!dj_vert_pair_ok(varr->items[j], pair)) return false;
        flat[k++] = pair[0];
        flat[k++] = pair[1];
    }
    for (size_t j = 0; j < ni; j++) {
        if (!dj_vert_pair_ok(iarr->items[j], pair)) return false;
        flat[k++] = pair[0];
        flat[k++] = pair[1];
    }
    for (size_t j = 0; j < no; j++) {
        if (!dj_vert_pair_ok(oarr->items[j], pair)) return false;
        flat[k++] = pair[0];
        flat[k++] = pair[1];
    }
    out->flat = flat;
    out->flat_len = total;
    return true;
}

static bool dj_vert_shape_from(tgs_arena *arena, const TgsJsonValue *v, TgsTypesVertShape *out)
{
    tgs_memset(out, 0, sizeof *out);
    if (!v) return false;
    if (v->kind == TGS_JSON_OBJECT) {
        TgsTypesVertContour *contours = (TgsTypesVertContour *)tgs_arena_alloc(
            arena, sizeof(TgsTypesVertContour), 8);
        if (!contours) return false;
        if (!dj_vert_contour_from(arena, v, &contours[0])) return false;
        out->contours = contours;
        out->contours_len = 1;
        return true;
    }
    if (v->kind == TGS_JSON_ARRAY) {
        size_t len = v->data.array.len;
        TgsTypesVertContour *contours = (TgsTypesVertContour *)tgs_arena_alloc(
            arena, (len ? len : 1) * sizeof(TgsTypesVertContour), 8);
        if (!contours) return false;
        for (size_t i = 0; i < len; i++) {
            if (!dj_vert_contour_from(arena, v->data.array.items[i], &contours[i])) return false;
        }
        out->contours = contours;
        out->contours_len = len;
        return true;
    }
    return false;
}

static TgsTypesVertFast *dj_compile_verts_fast(tgs_arena *arena, const TgsTypesProperty *prop)
{
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    if (data->override_value.kind != 0 || data->x || data->y) return 0;
    TgsTypesVertFast *out = (TgsTypesVertFast *)tgs_arena_zalloc(arena, sizeof(TgsTypesVertFast), 8);
    if (!out) return 0;
    if (data->animated) {
        if (!data->keyframes || data->keyframes_len == 0) return 0;
        size_t len = data->keyframes_len;
        TgsTypesVertKf *kfs = (TgsTypesVertKf *)tgs_arena_zalloc(arena, len * sizeof(TgsTypesVertKf), 8);
        if (!kfs) return 0;
        for (size_t idx = 0; idx < len; idx++) {
            const TgsTypesKeyframe *kf = &data->keyframes[idx];
            if (kf->to || kf->ti) return 0;
            TgsTypesVertShape s;
            if (!dj_vert_shape_from(arena, kf->s, &s)) return 0;
            const TgsTypesKeyframe *next = idx + 1 < len ? &data->keyframes[idx + 1] : 0;
            TgsTypesVertShape e_eff;
            bool e_obj = false;
            if (kf->e && next && next->e) {
                if (!dj_vert_shape_from(arena, kf->e, &e_eff)) return 0;
                e_obj = kf->e->kind == TGS_JSON_OBJECT;
            } else if (next) {
                if (!dj_vert_shape_from(arena, next->s, &e_eff)) return 0;
                e_obj = next->s && next->s->kind == TGS_JSON_OBJECT;
            } else if (kf->e) {
                if (!dj_vert_shape_from(arena, kf->e, &e_eff)) return 0;
                e_obj = kf->e->kind == TGS_JSON_OBJECT;
            } else {
                e_eff = s;
                e_obj = true;
            }
            TgsTypesVertKf *item = &kfs[idx];
            item->t = kf->t;
            item->end_frame = kf->end_frame;
            item->hold = kf->hold;
            item->snap = !(kf->s && kf->s->kind == TGS_JSON_OBJECT) || !e_obj;
            item->s = s;
            TgsTypesVertShape *e = (TgsTypesVertShape *)tgs_arena_alloc(
                arena, sizeof(TgsTypesVertShape), 8);
            if (!e) return 0;
            *e = e_eff;
            item->e = e;
            item->easing_curve = kf->easing_curve;
        }
        out->animated = true;
        out->keyframes = kfs;
        out->keyframes_len = len;
        return out;
    }
    if (!dj_vert_shape_from(arena, data->value, &out->value)) return 0;
    out->animated = false;
    return out;
}

static const struct {
    const char *key;
    size_t len;
    size_t slot;
} dj_slot_keys[] = {
    {"p", 1, SP_P},  {"a", 1, SP_A},  {"s", 1, SP_S},  {"e", 1, SP_E},  {"o", 1, SP_O},
    {"c", 1, SP_C},  {"w", 1, SP_W},  {"pt", 2, SP_PT}, {"or", 2, SP_OR}, {"ir", 2, SP_IR},
    {"os", 2, SP_OS}, {"is", 2, SP_IS}, {"ks", 2, SP_KS}, {"rd", 2, SP_RD}, {"r", 1, SP_R},
    {"d", 1, SP_D},  {"h", 1, SP_H},
};

static bool dj_shape(tgs_arena *arena, TgsJsonValue *v, TgsTypesShape *out, bool *is_some)
{
    *is_some = false;
    if (!dj_is_object(v)) return false;
    TgsJsonValue *ty = 0;
    TgsJsonValue *nm = 0;
    TgsJsonValue *mn = 0;
    TgsJsonValue *ix = 0;
    TgsJsonValue *hd = 0;
    TgsJsonValue *t = 0;
    TgsJsonValue *m = 0;
    TgsJsonValue *sy = 0;
    TgsJsonValue *lc = 0;
    TgsJsonValue *lj = 0;
    TgsJsonValue *ml = 0;
    TgsJsonValue *mm = 0;
    TgsTypesShape *children = 0;
    size_t children_len = 0;
    bool children_some = false;
    DjPVal slots[DJ_SLOTS];
    tgs_memset(slots, 0, sizeof slots);
    TgsTypesTransform tr;
    tgs_memset(&tr, 0, sizeof tr);
    bool tr_truthy = false;
    bool tr_has = false;
    bool grad_has = false;
    double grad_color_points = TGS_TYPES_NO_F64;
    TgsTypesProperty grad_stops = dj_null_prop();
    for (size_t i = 0; i < v->data.object.len; i++) {
        TgsJsonEntry *entry = &v->data.object.entries[i];
        TgsJsonValue *val = entry->value;
        size_t slot = (size_t)-1;
        for (size_t j = 0; j < sizeof dj_slot_keys / sizeof dj_slot_keys[0]; j++) {
            if (tgs_json_str_eq_bytes(entry->key, dj_slot_keys[j].key, dj_slot_keys[j].len)) {
                slot = dj_slot_keys[j].slot;
                break;
            }
        }
        if (slot != (size_t)-1) {
            if (!dj_property_here(arena, val, &slots[slot])) return false;
            slots[slot].present = true;
        } else if (tgs_json_str_eq_bytes(entry->key, "ty", 2)) {
            ty = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "nm", 2)) {
            nm = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "mn", 2)) {
            mn = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "ix", 2)) {
            ix = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "hd", 2)) {
            hd = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "it", 2)) {
            if (!dj_shapes_value(arena, val, &children, &children_len, &children_some)) return false;
        } else if (tgs_json_str_eq_bytes(entry->key, "tr", 2)) {
            if (dj_is_object(val)) {
                if (!dj_transform_here(arena, val, &tr)) return false;
                tr_truthy = true;
                tr_has = true;
            } else {
                tr_truthy = tgs_jsutil_truthy(val);
                tr_has = tr_truthy;
                if (tr_truthy) dj_default_transform(arena, &tr);
            }
        } else if (tgs_json_str_eq_bytes(entry->key, "g", 1)) {
            if (!dj_gradient_here(arena, val, &grad_has, &grad_color_points, &grad_stops)) return false;
        } else if (tgs_json_str_eq_bytes(entry->key, "t", 1)) {
            t = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "m", 1)) {
            m = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "sy", 2)) {
            sy = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "lc", 2)) {
            lc = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "lj", 2)) {
            lj = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "ml", 2)) {
            ml = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "mm", 2)) {
            mm = val;
        }
    }
    if (tgs_jsutil_truthy(hd)) return true;
    dj_shape_init(out);
    out->shape_type = tgs_parser_shape_type_name(arena, ty);
    if (tgs_jsutil_truthy(nm)) tgs_jsutil_owned_opt_str(arena, nm, &out->name);
    if (tgs_jsutil_truthy(mn)) tgs_jsutil_owned_opt_str(arena, mn, &out->match_name);
    if (ix && !tgs_json_is_null(ix)) out->index = tgs_jsutil_number(ix);
    if (children_some) {
        out->children = children;
        out->children_len = children_len;
    }
    TgsJsonStr st = out->shape_type;
    if (dj_str_is(st, "trim", 4)) {
        if (slots[SP_S].present && slots[SP_S].truthy) out->start = dj_prop_box(arena, slots[SP_S].prop);
        if (slots[SP_E].present && slots[SP_E].truthy) out->end = dj_prop_box(arena, slots[SP_E].prop);
        if (slots[SP_O].present && slots[SP_O].truthy) out->offset = dj_prop_box(arena, slots[SP_O].prop);
        if (m && !tgs_json_is_null(m)) {
            out->trim_mode = tgs_jsutil_number(m) == 2.0 ? TGS_TYPES_TRIM_INDIVIDUALLY
                                                          : TGS_TYPES_TRIM_SIMULTANEOUSLY;
        }
        *is_some = true;
        return true;
    }
    if (dj_str_is(st, "fill", 4)) {
        if (slots[SP_C].present && slots[SP_C].truthy) out->color = dj_prop_box(arena, slots[SP_C].prop);
        if (slots[SP_O].present && slots[SP_O].truthy) out->opacity = dj_prop_box(arena, slots[SP_O].prop);
        if (slots[SP_R].present && slots[SP_R].has_number) {
            if (slots[SP_R].number == 2.0) out->fill_rule = TGS_TYPES_FILL_EVENODD;
            else if (slots[SP_R].number == 1.0) out->fill_rule = TGS_TYPES_FILL_WINDING;
        }
        *is_some = true;
        return true;
    }
    if (dj_str_is(st, "stroke", 6)) {
        if (slots[SP_C].present && slots[SP_C].truthy) out->color = dj_prop_box(arena, slots[SP_C].prop);
        if (slots[SP_O].present && slots[SP_O].truthy) out->opacity = dj_prop_box(arena, slots[SP_O].prop);
        if (slots[SP_W].present && slots[SP_W].truthy) out->stroke_width = dj_prop_box(arena, slots[SP_W].prop);
        if (lc && !tgs_json_is_null(lc)) out->line_cap = tgs_jsutil_number(lc);
        if (lj && !tgs_json_is_null(lj)) out->line_join = tgs_jsutil_number(lj);
        if (ml && !tgs_json_is_null(ml)) out->miter_limit = tgs_jsutil_number(ml);
        if (slots[SP_D].present && slots[SP_D].is_array) {
            TgsJsonValue *dv = tgs_types_prop(&slots[SP_D].prop)->value;
            dj_dashes_from(arena, dv, &out->dashes, &out->dashes_len);
        }
        *is_some = true;
        return true;
    }
    if (dj_str_is(st, "gradientFill", 12) || dj_str_is(st, "gradientStroke", 14)) {
        TgsTypesGradient *g = (TgsTypesGradient *)tgs_arena_zalloc(arena, sizeof(TgsTypesGradient), 8);
        if (!g) return false;
        g->gradient_type = TGS_TYPES_GRADIENT_LINEAR;
        if (t) {
            double tn = 0.0;
            if (tgs_json_as_f64(t, &tn) && tn == 2.0) g->gradient_type = TGS_TYPES_GRADIENT_RADIAL;
        }
        g->start_point = slots[SP_S].present ? slots[SP_S].prop : dj_null_prop();
        g->end_point = slots[SP_E].present ? slots[SP_E].prop : dj_null_prop();
        if (slots[SP_H].present && slots[SP_H].truthy) g->highlight_length = dj_prop_box(arena, slots[SP_H].prop);
        if (slots[SP_A].present && slots[SP_A].truthy) g->highlight_angle = dj_prop_box(arena, slots[SP_A].prop);
        g->color_points = grad_has ? grad_color_points : TGS_TYPES_NO_F64;
        g->stops = grad_has ? grad_stops : dj_null_prop();
        out->gradient = g;
        if (slots[SP_O].present && slots[SP_O].truthy) out->opacity = dj_prop_box(arena, slots[SP_O].prop);
        if (dj_str_is(st, "gradientStroke", 14)) {
            if (slots[SP_W].present && slots[SP_W].truthy) out->stroke_width = dj_prop_box(arena, slots[SP_W].prop);
            if (lc && !tgs_json_is_null(lc)) out->line_cap = tgs_jsutil_number(lc);
            if (lj && !tgs_json_is_null(lj)) out->line_join = tgs_jsutil_number(lj);
            if (ml && !tgs_json_is_null(ml)) out->miter_limit = tgs_jsutil_number(ml);
            if (slots[SP_D].present && slots[SP_D].is_array) {
                TgsJsonValue *dv = tgs_types_prop(&slots[SP_D].prop)->value;
                dj_dashes_from(arena, dv, &out->dashes, &out->dashes_len);
            }
        }
        *is_some = true;
        return true;
    }
    if (dj_str_is(st, "ellipse", 7)) {
        if (slots[SP_P].present && slots[SP_P].truthy) out->position = dj_prop_box(arena, slots[SP_P].prop);
        if (slots[SP_S].present && slots[SP_S].truthy) out->size = dj_prop_box(arena, slots[SP_S].prop);
        if (slots[SP_D].present && slots[SP_D].has_number) out->direction = slots[SP_D].number;
        *is_some = true;
        return true;
    }
    if (dj_str_is(st, "rect", 4)) {
        if (slots[SP_P].present && slots[SP_P].truthy) out->position = dj_prop_box(arena, slots[SP_P].prop);
        if (slots[SP_S].present && slots[SP_S].truthy) out->size = dj_prop_box(arena, slots[SP_S].prop);
        if (slots[SP_R].present && slots[SP_R].truthy) out->radius = dj_prop_box(arena, slots[SP_R].prop);
        if (slots[SP_D].present && slots[SP_D].has_number) out->direction = slots[SP_D].number;
        if (slots[SP_RD].present && slots[SP_RD].truthy) {
            TgsTypesShape *rd = (TgsTypesShape *)tgs_arena_zalloc(arena, sizeof(TgsTypesShape), 8);
            if (!rd) return false;
            dj_shape_init(rd);
            rd->shape_type = tgs_json_str("roundedCorner", 13);
            rd->radius = dj_prop_box(arena, slots[SP_RD].prop);
            out->rd = rd;
        }
        *is_some = true;
        return true;
    }
    if (dj_str_is(st, "roundedCorner", 13)) {
        if (slots[SP_R].present && slots[SP_R].truthy) out->radius = dj_prop_box(arena, slots[SP_R].prop);
        *is_some = true;
        return true;
    }
    if (dj_str_is(st, "path", 4)) {
        if (slots[SP_KS].present && slots[SP_KS].truthy) {
            out->verts_fast = dj_compile_verts_fast(arena, &slots[SP_KS].prop);
            out->vertices = dj_prop_box(arena, slots[SP_KS].prop);
        }
        *is_some = true;
        return true;
    }
    if (dj_str_is(st, "star", 4)) {
        if (slots[SP_P].present && slots[SP_P].truthy) out->position = dj_prop_box(arena, slots[SP_P].prop);
        if (sy) {
            double n = 0.0;
            if (tgs_json_as_f64(sy, &n)) out->star_type = n;
        }
        if (slots[SP_PT].present && slots[SP_PT].truthy) out->points = dj_prop_box(arena, slots[SP_PT].prop);
        if (slots[SP_R].present && slots[SP_R].truthy) out->rotation = dj_prop_box(arena, slots[SP_R].prop);
        if (slots[SP_OR].present && slots[SP_OR].truthy) out->outer_radius = dj_prop_box(arena, slots[SP_OR].prop);
        if (slots[SP_IR].present && slots[SP_IR].truthy) out->inner_radius = dj_prop_box(arena, slots[SP_IR].prop);
        if (slots[SP_OS].present && slots[SP_OS].nonnull) out->outer_roundness = dj_prop_box(arena, slots[SP_OS].prop);
        if (slots[SP_IS].present && slots[SP_IS].nonnull) out->inner_roundness = dj_prop_box(arena, slots[SP_IS].prop);
        *is_some = true;
        return true;
    }
    if (dj_str_is(st, "repeater", 8)) {
        if (slots[SP_C].present && slots[SP_C].truthy) out->copies = dj_prop_box(arena, slots[SP_C].prop);
        if (slots[SP_O].present && slots[SP_O].truthy) out->copies_offset = dj_prop_box(arena, slots[SP_O].prop);
        if (m) {
            double n = 0.0;
            if (tgs_json_as_f64(m, &n)) out->composite = n;
        }
        if (tr_truthy && tr_has) {
            out->transform = (TgsTypesTransform *)tgs_arena_alloc(
                arena, sizeof(TgsTypesTransform), 8);
            if (!out->transform) return false;
            *out->transform = tr;
        }
        *is_some = true;
        return true;
    }
    if (dj_str_is(st, "merge", 5)) {
        if (mm) {
            double n = 0.0;
            if (tgs_json_as_f64(mm, &n)) out->merge_mode = n;
        }
        *is_some = true;
        return true;
    }
    if (dj_str_is(st, "transform", 9)) {
        if (slots[SP_P].present && slots[SP_P].truthy) out->position = dj_prop_box(arena, slots[SP_P].prop);
        if (slots[SP_A].present && slots[SP_A].truthy) out->anchor = dj_prop_box(arena, slots[SP_A].prop);
        if (slots[SP_S].present && slots[SP_S].truthy) out->scale = dj_prop_box(arena, slots[SP_S].prop);
        if (slots[SP_R].present && slots[SP_R].truthy) out->rotation = dj_prop_box(arena, slots[SP_R].prop);
        if (slots[SP_O].present && slots[SP_O].truthy) out->opacity = dj_prop_box(arena, slots[SP_O].prop);
        *is_some = true;
        return true;
    }
    *is_some = true;
    return true;
}

static bool dj_layer(tgs_arena *arena, TgsJsonValue *v, TgsTypesLayer *out, bool *is_some)
{
    *is_some = false;
    if (!dj_is_object(v)) {
        dj_layer_init(out);
        dj_default_transform(arena, &out->transform);
        *is_some = true;
        return true;
    }
    TgsJsonValue *ind = 0;
    TgsJsonValue *parent = 0;
    TgsJsonValue *nm = 0;
    TgsJsonValue *ref_id = 0;
    TgsJsonValue *ip = 0;
    TgsJsonValue *op = 0;
    TgsJsonValue *st = 0;
    TgsJsonValue *sr = 0;
    TgsJsonValue *ao = 0;
    TgsJsonValue *ddd = 0;
    TgsJsonValue *bm = 0;
    TgsJsonValue *sc = 0;
    TgsJsonValue *sw = 0;
    TgsJsonValue *sh = 0;
    TgsJsonValue *lw = 0;
    TgsJsonValue *lh = 0;
    TgsJsonValue *tt = 0;
    TgsJsonValue *td = 0;
    TgsJsonValue *text = 0;
    TgsJsonValue *hd = 0;
    TgsJsonValue *ty = 0;
    bool ks_has = false;
    TgsTypesTransform ks;
    tgs_memset(&ks, 0, sizeof ks);
    DjPVal tm;
    tgs_memset(&tm, 0, sizeof tm);
    bool tm_has = false;
    TgsTypesMask *masks = 0;
    size_t masks_len = 0;
    bool masks_some = false;
    TgsTypesShape *shapes = 0;
    size_t shapes_len = 0;
    bool shapes_some = false;
    for (size_t i = 0; i < v->data.object.len; i++) {
        TgsJsonEntry *entry = &v->data.object.entries[i];
        TgsJsonValue *val = entry->value;
        if (tgs_json_str_eq_bytes(entry->key, "ind", 3)) {
            ind = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "parent", 6)) {
            parent = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "ks", 2)) {
            if (dj_is_object(val)) {
                if (!dj_transform_here(arena, val, &ks)) return false;
                ks_has = true;
            } else {
                ks_has = false;
            }
        } else if (tgs_json_str_eq_bytes(entry->key, "nm", 2)) {
            nm = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "refId", 5)) {
            ref_id = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "ip", 2)) {
            ip = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "op", 2)) {
            op = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "st", 2)) {
            st = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "sr", 2)) {
            sr = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "ao", 2)) {
            ao = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "ddd", 3)) {
            ddd = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "bm", 2)) {
            bm = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "sc", 2)) {
            sc = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "sw", 2)) {
            sw = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "sh", 2)) {
            sh = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "w", 1)) {
            lw = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "h", 1)) {
            lh = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "tt", 2)) {
            tt = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "td", 2)) {
            td = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "tm", 2)) {
            if (!dj_property_here(arena, val, &tm)) return false;
            tm_has = true;
        } else if (tgs_json_str_eq_bytes(entry->key, "masksProperties", 15)) {
            if (!dj_masks_value(arena, val, &masks, &masks_len, &masks_some)) return false;
        } else if (tgs_json_str_eq_bytes(entry->key, "t", 1)) {
            text = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "shapes", 6)) {
            if (!dj_shapes_value(arena, val, &shapes, &shapes_len, &shapes_some)) return false;
        } else if (tgs_json_str_eq_bytes(entry->key, "hd", 2)) {
            hd = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "ty", 2)) {
            ty = val;
        }
    }
    if (parent && !tgs_json_is_null(parent) && tgs_jsutil_strict_eq(parent, ind)) return true;
    dj_layer_init(out);
    if (ind) out->index = tgs_jsutil_number(ind);
    out->layer_type = tgs_parser_layer_type_of(arena, ty);
    if (ks_has) {
        out->transform = ks;
    } else {
        dj_default_transform(arena, &out->transform);
    }
    if (tgs_jsutil_truthy(nm)) tgs_jsutil_owned_opt_str(arena, nm, &out->name);
    if (parent && !tgs_json_is_null(parent)) out->parent_index = tgs_jsutil_number(parent);
    if (tgs_jsutil_truthy(ref_id)) tgs_jsutil_owned_opt_str(arena, ref_id, &out->ref_id);
    if (ip && !tgs_json_is_null(ip)) out->in_frame = tgs_jsutil_number(ip);
    if (op && !tgs_json_is_null(op)) out->out_frame = tgs_jsutil_number(op);
    if (st && !tgs_json_is_null(st)) out->start_time = tgs_jsutil_number(st);
    if (sr && !tgs_json_is_null(sr)) out->stretch = tgs_jsutil_number(sr);
    if (ao && !tgs_json_is_null(ao)) out->auto_orient = tgs_jsutil_number(ao);
    if (tgs_jsutil_truthy(ddd)) out->is3d = 1;
    if (bm && !tgs_json_is_null(bm)) out->blend_mode = tgs_jsutil_number(bm);
    if (tgs_jsutil_truthy(sc)) tgs_jsutil_owned_opt_str(arena, sc, &out->solid_color);
    if (sw && !tgs_json_is_null(sw)) out->solid_width = tgs_jsutil_number(sw);
    if (sh && !tgs_json_is_null(sh)) out->solid_height = tgs_jsutil_number(sh);
    if (lw && !tgs_json_is_null(lw)) out->layer_width = tgs_jsutil_number(lw);
    if (lh && !tgs_json_is_null(lh)) out->layer_height = tgs_jsutil_number(lh);
    if (tt && !tgs_json_is_null(tt)) {
        TgsJsonStr key = tgs_jsutil_str(arena, tt);
        if (tgs_json_str_eq_bytes(key, "1", 1)) out->matte_type = TGS_TYPES_MATTE_ALPHA;
        else if (tgs_json_str_eq_bytes(key, "2", 1)) out->matte_type = TGS_TYPES_MATTE_ALPHA_INV;
        else if (tgs_json_str_eq_bytes(key, "3", 1)) out->matte_type = TGS_TYPES_MATTE_LUMA;
        else if (tgs_json_str_eq_bytes(key, "4", 1)) out->matte_type = TGS_TYPES_MATTE_LUMA_INV;
        else out->matte_type = TGS_TYPES_MATTE_NONE;
    }
    if (td && !tgs_json_is_null(td)) out->matte_target = 1;
    if (tm_has && tm.truthy) out->time_remap = dj_prop_box(arena, tm.prop);
    if (masks_some) {
        out->masks = masks;
        out->masks_len = masks_len;
    }
    if (tgs_jsutil_truthy(text)) {
        TgsTypesText tmp;
        if (tgs_parser_parse_text(arena, text, &tmp)) {
            out->text = (TgsTypesText *)tgs_arena_alloc(arena, sizeof(TgsTypesText), 8);
            if (!out->text) return false;
            *out->text = tmp;
        }
    }
    if (shapes_some) {
        out->shapes = shapes;
        out->shapes_len = shapes_len;
    }
    if (tgs_jsutil_truthy(hd)) {
        out->layer_type = TGS_TYPES_LAYER_NULL;
        out->hidden = 1;
        out->shapes = 0;
        out->shapes_len = 0;
        out->masks = 0;
        out->masks_len = 0;
        out->text = 0;
        out->ref_id = tgs_types_no_str();
        out->matte_type = TGS_TYPES_MATTE_NONE;
        out->matte_target = TGS_TYPES_NO_BOOL;
    }
    *is_some = true;
    return true;
}

static bool dj_asset(tgs_arena *arena, TgsJsonValue *v, TgsTypesAsset *out)
{
    dj_asset_init(out);
    if (!dj_is_object(v)) return true;
    TgsJsonValue *id = 0;
    TgsJsonValue *width = 0;
    TgsJsonValue *height = 0;
    TgsJsonValue *u = 0;
    TgsJsonValue *p = 0;
    TgsTypesLayer *layers = 0;
    size_t layers_len = 0;
    bool layers_some = false;
    for (size_t i = 0; i < v->data.object.len; i++) {
        TgsJsonEntry *entry = &v->data.object.entries[i];
        if (tgs_json_str_eq_bytes(entry->key, "id", 2)) {
            id = entry->value;
        } else if (tgs_json_str_eq_bytes(entry->key, "w", 1)) {
            width = entry->value;
        } else if (tgs_json_str_eq_bytes(entry->key, "h", 1)) {
            height = entry->value;
        } else if (tgs_json_str_eq_bytes(entry->key, "u", 1)) {
            u = entry->value;
        } else if (tgs_json_str_eq_bytes(entry->key, "p", 1)) {
            p = entry->value;
        } else if (tgs_json_str_eq_bytes(entry->key, "layers", 6)) {
            if (dj_is_array(entry->value)) {
                if (!dj_layers_value(arena, entry->value, &layers, &layers_len, &layers_some)) return false;
            } else {
                layers = 0;
                layers_len = 0;
                layers_some = false;
            }
        }
    }
    tgs_jsutil_owned_opt_str(arena, id, &out->id);
    if (width && !tgs_json_is_null(width)) out->width = tgs_jsutil_number(width);
    if (height && !tgs_json_is_null(height)) out->height = tgs_jsutil_number(height);
    tgs_jsutil_owned_opt_str(arena, u, &out->u);
    tgs_jsutil_owned_opt_str(arena, p, &out->p);
    if (layers_some) {
        out->layers = layers;
        out->layers_len = layers_len;
    }
    return true;
}

static bool dj_animation(tgs_arena *arena, TgsJsonValue *json, TgsTypesAnimation *out, bool *layers_ok)
{
    tgs_memset(out, 0, sizeof *out);
    bool ok = false;
    bool *ok_out = layers_ok ? layers_ok : &ok;
    *ok_out = false;
    if (!dj_is_object(json)) return true;
    TgsTypesLayer *layers = 0;
    size_t layers_len = 0;
    TgsTypesAsset *assets = 0;
    size_t assets_len = 0;
    TgsJsonValue *w = 0;
    TgsJsonValue *h = 0;
    TgsJsonValue *fr = 0;
    TgsJsonValue *ip = 0;
    TgsJsonValue *op = 0;
    TgsJsonValue *nm = 0;
    TgsJsonValue *ver = 0;
    TgsJsonValue *tgs = 0;
    TgsJsonValue *ddd = 0;
    TgsJsonValue *markers = 0;
    for (size_t i = 0; i < json->data.object.len; i++) {
        TgsJsonEntry *entry = &json->data.object.entries[i];
        TgsJsonValue *val = entry->value;
        if (tgs_json_str_eq_bytes(entry->key, "layers", 6)) {
            if (dj_is_array(val)) {
                *ok_out = true;
                bool some = false;
                if (!dj_layers_value(arena, val, &layers, &layers_len, &some)) return false;
                if (!some) {
                    layers = 0;
                    layers_len = 0;
                }
            } else {
                layers = 0;
                layers_len = 0;
                *ok_out = false;
            }
        } else if (tgs_json_str_eq_bytes(entry->key, "assets", 6)) {
            if (dj_is_array(val)) {
                bool some = false;
                if (!dj_assets_value(arena, val, &assets, &assets_len, &some)) return false;
                if (!some) {
                    assets = 0;
                    assets_len = 0;
                }
            } else {
                assets = 0;
                assets_len = 0;
            }
        } else if (tgs_json_str_eq_bytes(entry->key, "w", 1)) {
            w = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "h", 1)) {
            h = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "fr", 2)) {
            fr = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "ip", 2)) {
            ip = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "op", 2)) {
            op = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "nm", 2)) {
            nm = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "v", 1)) {
            ver = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "tgs", 3)) {
            tgs = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "ddd", 3)) {
            ddd = val;
        } else if (tgs_json_str_eq_bytes(entry->key, "markers", 7)) {
            markers = val;
        }
    }
    double fps = dj_truthy_or(fr, 30.0);
    out->in_frame = dj_truthy_or(ip, 0.0);
    out->out_frame = dj_truthy_or(op, 0.0);
    out->width = dj_truthy_or(w, 512.0);
    out->height = dj_truthy_or(h, 512.0);
    out->fps = fps;
    out->duration = (out->out_frame - out->in_frame) / fps;
    out->layers = layers;
    out->layers_len = layers_len;
    out->assets = assets;
    out->assets_len = assets_len;
    tgs_jsutil_owned_opt_str(arena, nm, &out->name);
    tgs_jsutil_owned_opt_str(arena, ver, &out->version);
    out->tgs = tgs && tgs->kind == TGS_JSON_NUMBER && tgs->data.number == 1.0;
    out->is3d = ddd && ddd->kind == TGS_JSON_NUMBER && ddd->data.number == 1.0;
    tgs_parser_parse_markers(arena, markers, &out->markers, &out->markers_len);
    return true;
}

bool tgs_direct_parse_animation(tgs_arena *arena, TgsJsonValue *json, TgsTypesAnimation *out,
                               bool *layers_ok)
{
    if (!arena || !json || !out) return false;
    return dj_animation(arena, json, out, layers_ok);
}

