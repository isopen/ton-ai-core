#include "../src/tgs_keyframes.h"
#include "../src/tgs_keypath.h"
#include "../src/tgs_jsutil.h"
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

static bool near(double a, double b)
{
    double d = a - b;
    if (d < 0.0) d = -d;
    return d < 1e-9;
}

static TgsTypesProperty parse_prop(tgs_arena *arena, const char *json)
{
    TgsTypesProperty prop;
    memset(&prop, 0, sizeof prop);
    TgsJsonValue *v = 0;
    if (!tgs_json_parse(json, strlen(json), arena, &v)) return prop;
    return tgs_keyframes_parse_value(arena, v);
}

static TgsTypesProperty make_prop(tgs_arena *arena)
{
    TgsTypesProperty prop;
    memset(&prop, 0, sizeof prop);
    prop.data = (TgsTypesPropertyData *)tgs_arena_zalloc(arena, sizeof(TgsTypesPropertyData), 8);
    if (prop.data) prop.data->value = tgs_json_value_null(arena);
    return prop;
}

static double result_first(const TgsJsonValue *v)
{
    double x = 0.0;
    if (tgs_json_arr_first_num(v, &x)) return x;
    if (tgs_json_as_f64(v, &x)) return x;
    return TGS_TYPES_NO_F64;
}

static double result_at(const TgsJsonValue *v, size_t i)
{
    double x = 0.0;
    if (tgs_json_arr_at(v, i, &x)) return x;
    return TGS_TYPES_NO_F64;
}

static bool object_bool(const TgsJsonValue *v, const char *key)
{
    const TgsJsonValue *x = tgs_json_get(v, tgs_json_str(key, strlen(key)));
    return x && x->kind == TGS_JSON_BOOL && x->data.boolean;
}

static void test_linear(tgs_arena *parse, tgs_arena *scratch)
{
    TgsTypesProperty p = parse_prop(
        parse, "{\"k\":[{\"t\":0,\"s\":[0],\"e\":[10]},{\"t\":10,\"s\":[10]}]}");
    TgsJsonValue *r = tgs_keyframes_interpolate(scratch, &p, 5.0);
    check(near(result_first(r), 5.0), "linear midpoint");
    tgs_arena_reset(scratch);
    r = tgs_keyframes_interpolate(scratch, &p, -1.0);
    check(near(result_first(r), 0.0), "linear before start");
    tgs_arena_reset(scratch);
    r = tgs_keyframes_interpolate(scratch, &p, 10.0);
    check(near(result_first(r), 10.0), "linear at last end");
    tgs_arena_reset(scratch);
    r = tgs_keyframes_interpolate(scratch, &p, 25.0);
    check(near(result_first(r), 10.0), "linear after end");
    tgs_arena_reset(scratch);
}

static void test_hold(tgs_arena *parse, tgs_arena *scratch)
{
    TgsTypesProperty p = parse_prop(
        parse, "{\"k\":[{\"t\":0,\"s\":[3],\"e\":[9],\"h\":1},{\"t\":10,\"s\":[9]}]}");
    TgsJsonValue *r = tgs_keyframes_interpolate(scratch, &p, 5.0);
    check(near(result_first(r), 3.0), "hold via h");
    tgs_arena_reset(scratch);
    TgsTypesProperty q = parse_prop(
        parse, "{\"k\":[{\"t\":0,\"s\":[4],\"e\":[9]},{\"t\":10,\"s\":[9]}]}");
    q.data->keyframes[0].hold = true;
    r = tgs_keyframes_interpolate(scratch, &q, 5.0);
    check(near(result_first(r), 4.0), "hold via flag");
    tgs_arena_reset(scratch);
}

static void test_eased(tgs_arena *parse, tgs_arena *scratch)
{
    TgsTypesProperty p = parse_prop(
        parse,
        "{\"k\":[{\"t\":0,\"s\":[0],\"e\":[10],\"o\":{\"x\":[0.42],\"y\":[0]},"
        "\"i\":{\"x\":[1],\"y\":[1]}},{\"t\":10,\"s\":[10]}]}");
    TgsJsonValue *r = tgs_keyframes_interpolate(scratch, &p, 5.0);
    TgsEasingBezierDef od;
    TgsEasingBezierDef id;
    TgsEasingCubicBezierEasing e;
    od.has_x = true;
    od.has_y = true;
    od.x = 0.42;
    od.y = 0.0;
    id.has_x = true;
    id.has_y = true;
    id.x = 1.0;
    id.y = 1.0;
    check(tgs_easing_build_easing(&od, &id, &e), "easing build");
    check(near(result_first(r), 10.0 * tgs_easing_value(e, 0.5)), "eased matches easing");
    check(result_first(r) < 5.0, "ease-in below linear");
    tgs_arena_reset(scratch);
}

static void test_multi(tgs_arena *parse, tgs_arena *scratch)
{
    TgsTypesProperty p = parse_prop(
        parse,
        "{\"k\":[{\"t\":0,\"s\":[0],\"e\":[10]},{\"t\":10,\"s\":[10],\"e\":[20]},"
        "{\"t\":20,\"s\":[20]}]}");
    check(near(result_first(tgs_keyframes_interpolate(scratch, &p, 5.0)), 5.0), "multi 5");
    tgs_arena_reset(scratch);
    check(near(result_first(tgs_keyframes_interpolate(scratch, &p, 10.0)), 10.0), "multi at key");
    tgs_arena_reset(scratch);
    check(near(result_first(tgs_keyframes_interpolate(scratch, &p, 15.0)), 15.0), "multi 15");
    tgs_arena_reset(scratch);
    check(near(result_first(tgs_keyframes_interpolate(scratch, &p, 19.0)), 19.0), "multi 19");
    tgs_arena_reset(scratch);
    check(near(result_first(tgs_keyframes_interpolate(scratch, &p, 20.0)), 20.0), "multi at end");
    tgs_arena_reset(scratch);
    check(near(result_first(tgs_keyframes_interpolate(scratch, &p, 30.0)), 20.0), "multi after end");
    tgs_arena_reset(scratch);
}

static void test_numeric_array(tgs_arena *parse, tgs_arena *scratch)
{
    TgsTypesProperty p = parse_prop(
        parse, "{\"k\":[{\"t\":0,\"s\":[1,2,3],\"e\":[3,4,5]},{\"t\":10,\"s\":[3,4,5]}]}");
    TgsJsonValue *r = tgs_keyframes_interpolate(scratch, &p, 5.0);
    check(tgs_json_is_nums(r), "numeric array result is nums");
    check(near(result_at(r, 0), 2.0), "numeric array 0");
    check(near(result_at(r, 1), 3.0), "numeric array 1");
    check(near(result_at(r, 2), 4.0), "numeric array 2");
    tgs_arena_reset(scratch);
}

static void test_object_value(tgs_arena *parse, tgs_arena *scratch)
{
    const char *json =
        "{\"k\":["
        "{\"t\":0,\"s\":{\"v\":[0,0],\"i\":[0,0],\"o\":[0,0],\"c\":true},"
        "\"e\":{\"v\":[10,10],\"i\":[0,0],\"o\":[0,0],\"c\":false}},"
        "{\"t\":10,\"s\":{\"v\":[10,10],\"i\":[0,0],\"o\":[0,0],\"c\":false}}"
        "]}";
    TgsTypesProperty p = parse_prop(parse, json);
    TgsJsonValue *r = tgs_keyframes_interpolate(scratch, &p, 5.0);
    check(r && r->kind == TGS_JSON_OBJECT, "object result");
    const TgsJsonValue *v = tgs_json_get(r, tgs_json_str("v", 1));
    check(v && near(result_first(v), 5.0), "object v lerp");
    check(v && near(result_at(v, 1), 5.0), "object v lerp 1");
    check(!object_bool(r, "c"), "object c from end");
    tgs_arena_reset(scratch);
}

static void test_split(tgs_arena *parse, tgs_arena *scratch)
{
    TgsTypesProperty p = parse_prop(
        parse,
        "{\"k\":[{\"t\":0,\"s\":[0,0],\"e\":[10,10]},{\"t\":10,\"s\":[10,10]}],"
        "\"x\":{\"k\":[{\"t\":0,\"s\":[0],\"e\":[20]},{\"t\":10,\"s\":[20]}]},"
        "\"y\":{\"k\":[{\"t\":0,\"s\":[0],\"e\":[40]},{\"t\":10,\"s\":[40]}]}}");
    TgsJsonValue *r = tgs_keyframes_interpolate(scratch, &p, 5.0);
    check(near(result_at(r, 0), 10.0), "split x");
    check(near(result_at(r, 1), 20.0), "split y");
    double n = 0.0;
    check(tgs_keyframes_interp_num(&p, 5.0, &n) && near(n, 10.0), "interp num split x");
    tgs_arena_reset(scratch);
}

static void test_position(tgs_arena *parse, tgs_arena *scratch)
{
    TgsTypesProperty p = parse_prop(
        parse,
        "{\"k\":[{\"t\":0,\"s\":[0,0],\"e\":[10,0],\"to\":[0,10],\"ti\":[0,-10]},"
        "{\"t\":10,\"s\":[10,0]}]}");
    TgsJsonValue *r = tgs_keyframes_interpolate(scratch, &p, 5.0);
    check(near(result_at(r, 0), 5.0), "position x midpoint");
    check(near(result_at(r, 1), 0.0), "position y midpoint");
    double n = 0.0;
    check(!tgs_keyframes_interp_num(&p, 5.0, &n), "interp num rejects tangents");
    tgs_arena_reset(scratch);
}

static void test_override(tgs_arena *parse, tgs_arena *scratch)
{
    TgsTypesProperty p = parse_prop(
        parse, "{\"k\":[{\"t\":0,\"s\":[1],\"e\":[2]},{\"t\":10,\"s\":[2]}]}");
    TgsTypesLayer layer;
    memset(&layer, 0, sizeof layer);
    layer.name = tgs_json_str("L1", 2);
    layer.index = TGS_TYPES_NO_F64;
    layer.transform.position = &p;
    TgsTypesAnimation anim;
    memset(&anim, 0, sizeof anim);
    anim.layers = &layer;
    anim.layers_len = 1;
    double nums[2];
    nums[0] = 7.0;
    nums[1] = 8.0;
    TgsTypesPropertyValue pv;
    pv.kind = TGS_JSON_ARRAY;
    pv.number = 0.0;
    pv.numbers = nums;
    pv.numbers_len = 2;
    TgsJsonStr err = {0, 0};
    const char *path = "L1.Transform";
    check(tgs_keypath_set_value(parse, &anim, tgs_json_str(path, strlen(path)),
                                TGS_KEYPATH_TR_POSITION, &pv, &err),
          "set position override");
    check(p.data->override_value.kind == TGS_JSON_ARRAY, "override kind");
    check(p.data->override_value.numbers_len == 2, "override len");
    const TgsJsonValue *go = tgs_keypath_get_override(&p, 0.0);
    check(go && near(result_at(go, 0), 7.0) && near(result_at(go, 1), 8.0), "get override");
    TgsJsonValue *r = tgs_keyframes_interpolate(scratch, &p, 5.0);
    check(r && near(result_at(r, 0), 7.0) && near(result_at(r, 1), 8.0), "interpolate override");
    tgs_arena_reset(scratch);
    TgsTypesPropertyValue nv;
    nv.kind = TGS_JSON_NUMBER;
    nv.number = 42.0;
    nv.numbers = 0;
    nv.numbers_len = 0;
    check(tgs_keypath_set_value(parse, &anim, tgs_json_str(path, strlen(path)),
                                TGS_KEYPATH_TR_POSITION, &nv, &err),
          "set number override");
    go = tgs_keypath_get_override(&p, 0.0);
    check(go && near(result_first(go), 42.0), "get number override");
    r = tgs_keyframes_interpolate(scratch, &p, 5.0);
    check(near(result_first(r), 42.0), "interpolate number override");
    tgs_arena_reset(scratch);
}

static void test_match(void)
{
    TgsJsonStr ab[2];
    ab[0] = tgs_json_str("a", 1);
    ab[1] = tgs_json_str("b", 1);
    TgsJsonStr abc[3];
    abc[0] = tgs_json_str("a", 1);
    abc[1] = tgs_json_str("b", 1);
    abc[2] = tgs_json_str("c", 1);
    check(tgs_keypath_match_key_path(tgs_json_str("**.*", 4), ab, 2), "match **.*");
    check(tgs_keypath_match_key_path(tgs_json_str("a.*", 3), ab, 2), "match a.*");
    check(!tgs_keypath_match_key_path(tgs_json_str("a.c", 3), ab, 2), "no match a.c");
    check(tgs_keypath_match_key_path(tgs_json_str("**", 2), ab, 2), "match **");
    check(tgs_keypath_match_key_path(tgs_json_str("a.**", 4), ab, 2), "match a.**");
    check(tgs_keypath_match_key_path(tgs_json_str("a.**.c", 6), abc, 3), "match a.**.c");
    check(tgs_keypath_match_key_path(tgs_json_str("**.b.*", 6), abc, 3), "match **.b.*");
    check(!tgs_keypath_match_key_path(tgs_json_str("*.b", 3), abc, 3), "no match *.b");
    check(tgs_keypath_match_key_path(tgs_json_str("", 0), 0, 0), "match empty empty");
    check(!tgs_keypath_match_key_path(tgs_json_str("", 0), ab, 2), "no match empty pattern");
}

static void test_set_value_shapes(tgs_arena *parse)
{
    TgsTypesAnimation anim;
    memset(&anim, 0, sizeof anim);
    TgsTypesLayer layer;
    memset(&layer, 0, sizeof layer);
    layer.name = tgs_json_str("L1", 2);
    layer.index = TGS_TYPES_NO_F64;
    TgsTypesProperty color = make_prop(parse);
    TgsTypesShape shape;
    memset(&shape, 0, sizeof shape);
    shape.shape_type = tgs_json_str("fill", 4);
    shape.name = tgs_json_str("Rect", 4);
    shape.color = &color;
    TgsTypesShape child;
    memset(&child, 0, sizeof child);
    child.shape_type = tgs_json_str("transform", 9);
    child.name = tgs_json_str("Transform", 9);
    TgsTypesProperty child_pos = make_prop(parse);
    child.position = &child_pos;
    shape.children = &child;
    shape.children_len = 1;
    layer.shapes = &shape;
    layer.shapes_len = 1;
    anim.layers = &layer;
    anim.layers_len = 1;
    TgsTypesPropertyValue cv;
    cv.kind = TGS_JSON_NUMBER;
    cv.number = 3.0;
    cv.numbers = 0;
    cv.numbers_len = 0;
    TgsJsonStr err = {0, 0};
    check(tgs_keypath_set_value(parse, &anim, tgs_json_str("L1.Rect", 7),
                                TGS_KEYPATH_FILL_COLOR, &cv, &err),
          "set fill color");
    check(color.data->override_value.kind == TGS_JSON_NUMBER, "fill override kind");
    check(near(color.data->override_value.number, 3.0), "fill override value");
    err = (TgsJsonStr){0, 0};
    check(tgs_keypath_set_value(parse, &anim, tgs_json_str("L1.Rect.Transform", 17),
                                TGS_KEYPATH_TR_POSITION, &cv, &err),
          "set transform child");
    check(child_pos.data->override_value.kind == TGS_JSON_NUMBER, "child transform override");
    err = (TgsJsonStr){0, 0};
    check(!tgs_keypath_set_value(parse, &anim, tgs_json_str("Nope", 4),
                                 TGS_KEYPATH_FILL_COLOR, &cv, &err),
          "set no match");
    check(err.ptr != 0 && err.len > 0, "set no match error");
}

int main(void)
{
    tgs_arena parse;
    tgs_arena scratch;
    tgs_arena_init(&parse, 4096);
    tgs_arena_init(&scratch, 4096);
    test_linear(&parse, &scratch);
    test_hold(&parse, &scratch);
    test_eased(&parse, &scratch);
    test_multi(&parse, &scratch);
    test_numeric_array(&parse, &scratch);
    test_object_value(&parse, &scratch);
    test_split(&parse, &scratch);
    test_position(&parse, &scratch);
    test_override(&parse, &scratch);
    test_match();
    test_set_value_shapes(&parse);
    tgs_arena_destroy(&scratch);
    tgs_arena_destroy(&parse);
    if (failures) {
        printf("keyframes tests: %d failures\n", failures);
    } else {
        printf("keyframes tests: ok\n");
    }
    return failures ? 1 : 0;
}
