#ifndef TGS_PROF_H
#define TGS_PROF_H

#include "tgs.h"

typedef enum {
    TGS_PROF_INTERP = 0,
    TGS_PROF_SHAPE = 1,
    TGS_PROF_TRIM = 2,
    TGS_PROF_PAINT = 3,
    TGS_PROF_BLIT = 4,
    TGS_PROF_CLONE = 5,
    TGS_PROF_PCMD = 6,
    TGS_PROF_PSTYLE = 7,
    TGS_PROF_FILL = 8,
    TGS_PROF_STRK = 9,
    TGS_PROF_PREP = 10,
    TGS_PROF_SPREP = 11,
    TGS_PROF_SRAS = 12,
    TGS_PROF_FPREP = 13,
    TGS_PROF_FRAS = 14,
    TGS_PROF_FROW = 15,
    TGS_PROF_RC = 16,
    TGS_PROF_RS = 17,
    TGS_PROF_RW = 18,
    TGS_PROF_SCALLS = 19,
    TGS_PROF_SSTABLE = 20,
    TGS_PROF_RACT = 21,
    TGS_PROF_RINIT = 22,
    TGS_PROF_RZC = 23,
    TGS_PROF_FROWM = 24,
    TGS_PROF_FROWG = 25,
    TGS_PROF_FROWX = 26,
    TGS_PROF_FROWU = 27,
    TGS_PROF_FROWUL = 28,
    TGS_PROF_FROWUR = 29,
    TGS_PROF_COVROW = 30,
    TGS_PROF_SRASDL = 31,
    TGS_PROF_SRASSW = 32,
    TGS_PROF_FROWUS = 33,
    TGS_PROF_ADL = 34,
    TGS_PROF_ASW = 35,
    TGS_PROF_SSORT = 36,
    TGS_PROF_REPC = 37,
    TGS_PROF_XFRM = 38,
    TGS_PROF_KEYS = 39,
    TGS_PROF_SPTS = 40,
    TGS_PROF_SINP = 41,
    TGS_PROF_FPTS = 42,
    TGS_PROF_PROW = 43,
    TGS_PROF_RSRC = 44,
    TGS_PROF_SPANSHORT = 45,
    TGS_PROF_SPANSHORTPX = 46,
    TGS_PROF_SPANPXP = 47,
    TGS_PROF_BLEND0 = 48,
    TGS_PROF_RS255 = 67,
    TGS_PROF_RPX255 = 68,
    TGS_PROF_FS255 = 69,
    TGS_PROF_FPX255 = 70,
    TGS_PROF_COVHIT = 71,
    TGS_PROF_SRCHIT = 72,
    TGS_PROF_PCHK = 73,
    TGS_PROF_PCNV = 74,
    TGS_PROF_PCS = 75,
    TGS_PROF_PCPX = 76,
    TGS_PROF_PCBY = 77,
    TGS_PROF_PCROW = 78,
    TGS_PROF_DUPKEY = 79,
    TGS_PROF_SIGP = 80,
    TGS_PROF_SIGHIT = 81,
    TGS_PROF_SIGB = 82,
    TGS_PROF_SWE1 = 83,
    TGS_PROF_SWE2 = 84,
    TGS_PROF_SWE3 = 85,
    TGS_PROF_DRAW = 86,
    TGS_PROF_MASKR = 87,
    TGS_PROF_PAINTS = 88,
    TGS_PROF_PAINTSP = 89,
    TGS_PROF_PAINTF = 90,
    TGS_PROF_SOLIDPX = 91,
    TGS_PROF_GRADPX = 92,
    TGS_PROF_SOLIDSP = 93,
    TGS_PROF_GRADSP = 94,
    TGS_PROF_RCALLS = 95,
    TGS_PROF_RACC = 96,
    TGS_PROF_RCDEP = 97,
    TGS_PROF_RCSW = 98,
    TGS_PROF_RCCAP = 99,
    TGS_PROF_XHIT = 100,
    TGS_PROF_XMISS = 101,
    TGS_PROF_XPT = 102,
    TGS_PROF_CINS = 103,
    TGS_PROF_CATT = 104,
    TGS_PROF_CFRZ = 105,
    TGS_PROF_CROT = 106,
#if defined(TGS_PROF)
    TGS_PROF_COUNT = 107
#else
    TGS_PROF_COUNT = 19
#endif
} TgsProfTag;

typedef struct {
    double ms;
    const char *name;
} TgsProfTotal;

typedef enum {
    TGS_PROF_APROBE_OTHER = 0,
    TGS_PROF_APROBE_WALK = 1,
    TGS_PROF_APROBE_PROP = 2,
    TGS_PROF_APROBE_DRAW = 3,
    TGS_PROF_APROBE_AFILL = 4,
    TGS_PROF_APROBE_ASTROKE = 5,
    TGS_PROF_APROBE_FLAT = 6,
    TGS_PROF_APROBE_LUT = 7,
    TGS_PROF_APROBE_SWEEP = 8,
    TGS_PROF_APROBE_COV = 9,
    TGS_PROF_APROBE_KEYS = 10,
    TGS_PROF_APROBE_RESERVE = 11,
    TGS_PROF_APROBE_NPH = 12
} TgsProfAprobePhase;

typedef struct {
    size_t prev;
} TgsProfAprobeGuard;

double tgs_clock_now(void);

#if defined(TGS_PROF)

double tgs_prof_now(void);
void tgs_prof_count(size_t id, uint64_t val);
void tgs_prof_add(size_t id, double t0);
void tgs_prof_reset(void);
void tgs_prof_totals(TgsProfTotal *out);
void tgs_prof_set_clock(double (*clock)(void));
TgsProfAprobeGuard tgs_prof_aprobe_enter(size_t p);
void tgs_prof_aprobe_guard_drop(TgsProfAprobeGuard guard);
void tgs_prof_aprobe_tag(size_t bytes);
void tgs_prof_aprobe_reset(void);
uint64_t tgs_prof_aprobe_bytes(size_t phase);
uint64_t tgs_prof_aprobe_calls(size_t phase);

#else

static inline TgsProfAprobeGuard tgs_prof_aprobe_guard_none(void)
{
    TgsProfAprobeGuard g;
    g.prev = 0;
    return g;
}

static inline void tgs_prof_totals_noop(TgsProfTotal *out)
{
    size_t i;
    for (i = 0; i < (size_t)TGS_PROF_COUNT; i++) {
        out[i].ms = 0.0;
        out[i].name = "";
    }
}

#define tgs_prof_now() 0.0
#define tgs_prof_count(id, val) ((void)(id), (void)(val))
#define tgs_prof_add(id, t0) ((void)(id), (void)(t0))
#define tgs_prof_reset() ((void)0)
#define tgs_prof_totals(out) tgs_prof_totals_noop(out)
#define tgs_prof_aprobe_enter(p) ((void)(p), tgs_prof_aprobe_guard_none())
#define tgs_prof_aprobe_guard_drop(g) ((void)(g))
#define tgs_prof_aprobe_tag(bytes) ((void)(bytes))
#define tgs_prof_aprobe_reset() ((void)0)
#define tgs_prof_aprobe_bytes(phase) ((void)(phase), (uint64_t)0)
#define tgs_prof_aprobe_calls(phase) ((void)(phase), (uint64_t)0)

#endif

#endif
