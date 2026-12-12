#include "../src/tgs_bezier.h"
#include "../src/tgs_easing.h"
#include <stdio.h>

static int failures = 0;

static void check(bool condition, const char *label)
{
    if (!condition) {
        failures++;
        printf("FAIL %s\n", label);
    }
}

static double test_abs(double v)
{
    return v < 0.0 ? -v : v;
}

static bool test_close(double a, double b, double eps)
{
    return test_abs(a - b) <= eps;
}

static bool test_close_rel(double a, double b, double eps)
{
    double scale = test_abs(b);
    if (scale < 1.0) scale = 1.0;
    return test_abs(a - b) <= eps * scale;
}

static bool test_finite(double v)
{
    return v == v && v - v == 0.0;
}

static double test_nan(void)
{
    volatile double zero = 0.0;
    return zero / zero;
}

static TgsBezierPoint pt(double x, double y)
{
    TgsBezierPoint p;
    p.v[0] = x;
    p.v[1] = y;
    return p;
}

static TgsBezierCubicSeg seg(double x0, double y0, double x1, double y1, double x2, double y2, double x3, double y3)
{
    TgsBezierCubicSeg s;
    s.p0 = pt(x0, y0);
    s.p1 = pt(x1, y1);
    s.p2 = pt(x2, y2);
    s.p3 = pt(x3, y3);
    return s;
}

static TgsBezierCubicSeg line_seg(void)
{
    return seg(0.0, 0.0, 100.0 / 3.0, 0.0, 200.0 / 3.0, 0.0, 100.0, 0.0);
}

static TgsBezierCubicSeg curve_seg(void)
{
    return seg(0.0, 0.0, 0.0, 100.0, 100.0, 100.0, 100.0, 0.0);
}

static void test_bezier_point_at(void)
{
    TgsBezierCubicSeg line = line_seg();
    TgsBezierPoint p0 = tgs_bezier_point_at(&line, 0.0);
    check(p0.v[0] == 0.0 && p0.v[1] == 0.0, "point_at t0 endpoints");
    TgsBezierPoint p1 = tgs_bezier_point_at(&line, 1.0);
    check(p1.v[0] == 100.0 && p1.v[1] == 0.0, "point_at t1 endpoints");
    TgsBezierPoint mid = tgs_bezier_point_at(&line, 0.5);
    check(test_close(mid.v[0], 50.0, 1e-6), "point_at linear midpoint x");
    check(test_abs(mid.v[1]) <= 1e-6, "point_at linear midpoint y");
    TgsBezierCubicSeg curve = curve_seg();
    TgsBezierPoint hull = tgs_bezier_point_at(&curve, 0.5);
    check(hull.v[0] > 0.0 && hull.v[0] < 100.0, "point_at hull x");
    check(hull.v[1] > 0.0 && hull.v[1] < 100.0, "point_at hull y");
    check(test_close(hull.v[0], 50.0, 1e-9), "point_at curve reference x");
    check(test_close(hull.v[1], 75.0, 1e-9), "point_at curve reference y");
}

static void test_bezier_split(void)
{
    TgsBezierCubicSeg line = line_seg();
    TgsBezierCubicSeg left;
    TgsBezierCubicSeg right;
    tgs_bezier_split(&line, 0.25, &left, &right);
    check(left.p0.v[0] == 0.0 && left.p0.v[1] == 0.0, "split left p0");
    check(left.p3.v[0] == right.p0.v[0] && left.p3.v[1] == right.p0.v[1], "split joins at point");
    check(right.p3.v[0] == 100.0 && right.p3.v[1] == 0.0, "split right p3");
    check(test_close(left.p3.v[0], 25.0, 1e-12), "split left p3 reference x");
    check(test_close(right.p1.v[0], 50.0, 1e-12), "split right p1 reference x");
    TgsBezierCubicSeg curve = curve_seg();
    TgsBezierCubicSeg cleft;
    TgsBezierCubicSeg cright;
    tgs_bezier_split(&curve, 0.5, &cleft, &cright);
    TgsBezierPoint at = tgs_bezier_point_at(&curve, 0.5);
    check(test_close(cleft.p3.v[0], at.v[0], 1e-6), "split point matches point_at x");
    check(test_close(cleft.p3.v[1], at.v[1], 1e-6), "split point matches point_at y");
}

static void test_bezier_length(void)
{
    TgsBezierCubicSeg line = line_seg();
    TgsBezierCubicSeg curve = curve_seg();
    TgsBezierCubicSeg left;
    TgsBezierCubicSeg right;
    tgs_bezier_split(&line, 0.5, &left, &right);
    double total = tgs_bezier_length(&line);
    check(test_close(tgs_bezier_length(&left) + tgs_bezier_length(&right), total, 1e-4), "length split additive");
    check(test_close(total, 100.0, 1e-4), "length straight chord");
    check(test_close(total, 1.0e2, 1e-12), "length straight reference");
    double clen = tgs_bezier_length(&curve);
    check(clen > 141.42135623730951, "length curved above chord");
    check(test_close(clen, 2.08029508590698242e2, 1e-9), "length curved reference");
    TgsBezierCubicSeg zero = seg(5.0, 5.0, 5.0, 5.0, 5.0, 5.0, 5.0, 5.0);
    check(tgs_bezier_length(&zero) == 0.0, "length zero");
    TgsBezierCubicSeg normal = seg(0.0, 0.0, 0.0, 100.0, 100.0, 100.0, 100.0, 0.0);
    double nlen = tgs_bezier_length(&normal);
    check(nlen > 200.0 && nlen < 400.0, "length refines normal");
}

static void test_bezier_extreme(void)
{
    TgsBezierCubicSeg ext = seg(1e300, 1e300, 2e300, -1e300, -3e300, 4e300, 5e300, 5e300);
    double len = tgs_bezier_length(&ext);
    check(test_finite(len), "extreme length finite");
    check(test_close_rel(len, 1.76250000000000013e301, 1e-12), "extreme length reference");
    double t = tgs_bezier_t_at_length(&ext, len * 0.5, len);
    check(t >= 0.0 && t <= 1.0, "extreme t in range");
    check(test_close(t, 7.77741574605410602e-1, 1e-9), "extreme t reference");
}

static void test_bezier_t_at_length(void)
{
    TgsBezierCubicSeg line = line_seg();
    TgsBezierCubicSeg curve = curve_seg();
    double total = tgs_bezier_length(&line);
    check(tgs_bezier_t_at_length(&line, 100.0, total) == 1.0, "t_at_length full");
    check(tgs_bezier_t_at_length(&line, 500.0, total) == 1.0, "t_at_length beyond");
    check(tgs_bezier_t_at_length(&line, 0.0, total) == 0.0, "t_at_length zero");
    check(tgs_bezier_t_at_length(&line, 10.0, 0.0) == 1.0, "t_at_length positive l zero total");
    check(tgs_bezier_t_at_length(&line, -1.0, 0.0) == 0.0, "t_at_length negative l zero total");
    check(test_close(tgs_bezier_t_at_length(&line, 50.0, total), 0.5, 1e-2), "t_at_length linear half");
    check(test_close(tgs_bezier_t_at_length(&line, 50.0, total), 0.5, 1e-9), "t_at_length linear half reference");
    static const double ref[11] = {
        0.0,
        7.27482984095805946e-2,
        1.54556734594509471e-1,
        2.51561966979064078e-1,
        3.70946388427920382e-1,
        5.00000000000000000e-1,
        6.29031151188051085e-1,
        7.48428757231703101e-1,
        8.45394095985233185e-1,
        9.27222058440938302e-1,
        1.0,
    };
    double ctotal = tgs_bezier_length(&curve);
    double prev = 0.0;
    for (int i = 1; i <= 10; i++) {
        double t = tgs_bezier_t_at_length(&curve, ctotal * (double)i / 10.0, ctotal);
        check(t >= prev, "t_at_length monotonic");
        check(test_close(t, ref[i], 1e-9), "t_at_length curve reference");
        prev = t;
    }
}

typedef struct {
    const char *name;
    double x1;
    double y1;
    double x2;
    double y2;
    double values[11];
    double at_0002;
} EasingRef;

static const EasingRef easing_refs[] = {
    {
        "identity",
        0.0, 0.0, 1.0, 1.0,
        {
            0.0,
            1.00000000000000006e-1,
            2.00000000000000011e-1,
            2.99999999999999989e-1,
            4.00000000000000022e-1,
            5.00000000000000000e-1,
            5.99999999999999978e-1,
            6.99999999999999956e-1,
            8.00000000000000044e-1,
            9.00000000000000022e-1,
            1.0,
        },
        2.00000000000000010e-4,
    },
    {
        "ease",
        0.42, 0.0, 0.58, 1.0,
        {
            0.0,
            1.97224535483111994e-2,
            8.16598562658975013e-2,
            1.87395906705312559e-1,
            3.31883870097646250e-1,
            5.00000000000000000e-1,
            6.68116129902353917e-1,
            8.12604093294687524e-1,
            9.18340143734102554e-1,
            9.80277546451688853e-1,
            1.0,
        },
        7.55926454443978905e-8,
    },
    {
        "ease_in_out_33",
        0.33, 0.0, 0.67, 1.0,
        {
            0.0,
            2.83918448224468045e-2,
            1.04923611239741990e-1,
            2.17056485866460203e-1,
            3.52688306893943648e-1,
            5.00000000000000000e-1,
            6.47311693106056296e-1,
            7.82943514133539575e-1,
            8.95076388760258079e-1,
            9.71608155177553168e-1,
            1.0,
        },
        1.22418497768729073e-7,
    },
    {
        "shallow",
        0.0, 0.0, 0.0, 1.0,
        {
            0.0,
            4.46330407009565167e-1,
            6.25985568006018234e-1,
            7.44421423967149498e-1,
            8.28650569956943972e-1,
            8.89881574842309675e-1,
            9.34135982694037637e-1,
            9.65120548931572841e-1,
            9.85321628038260400e-1,
            9.96509255358472901e-1,
            1.0,
        },
        9.86505590565502598e-3,
    },
    {
        "diagonal",
        0.25, 0.25, 0.75, 0.75,
        {
            0.0,
            1.00000000000000006e-1,
            2.00000000000000011e-1,
            2.99999999999999989e-1,
            4.00000000000000022e-1,
            5.00000000000000000e-1,
            5.99999999999999978e-1,
            6.99999999999999956e-1,
            8.00000000000000044e-1,
            9.00000000000000022e-1,
            1.0,
        },
        2.00000000000000010e-4,
    },
    {
        "ease_out",
        0.0, 0.0, 0.58, 1.0,
        {
            0.0,
            1.60572154237533515e-1,
            3.08366066680686834e-1,
            4.45185967471337096e-1,
            5.70880230703682878e-1,
            6.84643187427460775e-1,
            7.85139061247106751e-1,
            8.70423239154647477e-1,
            9.37717999863267870e-1,
            9.82973390348437115e-1,
            1.0,
        },
        3.49959226325154420e-4,
    },
};

static void test_easing_reference_table(void)
{
    for (size_t r = 0; r < sizeof easing_refs / sizeof easing_refs[0]; r++) {
        const EasingRef *ref = &easing_refs[r];
        TgsEasingCubicBezier cb = tgs_easing_cubic_bezier_new(ref->x1, ref->y1, ref->x2, ref->y2);
        for (int i = 0; i <= 10; i++) {
            double actual = tgs_easing_cubic_bezier_value(&cb, (double)i / 10.0);
            if (!test_close(actual, ref->values[i], 1e-12)) {
                failures++;
                printf("FAIL easing %s at %d: got %.17e expected %.17e\n", ref->name, i, actual, ref->values[i]);
            }
        }
        double actual = tgs_easing_cubic_bezier_value(&cb, 0.0002);
        if (!test_close(actual, ref->at_0002, 1e-12)) {
            failures++;
            printf("FAIL easing %s at 0.0002: got %.17e expected %.17e\n", ref->name, actual, ref->at_0002);
        }
    }
}

static void test_easing_identity(void)
{
    TgsEasingCubicBezier cb = tgs_easing_cubic_bezier_new(0.0, 0.0, 1.0, 1.0);
    check(tgs_easing_cubic_bezier_value(&cb, 0.0) == 0.0, "identity at 0");
    check(test_close(tgs_easing_cubic_bezier_value(&cb, 0.5), 0.5, 5e-7), "identity at 0.5");
    check(tgs_easing_cubic_bezier_value(&cb, 1.0) == 1.0, "identity at 1");
    TgsEasingCubicBezier diag = tgs_easing_cubic_bezier_new(0.25, 0.25, 0.75, 0.75);
    check(test_close(tgs_easing_cubic_bezier_value(&diag, 0.25), 0.25, 5e-7), "diagonal identity at 0.25");
    check(test_close(tgs_easing_cubic_bezier_value(&diag, 0.75), 0.75, 5e-7), "diagonal identity at 0.75");
}

static void test_easing_endpoints(void)
{
    TgsEasingCubicBezier cb = tgs_easing_cubic_bezier_new(0.33, 0.0, 0.67, 1.0);
    check(test_close(tgs_easing_cubic_bezier_value(&cb, 0.0), 0.0, 5e-7), "easing starts at 0");
    check(test_close(tgs_easing_cubic_bezier_value(&cb, 1.0), 1.0, 5e-7), "easing ends at 1");
    TgsEasingCubicBezier flat = tgs_easing_cubic_bezier_new(0.0, 0.4, 0.0, 0.6);
    check(tgs_easing_cubic_bezier_value(&flat, 0.0) == 0.0, "easing zero x tangents at 0");
}

static void test_easing_monotonic(void)
{
    TgsEasingCubicBezier cb = tgs_easing_cubic_bezier_new(0.42, 0.0, 0.58, 1.0);
    double prev = tgs_easing_cubic_bezier_value(&cb, 0.0);
    for (int i = 1; i <= 20; i++) {
        double v = tgs_easing_cubic_bezier_value(&cb, (double)i / 20.0);
        check(v >= prev - 1e-9, "easing monotonic");
        prev = v;
    }
}

static void test_easing_shallow(void)
{
    TgsEasingCubicBezier cb = tgs_easing_cubic_bezier_new(0.0, 0.0, 0.0, 1.0);
    double v = tgs_easing_cubic_bezier_value(&cb, 0.0002);
    check(v > 0.0 && v < 1.0, "shallow slope small t");
    double half = tgs_easing_cubic_bezier_value(&cb, 0.5);
    check(half > 0.5 && half < 1.0, "shallow slope half");
}

static void test_build_easing(void)
{
    TgsEasingCubicBezierEasing out;
    out.x1 = -1.0;
    out.y1 = -1.0;
    out.x2 = -1.0;
    out.y2 = -1.0;
    check(!tgs_easing_build_easing(0, 0, &out), "build_easing none for missing tangents");
    TgsEasingBezierDef o;
    o.has_x = true;
    o.x = 0.3;
    o.has_y = true;
    o.y = 0.2;
    check(tgs_easing_build_easing(&o, 0, &out), "build_easing o only returns");
    check(out.x1 == 0.3 && out.y1 == 0.2 && out.x2 == 0.0 && out.y2 == 0.0, "build_easing o only values");
    TgsEasingBezierDef i;
    i.has_x = true;
    i.x = 0.75;
    i.has_y = true;
    i.y = 0.9;
    TgsEasingBezierDef o2;
    o2.has_x = true;
    o2.x = 0.25;
    o2.has_y = true;
    o2.y = 0.1;
    check(tgs_easing_build_easing(&o2, &i, &out), "build_easing both returns");
    check(out.x1 == 0.25 && out.y1 == 0.1 && out.x2 == 0.75 && out.y2 == 0.9, "build_easing both values");
    TgsEasingBezierDef bad;
    bad.has_x = true;
    bad.x = test_nan();
    bad.has_y = true;
    bad.y = 0.0;
    check(!tgs_easing_build_easing(&bad, 0, &out), "build_easing rejects non-finite");
    TgsEasingBezierDef partial;
    partial.has_x = false;
    partial.x = 0.0;
    partial.has_y = true;
    partial.y = 0.5;
    check(tgs_easing_build_easing(&partial, 0, &out), "build_easing partial returns");
    check(out.x1 == 0.0 && out.y1 == 0.5, "build_easing partial values");
}

static void test_easing_value(void)
{
    TgsEasingCubicBezierEasing linear = {0.0, 0.0, 1.0, 1.0};
    check(tgs_easing_value(linear, 0.0) == 0.0, "easing_value linear 0");
    check(test_close(tgs_easing_value(linear, 0.3), 0.3, 5e-7), "easing_value linear 0.3");
    check(tgs_easing_value(linear, 1.0) == 1.0, "easing_value linear 1");
    TgsEasingCubicBezierEasing ease_out = {0.0, 0.0, 0.58, 1.0};
    double v = tgs_easing_value(ease_out, 0.5);
    check(v > 0.5 && v < 1.0, "easing_value ease_out at 0.5");
    check(test_close(v, 6.84643187427460775e-1, 1e-12), "easing_value ease_out reference");
    TgsEasingCubicBezierEasing ease = {0.42, 0.0, 0.58, 1.0};
    check(tgs_easing_value(ease, 0.2) == tgs_easing_value(ease, 0.2), "easing_value repeatable");
}

static void test_easing_properties(void)
{
    static const double handles[][4] = {
        {0.0, 0.0, 1.0, 1.0},
        {0.42, 0.0, 0.58, 1.0},
        {0.33, 0.0, 0.67, 1.0},
        {0.0, 0.0, 0.0, 1.0},
        {0.25, 0.25, 0.75, 0.75},
        {0.0, 0.0, 0.58, 1.0},
        {0.0, 0.4, 0.0, 0.6},
    };
    for (size_t k = 0; k < sizeof handles / sizeof handles[0]; k++) {
        TgsEasingCubicBezier cb = tgs_easing_cubic_bezier_new(handles[k][0], handles[k][1], handles[k][2], handles[k][3]);
        check(test_close(tgs_easing_cubic_bezier_value(&cb, 0.0), 0.0, 1e-9), "easing property starts at 0");
        check(test_close(tgs_easing_cubic_bezier_value(&cb, 1.0), 1.0, 1e-6), "easing property ends at 1");
    }
}

int main(void)
{
    test_bezier_point_at();
    test_bezier_split();
    test_bezier_length();
    test_bezier_extreme();
    test_bezier_t_at_length();
    test_easing_reference_table();
    test_easing_identity();
    test_easing_endpoints();
    test_easing_monotonic();
    test_easing_shallow();
    test_build_easing();
    test_easing_value();
    test_easing_properties();
    if (failures) {
        printf("bezier/easing tests: %d failures\n", failures);
        return 1;
    }
    printf("bezier/easing tests: ok\n");
    return 0;
}
