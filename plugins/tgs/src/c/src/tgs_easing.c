#include "tgs_easing.h"

#define TGS_EASING_NEWTON_ITERATIONS 4
#define TGS_EASING_NEWTON_MIN_SLOPE 0.02
#define TGS_EASING_SUBDIVISION_PRECISION 1e-7
#define TGS_EASING_SUBDIVISION_MAX_ITERATIONS 10
#define TGS_EASING_SAMPLE_STEP_SIZE (1.0 / (double)(TGS_EASING_SAMPLE_TABLE_SIZE - 1))

static double easing_abs(double v)
{
    return v < 0.0 ? -v : v;
}

static bool easing_is_finite(double v)
{
    return __builtin_isfinite(v);
}

static double easing_calc_bezier(double t, double a1, double a2)
{
    double a = 1.0 - 3.0 * a2 + 3.0 * a1;
    double b = 3.0 * a2 - 6.0 * a1;
    double c = 3.0 * a1;
    return ((a * t + b) * t + c) * t;
}

static double easing_get_slope(double t, double a1, double a2)
{
    double a = 1.0 - 3.0 * a2 + 3.0 * a1;
    double b = 3.0 * a2 - 6.0 * a1;
    double c = 3.0 * a1;
    return (3.0 * a * t + 2.0 * b) * t + c;
}

static double easing_clamp_handle(double v)
{
    if (v < -100.0) return -100.0;
    if (v > 100.0) return 100.0;
    return v;
}

static double easing_newton_raphson_iterate(const TgsEasingCubicBezier *curve, double a_x, double guess_t)
{
    for (int i = 0; i < TGS_EASING_NEWTON_ITERATIONS; i++) {
        double current_x = easing_calc_bezier(guess_t, curve->x1, curve->x2) - a_x;
        double current_slope = easing_get_slope(guess_t, curve->x1, curve->x2);
        if (current_slope == 0.0) return guess_t;
        guess_t -= current_x / current_slope;
    }
    return guess_t;
}

static double easing_binary_subdivide(const TgsEasingCubicBezier *curve, double a_x, double a, double b)
{
    double current_t = 0.0;
    double current_x = 0.0;
    int i = 0;
    for (;;) {
        current_t = a + (b - a) / 2.0;
        current_x = easing_calc_bezier(current_t, curve->x1, curve->x2) - a_x;
        if (current_x > 0.0) {
            b = current_t;
        } else {
            a = current_t;
        }
        if (!(easing_abs(current_x) > TGS_EASING_SUBDIVISION_PRECISION)) break;
        i += 1;
        if (i >= TGS_EASING_SUBDIVISION_MAX_ITERATIONS) break;
    }
    return current_t;
}

static double easing_get_t_for_x(const TgsEasingCubicBezier *curve, double a_x, const double *samples)
{
    double interval_start = 0.0;
    size_t current_sample = 1;
    size_t last_sample = TGS_EASING_SAMPLE_TABLE_SIZE - 1;
    while (current_sample != last_sample && samples[current_sample] <= a_x) {
        interval_start += TGS_EASING_SAMPLE_STEP_SIZE;
        current_sample += 1;
    }
    current_sample -= 1;
    double denom = samples[current_sample + 1] - samples[current_sample];
    double dist = denom == 0.0 ? 0.0 : (a_x - samples[current_sample]) / denom;
    double guess_for_t = interval_start + dist * TGS_EASING_SAMPLE_STEP_SIZE;
    double initial_slope = easing_get_slope(guess_for_t, curve->x1, curve->x2);
    if (initial_slope >= TGS_EASING_NEWTON_MIN_SLOPE) return easing_newton_raphson_iterate(curve, a_x, guess_for_t);
    if (initial_slope == 0.0) return guess_for_t;
    return easing_binary_subdivide(curve, a_x, interval_start, interval_start + TGS_EASING_SAMPLE_STEP_SIZE);
}

TgsEasingCubicBezier tgs_easing_cubic_bezier_new(double x1, double y1, double x2, double y2)
{
    TgsEasingCubicBezier curve;
    double cx1 = easing_clamp_handle(x1);
    double cy1 = easing_clamp_handle(y1);
    double cx2 = easing_clamp_handle(x2);
    double cy2 = easing_clamp_handle(y2);
    curve.x1 = cx1;
    curve.y1 = cy1;
    curve.x2 = cx2;
    curve.y2 = cy2;
    curve.has_sample_values = !(cx1 == cy1 && cx2 == cy2);
    for (size_t i = 0; i < TGS_EASING_SAMPLE_TABLE_SIZE; i++) {
        curve.sample_values[i] = curve.has_sample_values
            ? easing_calc_bezier((double)i * TGS_EASING_SAMPLE_STEP_SIZE, cx1, cx2)
            : 0.0;
    }
    return curve;
}

TgsEasingCubicBezier tgs_easing_cubic_bezier_from_easing(TgsEasingCubicBezierEasing easing)
{
    return tgs_easing_cubic_bezier_new(easing.x1, easing.y1, easing.x2, easing.y2);
}

double tgs_easing_cubic_bezier_value(const TgsEasingCubicBezier *curve, double a_x)
{
    if (!curve->has_sample_values) return a_x;
    return easing_calc_bezier(easing_get_t_for_x(curve, a_x, curve->sample_values), curve->y1, curve->y2);
}

static double easing_tangent_component(const TgsEasingBezierDef *def, uint8_t axis)
{
    if (!def) return 0.0;
    if (axis == 0) return def->has_x ? def->x : 0.0;
    return def->has_y ? def->y : 0.0;
}

bool tgs_easing_build_easing(const TgsEasingBezierDef *o, const TgsEasingBezierDef *i, TgsEasingCubicBezierEasing *out)
{
    if (!o && !i) return false;
    double x1 = easing_tangent_component(o, 0);
    double y1 = easing_tangent_component(o, 1);
    double x2 = easing_tangent_component(i, 0);
    double y2 = easing_tangent_component(i, 1);
    if (!(easing_is_finite(x1) && easing_is_finite(y1) && easing_is_finite(x2) && easing_is_finite(y2))) return false;
    if (out) {
        out->x1 = x1;
        out->y1 = y1;
        out->x2 = x2;
        out->y2 = y2;
    }
    return true;
}

double tgs_easing_value(TgsEasingCubicBezierEasing easing, double t)
{
    TgsEasingCubicBezier curve = tgs_easing_cubic_bezier_from_easing(easing);
    return tgs_easing_cubic_bezier_value(&curve, t);
}
