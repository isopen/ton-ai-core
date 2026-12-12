#ifndef TGS_FRAMESIG_H
#define TGS_FRAMESIG_H

#include "tgs_cov_cache.h"
#include "tgs_types.h"

#ifdef __cplusplus
extern "C" {
#endif

typedef struct TgsFramesigPlan TgsFramesigPlan;

TgsFramesigPlan *tgs_framesig_plan_build(const TgsTypesAnimation *anim, size_t max_props);
TgsCovCacheKey tgs_framesig_plan_signature(const TgsFramesigPlan *plan, double frame);
void tgs_framesig_plan_free(TgsFramesigPlan *plan);

#ifdef __cplusplus
}
#endif

#endif
