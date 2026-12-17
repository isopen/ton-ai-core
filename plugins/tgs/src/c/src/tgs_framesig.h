#ifndef TGS_FRAMESIG_H
#define TGS_FRAMESIG_H

#include "tgs.h"
#include "tgs_cov_cache.h"
#include "tgs_types.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef TgsCovCacheKey TgsFramesigKey;

typedef struct TgsFramesigPlan TgsFramesigPlan;

TgsFramesigPlan *tgs_framesig_plan_build(const TgsTypesAnimation *anim, size_t max_props);
void tgs_framesig_plan_free(TgsFramesigPlan *plan);
TgsFramesigKey tgs_framesig_plan_signature(const TgsFramesigPlan *plan, double frame);
bool tgs_framesig_key_eq(TgsFramesigKey a, TgsFramesigKey b);

#ifdef __cplusplus
}
#endif

#endif
