#include "tgs_cov_cache.h"

#define TGS_COV_CACHE_FREEZE_ROTATIONS 2u
#define TGS_COV_CACHE_FREEZE_ERA_FRAMES 180u
#define TGS_COV_CACHE_SEED_BUDGET ((size_t)32 << 20)
#define TGS_COV_CACHE_SEEN_WORDS 128u
#define TGS_COV_CACHE_MASK_PLANE_MAX 3u

static uint64_t cov_avalanche(uint64_t value)
{
    value ^= value >> 33;
    value *= 0xff51afd7ed558ccdull;
    value ^= value >> 33;
    value *= 0xc4ceb9fe1a85ec53ull;
    return value ^ (value >> 33);
}

static bool key_eq(TgsCovCacheKey a, TgsCovCacheKey b)
{
    return a.hi == b.hi && a.lo == b.lo;
}

static uint64_t key_hash(TgsCovCacheKey key)
{
    return cov_avalanche(key.lo ^ key.hi);
}

uint64_t tgs_cov_cache_pack_span(size_t y, size_t x0, size_t len, uint8_t cov)
{
    return ((uint64_t)y << 44) | ((uint64_t)x0 << 24) | ((uint64_t)len << 8) | (uint64_t)cov;
}

void tgs_cov_cache_unpack_span(uint64_t s, size_t *y, size_t *x0, size_t *len, uint8_t *cov)
{
    if (y) *y = (size_t)(s >> 44);
    if (x0) *x0 = (size_t)((s >> 24) & 0xfffff);
    if (len) *len = (size_t)((s >> 8) & 0xffff);
    if (cov) *cov = (uint8_t)(s & 0xff);
}



void tgs_cov_cache_entry_init(TgsCovCacheEntry *entry)
{
    *entry = (TgsCovCacheEntry){0};
    entry->plane_kind = TGS_COV_CACHE_PLANE_COV;
}

static bool grow_array(void **ptr, size_t *cap, size_t elem, size_t need)
{
    if (*cap >= need) return true;
    size_t next = *cap ? *cap * 2 : (elem == 1 ? 8 : 4);
    if (next < need) next = need;
    void *mem = tgs_realloc_sized(*ptr, *cap * elem, next * elem);
    if (!mem) return false;
    *ptr = mem;
    *cap = next;
    return true;
}

static bool reserve_exact_array(void **ptr, size_t *cap, size_t elem, size_t need)
{
    if (*cap >= need) return true;
    void *mem = tgs_realloc_sized(*ptr, *cap * elem, need * elem);
    if (!mem) return false;
    *ptr = mem;
    *cap = need;
    return true;
}

void tgs_cov_cache_entry_free(TgsCovCacheEntry *entry)
{
    if (entry->rows) tgs_free(entry->rows, entry->rows_cap * sizeof(TgsCovCacheRow));
    if (entry->plane_kind == TGS_COV_CACHE_PLANE_COV) {
        if (entry->cov) tgs_free(entry->cov, entry->data_cap);
    } else if (entry->spans) {
        tgs_free(entry->spans, entry->data_cap * sizeof(uint64_t));
    }
    *entry = (TgsCovCacheEntry){0};
}

size_t tgs_cov_cache_entry_size(const TgsCovCacheEntry *entry)
{
    size_t data = entry->data_cap * (entry->plane_kind == TGS_COV_CACHE_PLANE_COV ? 1 : 8);
    return data + entry->rows_cap * sizeof(TgsCovCacheRow) + 64;
}

bool tgs_cov_cache_entry_rows_push(TgsCovCacheEntry *entry, uint32_t y, uint32_t x0, uint32_t len)
{
    if (!grow_array((void **)&entry->rows, &entry->rows_cap, sizeof(TgsCovCacheRow), entry->rows_len + 1)) return false;
    entry->rows[entry->rows_len].y = y;
    entry->rows[entry->rows_len].x0 = x0;
    entry->rows[entry->rows_len].len = len;
    entry->rows_len++;
    return true;
}

bool tgs_cov_cache_entry_set_spans(TgsCovCacheEntry *entry, uint64_t *spans, size_t len, size_t cap)
{
    if (cap < len) return false;
    if (entry->plane_kind == TGS_COV_CACHE_PLANE_COV) {
        if (entry->cov) tgs_free(entry->cov, entry->data_cap);
    } else if (entry->spans) {
        tgs_free(entry->spans, entry->data_cap * sizeof(uint64_t));
    }
    entry->plane_kind = TGS_COV_CACHE_PLANE_SPANS;
    entry->cov = 0;
    entry->spans = spans;
    entry->data_len = len;
    entry->data_cap = cap;
    return true;
}

bool tgs_cov_cache_entry_set_cov(TgsCovCacheEntry *entry, uint8_t *cov, size_t len, size_t cap)
{
    if (cap < len) return false;
    if (entry->plane_kind == TGS_COV_CACHE_PLANE_COV) {
        if (entry->cov) tgs_free(entry->cov, entry->data_cap);
    } else if (entry->spans) {
        tgs_free(entry->spans, entry->data_cap * sizeof(uint64_t));
    }
    entry->plane_kind = TGS_COV_CACHE_PLANE_COV;
    entry->spans = 0;
    entry->cov = cov;
    entry->data_len = len;
    entry->data_cap = cap;
    return true;
}

static void entry_shrink_to_fit(TgsCovCacheEntry *entry)
{
    if (entry->rows && entry->rows_cap > entry->rows_len) {
        TgsCovCacheRow *mem = (TgsCovCacheRow *)tgs_realloc_sized(entry->rows, entry->rows_cap * sizeof(TgsCovCacheRow), entry->rows_len * sizeof(TgsCovCacheRow));
        if (mem) {
            entry->rows = mem;
            entry->rows_cap = entry->rows_len;
        }
    }
    if (entry->data_cap > entry->data_len) {
        if (entry->plane_kind == TGS_COV_CACHE_PLANE_COV) {
            uint8_t *mem = (uint8_t *)tgs_realloc_sized(entry->cov, entry->data_cap, entry->data_len);
            if (mem) {
                entry->cov = mem;
                entry->data_cap = entry->data_len;
            }
        } else {
            uint64_t *mem = (uint64_t *)tgs_realloc_sized(entry->spans, entry->data_cap * sizeof(uint64_t), entry->data_len * sizeof(uint64_t));
            if (mem) {
                entry->spans = mem;
                entry->data_cap = entry->data_len;
            }
        }
    }
}

bool tgs_cov_cache_spans_fragmented(const uint64_t *spans, size_t spans_len, size_t px_total)
{
    return spans_len * 4 > px_total;
}

void tgs_cov_cache_plane_stats(const uint64_t *spans, size_t spans_len, size_t *nrows, size_t *nbytes)
{
    size_t rows = 0;
    size_t bytes = 0;
    size_t i = 0;
    while (i < spans_len) {
        size_t y, x0, len0;
        tgs_cov_cache_unpack_span(spans[i], &y, &x0, &len0, 0);
        size_t x_end = x0 + len0;
        size_t j = i + 1;
        while (j < spans_len) {
            size_t yy, xx, ll;
            tgs_cov_cache_unpack_span(spans[j], &yy, &xx, &ll, 0);
            if (yy != y || xx < x_end) break;
            x_end = xx + ll;
            j++;
        }
        rows++;
        bytes += x_end - x0;
        i = j;
    }
    if (nrows) *nrows = rows;
    if (nbytes) *nbytes = bytes;
}

static bool entry_data_resize(TgsCovCacheEntry *entry, size_t need, uint8_t fill)
{
    if (entry->plane_kind != TGS_COV_CACHE_PLANE_COV) return false;
    if (!grow_array((void **)&entry->cov, &entry->data_cap, 1, need)) return false;
    if (need > entry->data_len) {
        tgs_memset(entry->cov + entry->data_len, fill, need - entry->data_len);
        entry->data_len = need;
    }
    return true;
}

bool tgs_cov_cache_spans_to_cov_entry(const uint64_t *spans, size_t spans_len, TgsCovCacheEntry *out)
{
    tgs_cov_cache_entry_init(out);
    if (spans_len >= 64) {
        size_t nrows = 0;
        size_t nbytes = 0;
        size_t i = 0;
        while (i < spans_len) {
            size_t y, x0, len0;
            tgs_cov_cache_unpack_span(spans[i], &y, &x0, &len0, 0);
            size_t x_end = x0 + len0;
            size_t j = i + 1;
            while (j < spans_len) {
                size_t yy, xx, ll;
                tgs_cov_cache_unpack_span(spans[j], &yy, &xx, &ll, 0);
                if (yy != y || xx < x_end) break;
                x_end = xx + ll;
                j++;
            }
            nrows++;
            nbytes += x_end - x0;
            i = j;
        }
        if (!reserve_exact_array((void **)&out->rows, &out->rows_cap, sizeof(TgsCovCacheRow), nrows)) {
            tgs_cov_cache_entry_free(out);
            return false;
        }
        if (!reserve_exact_array((void **)&out->cov, &out->data_cap, 1, nbytes)) {
            tgs_cov_cache_entry_free(out);
            return false;
        }
    }
    size_t i = 0;
    while (i < spans_len) {
        size_t y, x0, len0;
        tgs_cov_cache_unpack_span(spans[i], &y, &x0, &len0, 0);
        size_t j = i + 1;
        size_t x_end = x0 + len0;
        while (j < spans_len) {
            size_t yy, xx, ll;
            tgs_cov_cache_unpack_span(spans[j], &yy, &xx, &ll, 0);
            if (yy != y || xx < x_end) break;
            x_end = xx + ll;
            j++;
        }
        if (!tgs_cov_cache_entry_rows_push(out, (uint32_t)y, (uint32_t)x0, (uint32_t)(x_end - x0))) {
            tgs_cov_cache_entry_free(out);
            return false;
        }
        size_t base = out->data_len;
        if (!entry_data_resize(out, base + (x_end - x0), 0)) {
            tgs_cov_cache_entry_free(out);
            return false;
        }
        for (size_t k = i; k < j; k++) {
            size_t xx, ll;
            uint8_t cv;
            tgs_cov_cache_unpack_span(spans[k], 0, &xx, &ll, &cv);
            size_t lo = base + (xx - x0);
            if (lo + ll <= out->data_len) tgs_memset(out->cov + lo, cv, ll);
        }
        i = j;
    }
    return true;
}

typedef struct {
    TgsCovCacheKey key;
    TgsCovCacheEntry entry;
    bool used;
} CovSlot;

typedef struct {
    CovSlot *slots;
    size_t cap;
    size_t len;
} CovMap;

static bool cov_map_rehash(CovMap *map, size_t next_cap)
{
    CovSlot *next = (CovSlot *)tgs_malloc(next_cap * sizeof(CovSlot));
    if (!next) return false;
    tgs_memset(next, 0, next_cap * sizeof(CovSlot));
    for (size_t i = 0; i < map->cap; i++) {
        CovSlot *slot = &map->slots[i];
        if (!slot->used) continue;
        size_t j = (size_t)key_hash(slot->key) & (next_cap - 1);
        while (next[j].used) j = (j + 1) & (next_cap - 1);
        next[j] = *slot;
    }
    if (map->slots) tgs_free(map->slots, map->cap * sizeof(CovSlot));
    map->slots = next;
    map->cap = next_cap;
    return true;
}

static bool cov_map_reserve(CovMap *map, size_t min_slots)
{
    size_t next = map->cap ? map->cap : 8;
    while (next < min_slots) next *= 2;
    if (next <= map->cap) return true;
    return cov_map_rehash(map, next);
}

static TgsCovCacheEntry *cov_map_get(CovMap *map, TgsCovCacheKey key)
{
    if (map->cap == 0) return 0;
    size_t i = (size_t)key_hash(key) & (map->cap - 1);
    for (;;) {
        CovSlot *slot = &map->slots[i];
        if (!slot->used) return 0;
        if (key_eq(slot->key, key)) return &slot->entry;
        i = (i + 1) & (map->cap - 1);
    }
}

static bool cov_map_contains(CovMap *map, TgsCovCacheKey key)
{
    return cov_map_get(map, key) != 0;
}

static void cov_map_clear(CovMap *map)
{
    for (size_t i = 0; i < map->cap; i++) {
        if (map->slots[i].used) tgs_cov_cache_entry_free(&map->slots[i].entry);
    }
    if (map->slots) tgs_memset(map->slots, 0, map->cap * sizeof(CovSlot));
    map->len = 0;
}

static void cov_map_free(CovMap *map)
{
    cov_map_clear(map);
    if (map->slots) tgs_free(map->slots, map->cap * sizeof(CovSlot));
    map->slots = 0;
    map->cap = 0;
    map->len = 0;
}

static bool cov_map_insert(CovMap *map, TgsCovCacheKey key, TgsCovCacheEntry entry)
{
    if (map->cap == 0 || (map->len + 1) * 4 > map->cap * 3) {
        size_t next = map->cap ? map->cap * 2 : 8;
        if (!cov_map_rehash(map, next)) return false;
    }
    size_t i = (size_t)key_hash(key) & (map->cap - 1);
    for (;;) {
        CovSlot *slot = &map->slots[i];
        if (!slot->used) {
            slot->used = true;
            slot->key = key;
            slot->entry = entry;
            map->len++;
            return true;
        }
        if (key_eq(slot->key, key)) {
            tgs_cov_cache_entry_free(&slot->entry);
            slot->entry = entry;
            return true;
        }
        i = (i + 1) & (map->cap - 1);
    }
}

typedef struct {
    size_t budget;
    bool shrink_entries;
    CovMap young;
    CovMap old;
    size_t young_bytes;
    uint32_t hits;
    uint32_t inserts;
    uint32_t rotations;
    bool frozen;
    uint32_t era_frames;
    uint32_t era_hits;
} CovCache;

static CovCache g_cov;
static CovMap g_seed;
static size_t g_seed_bytes;

static bool g_capture_off;
static bool g_cov_off;
static bool g_skip_draw;
static bool g_skip_sink;
static bool g_skip_walk;
static bool g_skip_mark;
static bool g_skip_fresh;
static bool g_skip_raster;
static bool g_skip_paint;
static uint32_t g_skip_one = UINT32_MAX;
static uint32_t g_only_one = UINT32_MAX;
static uint32_t g_cur_draw;

typedef struct {
    uint64_t prev[TGS_COV_CACHE_SEEN_WORDS];
    uint64_t prev2[TGS_COV_CACHE_SEEN_WORDS];
    uint64_t cur[TGS_COV_CACHE_SEEN_WORDS];
} SeenBits;

static SeenBits g_seen;

static void seen_slot(TgsCovCacheKey key, size_t *w, uint64_t *b)
{
    uint64_t h = cov_avalanche(key.lo ^ key.hi);
    size_t idx = (size_t)h & (TGS_COV_CACHE_SEEN_WORDS * 64 - 1);
    *w = idx >> 6;
    *b = (uint64_t)1 << (idx & 63);
}

bool tgs_cov_cache_seen_recent(TgsCovCacheKey key)
{
    size_t w;
    uint64_t b;
    seen_slot(key, &w, &b);
    return ((g_seen.prev[w] | g_seen.prev2[w]) & b) != 0;
}

bool tgs_cov_cache_seen_cur(TgsCovCacheKey key)
{
    size_t w;
    uint64_t b;
    seen_slot(key, &w, &b);
    return (g_seen.cur[w] & b) != 0;
}

void tgs_cov_cache_seen_note(TgsCovCacheKey key)
{
    size_t w;
    uint64_t b;
    seen_slot(key, &w, &b);
    g_seen.cur[w] |= b;
}

static void seen_reset(void)
{
    g_seen = (SeenBits){0};
}

static void seen_advance(void)
{
    tgs_memcpy(g_seen.prev2, g_seen.prev, sizeof g_seen.prev2);
    tgs_memcpy(g_seen.prev, g_seen.cur, sizeof g_seen.prev);
    tgs_memset(g_seen.cur, 0, sizeof g_seen.cur);
}

struct TgsCovCachePlane {
    uint8_t *data;
    size_t len;
    size_t cap;
    size_t refs;
};

TgsCovCachePlane *tgs_cov_cache_plane_new(size_t len)
{
    TgsCovCachePlane *plane = (TgsCovCachePlane *)tgs_malloc(sizeof(TgsCovCachePlane));
    if (!plane) return 0;
    plane->data = (uint8_t *)tgs_malloc(len ? len : 1);
    if (!plane->data) {
        tgs_free(plane, sizeof(TgsCovCachePlane));
        return 0;
    }
    tgs_memset(plane->data, 0, len);
    plane->len = len;
    plane->cap = len;
    plane->refs = 1;
    return plane;
}

TgsCovCachePlane *tgs_cov_cache_plane_retain(TgsCovCachePlane *plane)
{
    if (plane) plane->refs++;
    return plane;
}

void tgs_cov_cache_plane_release(TgsCovCachePlane *plane)
{
    if (!plane) return;
    if (plane->refs > 1) {
        plane->refs--;
        return;
    }
    if (plane->data) tgs_free(plane->data, plane->cap);
    tgs_free(plane, sizeof(TgsCovCachePlane));
}

uint8_t *tgs_cov_cache_plane_data(TgsCovCachePlane *plane)
{
    return plane ? plane->data : 0;
}

size_t tgs_cov_cache_plane_len(const TgsCovCachePlane *plane)
{
    return plane ? plane->len : 0;
}

typedef struct {
    TgsCovCacheKey key;
    TgsCovCachePlane *plane;
} MaskPlaneEntry;

static MaskPlaneEntry g_mask_planes[TGS_COV_CACHE_MASK_PLANE_MAX];
static size_t g_mask_planes_len;

static void mask_planes_clear(void)
{
    for (size_t i = 0; i < g_mask_planes_len; i++) tgs_cov_cache_plane_release(g_mask_planes[i].plane);
    g_mask_planes_len = 0;
}

TgsCovCachePlane *tgs_cov_cache_mask_plane_hit(TgsCovCacheKey key)
{
    size_t i;
    for (i = 0; i < g_mask_planes_len; i++) {
        if (key_eq(g_mask_planes[i].key, key)) break;
    }
    if (i == g_mask_planes_len) return 0;
    MaskPlaneEntry entry = g_mask_planes[i];
    for (size_t k = i; k > 0; k--) g_mask_planes[k] = g_mask_planes[k - 1];
    g_mask_planes[0] = entry;
    return tgs_cov_cache_plane_retain(entry.plane);
}

void tgs_cov_cache_mask_plane_insert(TgsCovCacheKey key, TgsCovCachePlane *plane)
{
    for (size_t i = 0; i < g_mask_planes_len; i++) {
        if (key_eq(g_mask_planes[i].key, key)) {
            tgs_cov_cache_plane_release(plane);
            return;
        }
    }
    if (g_mask_planes_len == TGS_COV_CACHE_MASK_PLANE_MAX) {
        tgs_cov_cache_plane_release(g_mask_planes[g_mask_planes_len - 1].plane);
        g_mask_planes_len--;
    }
    for (size_t k = g_mask_planes_len; k > 0; k--) g_mask_planes[k] = g_mask_planes[k - 1];
    g_mask_planes[0].key = key;
    g_mask_planes[0].plane = plane;
    g_mask_planes_len++;
}

static uint64_t *g_span_ptr;
static size_t g_span_len;
static size_t g_span_cap;
static float *g_cov_ptr;
static size_t g_cov_len;
static size_t g_cov_cap;

TgsCovCacheSpanBuf tgs_cov_cache_take_span_buf(void)
{
    TgsCovCacheSpanBuf buf;
    buf.ptr = g_span_ptr;
    buf.len = g_span_len;
    buf.cap = g_span_cap;
    g_span_ptr = 0;
    g_span_len = 0;
    g_span_cap = 0;
    return buf;
}

void tgs_cov_cache_stow_span_buf(TgsCovCacheSpanBuf buf)
{
    if (g_span_ptr) tgs_free(g_span_ptr, g_span_cap * sizeof(uint64_t));
    g_span_ptr = buf.ptr;
    g_span_len = buf.len;
    g_span_cap = buf.cap;
}

TgsCovCacheCovBuf tgs_cov_cache_take_cov_buf(void)
{
    TgsCovCacheCovBuf buf;
    buf.ptr = g_cov_ptr;
    buf.len = g_cov_len;
    buf.cap = g_cov_cap;
    g_cov_ptr = 0;
    g_cov_len = 0;
    g_cov_cap = 0;
    return buf;
}

void tgs_cov_cache_stow_cov_buf(TgsCovCacheCovBuf buf)
{
    if (g_cov_ptr) tgs_free(g_cov_ptr, g_cov_cap * sizeof(float));
    g_cov_ptr = buf.ptr;
    g_cov_len = buf.len;
    g_cov_cap = buf.cap;
}

static size_t sat_add_size(size_t a, size_t b)
{
    return a > SIZE_MAX - b ? SIZE_MAX : a + b;
}

static size_t sat_mul_size(size_t a, size_t b)
{
    if (a == 0 || b == 0) return 0;
    return a > SIZE_MAX / b ? SIZE_MAX : a * b;
}

static void seed_absorb(CovMap *source)
{
    for (size_t i = 0; i < source->cap; i++) {
        CovSlot *slot = &source->slots[i];
        if (!slot->used) continue;
        slot->used = false;
        if (g_cov_off || cov_map_contains(&g_seed, slot->key)) {
            tgs_cov_cache_entry_free(&slot->entry);
            continue;
        }
        size_t sz = tgs_cov_cache_entry_size(&slot->entry);
        if (sat_add_size(g_seed_bytes, sz) > TGS_COV_CACHE_SEED_BUDGET) {
            tgs_cov_cache_entry_free(&slot->entry);
            continue;
        }
        g_seed_bytes += sz;
        if (!cov_map_insert(&g_seed, slot->key, slot->entry)) {
            g_seed_bytes -= sz;
            tgs_cov_cache_entry_free(&slot->entry);
        }
    }
    source->len = 0;
}

void tgs_cov_cache_seed_commit(void)
{
    seed_absorb(&g_cov.young);
    seed_absorb(&g_cov.old);
    g_cov.young_bytes = 0;
    g_cov.budget = 0;
    g_cov.frozen = false;
    g_cov.hits = 0;
    g_cov.inserts = 0;
    g_cov.rotations = 0;
    g_cov.era_frames = 0;
    g_cov.era_hits = 0;
}

static void cov_reset_for_new_instance(void)
{
    mask_planes_clear();
    if (g_cov.frozen) {
        seed_absorb(&g_cov.young);
        seed_absorb(&g_cov.old);
        g_cov.young_bytes = 0;
        g_cov.frozen = false;
        g_cov.hits = 0;
        g_cov.inserts = 0;
        g_cov.rotations = 0;
        g_cov.era_frames = 0;
        g_cov.era_hits = 0;
    }
}

void tgs_cov_cache_note_new_instance(void)
{
    cov_reset_for_new_instance();
}

void tgs_cov_cache_capture_off(bool v)
{
    g_capture_off = v;
    if (v) cov_reset_for_new_instance();
}

void tgs_cov_cache_cache_all_off(bool v)
{
    g_capture_off = v;
    g_cov_off = v;
    if (v) cov_reset_for_new_instance();
    if (v) {
        cov_map_free(&g_seed);
        g_seed_bytes = 0;
    }
}

static void cov_rotate_if_needed(void)
{
    if (g_cov.frozen) return;
    size_t budget = g_cov.budget == 0 ? TGS_COV_CACHE_BUDGET : g_cov.budget;
    if (g_cov.young_bytes > budget / 2) {
        if (g_cov.rotations != UINT32_MAX) g_cov.rotations++;
        tgs_prof_count(TGS_PROF_CROT, 1);
        if (g_cov.rotations >= TGS_COV_CACHE_FREEZE_ROTATIONS) {
            g_cov.frozen = true;
            tgs_prof_count(TGS_PROF_CFRZ, 1);
            g_cov.era_frames = 0;
            g_cov.era_hits = 0;
        } else {
            cov_map_free(&g_cov.old);
            g_cov.old = g_cov.young;
            g_cov.young = (CovMap){0};
            if (!g_cov.shrink_entries) cov_map_reserve(&g_cov.young, g_cov.old.cap);
            g_cov.young_bytes = 0;
        }
    }
}

void tgs_cov_cache_insert(TgsCovCacheKey key, TgsCovCacheEntry entry)
{
    tgs_prof_count(TGS_PROF_CATT, 1);
    if (g_cov_off || g_cov.frozen) {
        tgs_cov_cache_entry_free(&entry);
        return;
    }
    size_t sz = tgs_cov_cache_entry_size(&entry);
    if (sz > TGS_COV_CACHE_ENTRY_MAX) {
        tgs_cov_cache_entry_free(&entry);
        return;
    }
    tgs_prof_count(TGS_PROF_CINS, 1);
    if (g_cov.shrink_entries) entry_shrink_to_fit(&entry);
    if (g_cov.inserts != UINT32_MAX) g_cov.inserts++;
    g_cov.young_bytes = sat_add_size(g_cov.young_bytes, sz);
    cov_rotate_if_needed();
    if (!cov_map_insert(&g_cov.young, key, entry)) tgs_cov_cache_entry_free(&entry);
}

bool tgs_cov_cache_hit(TgsCovCacheKey key, TgsCovCacheHitFn f, void *user)
{
    TgsProfAprobeGuard guard = tgs_prof_aprobe_enter(TGS_PROF_APROBE_COV);
    bool found = false;
    if (!g_cov_off) {
        TgsCovCacheEntry *entry = cov_map_get(&g_cov.young, key);
        if (!entry) entry = cov_map_get(&g_cov.old, key);
        if (entry) {
            if (g_cov.hits != UINT32_MAX) g_cov.hits++;
            if (g_cov.frozen && g_cov.era_hits != UINT32_MAX) g_cov.era_hits++;
            if (f) f(user, entry);
            found = true;
        } else {
            entry = cov_map_get(&g_seed, key);
            if (entry) {
                if (f) f(user, entry);
                found = true;
            }
        }
    }
    tgs_prof_aprobe_guard_drop(guard);
    return found;
}

bool tgs_cov_cache_capture_enabled(void)
{
    if (g_capture_off) return false;
    return !g_cov.frozen;
}

static void cov_frame_tick(size_t w, size_t h)
{
    size_t px = sat_mul_size(w, h);
    g_cov.shrink_entries = px > 160 * 160;
    if (px <= 160 * 160) {
        g_cov.budget = (size_t)3 << 20;
    } else if (px <= 448 * 448) {
        g_cov.budget = (size_t)3 << 20;
    } else {
        g_cov.budget = (size_t)512 << 10;
    }
    if (g_cov.frozen) {
        g_cov.era_frames++;
        if (g_cov.era_frames >= TGS_COV_CACHE_FREEZE_ERA_FRAMES) {
            size_t resident = sat_add_size(g_cov.young.len, g_cov.old.len);
            size_t need = resident / 2;
            if (need < 1) need = 1;
            if ((size_t)g_cov.era_hits >= need) {
                g_cov.era_frames = 0;
                g_cov.era_hits = 0;
            } else {
                cov_map_clear(&g_cov.young);
                cov_map_clear(&g_cov.old);
                g_cov.young_bytes = 0;
                g_cov.frozen = false;
                g_cov.hits = 0;
                g_cov.inserts = 0;
                g_cov.rotations = 0;
                g_cov.era_frames = 0;
                g_cov.era_hits = 0;
            }
        }
    }
}

void tgs_cov_cache_frame_tick(size_t w, size_t h)
{
    seen_advance();
    cov_frame_tick(w, h);
}

void tgs_cov_cache_set_skip_one(uint32_t v)
{
    g_skip_one = v;
    g_only_one = UINT32_MAX;
    g_cur_draw = 0;
}

void tgs_cov_cache_set_only_one(uint32_t v)
{
    g_only_one = v;
    g_skip_one = UINT32_MAX;
    g_cur_draw = 0;
}

uint32_t tgs_cov_cache_cur_draw_index(void)
{
    return g_cur_draw - 1;
}

bool tgs_cov_cache_skip_one_now(void)
{
    uint32_t idx = g_cur_draw;
    g_cur_draw = idx + 1;
    if (g_skip_one == idx) return true;
    return g_only_one != UINT32_MAX && g_only_one != idx;
}

bool tgs_cov_cache_skip_draw(void)
{
    return g_skip_draw;
}

void tgs_cov_cache_set_skip_draw(bool v)
{
    g_skip_draw = v;
}

bool tgs_cov_cache_skip_sink(void)
{
    return g_skip_sink;
}

void tgs_cov_cache_set_skip_sink(bool v)
{
    g_skip_sink = v;
}

bool tgs_cov_cache_skip_walk(void)
{
    return g_skip_walk;
}

void tgs_cov_cache_set_skip_walk(bool v)
{
    g_skip_walk = v;
}

bool tgs_cov_cache_skip_mark(void)
{
    return g_skip_mark;
}

void tgs_cov_cache_set_skip_mark(bool v)
{
    g_skip_mark = v;
}

bool tgs_cov_cache_skip_fresh(void)
{
    return g_skip_fresh;
}

void tgs_cov_cache_set_skip_fresh(bool v)
{
    g_skip_fresh = v;
}

bool tgs_cov_cache_skip_raster(void)
{
    return g_skip_raster;
}

void tgs_cov_cache_set_skip_raster(bool v)
{
    g_skip_raster = v;
}

bool tgs_cov_cache_skip_paint(void)
{
    return g_skip_paint;
}

void tgs_cov_cache_set_skip_paint(bool v)
{
    g_skip_paint = v;
}

void tgs_cov_cache_probe_reset(void)
{
    cov_map_free(&g_cov.young);
    cov_map_free(&g_cov.old);
    g_cov = (CovCache){0};
    seen_reset();
    cov_map_free(&g_seed);
    g_seed_bytes = 0;
    mask_planes_clear();
}

typedef struct {
    char *out;
    size_t cap;
    size_t len;
} StatsFmt;

static void sf_put(StatsFmt *f, char c)
{
    if (f->out && f->len + 1 < f->cap) f->out[f->len] = c;
    f->len++;
}

static void sf_str(StatsFmt *f, const char *s)
{
    while (*s) sf_put(f, *s++);
}

static void sf_u64(StatsFmt *f, uint64_t v)
{
    char tmp[20];
    size_t n = 0;
    do {
        tmp[n++] = (char)('0' + (v % 10));
        v /= 10;
    } while (v);
    while (n) sf_put(f, tmp[--n]);
}

static void sf_bool(StatsFmt *f, bool v)
{
    sf_str(f, v ? "true" : "false");
}

size_t tgs_cov_cache_stats_string(char *out, size_t cap)
{
    StatsFmt f;
    f.out = out;
    f.cap = cap;
    f.len = 0;
    sf_str(&f, "hits=");
    sf_u64(&f, g_cov.hits);
    sf_str(&f, " inserts=");
    sf_u64(&f, g_cov.inserts);
    sf_str(&f, " rotations=");
    sf_u64(&f, g_cov.rotations);
    sf_str(&f, " frozen=");
    sf_bool(&f, g_cov.frozen);
    sf_str(&f, " era=");
    sf_u64(&f, g_cov.era_frames);
    sf_str(&f, " era_hits=");
    sf_u64(&f, g_cov.era_hits);
    sf_str(&f, " resident=");
    sf_u64(&f, sat_add_size(g_cov.young.len, g_cov.old.len));
    sf_str(&f, " young_bytes=");
    sf_u64(&f, g_cov.young_bytes);
    sf_str(&f, " budget=");
    sf_u64(&f, g_cov.budget);
    if (out && cap) out[f.len < cap ? f.len : cap - 1] = 0;
    return f.len;
}
