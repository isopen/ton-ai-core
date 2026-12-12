#ifndef TGS_COV_CACHE_H
#define TGS_COV_CACHE_H

#include "tgs.h"
#include "tgs_prof.h"

#define TGS_COV_CACHE_BUDGET ((size_t)3 << 20)
#define TGS_COV_CACHE_ENTRY_MAX ((size_t)256 << 10)
#define TGS_COV_CACHE_SPAN_CAPTURE_MAX (TGS_COV_CACHE_ENTRY_MAX / 8)

typedef struct {
    uint64_t hi;
    uint64_t lo;
} TgsCovCacheKey;

uint64_t tgs_cov_cache_pack_span(size_t y, size_t x0, size_t len, uint8_t cov);
void tgs_cov_cache_unpack_span(uint64_t s, size_t *y, size_t *x0, size_t *len, uint8_t *cov);

typedef struct {
    uint64_t h1;
    uint64_t h2;
} TgsCovCacheHasher128;

static inline void tgs_cov_cache_hasher128_init(TgsCovCacheHasher128 *h)
{
    h->h1 = 0xcbf29ce484222325ull;
    h->h2 = 0x9e3779b97f4a7c15ull;
}

static inline void tgs_cov_cache_hasher128_mix_u64(TgsCovCacheHasher128 *h, uint64_t b)
{
    h->h1 = (h->h1 ^ b) * 0x100000001b3ull;
    h->h2 = (h->h2 ^ ((b << 32) | (b >> 32))) * 0xff51afd7ed558ccdull;
}

static inline void tgs_cov_cache_hasher128_mix(TgsCovCacheHasher128 *h, uint32_t w)
{
    tgs_cov_cache_hasher128_mix_u64(h, (uint64_t)w);
}

static inline void tgs_cov_cache_hasher128_mix_f64(TgsCovCacheHasher128 *h, double v)
{
    union {
        double d;
        uint64_t u;
    } bits;
    bits.d = v;
    tgs_cov_cache_hasher128_mix_u64(h, bits.u);
}

static inline TgsCovCacheKey tgs_cov_cache_hasher128_finish(const TgsCovCacheHasher128 *h)
{
    TgsCovCacheKey key;
    key.hi = h->h1;
    key.lo = h->h2;
    return key;
}

typedef enum {
    TGS_COV_CACHE_PLANE_COV = 0,
    TGS_COV_CACHE_PLANE_SPANS = 1
} TgsCovCachePlaneKind;

typedef struct {
    uint32_t y;
    uint32_t x0;
    uint32_t len;
} TgsCovCacheRow;

typedef struct {
    TgsCovCacheRow *rows;
    size_t rows_len;
    size_t rows_cap;
    TgsCovCachePlaneKind plane_kind;
    uint8_t *cov;
    uint64_t *spans;
    size_t data_len;
    size_t data_cap;
} TgsCovCacheEntry;

void tgs_cov_cache_entry_init(TgsCovCacheEntry *entry);
void tgs_cov_cache_entry_free(TgsCovCacheEntry *entry);
size_t tgs_cov_cache_entry_size(const TgsCovCacheEntry *entry);
bool tgs_cov_cache_entry_rows_push(TgsCovCacheEntry *entry, uint32_t y, uint32_t x0, uint32_t len);
bool tgs_cov_cache_entry_set_spans(TgsCovCacheEntry *entry, uint64_t *spans, size_t len, size_t cap);
bool tgs_cov_cache_entry_set_cov(TgsCovCacheEntry *entry, uint8_t *cov, size_t len, size_t cap);

bool tgs_cov_cache_spans_fragmented(const uint64_t *spans, size_t spans_len, size_t px_total);
bool tgs_cov_cache_spans_to_cov_entry(const uint64_t *spans, size_t spans_len, TgsCovCacheEntry *out);
void tgs_cov_cache_plane_stats(const uint64_t *spans, size_t spans_len, size_t *nrows, size_t *nbytes);

typedef void (*TgsCovCacheHitFn)(void *user, const TgsCovCacheEntry *entry);

bool tgs_cov_cache_hit(TgsCovCacheKey key, TgsCovCacheHitFn f, void *user);
void tgs_cov_cache_insert(TgsCovCacheKey key, TgsCovCacheEntry entry);
void tgs_cov_cache_frame_tick(size_t w, size_t h);
bool tgs_cov_cache_capture_enabled(void);
void tgs_cov_cache_capture_off(bool v);
void tgs_cov_cache_cache_all_off(bool v);
void tgs_cov_cache_seed_commit(void);
void tgs_cov_cache_note_new_instance(void);
void tgs_cov_cache_probe_reset(void);
size_t tgs_cov_cache_stats_string(char *out, size_t cap);

void tgs_cov_cache_set_skip_one(uint32_t v);
void tgs_cov_cache_set_only_one(uint32_t v);
uint32_t tgs_cov_cache_cur_draw_index(void);
bool tgs_cov_cache_skip_one_now(void);
bool tgs_cov_cache_skip_draw(void);
void tgs_cov_cache_set_skip_draw(bool v);
bool tgs_cov_cache_skip_sink(void);
void tgs_cov_cache_set_skip_sink(bool v);
bool tgs_cov_cache_skip_walk(void);
void tgs_cov_cache_set_skip_walk(bool v);
bool tgs_cov_cache_skip_mark(void);
void tgs_cov_cache_set_skip_mark(bool v);
bool tgs_cov_cache_skip_fresh(void);
void tgs_cov_cache_set_skip_fresh(bool v);
bool tgs_cov_cache_skip_raster(void);
void tgs_cov_cache_set_skip_raster(bool v);
bool tgs_cov_cache_skip_paint(void);
void tgs_cov_cache_set_skip_paint(bool v);

bool tgs_cov_cache_seen_recent(TgsCovCacheKey key);
bool tgs_cov_cache_seen_cur(TgsCovCacheKey key);
void tgs_cov_cache_seen_note(TgsCovCacheKey key);

typedef struct {
    uint64_t *ptr;
    size_t len;
    size_t cap;
} TgsCovCacheSpanBuf;

typedef struct {
    float *ptr;
    size_t len;
    size_t cap;
} TgsCovCacheCovBuf;

TgsCovCacheSpanBuf tgs_cov_cache_take_span_buf(void);
void tgs_cov_cache_stow_span_buf(TgsCovCacheSpanBuf buf);
TgsCovCacheCovBuf tgs_cov_cache_take_cov_buf(void);
void tgs_cov_cache_stow_cov_buf(TgsCovCacheCovBuf buf);

typedef struct TgsCovCachePlane TgsCovCachePlane;

TgsCovCachePlane *tgs_cov_cache_plane_new(size_t len);
TgsCovCachePlane *tgs_cov_cache_plane_retain(TgsCovCachePlane *plane);
void tgs_cov_cache_plane_release(TgsCovCachePlane *plane);
uint8_t *tgs_cov_cache_plane_data(TgsCovCachePlane *plane);
size_t tgs_cov_cache_plane_len(const TgsCovCachePlane *plane);

TgsCovCachePlane *tgs_cov_cache_mask_plane_hit(TgsCovCacheKey key);
void tgs_cov_cache_mask_plane_insert(TgsCovCacheKey key, TgsCovCachePlane *plane);

#endif
