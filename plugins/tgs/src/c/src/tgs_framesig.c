#include "tgs_framesig.h"
#include "tgs_keyframes.h"
#include "tgs_prof.h"
#include "tgs_render.h"

#define SIG_MAX_DEPTH 32

typedef struct {
    double start;
    bool has_stretch;
    double stretch;
    const TgsTypesProperty *tm;
    double fps;
    double frames;
} SigFrameMap;

typedef struct {
    const TgsTypesProperty *ptr;
    uint32_t off;
    uint16_t len;
} SigProp;

typedef struct {
    double ip;
    double op;
    uint32_t off;
    uint16_t len;
} SigVis;

struct TgsFramesigPlan {
    SigProp *props;
    size_t props_len;
    size_t props_cap;
    SigVis *vis;
    size_t vis_len;
    size_t vis_cap;
    SigFrameMap *maps;
    size_t maps_len;
    size_t maps_cap;
    bool overflow;
};

static double sig_round(double x)
{
    if (x != x) return x;
    double f = __builtin_floor(x);
    double diff = x - f;
    return diff >= 0.5 ? f + 1.0 : f;
}

static double sig_trunc(double x)
{
    return x < 0.0 ? -__builtin_floor(-x) : __builtin_floor(x);
}

static bool sig_reserve(void **items, size_t len, size_t *cap, size_t elem, size_t need)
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

static bool sig_props_push(TgsFramesigPlan *plan, SigProp prop)
{
    if (!sig_reserve((void **)&plan->props, plan->props_len, &plan->props_cap, sizeof(SigProp), plan->props_len + 1)) return false;
    plan->props[plan->props_len++] = prop;
    return true;
}

static bool sig_vis_push(TgsFramesigPlan *plan, SigVis vis)
{
    if (!sig_reserve((void **)&plan->vis, plan->vis_len, &plan->vis_cap, sizeof(SigVis), plan->vis_len + 1)) return false;
    plan->vis[plan->vis_len++] = vis;
    return true;
}

static void hash_json(TgsCovCacheHasher128 *h, const TgsJsonValue *v)
{
    if (!v) {
        tgs_cov_cache_hasher128_mix(h, 0);
        return;
    }
    switch (v->kind) {
    case TGS_JSON_NULL:
        tgs_cov_cache_hasher128_mix(h, 0);
        break;
    case TGS_JSON_BOOL:
        tgs_cov_cache_hasher128_mix(h, 1);
        tgs_cov_cache_hasher128_mix(h, v->data.boolean ? 1u : 0u);
        break;
    case TGS_JSON_NUMBER:
        tgs_cov_cache_hasher128_mix(h, 2);
        tgs_cov_cache_hasher128_mix_f64(h, v->data.number);
        break;
    case TGS_JSON_STRING:
        tgs_cov_cache_hasher128_mix(h, 3);
        for (size_t i = 0; i < v->data.string.len; i++) {
            tgs_cov_cache_hasher128_mix(h, (uint32_t)(uint8_t)v->data.string.ptr[i]);
        }
        tgs_cov_cache_hasher128_mix(h, 0xffffffffu);
        break;
    case TGS_JSON_NUMS: {
        tgs_cov_cache_hasher128_mix(h, 4);
        size_t len = tgs_json_nums_len(&v->data.nums);
        tgs_cov_cache_hasher128_mix(h, (uint32_t)len);
        for (size_t i = 0; i < len; i++) {
            double n = 0.0;
            tgs_json_nums_get(&v->data.nums, i, &n);
            tgs_cov_cache_hasher128_mix_f64(h, n);
        }
        break;
    }
    case TGS_JSON_ARRAY:
        tgs_cov_cache_hasher128_mix(h, 5);
        tgs_cov_cache_hasher128_mix(h, (uint32_t)v->data.array.len);
        for (size_t i = 0; i < v->data.array.len; i++) hash_json(h, v->data.array.items[i]);
        break;
    case TGS_JSON_OBJECT:
        tgs_cov_cache_hasher128_mix(h, 6);
        tgs_cov_cache_hasher128_mix(h, (uint32_t)v->data.object.len);
        for (size_t i = 0; i < v->data.object.len; i++) {
            const TgsJsonEntry *e = &v->data.object.entries[i];
            for (size_t k = 0; k < e->key.len; k++) {
                tgs_cov_cache_hasher128_mix(h, (uint32_t)(uint8_t)e->key.ptr[k]);
            }
            tgs_cov_cache_hasher128_mix(h, 0xfffffffeu);
            hash_json(h, e->value);
        }
        break;
    }
}

static bool prop_variable(const TgsTypesProperty *p)
{
    if (!p) return false;
    const TgsTypesPropertyData *data = tgs_types_prop(p);
    return data->animated || data->keyframes || data->override_value.kind != 0 || data->x || data->y;
}

static bool prop_is_static(const TgsTypesProperty *p)
{
    if (!p) return true;
    const TgsTypesPropertyData *data = tgs_types_prop(p);
    return !data->animated && data->keyframes == 0 && data->override_value.kind == 0;
}

static tgs_arena g_sig_scratch;
static bool g_sig_scratch_init = false;
static size_t g_sig_depth = 0;

static tgs_arena *sig_scratch_enter(void)
{
    if (!g_sig_scratch_init) {
        tgs_arena_init(&g_sig_scratch, 8192);
        g_sig_scratch_init = true;
    }
    if (g_sig_depth == 0) tgs_arena_reset(&g_sig_scratch);
    g_sig_depth++;
    return &g_sig_scratch;
}

static void sig_scratch_leave(void)
{
    g_sig_depth--;
}

static void hash_prop_state(TgsCovCacheHasher128 *h, const TgsTypesProperty *prop, double frame, tgs_arena *arena)
{
    if (!prop) return;
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    if (data->override_value.kind != 0) {
        const TgsJsonValue *v = tgs_keyframes_interpolate_cow(arena, prop, frame);
        hash_json(h, v);
    } else {
        uint32_t seg = 0;
        uint64_t bits = 0;
        if (tgs_keyframes_state(prop, frame, &seg, &bits)) {
            tgs_cov_cache_hasher128_mix(h, seg);
            tgs_cov_cache_hasher128_mix_u64(h, bits);
        } else if (data->animated || data->keyframes) {
            const TgsJsonValue *v = tgs_keyframes_interpolate_cow(arena, prop, frame);
            hash_json(h, v);
        }
    }
    if (data->x && !prop_is_static(data->x)) hash_prop_state(h, data->x, frame, arena);
    if (data->y && !prop_is_static(data->y)) hash_prop_state(h, data->y, frame, arena);
}

static void plan_add_prop(TgsFramesigPlan *plan, const TgsTypesProperty *p, const SigFrameMap *stack,
                          size_t stack_len, size_t max_props)
{
    if (!prop_variable(p)) return;
    if (plan->props_len >= max_props) {
        plan->overflow = true;
        return;
    }
    uint32_t off = (uint32_t)plan->maps_len;
    if (!sig_reserve((void **)&plan->maps, plan->maps_len, &plan->maps_cap, sizeof(SigFrameMap), plan->maps_len + stack_len)) {
        plan->overflow = true;
        return;
    }
    for (size_t i = 0; i < stack_len; i++) plan->maps[plan->maps_len++] = stack[i];
    SigProp sp;
    sp.ptr = p;
    sp.off = off;
    sp.len = (uint16_t)stack_len;
    if (!sig_props_push(plan, sp)) plan->overflow = true;
}

static void plan_add_opt(TgsFramesigPlan *plan, const TgsTypesProperty *p, const SigFrameMap *stack,
                         size_t stack_len, size_t max_props)
{
    if (p) plan_add_prop(plan, p, stack, stack_len, max_props);
}

static void plan_add_transform(TgsFramesigPlan *plan, const TgsTypesTransform *tr, const SigFrameMap *stack,
                               size_t stack_len, size_t max_props)
{
    plan_add_opt(plan, tr->opacity, stack, stack_len, max_props);
    plan_add_opt(plan, tr->rotation, stack, stack_len, max_props);
    plan_add_opt(plan, tr->position, stack, stack_len, max_props);
    plan_add_opt(plan, tr->anchor, stack, stack_len, max_props);
    plan_add_opt(plan, tr->scale, stack, stack_len, max_props);
    plan_add_opt(plan, tr->skew, stack, stack_len, max_props);
    plan_add_opt(plan, tr->skew_axis, stack, stack_len, max_props);
    plan_add_opt(plan, tr->start_opacity, stack, stack_len, max_props);
    plan_add_opt(plan, tr->end_opacity, stack, stack_len, max_props);
}

static void plan_add_shape(TgsFramesigPlan *plan, const TgsTypesShape *shape, const SigFrameMap *stack,
                           size_t stack_len, size_t max_props)
{
    plan_add_opt(plan, shape->position, stack, stack_len, max_props);
    plan_add_opt(plan, shape->anchor, stack, stack_len, max_props);
    plan_add_opt(plan, shape->scale, stack, stack_len, max_props);
    plan_add_opt(plan, shape->rotation, stack, stack_len, max_props);
    plan_add_opt(plan, shape->opacity, stack, stack_len, max_props);
    plan_add_opt(plan, shape->size, stack, stack_len, max_props);
    plan_add_opt(plan, shape->radius, stack, stack_len, max_props);
    plan_add_opt(plan, shape->color, stack, stack_len, max_props);
    plan_add_opt(plan, shape->stroke_width, stack, stack_len, max_props);
    plan_add_opt(plan, shape->start, stack, stack_len, max_props);
    plan_add_opt(plan, shape->end, stack, stack_len, max_props);
    plan_add_opt(plan, shape->offset, stack, stack_len, max_props);
    plan_add_opt(plan, shape->vertices, stack, stack_len, max_props);
    plan_add_opt(plan, shape->outer_radius, stack, stack_len, max_props);
    plan_add_opt(plan, shape->inner_radius, stack, stack_len, max_props);
    plan_add_opt(plan, shape->outer_roundness, stack, stack_len, max_props);
    plan_add_opt(plan, shape->inner_roundness, stack, stack_len, max_props);
    plan_add_opt(plan, shape->points, stack, stack_len, max_props);
    plan_add_opt(plan, shape->copies, stack, stack_len, max_props);
    plan_add_opt(plan, shape->copies_offset, stack, stack_len, max_props);
    if (shape->rd) plan_add_shape(plan, shape->rd, stack, stack_len, max_props);
    if (shape->gradient) {
        plan_add_prop(plan, &shape->gradient->stops, stack, stack_len, max_props);
        plan_add_prop(plan, &shape->gradient->start_point, stack, stack_len, max_props);
        plan_add_prop(plan, &shape->gradient->end_point, stack, stack_len, max_props);
        plan_add_opt(plan, shape->gradient->highlight_length, stack, stack_len, max_props);
        plan_add_opt(plan, shape->gradient->highlight_angle, stack, stack_len, max_props);
    }
    for (size_t i = 0; i < shape->dashes_len; i++) {
        plan_add_prop(plan, &shape->dashes[i].value, stack, stack_len, max_props);
    }
    if (shape->transform) plan_add_transform(plan, shape->transform, stack, stack_len, max_props);
    for (size_t i = 0; i < shape->children_len; i++) {
        plan_add_shape(plan, &shape->children[i], stack, stack_len, max_props);
    }
}

static void plan_collect_layer(TgsFramesigPlan *plan, const TgsTypesLayer *layer, const SigFrameMap *stack,
                               size_t stack_len, size_t max_props)
{
    uint32_t off = (uint32_t)plan->maps_len;
    if (!sig_reserve((void **)&plan->maps, plan->maps_len, &plan->maps_cap, sizeof(SigFrameMap), plan->maps_len + stack_len)) {
        plan->overflow = true;
        return;
    }
    for (size_t i = 0; i < stack_len; i++) plan->maps[plan->maps_len++] = stack[i];
    SigVis vis;
    vis.ip = tgs_types_has_f64(layer->in_frame) ? layer->in_frame : -__builtin_inf();
    vis.op = tgs_types_has_f64(layer->out_frame) ? layer->out_frame : __builtin_inf();
    vis.off = off;
    vis.len = (uint16_t)stack_len;
    if (!sig_vis_push(plan, vis)) plan->overflow = true;
    plan_add_transform(plan, &layer->transform, stack, stack_len, max_props);
    if (layer->time_remap) plan_add_prop(plan, layer->time_remap, stack, stack_len, max_props);
    for (size_t i = 0; i < layer->masks_len; i++) {
        plan_add_prop(plan, &layer->masks[i].path, stack, stack_len, max_props);
        plan_add_prop(plan, &layer->masks[i].opacity, stack, stack_len, max_props);
        plan_add_prop(plan, &layer->masks[i].expand, stack, stack_len, max_props);
    }
    for (size_t i = 0; i < layer->shapes_len; i++) {
        plan_add_shape(plan, &layer->shapes[i], stack, stack_len, max_props);
    }
}

static void plan_collect_layers(TgsFramesigPlan *plan, const TgsTypesAnimation *anim, const TgsTypesLayer *layers,
                                size_t layers_len, size_t max_props, size_t depth, SigFrameMap **stack,
                                size_t *stack_len, size_t *stack_cap)
{
    if (depth > SIG_MAX_DEPTH || plan->overflow) return;
    for (size_t i = 0; i < layers_len; i++) {
        const TgsTypesLayer *layer = &layers[i];
        plan_collect_layer(plan, layer, *stack, *stack_len, max_props);
        if (!tgs_types_has_str(layer->ref_id)) continue;
        const TgsTypesAsset *asset = 0;
        for (size_t a = 0; a < anim->assets_len; a++) {
            if (tgs_types_has_str(anim->assets[a].id) && tgs_json_str_eq(anim->assets[a].id, layer->ref_id)) {
                asset = &anim->assets[a];
                break;
            }
        }
        if (!asset || !asset->layers) continue;
        SigFrameMap map;
        map.start = tgs_types_has_f64(layer->start_time) ? layer->start_time : 0.0;
        map.has_stretch = tgs_types_has_f64(layer->stretch);
        map.stretch = layer->stretch;
        map.tm = layer->time_remap;
        map.fps = anim->fps;
        map.frames = anim->out_frame - anim->in_frame;
        if (!(map.frames > 0.0)) map.frames = 0.0;
        if (!sig_reserve((void **)stack, *stack_len, stack_cap, sizeof(SigFrameMap), *stack_len + 1)) {
            plan->overflow = true;
            return;
        }
        (*stack)[(*stack_len)++] = map;
        plan_collect_layers(plan, anim, asset->layers, asset->layers_len, max_props, depth + 1, stack, stack_len, stack_cap);
        (*stack_len)--;
        if (plan->overflow) return;
    }
}

TgsFramesigPlan *tgs_framesig_plan_build(const TgsTypesAnimation *anim, size_t max_props)
{
    TgsFramesigPlan *plan = (TgsFramesigPlan *)tgs_malloc(sizeof(TgsFramesigPlan));
    if (!plan) return 0;
    tgs_memset(plan, 0, sizeof(*plan));
    SigFrameMap *stack = 0;
    size_t stack_len = 0;
    size_t stack_cap = 0;
    plan_collect_layers(plan, anim, anim->layers, anim->layers_len, max_props, 0, &stack, &stack_len, &stack_cap);
    if (stack) tgs_free(stack, stack_cap * sizeof(SigFrameMap));
    if (plan->overflow) {
        tgs_framesig_plan_free(plan);
        return 0;
    }
    return plan;
}

static double sig_map_frame(const TgsFramesigPlan *plan, double frame, uint32_t off, uint16_t len)
{
    double f = frame;
    for (size_t i = (size_t)off; i < (size_t)off + (size_t)len; i++) {
        const SigFrameMap *m = &plan->maps[i];
        if (m->tm) {
            if (m->frames > 0.0) {
                double t = tgs_render_prop_num(m->tm, f, 0.0);
                double v = t * m->fps;
                if (v < 0.0) v = 0.0;
                if (v > m->frames) v = m->frames;
                f = sig_round(v);
            } else {
                f = 0.0;
            }
        } else {
            f -= m->start;
        }
        if (m->has_stretch) f = sig_trunc(f / m->stretch);
    }
    return f;
}

TgsCovCacheKey tgs_framesig_plan_signature(const TgsFramesigPlan *plan, double frame)
{
    TgsProfAprobeGuard guard = tgs_prof_aprobe_enter(TGS_PROF_APROBE_RESERVE);
    TgsCovCacheHasher128 h;
    tgs_cov_cache_hasher128_init(&h);
    tgs_arena *arena = sig_scratch_enter();
    for (size_t i = 0; i < plan->props_len; i++) {
        const SigProp *p = &plan->props[i];
        double f = sig_map_frame(plan, frame, p->off, p->len);
        hash_prop_state(&h, p->ptr, f, arena);
    }
    sig_scratch_leave();
    for (size_t i = 0; i < plan->vis_len; i++) {
        const SigVis *v = &plan->vis[i];
        double f = sig_map_frame(plan, frame, v->off, v->len);
        tgs_cov_cache_hasher128_mix(&h, f >= v->ip && f <= v->op ? 0x1001u : 0x1000u);
    }
    tgs_prof_aprobe_guard_drop(guard);
    return tgs_cov_cache_hasher128_finish(&h);
}

void tgs_framesig_plan_free(TgsFramesigPlan *plan)
{
    if (!plan) return;
    if (plan->props) tgs_free(plan->props, plan->props_cap * sizeof(SigProp));
    if (plan->vis) tgs_free(plan->vis, plan->vis_cap * sizeof(SigVis));
    if (plan->maps) tgs_free(plan->maps, plan->maps_cap * sizeof(SigFrameMap));
    tgs_free(plan, sizeof(TgsFramesigPlan));
}
