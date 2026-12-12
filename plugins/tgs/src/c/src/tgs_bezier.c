#include "tgs_bezier.h"

#define TGS_BEZIER_COORD_LIMIT 1e9
#define TGS_BEZIER_T_AT_LENGTH_ERROR 0.01
#define TGS_BEZIER_T_AT_LENGTH_MAX_ITERATIONS 1000
#define TGS_BEZIER_T_AT_LENGTH_SECANT_ITERATIONS 16

static double bezier_abs(double v)
{
    return v < 0.0 ? -v : v;
}

static bool bezier_is_finite(double v)
{
    return __builtin_isfinite(v);
}

static bool bezier_point_is_extreme(const TgsBezierPoint *p)
{
    if (!bezier_is_finite(p->v[0]) || !bezier_is_finite(p->v[1])) return true;
    return bezier_abs(p->v[0]) > TGS_BEZIER_COORD_LIMIT || bezier_abs(p->v[1]) > TGS_BEZIER_COORD_LIMIT;
}

static double bezier_dist(double x1, double y1, double x2, double y2)
{
    double x = x2 - x1;
    double y = y2 - y1;
    x = x < 0.0 ? -x : x;
    y = y < 0.0 ? -y : y;
    if (x > y) return x + 0.375 * y;
    return y + 0.375 * x;
}

void tgs_bezier_split(const TgsBezierCubicSeg *seg, double t, TgsBezierCubicSeg *left, TgsBezierCubicSeg *right)
{
    TgsBezierPoint ab;
    TgsBezierPoint bc;
    TgsBezierPoint cd;
    TgsBezierPoint abc;
    TgsBezierPoint bcd;
    TgsBezierPoint abcd;
    ab.v[0] = seg->p0.v[0] + (seg->p1.v[0] - seg->p0.v[0]) * t;
    ab.v[1] = seg->p0.v[1] + (seg->p1.v[1] - seg->p0.v[1]) * t;
    bc.v[0] = seg->p1.v[0] + (seg->p2.v[0] - seg->p1.v[0]) * t;
    bc.v[1] = seg->p1.v[1] + (seg->p2.v[1] - seg->p1.v[1]) * t;
    cd.v[0] = seg->p2.v[0] + (seg->p3.v[0] - seg->p2.v[0]) * t;
    cd.v[1] = seg->p2.v[1] + (seg->p3.v[1] - seg->p2.v[1]) * t;
    abc.v[0] = ab.v[0] + (bc.v[0] - ab.v[0]) * t;
    abc.v[1] = ab.v[1] + (bc.v[1] - ab.v[1]) * t;
    bcd.v[0] = bc.v[0] + (cd.v[0] - bc.v[0]) * t;
    bcd.v[1] = bc.v[1] + (cd.v[1] - bc.v[1]) * t;
    abcd.v[0] = abc.v[0] + (bcd.v[0] - abc.v[0]) * t;
    abcd.v[1] = abc.v[1] + (bcd.v[1] - abc.v[1]) * t;
    left->p0 = seg->p0;
    left->p1 = ab;
    left->p2 = abc;
    left->p3 = abcd;
    right->p0 = abcd;
    right->p1 = bcd;
    right->p2 = cd;
    right->p3 = seg->p3;
}

double tgs_bezier_length(const TgsBezierCubicSeg *seg)
{
    double len = bezier_dist(seg->p0.v[0], seg->p0.v[1], seg->p1.v[0], seg->p1.v[1])
        + bezier_dist(seg->p1.v[0], seg->p1.v[1], seg->p2.v[0], seg->p2.v[1])
        + bezier_dist(seg->p2.v[0], seg->p2.v[1], seg->p3.v[0], seg->p3.v[1]);
    if (bezier_point_is_extreme(&seg->p0) || bezier_point_is_extreme(&seg->p1)
        || bezier_point_is_extreme(&seg->p2) || bezier_point_is_extreme(&seg->p3)) {
        return len;
    }
    double chord = bezier_dist(seg->p0.v[0], seg->p0.v[1], seg->p3.v[0], seg->p3.v[1]);
    if (len - chord > 0.01) {
        TgsBezierCubicSeg left;
        TgsBezierCubicSeg right;
        tgs_bezier_split(seg, 0.5, &left, &right);
        return tgs_bezier_length(&left) + tgs_bezier_length(&right);
    }
    return len;
}

TgsBezierPoint tgs_bezier_point_at(const TgsBezierCubicSeg *seg, double t)
{
    double mt = 1.0 - t;
    double mt2 = mt * mt;
    double t2 = t * t;
    double a = mt2 * mt;
    double b = 3.0 * mt2 * t;
    double c = 3.0 * mt * t2;
    double d = t2 * t;
    TgsBezierPoint out;
    out.v[0] = a * seg->p0.v[0] + b * seg->p1.v[0] + c * seg->p2.v[0] + d * seg->p3.v[0];
    out.v[1] = a * seg->p0.v[1] + b * seg->p1.v[1] + c * seg->p2.v[1] + d * seg->p3.v[1];
    return out;
}

static double bezier_partial_length(const TgsBezierCubicSeg *seg, double t)
{
    TgsBezierCubicSeg left;
    TgsBezierCubicSeg right;
    tgs_bezier_split(seg, t, &left, &right);
    return tgs_bezier_length(&left);
}

double tgs_bezier_t_at_length(const TgsBezierCubicSeg *seg, double l, double total_length)
{
    if (l > total_length || bezier_abs(l - total_length) < 1e-6) return 1.0;
    if (l <= 0.0 || total_length <= 0.0) return 0.0;
    double a = 0.0;
    double fa = -l;
    double b = 1.0;
    double fb = total_length - l;
    int side = 0;
    double t = l / total_length;
    if (t < 0.0) t = 0.0;
    else if (t > 1.0) t = 1.0;
    for (int iter = 0; iter < TGS_BEZIER_T_AT_LENGTH_SECANT_ITERATIONS; iter++) {
        double f = bezier_partial_length(seg, t) - l;
        if (bezier_abs(f) < TGS_BEZIER_T_AT_LENGTH_ERROR) return t;
        if (f < 0.0) {
            a = t;
            fa = f;
            if (side == -1) fb *= 0.5;
            side = -1;
        } else {
            b = t;
            fb = f;
            if (side == 1) fa *= 0.5;
            side = 1;
        }
        double denom = fb - fa;
        double next = bezier_abs(denom) > 1e-300 ? (a * fb - b * fa) / denom : 0.5 * (a + b);
        if (!(next > a && next < b) || !bezier_is_finite(next)) next = 0.5 * (a + b);
        if (bezier_abs(next - t) < 1e-12) return next;
        t = next;
    }
    double last_bigger = 1.0;
    for (int iter = 0; iter < TGS_BEZIER_T_AT_LENGTH_MAX_ITERATIONS; iter++) {
        double l_len = bezier_partial_length(seg, t);
        if (bezier_abs(l_len - l) < TGS_BEZIER_T_AT_LENGTH_ERROR) return t;
        if (l_len < l) {
            t += (last_bigger - t) * 0.5;
        } else {
            last_bigger = t;
            t -= t * 0.5;
        }
    }
    return t;
}
