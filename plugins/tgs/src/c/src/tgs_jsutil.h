#ifndef TGS_JSUTIL_H
#define TGS_JSUTIL_H

#include "tgs_json.h"

double tgs_jsutil_number(const TgsJsonValue *v);
double tgs_jsutil_number_of(const TgsJsonValue *v);
bool tgs_jsutil_truthy(const TgsJsonValue *v);
bool tgs_jsutil_is_object(const TgsJsonValue *v);
TgsJsonStr tgs_jsutil_str(tgs_arena *arena, const TgsJsonValue *v);
bool tgs_jsutil_opt_str(tgs_arena *arena, const TgsJsonValue *v, TgsJsonStr *out);
TgsJsonStr tgs_jsutil_owned_str(tgs_arena *arena, const TgsJsonValue *v);
bool tgs_jsutil_owned_opt_str(tgs_arena *arena, const TgsJsonValue *v, TgsJsonStr *out);
bool tgs_jsutil_strict_number(const TgsJsonValue *v, double *out);
bool tgs_jsutil_strict_eq(const TgsJsonValue *a, const TgsJsonValue *b);
const TgsJsonValue *tgs_jsutil_unwrap_value(const TgsJsonValue *v);
const TgsJsonValue *tgs_jsutil_unwrap_value_owned(const TgsJsonValue *v);
bool tgs_jsutil_is_num_array(const TgsJsonValue *v);
TgsJsonValue *tgs_jsutil_num_value(tgs_arena *arena, double v);
bool tgs_jsutil_f64_vec(tgs_arena *arena, const TgsJsonValue *v, double **out, size_t *out_len);

#endif
