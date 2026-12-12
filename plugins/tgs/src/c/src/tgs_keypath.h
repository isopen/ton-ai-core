#ifndef TGS_KEYPATH_H
#define TGS_KEYPATH_H

#include "tgs_json.h"
#include "tgs_types.h"

typedef enum {
    TGS_KEYPATH_FILL_COLOR = 0,
    TGS_KEYPATH_FILL_OPACITY,
    TGS_KEYPATH_STROKE_COLOR,
    TGS_KEYPATH_STROKE_OPACITY,
    TGS_KEYPATH_STROKE_WIDTH,
    TGS_KEYPATH_TR_ANCHOR,
    TGS_KEYPATH_TR_POSITION,
    TGS_KEYPATH_TR_SCALE,
    TGS_KEYPATH_TR_ROTATION,
    TGS_KEYPATH_TR_OPACITY,
    TGS_KEYPATH_TRIM_START,
    TGS_KEYPATH_TRIM_END
} TgsKeypathProperty;

typedef struct {
    double cur_frame;
} TgsKeypathFrameInfo;

bool tgs_keypath_match_key_path(TgsJsonStr pattern, const TgsJsonStr *path, size_t path_len);
bool tgs_keypath_set_value(tgs_arena *arena, TgsTypesAnimation *animation, TgsJsonStr keypath,
                           TgsKeypathProperty prop_type, const TgsTypesPropertyValue *value,
                           TgsJsonStr *error);
TgsJsonValue *tgs_keypath_override_value(tgs_arena *arena, const TgsTypesProperty *prop);
const TgsJsonValue *tgs_keypath_get_override(const TgsTypesProperty *prop, double frame);

#endif
