#include "tgs_bridge.h"

#include "tgs_json.h"
#include "tgs_keyframes.h"
#include "tgs_types.h"

typedef struct {
    tgs_buf *buf;
    bool ok;
} TgsBridgeWriter;

static bool bridge_is_finite(double v)
{
    return v == v && v - v == 0.0;
}

static void bridge_raw(TgsBridgeWriter *w, const void *src, size_t len)
{
    if (!w->ok) return;
    if (!tgs_buf_push(w->buf, src, len)) w->ok = false;
}

static void bridge_byte(TgsBridgeWriter *w, uint8_t x)
{
    bridge_raw(w, &x, 1);
}

static void bridge_u32(TgsBridgeWriter *w, uint32_t x)
{
    uint8_t b[4];
    b[0] = (uint8_t)x;
    b[1] = (uint8_t)(x >> 8);
    b[2] = (uint8_t)(x >> 16);
    b[3] = (uint8_t)(x >> 24);
    bridge_raw(w, b, 4);
}

static void bridge_f64(TgsBridgeWriter *w, double x)
{
    uint64_t bits;
    uint8_t b[8];
    tgs_memcpy(&bits, &x, sizeof bits);
    for (unsigned i = 0; i < 8; i++) b[i] = (uint8_t)(bits >> (8 * i));
    bridge_raw(w, b, 8);
}

static void bridge_str(TgsBridgeWriter *w, TgsJsonStr s)
{
    bridge_u32(w, (uint32_t)s.len);
    bridge_raw(w, s.ptr, s.len);
}

static void bridge_value(TgsBridgeWriter *w, const TgsJsonValue *v)
{
    if (!v) {
        bridge_byte(w, 0);
        return;
    }
    switch (v->kind) {
    case TGS_JSON_NULL:
        bridge_byte(w, 0);
        break;
    case TGS_JSON_NUMBER:
        if (bridge_is_finite(v->data.number)) {
            bridge_byte(w, 1);
            bridge_f64(w, v->data.number);
        } else {
            bridge_byte(w, 0);
        }
        break;
    case TGS_JSON_ARRAY:
        bridge_byte(w, 2);
        bridge_u32(w, (uint32_t)v->data.array.len);
        for (size_t i = 0; i < v->data.array.len; i++) bridge_value(w, v->data.array.items[i]);
        break;
    case TGS_JSON_NUMS: {
        size_t len = tgs_json_nums_len(&v->data.nums);
        bridge_byte(w, 2);
        bridge_u32(w, (uint32_t)len);
        for (size_t i = 0; i < len; i++) {
            bridge_byte(w, 1);
            bridge_f64(w, v->data.nums.v[i]);
        }
        break;
    }
    case TGS_JSON_STRING:
        bridge_byte(w, 3);
        bridge_str(w, v->data.string);
        break;
    case TGS_JSON_BOOL:
        bridge_byte(w, 4);
        bridge_byte(w, v->data.boolean ? 1 : 0);
        break;
    case TGS_JSON_OBJECT:
        bridge_byte(w, 5);
        bridge_u32(w, (uint32_t)v->data.object.len);
        for (size_t i = 0; i < v->data.object.len; i++) {
            bridge_str(w, v->data.object.entries[i].key);
            bridge_value(w, v->data.object.entries[i].value);
        }
        break;
    }
}

static void bridge_opt_value(TgsBridgeWriter *w, const TgsJsonValue *v)
{
    if (!v) {
        bridge_byte(w, 0);
        return;
    }
    bridge_byte(w, 1);
    bridge_value(w, v);
}

static void bridge_opt_str(TgsBridgeWriter *w, TgsJsonStr s)
{
    if (!tgs_types_has_str(s)) {
        bridge_byte(w, 0);
        return;
    }
    bridge_byte(w, 1);
    bridge_str(w, s);
}

static void bridge_opt_f64(TgsBridgeWriter *w, double x)
{
    if (!tgs_types_has_f64(x)) {
        bridge_byte(w, 0);
    } else if (bridge_is_finite(x)) {
        bridge_byte(w, 1);
        bridge_f64(w, x);
    } else {
        bridge_byte(w, 2);
    }
}

static void bridge_opt_bool(TgsBridgeWriter *w, int8_t x)
{
    if (x == TGS_TYPES_NO_BOOL) {
        bridge_byte(w, 0);
        return;
    }
    bridge_byte(w, 1);
    bridge_byte(w, x ? 1 : 0);
}

static void bridge_many_f64(TgsBridgeWriter *w, const double *xs, size_t len)
{
    bridge_u32(w, (uint32_t)len);
    for (size_t i = 0; i < len; i++) {
        double x = xs[i];
        if (bridge_is_finite(x)) {
            bridge_byte(w, 1);
            bridge_f64(w, x);
        } else {
            bridge_byte(w, 0);
        }
    }
}

static void bridge_opt_many_f64(TgsBridgeWriter *w, const double *xs, size_t len)
{
    if (!xs) {
        bridge_byte(w, 0);
        return;
    }
    bridge_byte(w, 1);
    bridge_many_f64(w, xs, len);
}

static void bridge_opt_easing(TgsBridgeWriter *w, bool has, const TgsEasingCubicBezierEasing *e)
{
    if (!has) {
        bridge_byte(w, 0);
        return;
    }
    bridge_byte(w, 1);
    bridge_f64(w, e->x1);
    bridge_f64(w, e->y1);
    bridge_f64(w, e->x2);
    bridge_f64(w, e->y2);
}

static void bridge_opt_prop(TgsBridgeWriter *w, const TgsTypesProperty *p);

static void bridge_opt_keyframes(TgsBridgeWriter *w, const TgsTypesKeyframe *kfs, size_t len)
{
    if (!kfs) {
        bridge_byte(w, 0);
        return;
    }
    bridge_byte(w, 1);
    bridge_u32(w, (uint32_t)len);
    for (size_t i = 0; i < len; i++) {
        const TgsTypesKeyframe *k = &kfs[i];
        const TgsJsonValue *end;
        bridge_f64(w, k->t);
        bridge_value(w, k->s);
        bridge_opt_f64(w, k->end_frame);
        bridge_byte(w, k->hold ? 1 : 0);
        bridge_opt_easing(w, k->has_easing, &k->easing);
        end = tgs_keyframes_end(kfs, len, i);
        if (!end) {
            bridge_byte(w, 0);
        } else {
            bridge_byte(w, 1);
            bridge_value(w, end);
        }
        bridge_opt_many_f64(w, k->to, k->to_len);
        bridge_opt_many_f64(w, k->ti, k->ti_len);
        bridge_opt_value(w, k->h);
        bridge_opt_value(w, k->n);
    }
}

static void bridge_prop(TgsBridgeWriter *w, const TgsTypesPropertyData *p)
{
    bridge_byte(w, p->animated ? 1 : 0);
    bridge_value(w, p->value);
    bridge_opt_keyframes(w, p->keyframes, p->keyframes_len);
    bridge_opt_prop(w, p->x);
    bridge_opt_prop(w, p->y);
}

static void bridge_opt_prop(TgsBridgeWriter *w, const TgsTypesProperty *p)
{
    if (!p) {
        bridge_byte(w, 0);
        return;
    }
    bridge_byte(w, 1);
    bridge_prop(w, tgs_types_prop(p));
}

static void bridge_transform(TgsBridgeWriter *w, const TgsTypesTransform *tr)
{
    bridge_opt_prop(w, tr->opacity);
    bridge_opt_prop(w, tr->rotation);
    bridge_opt_prop(w, tr->position);
    bridge_opt_prop(w, tr->anchor);
    bridge_opt_prop(w, tr->scale);
    bridge_opt_prop(w, tr->skew);
    bridge_opt_prop(w, tr->skew_axis);
    bridge_opt_prop(w, tr->start_opacity);
    bridge_opt_prop(w, tr->end_opacity);
}

static void bridge_opt_transform(TgsBridgeWriter *w, const TgsTypesTransform *tr)
{
    if (!tr) {
        bridge_byte(w, 0);
        return;
    }
    bridge_byte(w, 1);
    bridge_transform(w, tr);
}

static void bridge_gradient(TgsBridgeWriter *w, const TgsTypesGradient *g)
{
    bridge_byte(w, (uint8_t)g->gradient_type);
    bridge_prop(w, tgs_types_prop(&g->start_point));
    bridge_prop(w, tgs_types_prop(&g->end_point));
    bridge_opt_prop(w, g->highlight_length);
    bridge_opt_prop(w, g->highlight_angle);
    bridge_opt_f64(w, g->color_points);
    bridge_prop(w, tgs_types_prop(&g->stops));
}

static void bridge_opt_gradient(TgsBridgeWriter *w, const TgsTypesGradient *g)
{
    if (!g) {
        bridge_byte(w, 0);
        return;
    }
    bridge_byte(w, 1);
    bridge_gradient(w, g);
}

static void bridge_dashes(TgsBridgeWriter *w, const TgsTypesDash *ds, size_t len)
{
    bridge_u32(w, (uint32_t)len);
    for (size_t i = 0; i < len; i++) {
        bridge_opt_str(w, ds[i].name);
        bridge_prop(w, tgs_types_prop(&ds[i].value));
    }
}

static void bridge_opt_dashes(TgsBridgeWriter *w, const TgsTypesDash *ds, size_t len)
{
    if (!ds) {
        bridge_byte(w, 0);
        return;
    }
    bridge_byte(w, 1);
    bridge_dashes(w, ds, len);
}

static void bridge_shape(TgsBridgeWriter *w, const TgsTypesShape *s)
{
    bridge_str(w, s->shape_type);
    bridge_opt_str(w, s->name);
    bridge_opt_str(w, s->match_name);
    bridge_opt_f64(w, s->index);
    if (!s->children) {
        bridge_byte(w, 0);
    } else {
        bridge_byte(w, 1);
        bridge_u32(w, (uint32_t)s->children_len);
        for (size_t i = 0; i < s->children_len; i++) bridge_shape(w, &s->children[i]);
    }
    bridge_opt_prop(w, s->position);
    bridge_opt_f64(w, s->star_type);
    bridge_opt_prop(w, s->points);
    bridge_opt_prop(w, s->anchor);
    bridge_opt_prop(w, s->scale);
    bridge_opt_prop(w, s->rotation);
    bridge_opt_prop(w, s->outer_radius);
    bridge_opt_prop(w, s->inner_radius);
    bridge_opt_prop(w, s->outer_roundness);
    bridge_opt_prop(w, s->inner_roundness);
    bridge_opt_prop(w, s->size);
    bridge_opt_prop(w, s->radius);
    bridge_opt_f64(w, s->direction);
    if (!s->rd) {
        bridge_byte(w, 0);
    } else {
        bridge_byte(w, 1);
        bridge_shape(w, s->rd);
    }
    bridge_opt_prop(w, s->color);
    bridge_opt_gradient(w, s->gradient);
    bridge_opt_prop(w, s->opacity);
    bridge_opt_prop(w, s->stroke_width);
    bridge_opt_f64(w, s->line_cap);
    bridge_opt_f64(w, s->line_join);
    bridge_opt_f64(w, s->miter_limit);
    if (s->fill_rule == TGS_TYPES_NO_I32) {
        bridge_byte(w, 0);
    } else {
        bridge_byte(w, 1);
        bridge_byte(w, s->fill_rule == TGS_TYPES_FILL_EVENODD ? 1 : 0);
    }
    bridge_opt_dashes(w, s->dashes, s->dashes_len);
    bridge_opt_prop(w, s->copies);
    bridge_opt_prop(w, s->copies_offset);
    bridge_opt_f64(w, s->composite);
    bridge_opt_f64(w, s->merge_mode);
    bridge_opt_transform(w, s->transform);
    bridge_opt_prop(w, s->start);
    bridge_opt_prop(w, s->end);
    bridge_opt_prop(w, s->offset);
    if (s->trim_mode == TGS_TYPES_NO_I32) {
        bridge_byte(w, 0);
    } else {
        bridge_byte(w, 1);
        bridge_byte(w, s->trim_mode == TGS_TYPES_TRIM_INDIVIDUALLY ? 1 : 0);
    }
    bridge_opt_prop(w, s->vertices);
}

static void bridge_mask(TgsBridgeWriter *w, const TgsTypesMask *m)
{
    bridge_opt_str(w, m->name);
    bridge_byte(w, m->inverted ? 1 : 0);
    bridge_byte(w, (uint8_t)m->mode);
    bridge_prop(w, tgs_types_prop(&m->path));
    bridge_prop(w, tgs_types_prop(&m->opacity));
    bridge_prop(w, tgs_types_prop(&m->expand));
}

static void bridge_text_keyframe(TgsBridgeWriter *w, const TgsTypesTextKeyframe *k)
{
    bridge_f64(w, k->at);
    bridge_str(w, k->text);
    bridge_opt_f64(w, k->font_size);
    bridge_opt_str(w, k->font_family);
    bridge_opt_many_f64(w, k->fill_color, k->fill_color_len);
    bridge_opt_f64(w, k->justify);
    bridge_opt_f64(w, k->line_height);
    bridge_opt_f64(w, k->tracking);
    bridge_opt_many_f64(w, k->stroke_color, k->stroke_color_len);
    bridge_opt_f64(w, k->stroke_width);
}

static void bridge_text(TgsBridgeWriter *w, const TgsTypesText *t)
{
    bridge_str(w, t->text);
    bridge_opt_f64(w, t->font_size);
    bridge_opt_str(w, t->font_family);
    bridge_opt_many_f64(w, t->fill_color, t->fill_color_len);
    bridge_opt_f64(w, t->justify);
    bridge_opt_f64(w, t->line_height);
    bridge_opt_f64(w, t->tracking);
    bridge_opt_many_f64(w, t->stroke_color, t->stroke_color_len);
    bridge_opt_f64(w, t->stroke_width);
    if (!t->keyframes) {
        bridge_byte(w, 0);
        return;
    }
    bridge_byte(w, 1);
    bridge_u32(w, (uint32_t)t->keyframes_len);
    for (size_t i = 0; i < t->keyframes_len; i++) bridge_text_keyframe(w, &t->keyframes[i]);
}

static void bridge_opt_text(TgsBridgeWriter *w, const TgsTypesText *t)
{
    if (!t) {
        bridge_byte(w, 0);
        return;
    }
    bridge_byte(w, 1);
    bridge_text(w, t);
}

static void bridge_layer(TgsBridgeWriter *w, const TgsTypesLayer *l)
{
    bridge_f64(w, l->index);
    bridge_byte(w, (uint8_t)l->layer_type);
    bridge_transform(w, &l->transform);
    bridge_opt_str(w, l->name);
    bridge_opt_f64(w, l->parent_index);
    bridge_opt_str(w, l->ref_id);
    bridge_opt_f64(w, l->in_frame);
    bridge_opt_f64(w, l->out_frame);
    bridge_opt_f64(w, l->start_time);
    bridge_opt_f64(w, l->stretch);
    bridge_opt_f64(w, l->auto_orient);
    bridge_opt_bool(w, l->is3d);
    bridge_opt_f64(w, l->blend_mode);
    bridge_opt_str(w, l->solid_color);
    bridge_opt_f64(w, l->solid_width);
    bridge_opt_f64(w, l->solid_height);
    bridge_opt_f64(w, l->layer_width);
    bridge_opt_f64(w, l->layer_height);
    if (l->matte_type == TGS_TYPES_MATTE_NONE) {
        bridge_byte(w, 0);
    } else {
        bridge_byte(w, 1);
        bridge_byte(w, (uint8_t)l->matte_type);
    }
    bridge_opt_bool(w, l->matte_target);
    bridge_opt_prop(w, l->time_remap);
    if (!l->masks) {
        bridge_byte(w, 0);
    } else {
        bridge_byte(w, 1);
        bridge_u32(w, (uint32_t)l->masks_len);
        for (size_t i = 0; i < l->masks_len; i++) bridge_mask(w, &l->masks[i]);
    }
    bridge_opt_text(w, l->text);
    if (!l->shapes) {
        bridge_byte(w, 0);
    } else {
        bridge_byte(w, 1);
        bridge_u32(w, (uint32_t)l->shapes_len);
        for (size_t i = 0; i < l->shapes_len; i++) bridge_shape(w, &l->shapes[i]);
    }
    bridge_opt_bool(w, l->hidden);
}

static void bridge_layers(TgsBridgeWriter *w, const TgsTypesLayer *list, size_t len)
{
    bridge_u32(w, (uint32_t)len);
    for (size_t i = 0; i < len; i++) bridge_layer(w, &list[i]);
}

static void bridge_asset(TgsBridgeWriter *w, const TgsTypesAsset *a)
{
    bridge_opt_str(w, a->id);
    bridge_opt_f64(w, a->width);
    bridge_opt_f64(w, a->height);
    bridge_opt_str(w, a->u);
    bridge_opt_str(w, a->p);
    if (!a->layers) {
        bridge_byte(w, 0);
        return;
    }
    bridge_byte(w, 1);
    bridge_layers(w, a->layers, a->layers_len);
}

bool tgs_bridge_encode_animation(tgs_buf *out, const TgsTypesAnimation *anim)
{
    TgsBridgeWriter w;
    if (!out || !anim) return false;
    w.buf = out;
    w.ok = true;
    bridge_str(&w, tgs_json_str("TGSB", 4));
    bridge_byte(&w, 1);
    bridge_byte(&w, 0);
    bridge_f64(&w, anim->width);
    bridge_f64(&w, anim->height);
    bridge_f64(&w, anim->fps);
    bridge_f64(&w, anim->in_frame);
    bridge_f64(&w, anim->out_frame);
    bridge_f64(&w, anim->duration);
    bridge_layers(&w, anim->layers, anim->layers_len);
    bridge_u32(&w, (uint32_t)anim->assets_len);
    for (size_t i = 0; i < anim->assets_len; i++) bridge_asset(&w, &anim->assets[i]);
    bridge_opt_str(&w, anim->name);
    bridge_opt_str(&w, anim->version);
    bridge_byte(&w, anim->tgs ? 1 : 0);
    bridge_byte(&w, anim->is3d ? 1 : 0);
    if (!anim->markers) {
        bridge_byte(&w, 0);
    } else {
        bridge_byte(&w, 1);
        bridge_u32(&w, (uint32_t)anim->markers_len);
        for (size_t i = 0; i < anim->markers_len; i++) {
            bridge_opt_str(&w, anim->markers[i].name);
            bridge_f64(&w, anim->markers[i].start_frame);
            bridge_f64(&w, anim->markers[i].end_frame);
        }
    }
    return w.ok;
}
