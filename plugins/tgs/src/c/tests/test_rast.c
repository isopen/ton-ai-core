#include "../src/tgs_rast.h"
#include "../src/tgs_gradlut.h"
#include "../src/tgs_cov_cache.h"
#include "../src/tgs_render.h"
#include <stdio.h>
#include <string.h>

static int failures = 0;

static void check(bool condition, const char *label)
{
    if (!condition) {
        failures++;
        printf("FAIL %s\n", label);
    }
}

static void check_u32(uint32_t got, uint32_t exp, const char *label)
{
    if (got != exp) {
        failures++;
        printf("FAIL %s got %08x exp %08x\n", label, got, exp);
    }
}

static void check_u64(uint64_t got, uint64_t exp, const char *label)
{
    if (got != exp) {
        failures++;
        printf("FAIL %s got %016llx exp %016llx\n", label, (unsigned long long)got, (unsigned long long)exp);
    }
}

static uint32_t fbits(float f)
{
    uint32_t b;
    memcpy(&b, &f, sizeof b);
    return b;
}

static uint64_t fnv(const uint8_t *data, size_t len)
{
    uint64_t h = 0xcbf29ce484222325ull;
    for (size_t i = 0; i < len; i++) {
        h ^= (uint64_t)data[i];
        h *= 0x100000001b3ull;
    }
    return h;
}

static void check_chk(const char *name, const uint8_t *data, size_t len, uint64_t exp)
{
    uint64_t got = fnv(data, len);
    if (got != exp) {
        failures++;
        printf("FAIL %s got %016llx exp %016llx\n", name, (unsigned long long)got, (unsigned long long)exp);
    }
}

static TgsGradlutGradStops stops1(void)
{
    TgsGradlutGradStops s;
    tgs_gradlut_stops_init(&s);
    tgs_gradlut_stops_push_color(&s, 0.0f, 1.0f, 0.0f, 0.0f);
    tgs_gradlut_stops_push_color(&s, 0.5f, 0.0f, 1.0f, 0.0f);
    tgs_gradlut_stops_push_color(&s, 1.0f, 0.0f, 0.0f, 1.0f);
    tgs_gradlut_stops_push_alpha(&s, 0.0f, 0.2f);
    tgs_gradlut_stops_push_alpha(&s, 1.0f, 0.9f);
    s.alpha = 0.8f;
    return s;
}

static TgsGradlutGradStops stops2(void)
{
    TgsGradlutGradStops s;
    tgs_gradlut_stops_init(&s);
    tgs_gradlut_stops_push_color(&s, 0.7f, 1.0f, 0.0f, 0.0f);
    tgs_gradlut_stops_push_color(&s, 0.2f, 0.0f, 1.0f, 0.0f);
    tgs_gradlut_stops_push_alpha(&s, 0.9f, 0.5f);
    tgs_gradlut_stops_push_alpha(&s, 0.1f, 1.0f);
    s.alpha = 1.0f;
    return s;
}

static TgsRenderPc pc_m(double x, double y)
{
    TgsRenderPc p;
    p.kind = TGS_RENDER_PC_M;
    p.v[0] = x;
    p.v[1] = y;
    return p;
}

static TgsRenderPc pc_l(double x, double y)
{
    TgsRenderPc p;
    p.kind = TGS_RENDER_PC_L;
    p.v[0] = x;
    p.v[1] = y;
    return p;
}

static TgsRenderPc pc_z(void)
{
    TgsRenderPc p;
    p.kind = TGS_RENDER_PC_Z;
    for (size_t i = 0; i < 6; i++) p.v[i] = 0.0;
    return p;
}

static size_t rect_cmds(TgsRenderPc *out, double x0, double y0, double x1, double y1)
{
    out[0] = pc_m(x0, y0);
    out[1] = pc_l(x1, y0);
    out[2] = pc_l(x1, y1);
    out[3] = pc_l(x0, y1);
    out[4] = pc_z();
    return 5;
}

static TgsRastRgbaF rgba(float r, float g, float b, float a)
{
    TgsRastRgbaF c;
    c.r = r;
    c.g = g;
    c.b = b;
    c.a = a;
    return c;
}

static void gradlut_probe(void)
{
    static const float ts[7] = {-0.5f, 0.0f, 0.25f, 0.5f, 0.75f, 1.0f, 1.5f};
    static const uint32_t exp[7][5] = {
        {0xbf000000u, 0x3f800000u, 0x00000000u, 0x00000000u, 0x3e23d70bu},
        {0x00000000u, 0x3f800000u, 0x00000000u, 0x00000000u, 0x3e23d70bu},
        {0x3e800000u, 0x3f000000u, 0x3f000000u, 0x00000000u, 0x3e99999au},
        {0x3f000000u, 0x00000000u, 0x3f800000u, 0x00000000u, 0x3ee147afu},
        {0x3f400000u, 0x00000000u, 0x3f000000u, 0x3f000000u, 0x3f147ae1u},
        {0x3f800000u, 0x00000000u, 0x00000000u, 0x3f800000u, 0x3f3851ebu},
        {0x3fc00000u, 0x00000000u, 0x00000000u, 0x3f800000u, 0x3f3851ebu},
    };
    TgsGradlutGradStops s = stops1();
    for (size_t i = 0; i < 7; i++) {
        TgsGradlutRgbaF c = tgs_gradlut_sample_rgba(&s, ts[i]);
        check_u32(fbits(ts[i]), exp[i][0], "sample t bits");
        check_u32(fbits(c.r), exp[i][1], "sample r");
        check_u32(fbits(c.g), exp[i][2], "sample g");
        check_u32(fbits(c.b), exp[i][3], "sample b");
        check_u32(fbits(c.a), exp[i][4], "sample a");
    }
    static const size_t lidx[5] = {0, 100, 511, 700, 1023};
    static const uint32_t lexp[5][4] = {
        {0x3f800000u, 0x00000000u, 0x00000000u, 0x3e23d70bu},
        {0x3f4df37du, 0x3e48320du, 0x00000000u, 0x3e5be50fu},
        {0x3a802000u, 0x3f7fbff0u, 0x00000000u, 0x3ee123cfu},
        {0x00000000u, 0x3f21a86au, 0x3ebcaf2cu, 0x3f0b0e49u},
        {0x00000000u, 0x00000000u, 0x3f800000u, 0x3f3851ebu},
    };
    TgsGradlutLut *lut = tgs_gradlut_lut_of(&s);
    const float *lp = tgs_gradlut_lut_ptr(lut);
    for (size_t i = 0; i < 5; i++) {
        for (size_t k = 0; k < 4; k++) check_u32(fbits(lp[lidx[i] * 4 + k]), lexp[i][k], "lut entry");
    }
    tgs_gradlut_lut_release(lut);
    bool opaque = true;
    TgsGradlutLutPix *pix = tgs_gradlut_lut_pix_and_opaque(&s, &opaque);
    check(!opaque, "pix opaque false");
    const uint32_t *pd = tgs_gradlut_lut_pix_data(pix);
    static const uint32_t pexp[5] = {0x29000029u, 0x37000b2cu, 0x70007000u, 0x8b335700u, 0xb8b80000u};
    for (size_t i = 0; i < 5; i++) check_u32(pd[lidx[i]], pexp[i], "pix entry");
    tgs_gradlut_lut_pix_release(pix);
    check(tgs_gradlut_lut_index(0.123f) == 126, "lut index 0.123");
    check(tgs_gradlut_lut_index(-1.0f) == 0, "lut index -1");
    check(tgs_gradlut_lut_index(2.0f) == 1023, "lut index 2");
    check(tgs_gradlut_lut_index(0.5f) == 512, "lut index 0.5");
    TgsGradlutRgbaF col = rgba(0.2f, 0.4f, 0.6f, 0.8f);
    check_u32(tgs_gradlut_solid_col_u32(&col), 0xcc996633u, "solid col");
    TgsGradlutGradStops s2 = stops2();
    static const uint32_t s2t[3][4] = {
        {0x3f800000u, 0x00000000u, 0x00000000u, 0x3f000000u},
        {0x3f800000u, 0x00000000u, 0x00000000u, 0x3f000000u},
        {0x00000000u, 0x3f800000u, 0x00000000u, 0x3f800000u},
    };
    for (size_t i = 0; i < 3; i++) {
        TgsGradlutRgbaF c = tgs_gradlut_sample_rgba(&s2, i == 0 ? 0.0f : i == 1 ? 0.5f : 1.0f);
        check_u32(fbits(c.r), s2t[i][0], "sample2 r");
        check_u32(fbits(c.g), s2t[i][1], "sample2 g");
        check_u32(fbits(c.b), s2t[i][2], "sample2 a");
        check_u32(fbits(c.a), s2t[i][3], "sample2 alpha");
    }
    static const size_t l2idx[3] = {0, 512, 1023};
    static const uint32_t l2exp[3][4] = {
        {0x3f800000u, 0x00000000u, 0x00000000u, 0x3f000000u},
        {0x3f800000u, 0x00000000u, 0x00000000u, 0x3f000000u},
        {0x00000000u, 0x3f800000u, 0x00000000u, 0x3f800000u},
    };
    TgsGradlutLut *lut2 = tgs_gradlut_lut_of(&s2);
    const float *lp2 = tgs_gradlut_lut_ptr(lut2);
    for (size_t i = 0; i < 3; i++) {
        for (size_t k = 0; k < 4; k++) check_u32(fbits(lp2[l2idx[i] * 4 + k]), l2exp[i][k], "lut2 entry");
    }
    tgs_gradlut_lut_release(lut2);
    tgs_gradlut_stops_free(&s);
    tgs_gradlut_stops_free(&s2);
}

static void fill_cases(void)
{
    TgsRastPaintStyle style;
    TgsRenderPc cmds[10];
    TgsRastPixBuf pix;

    check(tgs_rast_pixbuf_init(&pix, 16, 16), "init rect");
    size_t n = rect_cmds(cmds, 2.0, 2.0, 10.0, 10.0);
    tgs_rast_paint_style_solid(&style, rgba(1.0f, 1.0f, 1.0f, 1.0f));
    tgs_rast_fill(&pix, cmds, n, false, &style);
    check_chk("fill_rect", pix.data, 16 * 16 * 4, 0x37fb7d9e7fe6dc25ull);
    tgs_rast_pixbuf_free(&pix);

    check(tgs_rast_pixbuf_init(&pix, 16, 16), "init tri");
    cmds[0] = pc_m(2.0, 2.0);
    cmds[1] = pc_l(14.0, 2.0);
    cmds[2] = pc_l(2.0, 14.0);
    cmds[3] = pc_z();
    tgs_rast_paint_style_solid(&style, rgba(0.25f, 0.5f, 0.75f, 1.0f));
    tgs_rast_fill(&pix, cmds, 4, false, &style);
    check_chk("fill_tri", pix.data, 16 * 16 * 4, 0x4f3ca6422bd32a11ull);
    tgs_rast_pixbuf_free(&pix);

    check(tgs_rast_pixbuf_init(&pix, 16, 16), "init half");
    n = rect_cmds(cmds, 2.5, 2.5, 12.5, 12.5);
    tgs_rast_paint_style_solid(&style, rgba(1.0f, 0.5f, 0.0f, 0.75f));
    tgs_rast_fill(&pix, cmds, n, false, &style);
    check_chk("fill_half", pix.data, 16 * 16 * 4, 0x44f2de25092cf4c3ull);
    tgs_rast_pixbuf_free(&pix);

    cmds[0] = pc_m(2.0, 2.0);
    cmds[1] = pc_l(12.0, 2.0);
    cmds[2] = pc_l(12.0, 12.0);
    cmds[3] = pc_l(2.0, 12.0);
    cmds[4] = pc_z();
    cmds[5] = pc_m(4.0, 4.0);
    cmds[6] = pc_l(10.0, 4.0);
    cmds[7] = pc_l(10.0, 10.0);
    cmds[8] = pc_l(4.0, 10.0);
    cmds[9] = pc_z();
    tgs_rast_paint_style_solid(&style, rgba(1.0f, 0.0f, 0.0f, 1.0f));
    check(tgs_rast_pixbuf_init(&pix, 16, 16), "init ring nz");
    tgs_rast_fill(&pix, cmds, 10, false, &style);
    check_chk("fill_ring_nonzero", pix.data, 16 * 16 * 4, 0x95e71d2e024aed9dull);
    tgs_rast_pixbuf_free(&pix);
    check(tgs_rast_pixbuf_init(&pix, 16, 16), "init ring eo");
    tgs_rast_fill(&pix, cmds, 10, true, &style);
    check_chk("fill_ring_evenodd", pix.data, 16 * 16 * 4, 0xc352e7da8908c8a5ull);
    tgs_rast_pixbuf_free(&pix);

    check(tgs_rast_pixbuf_init(&pix, 16, 16), "init clip");
    float quad[4][2] = {{0.0f, 0.0f}, {8.0f, 0.0f}, {8.0f, 16.0f}, {0.0f, 16.0f}};
    tgs_rast_clip_push(quad);
    n = rect_cmds(cmds, 2.0, 2.0, 12.0, 12.0);
    tgs_rast_paint_style_solid(&style, rgba(1.0f, 1.0f, 1.0f, 1.0f));
    tgs_rast_fill(&pix, cmds, n, false, &style);
    tgs_rast_clip_pop();
    check_chk("fill_clip", pix.data, 16 * 16 * 4, 0xc84342bf2062b335ull);
    tgs_rast_pixbuf_free(&pix);

    check(tgs_rast_pixbuf_init(&pix, 8, 8), "init mult");
    for (size_t i = 0; i < 64; i++) {
        pix.data[i * 4] = (uint8_t)((i * 7 + 3) & 255);
        pix.data[i * 4 + 1] = (uint8_t)((i * 13 + 5) & 255);
        pix.data[i * 4 + 2] = (uint8_t)((i * 29 + 11) & 255);
        pix.data[i * 4 + 3] = (uint8_t)(128 + ((i * 11) & 127));
    }
    tgs_rast_pixbuf_mark_all(&pix);
    n = rect_cmds(cmds, 1.0, 1.0, 7.0, 7.0);
    tgs_rast_paint_style_solid(&style, rgba(1.0f, 0.0f, 0.0f, 0.8f));
    tgs_rast_fill_with(&pix, cmds, n, false, &style, TGS_RAST_BLEND_MULTIPLY, 0.5);
    check_chk("fill_multiply", pix.data, 8 * 8 * 4, 0x4d4a8c9f978e5ec5ull);
    tgs_rast_pixbuf_free(&pix);

    TgsGradlutGradStops s1 = stops1();
    check(tgs_rast_pixbuf_init(&pix, 16, 16), "init linear");
    n = rect_cmds(cmds, 2.0, 2.0, 14.0, 14.0);
    tgs_rast_paint_style_linear(&style, 2.0f, 2.0f, 14.0f, 14.0f, &s1);
    tgs_rast_fill(&pix, cmds, n, false, &style);
    check_chk("fill_linear", pix.data, 16 * 16 * 4, 0x1ef32acc68a75f2bull);
    tgs_rast_pixbuf_free(&pix);

    check(tgs_rast_pixbuf_init(&pix, 16, 16), "init radial");
    n = rect_cmds(cmds, 0.0, 0.0, 16.0, 16.0);
    TgsRastRadialMap map;
    map.ia = 1.0f;
    map.ib = 0.0f;
    map.ic = 0.0f;
    map.id = 1.0f;
    map.ox = -8.0f;
    map.oy = -8.0f;
    map.inv_r = 0.125f;
    tgs_rast_paint_style_radial(&style, map, &s1);
    tgs_rast_fill(&pix, cmds, n, false, &style);
    check_chk("fill_radial", pix.data, 16 * 16 * 4, 0x118337b7107be6d5ull);
    tgs_rast_pixbuf_free(&pix);

    check(tgs_rast_pixbuf_init(&pix, 16, 16), "init offscreen");
    n = rect_cmds(cmds, -5.0, -5.0, 20.0, 20.0);
    tgs_rast_paint_style_solid(&style, rgba(0.5f, 0.25f, 1.0f, 1.0f));
    tgs_rast_fill(&pix, cmds, n, false, &style);
    check_chk("fill_offscreen", pix.data, 16 * 16 * 4, 0xda480eb66ddb4d25ull);
    tgs_rast_pixbuf_free(&pix);
    tgs_gradlut_stops_free(&s1);
}

static void stroke_cases(void)
{
    TgsRastPaintStyle style;
    TgsRastPixBuf pix;
    TgsRenderPc cmds[3];
    tgs_rast_paint_style_solid(&style, rgba(1.0f, 1.0f, 1.0f, 1.0f));
    check(tgs_rast_pixbuf_init(&pix, 20, 20), "init stroke miter");
    cmds[0] = pc_m(3.0, 10.0);
    cmds[1] = pc_l(10.0, 4.0);
    cmds[2] = pc_l(17.0, 10.0);
    tgs_rast_stroke(&pix, cmds, 3, 4.0, 1, 1, 4.0, &style, TGS_RAST_BLEND_SRC_OVER);
    check_chk("stroke_miter", pix.data, 20 * 20 * 4, 0x66a12744e1735101ull);
    tgs_rast_pixbuf_free(&pix);

    check(tgs_rast_pixbuf_init(&pix, 20, 20), "init stroke line");
    cmds[0] = pc_m(4.0, 10.0);
    cmds[1] = pc_l(16.0, 10.0);
    tgs_rast_stroke(&pix, cmds, 2, 5.0, 1, 1, 4.0, &style, TGS_RAST_BLEND_SRC_OVER);
    check_chk("stroke_line", pix.data, 20 * 20 * 4, 0xe9be76784cf6eb65ull);
    tgs_rast_pixbuf_free(&pix);

    TgsRenderPc closed[5];
    closed[0] = pc_m(4.0, 10.0);
    closed[1] = pc_l(10.0, 4.0);
    closed[2] = pc_l(16.0, 10.0);
    closed[3] = pc_l(10.0, 16.0);
    closed[4] = pc_z();
    check(tgs_rast_pixbuf_init(&pix, 20, 20), "init stroke closed");
    tgs_rast_stroke(&pix, closed, 5, 3.0, 1, 1, 4.0, &style, TGS_RAST_BLEND_SRC_OVER);
    check_chk("stroke_closed", pix.data, 20 * 20 * 4, 0x568e255daab7463dull);
    tgs_rast_pixbuf_free(&pix);

    TgsRenderPc gap[4];
    gap[0] = pc_m(2.0, 2.0);
    gap[1] = pc_l(8.0, 2.0);
    gap[2] = pc_l(8.0, 2.0);
    gap[3] = pc_l(14.0, 2.0);
    check(tgs_rast_pixbuf_init(&pix, 20, 20), "init stroke gap");
    tgs_rast_stroke(&pix, gap, 4, 4.0, 1, 1, 4.0, &style, TGS_RAST_BLEND_SRC_OVER);
    check_chk("stroke_gap", pix.data, 20 * 20 * 4, 0x7fb97b8d708f2165ull);
    tgs_rast_pixbuf_free(&pix);
}

static void pat_src(TgsRastPixBuf *b)
{
    for (size_t i = 0; i < 64; i++) {
        b->data[i * 4] = (uint8_t)((i * 7 + 3) & 255);
        b->data[i * 4 + 1] = (uint8_t)((i * 13 + 5) & 255);
        b->data[i * 4 + 2] = (uint8_t)((i * 29 + 11) & 255);
        b->data[i * 4 + 3] = (uint8_t)(128 + ((i * 11) & 127));
    }
    tgs_rast_pixbuf_mark_all(b);
}

static void pat_dst(TgsRastPixBuf *b)
{
    for (size_t i = 0; i < 64; i++) {
        b->data[i * 4] = (uint8_t)((i * 5 + 1) & 255);
        b->data[i * 4 + 1] = (uint8_t)((i * 3 + 7) & 255);
        b->data[i * 4 + 2] = (uint8_t)((i * 19 + 2) & 255);
        b->data[i * 4 + 3] = (uint8_t)(128 + ((i * 17) & 127));
    }
    tgs_rast_pixbuf_mark_all(b);
}

static void blit_cases(void)
{
    TgsRastPixBuf src;
    check(tgs_rast_pixbuf_init(&src, 8, 8), "init src");
    pat_src(&src);
    TgsRastPixBuf d;
    check(tgs_rast_pixbuf_init(&d, 8, 8), "init dst");
    pat_dst(&d);
    tgs_rast_blit(&src, &d, TGS_RAST_BLEND_SRC_OVER, 1.0);
    check_chk("blit_srcover", d.data, 8 * 8 * 4, 0x402b6353c5b32602ull);
    tgs_rast_pixbuf_free(&d);
    check(tgs_rast_pixbuf_init(&d, 8, 8), "init dst2");
    pat_dst(&d);
    tgs_rast_blit(&src, &d, TGS_RAST_BLEND_SRC_OVER, 0.5);
    check_chk("blit_srcover_half", d.data, 8 * 8 * 4, 0xbbe9efa8b395c745ull);
    tgs_rast_pixbuf_free(&d);
    check(tgs_rast_pixbuf_init(&d, 8, 8), "init dst3");
    pat_dst(&d);
    tgs_rast_blit(&src, &d, TGS_RAST_BLEND_DEST_IN, 1.0);
    check_chk("blit_destin", d.data, 8 * 8 * 4, 0xd6210ae92eb520cbull);
    tgs_rast_pixbuf_free(&d);
    check(tgs_rast_pixbuf_init(&d, 8, 8), "init dst4");
    pat_dst(&d);
    tgs_rast_blit(&src, &d, TGS_RAST_BLEND_DEST_OUT, 1.0);
    check_chk("blit_destout", d.data, 8 * 8 * 4, 0xd3930c75f7f63dd7ull);
    tgs_rast_pixbuf_free(&d);
    size_t ap_len = 0;
    uint8_t *ap = tgs_rast_alpha_plane(&src, &ap_len);
    check(ap_len == 64, "alpha plane len");
    check_chk("alpha_plane", ap, ap_len, 0xb067fbb04762f0a5ull);
    check(tgs_rast_pixbuf_init(&d, 8, 8), "init dst5");
    pat_dst(&d);
    tgs_rast_blit_dest_in_u8(ap, ap_len, &d);
    check_chk("blit_destin_u8", d.data, 8 * 8 * 4, 0xd6210ae92eb520cbull);
    tgs_rast_pixbuf_free(&d);
    tgs_free(ap, ap_len);
    tgs_rast_pixbuf_free(&src);
}

static void luma_case(void)
{
    TgsRastPixBuf b;
    check(tgs_rast_pixbuf_init(&b, 4, 4), "init luma");
    for (size_t i = 0; i < 16; i++) {
        b.data[i * 4] = (uint8_t)((i * 31 + 9) & 255);
        b.data[i * 4 + 1] = (uint8_t)((i * 17 + 4) & 255);
        b.data[i * 4 + 2] = (uint8_t)((i * 23 + 6) & 255);
        b.data[i * 4 + 3] = (uint8_t)((i * 37 + 20) & 255);
    }
    tgs_rast_pixbuf_mark_all(&b);
    tgs_rast_apply_luma(&b);
    check_chk("apply_luma", b.data, 4 * 4 * 4, 0xa9888ba400fe5e35ull);
    tgs_rast_pixbuf_free(&b);
}

static void mask_cases(void)
{
    TgsRenderPc cmds[5];
    size_t n = rect_cmds(cmds, 2.0, 2.0, 10.0, 10.0);
    TgsRastSpanVec spans = tgs_rast_mask_spans(16, 16, cmds, n, false);
    check(spans.len == 8, "mask spans len");
    if (spans.len == 8) {
        for (size_t i = 0; i < 8; i++) {
            check_u64(spans.ptr[i], 0x00002000020008ffull + ((uint64_t)i << 44), "mask span");
        }
    }
    TgsRastPixBuf content;
    check(tgs_rast_pixbuf_init(&content, 16, 16), "init content");
    for (size_t i = 0; i < 256; i++) {
        content.data[i * 4] = 100;
        content.data[i * 4 + 1] = 150;
        content.data[i * 4 + 2] = 200;
        content.data[i * 4 + 3] = 255;
    }
    tgs_rast_pixbuf_mark_all(&content);
    tgs_rast_modulate_mask_spans(&content, spans.ptr, spans.len, false, false, 200);
    check_chk("modulate_mask", content.data, 16 * 16 * 4, 0xb95ff856f65cada5ull);
    tgs_rast_pixbuf_free(&content);
    tgs_rast_span_vec_free(spans);

    TgsRenderPc wide[5];
    size_t wn = rect_cmds(wide, -5.0, -5.0, 20.0, 20.0);
    TgsRastSpanVec wspans = tgs_rast_mask_spans(16, 16, wide, wn, false);
    static uint8_t span_bytes[4096];
    size_t span_bytes_len = 0;
    for (size_t i = 0; i < wspans.len && span_bytes_len + 8 <= sizeof span_bytes; i++) {
        uint64_t s = wspans.ptr[i];
        for (size_t k = 0; k < 8; k++) span_bytes[span_bytes_len++] = (uint8_t)(s >> (k * 8));
    }
    check_chk("mask_offscreen", span_bytes, span_bytes_len, 0xf56413dc0643ad25ull);
    tgs_rast_span_vec_free(wspans);
}

static void replay_case(void)
{
    TgsRenderPc cmds[5];
    size_t n = rect_cmds(cmds, 3.0, 3.0, 11.0, 11.0);
    TgsRastPaintStyle style;
    tgs_rast_paint_style_solid(&style, rgba(0.8f, 0.4f, 0.2f, 0.9f));
    tgs_cov_cache_cache_all_off(false);
    tgs_cov_cache_probe_reset();
    TgsRastPixBuf fresh;
    check(tgs_rast_pixbuf_init(&fresh, 16, 16), "init replay fresh");
    tgs_rast_fill(&fresh, cmds, n, false, &style);
    uint64_t expect = fnv(fresh.data, 16 * 16 * 4);
    tgs_cov_cache_frame_tick(16, 16);
    TgsRastPixBuf cap;
    check(tgs_rast_pixbuf_init(&cap, 16, 16), "init replay cap");
    tgs_rast_fill(&cap, cmds, n, false, &style);
    check_u64(fnv(cap.data, 16 * 16 * 4), expect, "capture equals fresh");
    tgs_cov_cache_frame_tick(16, 16);
    TgsRastPixBuf rep;
    check(tgs_rast_pixbuf_init(&rep, 16, 16), "init replay rep");
    tgs_rast_fill(&rep, cmds, n, false, &style);
    check_u64(fnv(rep.data, 16 * 16 * 4), expect, "replay equals fresh");
    tgs_rast_pixbuf_free(&rep);
    tgs_rast_pixbuf_free(&cap);
    tgs_rast_pixbuf_free(&fresh);
}

int main(void)
{
    tgs_cov_cache_cache_all_off(true);
    gradlut_probe();
    fill_cases();
    stroke_cases();
    blit_cases();
    luma_case();
    mask_cases();
    replay_case();
    if (failures != 0) {
        printf("%d failures\n", failures);
        return 1;
    }
    printf("test_rast: all checks passed\n");
    return 0;
}
