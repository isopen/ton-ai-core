#include "tgs_serialize.h"

#include "tgs_json.h"

typedef struct {
    bool first;
} Fw;

static size_t ser_strlen(const char *s)
{
    size_t n = 0;
    while (s[n]) n++;
    return n;
}

static bool ser_push_c(tgs_buf *out, char c)
{
    return tgs_buf_push(out, &c, 1);
}

static bool ser_push_lit(tgs_buf *out, const char *s)
{
    return tgs_buf_push(out, s, ser_strlen(s));
}

static Fw fw_new(void)
{
    Fw w;
    w.first = true;
    return w;
}

static bool fw_sep(Fw *w, tgs_buf *out)
{
    if (w->first) {
        w->first = false;
        return true;
    }
    return ser_push_c(out, ',');
}

static bool fw_key(Fw *w, tgs_buf *out, const char *key)
{
    if (!fw_sep(w, out)) return false;
    return tgs_json_write_string(out, tgs_json_str(key, ser_strlen(key)));
}

static bool ser_is_finite(double v)
{
    return v - v == 0.0;
}

static bool fw_wr_f64(tgs_buf *out, double v)
{
    if (!ser_is_finite(v)) return false;
    return tgs_json_write_number(out, v);
}

static bool fw_f64(Fw *w, tgs_buf *out, const char *key, double v)
{
    if (!fw_key(w, out, key)) return false;
    if (!ser_push_c(out, ':')) return false;
    return fw_wr_f64(out, v);
}

static bool fw_opt_f64(Fw *w, tgs_buf *out, const char *key, double v)
{
    if (!tgs_types_has_f64(v)) return true;
    return fw_f64(w, out, key, v);
}

static bool fw_int_raw(Fw *w, tgs_buf *out, const char *key, unsigned v)
{
    if (!fw_key(w, out, key)) return false;
    if (!ser_push_c(out, ':')) return false;
    return tgs_json_write_number(out, (double)v);
}

static bool fw_raw(Fw *w, tgs_buf *out, const char *key, const char *lit)
{
    if (!fw_key(w, out, key)) return false;
    if (!ser_push_c(out, ':')) return false;
    return ser_push_lit(out, lit);
}

static bool fw_str(Fw *w, tgs_buf *out, const char *key, TgsJsonStr v)
{
    if (!fw_key(w, out, key)) return false;
    if (!ser_push_c(out, ':')) return false;
    return tgs_json_write_string(out, v);
}

static bool fw_opt_str(Fw *w, tgs_buf *out, const char *key, TgsJsonStr v)
{
    if (!tgs_types_has_str(v)) return true;
    return fw_str(w, out, key, v);
}

static bool fw_json(Fw *w, tgs_buf *out, const char *key, const TgsJsonValue *v)
{
    if (!fw_key(w, out, key)) return false;
    if (!ser_push_c(out, ':')) return false;
    if (!v) return ser_push_lit(out, "null");
    return tgs_json_write_value(out, v);
}

static bool fw_f64_arr(Fw *w, tgs_buf *out, const char *key, const double *vs, size_t len)
{
    if (!fw_key(w, out, key)) return false;
    if (!ser_push_c(out, ':')) return false;
    if (!ser_push_c(out, '[')) return false;
    for (size_t i = 0; i < len; i++) {
        if (i > 0 && !ser_push_c(out, ',')) return false;
        if (!fw_wr_f64(out, vs[i])) return false;
    }
    return ser_push_c(out, ']');
}

static bool fw_opt_f64_arr(Fw *w, tgs_buf *out, const char *key, const double *vs, size_t len)
{
    if (!vs) return true;
    return fw_f64_arr(w, out, key, vs, len);
}

static bool write_prop(tgs_buf *out, const TgsTypesProperty *p);
static bool write_keyframe(tgs_buf *out, const TgsTypesKeyframe *kfs, size_t len, size_t i);
static bool write_transform(tgs_buf *out, const TgsTypesTransform *tr);
static bool write_gradient(tgs_buf *out, const TgsTypesGradient *g);
static bool write_dash(tgs_buf *out, const TgsTypesDash *d);
static bool write_text_keyframe(tgs_buf *out, const TgsTypesTextKeyframe *k);
static bool write_text(tgs_buf *out, const TgsTypesText *t);
static bool write_mask(tgs_buf *out, const TgsTypesMask *m);
static bool write_shape(tgs_buf *out, const TgsTypesShape *s);
static bool write_layer(tgs_buf *out, const TgsTypesLayer *l);
static bool write_asset(tgs_buf *out, const TgsTypesAsset *x);
static bool write_marker(tgs_buf *out, const TgsTypesMarker *m);
static bool write_animation(tgs_buf *out, const TgsTypesAnimation *a);

static bool fw_prop(Fw *w, tgs_buf *out, const char *key, const TgsTypesProperty *p)
{
    if (!fw_key(w, out, key)) return false;
    if (!ser_push_c(out, ':')) return false;
    return write_prop(out, p);
}

static bool fw_opt_prop(Fw *w, tgs_buf *out, const char *key, const TgsTypesProperty *p)
{
    if (!p) return true;
    return fw_prop(w, out, key, p);
}

static bool write_prop(tgs_buf *out, const TgsTypesProperty *p)
{
    const TgsTypesPropertyData *d = tgs_types_prop(p);
    Fw w = fw_new();
    if (!ser_push_c(out, '{')) return false;
    if (!fw_raw(&w, out, "animated", d->animated ? "true" : "false")) return false;
    if (d->value && !tgs_json_is_null(d->value)) {
        if (!fw_json(&w, out, "value", d->value)) return false;
    }
    if (d->keyframes) {
        if (!fw_sep(&w, out)) return false;
        if (!ser_push_lit(out, "\"keyframes\":[")) return false;
        for (size_t i = 0; i < d->keyframes_len; i++) {
            if (i > 0 && !ser_push_c(out, ',')) return false;
            if (!write_keyframe(out, d->keyframes, d->keyframes_len, i)) return false;
        }
        if (!ser_push_c(out, ']')) return false;
    }
    if (!fw_opt_prop(&w, out, "x", d->x)) return false;
    if (!fw_opt_prop(&w, out, "y", d->y)) return false;
    return ser_push_c(out, '}');
}

static const TgsJsonValue *keyframe_end(const TgsTypesKeyframe *kfs, size_t len, size_t i)
{
    if (i >= len) return 0;
    const TgsTypesKeyframe *kf = &kfs[i];
    const TgsJsonValue *own = kf->hold ? kf->s : kf->e;
    if (i + 1 < len) {
        const TgsTypesKeyframe *next = &kfs[i + 1];
        if (next->e) return own;
        return next->s;
    }
    return own;
}

static bool write_keyframe(tgs_buf *out, const TgsTypesKeyframe *kfs, size_t len, size_t i)
{
    const TgsTypesKeyframe *k = &kfs[i];
    Fw w = fw_new();
    if (!ser_push_c(out, '{')) return false;
    if (!fw_sep(&w, out)) return false;
    if (!ser_push_lit(out, "\"t\":")) return false;
    if (!fw_wr_f64(out, k->t)) return false;
    if (!fw_json(&w, out, "s", k->s)) return false;
    if (!fw_opt_f64(&w, out, "endFrame", k->end_frame)) return false;
    if (!fw_raw(&w, out, "hold", k->hold ? "true" : "false")) return false;
    if (k->has_easing) {
        if (!fw_sep(&w, out)) return false;
        if (!ser_push_lit(out, "\"easing\":{\"x1\":")) return false;
        if (!fw_wr_f64(out, k->easing.x1)) return false;
        if (!ser_push_lit(out, ",\"y1\":")) return false;
        if (!fw_wr_f64(out, k->easing.y1)) return false;
        if (!ser_push_lit(out, ",\"x2\":")) return false;
        if (!fw_wr_f64(out, k->easing.x2)) return false;
        if (!ser_push_lit(out, ",\"y2\":")) return false;
        if (!fw_wr_f64(out, k->easing.y2)) return false;
        if (!ser_push_c(out, '}')) return false;
    }
    const TgsJsonValue *e = keyframe_end(kfs, len, i);
    if (e) {
        if (!fw_json(&w, out, "e", e)) return false;
    }
    if (!fw_opt_f64_arr(&w, out, "to", k->to, k->to_len)) return false;
    if (!fw_opt_f64_arr(&w, out, "ti", k->ti, k->ti_len)) return false;
    if (k->h) {
        if (!fw_json(&w, out, "h", k->h)) return false;
    }
    if (k->n) {
        if (!fw_json(&w, out, "n", k->n)) return false;
    }
    return ser_push_c(out, '}');
}

static bool write_transform(tgs_buf *out, const TgsTypesTransform *tr)
{
    Fw w = fw_new();
    if (!ser_push_c(out, '{')) return false;
    if (!fw_opt_prop(&w, out, "opacity", tr->opacity)) return false;
    if (!fw_opt_prop(&w, out, "rotation", tr->rotation)) return false;
    if (!fw_opt_prop(&w, out, "position", tr->position)) return false;
    if (!fw_opt_prop(&w, out, "anchor", tr->anchor)) return false;
    if (!fw_opt_prop(&w, out, "scale", tr->scale)) return false;
    if (!fw_opt_prop(&w, out, "skew", tr->skew)) return false;
    if (!fw_opt_prop(&w, out, "skewAxis", tr->skew_axis)) return false;
    if (!fw_opt_prop(&w, out, "startOpacity", tr->start_opacity)) return false;
    if (!fw_opt_prop(&w, out, "endOpacity", tr->end_opacity)) return false;
    return ser_push_c(out, '}');
}

static bool write_gradient(tgs_buf *out, const TgsTypesGradient *g)
{
    Fw w = fw_new();
    if (!ser_push_c(out, '{')) return false;
    if (!fw_int_raw(&w, out, "type", (unsigned)g->gradient_type)) return false;
    if (!fw_prop(&w, out, "startPoint", &g->start_point)) return false;
    if (!fw_prop(&w, out, "endPoint", &g->end_point)) return false;
    if (!fw_opt_prop(&w, out, "highlightLength", g->highlight_length)) return false;
    if (!fw_opt_prop(&w, out, "highlightAngle", g->highlight_angle)) return false;
    if (!fw_opt_f64(&w, out, "colorPoints", g->color_points)) return false;
    if (!fw_prop(&w, out, "stops", &g->stops)) return false;
    return ser_push_c(out, '}');
}

static bool write_dash(tgs_buf *out, const TgsTypesDash *d)
{
    Fw w = fw_new();
    if (!ser_push_c(out, '{')) return false;
    if (!fw_opt_str(&w, out, "name", d->name)) return false;
    if (!fw_prop(&w, out, "value", &d->value)) return false;
    return ser_push_c(out, '}');
}

static bool write_text_keyframe(tgs_buf *out, const TgsTypesTextKeyframe *k)
{
    Fw w = fw_new();
    if (!ser_push_c(out, '{')) return false;
    if (!fw_sep(&w, out)) return false;
    if (!ser_push_lit(out, "\"at\":")) return false;
    if (!fw_wr_f64(out, k->at)) return false;
    if (!fw_str(&w, out, "text", k->text)) return false;
    if (!fw_opt_f64(&w, out, "fontSize", k->font_size)) return false;
    if (!fw_opt_str(&w, out, "fontFamily", k->font_family)) return false;
    if (!fw_opt_f64_arr(&w, out, "fillColor", k->fill_color, k->fill_color_len)) return false;
    if (!fw_opt_f64(&w, out, "justify", k->justify)) return false;
    if (!fw_opt_f64(&w, out, "lineHeight", k->line_height)) return false;
    if (!fw_opt_f64(&w, out, "tracking", k->tracking)) return false;
    if (!fw_opt_f64_arr(&w, out, "strokeColor", k->stroke_color, k->stroke_color_len)) return false;
    if (!fw_opt_f64(&w, out, "strokeWidth", k->stroke_width)) return false;
    return ser_push_c(out, '}');
}

static bool write_text(tgs_buf *out, const TgsTypesText *t)
{
    Fw w = fw_new();
    if (!ser_push_c(out, '{')) return false;
    if (!fw_str(&w, out, "text", t->text)) return false;
    if (!fw_opt_f64(&w, out, "fontSize", t->font_size)) return false;
    if (!fw_opt_str(&w, out, "fontFamily", t->font_family)) return false;
    if (!fw_opt_f64_arr(&w, out, "fillColor", t->fill_color, t->fill_color_len)) return false;
    if (!fw_opt_f64(&w, out, "justify", t->justify)) return false;
    if (!fw_opt_f64(&w, out, "lineHeight", t->line_height)) return false;
    if (!fw_opt_f64(&w, out, "tracking", t->tracking)) return false;
    if (!fw_opt_f64_arr(&w, out, "strokeColor", t->stroke_color, t->stroke_color_len)) return false;
    if (!fw_opt_f64(&w, out, "strokeWidth", t->stroke_width)) return false;
    if (t->keyframes) {
        if (!fw_sep(&w, out)) return false;
        if (!ser_push_lit(out, "\"keyframes\":[")) return false;
        for (size_t i = 0; i < t->keyframes_len; i++) {
            if (i > 0 && !ser_push_c(out, ',')) return false;
            if (!write_text_keyframe(out, &t->keyframes[i])) return false;
        }
        if (!ser_push_c(out, ']')) return false;
    }
    return ser_push_c(out, '}');
}

static bool write_mask(tgs_buf *out, const TgsTypesMask *m)
{
    Fw w = fw_new();
    if (!ser_push_c(out, '{')) return false;
    if (!fw_opt_str(&w, out, "name", m->name)) return false;
    if (!fw_raw(&w, out, "inverted", m->inverted ? "true" : "false")) return false;
    if (!fw_int_raw(&w, out, "mode", (unsigned)m->mode)) return false;
    if (!fw_prop(&w, out, "path", &m->path)) return false;
    if (!fw_prop(&w, out, "opacity", &m->opacity)) return false;
    if (!fw_prop(&w, out, "expand", &m->expand)) return false;
    return ser_push_c(out, '}');
}

static const char *fill_rule_str(int32_t r)
{
    return r == TGS_TYPES_FILL_WINDING ? "\"winding\"" : "\"evenodd\"";
}

static const char *trim_mode_str(int32_t m)
{
    return m == TGS_TYPES_TRIM_SIMULTANEOUSLY ? "\"simultaneously\"" : "\"individually\"";
}

static bool write_shape(tgs_buf *out, const TgsTypesShape *s)
{
    Fw w = fw_new();
    if (!ser_push_c(out, '{')) return false;
    if (!fw_sep(&w, out)) return false;
    if (!ser_push_lit(out, "\"type\":")) return false;
    if (!tgs_json_write_string(out, s->shape_type)) return false;
    if (!fw_opt_str(&w, out, "name", s->name)) return false;
    if (!fw_opt_str(&w, out, "matchName", s->match_name)) return false;
    if (!fw_opt_f64(&w, out, "index", s->index)) return false;
    if (s->children) {
        if (!fw_sep(&w, out)) return false;
        if (!ser_push_lit(out, "\"children\":[")) return false;
        for (size_t i = 0; i < s->children_len; i++) {
            if (i > 0 && !ser_push_c(out, ',')) return false;
            if (!write_shape(out, &s->children[i])) return false;
        }
        if (!ser_push_c(out, ']')) return false;
    }
    if (!fw_opt_prop(&w, out, "position", s->position)) return false;
    if (!fw_opt_f64(&w, out, "starType", s->star_type)) return false;
    if (!fw_opt_prop(&w, out, "points", s->points)) return false;
    if (!fw_opt_prop(&w, out, "anchor", s->anchor)) return false;
    if (!fw_opt_prop(&w, out, "scale", s->scale)) return false;
    if (!fw_opt_prop(&w, out, "rotation", s->rotation)) return false;
    if (!fw_opt_prop(&w, out, "outerRadius", s->outer_radius)) return false;
    if (!fw_opt_prop(&w, out, "innerRadius", s->inner_radius)) return false;
    if (!fw_opt_prop(&w, out, "outerRoundness", s->outer_roundness)) return false;
    if (!fw_opt_prop(&w, out, "innerRoundness", s->inner_roundness)) return false;
    if (!fw_opt_prop(&w, out, "size", s->size)) return false;
    if (!fw_opt_prop(&w, out, "radius", s->radius)) return false;
    if (!fw_opt_f64(&w, out, "direction", s->direction)) return false;
    if (s->rd) {
        if (!fw_sep(&w, out)) return false;
        if (!ser_push_lit(out, "\"rd\":")) return false;
        if (!write_shape(out, s->rd)) return false;
    }
    if (!fw_opt_prop(&w, out, "color", s->color)) return false;
    if (s->gradient) {
        if (!fw_sep(&w, out)) return false;
        if (!ser_push_lit(out, "\"gradient\":")) return false;
        if (!write_gradient(out, s->gradient)) return false;
    }
    if (!fw_opt_prop(&w, out, "opacity", s->opacity)) return false;
    if (!fw_opt_prop(&w, out, "strokeWidth", s->stroke_width)) return false;
    if (!fw_opt_f64(&w, out, "lineCap", s->line_cap)) return false;
    if (!fw_opt_f64(&w, out, "lineJoin", s->line_join)) return false;
    if (!fw_opt_f64(&w, out, "miterLimit", s->miter_limit)) return false;
    if (s->fill_rule != TGS_TYPES_NO_I32) {
        if (!fw_raw(&w, out, "fillRule", fill_rule_str(s->fill_rule))) return false;
    }
    if (s->dashes) {
        if (!fw_sep(&w, out)) return false;
        if (!ser_push_lit(out, "\"dashes\":[")) return false;
        for (size_t i = 0; i < s->dashes_len; i++) {
            if (i > 0 && !ser_push_c(out, ',')) return false;
            if (!write_dash(out, &s->dashes[i])) return false;
        }
        if (!ser_push_c(out, ']')) return false;
    }
    if (!fw_opt_prop(&w, out, "copies", s->copies)) return false;
    if (!fw_opt_prop(&w, out, "copiesOffset", s->copies_offset)) return false;
    if (!fw_opt_f64(&w, out, "composite", s->composite)) return false;
    if (!fw_opt_f64(&w, out, "mergeMode", s->merge_mode)) return false;
    if (s->transform) {
        if (!fw_sep(&w, out)) return false;
        if (!ser_push_lit(out, "\"transform\":")) return false;
        if (!write_transform(out, s->transform)) return false;
    }
    if (!fw_opt_prop(&w, out, "start", s->start)) return false;
    if (!fw_opt_prop(&w, out, "end", s->end)) return false;
    if (!fw_opt_prop(&w, out, "offset", s->offset)) return false;
    if (s->trim_mode != TGS_TYPES_NO_I32) {
        if (!fw_raw(&w, out, "trimMode", trim_mode_str(s->trim_mode))) return false;
    }
    if (!fw_opt_prop(&w, out, "vertices", s->vertices)) return false;
    return ser_push_c(out, '}');
}

static bool write_layer(tgs_buf *out, const TgsTypesLayer *l)
{
    Fw w = fw_new();
    if (!ser_push_c(out, '{')) return false;
    if (!fw_opt_f64(&w, out, "index", l->index)) return false;
    if (!fw_int_raw(&w, out, "type", (unsigned)l->layer_type)) return false;
    if (!fw_sep(&w, out)) return false;
    if (!ser_push_lit(out, "\"transform\":")) return false;
    if (!write_transform(out, &l->transform)) return false;
    if (!fw_opt_str(&w, out, "name", l->name)) return false;
    if (!fw_opt_f64(&w, out, "parentIndex", l->parent_index)) return false;
    if (!fw_opt_str(&w, out, "refId", l->ref_id)) return false;
    if (!fw_opt_f64(&w, out, "inFrame", l->in_frame)) return false;
    if (!fw_opt_f64(&w, out, "outFrame", l->out_frame)) return false;
    if (!fw_opt_f64(&w, out, "startTime", l->start_time)) return false;
    if (!fw_opt_f64(&w, out, "stretch", l->stretch)) return false;
    if (!fw_opt_f64(&w, out, "autoOrient", l->auto_orient)) return false;
    if (l->is3d != TGS_TYPES_NO_BOOL) {
        if (!fw_raw(&w, out, "is3d", l->is3d ? "true" : "false")) return false;
    }
    if (!fw_opt_f64(&w, out, "blendMode", l->blend_mode)) return false;
    if (!fw_opt_str(&w, out, "solidColor", l->solid_color)) return false;
    if (!fw_opt_f64(&w, out, "solidWidth", l->solid_width)) return false;
    if (!fw_opt_f64(&w, out, "solidHeight", l->solid_height)) return false;
    if (!fw_opt_f64(&w, out, "layerWidth", l->layer_width)) return false;
    if (!fw_opt_f64(&w, out, "layerHeight", l->layer_height)) return false;
    if (l->matte_type != TGS_TYPES_MATTE_NONE) {
        if (!fw_int_raw(&w, out, "matteType", (unsigned)l->matte_type)) return false;
    }
    if (l->matte_target != TGS_TYPES_NO_BOOL) {
        if (!fw_raw(&w, out, "matteTarget", l->matte_target ? "true" : "false")) return false;
    }
    if (!fw_opt_prop(&w, out, "timeRemap", l->time_remap)) return false;
    if (l->masks) {
        if (!fw_sep(&w, out)) return false;
        if (!ser_push_lit(out, "\"masks\":[")) return false;
        for (size_t i = 0; i < l->masks_len; i++) {
            if (i > 0 && !ser_push_c(out, ',')) return false;
            if (!write_mask(out, &l->masks[i])) return false;
        }
        if (!ser_push_c(out, ']')) return false;
    }
    if (l->text) {
        if (!fw_sep(&w, out)) return false;
        if (!ser_push_lit(out, "\"text\":")) return false;
        if (!write_text(out, l->text)) return false;
    }
    if (l->shapes) {
        if (!fw_sep(&w, out)) return false;
        if (!ser_push_lit(out, "\"shapes\":[")) return false;
        for (size_t i = 0; i < l->shapes_len; i++) {
            if (i > 0 && !ser_push_c(out, ',')) return false;
            if (!write_shape(out, &l->shapes[i])) return false;
        }
        if (!ser_push_c(out, ']')) return false;
    }
    if (l->hidden != TGS_TYPES_NO_BOOL) {
        if (!fw_raw(&w, out, "hidden", l->hidden ? "true" : "false")) return false;
    }
    return ser_push_c(out, '}');
}

static bool write_asset(tgs_buf *out, const TgsTypesAsset *x)
{
    Fw w = fw_new();
    if (!ser_push_c(out, '{')) return false;
    if (!fw_opt_str(&w, out, "id", x->id)) return false;
    if (!fw_opt_f64(&w, out, "w", x->width)) return false;
    if (!fw_opt_f64(&w, out, "h", x->height)) return false;
    if (!fw_opt_str(&w, out, "u", x->u)) return false;
    if (!fw_opt_str(&w, out, "p", x->p)) return false;
    if (x->layers) {
        if (!fw_sep(&w, out)) return false;
        if (!ser_push_lit(out, "\"layers\":[")) return false;
        for (size_t i = 0; i < x->layers_len; i++) {
            if (i > 0 && !ser_push_c(out, ',')) return false;
            if (!write_layer(out, &x->layers[i])) return false;
        }
        if (!ser_push_c(out, ']')) return false;
    }
    return ser_push_c(out, '}');
}

static bool write_marker(tgs_buf *out, const TgsTypesMarker *m)
{
    Fw w = fw_new();
    if (!ser_push_c(out, '{')) return false;
    if (!fw_opt_str(&w, out, "name", m->name)) return false;
    if (!fw_f64(&w, out, "startFrame", m->start_frame)) return false;
    if (!fw_f64(&w, out, "endFrame", m->end_frame)) return false;
    return ser_push_c(out, '}');
}

static bool write_animation(tgs_buf *out, const TgsTypesAnimation *a)
{
    Fw w = fw_new();
    if (!ser_push_c(out, '{')) return false;
    if (!fw_f64(&w, out, "width", a->width)) return false;
    if (!fw_f64(&w, out, "height", a->height)) return false;
    if (!fw_f64(&w, out, "fps", a->fps)) return false;
    if (!fw_f64(&w, out, "inFrame", a->in_frame)) return false;
    if (!fw_f64(&w, out, "outFrame", a->out_frame)) return false;
    if (!fw_f64(&w, out, "duration", a->duration)) return false;
    if (!fw_sep(&w, out)) return false;
    if (!ser_push_lit(out, "\"layers\":[")) return false;
    for (size_t i = 0; i < a->layers_len; i++) {
        if (i > 0 && !ser_push_c(out, ',')) return false;
        if (!write_layer(out, &a->layers[i])) return false;
    }
    if (!ser_push_c(out, ']')) return false;
    if (!fw_sep(&w, out)) return false;
    if (!ser_push_lit(out, "\"assets\":[")) return false;
    for (size_t i = 0; i < a->assets_len; i++) {
        if (i > 0 && !ser_push_c(out, ',')) return false;
        if (!write_asset(out, &a->assets[i])) return false;
    }
    if (!ser_push_c(out, ']')) return false;
    if (!fw_opt_str(&w, out, "name", a->name)) return false;
    if (!fw_opt_str(&w, out, "version", a->version)) return false;
    if (!fw_raw(&w, out, "tgs", a->tgs ? "true" : "false")) return false;
    if (!fw_raw(&w, out, "is3d", a->is3d ? "true" : "false")) return false;
    if (a->markers) {
        if (!fw_sep(&w, out)) return false;
        if (!ser_push_lit(out, "\"markers\":[")) return false;
        for (size_t i = 0; i < a->markers_len; i++) {
            if (i > 0 && !ser_push_c(out, ',')) return false;
            if (!write_marker(out, &a->markers[i])) return false;
        }
        if (!ser_push_c(out, ']')) return false;
    }
    return ser_push_c(out, '}');
}

bool tgs_serialize_animation(tgs_buf *out, const TgsTypesAnimation *anim)
{
    if (!out || !anim) return false;
    return write_animation(out, anim);
}
