#include "tgs_cells.h"
#include "tgs_cov_cache.h"
#include "tgs_prof.h"

#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#endif

#define TGS_CELLS_FULL ((TGS_CELLS_ONE * TGS_CELLS_ONE) * 2)

typedef struct {
    int32_t y0;
    int32_t y1;
    int32_t x0;
    int32_t x1;
    int32_t dx;
    int32_t dy;
    int32_t dir;
    int32_t sx;
    size_t start_row;
    size_t end_row;
    int32_t q;
    int32_t r;
} TgsCellsEdge;

typedef struct {
    int32_t xa;
    int32_t x1;
    int32_t rem;
    int32_t y1;
    int32_t dy;
    int32_t q;
    int32_t r;
    int32_t sx;
    int32_t dir;
    size_t end_row;
} TgsCellsActive;

struct TgsCellsRaster {
    size_t w;
    size_t h;
    TgsCellsEdge *edges;
    size_t edges_len;
    size_t edges_cap;
    TgsCellsActive *active;
    size_t active_len;
    size_t active_cap;
    uint32_t *row_off;
    size_t row_off_len;
    size_t row_off_cap;
    uint32_t *cursor;
    size_t cursor_len;
    size_t cursor_cap;
    uint32_t *order;
    size_t order_len;
    size_t order_cap;
    int32_t *cover;
    size_t cover_len;
    size_t cover_cap;
    int32_t *area;
    size_t area_len;
    size_t area_cap;
    uint8_t *row;
    size_t row_len;
    size_t row_cap;
    uint32_t *bits;
    size_t bits_len;
    size_t bits_cap;
    bool dirty;
};

typedef struct {
    TgsCellsRowFn row;
    TgsCellsSpanFn span;
    void *user;
    void *span_user;
} CellsSink;

static inline __attribute__((always_inline)) void cells_emit_span(const CellsSink *sink, size_t y, size_t x0, size_t len, uint8_t cv)
{
    if (!sink->span || tgs_cov_cache_skip_sink()) return;
    sink->span(sink->span_user, y, x0, len, cv);
}

static bool cells_grow(void **ptr, size_t *cap, size_t elem, size_t need)
{
    if (*cap >= need) return true;
    size_t next = *cap ? *cap * 2 : 8;
    while (next < need) next *= 2;
    void *mem = tgs_realloc_sized(*ptr, *cap * elem, next * elem);
    if (!mem) return false;
    *ptr = mem;
    *cap = next;
    return true;
}

static bool cells_resize_zero(void **ptr, size_t *len, size_t *cap, size_t elem, size_t need)
{
    if (!cells_grow(ptr, cap, elem, need)) return false;
    if (need > *len) {
        tgs_memset((uint8_t *)*ptr + *len * elem, 0, (need - *len) * elem);
        *len = need;
    }
    return true;
}

TgsCellsRaster *tgs_cells_raster_new(void)
{
    TgsCellsRaster *r = (TgsCellsRaster *)tgs_malloc(sizeof(TgsCellsRaster));
    if (!r) return 0;
    tgs_memset(r, 0, sizeof(TgsCellsRaster));
    return r;
}

void tgs_cells_raster_free(TgsCellsRaster *r)
{
    if (!r) return;
    if (r->edges) tgs_free(r->edges, r->edges_cap * sizeof(TgsCellsEdge));
    if (r->active) tgs_free(r->active, r->active_cap * sizeof(TgsCellsActive));
    if (r->row_off) tgs_free(r->row_off, r->row_off_cap * sizeof(uint32_t));
    if (r->cursor) tgs_free(r->cursor, r->cursor_cap * sizeof(uint32_t));
    if (r->order) tgs_free(r->order, r->order_cap * sizeof(uint32_t));
    if (r->cover) tgs_free(r->cover, r->cover_cap * sizeof(int32_t));
    if (r->area) tgs_free(r->area, r->area_cap * sizeof(int32_t));
    if (r->row) tgs_free(r->row, r->row_cap);
    if (r->bits) tgs_free(r->bits, r->bits_cap * sizeof(uint32_t));
    tgs_free(r, sizeof(TgsCellsRaster));
}

void tgs_cells_raster_ensure(TgsCellsRaster *r, size_t w, size_t h)
{
    if (r->dirty) {
        for (size_t i = 0; i < r->cover_len; i++) r->cover[i] = 0;
        for (size_t i = 0; i < r->area_len; i++) r->area[i] = 0;
        for (size_t i = 0; i < r->bits_len; i++) r->bits[i] = 0;
        r->dirty = false;
    }
    size_t n = w + 2;
    if (r->cover_len < n) {
        if (!cells_resize_zero((void **)&r->cover, &r->cover_len, &r->cover_cap, sizeof(int32_t), n)) return;
        if (!cells_resize_zero((void **)&r->area, &r->area_len, &r->area_cap, sizeof(int32_t), n)) return;
    }
    if (r->row_len < n) {
        if (!cells_resize_zero((void **)&r->row, &r->row_len, &r->row_cap, 1, n)) return;
    }
    size_t nb = (w >> 5) + 2;
    if (r->bits_len < nb) {
        if (!cells_resize_zero((void **)&r->bits, &r->bits_len, &r->bits_cap, sizeof(uint32_t), nb)) return;
    }
    r->w = w;
    r->h = h;
    r->edges_len = 0;
    r->active_len = 0;
}

int32_t tgs_cells_snap_coord(float v, float hi)
{
    float s = v * (float)TGS_CELLS_ONE;
    if (!(s > 0.0f)) return 0;
    if (s > hi) return (int32_t)hi;
    return (int32_t)s;
}

void tgs_cells_raster_draw_line_snapped(TgsCellsRaster *r, int32_t x0, int32_t y0, int32_t x1, int32_t y1)
{
    if (y0 == y1) return;
    int32_t dir;
    if (y0 < y1) {
        dir = 1;
    } else {
        int32_t t = x0;
        x0 = x1;
        x1 = t;
        t = y0;
        y0 = y1;
        y1 = t;
        dir = -1;
    }
    int32_t dx = x1 - x0;
    int32_t dy = y1 - y0;
    int32_t adx = dx < 0 ? -dx : dx;
    int32_t b = TGS_CELLS_ONE * adx;
    int32_t q = b / dy;
    int32_t rem = b - q * dy;
    size_t start_row = (size_t)(y0 >> TGS_CELLS_PIX_B);
    size_t end_row = (size_t)((y1 - 1) >> TGS_CELLS_PIX_B);
    if (start_row >= r->h || end_row >= r->h) return;
    if (!cells_grow((void **)&r->edges, &r->edges_cap, sizeof(TgsCellsEdge), r->edges_len + 1)) return;
    TgsCellsEdge *e = &r->edges[r->edges_len++];
    e->y0 = y0;
    e->y1 = y1;
    e->x0 = x0;
    e->x1 = x1;
    e->dx = dx;
    e->dy = dy;
    e->dir = dir;
    e->sx = dx < 0 ? -1 : 1;
    e->start_row = start_row;
    e->end_row = end_row;
    e->q = q;
    e->r = rem;
}

static inline __attribute__((always_inline)) uint8_t cells_coverage(bool even_odd, int32_t area)
{
    int32_t v;
    if (even_odd) {
        int32_t m = area & (2 * TGS_CELLS_FULL - 1);
        v = m > TGS_CELLS_FULL ? 2 * TGS_CELLS_FULL - m : m;
    } else {
        uint32_t mag = area < 0 ? (uint32_t)(-(area + 1)) + 1u : (uint32_t)area;
        if (mag > (uint32_t)TGS_CELLS_FULL) mag = (uint32_t)TGS_CELLS_FULL;
        v = (int32_t)mag;
    }
    return (uint8_t)((v * 255 + TGS_CELLS_FULL / 2) >> 17);
}

static size_t cells_ctz32(uint32_t v)
{
#if defined(__clang__) || defined(__GNUC__)
    return (size_t)__builtin_ctz(v);
#else
    static const uint8_t table[32] = {
        0, 1, 28, 2, 29, 14, 24, 3, 30, 22, 20, 15, 25, 17, 4, 8,
        31, 27, 13, 23, 21, 19, 16, 7, 26, 12, 18, 6, 11, 5, 10, 9
    };
    return (size_t)table[((v & (0u - v)) * 0x077cb531u) >> 27];
#endif
}

static inline __attribute__((always_inline)) void cells_bump(bool bits_mode, int32_t *cover, int32_t *area, size_t *lo, size_t *hi, uint32_t *bits, int32_t x, int32_t c, int32_t a)
{
    if (c == 0 && a == 0) return;
    tgs_prof_count(TGS_PROF_RS255, 1);
    size_t xi = (size_t)x;
    cover[xi] = (int32_t)((uint32_t)cover[xi] + (uint32_t)c);
    area[xi] = (int32_t)((uint32_t)area[xi] + (uint32_t)a);
    if (bits_mode) bits[xi >> 5] |= (uint32_t)1 << (xi & 31);
    if (xi < *lo) *lo = xi;
    if (xi > *hi) *hi = xi;
}

static inline __attribute__((always_inline)) void cells_deposit(bool bits_mode, int32_t *cover, int32_t *area, size_t *lo, size_t *hi, uint32_t *bits, int32_t x1, int32_t fy1, int32_t x2, int32_t fy2, int32_t dir)
{
    int32_t dy = fy2 - fy1;
    if (dy == 0) return;
    tgs_prof_count(TGS_PROF_RPX255, 1);
    int32_t ex1 = x1 >> TGS_CELLS_PIX_B;
    int32_t ex2 = x2 >> TGS_CELLS_PIX_B;
    if (ex1 == ex2) {
        int32_t fx1 = x1 - (ex1 << TGS_CELLS_PIX_B);
        int32_t fx2 = x2 - (ex1 << TGS_CELLS_PIX_B);
        cells_bump(bits_mode, cover, area, lo, hi, bits, ex1, dir * dy, dir * dy * (fx1 + fx2));
        return;
    }
    int32_t lx, ly, rx, ry, dirw;
    if (x1 <= x2) {
        lx = x1;
        ly = fy1;
        rx = x2;
        ry = fy2;
        dirw = dir;
    } else {
        lx = x2;
        ly = fy2;
        rx = x1;
        ry = fy1;
        dirw = -dir;
    }
    int32_t exl = lx >> TGS_CELLS_PIX_B;
    int32_t exr = rx >> TGS_CELLS_PIX_B;
    int32_t dx_t = rx - lx;
    int32_t dy_t = ry - ly;
    int32_t bx0 = (exl + 1) << TGS_CELLS_PIX_B;
    int32_t num0 = (bx0 - lx) * dy_t;
    int32_t tq = num0 / dx_t;
    int32_t tr = num0 - tq * dx_t;
    if (tr < 0) {
        tq -= 1;
        tr += dx_t;
    }
    int32_t ycur = ly + tq;
    int32_t rem = tr;
    int32_t stepnum = TGS_CELLS_ONE * dy_t;
    int32_t q = stepnum / dx_t;
    int32_t rr = stepnum - q * dx_t;
    if (rr < 0) {
        q -= 1;
        rr += dx_t;
    }
    int32_t fx_a = lx - (exl << TGS_CELLS_PIX_B);
    int32_t d0 = ycur - ly;
    cells_bump(bits_mode, cover, area, lo, hi, bits, exl, dirw * d0, dirw * d0 * (fx_a + TGS_CELLS_ONE));
    int32_t yprev = ycur;
    int32_t ex = exl + 1;
    while (ex < exr) {
        ycur += q;
        rem += rr;
        if (rem >= dx_t) {
            rem -= dx_t;
            ycur += 1;
        }
        int32_t d = ycur - yprev;
        cells_bump(bits_mode, cover, area, lo, hi, bits, ex, dirw * d, dirw * d * TGS_CELLS_ONE);
        yprev = ycur;
        ex += 1;
    }
    int32_t fx_b = rx - (exr << TGS_CELLS_PIX_B);
    int32_t dl = ry - yprev;
    cells_bump(bits_mode, cover, area, lo, hi, bits, exr, dirw * dl, dirw * dl * fx_b);
}

static void cells_dense_row_scalar(bool even_odd, int32_t *cover, int32_t *area, uint8_t *out, size_t n, size_t *first, size_t *last)
{
    int32_t acc = 0;
    size_t f = SIZE_MAX;
    size_t l = 0;
    for (size_t i = 0; i < n; i++) {
        int32_t c = cover[i];
        int32_t a = area[i];
        cover[i] = 0;
        area[i] = 0;
        acc = (int32_t)((uint32_t)acc + (uint32_t)c * (uint32_t)(TGS_CELLS_ONE * 2));
        uint8_t cv = cells_coverage(even_odd, (int32_t)((uint32_t)acc - (uint32_t)a));
        out[i] = cv;
        if (cv != 0) {
            if (f == SIZE_MAX) f = i;
            l = i;
        }
    }
    *first = f;
    *last = l;
}

#if defined(__wasm_simd128__)

static inline __attribute__((always_inline)) v128_t cells_simd_u(v128_t v, int even_odd, v128_t full, v128_t eomask, v128_t eofull)
{
    if (even_odd) {
        v128_t m = wasm_v128_and(v, eomask);
        v128_t r = wasm_i32x4_sub(eofull, m);
        v128_t gt = wasm_i32x4_gt(m, full);
        return wasm_v128_bitselect(r, m, gt);
    }
    return wasm_u32x4_min(wasm_i32x4_abs(v), full);
}

static inline __attribute__((always_inline)) v128_t cells_simd_cov4(v128_t pv, v128_t av, int even_odd, v128_t scale, v128_t full, v128_t eomask, v128_t eofull, v128_t round)
{
    v128_t v = wasm_i32x4_sub(wasm_i32x4_mul(pv, scale), av);
    v128_t u = cells_simd_u(v, even_odd, full, eomask, eofull);
    return wasm_u32x4_shr(wasm_i32x4_add(wasm_i32x4_sub(wasm_i32x4_shl(u, 8), u), round), 17);
}

static inline __attribute__((always_inline)) v128_t cells_simd_t(v128_t u, v128_t round)
{
    return wasm_u32x4_shr(wasm_i32x4_add(wasm_i32x4_sub(wasm_i32x4_shl(u, 8), u), round), 17);
}

static inline __attribute__((always_inline)) void cells_dense_row_simd_core(int even_odd, int32_t *cover, int32_t *area, uint8_t *out, size_t n, size_t *first_out, size_t *last_out)
{
    v128_t zero = wasm_i32x4_splat(0);
    v128_t scale = wasm_i32x4_splat(TGS_CELLS_ONE * 2);
    v128_t full = wasm_i32x4_splat(TGS_CELLS_FULL);
    v128_t eomask = wasm_i32x4_splat(2 * TGS_CELLS_FULL - 1);
    v128_t eofull = wasm_i32x4_splat(2 * TGS_CELLS_FULL);
    v128_t round = wasm_i32x4_splat(TGS_CELLS_FULL / 2);
    int32_t acc = 0;
    size_t first = SIZE_MAX;
    size_t last = 0;
    size_t nv = n & ~(size_t)3;
    size_t nv8 = n & ~(size_t)7;
    size_t nv16 = n & ~(size_t)15;
    size_t i = 0;

    while (i < nv16) {
        v128_t c0 = wasm_v128_load(cover + i);
        v128_t c1 = wasm_v128_load(cover + i + 4);
        v128_t c2 = wasm_v128_load(cover + i + 8);
        v128_t c3 = wasm_v128_load(cover + i + 12);
        v128_t a0 = wasm_v128_load(area + i);
        v128_t a1 = wasm_v128_load(area + i + 4);
        v128_t a2 = wasm_v128_load(area + i + 8);
        v128_t a3 = wasm_v128_load(area + i + 12);
        wasm_v128_store(cover + i, zero);
        wasm_v128_store(cover + i + 4, zero);
        wasm_v128_store(cover + i + 8, zero);
        wasm_v128_store(cover + i + 12, zero);
        wasm_v128_store(area + i, zero);
        wasm_v128_store(area + i + 4, zero);
        wasm_v128_store(area + i + 8, zero);
        wasm_v128_store(area + i + 12, zero);
        v128_t p0 = c0;
        p0 = wasm_i32x4_add(p0, wasm_i32x4_shuffle(p0, zero, 4, 0, 1, 2));
        p0 = wasm_i32x4_add(p0, wasm_i32x4_shuffle(p0, zero, 4, 4, 0, 1));
        v128_t p1 = c1;
        p1 = wasm_i32x4_add(p1, wasm_i32x4_shuffle(p1, zero, 4, 0, 1, 2));
        p1 = wasm_i32x4_add(p1, wasm_i32x4_shuffle(p1, zero, 4, 4, 0, 1));
        v128_t p2 = c2;
        p2 = wasm_i32x4_add(p2, wasm_i32x4_shuffle(p2, zero, 4, 0, 1, 2));
        p2 = wasm_i32x4_add(p2, wasm_i32x4_shuffle(p2, zero, 4, 4, 0, 1));
        v128_t p3 = c3;
        p3 = wasm_i32x4_add(p3, wasm_i32x4_shuffle(p3, zero, 4, 0, 1, 2));
        p3 = wasm_i32x4_add(p3, wasm_i32x4_shuffle(p3, zero, 4, 4, 0, 1));
        int32_t s0 = wasm_i32x4_extract_lane(p0, 3);
        int32_t s1 = wasm_i32x4_extract_lane(p1, 3);
        int32_t s2 = wasm_i32x4_extract_lane(p2, 3);
        int32_t s01 = (int32_t)((uint32_t)s0 + (uint32_t)s1);
        int32_t s012 = (int32_t)((uint32_t)s01 + (uint32_t)s2);
        p1 = wasm_i32x4_add(p1, wasm_i32x4_splat(s0));
        p2 = wasm_i32x4_add(p2, wasm_i32x4_splat(s01));
        p3 = wasm_i32x4_add(p3, wasm_i32x4_splat(s012));
        v128_t av = wasm_i32x4_splat(acc);
        p0 = wasm_i32x4_add(p0, av);
        p1 = wasm_i32x4_add(p1, av);
        p2 = wasm_i32x4_add(p2, av);
        p3 = wasm_i32x4_add(p3, av);
        acc = wasm_i32x4_extract_lane(p3, 3);
        v128_t t0 = cells_simd_cov4(p0, a0, even_odd, scale, full, eomask, eofull, round);
        v128_t t1 = cells_simd_cov4(p1, a1, even_odd, scale, full, eomask, eofull, round);
        v128_t t2 = cells_simd_cov4(p2, a2, even_odd, scale, full, eomask, eofull, round);
        v128_t t3 = cells_simd_cov4(p3, a3, even_odd, scale, full, eomask, eofull, round);
        v128_t w16a = wasm_u16x8_narrow_i32x4(t0, t1);
        v128_t w16b = wasm_u16x8_narrow_i32x4(t2, t3);
        v128_t w8 = wasm_u8x16_narrow_i16x8(w16a, w16b);
        wasm_v128_store(out + i, w8);
        uint32_t m = (uint32_t)wasm_i8x16_bitmask(wasm_i8x16_ne(w8, zero));
        if (m != 0) {
            if (first == SIZE_MAX) first = i + (size_t)__builtin_ctz(m);
            last = i + 31u - (size_t)__builtin_clz(m);
        }
        i += 16;
    }

    while (i < nv8) {
        v128_t c0 = wasm_v128_load(cover + i);
        v128_t c1 = wasm_v128_load(cover + i + 4);
        v128_t a0 = wasm_v128_load(area + i);
        v128_t a1 = wasm_v128_load(area + i + 4);
        wasm_v128_store(cover + i, zero);
        wasm_v128_store(cover + i + 4, zero);
        wasm_v128_store(area + i, zero);
        wasm_v128_store(area + i + 4, zero);
        v128_t p0 = c0;
        p0 = wasm_i32x4_add(p0, wasm_i32x4_shuffle(p0, zero, 4, 0, 1, 2));
        p0 = wasm_i32x4_add(p0, wasm_i32x4_shuffle(p0, zero, 4, 4, 0, 1));
        v128_t p1 = c1;
        p1 = wasm_i32x4_add(p1, wasm_i32x4_shuffle(p1, zero, 4, 0, 1, 2));
        p1 = wasm_i32x4_add(p1, wasm_i32x4_shuffle(p1, zero, 4, 4, 0, 1));
        p1 = wasm_i32x4_add(p1, wasm_i32x4_splat(wasm_i32x4_extract_lane(p0, 3)));
        p0 = wasm_i32x4_add(p0, wasm_i32x4_splat(acc));
        p1 = wasm_i32x4_add(p1, wasm_i32x4_splat(acc));
        acc = wasm_i32x4_extract_lane(p1, 3);
        v128_t v0 = wasm_i32x4_sub(wasm_i32x4_mul(p0, scale), a0);
        v128_t v1 = wasm_i32x4_sub(wasm_i32x4_mul(p1, scale), a1);
        v128_t u0 = cells_simd_u(v0, even_odd, full, eomask, eofull);
        v128_t u1 = cells_simd_u(v1, even_odd, full, eomask, eofull);
        v128_t t0 = cells_simd_t(u0, round);
        v128_t t1 = cells_simd_t(u1, round);
        v128_t w16 = wasm_u16x8_narrow_i32x4(t0, t1);
        v128_t w8 = wasm_u8x16_narrow_i16x8(w16, w16);
        uint64_t q = (uint64_t)wasm_i64x2_extract_lane(w8, 0);
        tgs_memcpy(out + i, &q, 8);
        uint32_t m = (uint32_t)wasm_i8x16_bitmask(wasm_i8x16_ne(w8, zero)) & 0xFFu;
        if (m != 0) {
            if (first == SIZE_MAX) first = i + (size_t)__builtin_ctz(m);
            last = i + 31u - (size_t)__builtin_clz(m);
        }
        i += 8;
    }

    while (i < nv) {
        v128_t c = wasm_v128_load(cover + i);
        v128_t a = wasm_v128_load(area + i);
        wasm_v128_store(cover + i, zero);
        wasm_v128_store(area + i, zero);
        v128_t p = c;
        p = wasm_i32x4_add(p, wasm_i32x4_shuffle(p, zero, 4, 0, 1, 2));
        p = wasm_i32x4_add(p, wasm_i32x4_shuffle(p, zero, 4, 4, 0, 1));
        p = wasm_i32x4_add(p, wasm_i32x4_splat(acc));
        acc = wasm_i32x4_extract_lane(p, 3);
        v128_t v = wasm_i32x4_sub(wasm_i32x4_mul(p, scale), a);
        v128_t u = cells_simd_u(v, even_odd, full, eomask, eofull);
        v128_t t = cells_simd_t(u, round);
        v128_t w16 = wasm_u16x8_narrow_i32x4(t, t);
        v128_t w8 = wasm_u8x16_narrow_i16x8(w16, w16);
        uint32_t q = (uint32_t)wasm_i32x4_extract_lane(w8, 0);
        tgs_memcpy(out + i, &q, 4);
        uint32_t m = (uint32_t)wasm_i8x16_bitmask(wasm_i8x16_ne(w8, zero)) & 0xFu;
        if (m != 0) {
            if (first == SIZE_MAX) first = i + (size_t)__builtin_ctz(m);
            last = i + 31u - (size_t)__builtin_clz(m);
        }
        i += 4;
    }

    while (i < n) {
        int32_t c = cover[i];
        int32_t a = area[i];
        cover[i] = 0;
        area[i] = 0;
        acc = (int32_t)((uint32_t)acc + (uint32_t)c);
        int32_t d = (int32_t)((uint32_t)(acc * (TGS_CELLS_ONE * 2)) - (uint32_t)a);
        uint8_t cv = cells_coverage(even_odd != 0, d);
        out[i] = cv;
        if (cv != 0) {
            if (first == SIZE_MAX) first = i;
            last = i;
        }
        i += 1;
    }
    *first_out = first;
    *last_out = last;
}

static void cells_dense_row_simd(bool even_odd, int32_t *cover, int32_t *area, uint8_t *out, size_t n, size_t *first, size_t *last)
{
    if (even_odd) cells_dense_row_simd_core(1, cover, area, out, n, first, last);
    else cells_dense_row_simd_core(0, cover, area, out, n, first, last);
}

#endif

static void cells_dense_row(bool even_odd, int32_t *cover, int32_t *area, uint8_t *out, size_t n, size_t *first, size_t *last)
{
#if defined(__wasm_simd128__)
    if (n >= 12) {
        cells_dense_row_simd(even_odd, cover, area, out, n, first, last);
        return;
    }
#endif
    cells_dense_row_scalar(even_odd, cover, area, out, n, first, last);
}

static inline __attribute__((always_inline)) void cells_sweep_impl(TgsCellsRaster *self, bool even_odd, const int spans, const int bits_mode, const CellsSink *sink)
{
    size_t n = self->edges_len;
    if (n == 0 || self->h == 0 || self->w == 0) {
        self->edges_len = 0;
        return;
    }
    size_t min_row = SIZE_MAX;
    size_t max_row = 0;
    for (size_t i = 0; i < n; i++) {
        if (self->edges[i].start_row < min_row) min_row = self->edges[i].start_row;
        if (self->edges[i].end_row > max_row) max_row = self->edges[i].end_row;
    }
    size_t span = max_row - min_row + 1;
    size_t w = self->w;
    if (!cells_resize_zero((void **)&self->row_off, &self->row_off_len, &self->row_off_cap, sizeof(uint32_t), span + 1)) return;
    for (size_t i = 0; i <= span; i++) self->row_off[i] = 0;
    for (size_t i = 0; i < n; i++) self->row_off[self->edges[i].start_row - min_row + 1] += 1;
    for (size_t i = 1; i <= span; i++) self->row_off[i] += self->row_off[i - 1];
    if (!cells_resize_zero((void **)&self->cursor, &self->cursor_len, &self->cursor_cap, sizeof(uint32_t), span)) return;
    for (size_t i = 0; i < span; i++) self->cursor[i] = self->row_off[i];
    if (!cells_resize_zero((void **)&self->order, &self->order_len, &self->order_cap, sizeof(uint32_t), n)) return;
    for (size_t i = 0; i < n; i++) {
        size_t rel = self->edges[i].start_row - min_row;
        uint32_t pos = self->cursor[rel];
        self->order[pos] = (uint32_t)i;
        self->cursor[rel] += 1;
    }
    self->active_len = 0;
    self->dirty = true;
    for (size_t y = min_row; y <= max_row; y++) {
        double t_dep = tgs_prof_now();
        size_t rel = y - min_row;
        size_t s = self->row_off[rel];
        size_t e = self->row_off[rel + 1];
        int32_t ybase = (int32_t)((uint32_t)y << TGS_CELLS_PIX_B);
        size_t lo = SIZE_MAX;
        size_t hi = 0;
        size_t n_ended = 0;
        for (size_t ai = 0; ai < self->active_len; ai++) {
            TgsCellsActive *a = &self->active[ai];
            tgs_prof_count(TGS_PROF_FS255, 1);
            int32_t xb;
            int32_t yb;
            if (y == a->end_row) {
                n_ended += 1;
                xb = a->x1;
                yb = a->y1 - ybase;
            } else {
                int32_t sum = (int32_t)((uint32_t)a->rem + (uint32_t)a->r);
                int32_t carry = sum >= a->dy ? 1 : 0;
                a->rem = sum - carry * a->dy;
                xb = (int32_t)((uint32_t)a->xa + (uint32_t)(a->sx * (a->q + carry)));
                yb = TGS_CELLS_ONE;
            }
            cells_deposit(bits_mode, self->cover, self->area, &lo, &hi, self->bits, a->xa, 0, xb, yb, a->dir);
            a->xa = xb;
        }
        if (n_ended != 0) {
            size_t out = 0;
            for (size_t ai = 0; ai < self->active_len; ai++) {
                if (self->active[ai].end_row > y) self->active[out++] = self->active[ai];
            }
            self->active_len = out;
        }
        for (size_t k = s; k < e; k++) {
            uint32_t ei = self->order[k];
            TgsCellsEdge *ed = &self->edges[ei];
            int32_t ya = ed->y0 - ybase;
            if (ed->start_row == ed->end_row) {
                cells_deposit(bits_mode, self->cover, self->area, &lo, &hi, self->bits, ed->x0, ya, ed->x1, ed->y1 - ybase, ed->dir);
                continue;
            }
            int32_t nb = (int32_t)((ed->start_row + 1) << TGS_CELLS_PIX_B) - ed->y0;
            int32_t adx = ed->dx < 0 ? -ed->dx : ed->dx;
            int32_t num = nb * adx;
            int32_t den = ed->dy;
            int32_t qt = num / den;
            int32_t rem = num - qt * den;
            int32_t q = ed->dx < 0 ? -(qt + (rem != 0 ? 1 : 0)) : qt;
            int32_t xb = (int32_t)((uint32_t)ed->x0 + (uint32_t)q);
            cells_deposit(bits_mode, self->cover, self->area, &lo, &hi, self->bits, ed->x0, ya, xb, TGS_CELLS_ONE, ed->dir);
            if (!cells_grow((void **)&self->active, &self->active_cap, sizeof(TgsCellsActive), self->active_len + 1)) return;
            TgsCellsActive *a = &self->active[self->active_len++];
            a->xa = xb;
            a->x1 = ed->x1;
            a->rem = rem;
            a->y1 = ed->y1;
            a->dy = ed->dy;
            a->q = ed->q;
            a->r = ed->r;
            a->sx = ed->sx;
            a->dir = ed->dir;
            a->end_row = ed->end_row;
        }
        tgs_prof_add(TGS_PROF_SWE1, t_dep);
        if (lo > hi) continue;
        double t_cov = tgs_prof_now();

        if (tgs_cov_cache_skip_walk()) {
            size_t wi = lo >> 5;
            size_t wend = hi >> 5;
            if (wend > self->bits_len - 1) wend = self->bits_len - 1;
            while (wi <= wend) {
                uint32_t word = self->bits[wi];
                self->bits[wi] = 0;
                while (word != 0) {
                    size_t x = (wi << 5) | cells_ctz32(word);
                    word &= word - 1;
                    self->cover[x] = 0;
                    self->area[x] = 0;
                }
                wi += 1;
            }
            continue;
        }

        if (!bits_mode) {
            size_t hw = hi < w ? hi : w;
            size_t x_end = hw + 1 < w ? hw + 1 : w;
            size_t cnt = x_end > lo ? x_end - lo : 0;
            size_t first;
            size_t last;
            tgs_prof_count(TGS_PROF_RSRC, cnt);
            tgs_prof_count(TGS_PROF_PROW, 1);
            cells_dense_row(even_odd, self->cover + lo, self->area + lo, self->row + lo, cnt, &first, &last);
            if (first != SIZE_MAX && sink->row) sink->row(sink->user, y, lo + first, self->row + lo + first, last - first + 1);
            tgs_prof_add(TGS_PROF_SWE2, t_cov);
            continue;
        }

        size_t hw = hi < w ? hi : w;
        size_t x_end = hw + 1 < w ? hw + 1 : w;
        tgs_prof_count(TGS_PROF_RSRC, x_end > lo ? x_end - lo : 0);
        tgs_prof_count(TGS_PROF_PROW, 1);
        int32_t acc = 0;
        size_t prev = lo;

        if (!spans) {
            size_t first = SIZE_MAX;
            size_t last = 0;
            size_t wi = lo >> 5;
            size_t wend = hi >> 5;
            if (wend > self->bits_len - 1) wend = self->bits_len - 1;
            while (wi <= wend) {
                uint32_t word = self->bits[wi];
                self->bits[wi] = 0;
                while (word != 0) {
                    size_t x = (wi << 5) | cells_ctz32(word);
                    word &= word - 1;
                    int32_t c = self->cover[x];
                    int32_t a = self->area[x];
                    self->cover[x] = 0;
                    self->area[x] = 0;
                    if (x >= x_end) continue;
                    if (x > prev) {
                        uint8_t cv = cells_coverage(even_odd, acc);
                        tgs_memset(self->row + prev, cv, x - prev);
                        if (cv != 0) {
                            if (first == SIZE_MAX) first = prev;
                            if (x > last) last = x;
                        }
                    }
                    acc = (int32_t)((uint32_t)acc + (uint32_t)c * (uint32_t)(TGS_CELLS_ONE * 2));
                    uint8_t cv = cells_coverage(even_odd, (int32_t)((uint32_t)acc - (uint32_t)a));
                    self->row[x] = cv;
                    if (cv != 0) {
                        if (x < first) first = x;
                        if (x + 1 > last) last = x + 1;
                    }
                    prev = x + 1;
                }
                wi += 1;
            }
            if (prev < x_end) {
                uint8_t cv = cells_coverage(even_odd, acc);
                tgs_memset(self->row + prev, cv, x_end - prev);
                if (cv != 0) {
                    if (first == SIZE_MAX) first = prev;
                    if (x_end > last) last = x_end;
                }
            }
            if (first != SIZE_MAX && sink->row) sink->row(sink->user, y, first, self->row + first, last - first);
            tgs_prof_add(TGS_PROF_SWE2, t_cov);
            continue;
        }

        size_t cur_x = 0;
        size_t cur_len = 0;
        uint8_t cur_cv = 0;
        size_t wi = lo >> 5;
        size_t wend = hi >> 5;
        if (wend > self->bits_len - 1) wend = self->bits_len - 1;
        while (wi <= wend) {
            uint32_t word = self->bits[wi];
            self->bits[wi] = 0;
            while (word != 0) {
                size_t x = (wi << 5) | cells_ctz32(word);
                word &= word - 1;
                int32_t c = self->cover[x];
                int32_t a = self->area[x];
                self->cover[x] = 0;
                self->area[x] = 0;
                if (x >= x_end) continue;
                if (x > prev) {
                    uint8_t cv = cells_coverage(even_odd, acc);
                    if (cv != 0) {
                        if (cur_len != 0 && cv == cur_cv && cur_x + cur_len == prev) {
                            cur_len += x - prev;
                        } else {
                            if (cur_len != 0) cells_emit_span(sink, y, cur_x, cur_len, cur_cv);
                            cur_x = prev;
                            cur_len = x - prev;
                            cur_cv = cv;
                        }
                    }
                }
                acc = (int32_t)((uint32_t)acc + (uint32_t)c * (uint32_t)(TGS_CELLS_ONE * 2));
                uint8_t cv = cells_coverage(even_odd, (int32_t)((uint32_t)acc - (uint32_t)a));
                if (cv != 0) {
                    if (cur_len != 0 && cv == cur_cv && cur_x + cur_len == x) {
                        cur_len += 1;
                    } else {
                        if (cur_len != 0) cells_emit_span(sink, y, cur_x, cur_len, cur_cv);
                        cur_x = x;
                        cur_len = 1;
                        cur_cv = cv;
                    }
                } else if (cur_len != 0) {
                    cells_emit_span(sink, y, cur_x, cur_len, cur_cv);
                    cur_len = 0;
                }
                prev = x + 1;
            }
            wi += 1;
        }
        if (prev < x_end) {
            uint8_t cv = cells_coverage(even_odd, acc);
            if (cv != 0) {
                if (cur_len != 0 && cv == cur_cv && cur_x + cur_len == prev) {
                    cur_len += x_end - prev;
                } else {
                    if (cur_len != 0) cells_emit_span(sink, y, cur_x, cur_len, cur_cv);
                    cur_x = prev;
                    cur_len = x_end - prev;
                    cur_cv = cv;
                }
            }
        }
        if (cur_len != 0) cells_emit_span(sink, y, cur_x, cur_len, cur_cv);
        tgs_prof_add(TGS_PROF_SWE2, t_cov);
    }
    self->active_len = 0;
    self->edges_len = 0;
    self->dirty = false;
}

void tgs_cells_raster_sweep_rows(TgsCellsRaster *r, bool even_odd, TgsCellsRowFn f, void *user)
{
    CellsSink sink;
    sink.row = f;
    sink.span = 0;
    sink.user = user;
    cells_sweep_impl(r, even_odd, false, false, &sink);
}

void tgs_cells_raster_sweep_rows_sink(TgsCellsRaster *r, bool even_odd, const TgsCellsRowSink *sink, void *user)
{
    CellsSink s;
    s.row = sink->row;
    s.span = sink->span;
    s.user = user;
    cells_sweep_impl(r, even_odd, false, false, &s);
}

void tgs_cells_raster_sweep_rows_bits(TgsCellsRaster *r, bool even_odd, TgsCellsRowFn f, void *user)
{
    CellsSink sink;
    sink.row = f;
    sink.span = 0;
    sink.user = user;
    cells_sweep_impl(r, even_odd, false, true, &sink);
}

void tgs_cells_raster_sweep_rows_bits_sink(TgsCellsRaster *r, bool even_odd, const TgsCellsRowSink *sink, void *user)
{
    CellsSink s;
    s.row = sink->row;
    s.span = sink->span;
    s.user = user;
    cells_sweep_impl(r, even_odd, false, true, &s);
}

void tgs_cells_raster_sweep_spans(TgsCellsRaster *r, bool even_odd, TgsCellsSpanFn f, void *user)
{
    CellsSink sink;
    sink.row = 0;
    sink.span = f;
    sink.user = 0;
    sink.span_user = user;
    cells_sweep_impl(r, even_odd, true, true, &sink);
}
