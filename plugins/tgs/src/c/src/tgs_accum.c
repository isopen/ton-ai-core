#include "tgs_accum.h"

#define TGS_ACCUM_ROW_EMPTY_X UINT32_MAX
#define TGS_ACCUM_MAX_RETAINED_BYTES (4u << 20)

struct TgsAccum {
    size_t w;
    size_t h;
    float *acc;
    size_t acc_len;
    size_t acc_cap;
    uint32_t *rows;
    size_t rows_len;
    size_t rows_cap;
    size_t min_y;
    size_t max_y;
    uint8_t *cov;
    size_t cov_len;
    size_t cov_cap;
    uint8_t *ones;
    size_t ones_len;
    size_t ones_cap;
    uint32_t *wcnt;
    size_t wcnt_len;
    size_t wcnt_cap;
};

static TgsAccum g_accum = {0};
static uint32_t g_sparse_k = 2;

static bool grow_f32(float **ptr, size_t *cap, size_t need)
{
    if (*cap >= need) return true;
    size_t next = *cap ? *cap : 64;
    while (next < need) next *= 2;
    float *mem = (float *)tgs_realloc_sized(*ptr, *cap * sizeof(float), next * sizeof(float));
    if (!mem) return false;
    tgs_memset(mem + *cap, 0, (next - *cap) * sizeof(float));
    *ptr = mem;
    *cap = next;
    return true;
}

static bool grow_u32(uint32_t **ptr, size_t *cap, size_t need)
{
    if (*cap >= need) return true;
    size_t next = *cap ? *cap : 64;
    while (next < need) next *= 2;
    uint32_t *mem = (uint32_t *)tgs_realloc_sized(*ptr, *cap * sizeof(uint32_t), next * sizeof(uint32_t));
    if (!mem) return false;
    tgs_memset(mem, 0, (next - *cap) * sizeof(uint32_t));
    *ptr = mem;
    *cap = next;
    return true;
}

static bool grow_u8(uint8_t **ptr, size_t *cap, size_t need, uint8_t fill)
{
    if (*cap >= need) return true;
    size_t next = *cap ? *cap : 64;
    while (next < need) next *= 2;
    uint8_t *mem = (uint8_t *)tgs_realloc_sized(*ptr, *cap, next);
    if (!mem) return false;
    tgs_memset(mem + *cap, fill, next - *cap);
    *ptr = mem;
    *cap = next;
    return true;
}

static void drop_pool(TgsAccum *r)
{
    if (r->acc) tgs_free(r->acc, r->acc_cap * sizeof(float));
    if (r->rows) tgs_free(r->rows, r->rows_cap * sizeof(uint32_t));
    if (r->cov) tgs_free(r->cov, r->cov_cap);
    if (r->ones) tgs_free(r->ones, r->ones_cap);
    if (r->wcnt) tgs_free(r->wcnt, r->wcnt_cap * sizeof(uint32_t));
    *r = (TgsAccum){0};
}

static bool ensure(TgsAccum *r, size_t w, size_t h)
{
    size_t need = (w + 1) * h + 1;
    if (!grow_f32(&r->acc, &r->acc_cap, need)) return false;
    if (need > r->acc_len) {
        tgs_memset(r->acc + r->acc_len, 0, (need - r->acc_len) * sizeof(float));
        r->acc_len = need;
    }
    if (r->rows_len < h) {
        if (!grow_u32(&r->rows, &r->rows_cap, h * 2)) return false;
        for (size_t i = r->rows_len; i < h; i++) {
            r->rows[i * 2] = TGS_ACCUM_ROW_EMPTY_X;
            r->rows[i * 2 + 1] = 0;
        }
        r->rows_len = h;
    }
    if (!grow_u8(&r->cov, &r->cov_cap, w, 0)) return false;
    if (r->cov_len < w) r->cov_len = w;
    if (!grow_u32(&r->wcnt, &r->wcnt_cap, h)) return false;
    if (r->wcnt_len < h) r->wcnt_len = h;
    r->w = w;
    r->h = h;
    r->min_y = SIZE_MAX;
    r->max_y = 0;
    return true;
}

static void draw_line(TgsAccum *r, float x0f, float y0f, float x1f, float y1f)
{
    if (!(x0f == x0f && y0f == y0f && x1f == x1f && y1f == y1f)) return;
    float dy_abs = y0f - y1f;
    if (dy_abs < 0) dy_abs = -dy_abs;
    if (dy_abs <= 1e-9f) return;
    float dir, p0x, p0y, p1x, p1y;
    if (y0f < y1f) {
        dir = 1.0f;
        p0x = x0f;
        p0y = y0f;
        p1x = x1f;
        p1y = y1f;
    } else {
        dir = -1.0f;
        p0x = x1f;
        p0y = y1f;
        p1x = x0f;
        p1y = y0f;
    }
    float dxdy = (p1x - p0x) / (p1y - p0y);
    float x = p0x;
    size_t y_start = p0y > 0.0f ? (size_t)p0y : 0;
    float y_end_f = p1y < (float)r->h ? p1y : (float)r->h;
    if (y_end_f < 0.0f) y_end_f = 0.0f;
    size_t y_end = (size_t)y_end_f;
    if ((float)y_end < y_end_f) y_end++;
    if (p0y < 0.0f) x -= p0y * dxdy;
    if (y_start < r->min_y) r->min_y = y_start;
    size_t capped = y_end < r->h - 1 ? y_end : (r->h ? r->h - 1 : 0);
    if (capped > r->max_y) r->max_y = capped;
    float wmax = (float)r->w;
    size_t stride = r->w + 1;
    size_t last_x = r->w;
    size_t y_limit = y_end < r->h ? y_end : r->h;
    for (size_t y = y_start; y < y_limit; y++) {
        size_t linestart = y * stride;
        float yf = (float)y;
        float dy = (yf + 1.0f < p1y ? yf + 1.0f : p1y) - (yf > p0y ? yf : p0y);
        if (dy <= 0.0f) continue;
        float xnext = x + dxdy * dy;
        float d = dy * dir;
        float a = x < xnext ? x : xnext;
        float b = x < xnext ? xnext : x;
        a = a < 0.0f ? 0.0f : a > wmax ? wmax : a;
        b = b < 0.0f ? 0.0f : b > wmax ? wmax : b;
        float x0floor = (float)(size_t)a;
        size_t x0i = (size_t)x0floor;
        float x1ceil = (float)(size_t)b;
        if ((float)(size_t)b < b) x1ceil += 1.0f;
        size_t x1i = (size_t)x1ceil;
        if (y < r->rows_len) {
            uint32_t *slot = &r->rows[y * 2];
            if ((uint32_t)x0i < slot[0]) slot[0] = (uint32_t)x0i;
            if ((uint32_t)x1i > slot[1]) slot[1] = (uint32_t)x1i;
        }
        if (y < r->wcnt_len) {
            r->wcnt[y] += (uint32_t)(x1i > x0i ? x1i - x0i : 0);
        }
        float *row = linestart + stride + 1 <= r->acc_len ? r->acc + linestart : 0;
        if (!row) {
            x = xnext;
            continue;
        }
        if (x1i <= x0i + 1) {
            float xmf = 0.5f * (x + xnext) - x0floor;
            xmf = xmf < 0.0f ? 0.0f : xmf > 1.0f ? 1.0f : xmf;
            row[x0i] += d - d * xmf;
            if (x0i + 1 <= last_x) row[x0i + 1] += d * xmf;
        } else {
            float s = 1.0f / (b - a);
            float x0f = a - x0floor;
            float a0 = 0.5f * s * (1.0f - x0f) * (1.0f - x0f);
            float x1f = b - x1ceil + 1.0f;
            float am = 0.5f * s * x1f * x1f;
            row[x0i] += d * a0;
            if (x1i == x0i + 2) {
                row[x0i + 1] += d * (1.0f - a0 - am);
            } else {
                float a1 = s * (1.5f - x0f);
                row[x0i + 1] += d * (a1 - a0);
                float ds = d * s;
                for (size_t i = x0i + 2; i < x1i - 1; i++) row[i] += ds;
                float a2 = a1 + (float)(x1i - x0i - 3) * s;
                row[x1i - 1] += d * (1.0f - a2 - am);
            }
            row[x1i] += d * am;
        }
        x = xnext;
    }
}

void tgs_accum_set_sparse_k(uint32_t v)
{
    g_sparse_k = v;
}

void tgs_accum_with(size_t w, size_t h, TgsAccumBody body, void *user)
{
    TgsAccum *r = &g_accum;
    size_t retained = r->acc_cap * sizeof(float) + r->cov_cap;
    if (retained > TGS_ACCUM_MAX_RETAINED_BYTES) drop_pool(r);
    if (!ensure(r, w, h)) return;
    body(r, user);
}

void tgs_accum_fill_contours(TgsAccum *acc, const double *pts, size_t count)
{
    if (count < 2) return;
    for (size_t i = 0; i + 1 < count; i++) {
        draw_line(acc, (float)pts[i * 2], (float)pts[i * 2 + 1], (float)pts[i * 2 + 2], (float)pts[i * 2 + 3]);
    }
    draw_line(acc, (float)pts[(count - 1) * 2], (float)pts[(count - 1) * 2 + 1], (float)pts[0], (float)pts[1]);
}

static uint8_t coverage_of(bool even_odd, float sum)
{
    float c;
    if (even_odd) {
        float m = sum - 2.0f * (float)(int)(sum / 2.0f);
        if (m < 0.0f) m += 2.0f;
        c = m > 1.0f ? 2.0f - m : m;
    } else {
        c = sum < 0.0f ? -sum : sum;
        if (c > 1.0f) c = 1.0f;
    }
    return (uint8_t)(c * 255.0f + 0.5f);
}

void tgs_accum_sweep(TgsAccum *acc, bool even_odd, TgsAccumSink sink, void *user)
{
    if (acc->min_y > acc->max_y) return;
    size_t stride = acc->w + 1;
    uint32_t sparse_k = g_sparse_k;
    uint8_t *cov = acc->cov;
    uint8_t *ones = acc->ones;
    size_t y_last = acc->max_y < acc->h - 1 ? acc->max_y : (acc->h ? acc->h - 1 : 0);
    for (size_t y = acc->min_y; y <= y_last; y++) {
        if (y >= acc->rows_len) continue;
        uint32_t rx0 = acc->rows[y * 2];
        uint32_t rx1 = acc->rows[y * 2 + 1];
        if (rx0 == TGS_ACCUM_ROW_EMPTY_X) continue;
        size_t x0 = (size_t)rx0 < acc->w - 1 ? (size_t)rx0 : (acc->w ? acc->w - 1 : 0);
        size_t x1 = (size_t)rx1 + 1 < acc->w ? (size_t)rx1 + 1 : acc->w;
        if (x1 <= x0) continue;
        size_t clear_x1 = (size_t)rx1 + 2 < stride ? (size_t)rx1 + 2 : stride;
        size_t lo = y * stride + x0;
        size_t hi = y * stride + clear_x1 < acc->acc_len ? y * stride + clear_x1 : acc->acc_len;
        if (lo >= hi) continue;
        float *acc_row = acc->acc + lo;
        size_t acc_row_len = hi - lo;
        size_t row_len = x1 - x0 < acc_row_len ? x1 - x0 : acc_row_len;
        float *spill = acc_row + row_len;
        size_t spill_len = acc_row_len - row_len;
        if (row_len > acc->cov_len) {
            for (size_t i = 0; i < acc_row_len; i++) acc_row[i] = 0.0f;
            acc->rows[y * 2] = TGS_ACCUM_ROW_EMPTY_X;
            continue;
        }
        uint32_t written = y < acc->wcnt_len ? acc->wcnt[y] : 0;
        bool sparse_row = sparse_k > 0 && written * sparse_k < row_len;
        if (y < acc->wcnt_len) acc->wcnt[y] = 0;
        if (!sparse_row) {
            float sum = 0.0f;
            for (size_t i = 0; i < row_len; i++) {
                float delta = acc_row[i];
                acc_row[i] = 0.0f;
                sum += delta;
                cov[i] = coverage_of(even_odd, sum);
            }
            for (size_t i = 0; i < spill_len; i++) spill[i] = 0.0f;
            sink(user, y, x0, cov, row_len);
            acc->rows[y * 2] = TGS_ACCUM_ROW_EMPTY_X;
            continue;
        }
        if (acc->ones_len < row_len) {
            if (!grow_u8(&acc->ones, &acc->ones_cap, row_len, 255)) continue;
            acc->ones_len = row_len;
            ones = acc->ones;
        }
        float sum = 0.0f;
        size_t i = 0;
        size_t run_start = 0;
        while (i < row_len) {
            bool zero4 = false;
            if (i + 4 <= row_len) {
                uint64_t v0, v1;
                tgs_memcpy(&v0, acc_row + i, 8);
                tgs_memcpy(&v1, acc_row + i + 4, 8);
                zero4 = v0 == 0 && v1 == 0;
            }
            if (zero4) {
                if (i > run_start) sink(user, y, x0 + run_start, cov, i - run_start);
                size_t g0 = i;
                while (i + 4 <= row_len) {
                    uint64_t v0, v1;
                    tgs_memcpy(&v0, acc_row + i, 8);
                    tgs_memcpy(&v1, acc_row + i + 4, 8);
                    if (v0 != 0 || v1 != 0) break;
                    i += 4;
                }
                while (i < row_len && acc_row[i] == 0.0f) i++;
                size_t glen = i - g0;
                uint8_t c = coverage_of(even_odd, sum);
                if (c == 255) {
                    sink(user, y, x0 + g0, ones, glen);
                } else if (c != 0) {
                    for (size_t k = 0; k < glen; k++) cov[k] = c;
                    sink(user, y, x0 + g0, cov, glen);
                }
                run_start = i;
                continue;
            }
            size_t end = i + 4 < row_len ? i + 4 : row_len;
            while (i < end) {
                float delta = acc_row[i];
                acc_row[i] = 0.0f;
                sum += delta;
                cov[i - run_start] = coverage_of(even_odd, sum);
                i++;
            }
        }
        if (i > run_start) sink(user, y, x0 + run_start, cov, i - run_start);
        for (size_t k = 0; k < spill_len; k++) spill[k] = 0.0f;
        acc->rows[y * 2] = TGS_ACCUM_ROW_EMPTY_X;
    }
    acc->min_y = SIZE_MAX;
    acc->max_y = 0;
}
