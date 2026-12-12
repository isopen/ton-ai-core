#ifndef TGS_PAINT_SIMD_H
#define TGS_PAINT_SIMD_H

#include "tgs.h"

void tgs_paint_simd_over_prem_px(uint8_t *q, uint32_t prem, uint32_t inv);

void tgs_paint_simd_paint_solid_row(uint8_t *data, const float *cov, float cr, float cg, float cb, float ca, size_t n);

void tgs_paint_simd_blit_srover(const uint8_t *s, uint8_t *d, size_t n, double op, bool full);

void tgs_paint_simd_blit_dest_in_u8(const uint8_t *f, uint8_t *d, size_t n);

void tgs_paint_simd_blit_dest_in(const uint8_t *s, uint8_t *d, size_t n);

void tgs_paint_simd_blit_dest_out(const uint8_t *s, uint8_t *d, size_t n);

void tgs_paint_simd_grad_lut_fill(uint8_t *data, float t0, float dt, size_t n, const uint32_t *lut, uint32_t *out);

void tgs_paint_simd_rgrad_lut_fill(uint8_t *data, float base_lx, float base_ly, float ax, float ay, float inv_r, size_t n, const uint32_t *lut, uint32_t *out);

void tgs_paint_simd_grad_lut_span(uint8_t *data, float t0, float dt, size_t n, const uint32_t *lut, uint32_t cova, uint32_t *out);

void tgs_paint_simd_rgrad_lut_span(uint8_t *data, float base_lx, float base_ly, float ax, float ay, float inv_r, size_t n, const uint32_t *lut, uint32_t cova, uint32_t *out);

void tgs_paint_simd_grad_lut_cov_span(uint8_t *data, float t0, float dt, size_t n, const uint32_t *lut, const uint8_t *cov);

void tgs_paint_simd_rgrad_lut_cov_span(uint8_t *data, float base_lx, float base_ly, float ax, float ay, float inv_r, size_t n, const uint32_t *lut, const uint8_t *cov);

void tgs_paint_simd_solid_cov_row(uint8_t *data, const uint8_t *cov, uint32_t col, size_t n);

void tgs_paint_simd_solid_span_small(uint8_t *data, uint32_t col, uint32_t cova, size_t n);

void tgs_paint_simd_solid_grad_span(uint8_t *data, uint32_t col, uint32_t cova, size_t n);

void tgs_paint_simd_blend_prem_span(uint8_t *data, uint32_t prem_px, uint32_t cova, size_t n);

#endif
