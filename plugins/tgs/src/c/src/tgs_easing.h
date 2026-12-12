#ifndef TGS_EASING_H
#define TGS_EASING_H

#include "tgs.h"

#define TGS_EASING_SAMPLE_TABLE_SIZE 11

typedef struct {
    double x1;
    double y1;
    double x2;
    double y2;
} TgsEasingCubicBezierEasing;

typedef struct {
    bool has_x;
    bool has_y;
    double x;
    double y;
} TgsEasingBezierDef;

typedef struct {
    double x1;
    double y1;
    double x2;
    double y2;
    bool has_sample_values;
    double sample_values[TGS_EASING_SAMPLE_TABLE_SIZE];
} TgsEasingCubicBezier;

TgsEasingCubicBezier tgs_easing_cubic_bezier_from_easing(TgsEasingCubicBezierEasing easing);
TgsEasingCubicBezier tgs_easing_cubic_bezier_new(double x1, double y1, double x2, double y2);
double tgs_easing_cubic_bezier_value(const TgsEasingCubicBezier *curve, double a_x);
bool tgs_easing_build_easing(const TgsEasingBezierDef *o, const TgsEasingBezierDef *i, TgsEasingCubicBezierEasing *out);
double tgs_easing_value(TgsEasingCubicBezierEasing easing, double t);

#endif
