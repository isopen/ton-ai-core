#define TGS_PROF 1

#include "../src/tgs_prof.h"
#include "../src/tgs_cov_cache.h"
#include "../src/tgs_cells.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int failures = 0;

static void check(bool condition, const char *label)
{
    if (!condition) {
        failures++;
        printf("FAIL %s\n", label);
    }
}

static void check_u64(uint64_t got, uint64_t want, const char *label)
{
    if (got != want) {
        failures++;
        printf("FAIL %s got=%llu want=%llu\n", label, (unsigned long long)got, (unsigned long long)want);
    }
}

static void check_str(const char *got, const char *want, const char *label)
{
    if (strcmp(got, want) != 0) {
        failures++;
        printf("FAIL %s\n  got:  %s\n  want: %s\n", label, got, want);
    }
}

static void check_has(const char *hay, const char *needle, const char *label)
{
    if (!strstr(hay, needle)) {
        failures++;
        printf("FAIL %s missing '%s' in '%s'\n", label, needle, hay);
    }
}

static double g_clock = 0.0;

static double fake_clock(void)
{
    return g_clock;
}

static void test_prof(void)
{
    TgsProfTotal totals[TGS_PROF_COUNT];

    tgs_prof_set_clock(fake_clock);
    tgs_prof_reset();
    g_clock = 100.25;
    tgs_prof_add(TGS_PROF_INTERP, 100.0);
    tgs_prof_count(TGS_PROF_SHAPE, 3);
    tgs_prof_count(500, 1);
    tgs_prof_totals(totals);
    check(totals[TGS_PROF_INTERP].ms == 0.25, "prof add ms");
    check(totals[TGS_PROF_SHAPE].ms == 3.0, "prof count ms");
    check_str(totals[TGS_PROF_INTERP].name, "interp", "prof name interp");
    check_str(totals[TGS_PROF_SHAPE].name, "shape", "prof name shape");
    check_str(totals[48].name, "b_srcover", "prof name blend0");
    check_str(totals[49].name, "b_multiply", "prof name blend1");
    check_str(totals[106].name, "crot", "prof name last");

    g_clock = 0.0;
    tgs_prof_add(TGS_PROF_TRIM, 5.0);
    tgs_prof_totals(totals);
    check(totals[TGS_PROF_TRIM].ms == 0.0, "prof add negative clamps");

    tgs_prof_reset();
    tgs_prof_totals(totals);
    check(totals[TGS_PROF_INTERP].ms == 0.0 && totals[TGS_PROF_SHAPE].ms == 0.0, "prof reset");

    tgs_prof_aprobe_reset();
    TgsProfAprobeGuard g0 = tgs_prof_aprobe_enter(TGS_PROF_APROBE_WALK);
    tgs_prof_aprobe_tag(10);
    TgsProfAprobeGuard g1 = tgs_prof_aprobe_enter(TGS_PROF_APROBE_DRAW);
    tgs_prof_aprobe_tag(4);
    tgs_prof_aprobe_guard_drop(g1);
    tgs_prof_aprobe_tag(2);
    tgs_prof_aprobe_guard_drop(g0);
    tgs_prof_aprobe_tag(7);
    check_u64(tgs_prof_aprobe_bytes(TGS_PROF_APROBE_WALK), 12, "aprobe walk bytes");
    check_u64(tgs_prof_aprobe_bytes(TGS_PROF_APROBE_DRAW), 4, "aprobe draw bytes");
    check_u64(tgs_prof_aprobe_bytes(TGS_PROF_APROBE_OTHER), 7, "aprobe other bytes");
    check_u64(tgs_prof_aprobe_calls(TGS_PROF_APROBE_WALK), 2, "aprobe walk calls");
    check_u64(tgs_prof_aprobe_calls(TGS_PROF_APROBE_DRAW), 1, "aprobe draw calls");
    tgs_prof_aprobe_reset();
    check_u64(tgs_prof_aprobe_bytes(TGS_PROF_APROBE_WALK), 0, "aprobe reset");
}

static void test_hasher128(void)
{
    TgsCovCacheHasher128 h;
    tgs_cov_cache_hasher128_init(&h);
    tgs_cov_cache_hasher128_mix(&h, 0x12345678u);
    tgs_cov_cache_hasher128_mix_u64(&h, 0xdeadbeefcafebabeull);
    tgs_cov_cache_hasher128_mix_f64(&h, 1.5);
    TgsCovCacheKey k = tgs_cov_cache_hasher128_finish(&h);
    check_u64(k.hi, 0x07ab0cb8484c97a1ull, "hasher128 h1 stable");
    check_u64(k.lo, 0x1f9349479a35a7eeull, "hasher128 h2 stable");

    TgsCovCacheHasher128 a;
    TgsCovCacheHasher128 b;
    tgs_cov_cache_hasher128_init(&a);
    tgs_cov_cache_hasher128_init(&b);
    tgs_cov_cache_hasher128_mix_f64(&a, 1.0);
    tgs_cov_cache_hasher128_mix_u64(&b, 0x3ff0000000000000ull);
    check(a.h1 == b.h1 && a.h2 == b.h2, "hasher128 mix_f64 is bit mix");

    tgs_cov_cache_hasher128_init(&a);
    tgs_cov_cache_hasher128_init(&b);
    tgs_cov_cache_hasher128_mix(&a, 0xffffffffu);
    tgs_cov_cache_hasher128_mix_u64(&b, 0xffffffffull);
    check(a.h1 == b.h1 && a.h2 == b.h2, "hasher128 mix zero extends");

    tgs_cov_cache_hasher128_init(&a);
    tgs_cov_cache_hasher128_mix_u64(&a, 0);
    check_u64(a.h1, 0xcbf29ce484222325ull * 0x100000001b3ull, "hasher128 mix zero h1");
    check_u64(a.h2, 0x9e3779b97f4a7c15ull * 0xff51afd7ed558ccdull, "hasher128 mix zero h2");
}

static void test_pack_span(void)
{
    uint64_t s = tgs_cov_cache_pack_span(5, 100, 300, 200);
    check_u64(s, 0x500064012cc8ull, "pack span layout");
    size_t y, x0, len;
    uint8_t cv;
    tgs_cov_cache_unpack_span(s, &y, &x0, &len, &cv);
    check(y == 5 && x0 == 100 && len == 300 && cv == 200, "unpack span roundtrip");
    uint64_t m = tgs_cov_cache_pack_span(0xfffff, 0xfffff, 0xffff, 0xff);
    check_u64(m, 0xffffffffffffffffull, "pack span max fields");
    tgs_cov_cache_unpack_span(m, &y, &x0, &len, &cv);
    check(y == 0xfffff && x0 == 0xfffff && len == 0xffff && cv == 0xff, "unpack span max fields");
    tgs_cov_cache_unpack_span(s, NULL, NULL, NULL, NULL);
}

static void test_entry_helpers(void)
{
    TgsCovCacheEntry e;
    tgs_cov_cache_entry_init(&e);
    uint8_t *cov = (uint8_t *)tgs_malloc(100);
    check(cov != NULL, "cov alloc");
    check(tgs_cov_cache_entry_set_cov(&e, cov, 100, 100), "set cov");
    check(tgs_cov_cache_entry_rows_push(&e, 1, 2, 3), "rows push");
    check_u64(tgs_cov_cache_entry_size(&e), 100 + 4 * 12 + 64, "entry size with row");
    tgs_cov_cache_entry_free(&e);
    check(e.rows == NULL && e.data_cap == 0, "entry freed");

    tgs_cov_cache_entry_init(&e);
    uint64_t *spans = (uint64_t *)tgs_malloc(8 * sizeof(uint64_t));
    check(spans != NULL, "spans alloc");
    check(tgs_cov_cache_entry_set_spans(&e, spans, 3, 8), "set spans");
    check_u64(tgs_cov_cache_entry_size(&e), 8 * 8 + 64, "entry size spans");
    tgs_cov_cache_entry_free(&e);
}

static void test_spans_to_entry(void)
{
    uint64_t spans[5];
    spans[0] = tgs_cov_cache_pack_span(3, 10, 5, 9);
    spans[1] = tgs_cov_cache_pack_span(3, 15, 4, 8);
    spans[2] = tgs_cov_cache_pack_span(3, 25, 2, 7);
    spans[3] = tgs_cov_cache_pack_span(4, 10, 3, 5);
    spans[4] = tgs_cov_cache_pack_span(4, 12, 2, 6);
    TgsCovCacheEntry e;
    check(tgs_cov_cache_spans_to_cov_entry(spans, 5, &e), "spans to entry");
    check(e.plane_kind == TGS_COV_CACHE_PLANE_COV, "spans to entry kind");
    check(e.rows_len == 3, "spans to entry rows");
    check(e.rows[0].y == 3 && e.rows[0].x0 == 10 && e.rows[0].len == 17, "row 0 merged");
    check(e.rows[1].y == 4 && e.rows[1].x0 == 10 && e.rows[1].len == 3, "row 1 split overlap");
    check(e.rows[2].y == 4 && e.rows[2].x0 == 12 && e.rows[2].len == 2, "row 2 split overlap");
    check(e.data_len == 22, "entry data len");
    check(e.cov[0] == 9 && e.cov[4] == 9 && e.cov[5] == 8 && e.cov[8] == 8, "entry data first run");
    check(e.cov[9] == 0 && e.cov[14] == 0 && e.cov[15] == 7 && e.cov[16] == 7, "entry data gap run");
    check(e.cov[17] == 5 && e.cov[19] == 5 && e.cov[20] == 6 && e.cov[21] == 6, "entry data second row");
    tgs_cov_cache_entry_free(&e);

    uint64_t big[64];
    for (size_t i = 0; i < 64; i++) big[i] = tgs_cov_cache_pack_span(i, 0, 1, 1);
    check(tgs_cov_cache_spans_to_cov_entry(big, 64, &e), "spans to entry big");
    check(e.rows_len == 64 && e.rows_cap == 64, "exact rows capacity");
    check(e.data_len == 64 && e.data_cap == 64, "exact data capacity");
    tgs_cov_cache_entry_free(&e);

    check(tgs_cov_cache_spans_to_cov_entry(NULL, 0, &e), "empty spans to entry");
    check(e.rows_len == 0 && e.data_len == 0, "empty entry");
    tgs_cov_cache_entry_free(&e);
}

static void test_fragmented(void)
{
    uint64_t spans[5] = {0};
    check(!tgs_cov_cache_spans_fragmented(spans, 2, 16), "not fragmented");
    check(!tgs_cov_cache_spans_fragmented(spans, 4, 16), "exactly fragmented boundary");
    check(tgs_cov_cache_spans_fragmented(spans, 5, 16), "fragmented");
}

static void test_plane_stats(void)
{
    uint64_t spans[3];
    spans[0] = tgs_cov_cache_pack_span(0, 0, 10, 1);
    spans[1] = tgs_cov_cache_pack_span(0, 10, 5, 1);
    spans[2] = tgs_cov_cache_pack_span(1, 0, 3, 1);
    size_t nrows = 0;
    size_t nbytes = 0;
    tgs_cov_cache_plane_stats(spans, 3, &nrows, &nbytes);
    check(nrows == 2, "plane stats rows");
    check(nbytes == 18, "plane stats bytes");
}

typedef struct {
    size_t calls;
    size_t rows_len;
    size_t data_len;
    uint8_t first;
} HitRec;

static void record_hit(void *user, const TgsCovCacheEntry *entry)
{
    HitRec *rec = (HitRec *)user;
    rec->calls++;
    rec->rows_len = entry->rows_len;
    rec->data_len = entry->data_len;
    rec->first = entry->cov ? entry->cov[0] : 0;
}

static void fresh(void)
{
    tgs_cov_cache_cache_all_off(false);
    tgs_cov_cache_probe_reset();
}

static void test_cache_basic(void)
{
    fresh();
    char buf[256];
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_str(buf, "hits=0 inserts=0 rotations=0 frozen=false era=0 era_hits=0 resident=0 young_bytes=0 budget=0", "stats zero");

    TgsCovCacheEntry e;
    tgs_cov_cache_entry_init(&e);
    uint8_t *cov = (uint8_t *)tgs_malloc(100);
    tgs_cov_cache_entry_set_cov(&e, cov, 100, 100);
    tgs_cov_cache_entry_rows_push(&e, 0, 1, 2);
    TgsCovCacheKey k = {0x11, 0x22};
    tgs_cov_cache_insert(k, e);
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_str(buf, "hits=0 inserts=1 rotations=0 frozen=false era=0 era_hits=0 resident=1 young_bytes=212 budget=0", "stats after insert");

    HitRec rec = {0};
    check(tgs_cov_cache_hit(k, record_hit, &rec), "cache hit");
    check(rec.calls == 1 && rec.rows_len == 1 && rec.data_len == 100, "hit entry data");
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_str(buf, "hits=1 inserts=1 rotations=0 frozen=false era=0 era_hits=0 resident=1 young_bytes=212 budget=0", "stats after hit");

    TgsCovCacheKey miss = {0x11, 0x23};
    check(!tgs_cov_cache_hit(miss, record_hit, &rec), "cache miss");
    check(rec.calls == 1, "miss does not call");
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_has(buf, "hits=1 ", "miss keeps hits");

    check(tgs_cov_cache_hit(k, NULL, NULL), "hit null callback");

    size_t full_len = tgs_cov_cache_stats_string(NULL, 0);
    char small[10];
    size_t trunc_len = tgs_cov_cache_stats_string(small, sizeof small);
    check(full_len == trunc_len, "stats length independent of cap");
    check(strlen(small) == 9, "stats truncated");
}

static void test_capture_and_skips(void)
{
    fresh();
    check(tgs_cov_cache_capture_enabled(), "capture default on");

    TgsCovCacheEntry e;
    tgs_cov_cache_entry_init(&e);
    uint8_t *cov = (uint8_t *)tgs_malloc(16);
    tgs_cov_cache_entry_set_cov(&e, cov, 16, 16);
    TgsCovCacheKey k = {1, 2};
    tgs_cov_cache_insert(k, e);

    tgs_cov_cache_cache_all_off(true);
    check(!tgs_cov_cache_capture_enabled(), "capture off after cache_all_off");
    check(!tgs_cov_cache_hit(k, NULL, NULL), "hit off after cache_all_off");
    tgs_cov_cache_cache_all_off(false);
    check(tgs_cov_cache_capture_enabled(), "capture back");
    check(tgs_cov_cache_hit(k, NULL, NULL), "hit back");

    tgs_cov_cache_capture_off(true);
    check(!tgs_cov_cache_capture_enabled(), "capture_off");
    tgs_cov_cache_capture_off(false);

    tgs_cov_cache_set_skip_draw(true);
    check(tgs_cov_cache_skip_draw(), "skip draw");
    tgs_cov_cache_set_skip_draw(false);
    check(!tgs_cov_cache_skip_draw(), "skip draw off");

    tgs_cov_cache_set_skip_sink(true);
    check(tgs_cov_cache_skip_sink(), "skip sink");
    tgs_cov_cache_set_skip_sink(false);
    check(!tgs_cov_cache_skip_sink(), "skip sink off");

    tgs_cov_cache_set_skip_walk(true);
    check(tgs_cov_cache_skip_walk(), "skip walk");
    tgs_cov_cache_set_skip_walk(false);
    check(!tgs_cov_cache_skip_walk(), "skip walk off");

    tgs_cov_cache_set_skip_mark(true);
    check(tgs_cov_cache_skip_mark(), "skip mark");
    tgs_cov_cache_set_skip_mark(false);

    tgs_cov_cache_set_skip_fresh(true);
    check(tgs_cov_cache_skip_fresh(), "skip fresh");
    tgs_cov_cache_set_skip_fresh(false);

    tgs_cov_cache_set_skip_raster(true);
    check(tgs_cov_cache_skip_raster(), "skip raster");
    tgs_cov_cache_set_skip_raster(false);

    tgs_cov_cache_set_skip_paint(true);
    check(tgs_cov_cache_skip_paint(), "skip paint");
    tgs_cov_cache_set_skip_paint(false);

    tgs_cov_cache_set_skip_one(1);
    check(!tgs_cov_cache_skip_one_now(), "skip one idx0");
    check(tgs_cov_cache_skip_one_now(), "skip one idx1");
    check(!tgs_cov_cache_skip_one_now(), "skip one idx2");
    check(tgs_cov_cache_cur_draw_index() == 2, "cur draw index");

    tgs_cov_cache_set_only_one(2);
    check(tgs_cov_cache_skip_one_now(), "only one idx0");
    check(tgs_cov_cache_skip_one_now(), "only one idx1");
    check(!tgs_cov_cache_skip_one_now(), "only one idx2");
    check(tgs_cov_cache_skip_one_now(), "only one idx3");
    check(tgs_cov_cache_cur_draw_index() == 3, "cur draw index after only one");
}

static void insert_big(TgsCovCacheKey key)
{
    TgsCovCacheEntry e;
    tgs_cov_cache_entry_init(&e);
    size_t n = 200 * 1024;
    uint8_t *cov = (uint8_t *)tgs_malloc(n);
    tgs_cov_cache_entry_set_cov(&e, cov, n, n);
    tgs_cov_cache_insert(key, e);
}

static void test_frame_tick_freeze(void)
{
    fresh();
    tgs_cov_cache_frame_tick(1000, 1000);
    char buf[256];
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_str(buf, "hits=0 inserts=0 rotations=0 frozen=false era=0 era_hits=0 resident=0 young_bytes=0 budget=524288", "stats after big frame tick");

    TgsCovCacheKey k1 = {1, 1};
    TgsCovCacheKey k2 = {2, 2};
    TgsCovCacheKey k3 = {3, 3};
    TgsCovCacheKey k4 = {4, 4};
    TgsCovCacheKey k5 = {5, 5};
    insert_big(k1);
    insert_big(k2);
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_has(buf, "rotations=1", "first rotation");
    check_has(buf, "frozen=false", "not frozen after one rotation");
    check_has(buf, "resident=2", "resident after one rotation");
    check_has(buf, "young_bytes=0", "young bytes reset by rotation");

    insert_big(k3);
    insert_big(k4);
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_has(buf, "rotations=2", "second rotation");
    check_has(buf, "frozen=true", "frozen after two rotations");
    check_has(buf, "resident=4", "resident after freeze");
    check_has(buf, "young_bytes=409728", "young bytes after freeze");
    check(!tgs_cov_cache_capture_enabled(), "capture disabled when frozen");

    insert_big(k5);
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_has(buf, "inserts=4", "frozen insert dropped");

    check(tgs_cov_cache_hit(k1, NULL, NULL), "hit frozen old entry");
    check(tgs_cov_cache_hit(k2, NULL, NULL), "hit frozen young entry");
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_has(buf, "hits=2", "frozen hit count");
    check_has(buf, "era_hits=2", "frozen era hit count");

    for (int i = 0; i < 180; i++) tgs_cov_cache_frame_tick(1000, 1000);
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_has(buf, "frozen=true", "stays frozen with era hits");
    check_has(buf, "era=0", "era frames reset");
    check_has(buf, "era_hits=0", "era hits reset");

    for (int i = 0; i < 180; i++) tgs_cov_cache_frame_tick(1000, 1000);
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_has(buf, "frozen=false", "unfrozen without era hits");
    check_has(buf, "resident=0", "resident cleared");
    check_has(buf, "young_bytes=0", "young bytes cleared");
    check_has(buf, "hits=0", "hits cleared");
    check_has(buf, "inserts=0", "inserts cleared");
    check_has(buf, "rotations=0", "rotations cleared");
    check_has(buf, "budget=524288", "budget kept after unfreeze");
}

static void test_seed_commit(void)
{
    fresh();
    TgsCovCacheEntry e;
    tgs_cov_cache_entry_init(&e);
    uint8_t *cov = (uint8_t *)tgs_malloc(24);
    tgs_cov_cache_entry_set_cov(&e, cov, 24, 24);
    TgsCovCacheKey k = {9, 9};
    tgs_cov_cache_insert(k, e);
    tgs_cov_cache_seed_commit();
    char buf[256];
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_has(buf, "resident=0", "seed commit empties cache");
    check_has(buf, "young_bytes=0", "seed commit zero bytes");
    check_has(buf, "budget=0", "seed commit zero budget");
    check(tgs_cov_cache_hit(k, NULL, NULL), "seed hit");
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_has(buf, "hits=0", "seed hit does not count");
    tgs_cov_cache_probe_reset();
    check(!tgs_cov_cache_hit(k, NULL, NULL), "seed cleared by probe reset");
}

static void test_note_new_instance(void)
{
    fresh();
    tgs_cov_cache_frame_tick(1000, 1000);
    TgsCovCacheKey k1 = {5, 1};
    TgsCovCacheKey k2 = {5, 2};
    TgsCovCacheKey k3 = {5, 3};
    TgsCovCacheKey k4 = {5, 4};
    insert_big(k1);
    insert_big(k2);
    insert_big(k3);
    insert_big(k4);
    char buf[256];
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_has(buf, "frozen=true", "note new instance precondition");
    tgs_cov_cache_note_new_instance();
    tgs_cov_cache_stats_string(buf, sizeof buf);
    check_has(buf, "frozen=false", "note new instance unfreezes");
    check_has(buf, "resident=0", "note new instance clears");
    check(tgs_cov_cache_hit(k1, NULL, NULL), "note new instance seeds");
}

static void test_mask_planes(void)
{
    fresh();
    TgsCovCachePlane *p1 = tgs_cov_cache_plane_new(4);
    TgsCovCachePlane *p2 = tgs_cov_cache_plane_new(4);
    TgsCovCachePlane *p3 = tgs_cov_cache_plane_new(4);
    TgsCovCachePlane *p4 = tgs_cov_cache_plane_new(4);
    check(p1 && p2 && p3 && p4, "planes allocated");
    tgs_cov_cache_plane_data(p1)[0] = 1;
    tgs_cov_cache_plane_data(p2)[0] = 2;
    tgs_cov_cache_plane_data(p3)[0] = 3;
    tgs_cov_cache_plane_data(p4)[0] = 4;
    check(tgs_cov_cache_plane_len(p1) == 4, "plane len");
    TgsCovCacheKey k1 = {0, 1};
    TgsCovCacheKey k2 = {0, 2};
    TgsCovCacheKey k3 = {0, 3};
    TgsCovCacheKey k4 = {0, 4};
    TgsCovCacheKey k5 = {0, 5};
    tgs_cov_cache_mask_plane_insert(k1, p1);
    tgs_cov_cache_mask_plane_insert(k2, p2);
    tgs_cov_cache_mask_plane_insert(k3, p3);
    tgs_cov_cache_mask_plane_insert(k4, p4);
    check(tgs_cov_cache_mask_plane_hit(k1) == NULL, "oldest mask plane evicted");

    TgsCovCachePlane *h2 = tgs_cov_cache_mask_plane_hit(k2);
    check(h2 == p2, "mask plane hit identity");
    check(tgs_cov_cache_plane_data(h2)[0] == 2, "mask plane data");
    tgs_cov_cache_plane_release(h2);

    TgsCovCachePlane *h4 = tgs_cov_cache_mask_plane_hit(k4);
    check(h4 == p4, "mask plane hit moves front");
    tgs_cov_cache_plane_release(h4);

    TgsCovCachePlane *p5 = tgs_cov_cache_plane_new(4);
    tgs_cov_cache_mask_plane_insert(k5, p5);
    check(tgs_cov_cache_mask_plane_hit(k3) == NULL, "insert evicts tail");

    TgsCovCachePlane *dup = tgs_cov_cache_plane_new(4);
    tgs_cov_cache_mask_plane_insert(k2, dup);
    TgsCovCachePlane *hdup = tgs_cov_cache_mask_plane_hit(k2);
    check(hdup == p2, "duplicate insert keeps original");
    tgs_cov_cache_plane_release(hdup);
    tgs_cov_cache_probe_reset();
}

static void test_seen_bits(void)
{
    fresh();
    TgsCovCacheKey k = {7, 9};
    check(!tgs_cov_cache_seen_recent(k), "seen empty");
    tgs_cov_cache_seen_note(k);
    check(tgs_cov_cache_seen_cur(k), "seen current");
    check(!tgs_cov_cache_seen_recent(k), "seen recent before tick");
    tgs_cov_cache_frame_tick(1, 1);
    check(tgs_cov_cache_seen_recent(k), "seen recent after tick");
    check(!tgs_cov_cache_seen_cur(k), "seen current cleared");
    tgs_cov_cache_frame_tick(1, 1);
    check(tgs_cov_cache_seen_recent(k), "seen recent second tick");
    tgs_cov_cache_frame_tick(1, 1);
    check(!tgs_cov_cache_seen_recent(k), "seen recent expires");
}

static void test_scratch_buffers(void)
{
    fresh();
    TgsCovCacheSpanBuf a = tgs_cov_cache_take_span_buf();
    a.ptr = (uint64_t *)tgs_malloc(16 * sizeof(uint64_t));
    a.len = 3;
    a.cap = 16;
    tgs_cov_cache_stow_span_buf(a);
    TgsCovCacheSpanBuf b = tgs_cov_cache_take_span_buf();
    check(b.ptr == a.ptr && b.len == 3 && b.cap == 16, "span buf roundtrip");
    TgsCovCacheSpanBuf empty = tgs_cov_cache_take_span_buf();
    check(empty.ptr == NULL && empty.len == 0 && empty.cap == 0, "span buf empty after take");
    tgs_cov_cache_stow_span_buf(b);

    TgsCovCacheCovBuf c = tgs_cov_cache_take_cov_buf();
    c.ptr = (float *)tgs_malloc(8 * sizeof(float));
    c.len = 2;
    c.cap = 8;
    tgs_cov_cache_stow_cov_buf(c);
    TgsCovCacheCovBuf d = tgs_cov_cache_take_cov_buf();
    check(d.ptr == c.ptr && d.len == 2 && d.cap == 8, "cov buf roundtrip");
    tgs_cov_cache_stow_cov_buf(d);

    TgsCovCacheSpanBuf fin = tgs_cov_cache_take_span_buf();
    if (fin.ptr) tgs_free(fin.ptr, fin.cap * sizeof(uint64_t));
    TgsCovCacheCovBuf finc = tgs_cov_cache_take_cov_buf();
    if (finc.ptr) tgs_free(finc.ptr, finc.cap * sizeof(float));
}

typedef struct {
    uint8_t *grid;
    size_t w;
    size_t h;
} Grid;

static void grid_row(void *user, size_t y, size_t x0, const uint8_t *row, size_t len)
{
    Grid *g = (Grid *)user;
    for (size_t i = 0; i < len; i++) g->grid[y * g->w + x0 + i] = row[i];
}

static void grid_span(void *user, size_t y, size_t x0, size_t len, uint8_t cv)
{
    Grid *g = (Grid *)user;
    for (size_t i = 0; i < len; i++) g->grid[y * g->w + x0 + i] = cv;
}

typedef struct {
    size_t count;
    size_t y[256];
    size_t x0[256];
    size_t len[256];
    uint8_t cv[256];
} SpanRec;

static void rec_span(void *user, size_t y, size_t x0, size_t len, uint8_t cv)
{
    SpanRec *r = (SpanRec *)user;
    if (r->count < 256) {
        r->y[r->count] = y;
        r->x0[r->count] = x0;
        r->len[r->count] = len;
        r->cv[r->count] = cv;
    }
    r->count++;
}

static void draw_poly(TgsCellsRaster *r, const float *pts, size_t n, size_t w, size_t h, bool reverse)
{
    float wf = (float)w * TGS_CELLS_ONE_SCALE;
    float hf = (float)h * TGS_CELLS_ONE_SCALE;
    int32_t prev_x = 0;
    int32_t prev_y = 0;
    int32_t first_x = 0;
    int32_t first_y = 0;
    for (size_t i = 0; i < n; i++) {
        size_t idx = reverse ? n - 1 - i : i;
        int32_t x = tgs_cells_snap_coord(pts[idx * 2], wf);
        int32_t y = tgs_cells_snap_coord(pts[idx * 2 + 1], hf);
        if (i == 0) {
            first_x = x;
            first_y = y;
        } else {
            tgs_cells_raster_draw_line_snapped(r, prev_x, prev_y, x, y);
        }
        prev_x = x;
        prev_y = y;
    }
    tgs_cells_raster_draw_line_snapped(r, prev_x, prev_y, first_x, first_y);
}

typedef struct {
    const float *pts;
    size_t n;
} Poly;

static void render_scene(const Poly *polys, size_t npolys, size_t w, size_t h, int mode, bool eo, bool reverse, uint8_t *grid)
{
    TgsCellsRaster *r = tgs_cells_raster_new();
    tgs_cells_raster_ensure(r, w, h);
    for (size_t p = 0; p < npolys; p++) draw_poly(r, polys[p].pts, polys[p].n, w, h, reverse);
    Grid g;
    g.grid = grid;
    g.w = w;
    g.h = h;
    if (mode == 0) {
        tgs_cells_raster_sweep_rows(r, eo, grid_row, &g);
    } else if (mode == 1) {
        tgs_cells_raster_sweep_rows_bits(r, eo, grid_row, &g);
    } else {
        tgs_cells_raster_sweep_spans(r, eo, grid_span, &g);
    }
    tgs_cells_raster_free(r);
}

static const float g_rect[] = {2, 2, 8, 2, 8, 8, 2, 8};
static const float g_tri[] = {2, 2, 13, 4, 5, 14};
static const float g_star[] = {8, 1, 10, 13, 1, 5, 15, 5, 4, 13};
static const float g_outer[] = {2, 2, 12, 2, 12, 12, 2, 12};
static const float g_inner[] = {5, 5, 9, 5, 9, 9, 5, 9};

static void test_cells_rect(void)
{
    size_t w = 16;
    size_t h = 16;
    uint8_t *grid = (uint8_t *)calloc(w * h, 1);
    Poly p = {g_rect, 4};
    render_scene(&p, 1, w, h, 2, false, false, grid);
    check(grid[1 * w + 1] == 0, "rect outside");
    check(grid[2 * w + 2] == 255, "rect corner");
    check(grid[5 * w + 5] == 255, "rect interior");
    check(grid[5 * w + 2] == 255, "rect left edge");
    check(grid[5 * w + 7] == 255, "rect right interior");
    check(grid[5 * w + 8] == 0, "rect right boundary");
    uint64_t sum = 0;
    for (size_t i = 0; i < w * h; i++) sum += grid[i];
    uint64_t diff = sum > 36ull * 255ull ? sum - 36ull * 255ull : 36ull * 255ull - sum;
    check(diff <= 64, "rect area");
    free(grid);

    TgsCellsRaster *r = tgs_cells_raster_new();
    tgs_cells_raster_ensure(r, w, h);
    draw_poly(r, g_rect, 4, w, h, false);
    SpanRec rec = {0};
    tgs_cells_raster_sweep_spans(r, false, rec_span, &rec);
    TgsCellsRaster *r2 = tgs_cells_raster_new();
    tgs_cells_raster_ensure(r2, w, h);
    draw_poly(r2, g_rect, 4, w, h, false);
    SpanRec rec2 = {0};
    tgs_cells_raster_sweep_spans(r2, false, rec_span, &rec2);
    check(rec.count == rec2.count, "span count deterministic");
    size_t row5 = 0;
    for (size_t i = 0; i < rec.count && i < 256; i++) {
        if (rec.y[i] == 5) row5++;
    }
    check(row5 == 1, "one span per rect row");
    bool found = false;
    for (size_t i = 0; i < rec.count && i < 256; i++) {
        if (rec.y[i] == 5 && rec.x0[i] == 2 && rec.len[i] == 6 && rec.cv[i] == 255) found = true;
    }
    check(found, "rect row span shape");
    tgs_cells_raster_free(r);
    tgs_cells_raster_free(r2);
}

static void test_cells_modes_match(void)
{
    size_t w = 16;
    size_t h = 16;
    Poly polys[3] = {{g_rect, 4}, {g_tri, 3}, {g_star, 5}};
    uint8_t *dense = (uint8_t *)calloc(w * h, 1);
    uint8_t *bits = (uint8_t *)calloc(w * h, 1);
    uint8_t *spans = (uint8_t *)calloc(w * h, 1);
    for (int eo = 0; eo <= 1; eo++) {
        memset(dense, 0, w * h);
        memset(bits, 0, w * h);
        memset(spans, 0, w * h);
        render_scene(polys, 3, w, h, 0, eo != 0, false, dense);
        render_scene(polys, 3, w, h, 1, eo != 0, false, bits);
        render_scene(polys, 3, w, h, 2, eo != 0, false, spans);
        check(memcmp(dense, bits, w * h) == 0, eo ? "bits matches dense eo" : "bits matches dense nz");
        check(memcmp(dense, spans, w * h) == 0, eo ? "spans matches dense eo" : "spans matches dense nz");
    }
    uint8_t *rev = (uint8_t *)calloc(w * h, 1);
    memset(dense, 0, w * h);
    render_scene(polys, 3, w, h, 0, false, false, dense);
    render_scene(polys, 3, w, h, 0, false, true, rev);
    check(memcmp(dense, rev, w * h) == 0, "reversed winding matches");
    Poly swapped[3] = {{g_star, 5}, {g_rect, 4}, {g_tri, 3}};
    memset(rev, 0, w * h);
    render_scene(swapped, 3, w, h, 0, false, false, rev);
    check(memcmp(dense, rev, w * h) == 0, "polygon order matches");
    free(dense);
    free(bits);
    free(spans);
    free(rev);
}

static void test_cells_ring(void)
{
    size_t w = 16;
    size_t h = 16;
    Poly polys[2] = {{g_outer, 4}, {g_inner, 4}};
    uint8_t *eo = (uint8_t *)calloc(w * h, 1);
    uint8_t *nz = (uint8_t *)calloc(w * h, 1);
    uint8_t *ref = (uint8_t *)calloc(w * h, 1);
    render_scene(polys, 2, w, h, 2, true, false, eo);
    render_scene(polys, 2, w, h, 2, false, false, nz);
    render_scene(polys, 2, w, h, 0, true, false, ref);
    check(memcmp(eo, ref, w * h) == 0, "ring eo spans match dense");
    check(eo[7 * w + 7] == 0, "ring eo hole empty");
    check(nz[7 * w + 7] == 255, "ring nonzero hole filled");
    check(eo[3 * w + 3] == 255, "ring outer filled");
    free(eo);
    free(nz);
    free(ref);
}

static void test_cells_skips(void)
{
    size_t w = 16;
    size_t h = 16;
    uint8_t *grid = (uint8_t *)calloc(w * h, 1);
    Poly p = {g_rect, 4};

    tgs_cov_cache_set_skip_sink(true);
    render_scene(&p, 1, w, h, 2, false, false, grid);
    tgs_cov_cache_set_skip_sink(false);
    uint64_t sum = 0;
    for (size_t i = 0; i < w * h; i++) sum += grid[i];
    check(sum == 0, "skip sink suppresses spans");

    memset(grid, 0, w * h);
    tgs_cov_cache_set_skip_walk(true);
    render_scene(&p, 1, w, h, 2, false, false, grid);
    tgs_cov_cache_set_skip_walk(false);
    sum = 0;
    for (size_t i = 0; i < w * h; i++) sum += grid[i];
    check(sum == 0, "skip walk suppresses spans");

    memset(grid, 0, w * h);
    render_scene(&p, 1, w, h, 2, false, false, grid);
    sum = 0;
    for (size_t i = 0; i < w * h; i++) sum += grid[i];
    check(sum > 0, "spans resume after skip");

    memset(grid, 0, w * h);
    TgsCellsRaster *r = tgs_cells_raster_new();
    tgs_cells_raster_ensure(r, w, h);
    draw_poly(r, g_rect, 4, w, h, false);
    Grid g = {grid, w, h};
    TgsCellsRowSink sink = {grid_row, NULL};
    tgs_cells_raster_sweep_rows_sink(r, false, &sink, &g);
    tgs_cells_raster_free(r);
    sum = 0;
    for (size_t i = 0; i < w * h; i++) sum += grid[i];
    check(sum > 0, "row sink sweep");

    free(grid);
}

static void test_cells_reuse(void)
{
    size_t w = 16;
    size_t h = 16;
    uint8_t *grid = (uint8_t *)calloc(w * h, 1);
    TgsCellsRaster *r = tgs_cells_raster_new();
    Grid g = {grid, w, h};
    tgs_cells_raster_ensure(r, w, h);
    draw_poly(r, g_rect, 4, w, h, false);
    tgs_cells_raster_sweep_spans(r, false, grid_span, &g);
    check(grid[5 * w + 5] == 255, "reuse first sweep");
    memset(grid, 0, w * h);
    tgs_cells_raster_ensure(r, 32, 32);
    g.w = 32;
    g.h = 32;
    uint8_t *big = (uint8_t *)calloc(32 * 32, 1);
    g.grid = big;
    draw_poly(r, g_rect, 4, 32, 32, false);
    tgs_cells_raster_sweep_spans(r, false, grid_span, &g);
    check(big[5 * 32 + 5] == 255, "reuse second sweep");
    check(big[20 * 32 + 20] == 0, "reuse extended area zero");
    tgs_cells_raster_free(r);
    free(grid);
    free(big);
}

static void test_snap_coord(void)
{
    float hi = 16.0f * TGS_CELLS_ONE_SCALE;
    check(tgs_cells_snap_coord(1.0f, hi) == 256, "snap basic");
    check(tgs_cells_snap_coord(0.0f, hi) == 0, "snap zero");
    check(tgs_cells_snap_coord(-3.0f, hi) == 0, "snap negative clamps");
    check(tgs_cells_snap_coord(1e9f, hi) == (int32_t)hi, "snap high clamps");
    check(tgs_cells_snap_coord((float)NAN, hi) == 0, "snap nan");
    check(tgs_cells_snap_coord(1.5f, hi) == 384, "snap truncates");
}

static uint64_t g_rng = 777;

static float rnd_f(void)
{
    g_rng = g_rng * 6364136223846793005ull + 1442695040888963407ull;
    return (float)((double)(g_rng >> 33) / (double)(1ull << 31));
}

static void test_cells_random(void)
{
    size_t sizes[4] = {8, 16, 64, 160};
    for (int si = 0; si < 4; si++) {
        size_t size = sizes[si];
        for (int c = 0; c < 6; c++) {
            float pts[5][32];
            Poly pp[5];
            for (int p = 0; p < 5; p++) {
                float cx = rnd_f() * (float)size;
                float cy = rnd_f() * (float)size;
                float rad = (0.05f + rnd_f() * 0.6f) * (float)size;
                size_t n = 3 + (size_t)(rnd_f() * 8.0f);
                if (n > 16) n = 16;
                for (size_t k = 0; k < n; k++) {
                    pts[p][k * 2] = cx + (rnd_f() - 0.5f) * 2.0f * rad;
                    pts[p][k * 2 + 1] = cy + (rnd_f() - 0.5f) * 2.0f * rad;
                }
                pp[p].pts = pts[p];
                pp[p].n = n;
            }
            uint8_t *d = (uint8_t *)calloc(size * size, 1);
            uint8_t *b = (uint8_t *)calloc(size * size, 1);
            uint8_t *s = (uint8_t *)calloc(size * size, 1);
            for (int eo = 0; eo <= 1; eo++) {
                memset(d, 0, size * size);
                memset(b, 0, size * size);
                memset(s, 0, size * size);
                render_scene(pp, 5, size, size, 0, eo != 0, false, d);
                render_scene(pp, 5, size, size, 1, eo != 0, false, b);
                render_scene(pp, 5, size, size, 2, eo != 0, false, s);
                char label[96];
                snprintf(label, sizeof label, "random bits parity size=%zu case=%d eo=%d", size, c, eo);
                check(memcmp(d, b, size * size) == 0, label);
                snprintf(label, sizeof label, "random spans parity size=%zu case=%d eo=%d", size, c, eo);
                check(memcmp(d, s, size * size) == 0, label);
            }
            free(d);
            free(b);
            free(s);
        }
    }
}

int main(void)
{
    test_prof();
    test_hasher128();
    test_pack_span();
    test_entry_helpers();
    test_spans_to_entry();
    test_fragmented();
    test_plane_stats();
    test_cache_basic();
    test_capture_and_skips();
    test_frame_tick_freeze();
    test_seed_commit();
    test_note_new_instance();
    test_mask_planes();
    test_seen_bits();
    test_scratch_buffers();
    test_cells_rect();
    test_cells_modes_match();
    test_cells_ring();
    test_cells_skips();
    test_cells_reuse();
    test_snap_coord();
    test_cells_random();
    if (failures) {
        printf("cov cache tests: %d failures\n", failures);
        return 1;
    }
    printf("cov cache tests: ok\n");
    return 0;
}
