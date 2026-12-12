#include "../src/tgs_types.h"
#include <stdio.h>

static int failures = 0;

static void check(bool condition, const char *label)
{
    if (!condition) {
        failures++;
        printf("FAIL %s\n", label);
    }
}

int main(void)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 256);

    TgsTypesProperty prop = {0};
    check(tgs_types_prop_is_empty(&prop), "empty prop");
    check(tgs_types_prop(&prop)->animated == false, "empty prop data");
    check(tgs_json_is_null(tgs_types_prop(&prop)->value), "empty prop value is null");

    TgsTypesPropertyData *data = tgs_types_prop_mut(&prop, &arena);
    check(data != 0, "prop mut");
    check(!tgs_types_prop_is_empty(&prop), "prop not empty after mut");
    data->animated = true;
    check(tgs_types_prop(&prop)->animated, "prop mutation visible");

    TgsJsonStr none = tgs_types_no_str();
    check(!tgs_types_has_str(none), "no str");
    TgsJsonStr some = tgs_json_str("x", 1);
    check(tgs_types_has_str(some), "has str");

    check(!tgs_types_has_f64(TGS_TYPES_NO_F64), "no f64");
    check(tgs_types_has_f64(0.0), "has zero f64");

    tgs_arena_destroy(&arena);
    printf(failures ? "types tests: %d failures\n" : "types tests: ok\n", failures);
    return failures ? 1 : 0;
}
