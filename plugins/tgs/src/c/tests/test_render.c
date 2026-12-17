#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "../src/tgs_render.h"
#include "../src/tgs_parser.h"
#include "../src/tgs_framesig.h"
#include "../src/tgs_rast.h"

static int g_fail;

#define CHECK(cond, msg) \
    do { \
        if (!(cond)) { \
            printf("FAIL %s (%s:%d)\n", msg, __FILE__, __LINE__); \
            g_fail++; \
        } \
    } while (0)

static uint64_t fnv1a(const uint8_t *data, size_t len)
{
    uint64_t h = 0xcbf29ce484222325ULL;
    for (size_t i = 0; i < len; i++) {
        h ^= (uint64_t)data[i];
        h *= 0x100000001b3ULL;
    }
    return h;
}

static bool bits_eq(double v, uint64_t bits)
{
    uint64_t b;
    memcpy(&b, &v, sizeof b);
    return b == bits;
}

static bool approx(double a, double b)
{
    double d = a - b;
    if (d < 0) d = -d;
    return d < 1e-6;
}

static char *read_fixture(const char *name, size_t *out_len)
{
    const char *prefixes[] = {"tests/fixtures/", "../tests/fixtures/", "../../tests/fixtures/",
                              "plugins/tgs/src/c/tests/fixtures/"};
    char path[512];
    for (size_t i = 0; i < sizeof(prefixes) / sizeof(prefixes[0]); i++) {
        snprintf(path, sizeof path, "%s%s", prefixes[i], name);
        FILE *f = fopen(path, "rb");
        if (!f) continue;
        fseek(f, 0, SEEK_END);
        long size = ftell(f);
        fseek(f, 0, SEEK_SET);
        if (size < 0) {
            fclose(f);
            return 0;
        }
        char *buf = (char *)malloc((size_t)size + 1);
        if (!buf) {
            fclose(f);
            return 0;
        }
        size_t got = fread(buf, 1, (size_t)size, f);
        fclose(f);
        buf[got] = 0;
        *out_len = got;
        return buf;
    }
    return 0;
}

typedef struct {
    char *json;
    TgsParserModel *model;
    const TgsTypesAnimation *anim;
    TgsRenderInstance *inst;
    TgsRastPixBuf pix;
    uint32_t size;
} RenderCase;

static bool case_open(RenderCase *c, const char *name, uint32_t size)
{
    memset(c, 0, sizeof *c);
    size_t len = 0;
    c->json = read_fixture(name, &len);
    if (!c->json) return false;
    c->model = tgs_parser_parse(c->json, len, 0);
    if (!c->model) return false;
    c->anim = tgs_parser_model_animation(c->model);
    c->inst = tgs_render_instance_new_shared(c->anim);
    if (!c->inst) return false;
    if (!tgs_rast_pixbuf_init(&c->pix, size, size)) return false;
    c->size = size;
    return true;
}

static void case_close(RenderCase *c)
{
    if (c->pix.data) tgs_rast_pixbuf_free(&c->pix);
    if (c->inst) tgs_render_instance_free(c->inst);
    if (c->model) tgs_parser_model_free(c->model);
    if (c->json) free(c->json);
    memset(c, 0, sizeof *c);
}

static uint64_t case_hash_at(RenderCase *c, double frame)
{
    tgs_render_instance_render_frame_into(c->inst, &c->pix, frame);
    return fnv1a(c->pix.data, (size_t)c->size * c->size * 4);
}

typedef struct {
    const char *name;
    size_t count;
    double frames[3];
    uint64_t hashes[3];
} HashExpect;

static const HashExpect k_hash_cases[] = {
    {"blend.json", 3, {0.0, 5.0, 10.0}, {14087063942691018973ULL, 14087063942691018973ULL, 14087063942691018973ULL}},
    {"clip.json", 3, {0.0, 5.0, 10.0}, {14449308870247682469ULL, 14449308870247682469ULL, 14449308870247682469ULL}},
    {"keyframes.json", 3, {0.0, 5.0, 10.0}, {5501659482293867306ULL, 6426203234511131772ULL, 10427513452237032859ULL}},
    {"mask.json", 3, {0.0, 5.0, 10.0}, {15649579548563570597ULL, 15649579548563570597ULL, 15649579548563570597ULL}},
    {"matte_alpha.json", 3, {0.0, 5.0, 10.0}, {18130914251490251637ULL, 18130914251490251637ULL, 18130914251490251637ULL}},
    {"matte_luma.json", 3, {0.0, 5.0, 10.0}, {11248824735641314085ULL, 11248824735641314085ULL, 11248824735641314085ULL}},
    {"order_hidden.json", 3, {0.0, 5.0, 10.0}, {7826191830293710301ULL, 7826191830293710301ULL, 7826191830293710301ULL}},
    {"parent.json", 3, {0.0, 5.0, 10.0}, {14967897845413890551ULL, 14967897845413890551ULL, 14967897845413890551ULL}},
    {"path_anim.json", 3, {0.0, 5.0, 10.0}, {1017408067384525871ULL, 12751209745273806686ULL, 2787700263252716577ULL}},
    {"path_shape.json", 3, {0.0, 5.0, 10.0}, {13350221235427050436ULL, 13350221235427050436ULL, 13350221235427050436ULL}},
    {"precomp.json", 3, {0.0, 5.0, 10.0}, {15952620395660899435ULL, 15952620395660899435ULL, 15952620395660899435ULL}},
    {"repeater.json", 3, {0.0, 5.0, 10.0}, {1053085912087754457ULL, 1053085912087754457ULL, 1053085912087754457ULL}},
    {"shape_basic.json", 3, {0.0, 5.0, 10.0}, {16144873672101930559ULL, 16144873672101930559ULL, 16144873672101930559ULL}},
    {"star.json", 3, {0.0, 5.0, 10.0}, {8931264278069516018ULL, 8931264278069516018ULL, 8931264278069516018ULL}},
    {"text_image.json", 3, {0.0, 5.0, 10.0}, {11248824735641314085ULL, 11248824735641314085ULL, 11248824735641314085ULL}},
    {"time_remap.json", 3, {0.0, 5.0, 10.0}, {4297629347004853407ULL, 4297629347004853407ULL, 11248824735641314085ULL}},
    {"trim_dash_gradient.json", 3, {0.0, 5.0, 10.0}, {14653390370123428596ULL, 14653390370123428596ULL, 14653390370123428596ULL}},
    {"emoji_wink.json", 3, {0.0, 5.0, 10.0}, {4386529215865596899ULL, 15630966605413989289ULL, 15210049432187106397ULL}},
    {"static_badge.json", 3, {0.0, 5.0, 10.0}, {11248824735641314085ULL, 11248824735641314085ULL, 11248824735641314085ULL}},
    {"emoji_features.json", 3, {0.0, 5.0, 10.0}, {15040351010153553815ULL, 15582791272551340697ULL, 10053448817171040679ULL}},
    {"emoji_shock.json", 3, {0.0, 5.0, 10.0}, {18411884737345445862ULL, 3625717508909527050ULL, 11445918197702236425ULL}},
    {"cache_stress.json", 3, {0.0, 5.0, 10.0}, {15809177111136188860ULL, 9581006086206303103ULL, 7478565585064300007ULL}},
};

static void test_render_hashes(void)
{
    size_t n = sizeof(k_hash_cases) / sizeof(k_hash_cases[0]);
    for (size_t i = 0; i < n; i++) {
        const HashExpect *e = &k_hash_cases[i];
        RenderCase c;
        if (!case_open(&c, e->name, 64)) {
            printf("FAIL cannot open %s\n", e->name);
            g_fail++;
            case_close(&c);
            continue;
        }
        for (size_t k = 0; k < e->count; k++) {
            uint64_t h = case_hash_at(&c, e->frames[k]);
            if (h != e->hashes[k]) {
                printf("FAIL hash %s frame %.1f: got %llu want %llu\n", e->name, e->frames[k],
                       (unsigned long long)h, (unsigned long long)e->hashes[k]);
                g_fail++;
            }
        }
        case_close(&c);
    }
}

static void test_render_repeat_deterministic(void)
{
    RenderCase c;
    if (!case_open(&c, "emoji_wink.json", 64)) {
        CHECK(false, "open emoji_wink for determinism");
        case_close(&c);
        return;
    }
    uint64_t a = case_hash_at(&c, 5.0);
    uint64_t b = case_hash_at(&c, 5.0);
    CHECK(a == b, "repeated render of the same frame is deterministic");
    CHECK(tgs_render_instance_animation(c.inst) == c.anim, "instance exposes its animation");
    case_close(&c);
}

static void test_verts_to_cmds(void)
{
    TgsRenderVert verts[2];
    memset(verts, 0, sizeof verts);
    verts[0].v[0] = 10.0;
    verts[0].v[1] = 10.0;
    verts[0].i[0] = 1.0;
    verts[0].i[1] = 2.0;
    verts[0].o[0] = 3.0;
    verts[0].o[1] = 4.0;
    verts[1].v[0] = 20.0;
    verts[1].v[1] = 20.0;
    verts[1].i[0] = 5.0;
    verts[1].i[1] = 6.0;
    verts[1].o[0] = 7.0;
    verts[1].o[1] = 8.0;
    TgsRenderPathCmds cmds = {0};
    CHECK(tgs_render_verts_to_cmds(verts, 2, true, &cmds), "verts_to_cmds succeeds");
    CHECK(cmds.len == 4, "verts_to_cmds emits M C C Z");
    if (cmds.len == 4) {
        CHECK(cmds.items[0].kind == TGS_RENDER_PC_M, "first command is M");
        CHECK(cmds.items[0].v[0] == 10.0 && cmds.items[0].v[1] == 10.0, "M starts at first vertex");
        CHECK(cmds.items[1].kind == TGS_RENDER_PC_C, "second command is C");
        CHECK(cmds.items[1].v[0] == 13.0 && cmds.items[1].v[1] == 14.0, "C out control from previous vertex");
        CHECK(cmds.items[1].v[2] == 25.0 && cmds.items[1].v[3] == 26.0, "C in control from next vertex");
        CHECK(cmds.items[1].v[4] == 20.0 && cmds.items[1].v[5] == 20.0, "C ends at next vertex");
        CHECK(cmds.items[2].kind == TGS_RENDER_PC_C, "closing command is C");
        CHECK(cmds.items[2].v[0] == 27.0 && cmds.items[2].v[1] == 28.0, "closing out control from last vertex");
        CHECK(cmds.items[2].v[2] == 11.0 && cmds.items[2].v[3] == 12.0, "closing in control from first vertex");
        CHECK(cmds.items[3].kind == TGS_RENDER_PC_Z, "last command is Z");
    }
    tgs_render_path_cmds_free(&cmds);
}

static void test_path_shape_parse(void)
{
    RenderCase c;
    if (!case_open(&c, "path_shape.json", 32)) {
        CHECK(false, "open path_shape");
        case_close(&c);
        return;
    }
    CHECK(c.anim->layers_len == 1, "path_shape has one layer");
    if (c.anim->layers_len == 1 && c.anim->layers[0].shapes_len > 0) {
        TgsRenderPathCmds cmds = {0};
        CHECK(tgs_render_shape_cmds(&c.anim->layers[0].shapes[0], 0.0, &cmds), "shape_cmds builds a path");
        CHECK(cmds.len == 6, "closed 4 vertex path emits M + 3 C + closing C + Z");
        if (cmds.len == 6) {
            CHECK(cmds.items[0].kind == TGS_RENDER_PC_M, "path starts with M");
            CHECK(cmds.items[0].v[0] == -15.0 && cmds.items[0].v[1] == 0.0, "path M matches lottie vertex");
            CHECK(cmds.items[5].kind == TGS_RENDER_PC_Z, "path ends with Z");
        }
        tgs_render_path_cmds_free(&cmds);
    } else {
        CHECK(false, "path_shape layer has shapes");
    }
    case_close(&c);
}

static void test_path_length(void)
{
    TgsRenderPc cmds[4];
    memset(cmds, 0, sizeof cmds);
    cmds[0].kind = TGS_RENDER_PC_M;
    cmds[1].kind = TGS_RENDER_PC_C;
    cmds[1].v[0] = 10.0;
    cmds[1].v[1] = 0.0;
    cmds[1].v[2] = 10.0;
    cmds[1].v[3] = 10.0;
    cmds[1].v[4] = 0.0;
    cmds[1].v[5] = 10.0;
    cmds[2].kind = TGS_RENDER_PC_L;
    cmds[2].v[0] = 5.0;
    cmds[2].v[1] = 5.0;
    cmds[3].kind = TGS_RENDER_PC_Z;
    double len = tgs_render_path_length(cmds, 4);
    CHECK(bits_eq(len, 0x403baef400000000ULL), "path_length matches the Rust renderer");
}

static void test_dasher_trim(void)
{
    TgsRenderPc line[2];
    memset(line, 0, sizeof line);
    line[0].kind = TGS_RENDER_PC_M;
    line[1].kind = TGS_RENDER_PC_L;
    line[1].v[0] = 100.0;
    line[1].v[1] = 0.0;

    TgsRenderPathCmds trimmed = {0};
    CHECK(tgs_render_trim_path(line, 2, 0.25, 0.75, 100.0, &trimmed), "trim_path succeeds");
    double tlen = tgs_render_path_length(trimmed.items, trimmed.len);
    CHECK(tlen > 49.5 && tlen < 50.5, "trim 25%..75% of a 100 long line is about 50");
    tgs_render_path_cmds_free(&trimmed);

    double dash[4] = {10.0, 6.0, 10.0, 6.0};
    TgsRenderPathCmds dashed = {0};
    CHECK(tgs_render_dasher(line, 2, dash, 4, 0.0, &dashed), "dasher succeeds");
    CHECK(dashed.len >= 6, "dasher emits multiple segments");
    if (dashed.len >= 6) {
        CHECK(dashed.items[0].kind == TGS_RENDER_PC_M && approx(dashed.items[0].v[0], 0.0), "dash starts at 0");
        CHECK(dashed.items[1].kind == TGS_RENDER_PC_L && approx(dashed.items[1].v[0], 10.0), "first dash is 10 long");
        CHECK(dashed.items[2].kind == TGS_RENDER_PC_M && approx(dashed.items[2].v[0], 16.0), "second dash starts after the gap");
        CHECK(dashed.items[3].kind == TGS_RENDER_PC_L && approx(dashed.items[3].v[0], 26.0), "second dash is 10 long");
        CHECK(dashed.items[4].kind == TGS_RENDER_PC_M && approx(dashed.items[4].v[0], 32.0), "third dash starts after the gap");
    }
    tgs_render_path_cmds_free(&dashed);
}

static void test_prop_num(void)
{
    RenderCase c;
    if (!case_open(&c, "emoji_wink.json", 64)) {
        CHECK(false, "open emoji_wink for prop_num");
        case_close(&c);
        return;
    }
    const TgsTypesLayer *layer = &c.anim->layers[0];
    CHECK(bits_eq(tgs_render_prop_num(layer->transform.opacity, 5.0, 100.0), 0x4059000000000000ULL),
          "prop_num static opacity is 100");
    CHECK(bits_eq(tgs_render_prop_num(layer->transform.position, 5.0, 0.0), 0x4049000000000000ULL),
          "prop_num animated position first component matches Rust");
    CHECK(tgs_render_prop_num(0, 5.0, 7.5) == 7.5, "prop_num missing property returns default");
    case_close(&c);
}

static void test_matrices(void)
{
    RenderCase c;
    if (!case_open(&c, "emoji_wink.json", 64)) {
        CHECK(false, "open emoji_wink for matrices");
        case_close(&c);
        return;
    }
    TgsRenderMat3 cm = tgs_render_composition_matrix(c.anim, 64, 48);
    CHECK(bits_eq(cm.v[0], 0x3fdeb851eb851eb8ULL), "composition matrix scale x");
    CHECK(bits_eq(cm.v[1], 0x0000000000000000ULL), "composition matrix b");
    CHECK(bits_eq(cm.v[2], 0x0000000000000000ULL), "composition matrix c");
    CHECK(bits_eq(cm.v[3], 0x3fdeb851eb851eb8ULL), "composition matrix scale y");
    CHECK(bits_eq(cm.v[4], 0x4020000000000000ULL), "composition matrix tx");
    CHECK(bits_eq(cm.v[5], 0x0000000000000000ULL), "composition matrix ty");

    TgsRenderMat3 m = tgs_render_mat_from_transform(&c.anim->layers[0].transform, 5.0, false);
    CHECK(bits_eq(m.v[0], 0x3ff0000000000000ULL), "layer matrix a");
    CHECK(bits_eq(m.v[1], 0x0000000000000000ULL), "layer matrix b");
    CHECK(bits_eq(m.v[2], 0x0000000000000000ULL), "layer matrix c");
    CHECK(bits_eq(m.v[3], 0x3ff0000000000000ULL), "layer matrix d");
    CHECK(bits_eq(m.v[4], 0x4072e00000000000ULL), "layer matrix tx");
    CHECK(bits_eq(m.v[5], 0x407ce00000000000ULL), "layer matrix ty");

    TgsRenderMat3 ident = tgs_render_mat_identity();
    TgsRenderMat3 scaled = tgs_render_mat_scale(2.0, 3.0);
    TgsRenderMat3 mul = tgs_render_mat_mul(ident, scaled);
    CHECK(mul.v[0] == 2.0 && mul.v[3] == 3.0, "mat_mul with identity");

    double ox = 0.0;
    double oy = 0.0;
    tgs_render_mat_apply(tgs_render_mat_translate(5.0, 7.0), 1.0, 2.0, &ox, &oy);
    CHECK(ox == 6.0 && oy == 9.0, "mat_apply translates");

    CHECK(tgs_render_seg_len_rlottie(3.0, 4.0) == 4.0 + 0.375 * 3.0, "seg_len_rlottie picks the major axis");
    CHECK(tgs_render_mat_scale_of(tgs_render_mat_scale(2.0, 2.0)) == 2.0, "mat_scale_of uniform scale");
    case_close(&c);

    if (!case_open(&c, "shape_basic.json", 32)) {
        CHECK(false, "open shape_basic for matrices");
        case_close(&c);
        return;
    }
    {
        const TgsTypesLayer *layer = &c.anim->layers[0];
        TgsRenderMat3 direct = tgs_render_mat_from_transform(&layer->transform, 5.0, false);
        TgsRenderMat3 combined = tgs_render_layer_matrix(layer, 5.0, c.anim->layers, c.anim->layers_len,
                                                         tgs_render_mat_identity());
        bool same = true;
        for (int i = 0; i < 6; i++) if (direct.v[i] != combined.v[i]) same = false;
        CHECK(same, "layer matrix without parent equals the layer transform");
    }
    case_close(&c);

    if (!case_open(&c, "parent.json", 32)) {
        CHECK(false, "open parent for matrices");
        case_close(&c);
        return;
    }
    {
        const TgsTypesLayer *child = &c.anim->layers[1];
        const TgsTypesLayer *par = &c.anim->layers[0];
        TgsRenderMat3 expected = tgs_render_mat_mul(tgs_render_mat_from_transform(&par->transform, 5.0, false),
                                                    tgs_render_mat_from_transform(&child->transform, 5.0, false));
        TgsRenderMat3 got = tgs_render_layer_matrix(child, 5.0, c.anim->layers, c.anim->layers_len,
                                                    tgs_render_mat_identity());
        bool same = true;
        for (int i = 0; i < 6; i++) if (expected.v[i] != got.v[i]) same = false;
        CHECK(same, "layer matrix composes the parent chain");
    }
    case_close(&c);
}

static void test_frame_at_pos(void)
{
    RenderCase c;
    if (!case_open(&c, "emoji_wink.json", 64)) {
        CHECK(false, "open emoji_wink for frame_at_pos");
        case_close(&c);
        return;
    }
    CHECK(bits_eq(tgs_parser_frame_at_pos(c.anim, 0.0), 0x0000000000000000ULL), "frame_at_pos 0");
    CHECK(bits_eq(tgs_parser_frame_at_pos(c.anim, 0.25), 0x402e000000000000ULL), "frame_at_pos 0.25");
    CHECK(bits_eq(tgs_parser_frame_at_pos(c.anim, 0.5), 0x403e000000000000ULL), "frame_at_pos 0.5");
    CHECK(bits_eq(tgs_parser_frame_at_pos(c.anim, 1.0), 0x404e000000000000ULL), "frame_at_pos 1");
    case_close(&c);
}

static void test_framesig(void)
{
    RenderCase c;
    if (!case_open(&c, "emoji_wink.json", 64)) {
        CHECK(false, "open emoji_wink for framesig");
        case_close(&c);
        return;
    }
    TgsFramesigPlan *plan = tgs_framesig_plan_build(c.anim, 1024);
    CHECK(plan != 0, "framesig plan builds");
    if (plan) {
        TgsFramesigKey a = tgs_framesig_plan_signature(plan, 0.0);
        TgsFramesigKey b = tgs_framesig_plan_signature(plan, 0.0);
        TgsFramesigKey d = tgs_framesig_plan_signature(plan, 10.0);
        CHECK(tgs_framesig_key_eq(a, b), "framesig is stable for the same frame");
        CHECK(!tgs_framesig_key_eq(a, d), "framesig changes across animated frames");
        tgs_framesig_plan_free(plan);
    }
    case_close(&c);

    if (!case_open(&c, "static_badge.json", 64)) {
        CHECK(false, "open static_badge for framesig");
        case_close(&c);
        return;
    }
    plan = tgs_framesig_plan_build(c.anim, 1024);
    CHECK(plan != 0, "framesig plan builds for static animation");
    if (plan) {
        TgsFramesigKey a = tgs_framesig_plan_signature(plan, 0.0);
        TgsFramesigKey b = tgs_framesig_plan_signature(plan, 10.0);
        CHECK(tgs_framesig_key_eq(a, b), "framesig is constant for a static animation");
        tgs_framesig_plan_free(plan);
    }
    case_close(&c);
}

static void test_debug_layers(void)
{
    RenderCase c;
    if (!case_open(&c, "emoji_wink.json", 64)) {
        CHECK(false, "open emoji_wink for debug_layers");
        case_close(&c);
        return;
    }
    char buf[16384];
    size_t n = tgs_render_debug_layers(c.anim, 5.0, buf, sizeof buf);
    CHECK(n > 0, "debug_layers writes output");
    CHECK(strstr(buf, "layer idx=") != 0, "debug_layers mentions layers");
    CHECK(strstr(buf, "shape ") != 0, "debug_layers mentions shapes");
    case_close(&c);
}

static void test_render_instances(void)
{
    RenderCase c;
    if (!case_open(&c, "shape_basic.json", 32)) {
        CHECK(false, "open shape_basic");
        case_close(&c);
        return;
    }
    TgsRastPixBuf pix;
    memset(&pix, 0, sizeof pix);
    CHECK(tgs_render_instance_render_frame(c.inst, 0.0, 32, 32, &pix), "render_frame allocates a pixbuf");
    if (pix.data) {
        bool any = false;
        for (size_t i = 3; i < (size_t)pix.width * pix.height * 4; i += 4) {
            if (pix.data[i] > 0) {
                any = true;
                break;
            }
        }
        CHECK(any, "render_frame produces coverage");
        tgs_rast_pixbuf_free(&pix);
    }
    case_close(&c);
}

int main(void)
{
    test_verts_to_cmds();
    test_path_shape_parse();
    test_path_length();
    test_dasher_trim();
    test_prop_num();
    test_matrices();
    test_frame_at_pos();
    test_framesig();
    test_debug_layers();
    test_render_instances();
    test_render_repeat_deterministic();
    test_render_hashes();
    if (g_fail) {
        printf("%d failure(s)\n", g_fail);
        return 1;
    }
    printf("all render tests passed\n");
    return 0;
}
