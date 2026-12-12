#include "tgs_static_check.h"

#define TGS_STATIC_CHECK_MAX_PRECOMP_DEPTH 32

static double tgs_static_check_pos_inf(void)
{
    union {
        uint64_t bits;
        double value;
    } v;
    v.bits = UINT64_C(0x7ff0000000000000);
    return v.value;
}

static double tgs_static_check_trunc(double v)
{
    const double limit = 9007199254740992.0;
    if (v != v) return v;
    if (v >= limit || v <= -limit) return v;
    return (double)(int64_t)v;
}

static bool tgs_static_check_prop_animated(const TgsTypesProperty *p)
{
    const TgsTypesPropertyData *data = tgs_types_prop(p);
    if (data->animated) return true;
    if (data->x && tgs_static_check_prop_animated(data->x)) return true;
    if (data->y && tgs_static_check_prop_animated(data->y)) return true;
    return false;
}

static bool tgs_static_check_transform_animated(const TgsTypesTransform *tr)
{
    const TgsTypesProperty *props[] = {
        tr->opacity,
        tr->rotation,
        tr->position,
        tr->anchor,
        tr->scale,
        tr->skew,
        tr->skew_axis,
        tr->start_opacity,
        tr->end_opacity,
    };
    size_t count = sizeof(props) / sizeof(props[0]);
    for (size_t i = 0; i < count; i++) {
        if (tgs_static_check_prop_animated(props[i])) return true;
    }
    return false;
}

static bool tgs_static_check_shape_animated(const TgsTypesShape *shape)
{
    const TgsTypesProperty *props[] = {
        shape->position,
        shape->anchor,
        shape->scale,
        shape->rotation,
        shape->opacity,
        shape->size,
        shape->radius,
        shape->color,
        shape->stroke_width,
        shape->start,
        shape->end,
        shape->offset,
        shape->vertices,
        shape->outer_radius,
        shape->inner_radius,
        shape->outer_roundness,
        shape->inner_roundness,
        shape->points,
        shape->copies,
        shape->copies_offset,
    };
    size_t count = sizeof(props) / sizeof(props[0]);
    for (size_t i = 0; i < count; i++) {
        if (tgs_static_check_prop_animated(props[i])) return true;
    }
    if (shape->rd && tgs_static_check_shape_animated(shape->rd)) return true;
    if (shape->gradient) {
        const TgsTypesGradient *g = shape->gradient;
        if (tgs_static_check_prop_animated(&g->stops)) return true;
        if (tgs_static_check_prop_animated(&g->start_point)) return true;
        if (tgs_static_check_prop_animated(&g->end_point)) return true;
        if (tgs_static_check_prop_animated(g->highlight_length)) return true;
        if (tgs_static_check_prop_animated(g->highlight_angle)) return true;
    }
    if (shape->dashes) {
        for (size_t i = 0; i < shape->dashes_len; i++) {
            if (tgs_static_check_prop_animated(&shape->dashes[i].value)) return true;
        }
    }
    if (shape->transform && tgs_static_check_transform_animated(shape->transform)) return true;
    if (shape->children) {
        for (size_t i = 0; i < shape->children_len; i++) {
            if (tgs_static_check_shape_animated(&shape->children[i])) return true;
        }
    }
    return false;
}

static bool tgs_static_check_layer_content_animated(const TgsTypesLayer *layer)
{
    if (tgs_static_check_transform_animated(&layer->transform)) return true;
    if (tgs_static_check_prop_animated(layer->time_remap)) return true;
    if (layer->shapes) {
        for (size_t i = 0; i < layer->shapes_len; i++) {
            if (tgs_static_check_shape_animated(&layer->shapes[i])) return true;
        }
    }
    if (layer->masks) {
        for (size_t i = 0; i < layer->masks_len; i++) {
            const TgsTypesMask *mask = &layer->masks[i];
            if (tgs_static_check_prop_animated(&mask->path)) return true;
            if (tgs_static_check_prop_animated(&mask->opacity)) return true;
            if (tgs_static_check_prop_animated(&mask->expand)) return true;
        }
    }
    return false;
}

static bool tgs_static_check_layer_animated(const TgsTypesLayer *layer)
{
    if (layer->text && layer->text->keyframes && layer->text->keyframes_len > 0) return true;
    return tgs_static_check_layer_content_animated(layer);
}

static bool tgs_static_check_properties_animated(const TgsTypesAnimation *anim)
{
    for (size_t i = 0; i < anim->layers_len; i++) {
        if (tgs_static_check_layer_animated(&anim->layers[i])) return true;
    }
    for (size_t i = 0; i < anim->assets_len; i++) {
        const TgsTypesAsset *asset = &anim->assets[i];
        if (!asset->layers) continue;
        for (size_t j = 0; j < asset->layers_len; j++) {
            if (tgs_static_check_layer_animated(&asset->layers[j])) return true;
        }
    }
    return false;
}

static bool tgs_static_check_opt_f64_eq(double a, double b)
{
    bool has_a = tgs_types_has_f64(a);
    bool has_b = tgs_types_has_f64(b);
    if (!has_a || !has_b) return has_a == has_b;
    return a == b;
}

static bool tgs_static_check_has_timed_layers(const TgsTypesAnimation *anim)
{
    for (size_t i = 0; i < anim->layers_len; i++) {
        const TgsTypesLayer *layer = &anim->layers[i];
        double ip = tgs_types_has_f64(layer->in_frame) ? layer->in_frame : anim->in_frame;
        double op = tgs_types_has_f64(layer->out_frame) ? layer->out_frame : anim->out_frame;
        if (ip > anim->in_frame || op < anim->out_frame) return true;
    }
    for (size_t i = 0; i < anim->assets_len; i++) {
        const TgsTypesAsset *asset = &anim->assets[i];
        if (!asset->layers || asset->layers_len <= 1) continue;
        double first_in = asset->layers[0].in_frame;
        double first_out = asset->layers[0].out_frame;
        for (size_t j = 0; j < asset->layers_len; j++) {
            const TgsTypesLayer *layer = &asset->layers[j];
            if (!tgs_static_check_opt_f64_eq(layer->in_frame, first_in)) return true;
            if (!tgs_static_check_opt_f64_eq(layer->out_frame, first_out)) return true;
        }
    }
    return false;
}

static void tgs_static_check_layer_visibility(const TgsTypesLayer *layer, double lo, double hi, bool *any, bool *all)
{
    double inf = tgs_static_check_pos_inf();
    double ip = tgs_types_has_f64(layer->in_frame) ? layer->in_frame : -inf;
    double op = tgs_types_has_f64(layer->out_frame) ? layer->out_frame : inf;
    *any = hi >= ip && lo <= op;
    *all = lo >= ip && hi <= op;
}

static bool tgs_static_check_layers_frame_invariant(const TgsTypesAnimation *anim, const TgsTypesLayer *layers, size_t layers_len, double lo, double hi, size_t depth)
{
    if (depth > TGS_STATIC_CHECK_MAX_PRECOMP_DEPTH) return false;
    for (size_t i = 0; i < layers_len; i++) {
        const TgsTypesLayer *layer = &layers[i];
        bool any;
        bool all;
        tgs_static_check_layer_visibility(layer, lo, hi, &any, &all);
        if (!any) continue;
        if (!all) return false;
        if (!tgs_types_has_str(layer->ref_id)) continue;
        const TgsTypesAsset *asset = 0;
        for (size_t j = 0; j < anim->assets_len; j++) {
            const TgsTypesAsset *candidate = &anim->assets[j];
            if (!tgs_types_has_str(candidate->id)) continue;
            if (tgs_json_str_eq(candidate->id, layer->ref_id)) {
                asset = candidate;
                break;
            }
        }
        if (!asset) continue;
        if (!asset->layers) continue;
        double start = tgs_types_has_f64(layer->start_time) ? layer->start_time : 0.0;
        double clo;
        double chi;
        if (tgs_types_has_f64(layer->stretch)) {
            double stretch = layer->stretch;
            if (!(stretch > 0.0)) return false;
            clo = tgs_static_check_trunc((lo - start) / stretch);
            chi = tgs_static_check_trunc((hi - start) / stretch);
        } else {
            clo = lo - start;
            chi = hi - start;
        }
        if (!tgs_static_check_layers_frame_invariant(anim, asset->layers, asset->layers_len, clo, chi, depth + 1)) return false;
    }
    return true;
}

bool tgs_static_check_has_animated_properties(const TgsTypesAnimation *anim)
{
    if (!anim) return false;
    if (tgs_static_check_properties_animated(anim)) return true;
    return tgs_static_check_has_timed_layers(anim);
}

bool tgs_static_check_is_frame_invariant(const TgsTypesAnimation *anim)
{
    if (!anim || anim->layers_len == 0) return false;
    if (tgs_static_check_properties_animated(anim)) return false;
    return tgs_static_check_layers_frame_invariant(anim, anim->layers, anim->layers_len, anim->in_frame, anim->out_frame, 0);
}
