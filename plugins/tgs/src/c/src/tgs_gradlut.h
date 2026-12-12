#ifndef TGS_GRADLUT_H
#define TGS_GRADLUT_H

#include "tgs.h"
#include "tgs_cov_cache.h"

#define TGS_GRADLUT_LUT_SIZE 1024

typedef struct {
    float r;
    float g;
    float b;
    float a;
} TgsGradlutRgbaF;

typedef struct {
    float offset;
    float rgb[3];
} TgsGradlutColorStop;

typedef struct {
    float offset;
    float a;
} TgsGradlutAlphaStop;

typedef struct {
    TgsGradlutColorStop *colors;
    size_t colors_len;
    size_t colors_cap;
    TgsGradlutAlphaStop *alphas;
    size_t alphas_len;
    size_t alphas_cap;
    float alpha;
} TgsGradlutGradStops;

typedef struct TgsGradlutLut TgsGradlutLut;
typedef struct TgsGradlutLutPix TgsGradlutLutPix;

void tgs_gradlut_stops_init(TgsGradlutGradStops *stops);
void tgs_gradlut_stops_free(TgsGradlutGradStops *stops);
bool tgs_gradlut_stops_push_color(TgsGradlutGradStops *stops, float offset, float r, float g, float b);
bool tgs_gradlut_stops_push_alpha(TgsGradlutGradStops *stops, float offset, float a);

TgsGradlutRgbaF tgs_gradlut_sample_rgba(const TgsGradlutGradStops *stops, float t);
TgsCovCacheKey tgs_gradlut_stops_key(const TgsGradlutGradStops *stops);

TgsGradlutLut *tgs_gradlut_lut_of(const TgsGradlutGradStops *stops);
TgsGradlutLut *tgs_gradlut_lut_retain(TgsGradlutLut *lut);
void tgs_gradlut_lut_release(TgsGradlutLut *lut);
size_t tgs_gradlut_lut_len(const TgsGradlutLut *lut);
const float *tgs_gradlut_lut_ptr(const TgsGradlutLut *lut);
void tgs_gradlut_lut_at(const TgsGradlutLut *lut, float t, float out[4]);

size_t tgs_gradlut_lut_index(float t);

uint32_t tgs_gradlut_solid_col_u32(const TgsGradlutRgbaF *c);

TgsGradlutLutPix *tgs_gradlut_lut_pix_of(const TgsGradlutGradStops *stops);
TgsGradlutLutPix *tgs_gradlut_lut_pix_and_opaque(const TgsGradlutGradStops *stops, bool *opaque);
TgsGradlutLutPix *tgs_gradlut_lut_pix_retain(TgsGradlutLutPix *pix);
void tgs_gradlut_lut_pix_release(TgsGradlutLutPix *pix);
size_t tgs_gradlut_lut_pix_len(const TgsGradlutLutPix *pix);
const uint32_t *tgs_gradlut_lut_pix_data(const TgsGradlutLutPix *pix);

#endif
