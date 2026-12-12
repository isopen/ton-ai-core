#include "../src/tgs_accum.h"
#include <stdio.h>

static int failures = 0;

static void check(bool condition, const char *label)
{
    if (!condition) {
        failures++;
        printf("FAIL %s\n", label);
    }
}

static uint64_t g_total = 0;

static void sink(void *user, size_t y, size_t x, const uint8_t *cov, size_t len)
{
    (void)user;
    (void)y;
    (void)x;
    for (size_t i = 0; i < len; i++) g_total += cov[i];
}

static void body_rect(TgsAccum *acc, void *user)
{
    (void)user;
    const double pts[] = {2, 2, 8, 2, 8, 8, 2, 8};
    tgs_accum_fill_contours(acc, pts, 4);
    tgs_accum_sweep(acc, false, sink, 0);
}

static void body_ring_evenodd(TgsAccum *acc, void *user)
{
    (void)user;
    const double outer[] = {2, 2, 10, 2, 10, 10, 2, 10};
    const double inner[] = {4, 4, 8, 4, 8, 8, 4, 8};
    tgs_accum_fill_contours(acc, outer, 4);
    tgs_accum_fill_contours(acc, inner, 4);
    tgs_accum_sweep(acc, true, sink, 0);
}

static void body_ring_nonzero(TgsAccum *acc, void *user)
{
    (void)user;
    const double outer[] = {2, 2, 10, 2, 10, 10, 2, 10};
    const double inner[] = {4, 4, 8, 4, 8, 8, 4, 8};
    tgs_accum_fill_contours(acc, outer, 4);
    tgs_accum_fill_contours(acc, inner, 4);
    tgs_accum_sweep(acc, false, sink, 0);
}

static uint64_t run(TgsAccumBody body, uint32_t sparse_k)
{
    g_total = 0;
    tgs_accum_set_sparse_k(sparse_k);
    tgs_accum_with(16, 16, body, 0);
    return g_total;
}

static bool near(uint64_t value, uint64_t expected, uint64_t tolerance)
{
    uint64_t diff = value > expected ? value - expected : expected - value;
    return diff <= tolerance;
}

int main(void)
{
    uint64_t rect_sparse = run(body_rect, 2);
    uint64_t rect_dense = run(body_rect, 0);
    check(near(rect_sparse, 36 * 255, 32), "rect area");
    check(rect_sparse == rect_dense, "sparse matches dense");

    uint64_t ring_evenodd = run(body_ring_evenodd, 2);
    uint64_t ring_evenodd_dense = run(body_ring_evenodd, 0);
    check(near(ring_evenodd, 48 * 255, 64), "evenodd ring area");
    check(ring_evenodd == ring_evenodd_dense, "evenodd sparse matches dense");

    uint64_t ring_nonzero = run(body_ring_nonzero, 2);
    check(near(ring_nonzero, 64 * 255, 64), "nonzero ring area");

    printf(failures ? "accum tests: %d failures\n" : "accum tests: ok\n", failures);
    return failures ? 1 : 0;
}
