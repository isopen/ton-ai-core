#ifndef TGS_BEZIER_H
#define TGS_BEZIER_H

#include "tgs.h"

typedef struct {
    double v[2];
} TgsBezierPoint;

typedef struct {
    TgsBezierPoint p0;
    TgsBezierPoint p1;
    TgsBezierPoint p2;
    TgsBezierPoint p3;
} TgsBezierCubicSeg;

double tgs_bezier_length(const TgsBezierCubicSeg *seg);
TgsBezierPoint tgs_bezier_point_at(const TgsBezierCubicSeg *seg, double t);
void tgs_bezier_split(const TgsBezierCubicSeg *seg, double t, TgsBezierCubicSeg *left, TgsBezierCubicSeg *right);
double tgs_bezier_t_at_length(const TgsBezierCubicSeg *seg, double l, double total_length);

#endif
