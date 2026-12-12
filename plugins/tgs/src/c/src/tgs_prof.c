#define TGS_PROF 1

#include "tgs_prof.h"

static double (*g_clock)(void) = 0;
static uint64_t g_counters[TGS_PROF_COUNT];
static const char *const g_names[TGS_PROF_COUNT] = {
    "interp",
    "shape",
    "trim",
    "paint",
    "blit",
    "clone",
    "pcmd",
    "pstyle",
    "fill",
    "stroke",
    "prep",
    "sprep",
    "sras",
    "fprep",
    "fras",
    "frow",
    "rc",
    "rs",
    "rw",
    "scalls",
    "sstable",
    "ract",
    "rinit",
    "rzc",
    "frowm",
    "frowg",
    "frowx",
    "frowu",
    "frowul",
    "frowur",
    "covrow",
    "srasdl",
    "srassw",
    "frowus",
    "adl",
    "asw",
    "ssort",
    "repc",
    "xfrm",
    "keys",
    "spts",
    "sinp",
    "fpts",
    "prow",
    "rsrc",
    "spanshort",
    "spanshortpx",
    "spanpxp",
    "b_srcover",
    "b_multiply",
    "b_screen",
    "b_overlay",
    "b_darken",
    "b_lighten",
    "b_colordodge",
    "b_colorburn",
    "b_hardlight",
    "b_softlight",
    "b_difference",
    "b_exclusion",
    "b_hue",
    "b_saturation",
    "b_color",
    "b_luminosity",
    "b_plus",
    "b_destin",
    "b_destout",
    "rs255",
    "rpx255",
    "fs255",
    "fpx255",
    "covhit",
    "srchit",
    "pchk",
    "pcnv",
    "pcs",
    "pcpx",
    "pcby",
    "pcrow",
    "dupkey",
    "sigp",
    "sighit",
    "sigb",
    "swe1",
    "swe2",
    "swe3",
    "draw",
    "maskr",
    "paints",
    "paintsp",
    "paintf",
    "solidpx",
    "gradpx",
    "solidsp",
    "gradsp",
    "rcalls",
    "racc",
    "rcdep",
    "rcsw",
    "rccap",
    "xhit",
    "xmiss",
    "xpt",
    "cins",
    "catt",
    "cfrz",
    "crot"
};

static size_t g_phase = 0;
static uint64_t g_pbytes[TGS_PROF_APROBE_NPH];
static uint64_t g_pcalls[TGS_PROF_APROBE_NPH];

#ifdef __wasm__
__attribute__((import_module("env"), import_name("perf_now"))) extern double tgs_env_perf_now(void);
#endif

void tgs_prof_set_clock(double (*clock)(void))
{
    g_clock = clock;
}

double tgs_prof_now(void)
{
#ifdef __wasm__
    return tgs_env_perf_now();
#else
    return g_clock ? g_clock() : 0.0;
#endif
}

double tgs_clock_now(void)
{
    return tgs_prof_now();
}

static uint64_t prof_f64_to_u64(double v)
{
    if (!(v > 0.0)) return 0;
    if (v >= 18446744073709551615.0) return UINT64_MAX;
    return (uint64_t)v;
}

void tgs_prof_count(size_t id, uint64_t val)
{
    if (id >= (size_t)TGS_PROF_COUNT) return;
    uint64_t scaled = val > UINT64_MAX / 1000000u ? UINT64_MAX : val * 1000000u;
    g_counters[id] += scaled;
}

void tgs_prof_add(size_t id, double t0)
{
    if (id >= (size_t)TGS_PROF_COUNT) return;
    double elapsed = tgs_prof_now() - t0;
    g_counters[id] += prof_f64_to_u64(elapsed * 1000000.0);
}

void tgs_prof_reset(void)
{
    size_t i;
    for (i = 0; i < (size_t)TGS_PROF_COUNT; i++) g_counters[i] = 0;
}

void tgs_prof_totals(TgsProfTotal *out)
{
    size_t i;
    for (i = 0; i < (size_t)TGS_PROF_COUNT; i++) {
        out[i].ms = (double)g_counters[i] / 1000000.0;
        out[i].name = g_names[i];
    }
}

TgsProfAprobeGuard tgs_prof_aprobe_enter(size_t p)
{
    TgsProfAprobeGuard guard;
    guard.prev = g_phase;
    g_phase = p;
    return guard;
}

void tgs_prof_aprobe_guard_drop(TgsProfAprobeGuard guard)
{
    g_phase = guard.prev;
}

void tgs_prof_aprobe_tag(size_t bytes)
{
    size_t p = g_phase;
    if (p >= (size_t)TGS_PROF_APROBE_NPH) return;
    g_pbytes[p] += bytes;
    g_pcalls[p] += 1;
}

void tgs_prof_aprobe_reset(void)
{
    size_t i;
    for (i = 0; i < (size_t)TGS_PROF_APROBE_NPH; i++) {
        g_pbytes[i] = 0;
        g_pcalls[i] = 0;
    }
}

uint64_t tgs_prof_aprobe_bytes(size_t phase)
{
    if (phase >= (size_t)TGS_PROF_APROBE_NPH) return 0;
    return g_pbytes[phase];
}

uint64_t tgs_prof_aprobe_calls(size_t phase)
{
    if (phase >= (size_t)TGS_PROF_APROBE_NPH) return 0;
    return g_pcalls[phase];
}
