#include "tgs_framesig.h"

#include "tgs_cov_cache.h"
#include "tgs_json.h"
#include "tgs_keyframes.h"
#include "tgs_render.h"

#define TGS_FRAMESIG_MAX_DEPTH 32

typedef struct {
    double start;
    bool has_stretch;
    double stretch;
    const TgsTypesProperty *tm;
    double fps;
    double frames;
} TgsFramesigFrameMap;

typedef struct {
    const TgsTypesProperty *ptr;
    uint32_t off;
    uint16_t len;
} TgsFramesigSigProp;

typedef struct {
    double ip;
    double op;
    uint32_t off;
    uint16_t len;
} TgsFramesigVisEntry;

struct TgsFramesigPlan {
    TgsFramesigSigProp *props;
    size_t props_len;
    size_t props_cap;
    TgsFramesigVisEntry *vis;
    size_t vis_len;
    size_t vis_cap;
    TgsFramesigFrameMap *maps;
    size_t maps_len;
    size_t maps_cap;
    bool overflow;
};

typedef struct {
    TgsFramesigFrameMap *items;
    size_t len;
    size_t cap;
} TgsFramesigMapStack;

static tgs_arena framesig_arena;
static bool framesig_arena_ready;

static bool fs_is_finite(double v)
{
    uint64_t bits = 0;
    tgs_memcpy(&bits, &v, sizeof bits);
    return ((bits >> 52) & 0x7ffu) != 0x7ffu;
}

static double fs_trunc(double v)
{
    if (!fs_is_finite(v)) return v;
    if (v >= 4503599627370496.0 || v <= -4503599627370496.0) return v;
    return (double)(int64_t)v;
}

static double fs_round(double v)
{
    double t = fs_trunc(v);
    double f = v - t;
    if (f >= 0.5) {
        t += 1.0;
    } else if (f <= -0.5) {
        t -= 1.0;
    }
    return t;
}

static double fs_clamp(double v, double lo, double hi)
{
    if (v < lo) return lo;
    if (v > hi) return hi;
    return v;
}

static bool fs_reserve(void **ptr, size_t *cap, size_t elem, size_t need)
{
    if (*cap >= need) return true;
    size_t next = *cap ? *cap * 2 : 8;
    if (next < need) next = need;
    void *mem = tgs_realloc_sized(*ptr, *cap * elem, next * elem);
    if (!mem) return false;
    *ptr = mem;
    *cap = next;
    return true;
}

static void fs_hash_json(TgsCovCacheHasher128 *h, const TgsJsonValue *v)
{
    if (!v) {
        tgs_cov_cache_hasher128_mix(h, 0);
        return;
    }
    switch (v->kind) {
    case TGS_JSON_NULL:
        tgs_cov_cache_hasher128_mix(h, 0);
        return;
    case TGS_JSON_BOOL:
        tgs_cov_cache_hasher128_mix(h, 1);
        tgs_cov_cache_hasher128_mix(h, v->data.boolean ? 1u : 0u);
        return;
    case TGS_JSON_NUMBER:
        tgs_cov_cache_hasher128_mix(h, 2);
        tgs_cov_cache_hasher128_mix_f64(h, v->data.number);
        return;
    case TGS_JSON_STRING:
        tgs_cov_cache_hasher128_mix(h, 3);
        for (size_t i = 0; i < v->data.string.len; i++) {
            tgs_cov_cache_hasher128_mix(h, (uint32_t)(uint8_t)v->data.string.ptr[i]);
        }
        tgs_cov_cache_hasher128_mix(h, 0xffffffffu);
        return;
    case TGS_JSON_NUMS: {
        size_t len = tgs_json_nums_len(&v->data.nums);
        tgs_cov_cache_hasher128_mix(h, 4);
        tgs_cov_cache_hasher128_mix(h, (uint32_t)len);
        for (size_t i = 0; i < len; i++) {
            tgs_cov_cache_hasher128_mix_f64(h, v->data.nums.v[i]);
        }
        return;
    }
    case TGS_JSON_ARRAY:
        tgs_cov_cache_hasher128_mix(h, 5);
        tgs_cov_cache_hasher128_mix(h, (uint32_t)v->data.array.len);
        for (size_t i = 0; i < v->data.array.len; i++) {
            fs_hash_json(h, v->data.array.items[i]);
        }
        return;
    case TGS_JSON_OBJECT:
        tgs_cov_cache_hasher128_mix(h, 6);
        tgs_cov_cache_hasher128_mix(h, (uint32_t)v->data.object.len);
        for (size_t i = 0; i < v->data.object.len; i++) {
            const TgsJsonEntry *entry = &v->data.object.entries[i];
            for (size_t j = 0; j < entry->key.len; j++) {
                tgs_cov_cache_hasher128_mix(h, (uint32_t)(uint8_t)entry->key.ptr[j]);
            }
            tgs_cov_cache_hasher128_mix(h, 0xfffffffeu);
            fs_hash_json(h, entry->value);
        }
        return;
    }
}

static bool fs_prop_variable(const TgsTypesProperty *p)
{
    const TgsTypesPropertyData *data = tgs_types_prop(p);
    return data->animated || data->keyframes || data->override_value.kind != 0 || data->x || data->y;
}

static bool fs_prop_is_static(const TgsTypesProperty *p)
{
    const TgsTypesPropertyData *data = tgs_types_prop(p);
    return !data->animated && !data->keyframes && data->override_value.kind == 0;
}

static void fs_hash_prop_state(TgsCovCacheHasher128 *h, const TgsTypesProperty *prop, double frame)
{
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    if (data->override_value.kind != 0) {
        const TgsJsonValue *v = tgs_keyframes_interpolate_cow(&framesig_arena, prop, frame);
        fs_hash_json(h, v);
    } else {
        uint32_t seg = 0;
        uint64_t progress = 0;
        if (tgs_keyframes_state(prop, frame, &seg, &progress)) {
            tgs_cov_cache_hasher128_mix(h, seg);
            tgs_cov_cache_hasher128_mix_u64(h, progress);
        } else if (data->animated || data->keyframes) {
            const TgsJsonValue *v = tgs_keyframes_interpolate_cow(&framesig_arena, prop, frame);
            fs_hash_json(h, v);
        }
    }
    if (data->x && !fs_prop_is_static(data->x)) {
        fs_hash_prop_state(h, data->x, frame);
    }
    if (data->y && !fs_prop_is_static(data->y)) {
        fs_hash_prop_state(h, data->y, frame);
    }
}

static void fs_plan_add_prop(TgsFramesigPlan *plan, const TgsTypesProperty *p, const TgsFramesigMapStack *stack, size_t max_props)
{
    if (!fs_prop_variable(p)) return;
    if (plan->props_len >= max_props) {
        plan->overflow = true;
        return;
    }
    uint32_t off = (uint32_t)plan->maps_len;
    if (!fs_reserve((void **)&plan->maps, &plan->maps_cap, sizeof(TgsFramesigFrameMap), plan->maps_len + stack->len)) return;
    for (size_t i = 0; i < stack->len; i++) {
        plan->maps[plan->maps_len++] = stack->items[i];
    }
    if (!fs_reserve((void **)&plan->props, &plan->props_cap, sizeof(TgsFramesigSigProp), plan->props_len + 1)) return;
    plan->props[plan->props_len].ptr = p;
    plan->props[plan->props_len].off = off;
    plan->props[plan->props_len].len = (uint16_t)stack->len;
    plan->props_len++;
}

static void fs_plan_add_opt(TgsFramesigPlan *plan, const TgsTypesProperty *p, const TgsFramesigMapStack *stack, size_t max_props)
{
    if (p) fs_plan_add_prop(plan, p, stack, max_props);
}

static void fs_plan_add_transform(TgsFramesigPlan *plan, const TgsTypesTransform *tr, const TgsFramesigMapStack *stack, size_t max_props)
{
    const TgsTypesProperty *props[9];
    props[0] = tr->opacity;
    props[1] = tr->rotation;
    props[2] = tr->position;
    props[3] = tr->anchor;
    props[4] = tr->scale;
    props[5] = tr->skew;
    props[6] = tr->skew_axis;
    props[7] = tr->start_opacity;
    props[8] = tr->end_opacity;
    for (size_t i = 0; i < 9; i++) {
        fs_plan_add_opt(plan, props[i], stack, max_props);
    }
}

static void fs_plan_add_shape(TgsFramesigPlan *plan, const TgsTypesShape *shape, const TgsFramesigMapStack *stack, size_t max_props)
{
    const TgsTypesProperty *props[20];
    props[0] = shape->position;
    props[1] = shape->anchor;
    props[2] = shape->scale;
    props[3] = shape->rotation;
    props[4] = shape->opacity;
    props[5] = shape->size;
    props[6] = shape->radius;
    props[7] = shape->color;
    props[8] = shape->stroke_width;
    props[9] = shape->start;
    props[10] = shape->end;
    props[11] = shape->offset;
    props[12] = shape->vertices;
    props[13] = shape->outer_radius;
    props[14] = shape->inner_radius;
    props[15] = shape->outer_roundness;
    props[16] = shape->inner_roundness;
    props[17] = shape->points;
    props[18] = shape->copies;
    props[19] = shape->copies_offset;
    for (size_t i = 0; i < 20; i++) {
        fs_plan_add_opt(plan, props[i], stack, max_props);
    }
    if (shape->rd) {
        fs_plan_add_shape(plan, shape->rd, stack, max_props);
    }
    if (shape->gradient) {
        const TgsTypesGradient *g = shape->gradient;
        fs_plan_add_prop(plan, &g->stops, stack, max_props);
        fs_plan_add_prop(plan, &g->start_point, stack, max_props);
        fs_plan_add_prop(plan, &g->end_point, stack, max_props);
        fs_plan_add_opt(plan, g->highlight_length, stack, max_props);
        fs_plan_add_opt(plan, g->highlight_angle, stack, max_props);
    }
    if (shape->dashes) {
        for (size_t i = 0; i < shape->dashes_len; i++) {
            fs_plan_add_prop(plan, &shape->dashes[i].value, stack, max_props);
        }
    }
    if (shape->transform) {
        fs_plan_add_transform(plan, shape->transform, stack, max_props);
    }
    if (shape->children) {
        for (size_t i = 0; i < shape->children_len; i++) {
            fs_plan_add_shape(plan, &shape->children[i], stack, max_props);
        }
    }
}

static void fs_plan_collect_layer(TgsFramesigPlan *plan, const TgsTypesLayer *layer, const TgsFramesigMapStack *stack, size_t max_props)
{
    uint32_t off = (uint32_t)plan->maps_len;
    if (!fs_reserve((void **)&plan->maps, &plan->maps_cap, sizeof(TgsFramesigFrameMap), plan->maps_len + stack->len)) return;
    for (size_t i = 0; i < stack->len; i++) {
        plan->maps[plan->maps_len++] = stack->items[i];
    }
    if (!fs_reserve((void **)&plan->vis, &plan->vis_cap, sizeof(TgsFramesigVisEntry), plan->vis_len + 1)) return;
    TgsFramesigVisEntry *vis = &plan->vis[plan->vis_len++];
    vis->ip = tgs_types_has_f64(layer->in_frame) ? layer->in_frame : -__builtin_inf();
    vis->op = tgs_types_has_f64(layer->out_frame) ? layer->out_frame : __builtin_inf();
    vis->off = off;
    vis->len = (uint16_t)stack->len;
    fs_plan_add_transform(plan, &layer->transform, stack, max_props);
    if (layer->time_remap) {
        fs_plan_add_prop(plan, layer->time_remap, stack, max_props);
    }
    if (layer->masks) {
        for (size_t i = 0; i < layer->masks_len; i++) {
            const TgsTypesMask *m = &layer->masks[i];
            fs_plan_add_prop(plan, &m->path, stack, max_props);
            fs_plan_add_prop(plan, &m->opacity, stack, max_props);
            fs_plan_add_prop(plan, &m->expand, stack, max_props);
        }
    }
    if (layer->shapes) {
        for (size_t i = 0; i < layer->shapes_len; i++) {
            fs_plan_add_shape(plan, &layer->shapes[i], stack, max_props);
        }
    }
}

static const TgsTypesAsset *fs_find_asset(const TgsTypesAnimation *anim, TgsJsonStr ref_id)
{
    for (size_t i = 0; i < anim->assets_len; i++) {
        const TgsTypesAsset *asset = &anim->assets[i];
        if (tgs_types_has_str(asset->id) && tgs_json_str_eq(asset->id, ref_id)) return asset;
    }
    return 0;
}

static void fs_plan_collect_layers(TgsFramesigPlan *plan, const TgsTypesAnimation *anim, const TgsTypesLayer *layers,
                                   size_t layers_len, size_t max_props, size_t depth, TgsFramesigMapStack *stack)
{
    if (depth > TGS_FRAMESIG_MAX_DEPTH || plan->overflow) return;
    for (size_t i = 0; i < layers_len; i++) {
        const TgsTypesLayer *layer = &layers[i];
        fs_plan_collect_layer(plan, layer, stack, max_props);
        if (!tgs_types_has_str(layer->ref_id)) continue;
        const TgsTypesAsset *asset = fs_find_asset(anim, layer->ref_id);
        if (!asset) continue;
        if (!asset->layers) continue;
        if (!fs_reserve((void **)&stack->items, &stack->cap, sizeof(TgsFramesigFrameMap), stack->len + 1)) return;
        TgsFramesigFrameMap *map = &stack->items[stack->len++];
        map->start = tgs_types_has_f64(layer->start_time) ? layer->start_time : 0.0;
        map->has_stretch = tgs_types_has_f64(layer->stretch);
        map->stretch = layer->stretch;
        map->tm = layer->time_remap;
        map->fps = anim->fps;
        double frames = anim->out_frame - anim->in_frame;
        map->frames = frames > 0.0 ? frames : 0.0;
        fs_plan_collect_layers(plan, anim, asset->layers, asset->layers_len, max_props, depth + 1, stack);
        stack->len--;
        if (plan->overflow) return;
    }
}

TgsFramesigPlan *tgs_framesig_plan_build(const TgsTypesAnimation *anim, size_t max_props)
{
    if (!anim) return 0;
    TgsFramesigPlan *plan = (TgsFramesigPlan *)tgs_malloc(sizeof(TgsFramesigPlan));
    if (!plan) return 0;
    tgs_memset(plan, 0, sizeof *plan);
    TgsFramesigMapStack stack;
    tgs_memset(&stack, 0, sizeof stack);
    fs_plan_collect_layers(plan, anim, anim->layers, anim->layers_len, max_props, 0, &stack);
    if (stack.items) tgs_free(stack.items, stack.cap * sizeof(TgsFramesigFrameMap));
    if (plan->overflow) {
        tgs_framesig_plan_free(plan);
        return 0;
    }
    return plan;
}

void tgs_framesig_plan_free(TgsFramesigPlan *plan)
{
    if (!plan) return;
    if (plan->props) tgs_free(plan->props, plan->props_cap * sizeof(TgsFramesigSigProp));
    if (plan->vis) tgs_free(plan->vis, plan->vis_cap * sizeof(TgsFramesigVisEntry));
    if (plan->maps) tgs_free(plan->maps, plan->maps_cap * sizeof(TgsFramesigFrameMap));
    tgs_free(plan, sizeof *plan);
}

static double fs_plan_map_frame(const TgsFramesigPlan *plan, double frame, uint32_t off, uint16_t len)
{
    double f = frame;
    for (size_t i = 0; i < (size_t)len; i++) {
        const TgsFramesigFrameMap *m = &plan->maps[off + i];
        if (m->tm) {
            if (m->frames > 0.0) {
                double t = tgs_render_prop_num(m->tm, f, 0.0);
                f = fs_round(fs_clamp(t * m->fps, 0.0, m->frames));
            } else {
                f = 0.0;
            }
        } else {
            f -= m->start;
        }
        if (m->has_stretch) {
            f = fs_trunc(f / m->stretch);
        }
    }
    return f;
}

TgsFramesigKey tgs_framesig_plan_signature(const TgsFramesigPlan *plan, double frame)
{
    TgsFramesigKey out;
    out.hi = 0;
    out.lo = 0;
    if (!plan) return out;
    if (!framesig_arena_ready) {
        tgs_arena_init(&framesig_arena, 0);
        framesig_arena_ready = true;
    }
    tgs_arena_reset(&framesig_arena);
    TgsCovCacheHasher128 h;
    tgs_cov_cache_hasher128_init(&h);
    for (size_t i = 0; i < plan->props_len; i++) {
        const TgsFramesigSigProp *p = &plan->props[i];
        double f = fs_plan_map_frame(plan, frame, p->off, p->len);
        fs_hash_prop_state(&h, p->ptr, f);
    }
    for (size_t i = 0; i < plan->vis_len; i++) {
        const TgsFramesigVisEntry *v = &plan->vis[i];
        double f = fs_plan_map_frame(plan, frame, v->off, v->len);
        tgs_cov_cache_hasher128_mix(&h, (f >= v->ip && f <= v->op) ? 0x1001u : 0x1000u);
    }
    TgsCovCacheKey key = tgs_cov_cache_hasher128_finish(&h);
    out.hi = key.hi;
    out.lo = key.lo;
    return out;
}

bool tgs_framesig_key_eq(TgsFramesigKey a, TgsFramesigKey b)
{
    return a.hi == b.hi && a.lo == b.lo;
}
