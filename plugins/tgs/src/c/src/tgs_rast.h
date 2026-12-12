#ifndef TGS_RAST_H
#define TGS_RAST_H

#include "tgs.h"
#include "tgs_gradlut.h"

typedef TgsGradlutRgbaF TgsRastRgbaF;

typedef struct {
    double x;
    double y;
} TgsRastPt;

typedef struct {
    TgsRastPt *ptr;
    size_t len;
    size_t cap;
} TgsRastPtVec;

typedef enum {
    TGS_RAST_BLEND_SRC_OVER = 0,
    TGS_RAST_BLEND_MULTIPLY,
    TGS_RAST_BLEND_SCREEN,
    TGS_RAST_BLEND_OVERLAY,
    TGS_RAST_BLEND_DARKEN,
    TGS_RAST_BLEND_LIGHTEN,
    TGS_RAST_BLEND_COLOR_DODGE,
    TGS_RAST_BLEND_COLOR_BURN,
    TGS_RAST_BLEND_HARD_LIGHT,
    TGS_RAST_BLEND_SOFT_LIGHT,
    TGS_RAST_BLEND_DIFFERENCE,
    TGS_RAST_BLEND_EXCLUSION,
    TGS_RAST_BLEND_HUE,
    TGS_RAST_BLEND_SATURATION,
    TGS_RAST_BLEND_COLOR,
    TGS_RAST_BLEND_LUMINOSITY,
    TGS_RAST_BLEND_PLUS,
    TGS_RAST_BLEND_DEST_IN,
    TGS_RAST_BLEND_DEST_OUT
} TgsRastBlend;

typedef struct {
    uint32_t width;
    uint32_t height;
    uint8_t *data;
    uint32_t *rx0;
    uint32_t *rx1;
    uint32_t dx0;
    uint32_t dy0;
    uint32_t dx1;
    uint32_t dy1;
} TgsRastPixBuf;

#include "tgs_render.h"

typedef struct {
    float ia;
    float ib;
    float ic;
    float id;
    float ox;
    float oy;
    float inv_r;
} TgsRastRadialMap;

typedef enum {
    TGS_RAST_PAINT_SOLID = 0,
    TGS_RAST_PAINT_LINEAR = 1,
    TGS_RAST_PAINT_RADIAL = 2
} TgsRastPaintKind;

typedef struct {
    TgsRastPaintKind kind;
    TgsRastRgbaF solid;
    float x0;
    float y0;
    float x1;
    float y1;
    TgsRastRadialMap map;
    TgsGradlutGradStops stops;
} TgsRastPaintStyle;

typedef struct {
    uint64_t *ptr;
    size_t len;
    size_t cap;
} TgsRastSpanVec;

bool tgs_rast_pixbuf_init(TgsRastPixBuf *buf, uint32_t w, uint32_t h);
void tgs_rast_pixbuf_free(TgsRastPixBuf *buf);
void tgs_rast_pixbuf_mark(TgsRastPixBuf *buf, size_t y, size_t x0, size_t x1);
void tgs_rast_pixbuf_mark_all(TgsRastPixBuf *buf);
bool tgs_rast_pixbuf_row_dirty(const TgsRastPixBuf *buf, size_t y, size_t *x0, size_t *x1);
bool tgs_rast_pixbuf_dirty(const TgsRastPixBuf *buf, size_t *x0, size_t *y0, size_t *x1, size_t *y1);
void tgs_rast_pixbuf_clear(TgsRastPixBuf *buf);
void tgs_rast_pixbuf_fill(TgsRastPixBuf *buf, uint8_t b);

void tgs_rast_radial_row_origin(const TgsRastRadialMap *map, size_t y, float *ox, float *oy);
float tgs_rast_radial_at(const TgsRastRadialMap *map, float x, float y);

void tgs_rast_paint_style_solid(TgsRastPaintStyle *style, TgsRastRgbaF c);
void tgs_rast_paint_style_linear(TgsRastPaintStyle *style, float x0, float y0, float x1, float y1, const TgsGradlutGradStops *stops);
void tgs_rast_paint_style_radial(TgsRastPaintStyle *style, TgsRastRadialMap map, const TgsGradlutGradStops *stops);
void tgs_rast_paint_style_sample(const TgsRastPaintStyle *style, float x, float y, TgsRastRgbaF *out);

void tgs_rast_clip_push(const float quad[4][2]);
void tgs_rast_clip_pop(void);

void tgs_rast_probe_set(bool on);
size_t tgs_rast_probe_dump(char *out, size_t cap);
void tgs_rast_set_dbg_shape(bool on);

TgsCovCacheKey tgs_rast_cmds_key_for_mask(uint32_t kind, bool even_odd, size_t w, size_t h, const TgsRenderPc *cmds, size_t cmds_len, const uint64_t *extra, size_t extra_len);

void tgs_rast_fill_pix(TgsRastPixBuf *dst, const TgsRenderPc *cmds, size_t cmds_len, bool even_odd, const TgsRastPaintStyle *style, TgsRastBlend blend, double mult);
void tgs_rast_fill(TgsRastPixBuf *dst, const TgsRenderPc *cmds, size_t cmds_len, bool even_odd, const TgsRastPaintStyle *style);
void tgs_rast_fill_with(TgsRastPixBuf *dst, const TgsRenderPc *cmds, size_t cmds_len, bool even_odd, const TgsRastPaintStyle *style, TgsRastBlend blend, double mult);

void tgs_rast_stroke(TgsRastPixBuf *dst, const TgsRenderPc *cmds, size_t cmds_len, double width, uint8_t cap, uint8_t join, double miter_limit, const TgsRastPaintStyle *style, TgsRastBlend blend);
void tgs_rast_stroke_outline_for_bench(const TgsRastPt *pts, size_t len, bool closed, double half, uint8_t join, double miter_limit, TgsRastPtVec *left, TgsRastPtVec *right);
void tgs_rast_stroke_recycle_pair(TgsRastPtVec left, TgsRastPtVec right);

uint8_t *tgs_rast_alpha_plane(const TgsRastPixBuf *buf, size_t *out_len);
void tgs_rast_blit_dest_in_u8(const uint8_t *src_alpha, size_t src_len, TgsRastPixBuf *dst);
void tgs_rast_blit(const TgsRastPixBuf *src, TgsRastPixBuf *dst, TgsRastBlend blend, double opacity);
void tgs_rast_matte_apply(TgsRastPixBuf *matte, const TgsRastPixBuf *src, bool cut);
void tgs_rast_apply_luma(TgsRastPixBuf *buf);

TgsRastSpanVec tgs_rast_mask_spans(uint32_t w, uint32_t h, const TgsRenderPc *cmds, size_t cmds_len, bool even_odd);
void tgs_rast_span_vec_free(TgsRastSpanVec v);
void tgs_rast_modulate_mask_spans(TgsRastPixBuf *content, const uint64_t *spans, size_t spans_len, bool subtract, bool inverted, uint32_t alpha);

#endif
