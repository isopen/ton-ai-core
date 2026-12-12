#include "../src/tgs_static_check.h"
#include <stdio.h>

static int failures = 0;

static void check(bool condition, const char *label)
{
    if (!condition) {
        failures++;
        printf("FAIL %s\n", label);
    }
}

static TgsTypesPropertyData static_data;
static TgsTypesProperty static_prop;
static TgsTypesPropertyData animated_data;
static TgsTypesProperty animated_prop;
static TgsTypesPropertyData split_data;
static TgsTypesProperty split_prop;

static void init_props(void)
{
    static_prop.data = &static_data;
    animated_data.animated = true;
    animated_prop.data = &animated_data;
    split_data.x = &animated_prop;
    split_prop.data = &split_data;
}

static void test_static_animation(void)
{
    TgsTypesAnimation anim = {0};
    TgsTypesLayer layers[2] = {0};
    anim.in_frame = 0.0;
    anim.out_frame = 60.0;
    layers[0].in_frame = 0.0;
    layers[0].out_frame = 60.0;
    layers[0].transform.opacity = &static_prop;
    layers[1].in_frame = 0.0;
    layers[1].out_frame = 60.0;
    anim.layers = layers;
    anim.layers_len = 2;
    check(!tgs_static_check_has_animated_properties(&anim), "static animation has no animated properties");
    check(tgs_static_check_is_frame_invariant(&anim), "static animation is frame invariant");
}

static void test_animated_transform_property(void)
{
    TgsTypesAnimation anim = {0};
    TgsTypesLayer layers[1] = {0};
    anim.in_frame = 0.0;
    anim.out_frame = 60.0;
    layers[0].in_frame = 0.0;
    layers[0].out_frame = 60.0;
    layers[0].transform.opacity = &animated_prop;
    anim.layers = layers;
    anim.layers_len = 1;
    check(tgs_static_check_has_animated_properties(&anim), "animated transform property is detected");
    check(!tgs_static_check_is_frame_invariant(&anim), "animated transform property breaks invariance");
}

static void test_animated_split_dimension(void)
{
    TgsTypesAnimation anim = {0};
    TgsTypesLayer layers[1] = {0};
    anim.in_frame = 0.0;
    anim.out_frame = 60.0;
    layers[0].in_frame = 0.0;
    layers[0].out_frame = 60.0;
    layers[0].transform.position = &split_prop;
    anim.layers = layers;
    anim.layers_len = 1;
    check(tgs_static_check_has_animated_properties(&anim), "animated split dimension is detected");
}

static void test_animated_text_keyframes(void)
{
    TgsTypesAnimation anim = {0};
    TgsTypesLayer layers[1] = {0};
    TgsTypesTextKeyframe keyframe = {0};
    TgsTypesText text = {0};
    anim.in_frame = 0.0;
    anim.out_frame = 60.0;
    layers[0].in_frame = 0.0;
    layers[0].out_frame = 60.0;
    text.keyframes = &keyframe;
    text.keyframes_len = 1;
    layers[0].text = &text;
    anim.layers = layers;
    anim.layers_len = 1;
    check(tgs_static_check_has_animated_properties(&anim), "animated text keyframes are detected");
    check(!tgs_static_check_is_frame_invariant(&anim), "animated text keyframes break invariance");
}

static void test_timed_layers(void)
{
    TgsTypesAnimation anim = {0};
    TgsTypesLayer layers[2] = {0};
    anim.in_frame = 0.0;
    anim.out_frame = 60.0;
    layers[0].in_frame = 0.0;
    layers[0].out_frame = 30.0;
    layers[1].in_frame = 30.0;
    layers[1].out_frame = 60.0;
    anim.layers = layers;
    anim.layers_len = 2;
    check(tgs_static_check_has_animated_properties(&anim), "time sliced layers are timed");
    check(!tgs_static_check_is_frame_invariant(&anim), "time sliced layers break invariance");

    layers[0].out_frame = 60.0;
    layers[1].in_frame = 0.0;
    check(!tgs_static_check_has_animated_properties(&anim), "full coverage layers are not timed");
    check(tgs_static_check_is_frame_invariant(&anim), "full coverage layers are frame invariant");
}

static void test_asset_timed_layers(void)
{
    TgsTypesAnimation anim = {0};
    TgsTypesLayer asset_layers[2] = {0};
    TgsTypesAsset asset = {0};
    anim.in_frame = 0.0;
    anim.out_frame = 60.0;
    asset.id = tgs_json_str("comp", 4);
    asset.layers = asset_layers;
    asset.layers_len = 2;
    anim.assets = &asset;
    anim.assets_len = 1;

    asset_layers[0].in_frame = 0.0;
    asset_layers[0].out_frame = 30.0;
    asset_layers[1].in_frame = 30.0;
    asset_layers[1].out_frame = 60.0;
    check(tgs_static_check_has_animated_properties(&anim), "unequal asset layer spans are timed");

    asset_layers[0].in_frame = 0.0;
    asset_layers[0].out_frame = 60.0;
    asset_layers[1].in_frame = 0.0;
    asset_layers[1].out_frame = 60.0;
    check(!tgs_static_check_has_animated_properties(&anim), "equal asset layer spans are not timed");

    asset_layers[0].in_frame = TGS_TYPES_NO_F64;
    asset_layers[0].out_frame = TGS_TYPES_NO_F64;
    asset_layers[1].in_frame = TGS_TYPES_NO_F64;
    asset_layers[1].out_frame = TGS_TYPES_NO_F64;
    check(!tgs_static_check_has_animated_properties(&anim), "missing asset layer spans compare equal");
}

static void test_precomp_invariance(void)
{
    TgsTypesAnimation anim = {0};
    TgsTypesLayer root[1] = {0};
    TgsTypesLayer children[1] = {0};
    TgsTypesAsset asset = {0};
    anim.in_frame = 0.0;
    anim.out_frame = 180.0;
    root[0].in_frame = 0.0;
    root[0].out_frame = 180.0;
    root[0].ref_id = tgs_json_str("comp", 4);
    root[0].stretch = TGS_TYPES_NO_F64;
    children[0].in_frame = 0.0;
    children[0].out_frame = 180.0;
    asset.id = tgs_json_str("comp", 4);
    asset.layers = children;
    asset.layers_len = 1;
    anim.layers = root;
    anim.layers_len = 1;
    anim.assets = &asset;
    anim.assets_len = 1;

    check(tgs_static_check_is_frame_invariant(&anim), "static precomp is frame invariant");

    children[0].in_frame = 90.0;
    check(!tgs_static_check_is_frame_invariant(&anim), "toggling precomp child breaks invariance");

    children[0].in_frame = 0.0;
    asset.id = tgs_json_str("other", 5);
    check(tgs_static_check_is_frame_invariant(&anim), "unresolved reference is skipped");
}

static void test_stretched_precomp(void)
{
    TgsTypesAnimation anim = {0};
    TgsTypesLayer root[1] = {0};
    TgsTypesLayer children[1] = {0};
    TgsTypesAsset asset = {0};
    anim.in_frame = 0.0;
    anim.out_frame = 180.0;
    root[0].in_frame = 0.0;
    root[0].out_frame = 180.0;
    root[0].ref_id = tgs_json_str("comp", 4);
    root[0].start_time = 1.0;
    root[0].stretch = 2.0;
    children[0].in_frame = 0.0;
    children[0].out_frame = 89.0;
    asset.id = tgs_json_str("comp", 4);
    asset.layers = children;
    asset.layers_len = 1;
    anim.layers = root;
    anim.layers_len = 1;
    anim.assets = &asset;
    anim.assets_len = 1;

    check(tgs_static_check_is_frame_invariant(&anim), "stretched precomp uses truncated child range");

    children[0].out_frame = 88.0;
    check(!tgs_static_check_is_frame_invariant(&anim), "stretched precomp child ending early breaks invariance");

    children[0].out_frame = 89.0;
    root[0].stretch = 0.0;
    check(!tgs_static_check_is_frame_invariant(&anim), "non positive stretch breaks invariance");
}

static void test_precomp_depth_limit(void)
{
    TgsTypesAnimation anim = {0};
    TgsTypesLayer root[1] = {0};
    TgsTypesLayer children[1] = {0};
    TgsTypesAsset asset = {0};
    anim.in_frame = 0.0;
    anim.out_frame = 60.0;
    root[0].in_frame = 0.0;
    root[0].out_frame = 60.0;
    root[0].ref_id = tgs_json_str("loop", 4);
    root[0].stretch = TGS_TYPES_NO_F64;
    children[0].in_frame = 0.0;
    children[0].out_frame = 60.0;
    children[0].ref_id = tgs_json_str("loop", 4);
    children[0].stretch = TGS_TYPES_NO_F64;
    asset.id = tgs_json_str("loop", 4);
    asset.layers = children;
    asset.layers_len = 1;
    anim.layers = root;
    anim.layers_len = 1;
    anim.assets = &asset;
    anim.assets_len = 1;
    check(!tgs_static_check_is_frame_invariant(&anim), "recursive precomp exceeds the depth limit");
}

int main(void)
{
    init_props();
    test_static_animation();
    test_animated_transform_property();
    test_animated_split_dimension();
    test_animated_text_keyframes();
    test_timed_layers();
    test_asset_timed_layers();
    test_precomp_invariance();
    test_stretched_precomp();
    test_precomp_depth_limit();
    if (failures) {
        printf("static check tests: %d failures\n", failures);
        return 1;
    }
    printf("static check tests: ok\n");
    return 0;
}
