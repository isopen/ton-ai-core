#include "tgs_parser.h"

#include "tgs_direct.h"
#include "tgs_inflate.h"
#include "tgs_jsutil.h"
#include "tgs_keyframes.h"
#include "tgs_prof.h"
#include "tgs_serialize.h"

#define PKEY(lit) tgs_json_str(lit, sizeof(lit) - 1)

struct TgsParserModel {
    tgs_arena arena;
    TgsTypesAnimation animation;
    size_t refs;
    size_t bytes;
};

#define MODEL_CACHE_BYTES_MAX ((size_t)16 << 20)

typedef struct {
    char *key;
    size_t key_len;
    TgsParserModel *model;
    uint64_t age;
} TgsParserCacheEntry;

static struct {
    double size;
    TgsParserCacheEntry *entries;
    size_t len;
    size_t cap;
    uint64_t tick;
    size_t bytes;
} tgs_parser_cache = {10.0, 0, 0, 0, 0, 0};

static void parser_model_release(TgsParserModel *model)
{
    if (!model) return;
    if (model->refs > 1) {
        model->refs--;
        return;
    }
    tgs_arena_destroy(&model->arena);
    tgs_free(model, sizeof *model);
}

static TgsParserModel *parser_model_new(void)
{
    TgsParserModel *model = (TgsParserModel *)tgs_malloc(sizeof *model);
    if (!model) return 0;
    tgs_memset(model, 0, sizeof *model);
    tgs_arena_init(&model->arena, 65536);
    model->refs = 1;
    return model;
}

static bool parser_key_eq(const char *a, size_t alen, const char *b, size_t blen)
{
    if (alen != blen) return false;
    for (size_t i = 0; i < alen; i++) {
        if (a[i] != b[i]) return false;
    }
    return true;
}

static size_t parser_cache_find(const char *key, size_t key_len)
{
    for (size_t i = 0; i < tgs_parser_cache.len; i++) {
        if (parser_key_eq(tgs_parser_cache.entries[i].key, tgs_parser_cache.entries[i].key_len, key, key_len)) {
            return i;
        }
    }
    return (size_t)-1;
}

static void parser_cache_remove(size_t index)
{
    TgsParserCacheEntry *entry = &tgs_parser_cache.entries[index];
    if (entry->model) {
        size_t bytes = entry->model->bytes;
        tgs_parser_cache.bytes = tgs_parser_cache.bytes >= bytes ? tgs_parser_cache.bytes - bytes : 0;
    }
    parser_model_release(entry->model);
    if (entry->key) tgs_free(entry->key, entry->key_len ? entry->key_len : 1);
    for (size_t i = index + 1; i < tgs_parser_cache.len; i++) {
        tgs_parser_cache.entries[i - 1] = tgs_parser_cache.entries[i];
    }
    tgs_parser_cache.len--;
}

static void parser_cache_clear(void)
{
    for (size_t i = 0; i < tgs_parser_cache.len; i++) {
        TgsParserCacheEntry *entry = &tgs_parser_cache.entries[i];
        parser_model_release(entry->model);
        if (entry->key) tgs_free(entry->key, entry->key_len ? entry->key_len : 1);
    }
    tgs_parser_cache.len = 0;
    tgs_parser_cache.bytes = 0;
}

static TgsParserModel *parser_cache_peek(const char *key, size_t key_len)
{
    size_t index = parser_cache_find(key, key_len);
    if (index == (size_t)-1) return 0;
    return tgs_parser_cache.entries[index].model;
}

static bool parser_cache_put(const char *key, size_t key_len, TgsParserModel *model)
{
    if (tgs_parser_cache.size <= 0.0) return false;
    size_t index = parser_cache_find(key, key_len);
    if (index != (size_t)-1) {
        TgsParserCacheEntry *entry = &tgs_parser_cache.entries[index];
        if (entry->model) {
            size_t bytes = entry->model->bytes;
            tgs_parser_cache.bytes = tgs_parser_cache.bytes >= bytes ? tgs_parser_cache.bytes - bytes : 0;
        }
        parser_model_release(entry->model);
        entry->model = model;
        tgs_parser_cache.bytes += model->bytes;
        entry->age = ++tgs_parser_cache.tick;
    } else {
        if (tgs_parser_cache.len == tgs_parser_cache.cap) {
            size_t cap = tgs_parser_cache.cap ? tgs_parser_cache.cap * 2 : 8;
            TgsParserCacheEntry *entries = (TgsParserCacheEntry *)tgs_realloc_sized(
                tgs_parser_cache.entries, tgs_parser_cache.cap * sizeof(TgsParserCacheEntry),
                cap * sizeof(TgsParserCacheEntry));
            if (!entries) return false;
            tgs_parser_cache.entries = entries;
            tgs_parser_cache.cap = cap;
        }
        char *copy = (char *)tgs_malloc(key_len ? key_len : 1);
        if (!copy) return false;
        if (key_len) tgs_memcpy(copy, key, key_len);
        TgsParserCacheEntry *entry = &tgs_parser_cache.entries[tgs_parser_cache.len];
        entry->key = copy;
        entry->key_len = key_len;
        entry->model = model;
        tgs_parser_cache.bytes += model->bytes;
        entry->age = ++tgs_parser_cache.tick;
        tgs_parser_cache.len++;
    }
    while ((double)tgs_parser_cache.len > tgs_parser_cache.size
        || (tgs_parser_cache.bytes > MODEL_CACHE_BYTES_MAX && tgs_parser_cache.len > 1)) {
        size_t oldest = 0;
        for (size_t i = 1; i < tgs_parser_cache.len; i++) {
            if (tgs_parser_cache.entries[i].age < tgs_parser_cache.entries[oldest].age) oldest = i;
        }
        parser_cache_remove(oldest);
    }
    return true;
}

void tgs_parser_configure_model_cache_size(double size)
{
    tgs_parser_cache.size = size > 0.0 ? size : 0.0;
    if (tgs_parser_cache.size == 0.0) parser_cache_clear();
}

static const char *parser_options_key(const TgsParserOptions *options, size_t *key_len)
{
    *key_len = 0;
    if (!options || !options->key || options->key_len == 0) return 0;
    *key_len = options->key_len;
    return options->key;
}

static void parser_shape_init(TgsTypesShape *s)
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

static void parser_layer_init(TgsTypesLayer *l)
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

static void parser_text_init(TgsTypesText *t)
{
    tgs_memset(t, 0, sizeof *t);
    t->font_size = TGS_TYPES_NO_F64;
    t->justify = TGS_TYPES_NO_F64;
    t->line_height = TGS_TYPES_NO_F64;
    t->tracking = TGS_TYPES_NO_F64;
    t->stroke_width = TGS_TYPES_NO_F64;
}

static void parser_text_kf_init(TgsTypesTextKeyframe *k)
{
    tgs_memset(k, 0, sizeof *k);
    k->font_size = TGS_TYPES_NO_F64;
    k->justify = TGS_TYPES_NO_F64;
    k->line_height = TGS_TYPES_NO_F64;
    k->tracking = TGS_TYPES_NO_F64;
    k->stroke_width = TGS_TYPES_NO_F64;
}

static void parser_asset_init(TgsTypesAsset *a)
{
    tgs_memset(a, 0, sizeof *a);
    a->width = TGS_TYPES_NO_F64;
    a->height = TGS_TYPES_NO_F64;
}

static TgsTypesProperty *parser_empty_prop(tgs_arena *arena)
{
    return tgs_types_prop_new(arena);
}

static TgsTypesProperty *parser_prop_value(tgs_arena *arena, TgsJsonValue *v)
{
    TgsTypesProperty *p = tgs_types_prop_new(arena);
    if (!p) return 0;
    *p = tgs_keyframes_parse_value(arena, v);
    return p;
}

static TgsTypesProperty *parser_take_prop(tgs_arena *arena, TgsJsonValue *obj, const char *key, size_t key_len)
{
    return parser_prop_value(arena, tgs_json_take(arena, obj, tgs_json_str(key, key_len)));
}

static double parser_truthy_or(const TgsJsonValue *v, double def)
{
    if (tgs_jsutil_truthy(v)) return tgs_jsutil_number(v);
    return def;
}

TgsJsonStr tgs_parser_shape_type_name(tgs_arena *arena, const TgsJsonValue *ty)
{
    if (!ty) return tgs_json_str("", 0);
    if (ty->kind == TGS_JSON_STRING) {
        TgsJsonStr raw = ty->data.string;
        if (tgs_json_str_eq_bytes(raw, "gr", 2)) return tgs_json_str("group", 5);
        if (tgs_json_str_eq_bytes(raw, "rc", 2)) return tgs_json_str("rect", 4);
        if (tgs_json_str_eq_bytes(raw, "el", 2)) return tgs_json_str("ellipse", 7);
        if (tgs_json_str_eq_bytes(raw, "sh", 2)) return tgs_json_str("path", 4);
        if (tgs_json_str_eq_bytes(raw, "fl", 2)) return tgs_json_str("fill", 4);
        if (tgs_json_str_eq_bytes(raw, "sr", 2)) return tgs_json_str("star", 4);
        if (tgs_json_str_eq_bytes(raw, "mm", 2)) return tgs_json_str("merge", 5);
        if (tgs_json_str_eq_bytes(raw, "tm", 2)) return tgs_json_str("trim", 4);
        if (tgs_json_str_eq_bytes(raw, "rp", 2)) return tgs_json_str("repeater", 8);
        if (tgs_json_str_eq_bytes(raw, "gs", 2)) return tgs_json_str("gradientStroke", 14);
        if (tgs_json_str_eq_bytes(raw, "gf", 2)) return tgs_json_str("gradientFill", 12);
        if (tgs_json_str_eq_bytes(raw, "st", 2)) return tgs_json_str("stroke", 6);
        if (tgs_json_str_eq_bytes(raw, "rd", 2)) return tgs_json_str("roundedCorner", 13);
        if (tgs_json_str_eq_bytes(raw, "tr", 2)) return tgs_json_str("transform", 9);
        return raw;
    }
    return tgs_jsutil_owned_str(arena, ty);
}

TgsTypesLayerType tgs_parser_layer_type_of(tgs_arena *arena, const TgsJsonValue *ty)
{
    if (!ty) return TGS_TYPES_LAYER_SHAPE;
    TgsJsonStr key = tgs_jsutil_str(arena, ty);
    if (tgs_json_str_eq_bytes(key, "0", 1)) return TGS_TYPES_LAYER_PRECOMP;
    if (tgs_json_str_eq_bytes(key, "1", 1)) return TGS_TYPES_LAYER_SOLID;
    if (tgs_json_str_eq_bytes(key, "2", 1)) return TGS_TYPES_LAYER_IMAGE;
    if (tgs_json_str_eq_bytes(key, "3", 1)) return TGS_TYPES_LAYER_NULL;
    if (tgs_json_str_eq_bytes(key, "4", 1)) return TGS_TYPES_LAYER_SHAPE;
    if (tgs_json_str_eq_bytes(key, "5", 1)) return TGS_TYPES_LAYER_TEXT;
    return TGS_TYPES_LAYER_SHAPE;
}

static void parser_parse_transform(tgs_arena *arena, TgsJsonValue *ks, TgsTypesTransform *out)
{
    tgs_memset(out, 0, sizeof *out);
    if (!ks) {
        out->opacity = parser_empty_prop(arena);
        out->rotation = parser_empty_prop(arena);
        out->position = parser_empty_prop(arena);
        out->anchor = parser_empty_prop(arena);
        out->scale = parser_empty_prop(arena);
        return;
    }
    out->opacity = parser_take_prop(arena, ks, "o", 1);
    out->rotation = parser_take_prop(arena, ks, "r", 1);
    out->position = parser_take_prop(arena, ks, "p", 1);
    out->anchor = parser_take_prop(arena, ks, "a", 1);
    out->scale = parser_take_prop(arena, ks, "s", 1);
    if (tgs_jsutil_truthy(tgs_json_get(ks, PKEY("sk")))) out->skew = parser_take_prop(arena, ks, "sk", 2);
    if (tgs_jsutil_truthy(tgs_json_get(ks, PKEY("sa")))) out->skew_axis = parser_take_prop(arena, ks, "sa", 2);
    if (tgs_jsutil_truthy(tgs_json_get(ks, PKEY("so")))) out->start_opacity = parser_take_prop(arena, ks, "so", 2);
    if (tgs_jsutil_truthy(tgs_json_get(ks, PKEY("eo")))) out->end_opacity = parser_take_prop(arena, ks, "eo", 2);
}

static TgsTypesGradient parser_parse_gradient(tgs_arena *arena, TgsJsonValue *s)
{
    TgsTypesGradient g;
    tgs_memset(&g, 0, sizeof g);
    g.color_points = TGS_TYPES_NO_F64;
    TgsJsonValue *gv = tgs_json_take(arena, s, PKEY("g"));
    if (gv) {
        const TgsJsonValue *pv = tgs_json_get(gv, PKEY("p"));
        double n = 0.0;
        if (pv && tgs_json_as_f64(pv, &n)) g.color_points = n;
        g.stops = tgs_keyframes_parse_value(arena, tgs_json_take(arena, gv, PKEY("k")));
    } else {
        g.stops = tgs_keyframes_parse_value(arena, 0);
    }
    const TgsJsonValue *tv = tgs_json_get(s, PKEY("t"));
    double tn = 0.0;
    g.gradient_type = (tv && tgs_json_as_f64(tv, &tn) && tn == 2.0) ? TGS_TYPES_GRADIENT_RADIAL
                                                                  : TGS_TYPES_GRADIENT_LINEAR;
    g.start_point = tgs_keyframes_parse_value(arena, tgs_json_take(arena, s, PKEY("s")));
    g.end_point = tgs_keyframes_parse_value(arena, tgs_json_take(arena, s, PKEY("e")));
    if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("h")))) g.highlight_length = parser_take_prop(arena, s, "h", 1);
    if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("a")))) g.highlight_angle = parser_take_prop(arena, s, "a", 1);
    return g;
}

static bool parser_dashes(tgs_arena *arena, TgsJsonValue *d, TgsTypesDash **out, size_t *out_len)
{
    *out = 0;
    *out_len = 0;
    if (!d || d->kind != TGS_JSON_ARRAY) return false;
    size_t len = d->data.array.len;
    TgsTypesDash *items = (TgsTypesDash *)tgs_arena_alloc(arena, (len ? len : 1) * sizeof(TgsTypesDash), 8);
    if (!items) return false;
    for (size_t i = 0; i < len; i++) {
        TgsJsonValue *item = d->data.array.items[i];
        tgs_memset(&items[i], 0, sizeof items[i]);
        tgs_jsutil_owned_opt_str(arena, tgs_json_get(item, PKEY("n")), &items[i].name);
        items[i].value = tgs_keyframes_parse_value(arena, tgs_json_take(arena, item, PKEY("v")));
    }
    *out = items;
    *out_len = len;
    return true;
}

bool tgs_parser_parse_shape(tgs_arena *arena, TgsJsonValue *s, TgsTypesShape *out)
{
    if (!tgs_jsutil_is_object(s)) return false;
    if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("hd")))) return false;
    parser_shape_init(out);
    out->shape_type = tgs_parser_shape_type_name(arena, tgs_json_get(s, PKEY("ty")));
    const TgsJsonValue *v = tgs_json_get(s, PKEY("nm"));
    if (tgs_jsutil_truthy(v)) tgs_jsutil_owned_opt_str(arena, v, &out->name);
    v = tgs_json_get(s, PKEY("mn"));
    if (tgs_jsutil_truthy(v)) tgs_jsutil_owned_opt_str(arena, v, &out->match_name);
    v = tgs_json_get(s, PKEY("ix"));
    if (v && !tgs_json_is_null(v)) out->index = tgs_jsutil_number(v);
    if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("it")))) {
        TgsJsonValue *it = tgs_json_take(arena, s, PKEY("it"));
        if (it && it->kind == TGS_JSON_ARRAY) {
            size_t len = it->data.array.len;
            TgsTypesShape *children = (TgsTypesShape *)tgs_arena_alloc(
                arena, (len ? len : 1) * sizeof(TgsTypesShape), 8);
            if (!children) return false;
            size_t kept = 0;
            for (size_t i = 0; i < len; i++) {
                if (tgs_parser_parse_shape(arena, it->data.array.items[i], &children[kept])) kept++;
            }
            out->children = children;
            out->children_len = kept;
        }
    }
    TgsJsonStr ty = out->shape_type;
    if (tgs_json_str_eq_bytes(ty, "trim", 4)) {
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("s")))) out->start = parser_take_prop(arena, s, "s", 1);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("e")))) out->end = parser_take_prop(arena, s, "e", 1);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("o")))) out->offset = parser_take_prop(arena, s, "o", 1);
        v = tgs_json_get(s, PKEY("m"));
        if (v && !tgs_json_is_null(v)) {
            out->trim_mode = tgs_jsutil_number(v) == 2.0 ? TGS_TYPES_TRIM_INDIVIDUALLY
                                                          : TGS_TYPES_TRIM_SIMULTANEOUSLY;
        }
        return true;
    }
    if (tgs_json_str_eq_bytes(ty, "fill", 4)) {
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("c")))) out->color = parser_take_prop(arena, s, "c", 1);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("o")))) out->opacity = parser_take_prop(arena, s, "o", 1);
        v = tgs_json_get(s, PKEY("r"));
        if (v && v->kind == TGS_JSON_NUMBER) {
            if (v->data.number == 2.0) out->fill_rule = TGS_TYPES_FILL_EVENODD;
            else if (v->data.number == 1.0) out->fill_rule = TGS_TYPES_FILL_WINDING;
        }
        return true;
    }
    if (tgs_json_str_eq_bytes(ty, "stroke", 6)) {
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("c")))) out->color = parser_take_prop(arena, s, "c", 1);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("o")))) out->opacity = parser_take_prop(arena, s, "o", 1);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("w")))) out->stroke_width = parser_take_prop(arena, s, "w", 1);
        v = tgs_json_get(s, PKEY("lc"));
        if (v && !tgs_json_is_null(v)) out->line_cap = tgs_jsutil_number(v);
        v = tgs_json_get(s, PKEY("lj"));
        if (v && !tgs_json_is_null(v)) out->line_join = tgs_jsutil_number(v);
        v = tgs_json_get(s, PKEY("ml"));
        if (v && !tgs_json_is_null(v)) out->miter_limit = tgs_jsutil_number(v);
        parser_dashes(arena, tgs_json_take(arena, s, PKEY("d")), &out->dashes, &out->dashes_len);
        return true;
    }
    if (tgs_json_str_eq_bytes(ty, "gradientFill", 12) || tgs_json_str_eq_bytes(ty, "gradientStroke", 14)) {
        TgsTypesGradient *g = (TgsTypesGradient *)tgs_arena_zalloc(arena, sizeof(TgsTypesGradient), 8);
        if (!g) return false;
        *g = parser_parse_gradient(arena, s);
        out->gradient = g;
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("o")))) out->opacity = parser_take_prop(arena, s, "o", 1);
        if (tgs_json_str_eq_bytes(ty, "gradientStroke", 14)) {
            if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("w")))) out->stroke_width = parser_take_prop(arena, s, "w", 1);
            v = tgs_json_get(s, PKEY("lc"));
            if (v && !tgs_json_is_null(v)) out->line_cap = tgs_jsutil_number(v);
            v = tgs_json_get(s, PKEY("lj"));
            if (v && !tgs_json_is_null(v)) out->line_join = tgs_jsutil_number(v);
            v = tgs_json_get(s, PKEY("ml"));
            if (v && !tgs_json_is_null(v)) out->miter_limit = tgs_jsutil_number(v);
            parser_dashes(arena, tgs_json_take(arena, s, PKEY("d")), &out->dashes, &out->dashes_len);
        }
        return true;
    }
    if (tgs_json_str_eq_bytes(ty, "ellipse", 7)) {
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("p")))) out->position = parser_take_prop(arena, s, "p", 1);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("s")))) out->size = parser_take_prop(arena, s, "s", 1);
        v = tgs_json_get(s, PKEY("d"));
        if (v && v->kind == TGS_JSON_NUMBER) out->direction = v->data.number;
        return true;
    }
    if (tgs_json_str_eq_bytes(ty, "rect", 4)) {
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("p")))) out->position = parser_take_prop(arena, s, "p", 1);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("s")))) out->size = parser_take_prop(arena, s, "s", 1);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("r")))) out->radius = parser_take_prop(arena, s, "r", 1);
        v = tgs_json_get(s, PKEY("d"));
        if (v && v->kind == TGS_JSON_NUMBER) out->direction = v->data.number;
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("rd")))) {
            TgsTypesShape *rd = (TgsTypesShape *)tgs_arena_zalloc(arena, sizeof(TgsTypesShape), 8);
            if (!rd) return false;
            parser_shape_init(rd);
            rd->shape_type = tgs_json_str("roundedCorner", 13);
            rd->radius = parser_take_prop(arena, s, "rd", 2);
            out->rd = rd;
        }
        return true;
    }
    if (tgs_json_str_eq_bytes(ty, "roundedCorner", 13)) {
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("r")))) out->radius = parser_take_prop(arena, s, "r", 1);
        return true;
    }
    if (tgs_json_str_eq_bytes(ty, "path", 4)) {
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("ks")))) out->vertices = parser_take_prop(arena, s, "ks", 2);
        return true;
    }
    if (tgs_json_str_eq_bytes(ty, "star", 4)) {
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("p")))) out->position = parser_take_prop(arena, s, "p", 1);
        v = tgs_json_get(s, PKEY("sy"));
        if (v && v->kind == TGS_JSON_NUMBER) out->star_type = v->data.number;
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("pt")))) out->points = parser_take_prop(arena, s, "pt", 2);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("r")))) out->rotation = parser_take_prop(arena, s, "r", 1);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("or")))) out->outer_radius = parser_take_prop(arena, s, "or", 2);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("ir")))) out->inner_radius = parser_take_prop(arena, s, "ir", 2);
        TgsJsonValue *os = tgs_json_take(arena, s, PKEY("os"));
        if (os && !tgs_json_is_null(os)) out->outer_roundness = parser_prop_value(arena, os);
        TgsJsonValue *is = tgs_json_take(arena, s, PKEY("is"));
        if (is && !tgs_json_is_null(is)) out->inner_roundness = parser_prop_value(arena, is);
        return true;
    }
    if (tgs_json_str_eq_bytes(ty, "repeater", 8)) {
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("c")))) out->copies = parser_take_prop(arena, s, "c", 1);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("o")))) out->copies_offset = parser_take_prop(arena, s, "o", 1);
        v = tgs_json_get(s, PKEY("m"));
        if (v && v->kind == TGS_JSON_NUMBER) out->composite = v->data.number;
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("tr")))) {
            TgsJsonValue *tr = tgs_json_take(arena, s, PKEY("tr"));
            out->transform = (TgsTypesTransform *)tgs_arena_zalloc(arena, sizeof(TgsTypesTransform), 8);
            if (!out->transform) return false;
            parser_parse_transform(arena, tr, out->transform);
        }
        return true;
    }
    if (tgs_json_str_eq_bytes(ty, "merge", 5)) {
        v = tgs_json_get(s, PKEY("mm"));
        if (v && v->kind == TGS_JSON_NUMBER) out->merge_mode = v->data.number;
        return true;
    }
    if (tgs_json_str_eq_bytes(ty, "transform", 9)) {
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("p")))) out->position = parser_take_prop(arena, s, "p", 1);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("a")))) out->anchor = parser_take_prop(arena, s, "a", 1);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("s")))) out->scale = parser_take_prop(arena, s, "s", 1);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("r")))) out->rotation = parser_take_prop(arena, s, "r", 1);
        if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("o")))) out->opacity = parser_take_prop(arena, s, "o", 1);
        return true;
    }
    return true;
}

TgsTypesMask tgs_parser_parse_mask(tgs_arena *arena, TgsJsonValue *m)
{
    TgsTypesMask out;
    tgs_memset(&out, 0, sizeof out);
    const TgsJsonValue *mode_raw = tgs_json_get(m, PKEY("mode"));
    TgsJsonStr mode_key = tgs_json_str("a", 1);
    if (tgs_jsutil_truthy(mode_raw)) mode_key = tgs_jsutil_str(arena, mode_raw);
    if (tgs_json_str_eq_bytes(mode_key, "s", 1)) out.mode = TGS_TYPES_MASK_SUBTRACT;
    else if (tgs_json_str_eq_bytes(mode_key, "i", 1)) out.mode = TGS_TYPES_MASK_INTERSECT;
    else if (tgs_json_str_eq_bytes(mode_key, "f", 1)) out.mode = TGS_TYPES_MASK_DIFFERENCE;
    else if (tgs_json_str_eq_bytes(mode_key, "n", 1)) out.mode = TGS_TYPES_MASK_NONE;
    else if (tgs_json_str_eq_bytes(mode_key, "a", 1)) out.mode = TGS_TYPES_MASK_ADD;
    else out.mode = TGS_TYPES_MASK_NONE;
    tgs_jsutil_owned_opt_str(arena, tgs_json_get(m, PKEY("nm")), &out.name);
    const TgsJsonValue *inv = tgs_json_get(m, PKEY("inv"));
    out.inverted = inv && inv->kind == TGS_JSON_BOOL && inv->data.boolean;
    out.path = tgs_keyframes_parse_value(arena, tgs_json_take(arena, m, PKEY("pt")));
    out.opacity = tgs_keyframes_parse_value(arena, tgs_json_take(arena, m, PKEY("o")));
    out.expand = tgs_keyframes_parse_value(arena, tgs_json_take(arena, m, PKEY("x")));
    return out;
}

bool tgs_parser_parse_text(tgs_arena *arena, const TgsJsonValue *t, TgsTypesText *out)
{
    parser_text_init(out);
    const TgsJsonValue *d = tgs_json_get(t, PKEY("d"));
    const TgsJsonValue *k = d ? tgs_json_get(d, PKEY("k")) : 0;
    const TgsJsonArray *karr = k ? tgs_json_as_array(k) : 0;
    const TgsJsonValue *kf = (karr && karr->len) ? karr->items[0] : 0;
    const TgsJsonValue *s = kf ? tgs_json_get(kf, PKEY("s")) : 0;
    if (!tgs_jsutil_truthy(s)) return false;
    out->text = tgs_jsutil_owned_str(arena, tgs_json_get(s, PKEY("t")));
    const TgsJsonValue *v = tgs_json_get(s, PKEY("s"));
    if (v && !tgs_json_is_null(v)) out->font_size = tgs_jsutil_number(v);
    if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("f")))) {
        tgs_jsutil_owned_opt_str(arena, tgs_json_get(s, PKEY("f")), &out->font_family);
    }
    if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("fc")))) {
        tgs_jsutil_f64_vec(arena, tgs_json_get(s, PKEY("fc")), &out->fill_color, &out->fill_color_len);
    }
    v = tgs_json_get(s, PKEY("j"));
    if (v && !tgs_json_is_null(v)) out->justify = tgs_jsutil_number(v);
    v = tgs_json_get(s, PKEY("lh"));
    if (v && !tgs_json_is_null(v)) out->line_height = tgs_jsutil_number(v);
    v = tgs_json_get(s, PKEY("ls"));
    if (v && !tgs_json_is_null(v)) out->tracking = tgs_jsutil_number(v);
    if (tgs_jsutil_truthy(tgs_json_get(s, PKEY("sc")))) {
        tgs_jsutil_f64_vec(arena, tgs_json_get(s, PKEY("sc")), &out->stroke_color, &out->stroke_color_len);
    }
    v = tgs_json_get(s, PKEY("sw"));
    if (v && !tgs_json_is_null(v)) out->stroke_width = tgs_jsutil_number(v);
    if (karr && karr->len > 1) {
        TgsTypesTextKeyframe *kfs = (TgsTypesTextKeyframe *)tgs_arena_zalloc(
            arena, karr->len * sizeof(TgsTypesTextKeyframe), 8);
        if (!kfs) return true;
        size_t count = 0;
        for (size_t i = 0; i < karr->len; i++) {
            const TgsJsonValue *item = karr->items[i];
            if (!tgs_jsutil_truthy(item)) continue;
            const TgsJsonValue *tv = tgs_json_get(item, PKEY("t"));
            if (!tv || tgs_json_is_null(tv)) continue;
            const TgsJsonValue *sv = tgs_json_get(item, PKEY("s"));
            if (!tgs_jsutil_truthy(sv)) continue;
            TgsTypesTextKeyframe *doc = &kfs[count];
            parser_text_kf_init(doc);
            doc->at = tgs_jsutil_number_of(tv);
            doc->text = tgs_jsutil_owned_str(arena, tgs_json_get(sv, PKEY("t")));
            const TgsJsonValue *x = tgs_json_get(sv, PKEY("s"));
            if (x && !tgs_json_is_null(x)) doc->font_size = tgs_jsutil_number(x);
            if (tgs_jsutil_truthy(tgs_json_get(sv, PKEY("f")))) {
                tgs_jsutil_owned_opt_str(arena, tgs_json_get(sv, PKEY("f")), &doc->font_family);
            }
            if (tgs_jsutil_truthy(tgs_json_get(sv, PKEY("fc")))) {
                tgs_jsutil_f64_vec(arena, tgs_json_get(sv, PKEY("fc")), &doc->fill_color, &doc->fill_color_len);
            }
            x = tgs_json_get(sv, PKEY("j"));
            if (x && !tgs_json_is_null(x)) doc->justify = tgs_jsutil_number(x);
            x = tgs_json_get(sv, PKEY("lh"));
            if (x && !tgs_json_is_null(x)) doc->line_height = tgs_jsutil_number(x);
            x = tgs_json_get(sv, PKEY("ls"));
            if (x && !tgs_json_is_null(x)) doc->tracking = tgs_jsutil_number(x);
            if (tgs_jsutil_truthy(tgs_json_get(sv, PKEY("sc")))) {
                tgs_jsutil_f64_vec(arena, tgs_json_get(sv, PKEY("sc")), &doc->stroke_color,
                                   &doc->stroke_color_len);
            }
            x = tgs_json_get(sv, PKEY("sw"));
            if (x && !tgs_json_is_null(x)) doc->stroke_width = tgs_jsutil_number(x);
            count++;
        }
        for (size_t i = 1; i < count; i++) {
            TgsTypesTextKeyframe key = kfs[i];
            size_t j = i;
            while (j > 0 && kfs[j - 1].at > key.at) {
                kfs[j] = kfs[j - 1];
                j--;
            }
            kfs[j] = key;
        }
        if (count > 1) {
            out->keyframes = kfs;
            out->keyframes_len = count;
        }
    }
    return true;
}

bool tgs_parser_parse_layer(tgs_arena *arena, TgsJsonValue *l, TgsTypesLayer *out)
{
    parser_layer_init(out);
    const TgsJsonValue *parent_raw = tgs_json_get(l, PKEY("parent"));
    if (parent_raw && !tgs_json_is_null(parent_raw)
        && tgs_jsutil_strict_eq(parent_raw, tgs_json_get(l, PKEY("ind")))) {
        return false;
    }
    double parent_index = TGS_TYPES_NO_F64;
    if (parent_raw && !tgs_json_is_null(parent_raw)) parent_index = tgs_jsutil_number(parent_raw);
    TgsJsonValue *ks = tgs_json_take(arena, l, PKEY("ks"));
    const TgsJsonValue *v = tgs_json_get(l, PKEY("ind"));
    if (v) out->index = tgs_jsutil_number(v);
    out->layer_type = tgs_parser_layer_type_of(arena, tgs_json_get(l, PKEY("ty")));
    parser_parse_transform(arena, ks, &out->transform);
    v = tgs_json_get(l, PKEY("nm"));
    if (tgs_jsutil_truthy(v)) tgs_jsutil_owned_opt_str(arena, v, &out->name);
    out->parent_index = parent_index;
    v = tgs_json_get(l, PKEY("refId"));
    if (tgs_jsutil_truthy(v)) tgs_jsutil_owned_opt_str(arena, v, &out->ref_id);
    v = tgs_json_get(l, PKEY("ip"));
    if (v && !tgs_json_is_null(v)) out->in_frame = tgs_jsutil_number(v);
    v = tgs_json_get(l, PKEY("op"));
    if (v && !tgs_json_is_null(v)) out->out_frame = tgs_jsutil_number(v);
    v = tgs_json_get(l, PKEY("st"));
    if (v && !tgs_json_is_null(v)) out->start_time = tgs_jsutil_number(v);
    v = tgs_json_get(l, PKEY("sr"));
    if (v && !tgs_json_is_null(v)) out->stretch = tgs_jsutil_number(v);
    v = tgs_json_get(l, PKEY("ao"));
    if (v && !tgs_json_is_null(v)) out->auto_orient = tgs_jsutil_number(v);
    if (tgs_jsutil_truthy(tgs_json_get(l, PKEY("ddd")))) out->is3d = 1;
    v = tgs_json_get(l, PKEY("bm"));
    if (v && !tgs_json_is_null(v)) out->blend_mode = tgs_jsutil_number(v);
    v = tgs_json_get(l, PKEY("sc"));
    if (tgs_jsutil_truthy(v)) tgs_jsutil_owned_opt_str(arena, v, &out->solid_color);
    v = tgs_json_get(l, PKEY("sw"));
    if (v && !tgs_json_is_null(v)) out->solid_width = tgs_jsutil_number(v);
    v = tgs_json_get(l, PKEY("sh"));
    if (v && !tgs_json_is_null(v)) out->solid_height = tgs_jsutil_number(v);
    v = tgs_json_get(l, PKEY("w"));
    if (v && !tgs_json_is_null(v)) out->layer_width = tgs_jsutil_number(v);
    v = tgs_json_get(l, PKEY("h"));
    if (v && !tgs_json_is_null(v)) out->layer_height = tgs_jsutil_number(v);
    v = tgs_json_get(l, PKEY("tt"));
    if (v && !tgs_json_is_null(v)) {
        TgsJsonStr key = tgs_jsutil_str(arena, v);
        if (tgs_json_str_eq_bytes(key, "1", 1)) out->matte_type = TGS_TYPES_MATTE_ALPHA;
        else if (tgs_json_str_eq_bytes(key, "2", 1)) out->matte_type = TGS_TYPES_MATTE_ALPHA_INV;
        else if (tgs_json_str_eq_bytes(key, "3", 1)) out->matte_type = TGS_TYPES_MATTE_LUMA;
        else if (tgs_json_str_eq_bytes(key, "4", 1)) out->matte_type = TGS_TYPES_MATTE_LUMA_INV;
        else out->matte_type = TGS_TYPES_MATTE_NONE;
    }
    v = tgs_json_get(l, PKEY("td"));
    if (v && !tgs_json_is_null(v)) out->matte_target = 1;
    if (tgs_jsutil_truthy(tgs_json_get(l, PKEY("tm")))) out->time_remap = parser_take_prop(arena, l, "tm", 2);
    TgsJsonValue *masks = tgs_json_take(arena, l, PKEY("masksProperties"));
    if (masks && masks->kind == TGS_JSON_ARRAY) {
        size_t len = masks->data.array.len;
        out->masks = (TgsTypesMask *)tgs_arena_alloc(arena, (len ? len : 1) * sizeof(TgsTypesMask), 8);
        if (!out->masks) return false;
        for (size_t i = 0; i < len; i++) out->masks[i] = tgs_parser_parse_mask(arena, masks->data.array.items[i]);
        out->masks_len = len;
    }
    v = tgs_json_get(l, PKEY("t"));
    if (tgs_jsutil_truthy(v)) {
        TgsTypesText text;
        if (tgs_parser_parse_text(arena, v, &text)) {
            out->text = (TgsTypesText *)tgs_arena_alloc(arena, sizeof(TgsTypesText), 8);
            if (!out->text) return false;
            *out->text = text;
        }
    }
    TgsJsonValue *shapes = tgs_json_take(arena, l, PKEY("shapes"));
    if (shapes && shapes->kind == TGS_JSON_ARRAY) {
        size_t len = shapes->data.array.len;
        out->shapes = (TgsTypesShape *)tgs_arena_alloc(arena, (len ? len : 1) * sizeof(TgsTypesShape), 8);
        if (!out->shapes) return false;
        size_t kept = 0;
        for (size_t i = 0; i < len; i++) {
            if (tgs_parser_parse_shape(arena, shapes->data.array.items[i], &out->shapes[kept])) kept++;
        }
        out->shapes_len = kept;
    }
    if (tgs_jsutil_truthy(tgs_json_get(l, PKEY("hd")))) {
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
    return true;
}

bool tgs_parser_parse_markers(tgs_arena *arena, const TgsJsonValue *markers, TgsTypesMarker **out,
                              size_t *out_len)
{
    *out = 0;
    *out_len = 0;
    if (!markers || markers->kind != TGS_JSON_ARRAY) return false;
    size_t len = markers->data.array.len;
    TgsTypesMarker *items = (TgsTypesMarker *)tgs_arena_alloc(
        arena, (len ? len : 1) * sizeof(TgsTypesMarker), 8);
    if (!items) return false;
    for (size_t i = 0; i < len; i++) {
        const TgsJsonValue *m = markers->data.array.items[i];
        tgs_memset(&items[i], 0, sizeof items[i]);
        double start = 0.0;
        double dr = 0.0;
        tgs_jsutil_strict_number(tgs_json_get(m, PKEY("tm")), &start);
        tgs_jsutil_strict_number(tgs_json_get(m, PKEY("dr")), &dr);
        items[i].start_frame = start;
        items[i].end_frame = start + dr;
        tgs_jsutil_owned_opt_str(arena, tgs_json_get(m, PKEY("cm")), &items[i].name);
    }
    *out = items;
    *out_len = len;
    return true;
}

bool tgs_parser_parse_asset(tgs_arena *arena, TgsJsonValue *a, TgsTypesAsset *out)
{
    parser_asset_init(out);
    TgsJsonValue *layers = tgs_json_take(arena, a, PKEY("layers"));
    if (layers && layers->kind == TGS_JSON_ARRAY) {
        size_t len = layers->data.array.len;
        out->layers = (TgsTypesLayer *)tgs_arena_alloc(arena, (len ? len : 1) * sizeof(TgsTypesLayer), 8);
        if (!out->layers) return false;
        size_t kept = 0;
        for (size_t i = 0; i < len; i++) {
            if (tgs_parser_parse_layer(arena, layers->data.array.items[i], &out->layers[kept])) kept++;
        }
        out->layers_len = kept;
    }
    tgs_jsutil_owned_opt_str(arena, tgs_json_get(a, PKEY("id")), &out->id);
    const TgsJsonValue *v = tgs_json_get(a, PKEY("w"));
    if (v && !tgs_json_is_null(v)) out->width = tgs_jsutil_number(v);
    v = tgs_json_get(a, PKEY("h"));
    if (v && !tgs_json_is_null(v)) out->height = tgs_jsutil_number(v);
    tgs_jsutil_owned_opt_str(arena, tgs_json_get(a, PKEY("u")), &out->u);
    tgs_jsutil_owned_opt_str(arena, tgs_json_get(a, PKEY("p")), &out->p);
    return true;
}

bool tgs_parser_build_animation(tgs_arena *arena, TgsJsonValue *data, TgsTypesAnimation *out)
{
    tgs_memset(out, 0, sizeof *out);
    TgsJsonValue *layers = tgs_json_take(arena, data, PKEY("layers"));
    if (layers && layers->kind == TGS_JSON_ARRAY) {
        size_t len = layers->data.array.len;
        out->layers = (TgsTypesLayer *)tgs_arena_alloc(arena, (len ? len : 1) * sizeof(TgsTypesLayer), 8);
        if (!out->layers) return false;
        size_t kept = 0;
        for (size_t i = 0; i < len; i++) {
            if (tgs_parser_parse_layer(arena, layers->data.array.items[i], &out->layers[kept])) kept++;
        }
        out->layers_len = kept;
    }
    TgsJsonValue *assets = tgs_json_take(arena, data, PKEY("assets"));
    if (assets && assets->kind == TGS_JSON_ARRAY) {
        size_t len = assets->data.array.len;
        out->assets = (TgsTypesAsset *)tgs_arena_alloc(arena, (len ? len : 1) * sizeof(TgsTypesAsset), 8);
        if (!out->assets) return false;
        for (size_t i = 0; i < len; i++) {
            if (!tgs_parser_parse_asset(arena, assets->data.array.items[i], &out->assets[i])) return false;
        }
        out->assets_len = len;
    }
    out->in_frame = parser_truthy_or(tgs_json_get(data, PKEY("ip")), 0.0);
    out->out_frame = parser_truthy_or(tgs_json_get(data, PKEY("op")), 0.0);
    out->width = parser_truthy_or(tgs_json_get(data, PKEY("w")), 512.0);
    out->height = parser_truthy_or(tgs_json_get(data, PKEY("h")), 512.0);
    out->fps = parser_truthy_or(tgs_json_get(data, PKEY("fr")), 30.0);
    out->duration = (out->out_frame - out->in_frame) / out->fps;
    tgs_jsutil_owned_opt_str(arena, tgs_json_get(data, PKEY("nm")), &out->name);
    tgs_jsutil_owned_opt_str(arena, tgs_json_get(data, PKEY("v")), &out->version);
    const TgsJsonValue *v = tgs_json_get(data, PKEY("tgs"));
    out->tgs = v && v->kind == TGS_JSON_NUMBER && v->data.number == 1.0;
    v = tgs_json_get(data, PKEY("ddd"));
    out->is3d = v && v->kind == TGS_JSON_NUMBER && v->data.number == 1.0;
    tgs_parser_parse_markers(arena, tgs_json_get(data, PKEY("markers")), &out->markers, &out->markers_len);
    return true;
}

static TgsParserModel *parser_parse_model(const char *json, size_t len, const TgsParserOptions *options,
                                          bool shared)
{
    size_t key_len = 0;
    const char *key = parser_options_key(options, &key_len);
    if (key) {
        TgsParserModel *hit = parser_cache_peek(key, key_len);
        if (hit) {
            if (!shared) hit->refs++;
            return hit;
        }
    }
    TgsParserModel *model = parser_model_new();
    if (!model) return 0;
    TgsJsonValue *root = 0;
    if (!tgs_json_parse(json, len, &model->arena, &root)) {
        parser_model_release(model);
        return 0;
    }
    bool layers_ok = false;
    const TgsJsonValue *layers = tgs_json_get(root, PKEY("layers"));
    layers_ok = layers && tgs_json_is_array(layers);
    if (!layers_ok || !tgs_parser_build_animation(&model->arena, root, &model->animation)) {
        parser_model_release(model);
        return 0;
    }
    model->bytes = tgs_arena_bytes(&model->arena);
    if (key) {
        if (!shared) model->refs++;
        if (!parser_cache_put(key, key_len, model) && !shared) model->refs--;
    }
    return model;
}

TgsParserModel *tgs_parser_parse(const char *json, size_t len, const TgsParserOptions *options)
{
    return parser_parse_model(json, len, options, false);
}

TgsParserModel *tgs_parser_parse_shared(const char *json, size_t len, const TgsParserOptions *options)
{
    return parser_parse_model(json, len, options, true);
}

const TgsTypesAnimation *tgs_parser_model_animation(const TgsParserModel *model)
{
    if (!model) return 0;
    return &model->animation;
}

TgsParserModel *tgs_parser_model_retain(TgsParserModel *model)
{
    if (model) model->refs++;
    return model;
}

void tgs_parser_model_free(TgsParserModel *model)
{
    parser_model_release(model);
}

bool tgs_parser_parse_lex(const char *json, size_t len, const TgsParserOptions *options)
{
    size_t key_len = 0;
    const char *key = parser_options_key(options, &key_len);
    TgsParserModel *model = parser_model_new();
    if (!model) return false;
    TgsJsonValue *root = 0;
    if (!tgs_json_parse(json, len, &model->arena, &root)) {
        parser_model_release(model);
        return false;
    }
    const TgsJsonValue *layers = tgs_json_get(root, PKEY("layers"));
    if (!layers || !tgs_json_is_array(layers)) {
        parser_model_release(model);
        return false;
    }
    if (key) {
        TgsParserModel *hit = parser_cache_peek(key, key_len);
        if (hit) {
            parser_model_release(model);
            return true;
        }
    }
    if (!tgs_parser_build_animation(&model->arena, root, &model->animation)) {
        parser_model_release(model);
        return false;
    }
    model->bytes = tgs_arena_bytes(&model->arena);
    if (key && parser_cache_put(key, key_len, model)) return true;
    tgs_parser_model_free(model);
    return true;
}

bool tgs_parser_parts(const char *json, size_t len, double out[4])
{
    if (out) {
        out[0] = 0.0;
        out[1] = 0.0;
        out[2] = 0.0;
        out[3] = 0.0;
    }
    TgsParserModel *model = parser_model_new();
    if (!model) return false;
    TgsJsonValue *root = 0;
    double t0 = tgs_clock_now();
    bool json_ok = tgs_json_parse(json, len, &model->arena, &root);
    double t_json = tgs_clock_now() - t0;
    if (!json_ok) {
        parser_model_release(model);
        return false;
    }
    const TgsJsonValue *layers = tgs_json_get(root, PKEY("layers"));
    if (!layers || !tgs_json_is_array(layers)) {
        parser_model_release(model);
        return false;
    }
    double t1 = tgs_clock_now();
    bool build_ok = tgs_parser_build_animation(&model->arena, root, &model->animation);
    double t_build = tgs_clock_now() - t1;
    if (!build_ok) {
        parser_model_release(model);
        return false;
    }
    double t2 = tgs_clock_now();
    tgs_buf buf = {0};
    bool ser_ok = tgs_serialize_animation(&buf, &model->animation);
    tgs_buf_free(&buf);
    double t_ser = tgs_clock_now() - t2;
    double t3 = tgs_clock_now();
    TgsJsonValue *ignored = 0;
    bool lex_ok = tgs_json_parse(json, len, &model->arena, &ignored);
    double t_lex = tgs_clock_now() - t3;
    parser_model_release(model);
    if (out) {
        out[0] = t_json;
        out[1] = t_build;
        out[2] = t_ser;
        out[3] = t_lex;
    }
    return ser_ok && lex_ok;
}

TgsParserModel *tgs_parser_load(const uint8_t *data, size_t len)
{
    tgs_buf buf = {0};
    if (tgs_inflate_tgs(data, len, &buf) != TGS_INFLATE_OK) {
        tgs_buf_free(&buf);
        return 0;
    }
    TgsParserModel *model = tgs_parser_parse((const char *)buf.data, buf.len, 0);
    tgs_buf_free(&buf);
    return model;
}

size_t tgs_parser_layer_info(const TgsTypesAnimation *anim, TgsTypesLayerInfo *out, size_t cap)
{
    if (!anim || !out || cap == 0) return 0;
    size_t count = anim->layers_len < cap ? anim->layers_len : cap;
    for (size_t i = 0; i < count; i++) {
        const TgsTypesLayer *layer = &anim->layers[i];
        out[i].name = layer->name;
        out[i].in_frame = tgs_types_has_f64(layer->in_frame) ? layer->in_frame : anim->in_frame;
        out[i].out_frame = tgs_types_has_f64(layer->out_frame) ? layer->out_frame : anim->out_frame;
    }
    return count;
}

static bool parser_is_finite(double v)
{
    uint64_t bits = 0;
    tgs_memcpy(&bits, &v, sizeof bits);
    return ((bits >> 52) & 0x7ffu) != 0x7ffu;
}

static double parser_floor(double v)
{
    if (!parser_is_finite(v)) return v;
    if (v >= 4503599627370496.0 || v <= -4503599627370496.0) return v;
    double t = (double)(int64_t)v;
    if (t > v) t -= 1.0;
    return t;
}

double tgs_parser_frame_at_pos(const TgsTypesAnimation *anim, double pos)
{
    if (!anim) return 0.0;
    if (!parser_is_finite(pos)) pos = 0.0;
    double total = anim->out_frame - anim->in_frame;
    double frame = anim->in_frame + parser_floor(pos * total);
    if (frame < anim->in_frame) frame = anim->in_frame;
    if (frame > anim->out_frame) frame = anim->out_frame;
    return frame;
}
