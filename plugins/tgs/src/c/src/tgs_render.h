#ifndef TGS_RENDER_H
#define TGS_RENDER_H

#include "tgs.h"
#include "tgs_json.h"
#include "tgs_types.h"

#ifdef __cplusplus
extern "C" {
#endif

#define TGS_RENDER_EPS 0.000001

typedef enum {
    TGS_RENDER_PC_M = 0,
    TGS_RENDER_PC_L = 1,
    TGS_RENDER_PC_C = 2,
    TGS_RENDER_PC_Z = 3
} TgsRenderPcKind;

typedef struct {
    TgsRenderPcKind kind;
    double v[6];
} TgsRenderPc;

typedef struct {
    TgsRenderPc *items;
    size_t len;
    size_t cap;
} TgsRenderPathCmds;

typedef struct {
    double v[6];
} TgsRenderMat3;

typedef struct {
    double v[2];
    double i[2];
    double o[2];
} TgsRenderVert;

typedef struct {
    TgsRenderVert *verts;
    size_t len;
    size_t cap;
    bool closed;
} TgsRenderContour;

typedef struct {
    double r;
    double g;
    double b;
    double a;
} TgsRenderRgba;

typedef struct {
    double width;
    uint8_t cap;
    uint8_t join;
    double miter_limit;
} TgsRenderStrokeCfg;

void tgs_render_path_cmds_free(TgsRenderPathCmds *cmds);
bool tgs_render_path_cmds_reserve(TgsRenderPathCmds *cmds, size_t extra);
bool tgs_render_path_cmds_push(TgsRenderPathCmds *cmds, TgsRenderPc pc);

TgsRenderMat3 tgs_render_mat_identity(void);
TgsRenderMat3 tgs_render_mat_translate(double x, double y);
TgsRenderMat3 tgs_render_mat_scale(double sx, double sy);
TgsRenderMat3 tgs_render_mat_rotate(double deg);
TgsRenderMat3 tgs_render_mat_mul(TgsRenderMat3 m1, TgsRenderMat3 m2);
void tgs_render_mat_apply(TgsRenderMat3 m, double x, double y, double *out_x, double *out_y);
double tgs_render_mat_scale_of(TgsRenderMat3 m);
double tgs_render_seg_len_rlottie(double dx, double dy);
TgsRenderMat3 tgs_render_mat_from_transform(const TgsTypesTransform *tr, double frame, bool auto_orient);

const TgsJsonValue *tgs_render_prop_json_ref(tgs_arena *arena, const TgsTypesProperty *prop, double frame);
TgsJsonValue *tgs_render_prop_json(tgs_arena *arena, const TgsTypesProperty *prop, double frame);
double tgs_render_prop_num(const TgsTypesProperty *prop, double frame, double def);
bool tgs_render_prop_arr(tgs_arena *arena, const TgsTypesProperty *prop, double frame, const double *def,
                         size_t def_len, double **out, size_t *out_len);

bool tgs_render_verts_to_cmds(const TgsRenderVert *verts, size_t len, bool closed, TgsRenderPathCmds *out);
double tgs_render_path_length(const TgsRenderPc *cmds, size_t len);
bool tgs_render_dasher(const TgsRenderPc *cmds, size_t len, const double *dash, size_t dash_len, double offset,
                       TgsRenderPathCmds *out);
bool tgs_render_trim_path(const TgsRenderPc *cmds, size_t len, double start, double end, double length,
                          TgsRenderPathCmds *out);
bool tgs_render_shape_cmds(const TgsTypesShape *shape, double frame, TgsRenderPathCmds *out);

void tgs_render_set_draw_log(bool on);
size_t tgs_render_draw_log_dump(char *out, size_t cap);
size_t tgs_render_paint_dbg_dump(char *out, size_t cap);
void tgs_render_paint_dbg_clear(void);

TgsRenderMat3 tgs_render_composition_matrix(const TgsTypesAnimation *anim, uint32_t w, uint32_t h);
TgsRenderMat3 tgs_render_layer_matrix(const TgsTypesLayer *layer, double frame, const TgsTypesLayer *layers,
                                     size_t layers_len, TgsRenderMat3 base);
size_t tgs_render_debug_layers(const TgsTypesAnimation *anim, double frame, char *out, size_t cap);

void tgs_render_call_stats(uint32_t out[6]);

#ifndef TGS_RAST_H
#include "tgs_rast.h"
#endif

typedef struct TgsRenderFrameCtx TgsRenderFrameCtx;
typedef struct TgsRenderInstance TgsRenderInstance;

TgsRenderFrameCtx *tgs_render_frame_ctx_new(void);
void tgs_render_frame_ctx_free(TgsRenderFrameCtx *ctx);

TgsRenderInstance *tgs_render_instance_new(const TgsTypesAnimation *anim);
TgsRenderInstance *tgs_render_instance_new_shared(const TgsTypesAnimation *anim);
bool tgs_render_instance_render_frame(TgsRenderInstance *inst, double frame, uint32_t w, uint32_t h,
                                     TgsRastPixBuf *out);
void tgs_render_instance_render_frame_into(TgsRenderInstance *inst, TgsRastPixBuf *pix, double frame);
void tgs_render_instance_free(TgsRenderInstance *inst);
const TgsTypesAnimation *tgs_render_instance_animation(const TgsRenderInstance *inst);

void tgs_render_render_shapes(const TgsTypesLayer *shape_layer, double frame, TgsRenderMat3 mat,
                              TgsRastPixBuf *pixmap, TgsRastBlend blend, double seed_alpha,
                              TgsRenderFrameCtx *ctx);

#ifdef __cplusplus
}
#endif

#endif
