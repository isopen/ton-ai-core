#include "../src/tgs_serialize.h"
#include "../src/tgs_json.h"
#include <stdio.h>
#include <string.h>

static int failures = 0;

static void check(bool condition, const char *label)
{
    if (!condition) {
        failures++;
        printf("FAIL %s\n", label);
    }
}

static TgsJsonStr str_of(const char *s)
{
    return tgs_json_str(s, strlen(s));
}

static TgsJsonValue *jnum(tgs_arena *arena, double v)
{
    return tgs_json_jn(arena, v);
}

static TgsJsonValue *jstr(tgs_arena *arena, const char *s)
{
    return tgs_json_js(arena, str_of(s));
}

static TgsJsonValue *jbool(tgs_arena *arena, bool b)
{
    return tgs_json_value_bool(arena, b);
}

static TgsJsonValue *jnull(tgs_arena *arena)
{
    return tgs_json_value_null(arena);
}

static TgsJsonValue *jnums2(tgs_arena *arena, double a, double b)
{
    return tgs_json_value_nums(arena, tgs_json_nums2(a, b));
}

static TgsJsonValue *jarr_doubles(tgs_arena *arena, const double *values, size_t len)
{
    TgsJsonValue *v = tgs_json_jarr(arena);
    TgsJsonArray *items = tgs_json_as_array_mut(v);
    for (size_t i = 0; i < len; i++) {
        if (!tgs_json_array_push(arena, items, tgs_json_jn(arena, values[i]))) return 0;
    }
    return v;
}

static TgsTypesProperty *prop_new(tgs_arena *arena, TgsJsonValue *value)
{
    TgsTypesProperty *p = tgs_types_prop_new(arena);
    TgsTypesPropertyData *d = tgs_types_prop_mut(p, arena);
    d->value = value;
    return p;
}

static void prop_set(tgs_arena *arena, TgsTypesProperty *p, TgsJsonValue *value)
{
    TgsTypesPropertyData *d = tgs_types_prop_mut(p, arena);
    d->value = value;
}

static TgsTypesProperty *prop_new_kf(tgs_arena *arena, TgsJsonValue *value, TgsTypesKeyframe *kfs, size_t len)
{
    TgsTypesProperty *p = tgs_types_prop_new(arena);
    TgsTypesPropertyData *d = tgs_types_prop_mut(p, arena);
    d->animated = true;
    d->value = value;
    d->keyframes = kfs;
    d->keyframes_len = len;
    return p;
}

static void shape_init_empty(TgsTypesShape *s)
{
    tgs_memset(s, 0, sizeof(*s));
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

static void layer_init_empty(TgsTypesLayer *l)
{
    tgs_memset(l, 0, sizeof(*l));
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
    l->matte_target = TGS_TYPES_NO_BOOL;
    l->hidden = TGS_TYPES_NO_BOOL;
}

static void text_init_empty(TgsTypesText *t)
{
    tgs_memset(t, 0, sizeof(*t));
    t->font_size = TGS_TYPES_NO_F64;
    t->justify = TGS_TYPES_NO_F64;
    t->line_height = TGS_TYPES_NO_F64;
    t->tracking = TGS_TYPES_NO_F64;
    t->stroke_width = TGS_TYPES_NO_F64;
}

static void text_keyframe_init_empty(TgsTypesTextKeyframe *k)
{
    tgs_memset(k, 0, sizeof(*k));
    k->font_size = TGS_TYPES_NO_F64;
    k->justify = TGS_TYPES_NO_F64;
    k->line_height = TGS_TYPES_NO_F64;
    k->tracking = TGS_TYPES_NO_F64;
    k->stroke_width = TGS_TYPES_NO_F64;
}

static void build_animation(tgs_arena *arena, TgsTypesAnimation *anim)
{
    TgsTypesKeyframe *kfs = tgs_arena_zalloc(arena, 2 * sizeof(TgsTypesKeyframe), 8);
    double *to0 = tgs_arena_alloc(arena, 2 * sizeof(double), 8);
    double *ti0 = tgs_arena_alloc(arena, 1 * sizeof(double), 8);
    to0[0] = 1.0;
    to0[1] = 2.5;
    ti0[0] = 3.0;

    kfs[0].t = 0.0;
    kfs[0].s = jnums2(arena, 10.0, 20.0);
    kfs[0].end_frame = 0.0;
    kfs[0].hold = false;
    kfs[0].has_easing = true;
    kfs[0].easing.x1 = 0.25;
    kfs[0].easing.y1 = 0.1;
    kfs[0].easing.x2 = 0.25;
    kfs[0].easing.y2 = 1.0;
    kfs[0].e = jnums2(arena, 70.0, 80.0);
    kfs[0].to = to0;
    kfs[0].to_len = 2;
    kfs[0].ti = ti0;
    kfs[0].ti_len = 1;
    kfs[0].h = jbool(arena, true);
    kfs[0].n = jstr(arena, "linear");

    kfs[1].t = 30.0;
    kfs[1].s = jnums2(arena, 30.0, 40.0);
    kfs[1].end_frame = 30.0;
    kfs[1].hold = true;
    kfs[1].e = jnums2(arena, 50.0, 60.0);

    TgsTypesTransform transform;
    tgs_memset(&transform, 0, sizeof(transform));
    transform.opacity = prop_new(arena, jnum(arena, 100.0));
    transform.position = prop_new_kf(arena, jnums2(arena, 10.0, 20.0), kfs, 2);
    transform.anchor = prop_new(arena, jnum(arena, 0.0));

    TgsTypesMask *mask = tgs_arena_zalloc(arena, sizeof(TgsTypesMask), 8);
    mask->name = str_of("mask");
    mask->inverted = true;
    mask->mode = TGS_TYPES_MASK_ADD;
    prop_set(arena, &mask->path, jnum(arena, 1.0));
    prop_set(arena, &mask->opacity, jnull(arena));
    prop_set(arena, &mask->expand, jbool(arena, true));

    TgsTypesTextKeyframe *text_kf = tgs_arena_zalloc(arena, sizeof(TgsTypesTextKeyframe), 8);
    text_keyframe_init_empty(text_kf);
    double *text_kf_fill = tgs_arena_alloc(arena, 1 * sizeof(double), 8);
    double *text_kf_stroke = tgs_arena_alloc(arena, 2 * sizeof(double), 8);
    text_kf_fill[0] = 0.5;
    text_kf_stroke[0] = 0.25;
    text_kf_stroke[1] = 0.75;
    text_kf->at = 10.0;
    text_kf->text = str_of("Hi");
    text_kf->font_size = 12.0;
    text_kf->font_family = str_of("Mono");
    text_kf->fill_color = text_kf_fill;
    text_kf->fill_color_len = 1;
    text_kf->justify = 1.0;
    text_kf->line_height = 2.0;
    text_kf->tracking = 0.5;
    text_kf->stroke_color = text_kf_stroke;
    text_kf->stroke_color_len = 2;

    TgsTypesText *text = tgs_arena_zalloc(arena, sizeof(TgsTypesText), 8);
    text_init_empty(text);
    double *text_fill = tgs_arena_alloc(arena, 3 * sizeof(double), 8);
    double *text_stroke = tgs_arena_alloc(arena, 3 * sizeof(double), 8);
    text_fill[0] = 1.0;
    text_fill[1] = 0.0;
    text_fill[2] = 0.0;
    text_stroke[0] = 0.0;
    text_stroke[1] = 0.0;
    text_stroke[2] = 1.0;
    text->text = str_of("Hello");
    text->font_size = 24.0;
    text->font_family = str_of("Arial");
    text->fill_color = text_fill;
    text->fill_color_len = 3;
    text->justify = 0.0;
    text->line_height = 1.5;
    text->tracking = 2.0;
    text->stroke_color = text_stroke;
    text->stroke_color_len = 3;
    text->stroke_width = 3.0;
    text->keyframes = text_kf;
    text->keyframes_len = 1;

    TgsTypesGradient *gradient = tgs_arena_zalloc(arena, sizeof(TgsTypesGradient), 8);
    gradient->gradient_type = TGS_TYPES_GRADIENT_LINEAR;
    prop_set(arena, &gradient->start_point, jnums2(arena, 0.0, 0.0));
    prop_set(arena, &gradient->end_point, jnums2(arena, 10.0, 10.0));
    gradient->highlight_length = prop_new(arena, jnum(arena, 1.0));
    gradient->highlight_angle = prop_new(arena, jnum(arena, 2.0));
    gradient->color_points = 3.0;
    static const double stops_values[8] = {0.0, 1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 1.0};
    prop_set(arena, &gradient->stops, jarr_doubles(arena, stops_values, 8));

    TgsTypesDash *dash = tgs_arena_zalloc(arena, sizeof(TgsTypesDash), 8);
    dash->name = str_of("dash");
    prop_set(arena, &dash->value, jnums2(arena, 2.0, 3.0));

    TgsTypesShape *child = tgs_arena_zalloc(arena, sizeof(TgsTypesShape), 8);
    shape_init_empty(child);
    child->shape_type = str_of("el");
    child->name = str_of("ellipse");
    child->children = tgs_arena_zalloc(arena, sizeof(TgsTypesShape), 8);
    child->children_len = 0;
    child->fill_rule = TGS_TYPES_FILL_EVENODD;
    child->trim_mode = TGS_TYPES_TRIM_INDIVIDUALLY;
    child->dashes = tgs_arena_zalloc(arena, sizeof(TgsTypesDash), 8);
    child->dashes_len = 0;

    TgsTypesShape *rd = tgs_arena_zalloc(arena, sizeof(TgsTypesShape), 8);
    shape_init_empty(rd);
    rd->shape_type = str_of("rc");
    rd->index = 3.0;

    TgsTypesShape *shape = tgs_arena_zalloc(arena, sizeof(TgsTypesShape), 8);
    shape_init_empty(shape);
    shape->shape_type = str_of("gr");
    shape->name = str_of("group");
    shape->match_name = str_of("Group");
    shape->index = 1.0;
    shape->children = child;
    shape->children_len = 1;
    shape->position = prop_new(arena, jnum(arena, 5.0));
    shape->star_type = 1.0;
    shape->points = prop_new(arena, jnum(arena, 5.0));
    shape->anchor = prop_new(arena, jnums2(arena, 1.0, 2.0));
    shape->scale = prop_new(arena, jnums2(arena, 100.0, 100.0));
    shape->rotation = prop_new(arena, jnum(arena, 45.0));
    shape->outer_radius = prop_new(arena, jnum(arena, 10.0));
    shape->inner_radius = prop_new(arena, jnum(arena, 5.0));
    shape->outer_roundness = prop_new(arena, jnum(arena, 1.0));
    shape->inner_roundness = prop_new(arena, jnum(arena, 2.0));
    shape->size = prop_new(arena, jnums2(arena, 20.0, 30.0));
    shape->direction = 1.0;
    shape->rd = rd;
    double color_values[4] = {1.0, 0.0, 0.0, 1.0};
    shape->color = prop_new(arena, jarr_doubles(arena, color_values, 4));
    shape->gradient = gradient;
    shape->opacity = prop_new(arena, jnum(arena, 50.0));
    shape->stroke_width = prop_new(arena, jnum(arena, 2.0));
    shape->line_cap = 2.0;
    shape->miter_limit = 4.0;
    shape->fill_rule = TGS_TYPES_FILL_WINDING;
    shape->dashes = dash;
    shape->dashes_len = 1;
    shape->copies = prop_new(arena, jnum(arena, 1.0));
    shape->copies_offset = prop_new(arena, jnum(arena, 0.0));
    shape->composite = 1.0;
    shape->merge_mode = 2.0;
    TgsTypesTransform *shape_transform = tgs_arena_zalloc(arena, sizeof(TgsTypesTransform), 8);
    shape_transform->rotation = prop_new(arena, jnum(arena, 30.0));
    shape->transform = shape_transform;
    shape->start = prop_new(arena, jnum(arena, 0.0));
    shape->end = prop_new(arena, jnum(arena, 100.0));
    shape->offset = prop_new(arena, jnum(arena, 50.0));
    shape->trim_mode = TGS_TYPES_TRIM_SIMULTANEOUSLY;
    double vertex_values[4] = {0.0, 0.0, 1.0, 1.0};
    shape->vertices = prop_new(arena, jarr_doubles(arena, vertex_values, 4));

    TgsTypesLayer *layer = tgs_arena_zalloc(arena, sizeof(TgsTypesLayer), 8);
    layer_init_empty(layer);
    layer->index = 1.0;
    layer->layer_type = TGS_TYPES_LAYER_SHAPE;
    layer->transform = transform;
    layer->name = str_of("layer");
    layer->parent_index = 2.0;
    layer->ref_id = str_of("ref");
    layer->in_frame = 0.0;
    layer->out_frame = 90.0;
    layer->start_time = 0.0;
    layer->stretch = 1.0;
    layer->auto_orient = 1.0;
    layer->is3d = 1;
    layer->blend_mode = 0.0;
    layer->solid_color = str_of("#ff0000");
    layer->solid_height = 50.0;
    layer->layer_height = 512.0;
    layer->matte_type = TGS_TYPES_MATTE_ALPHA;
    layer->matte_target = 1;
    layer->time_remap = prop_new(arena, jnum(arena, 2.5));
    layer->masks = mask;
    layer->masks_len = 1;
    layer->text = text;
    layer->shapes = shape;
    layer->shapes_len = 1;
    layer->hidden = 0;

    TgsTypesAsset *asset = tgs_arena_zalloc(arena, sizeof(TgsTypesAsset), 8);
    asset->id = str_of("a1");
    asset->width = 100.0;
    asset->height = TGS_TYPES_NO_F64;
    asset->u = str_of("");
    asset->p = str_of("img.png");
    asset->layers = tgs_arena_zalloc(arena, sizeof(TgsTypesLayer), 8);
    asset->layers_len = 0;

    TgsTypesMarker *marker = tgs_arena_zalloc(arena, sizeof(TgsTypesMarker), 8);
    marker->name = str_of("mark");
    marker->start_frame = 0.0;
    marker->end_frame = 10.0;

    tgs_memset(anim, 0, sizeof(*anim));
    anim->width = 512.0;
    anim->height = 512.0;
    anim->fps = 60.0;
    anim->in_frame = 0.0;
    anim->out_frame = 90.0;
    anim->duration = 1.5;
    anim->layers = layer;
    anim->layers_len = 1;
    anim->assets = asset;
    anim->assets_len = 1;
    anim->name = str_of("anim");
    anim->version = str_of("5.5");
    anim->tgs = true;
    anim->is3d = false;
    anim->markers = marker;
    anim->markers_len = 1;
}

static const TgsJsonValue *obj_get(const TgsJsonValue *v, const char *key)
{
    return tgs_json_get(v, str_of(key));
}

static const TgsJsonValue *arr_item(const TgsJsonValue *v, size_t i)
{
    const TgsJsonArray *a = tgs_json_as_array(v);
    if (!a || i >= a->len) return 0;
    return a->items[i];
}

static bool check_num(const TgsJsonValue *v, double want, const char *label)
{
    double got = 0.0;
    bool ok = tgs_json_as_f64(v, &got) && got == want;
    check(ok, label);
    return ok;
}

static bool check_str(const TgsJsonValue *v, const char *want, const char *label)
{
    TgsJsonStr s;
    size_t len = strlen(want);
    bool ok = tgs_json_as_str(v, &s) && s.len == len && memcmp(s.ptr, want, len) == 0;
    check(ok, label);
    return ok;
}

static bool check_bool(const TgsJsonValue *v, bool want, const char *label)
{
    bool ok = v && v->kind == TGS_JSON_BOOL && v->data.boolean == want;
    check(ok, label);
    return ok;
}

static bool check_len(const TgsJsonValue *v, size_t want, const char *label)
{
    size_t got = 0;
    bool ok = tgs_json_arr_len(v, &got) && got == want;
    check(ok, label);
    return ok;
}

static bool check_arr_num(const TgsJsonValue *v, size_t i, double want, const char *label)
{
    double got = 0.0;
    bool ok = tgs_json_arr_at(v, i, &got) && got == want;
    check(ok, label);
    return ok;
}

static const char expected[] =
    "{\"width\":512,\"height\":512,\"fps\":60,\"inFrame\":0,\"outFrame\":90,\"duration\":1.5,"
    "\"layers\":[{\"index\":1,\"type\":4,\"transform\":{\"opacity\":{\"animated\":false,\"value\":100},"
    "\"position\":{\"animated\":true,\"value\":[10,20],\"keyframes\":[{\"t\":0,\"s\":[10,20],\"endFrame\":0,"
    "\"hold\":false,\"easing\":{\"x1\":0.25,\"y1\":0.1,\"x2\":0.25,\"y2\":1},\"e\":[70,80],\"to\":[1,2.5],"
    "\"ti\":[3],\"h\":true,\"n\":\"linear\"},{\"t\":30,\"s\":[30,40],\"endFrame\":30,\"hold\":true,\"e\":[30,"
    "40]}]},\"anchor\":{\"animated\":false,\"value\":0}},\"name\":\"layer\",\"parentIndex\":2,\"refId\":\"ref\","
    "\"inFrame\":0,\"outFrame\":90,\"startTime\":0,\"stretch\":1,\"autoOrient\":1,\"is3d\":true,\"blendMode\":0,"
    "\"solidColor\":\"#ff0000\",\"solidHeight\":50,\"layerHeight\":512,\"matteType\":1,\"matteTarget\":true,"
    "\"timeRemap\":{\"animated\":false,\"value\":2.5},\"masks\":[{\"name\":\"mask\",\"inverted\":true,\"mode\":1,"
    "\"path\":{\"animated\":false,\"value\":1},\"opacity\":{\"animated\":false},\"expand\":{\"animated\":false,"
    "\"value\":true}}],\"text\":{\"text\":\"Hello\",\"fontSize\":24,\"fontFamily\":\"Arial\",\"fillColor\":[1,0,0],"
    "\"justify\":0,\"lineHeight\":1.5,\"tracking\":2,\"strokeColor\":[0,0,1],\"strokeWidth\":3,"
    "\"keyframes\":[{\"at\":10,\"text\":\"Hi\",\"fontSize\":12,\"fontFamily\":\"Mono\",\"fillColor\":[0.5],"
    "\"justify\":1,\"lineHeight\":2,\"tracking\":0.5,\"strokeColor\":[0.25,0.75]}]},\"shapes\":[{\"type\":\"gr\","
    "\"name\":\"group\",\"matchName\":\"Group\",\"index\":1,\"children\":[{\"type\":\"el\",\"name\":\"ellipse\","
    "\"children\":[],\"fillRule\":\"evenodd\",\"dashes\":[],\"trimMode\":\"individually\"}],"
    "\"position\":{\"animated\":false,\"value\":5},\"starType\":1,\"points\":{\"animated\":false,\"value\":5},"
    "\"anchor\":{\"animated\":false,\"value\":[1,2]},\"scale\":{\"animated\":false,\"value\":[100,100]},"
    "\"rotation\":{\"animated\":false,\"value\":45},\"outerRadius\":{\"animated\":false,\"value\":10},"
    "\"innerRadius\":{\"animated\":false,\"value\":5},\"outerRoundness\":{\"animated\":false,\"value\":1},"
    "\"innerRoundness\":{\"animated\":false,\"value\":2},\"size\":{\"animated\":false,\"value\":[20,30]},"
    "\"direction\":1,\"rd\":{\"type\":\"rc\",\"index\":3},\"color\":{\"animated\":false,\"value\":[1,0,0,1]},"
    "\"gradient\":{\"type\":1,\"startPoint\":{\"animated\":false,\"value\":[0,0]},\"endPoint\":{\"animated\":false,"
    "\"value\":[10,10]},\"highlightLength\":{\"animated\":false,\"value\":1},"
    "\"highlightAngle\":{\"animated\":false,\"value\":2},\"colorPoints\":3,\"stops\":{\"animated\":false,"
    "\"value\":[0,1,0,0,1,0,0,1]}},\"opacity\":{\"animated\":false,\"value\":50},"
    "\"strokeWidth\":{\"animated\":false,\"value\":2},\"lineCap\":2,\"miterLimit\":4,\"fillRule\":\"winding\","
    "\"dashes\":[{\"name\":\"dash\",\"value\":{\"animated\":false,\"value\":[2,3]}}],"
    "\"copies\":{\"animated\":false,\"value\":1},\"copiesOffset\":{\"animated\":false,\"value\":0},\"composite\":1,"
    "\"mergeMode\":2,\"transform\":{\"rotation\":{\"animated\":false,\"value\":30}},\"start\":{\"animated\":false,"
    "\"value\":0},\"end\":{\"animated\":false,\"value\":100},\"offset\":{\"animated\":false,\"value\":50},"
    "\"trimMode\":\"simultaneously\",\"vertices\":{\"animated\":false,\"value\":[0,0,1,1]}}],\"hidden\":false}],"
    "\"assets\":[{\"id\":\"a1\",\"w\":100,\"u\":\"\",\"p\":\"img.png\",\"layers\":[]}],\"name\":\"anim\","
    "\"version\":\"5.5\",\"tgs\":true,\"is3d\":false,\"markers\":[{\"name\":\"mark\",\"startFrame\":0,"
    "\"endFrame\":10}]}";

int main(void)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 16384);

    TgsTypesAnimation anim;
    build_animation(&arena, &anim);

    tgs_buf out = {0};
    check(tgs_serialize_animation(&out, &anim), "serialize");

    bool exact = out.len == sizeof(expected) - 1 && memcmp(out.data, expected, out.len) == 0;
    if (!exact) {
        printf("ACTUAL: %.*s\n", (int)out.len, (const char *)out.data);
    }
    check(exact, "rust round-trip");

    tgs_arena parse_arena;
    tgs_arena_init(&parse_arena, 16384);
    TgsJsonValue *root = 0;
    check(tgs_json_parse((const char *)out.data, out.len, &parse_arena, &root), "parse back");
    check(root && root->kind == TGS_JSON_OBJECT, "root object");

    check_num(obj_get(root, "width"), 512.0, "anim width");
    check_num(obj_get(root, "height"), 512.0, "anim height");
    check_num(obj_get(root, "fps"), 60.0, "anim fps");
    check_num(obj_get(root, "duration"), 1.5, "anim duration");
    check_str(obj_get(root, "name"), "anim", "anim name");
    check_str(obj_get(root, "version"), "5.5", "anim version");
    check_bool(obj_get(root, "tgs"), true, "anim tgs");
    check_bool(obj_get(root, "is3d"), false, "anim is3d");
    check_len(obj_get(root, "layers"), 1, "anim layers");
    check_len(obj_get(root, "assets"), 1, "anim assets");
    check_len(obj_get(root, "markers"), 1, "anim markers");

    const TgsJsonValue *marker = arr_item(obj_get(root, "markers"), 0);
    check_str(obj_get(marker, "name"), "mark", "marker name");
    check_num(obj_get(marker, "startFrame"), 0.0, "marker start");
    check_num(obj_get(marker, "endFrame"), 10.0, "marker end");

    const TgsJsonValue *asset = arr_item(obj_get(root, "assets"), 0);
    check_str(obj_get(asset, "id"), "a1", "asset id");
    check_num(obj_get(asset, "w"), 100.0, "asset w");
    check(obj_get(asset, "h") == 0, "asset h omitted");
    check_str(obj_get(asset, "u"), "", "asset u empty");
    check_str(obj_get(asset, "p"), "img.png", "asset p");
    check_len(obj_get(asset, "layers"), 0, "asset layers empty");

    const TgsJsonValue *layer = arr_item(obj_get(root, "layers"), 0);
    check_num(obj_get(layer, "index"), 1.0, "layer index");
    check_num(obj_get(layer, "type"), 4.0, "layer type");
    check_str(obj_get(layer, "name"), "layer", "layer name");
    check_num(obj_get(layer, "parentIndex"), 2.0, "layer parent");
    check_num(obj_get(layer, "matteType"), 1.0, "layer matte type");
    check_bool(obj_get(layer, "matteTarget"), true, "layer matte target");
    check_bool(obj_get(layer, "is3d"), true, "layer is3d");
    check_bool(obj_get(layer, "hidden"), false, "layer hidden");
    check(obj_get(layer, "solidWidth") == 0, "layer solidWidth omitted");
    check(obj_get(layer, "layerWidth") == 0, "layer layerWidth omitted");

    const TgsJsonValue *transform = obj_get(layer, "transform");
    check_num(obj_get(obj_get(transform, "opacity"), "value"), 100.0, "transform opacity");
    check(obj_get(transform, "skew") == 0, "transform skew omitted");

    const TgsJsonValue *position = obj_get(transform, "position");
    check_bool(obj_get(position, "animated"), true, "position animated");
    check_len(obj_get(position, "value"), 2, "position value len");
    check_arr_num(obj_get(position, "value"), 0, 10.0, "position value 0");
    check_arr_num(obj_get(position, "value"), 1, 20.0, "position value 1");
    const TgsJsonValue *kfs = obj_get(position, "keyframes");
    check_len(kfs, 2, "position keyframes len");

    const TgsJsonValue *kf0 = arr_item(kfs, 0);
    check_num(obj_get(kf0, "t"), 0.0, "kf0 t");
    check_num(obj_get(kf0, "endFrame"), 0.0, "kf0 endFrame");
    check_bool(obj_get(kf0, "hold"), false, "kf0 hold");
    check_num(obj_get(obj_get(kf0, "easing"), "x1"), 0.25, "kf0 easing x1");
    check_num(obj_get(obj_get(kf0, "easing"), "y2"), 1.0, "kf0 easing y2");
    check_len(obj_get(kf0, "e"), 2, "kf0 e len");
    check_arr_num(obj_get(kf0, "e"), 0, 70.0, "kf0 e0");
    check_arr_num(obj_get(kf0, "e"), 1, 80.0, "kf0 e1");
    check_arr_num(obj_get(kf0, "to"), 1, 2.5, "kf0 to1");
    check_arr_num(obj_get(kf0, "ti"), 0, 3.0, "kf0 ti0");
    check_bool(obj_get(kf0, "h"), true, "kf0 h");
    check_str(obj_get(kf0, "n"), "linear", "kf0 n");

    const TgsJsonValue *kf1 = arr_item(kfs, 1);
    check_bool(obj_get(kf1, "hold"), true, "kf1 hold");
    check_arr_num(obj_get(kf1, "e"), 0, 30.0, "kf1 e0 from hold s");
    check_arr_num(obj_get(kf1, "e"), 1, 40.0, "kf1 e1 from hold s");
    check(obj_get(kf1, "to") == 0, "kf1 to omitted");
    check(obj_get(kf1, "easing") == 0, "kf1 easing omitted");

    const TgsJsonValue *masks = obj_get(layer, "masks");
    check_len(masks, 1, "masks len");
    const TgsJsonValue *mask = arr_item(masks, 0);
    check_str(obj_get(mask, "name"), "mask", "mask name");
    check_bool(obj_get(mask, "inverted"), true, "mask inverted");
    check_num(obj_get(mask, "mode"), 1.0, "mask mode");
    check_num(obj_get(obj_get(mask, "path"), "value"), 1.0, "mask path value");
    check(obj_get(obj_get(mask, "opacity"), "value") == 0, "mask opacity value omitted");

    const TgsJsonValue *text = obj_get(layer, "text");
    check_str(obj_get(text, "text"), "Hello", "text text");
    check_num(obj_get(text, "fontSize"), 24.0, "text fontSize");
    check_len(obj_get(text, "fillColor"), 3, "text fillColor");
    check_arr_num(obj_get(text, "fillColor"), 2, 0.0, "text fillColor 2");
    const TgsJsonValue *text_kfs = obj_get(text, "keyframes");
    check_len(text_kfs, 1, "text keyframes len");
    const TgsJsonValue *text_kf = arr_item(text_kfs, 0);
    check_num(obj_get(text_kf, "at"), 10.0, "text kf at");
    check_str(obj_get(text_kf, "text"), "Hi", "text kf text");
    check_arr_num(obj_get(text_kf, "strokeColor"), 1, 0.75, "text kf strokeColor");
    check(obj_get(text_kf, "strokeWidth") == 0, "text kf strokeWidth omitted");

    const TgsJsonValue *shapes = obj_get(layer, "shapes");
    check_len(shapes, 1, "shapes len");
    const TgsJsonValue *shape = arr_item(shapes, 0);
    check_str(obj_get(shape, "type"), "gr", "shape type");
    check_str(obj_get(shape, "name"), "group", "shape name");
    check_str(obj_get(shape, "matchName"), "Group", "shape matchName");
    check_str(obj_get(shape, "fillRule"), "winding", "shape fillRule");
    check_str(obj_get(shape, "trimMode"), "simultaneously", "shape trimMode");
    check_num(obj_get(shape, "lineCap"), 2.0, "shape lineCap");
    check(obj_get(shape, "lineJoin") == 0, "shape lineJoin omitted");
    check(obj_get(shape, "radius") == 0, "shape radius omitted");
    check_len(obj_get(shape, "dashes"), 1, "shape dashes len");
    check_str(obj_get(arr_item(obj_get(shape, "dashes"), 0), "name"), "dash", "dash name");

    const TgsJsonValue *children = obj_get(shape, "children");
    check_len(children, 1, "shape children len");
    const TgsJsonValue *child = arr_item(children, 0);
    check_str(obj_get(child, "type"), "el", "child type");
    check_str(obj_get(child, "fillRule"), "evenodd", "child fillRule");
    check_str(obj_get(child, "trimMode"), "individually", "child trimMode");
    check_len(obj_get(child, "children"), 0, "child children empty");
    check_len(obj_get(child, "dashes"), 0, "child dashes empty");

    check_str(obj_get(obj_get(shape, "rd"), "type"), "rc", "rd type");
    check_num(obj_get(obj_get(shape, "rd"), "index"), 3.0, "rd index");

    const TgsJsonValue *gradient = obj_get(shape, "gradient");
    check_num(obj_get(gradient, "type"), 1.0, "gradient type");
    check_num(obj_get(gradient, "colorPoints"), 3.0, "gradient colorPoints");
    check_len(obj_get(obj_get(gradient, "stops"), "value"), 8, "gradient stops len");

    tgs_buf bad = {0};
    TgsTypesAnimation broken = anim;
    broken.width = TGS_TYPES_NO_F64;
    check(!tgs_serialize_animation(&bad, &broken), "non-finite rejected");
    tgs_buf_free(&bad);

    tgs_buf_free(&out);
    tgs_arena_destroy(&parse_arena);
    tgs_arena_destroy(&arena);

    printf(failures ? "serialize tests: %d failures\n" : "serialize tests: ok\n", failures);
    return failures ? 1 : 0;
}
