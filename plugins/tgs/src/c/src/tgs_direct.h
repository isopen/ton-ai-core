#ifndef TGS_DIRECT_H
#define TGS_DIRECT_H

#include "tgs_json.h"
#include "tgs_types.h"

#ifdef __cplusplus
extern "C" {
#endif

bool tgs_direct_parse_animation(tgs_arena *arena, TgsJsonValue *json, TgsTypesAnimation *out,
                               bool *layers_ok);

#ifdef __cplusplus
}
#endif

#endif
