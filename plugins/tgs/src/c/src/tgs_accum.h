#ifndef TGS_ACCUM_H
#define TGS_ACCUM_H

#include "tgs.h"

typedef struct TgsAccum TgsAccum;

typedef void (*TgsAccumSink)(void *user, size_t y, size_t x, const uint8_t *cov, size_t len);
typedef void (*TgsAccumBody)(TgsAccum *acc, void *user);

void tgs_accum_set_sparse_k(uint32_t v);
void tgs_accum_with(size_t w, size_t h, TgsAccumBody body, void *user);
void tgs_accum_fill_contours(TgsAccum *acc, const double *pts, size_t count);
void tgs_accum_sweep(TgsAccum *acc, bool even_odd, TgsAccumSink sink, void *user);

#endif
