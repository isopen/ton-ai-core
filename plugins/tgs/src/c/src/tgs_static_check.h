#ifndef TGS_STATIC_CHECK_H
#define TGS_STATIC_CHECK_H

#include "tgs_types.h"

#ifdef __cplusplus
extern "C" {
#endif

bool tgs_static_check_has_animated_properties(const TgsTypesAnimation *anim);
bool tgs_static_check_is_frame_invariant(const TgsTypesAnimation *anim);

#ifdef __cplusplus
}
#endif

#endif
