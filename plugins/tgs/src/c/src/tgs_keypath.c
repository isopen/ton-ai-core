#include "tgs_keypath.h"
#include "tgs_jsutil.h"

static bool kp_seg_is(TgsJsonStr seg, const char *lit, size_t len)
{
    return tgs_json_str_eq_bytes(seg, lit, len);
}

bool tgs_keypath_match_key_path(TgsJsonStr pattern, const TgsJsonStr *path, size_t path_len)
{
    size_t cap = pattern.len ? pattern.len : 1;
    TgsJsonStr *parts = (TgsJsonStr *)tgs_malloc(cap * sizeof(TgsJsonStr));
    if (!parts) return false;
    size_t parts_len = 0;
    size_t start = 0;
    for (size_t i = 0; i <= pattern.len; i++) {
        if (i == pattern.len || pattern.ptr[i] == '.') {
            if (i > start) {
                parts[parts_len].ptr = pattern.ptr + start;
                parts[parts_len].len = i - start;
                parts_len++;
            }
            start = i + 1;
        }
    }
    size_t pi = 0;
    size_t si = 0;
    int64_t star_si = -1;
    int64_t star_pi = -1;
    bool matched = false;
    while (si < path_len) {
        if (pi < parts_len && kp_seg_is(parts[pi], "**", 2)) {
            star_pi = (int64_t)pi;
            pi++;
            star_si = (int64_t)si;
            continue;
        }
        if (pi < parts_len && (kp_seg_is(parts[pi], "*", 1) || tgs_json_str_eq(parts[pi], path[si]))) {
            pi++;
            si++;
            continue;
        }
        if (star_pi != -1) {
            pi = (size_t)(star_pi + 1);
            star_si++;
            si = (size_t)star_si;
            continue;
        }
        matched = false;
        goto done;
    }
    while (pi < parts_len && kp_seg_is(parts[pi], "**", 2)) pi++;
    matched = pi == parts_len;
done:
    tgs_free(parts, cap * sizeof(TgsJsonStr));
    return matched;
}

static TgsJsonStr kp_shape_name(const TgsTypesShape *shape)
{
    if (shape->name.ptr) return shape->name;
    if (shape->match_name.ptr) return shape->match_name;
    return tgs_json_str("", 0);
}

static TgsJsonStr kp_layer_path(tgs_arena *arena, const TgsTypesLayer *layer)
{
    if (layer->name.ptr && layer->name.len > 0) return layer->name;
    if (tgs_types_has_f64(layer->index)) {
        TgsJsonValue tmp;
        tgs_memset(&tmp, 0, sizeof tmp);
        tmp.kind = TGS_JSON_NUMBER;
        tmp.data.number = layer->index;
        TgsJsonStr num = tgs_jsutil_str(arena, &tmp);
        tgs_buf buf = {0};
        bool ok = tgs_buf_push(&buf, "Layer ", 6) && tgs_buf_push(&buf, num.ptr, num.len);
        TgsJsonStr out = tgs_json_str("Layer ?", 7);
        if (ok) out = tgs_json_str_copy(arena, (const char *)buf.data, buf.len);
        tgs_buf_free(&buf);
        return out;
    }
    return tgs_json_str("Layer ?", 7);
}

static bool kp_apply_override(tgs_arena *arena, TgsTypesProperty *prop, const TgsTypesPropertyValue *value)
{
    if (!prop || !value) return false;
    TgsTypesPropertyData *data = tgs_types_prop_mut(prop, arena);
    if (!data) return false;
    data->override_value.kind = value->kind;
    data->override_value.number = value->number;
    data->override_value.numbers = 0;
    data->override_value.numbers_len = 0;
    if (value->kind == TGS_JSON_ARRAY && value->numbers_len > 0) {
        if (!value->numbers) return false;
        double *copy = (double *)tgs_arena_alloc(arena, value->numbers_len * sizeof(double), 8);
        if (!copy) return false;
        tgs_memcpy(copy, value->numbers, value->numbers_len * sizeof(double));
        data->override_value.numbers = copy;
        data->override_value.numbers_len = value->numbers_len;
    }
    TgsJsonValue *json = tgs_keypath_override_value(arena, prop);
    data->value = json ? json : tgs_json_value_null(arena);
    return true;
}

static TgsTypesProperty *kp_shape_target(TgsTypesShape *shape, TgsKeypathProperty prop_type)
{
    switch (prop_type) {
    case TGS_KEYPATH_FILL_COLOR:
        return shape->color;
    case TGS_KEYPATH_FILL_OPACITY:
        return shape->opacity;
    case TGS_KEYPATH_STROKE_COLOR:
        return shape->color;
    case TGS_KEYPATH_STROKE_OPACITY:
        return shape->opacity;
    case TGS_KEYPATH_STROKE_WIDTH:
        return shape->stroke_width;
    case TGS_KEYPATH_TRIM_START:
        return shape->start;
    case TGS_KEYPATH_TRIM_END:
        return shape->end;
    case TGS_KEYPATH_TR_ANCHOR:
        return shape->anchor;
    case TGS_KEYPATH_TR_POSITION:
        return shape->position;
    case TGS_KEYPATH_TR_SCALE:
        return shape->scale;
    case TGS_KEYPATH_TR_ROTATION:
        return shape->rotation;
    case TGS_KEYPATH_TR_OPACITY:
        return shape->opacity;
    }
    return 0;
}

static bool kp_apply_to_shape_property(tgs_arena *arena, TgsTypesShape *shape, TgsKeypathProperty prop_type,
                                       const TgsTypesPropertyValue *value)
{
    TgsTypesProperty *target = kp_shape_target(shape, prop_type);
    if (!target) return false;
    return kp_apply_override(arena, target, value);
}

static bool kp_apply_kind(tgs_arena *arena, TgsTypesShape *shape, TgsKeypathProperty prop_type,
                          const TgsTypesPropertyValue *value)
{
    if (kp_seg_is(shape->shape_type, "fill", 4)) {
        if (prop_type == TGS_KEYPATH_FILL_COLOR || prop_type == TGS_KEYPATH_FILL_OPACITY) {
            return kp_apply_to_shape_property(arena, shape, prop_type, value);
        }
        return false;
    }
    if (kp_seg_is(shape->shape_type, "stroke", 6)) {
        if (prop_type == TGS_KEYPATH_STROKE_COLOR || prop_type == TGS_KEYPATH_STROKE_OPACITY
            || prop_type == TGS_KEYPATH_STROKE_WIDTH) {
            return kp_apply_to_shape_property(arena, shape, prop_type, value);
        }
        return false;
    }
    if (kp_seg_is(shape->shape_type, "trim", 4)) {
        if (prop_type == TGS_KEYPATH_TRIM_START || prop_type == TGS_KEYPATH_TRIM_END) {
            return kp_apply_to_shape_property(arena, shape, prop_type, value);
        }
        return false;
    }
    if (kp_seg_is(shape->shape_type, "transform", 9)) {
        if (prop_type == TGS_KEYPATH_TR_ANCHOR || prop_type == TGS_KEYPATH_TR_POSITION
            || prop_type == TGS_KEYPATH_TR_SCALE || prop_type == TGS_KEYPATH_TR_ROTATION
            || prop_type == TGS_KEYPATH_TR_OPACITY) {
            return kp_apply_to_shape_property(arena, shape, prop_type, value);
        }
        return false;
    }
    return false;
}

static bool kp_path_append(tgs_arena *arena, const TgsJsonStr *path, size_t path_len, TgsJsonStr seg,
                           TgsJsonStr **out, size_t *out_len)
{
    size_t extra = seg.len > 0 ? 1 : 0;
    size_t len = path_len + extra;
    TgsJsonStr *next = (TgsJsonStr *)tgs_arena_alloc(arena, (len ? len : 1) * sizeof(TgsJsonStr), 8);
    if (!next) return false;
    if (path_len) tgs_memcpy(next, path, path_len * sizeof(TgsJsonStr));
    if (extra) next[len - 1] = seg;
    *out = next;
    *out_len = len;
    return true;
}

static bool kp_walk_shapes(tgs_arena *arena, TgsTypesShape *shapes, size_t count, const TgsJsonStr *path,
                           size_t path_len, TgsJsonStr keypath, TgsKeypathProperty prop_type,
                           const TgsTypesPropertyValue *value)
{
    bool matched = false;
    for (size_t idx = 0; idx < count; idx++) {
        TgsTypesShape *shape = &shapes[idx];
        TgsJsonStr name = kp_shape_name(shape);
        TgsJsonStr *full = 0;
        size_t full_len = 0;
        if (!kp_path_append(arena, path, path_len, name, &full, &full_len)) continue;
        bool has_transform = false;
        size_t transform_index = 0;
        if (shape->children) {
            for (size_t c = 0; c < shape->children_len; c++) {
                if (kp_seg_is(shape->children[c].shape_type, "transform", 9)) {
                    has_transform = true;
                    transform_index = c;
                    break;
                }
            }
        }
        if (has_transform) {
            TgsJsonStr *with_transform = 0;
            size_t with_transform_len = 0;
            if (kp_path_append(arena, full, full_len, tgs_json_str("Transform", 9),
                               &with_transform, &with_transform_len)
                && tgs_keypath_match_key_path(keypath, with_transform, with_transform_len)) {
                if (kp_apply_to_shape_property(arena, &shape->children[transform_index], prop_type, value)) {
                    matched = true;
                }
            }
        }
        if (tgs_keypath_match_key_path(keypath, full, full_len)) {
            if (kp_apply_kind(arena, shape, prop_type, value)) matched = true;
        }
        if (shape->children && shape->children_len > 0) {
            if (kp_walk_shapes(arena, shape->children, shape->children_len, full, full_len, keypath,
                               prop_type, value)) {
                matched = true;
            }
        }
    }
    return matched;
}

static bool kp_apply_to_transform(tgs_arena *arena, TgsTypesTransform *tr, TgsKeypathProperty prop_type,
                                  const TgsTypesPropertyValue *value)
{
    TgsTypesProperty *target = 0;
    switch (prop_type) {
    case TGS_KEYPATH_TR_ANCHOR:
        target = tr->anchor;
        break;
    case TGS_KEYPATH_TR_POSITION:
        target = tr->position;
        break;
    case TGS_KEYPATH_TR_SCALE:
        target = tr->scale;
        break;
    case TGS_KEYPATH_TR_ROTATION:
        target = tr->rotation;
        break;
    case TGS_KEYPATH_TR_OPACITY:
        target = tr->opacity;
        break;
    default:
        target = 0;
        break;
    }
    if (!target) return false;
    return kp_apply_override(arena, target, value);
}

static TgsJsonStr kp_error(tgs_arena *arena, TgsJsonStr keypath)
{
    static const char prefix[] = "setValue: no property matched keypath \"";
    TgsJsonStr none = {0, 0};
    if (!arena) return none;
    size_t prefix_len = sizeof prefix - 1;
    size_t total = prefix_len + keypath.len + 1;
    char *out = (char *)tgs_arena_alloc(arena, total, 1);
    if (!out) return none;
    tgs_memcpy(out, prefix, prefix_len);
    if (keypath.len) tgs_memcpy(out + prefix_len, keypath.ptr, keypath.len);
    out[total - 1] = '"';
    return tgs_json_str(out, total);
}

bool tgs_keypath_set_value(tgs_arena *arena, TgsTypesAnimation *animation, TgsJsonStr keypath,
                           TgsKeypathProperty prop_type, const TgsTypesPropertyValue *value,
                           TgsJsonStr *error)
{
    if (error) *error = (TgsJsonStr){0, 0};
    if (!animation || !value) {
        if (error) *error = kp_error(arena, keypath);
        return false;
    }
    bool matched = false;
    for (size_t i = 0; i < animation->layers_len; i++) {
        TgsTypesLayer *layer = &animation->layers[i];
        TgsJsonStr base = kp_layer_path(arena, layer);
        TgsJsonStr with_transform[2];
        with_transform[0] = base;
        with_transform[1] = tgs_json_str("Transform", 9);
        if (tgs_keypath_match_key_path(keypath, with_transform, 2)) {
            if (kp_apply_to_transform(arena, &layer->transform, prop_type, value)) matched = true;
        }
        if (layer->shapes) {
            TgsJsonStr base_path[1];
            base_path[0] = base;
            if (kp_walk_shapes(arena, layer->shapes, layer->shapes_len, base_path, 1, keypath,
                               prop_type, value)) {
                matched = true;
            }
        }
    }
    if (!matched && error) *error = kp_error(arena, keypath);
    return matched;
}

TgsJsonValue *tgs_keypath_override_value(tgs_arena *arena, const TgsTypesProperty *prop)
{
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    if (data->override_value.kind == TGS_JSON_NUMBER) {
        return tgs_jsutil_num_value(arena, data->override_value.number);
    }
    if (data->override_value.kind == TGS_JSON_ARRAY) {
        TgsJsonValue *arr = tgs_json_value_array(arena);
        if (!arr) return 0;
        size_t len = data->override_value.numbers ? data->override_value.numbers_len : 0;
        for (size_t i = 0; i < len; i++) {
            TgsJsonValue *item = tgs_jsutil_num_value(arena, data->override_value.numbers[i]);
            if (!item || !tgs_json_array_push(arena, &arr->data.array, item)) return 0;
        }
        return arr;
    }
    return 0;
}

static bool kp_is_finite(double v)
{
    return v == v && v - v == 0.0;
}

static bool kp_expected_num(const TgsJsonValue *v, double want)
{
    if (!kp_is_finite(want)) return tgs_json_is_null(v);
    double got = 0.0;
    return tgs_json_as_f64(v, &got) && got == want;
}

static bool kp_value_matches_override(const TgsTypesPropertyData *data)
{
    const TgsTypesPropertyValue *ov = &data->override_value;
    if (ov->kind == TGS_JSON_NUMBER) return kp_expected_num(data->value, ov->number);
    if (ov->kind == TGS_JSON_ARRAY) {
        size_t len = 0;
        if (!tgs_json_arr_len(data->value, &len)) return false;
        size_t want = ov->numbers ? ov->numbers_len : 0;
        if (len != want) return false;
        for (size_t i = 0; i < want; i++) {
            if (data->value->kind == TGS_JSON_NUMS) {
                double got = 0.0;
                if (!tgs_json_nums_get(&data->value->data.nums, i, &got)) return false;
                if (!kp_is_finite(ov->numbers[i]) || got != ov->numbers[i]) return false;
            } else if (data->value->kind == TGS_JSON_ARRAY) {
                if (!kp_expected_num(data->value->data.array.items[i], ov->numbers[i])) return false;
            } else {
                return false;
            }
        }
        return true;
    }
    return false;
}

const TgsJsonValue *tgs_keypath_get_override(const TgsTypesProperty *prop, double frame)
{
    (void)frame;
    const TgsTypesPropertyData *data = tgs_types_prop(prop);
    if (data->override_value.kind == 0) return 0;
    if (!kp_value_matches_override(data)) return 0;
    return data->value;
}
