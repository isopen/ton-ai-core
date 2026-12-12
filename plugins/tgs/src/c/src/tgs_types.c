#include "tgs_types.h"

static TgsJsonValue empty_null = {TGS_JSON_NULL, {false}};

static TgsTypesPropertyData empty_data = {
    false,
    &empty_null,
    0,
    0,
    0,
    0,
    {0, 0.0, 0, 0},
};

bool tgs_types_has_f64(double v)
{
    return v == v;
}

TgsJsonStr tgs_types_no_str(void)
{
    TgsJsonStr out = {0, 0};
    return out;
}

bool tgs_types_has_str(TgsJsonStr v)
{
    return v.ptr != 0;
}

const TgsTypesPropertyData *tgs_types_prop(const TgsTypesProperty *prop)
{
    return prop && prop->data ? prop->data : &empty_data;
}

TgsTypesPropertyData *tgs_types_prop_mut(TgsTypesProperty *prop, tgs_arena *arena)
{
    if (!prop) return 0;
    if (!prop->data) {
        TgsTypesPropertyData *data = (TgsTypesPropertyData *)tgs_arena_alloc(arena, sizeof(TgsTypesPropertyData), 8);
        if (!data) return 0;
        *data = empty_data;
        prop->data = data;
    }
    return prop->data;
}

TgsTypesProperty *tgs_types_prop_new(tgs_arena *arena)
{
    return (TgsTypesProperty *)tgs_arena_zalloc(arena, sizeof(TgsTypesProperty), 8);
}

bool tgs_types_prop_is_empty(const TgsTypesProperty *prop)
{
    return !prop || !prop->data;
}
