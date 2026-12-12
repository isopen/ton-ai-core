#ifndef TGS_KEYFRAMES_H
#define TGS_KEYFRAMES_H

#include "tgs.h"
#include "tgs_json.h"
#include "tgs_types.h"

TgsTypesProperty tgs_keyframes_parse_value(tgs_arena *arena, const TgsJsonValue *v);
TgsTypesProperty tgs_keyframes_property_from_k(tgs_arena *arena, const TgsJsonValue *k);
TgsJsonValue *tgs_keyframes_interpolate(tgs_arena *arena, const TgsTypesProperty *prop, double frame);
const TgsJsonValue *tgs_keyframes_interpolate_cow(tgs_arena *arena, const TgsTypesProperty *prop, double frame);
bool tgs_keyframes_interp_num(const TgsTypesProperty *prop, double frame, double *out);
bool tgs_keyframes_state(const TgsTypesProperty *prop, double frame, uint32_t *index, uint64_t *progress_bits);
double tgs_keyframes_lerp_number(double a, double b, double t);
TgsJsonValue *tgs_keyframes_lerp_value(tgs_arena *arena, const TgsJsonValue *start, const TgsJsonValue *end, double t);
const TgsJsonValue *tgs_keyframes_end(const TgsTypesKeyframe *kfs, size_t len, size_t i);
size_t tgs_keyframes_end_value_diff(const TgsTypesProperty *prop, double *diff);
TgsJsonValue *tgs_keyframes_clone(tgs_arena *arena, const TgsJsonValue *v);

#endif
