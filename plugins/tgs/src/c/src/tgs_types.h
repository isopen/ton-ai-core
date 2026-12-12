#ifndef TGS_TYPES_H
#define TGS_TYPES_H

#include "tgs_json.h"
#include "tgs_easing.h"

typedef enum {
    TGS_TYPES_LAYER_PRECOMP = 0,
    TGS_TYPES_LAYER_SOLID = 1,
    TGS_TYPES_LAYER_IMAGE = 2,
    TGS_TYPES_LAYER_NULL = 3,
    TGS_TYPES_LAYER_SHAPE = 4,
    TGS_TYPES_LAYER_TEXT = 5
} TgsTypesLayerType;

typedef enum {
    TGS_TYPES_MATTE_NONE = 0,
    TGS_TYPES_MATTE_ALPHA = 1,
    TGS_TYPES_MATTE_ALPHA_INV = 2,
    TGS_TYPES_MATTE_LUMA = 3,
    TGS_TYPES_MATTE_LUMA_INV = 4
} TgsTypesMatteType;

typedef enum {
    TGS_TYPES_MASK_NONE = 0,
    TGS_TYPES_MASK_ADD = 1,
    TGS_TYPES_MASK_SUBTRACT = 2,
    TGS_TYPES_MASK_INTERSECT = 3,
    TGS_TYPES_MASK_DIFFERENCE = 4
} TgsTypesMaskMode;

typedef enum {
    TGS_TYPES_GRADIENT_LINEAR = 1,
    TGS_TYPES_GRADIENT_RADIAL = 2
} TgsTypesGradientType;

typedef enum {
    TGS_TYPES_FILL_WINDING = 0,
    TGS_TYPES_FILL_EVENODD = 1
} TgsTypesFillRule;

typedef enum {
    TGS_TYPES_TRIM_SIMULTANEOUSLY = 0,
    TGS_TYPES_TRIM_INDIVIDUALLY = 1
} TgsTypesTrimMode;

#define TGS_TYPES_NO_F64 __builtin_nan("")
#define TGS_TYPES_NO_I32 ((int32_t)-1)
#define TGS_TYPES_NO_BOOL ((int8_t)-1)

bool tgs_types_has_f64(double v);

TgsJsonStr tgs_types_no_str(void);
bool tgs_types_has_str(TgsJsonStr v);

typedef struct TgsTypesPropertyData TgsTypesPropertyData;

typedef struct {
    TgsTypesPropertyData *data;
} TgsTypesProperty;

typedef struct {
    uint8_t kind;
    double number;
    const double *numbers;
    size_t numbers_len;
} TgsTypesPropertyValue;

typedef struct {
    double t;
    TgsJsonValue *s;
    double end_frame;
    bool hold;
    bool has_o;
    bool has_i;
    TgsEasingBezierDef o;
    TgsEasingBezierDef i;
    bool has_easing;
    TgsEasingCubicBezierEasing easing;
    TgsEasingCubicBezier *easing_curve;
    TgsJsonValue *e;
    double *to;
    size_t to_len;
    double *ti;
    size_t ti_len;
    TgsJsonValue *h;
    TgsJsonValue *n;
} TgsTypesKeyframe;

struct TgsTypesPropertyData {
    bool animated;
    TgsJsonValue *value;
    TgsTypesKeyframe *keyframes;
    size_t keyframes_len;
    TgsTypesProperty *x;
    TgsTypesProperty *y;
    TgsTypesPropertyValue override_value;
};

const TgsTypesPropertyData *tgs_types_prop(const TgsTypesProperty *prop);
TgsTypesPropertyData *tgs_types_prop_mut(TgsTypesProperty *prop, tgs_arena *arena);
TgsTypesProperty *tgs_types_prop_new(tgs_arena *arena);
bool tgs_types_prop_is_empty(const TgsTypesProperty *prop);

typedef struct {
    TgsTypesProperty *opacity;
    TgsTypesProperty *rotation;
    TgsTypesProperty *position;
    TgsTypesProperty *anchor;
    TgsTypesProperty *scale;
    TgsTypesProperty *skew;
    TgsTypesProperty *skew_axis;
    TgsTypesProperty *start_opacity;
    TgsTypesProperty *end_opacity;
} TgsTypesTransform;

typedef struct TgsTypesGradStopsCache {
    void *inner;
} TgsTypesGradStopsCache;

typedef struct {
    TgsTypesGradientType gradient_type;
    TgsTypesProperty start_point;
    TgsTypesProperty end_point;
    TgsTypesProperty *highlight_length;
    TgsTypesProperty *highlight_angle;
    double color_points;
    TgsTypesProperty stops;
    TgsTypesGradStopsCache stops_cache;
} TgsTypesGradient;

typedef struct {
    TgsJsonStr name;
    TgsTypesProperty value;
} TgsTypesDash;

typedef struct {
    double at;
    TgsJsonStr text;
    double font_size;
    TgsJsonStr font_family;
    double *fill_color;
    size_t fill_color_len;
    double justify;
    double line_height;
    double tracking;
    double *stroke_color;
    size_t stroke_color_len;
    double stroke_width;
} TgsTypesTextKeyframe;

typedef struct {
    TgsJsonStr text;
    double font_size;
    TgsJsonStr font_family;
    double *fill_color;
    size_t fill_color_len;
    double justify;
    double line_height;
    double tracking;
    double *stroke_color;
    size_t stroke_color_len;
    double stroke_width;
    TgsTypesTextKeyframe *keyframes;
    size_t keyframes_len;
} TgsTypesText;

typedef struct {
    TgsJsonStr name;
    bool inverted;
    TgsTypesMaskMode mode;
    TgsTypesProperty path;
    TgsTypesProperty opacity;
    TgsTypesProperty expand;
} TgsTypesMask;

typedef struct {
    int32_t closed;
    size_t nv;
    size_t ni;
    size_t no;
    double *flat;
    size_t flat_len;
} TgsTypesVertContour;

typedef struct {
    TgsTypesVertContour *contours;
    size_t contours_len;
} TgsTypesVertShape;

typedef struct {
    double t;
    double end_frame;
    bool hold;
    bool snap;
    TgsTypesVertShape s;
    TgsTypesVertShape *e;
    TgsEasingCubicBezier *easing_curve;
} TgsTypesVertKf;

typedef struct {
    bool animated;
    TgsTypesVertShape value;
    TgsTypesVertKf *keyframes;
    size_t keyframes_len;
} TgsTypesVertFast;

typedef struct TgsTypesShape TgsTypesShape;

struct TgsTypesShape {
    TgsJsonStr shape_type;
    TgsJsonStr name;
    TgsJsonStr match_name;
    double index;
    TgsTypesShape *children;
    size_t children_len;
    TgsTypesProperty *position;
    double star_type;
    TgsTypesProperty *points;
    TgsTypesProperty *anchor;
    TgsTypesProperty *scale;
    TgsTypesProperty *rotation;
    TgsTypesProperty *outer_radius;
    TgsTypesProperty *inner_radius;
    TgsTypesProperty *outer_roundness;
    TgsTypesProperty *inner_roundness;
    TgsTypesProperty *size;
    TgsTypesProperty *radius;
    double direction;
    TgsTypesShape *rd;
    TgsTypesProperty *color;
    TgsTypesGradient *gradient;
    TgsTypesProperty *opacity;
    TgsTypesProperty *stroke_width;
    double line_cap;
    double line_join;
    double miter_limit;
    int32_t fill_rule;
    TgsTypesDash *dashes;
    size_t dashes_len;
    TgsTypesProperty *copies;
    TgsTypesProperty *copies_offset;
    double composite;
    double merge_mode;
    TgsTypesTransform *transform;
    TgsTypesProperty *start;
    TgsTypesProperty *end;
    TgsTypesProperty *offset;
    int32_t trim_mode;
    TgsTypesProperty *vertices;
    TgsTypesVertFast *verts_fast;
};

typedef struct {
    double index;
    TgsTypesLayerType layer_type;
    TgsTypesTransform transform;
    TgsJsonStr name;
    double parent_index;
    TgsJsonStr ref_id;
    double in_frame;
    double out_frame;
    double start_time;
    double stretch;
    double auto_orient;
    int8_t is3d;
    double blend_mode;
    TgsJsonStr solid_color;
    double solid_width;
    double solid_height;
    double layer_width;
    double layer_height;
    TgsTypesMatteType matte_type;
    int8_t matte_target;
    TgsTypesProperty *time_remap;
    TgsTypesMask *masks;
    size_t masks_len;
    TgsTypesText *text;
    TgsTypesShape *shapes;
    size_t shapes_len;
    int8_t hidden;
} TgsTypesLayer;

typedef struct {
    TgsJsonStr id;
    double width;
    double height;
    TgsJsonStr u;
    TgsJsonStr p;
    TgsTypesLayer *layers;
    size_t layers_len;
} TgsTypesAsset;

typedef struct {
    TgsJsonStr name;
    double start_frame;
    double end_frame;
} TgsTypesMarker;

typedef struct {
    double width;
    double height;
    double fps;
    double in_frame;
    double out_frame;
    double duration;
    TgsTypesLayer *layers;
    size_t layers_len;
    TgsTypesAsset *assets;
    size_t assets_len;
    TgsJsonStr name;
    TgsJsonStr version;
    bool tgs;
    bool is3d;
    TgsTypesMarker *markers;
    size_t markers_len;
} TgsTypesAnimation;

typedef struct {
    TgsJsonStr name;
    double in_frame;
    double out_frame;
} TgsTypesLayerInfo;

#endif
