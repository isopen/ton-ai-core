#include "../src/tgs_direct.h"
#include "../src/tgs_inflate.h"
#include "../src/tgs_json.h"
#include "../src/tgs_parser.h"
#include "../src/tgs_serialize.h"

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

static bool str_eq(TgsJsonStr s, const char *lit)
{
    size_t n = strlen(lit);
    return s.len == n && (n == 0 || memcmp(s.ptr, lit, n) == 0);
}

static TgsParserModel *parse_str(const char *json)
{
    return tgs_parser_parse(json, strlen(json), 0);
}

static TgsParserOptions make_opts(const char *key, bool cache)
{
    TgsParserOptions opts;
    opts.key = key;
    opts.key_len = key ? strlen(key) : 0;
    opts.cache = cache;
    return opts;
}

static TgsParserModel *parse_shared(const char *json, const char *key, bool cache)
{
    TgsParserOptions opts = make_opts(key, cache);
    return tgs_parser_parse_shared(json, strlen(json), &opts);
}

static uint8_t *read_file(const char *path, size_t *out_len)
{
    FILE *f = fopen(path, "rb");
    if (!f) return 0;
    if (fseek(f, 0, SEEK_END) != 0) {
        fclose(f);
        return 0;
    }
    long n = ftell(f);
    if (n < 0 || fseek(f, 0, SEEK_SET) != 0) {
        fclose(f);
        return 0;
    }
    uint8_t *data = (uint8_t *)malloc((size_t)n ? (size_t)n : 1);
    if (!data) {
        fclose(f);
        return 0;
    }
    size_t got = fread(data, 1, (size_t)n, f);
    fclose(f);
    if (got != (size_t)n) {
        free(data);
        return 0;
    }
    *out_len = (size_t)n;
    return data;
}

static uint8_t *read_fixture(const char *name, size_t *out_len)
{
    const char *prefixes[] = {
        "../rust/tests/fixtures/",
        "plugins/tgs/src/rust/tests/fixtures/",
        "src/rust/tests/fixtures/",
    };
    char path[512];
    for (size_t i = 0; i < sizeof prefixes / sizeof prefixes[0]; i++) {
        snprintf(path, sizeof path, "%s%s", prefixes[i], name);
        uint8_t *data = read_file(path, out_len);
        if (data) return data;
    }
    return 0;
}

static void test_invalid_json(void)
{
    const char *bad = "not json";
    check(tgs_parser_parse(bad, strlen(bad), 0) == 0, "invalid json parse");
    check(!tgs_parser_parse_lex(bad, strlen(bad), 0), "invalid json lex");
    double parts[4] = {1.0, 1.0, 1.0, 1.0};
    check(!tgs_parser_parts(bad, strlen(bad), parts), "invalid json parts");
    check(tgs_parser_load((const uint8_t *)bad, strlen(bad)) == 0, "invalid tgs load");
    const char *truncated = "{\"layers\":[";
    check(tgs_parser_parse(truncated, strlen(truncated), 0) == 0, "truncated json parse");
}

static void test_minimal(void)
{
    const char *json = "{\"layers\":[]}";
    TgsParserModel *m = parse_str(json);
    check(m != 0, "minimal parse");
    if (m) {
        const TgsTypesAnimation *a = tgs_parser_model_animation(m);
        check(a != 0, "minimal animation");
        check(a->width == 512.0, "minimal width default");
        check(a->height == 512.0, "minimal height default");
        check(a->fps == 30.0, "minimal fps default");
        check(a->in_frame == 0.0, "minimal in default");
        check(a->out_frame == 0.0, "minimal out default");
        check(a->duration == 0.0, "minimal duration");
        check(a->layers_len == 0, "minimal layers");
        check(a->assets_len == 0, "minimal assets");
        check(a->markers == 0, "minimal markers");
        check(!a->tgs && !a->is3d, "minimal flags");
        tgs_parser_model_free(m);
    }
    check(tgs_parser_parse_lex(json, strlen(json), 0), "minimal lex");
    const char *no_layers = "{\"w\":512,\"h\":512}";
    check(parse_str(no_layers) == 0, "no layers parse error");
    const char *array_root = "[1,2]";
    check(parse_str(array_root) == 0, "non object root has no layers");
    const char *numbers_layers = "{\"layers\":[1,2]}";
    TgsParserModel *n = parse_str(numbers_layers);
    check(n != 0, "numeric layers array parses");
    if (n) {
        check(tgs_parser_model_animation(n)->layers_len == 0, "numeric layers array yields no layers");
        tgs_parser_model_free(n);
    }
}

static void test_header_defaults(void)
{
    const char *json =
        "{\"tgs\":1,\"v\":\"5.5.2\",\"fr\":60,\"ip\":10,\"op\":70,\"w\":100,\"h\":50,"
        "\"nm\":\"comp\",\"ddd\":1,\"layers\":[]}";
    TgsParserModel *m = parse_str(json);
    check(m != 0, "header parse");
    if (!m) return;
    const TgsTypesAnimation *a = tgs_parser_model_animation(m);
    check(a->width == 100.0, "header width");
    check(a->height == 50.0, "header height");
    check(a->fps == 60.0, "header fps");
    check(a->in_frame == 10.0, "header in");
    check(a->out_frame == 70.0, "header out");
    check(a->duration == 1.0, "header duration");
    check(str_eq(a->name, "comp"), "header name");
    check(str_eq(a->version, "5.5.2"), "header version");
    check(a->tgs, "header tgs flag");
    check(a->is3d, "header 3d flag");
    tgs_parser_model_free(m);
}

static void test_fixture(void)
{
    size_t tgs_len = 0;
    uint8_t *tgs = read_fixture("emoji_wink.tgs", &tgs_len);
    check(tgs != 0, "fixture tgs read");
    if (!tgs) return;
    TgsParserModel *loaded = tgs_parser_load(tgs, tgs_len);
    check(loaded != 0, "fixture load");
    if (loaded) {
        const TgsTypesAnimation *a = tgs_parser_model_animation(loaded);
        check(a->layers_len > 0, "fixture layers");
        check(a->width > 0.0 && a->height > 0.0, "fixture size");
        check(a->fps > 0.0, "fixture fps");
        check(a->out_frame >= a->in_frame, "fixture frames");
        tgs_parser_model_free(loaded);
    }
    tgs_buf json = {0};
    check(tgs_inflate_tgs(tgs, tgs_len, &json) == TGS_INFLATE_OK, "fixture inflate");
    if (json.len) {
        const char *text = (const char *)json.data;
        TgsParserModel *m = tgs_parser_parse(text, json.len, 0);
        check(m != 0, "fixture parse json");
        if (m) {
            check(tgs_parser_model_animation(m)->layers_len > 0, "fixture json layers");
            tgs_parser_model_free(m);
        }
        check(tgs_parser_parse_lex(text, json.len, 0), "fixture lex");
        double parts[4] = {0};
        check(tgs_parser_parts(text, json.len, parts), "fixture parts");
    }
    tgs_buf_free(&json);
    free(tgs);
}

static void test_cache_hits(void)
{
    tgs_parser_configure_model_cache_size(10.0);
    const char *json = "{\"layers\":[],\"w\":10}";
    TgsParserModel *a = parse_shared(json, "cache-hit", true);
    TgsParserModel *b = parse_shared(json, "cache-hit", true);
    check(a != 0 && a == b, "shared cache hit identity");
    const char *other = "{\"layers\":[],\"w\":20}";
    TgsParserModel *c = parse_shared(other, "cache-hit", true);
    check(c == a, "cache key ignores source json");
    if (a) check(tgs_parser_model_animation(a)->width == 10.0, "cached width preserved");
    TgsParserOptions opts = make_opts("cache-hit", false);
    TgsParserModel *owned = tgs_parser_parse(json, strlen(json), &opts);
    check(owned != 0, "owned parse from cache");
    if (owned) {
        check(tgs_parser_model_animation(owned)->width == 10.0, "owned parse cached width");
        tgs_parser_model_free(owned);
    }
}

static void test_cache_options(void)
{
    tgs_parser_configure_model_cache_size(10.0);
    const char *json = "{\"layers\":[],\"w\":7}";
    TgsParserOptions keyed = make_opts("opt", false);
    TgsParserModel *a = tgs_parser_parse_shared(json, strlen(json), &keyed);
    TgsParserModel *b = tgs_parser_parse_shared(json, strlen(json), &keyed);
    check(a != 0 && a == b, "cache flag false still caches by key");
    TgsParserOptions keyless = make_opts(0, true);
    TgsParserModel *c = tgs_parser_parse_shared(json, strlen(json), &keyless);
    TgsParserModel *d = tgs_parser_parse_shared(json, strlen(json), &keyless);
    check(c != 0 && d != 0 && c != d, "no key no cache");
    if (c) tgs_parser_model_free(c);
    if (d) tgs_parser_model_free(d);
    TgsParserOptions empty = make_opts("", true);
    TgsParserModel *e = tgs_parser_parse_shared(json, strlen(json), &empty);
    TgsParserModel *f = tgs_parser_parse_shared(json, strlen(json), &empty);
    check(e != 0 && f != 0 && e != f, "empty key no cache");
    if (e) tgs_parser_model_free(e);
    if (f) tgs_parser_model_free(f);
}

static void test_cache_size_zero(void)
{
    tgs_parser_configure_model_cache_size(0.0);
    const char *json = "{\"layers\":[],\"w\":5}";
    TgsParserModel *a = parse_shared(json, "zero", true);
    TgsParserModel *b = parse_shared(json, "zero", true);
    check(a != 0 && b != 0 && a != b, "size zero disables caching");
    if (a) tgs_parser_model_free(a);
    if (b) tgs_parser_model_free(b);
    tgs_parser_configure_model_cache_size(10.0);
}

static void test_cache_eviction(void)
{
    tgs_parser_configure_model_cache_size(2.0);
    parse_shared("{\"layers\":[],\"w\":1}", "e1", true);
    parse_shared("{\"layers\":[],\"w\":2}", "e2", true);
    TgsParserModel *peek = parse_shared("{\"layers\":[],\"w\":999}", "e1", true);
    check(peek != 0 && tgs_parser_model_animation(peek)->width == 1.0, "cache peek returns stored value");
    parse_shared("{\"layers\":[],\"w\":3}", "e3", true);
    TgsParserModel *kept = parse_shared("{\"layers\":[],\"w\":999}", "e2", true);
    check(kept != 0 && tgs_parser_model_animation(kept)->width == 2.0, "e2 still cached");
    TgsParserModel *fresh = parse_shared("{\"layers\":[],\"w\":4}", "e1", true);
    check(fresh != 0 && tgs_parser_model_animation(fresh)->width == 4.0, "peek does not refresh recency");
    tgs_parser_configure_model_cache_size(10.0);
}

static void test_cache_fractional_size(void)
{
    tgs_parser_configure_model_cache_size(1.5);
    parse_shared("{\"layers\":[],\"w\":1}", "f1", true);
    parse_shared("{\"layers\":[],\"w\":2}", "f2", true);
    TgsParserModel *m = parse_shared("{\"layers\":[],\"w\":99}", "f1", true);
    check(m != 0 && tgs_parser_model_animation(m)->width == 99.0, "fractional size keeps one entry");
    tgs_parser_configure_model_cache_size(10.0);
}

static void test_cache_shrink_keeps_entries(void)
{
    tgs_parser_configure_model_cache_size(10.0);
    parse_shared("{\"layers\":[],\"w\":1}", "s1", true);
    parse_shared("{\"layers\":[],\"w\":2}", "s2", true);
    tgs_parser_configure_model_cache_size(1.0);
    TgsParserModel *m = parse_shared("{\"layers\":[],\"w\":99}", "s1", true);
    check(m != 0 && tgs_parser_model_animation(m)->width == 1.0, "shrink does not evict immediately");
    tgs_parser_configure_model_cache_size(10.0);
}

static const char *layer_info_json =
    "{\"ip\":5,\"op\":100,\"layers\":["
    "{\"ind\":0,\"ty\":4,\"nm\":\"A\",\"ip\":0,\"op\":60,\"ks\":{}},"
    "{\"ind\":1,\"ty\":4,\"nm\":\"B\",\"ks\":{}}"
    "]}";

static void test_layer_info(void)
{
    TgsParserModel *m = parse_str(layer_info_json);
    check(m != 0, "layer info parse");
    if (!m) return;
    const TgsTypesAnimation *a = tgs_parser_model_animation(m);
    TgsTypesLayerInfo info[4];
    size_t n = tgs_parser_layer_info(a, info, 4);
    check(n == 2, "layer info count");
    check(str_eq(info[0].name, "A"), "layer info name A");
    check(info[0].in_frame == 0.0 && info[0].out_frame == 60.0, "layer info explicit frames");
    check(str_eq(info[1].name, "B"), "layer info name B");
    check(info[1].in_frame == 5.0 && info[1].out_frame == 100.0, "layer info fallback frames");
    size_t capped = tgs_parser_layer_info(a, info, 1);
    check(capped == 1, "layer info cap");
    check(tgs_parser_layer_info(a, 0, 4) == 0, "layer info null out");
    check(tgs_parser_layer_info(a, info, 0) == 0, "layer info zero cap");
    tgs_parser_model_free(m);
}

static void test_frame_at_pos(void)
{
    TgsParserModel *m = parse_str(layer_info_json);
    check(m != 0, "frame at pos parse");
    if (m) {
        const TgsTypesAnimation *a = tgs_parser_model_animation(m);
        check(tgs_parser_frame_at_pos(a, 0.0) == 5.0, "frame at 0");
        check(tgs_parser_frame_at_pos(a, 0.5) == 52.0, "frame at half");
        check(tgs_parser_frame_at_pos(a, 1.0) == 100.0, "frame at 1");
        check(tgs_parser_frame_at_pos(a, -1.0) == 5.0, "frame below 0");
        check(tgs_parser_frame_at_pos(a, 5.0) == 100.0, "frame above 1");
        check(tgs_parser_frame_at_pos(a, TGS_TYPES_NO_F64) == 5.0, "frame at nan");
        tgs_parser_model_free(m);
    }
    const char *json = "{\"ip\":0,\"op\":180,\"layers\":[]}";
    TgsParserModel *n = parse_str(json);
    if (n) {
        const TgsTypesAnimation *a = tgs_parser_model_animation(n);
        check(tgs_parser_frame_at_pos(a, 0.0) == 0.0, "frame 0 of 180");
        check(tgs_parser_frame_at_pos(a, 1.0) == 180.0, "frame 1 of 180");
        check(tgs_parser_frame_at_pos(a, 0.5) == 90.0, "frame half of 180");
        tgs_parser_model_free(n);
    }
}

static void test_layer_types(void)
{
    const char *json =
        "{\"layers\":["
        "{\"ty\":0,\"ks\":{}},"
        "{\"ty\":1,\"ks\":{}},"
        "{\"ty\":2,\"ks\":{}},"
        "{\"ty\":3,\"ks\":{}},"
        "{\"ty\":4,\"ks\":{}},"
        "{\"ty\":5,\"ks\":{}},"
        "{\"ks\":{}},"
        "{\"ty\":\"4\",\"ks\":{}},"
        "{\"ty\":9,\"ks\":{}},"
        "{\"ty\":4,\"hd\":true,\"ks\":{}}"
        "]}";
    TgsParserModel *m = parse_str(json);
    check(m != 0, "layer types parse");
    if (!m) return;
    const TgsTypesAnimation *a = tgs_parser_model_animation(m);
    check(a->layers_len == 10, "layer types count");
    check(a->layers[0].layer_type == TGS_TYPES_LAYER_PRECOMP, "layer type 0");
    check(a->layers[1].layer_type == TGS_TYPES_LAYER_SOLID, "layer type 1");
    check(a->layers[2].layer_type == TGS_TYPES_LAYER_IMAGE, "layer type 2");
    check(a->layers[3].layer_type == TGS_TYPES_LAYER_NULL, "layer type 3");
    check(a->layers[4].layer_type == TGS_TYPES_LAYER_SHAPE, "layer type 4");
    check(a->layers[5].layer_type == TGS_TYPES_LAYER_TEXT, "layer type 5");
    check(a->layers[6].layer_type == TGS_TYPES_LAYER_SHAPE, "layer type missing");
    check(a->layers[7].layer_type == TGS_TYPES_LAYER_SHAPE, "layer type string 4");
    check(a->layers[8].layer_type == TGS_TYPES_LAYER_SHAPE, "layer type unknown");
    check(a->layers[9].layer_type == TGS_TYPES_LAYER_NULL, "layer type hidden");
    check(a->layers[9].hidden == 1, "layer hidden flag");
    tgs_parser_model_free(m);
}

static void test_shape_type_mapping(void)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 0);
    struct {
        const char *raw;
        const char *mapped;
    } cases[] = {
        {"gr", "group"}, {"rc", "rect"}, {"el", "ellipse"}, {"sh", "path"}, {"fl", "fill"},
        {"sr", "star"}, {"mm", "merge"}, {"tm", "trim"}, {"rp", "repeater"},
        {"gs", "gradientStroke"}, {"gf", "gradientFill"}, {"st", "stroke"},
        {"rd", "roundedCorner"}, {"tr", "transform"}, {"zz", "zz"},
    };
    for (size_t i = 0; i < sizeof cases / sizeof cases[0]; i++) {
        TgsJsonValue *v = tgs_json_js(&arena, tgs_json_str(cases[i].raw, strlen(cases[i].raw)));
        check(str_eq(tgs_parser_shape_type_name(&arena, v), cases[i].mapped), cases[i].mapped);
    }
    TgsJsonValue *num = tgs_json_jn(&arena, 5.0);
    check(str_eq(tgs_parser_shape_type_name(&arena, num), "5"), "shape type number");
    check(str_eq(tgs_parser_shape_type_name(&arena, 0), ""), "shape type missing");
    tgs_arena_destroy(&arena);
}

static void test_markers(void)
{
    const char *json =
        "{\"layers\":[],\"markers\":[{\"cm\":\"loop\",\"tm\":0,\"dr\":30},{\"cm\":\"m1\",\"tm\":20.5}]}";
    TgsParserModel *m = parse_str(json);
    check(m != 0, "markers parse");
    if (m) {
        const TgsTypesAnimation *a = tgs_parser_model_animation(m);
        check(a->markers != 0 && a->markers_len == 2, "markers count");
        if (a->markers && a->markers_len == 2) {
            check(str_eq(a->markers[0].name, "loop"), "marker name");
            check(a->markers[0].start_frame == 0.0, "marker start");
            check(a->markers[0].end_frame == 30.0, "marker end");
            check(a->markers[1].start_frame == 20.5, "marker second start");
            check(a->markers[1].end_frame == 20.5, "marker second end");
        }
        tgs_parser_model_free(m);
    }
    TgsParserModel *empty = parse_str("{\"layers\":[],\"markers\":[]}");
    check(empty != 0, "empty markers parse");
    if (empty) {
        const TgsTypesAnimation *a = tgs_parser_model_animation(empty);
        check(a->markers != 0 && a->markers_len == 0, "empty markers kept");
        tgs_parser_model_free(empty);
    }
    TgsParserModel *none = parse_str("{\"layers\":[],\"markers\":null}");
    check(none != 0, "null markers parse");
    if (none) {
        check(tgs_parser_model_animation(none)->markers == 0, "null markers absent");
        tgs_parser_model_free(none);
    }
}

static void check_paths_agree(const char *json, size_t len, const char *label)
{
    char msg[256];
    TgsParserModel *direct = tgs_parser_parse(json, len, 0);
    snprintf(msg, sizeof msg, "%s direct ok", label);
    check(direct != 0, msg);

    tgs_arena arena;
    tgs_arena_init(&arena, 0);
    TgsJsonValue *root = 0;
    bool json_ok = tgs_json_parse(json, len, &arena, &root);
    snprintf(msg, sizeof msg, "%s json ok", label);
    check(json_ok, msg);
    TgsTypesAnimation tree;
    tgs_memset(&tree, 0, sizeof tree);
    bool tree_ok = json_ok && tgs_parser_build_animation(&arena, root, &tree);

    tgs_buf db = {0};
    tgs_buf tb = {0};
    bool dser = direct != 0 && tgs_serialize_animation(&db, tgs_parser_model_animation(direct));
    bool tser = tree_ok && tgs_serialize_animation(&tb, &tree);
    snprintf(msg, sizeof msg, "%s serialize", label);
    check(dser && tser, msg);
    if (dser && tser) {
        bool same = db.len == tb.len && (db.len == 0 || memcmp(db.data, tb.data, db.len) == 0);
        snprintf(msg, sizeof msg, "%s agreement", label);
        check(same, msg);
        if (!same) {
            size_t dl = db.len > 300 ? 300 : db.len;
            size_t tl = tb.len > 300 ? 300 : tb.len;
            printf("  direct: %.*s\n", (int)dl, dl ? (const char *)db.data : "");
            printf("  tree:   %.*s\n", (int)tl, tl ? (const char *)tb.data : "");
        }
    }
    tgs_buf_free(&db);
    tgs_buf_free(&tb);
    tgs_arena_destroy(&arena);
    if (direct) tgs_parser_model_free(direct);
}

static void agree_case(const char *label, const char *layers, const char *assets)
{
    char json[4096];
    int n = snprintf(json, sizeof json,
                     "{\"tgs\":1,\"fr\":30,\"ip\":0,\"op\":10,\"w\":100,\"h\":100,"
                     "\"layers\":%s,\"assets\":%s}",
                     layers, assets);
    if (n < 0 || (size_t)n >= sizeof json) {
        check(false, label);
        return;
    }
    check_paths_agree(json, (size_t)n, label);
}

static void test_direct_agreement(void)
{
    agree_case("layers nums", "[1,2]", "[]");
    agree_case("layers nums3", "[1,2,3]", "[]");
    agree_case("layers mixed", "[{\"ind\":1,\"ty\":4,\"ks\":{}},2,\"x\",[3]]", "[]");
    agree_case("shapes nums", "[{\"ind\":1,\"ty\":4,\"ks\":{},\"shapes\":[1,2]}]", "[]");
    agree_case("shapes nums3", "[{\"ind\":1,\"ty\":4,\"ks\":{},\"shapes\":[1,2,3]}]", "[]");
    agree_case("group it nums", "[{\"ind\":1,\"ty\":4,\"ks\":{},\"shapes\":[{\"ty\":\"gr\",\"it\":[1,2]}]}]", "[]");
    agree_case("group it nums3", "[{\"ind\":1,\"ty\":4,\"ks\":{},\"shapes\":[{\"ty\":\"gr\",\"it\":[1,2,3]}]}]", "[]");
    agree_case("masks nums", "[{\"ind\":1,\"ty\":4,\"ks\":{},\"masksProperties\":[1,2]}]", "[]");
    agree_case("masks nums3", "[{\"ind\":1,\"ty\":4,\"ks\":{},\"masksProperties\":[1,2,3]}]", "[]");
    agree_case("assets layers", "[]", "[{\"id\":\"a\",\"layers\":[1,2]},{\"id\":\"b\",\"layers\":[1,2,3]}]");
    agree_case("kf missing s", "[{\"ind\":1,\"ty\":4,\"ks\":{\"o\":{\"a\":1,\"k\":[{\"t\":0},{\"t\":0,\"s\":[0]},{\"t\":10,\"s\":[1]}]}}}]", "[]");
    agree_case("kf number mid", "[{\"ind\":1,\"ty\":4,\"ks\":{\"o\":{\"a\":1,\"k\":[{\"t\":0,\"s\":[0]},5,{\"t\":10,\"s\":[1]}]}}}]", "[]");
    agree_case("kf tail no s", "[{\"ind\":1,\"ty\":4,\"ks\":{\"o\":{\"a\":1,\"k\":[{\"t\":0,\"s\":[0]},{\"t\":10}]}}}]", "[]");
    agree_case("kf s first", "[{\"ind\":1,\"ty\":4,\"ks\":{\"o\":{\"a\":1,\"k\":[{\"s\":[0]},{\"t\":0,\"s\":[1]}]}}}]", "[]");
    agree_case("kf num first", "[{\"ind\":1,\"ty\":4,\"ks\":{\"o\":{\"a\":1,\"k\":[0,{\"t\":0,\"s\":[1]}]}}}]", "[]");
    agree_case("kf null tail", "[{\"ind\":1,\"ty\":4,\"ks\":{\"o\":{\"a\":1,\"k\":[{\"t\":0,\"s\":[0]},{\"t\":1,\"s\":[1]},null]}}}]", "[]");
    agree_case("kf unsorted", "[{\"ind\":1,\"ty\":4,\"ks\":{\"o\":{\"a\":1,\"k\":[{\"t\":10,\"s\":[1]},{\"t\":0,\"s\":[0]}]}}}]", "[]");
    agree_case("kf no keyframes", "[{\"ind\":1,\"ty\":4,\"ks\":{\"o\":{\"a\":1,\"k\":[{\"a\":1},{\"b\":2}]}}}]", "[]");
    agree_case("kf static nums", "[{\"ind\":1,\"ty\":4,\"ks\":{\"o\":{\"a\":0,\"k\":[0,1]}}}]", "[]");
    agree_case("kf static nums3", "[{\"ind\":1,\"ty\":4,\"ks\":{\"o\":{\"a\":0,\"k\":[0,1,2]}}}]", "[]");
    agree_case("kf rich",
               "[{\"ind\":1,\"ty\":4,\"ks\":{\"o\":{\"a\":1,\"k\":[{\"t\":[3],\"s\":[0],\"e\":[1],\"to\":[1,2],"
               "\"ti\":[3,4],\"h\":1,\"n\":\"x\",\"o\":{\"x\":[0.1],\"y\":[0.2]},\"i\":{\"x\":[0.3],"
               "\"y\":[0.4]}},{\"t\":9,\"s\":[1]}]}}}]",
               "[]");
    const char *rich =
        "{\"tgs\":1,\"fr\":30,\"ip\":0,\"op\":10,\"w\":100,\"h\":100,\"layers\":[{\"ind\":1,\"ty\":4,"
        "\"nm\":\"L1\",\"ip\":0,\"op\":10,\"ks\":{\"o\":{\"a\":0,\"k\":90},\"p\":{\"a\":0,\"k\":[10.5,-2.25,0]},"
        "\"s\":{\"a\":1,\"k\":[{\"t\":0,\"s\":[1,2],\"e\":[3,4],\"i\":{\"x\":[0.4],\"y\":[1]},"
        "\"o\":{\"x\":[0.6],\"y\":[0]}},{\"t\":5,\"s\":[3,4]}]}},"
        "\"shapes\":[{\"ty\":\"gr\",\"nm\":\"G\",\"it\":["
        "{\"ty\":\"sh\",\"ks\":{\"a\":0,\"k\":{\"c\":true,\"v\":[[0,0]],\"i\":[[0,0]],\"o\":[[0,0]]}}},"
        "{\"ty\":\"gf\",\"s\":{\"a\":0,\"k\":[0,0]},\"e\":{\"a\":0,\"k\":[10,0]},\"t\":1,"
        "\"g\":{\"p\":2,\"k\":{\"a\":0,\"k\":[0,1,1,1,1,0,0.2,0]}},\"o\":{\"a\":0,\"k\":80}},"
        "{\"ty\":\"st\",\"c\":{\"a\":0,\"k\":[1,1,1,1]},\"o\":{\"a\":0,\"k\":100},\"w\":{\"a\":0,\"k\":3},"
        "\"lc\":2,\"lj\":2,\"ml\":4,\"d\":[{\"n\":\"d\",\"v\":{\"a\":0,\"k\":5}}]},"
        "{\"ty\":\"tr\",\"p\":{\"a\":0,\"k\":[1,2]},\"a\":{\"a\":0,\"k\":[0,0]},"
        "\"s\":{\"a\":0,\"k\":[50,200]},\"r\":{\"a\":0,\"k\":15},\"o\":{\"a\":0,\"k\":60},"
        "\"sk\":{\"a\":0,\"k\":5},\"sa\":{\"a\":0,\"k\":10}}]}],"
        "\"masksProperties\":[{\"nm\":\"M1\",\"inv\":true,\"mode\":\"s\","
        "\"pt\":{\"a\":0,\"k\":{\"c\":true,\"v\":[[1,1]],\"i\":[[0,0]],\"o\":[[0,0]]}},"
        "\"o\":{\"a\":0,\"k\":100},\"x\":{\"a\":0,\"k\":0}}],"
        "\"tm\":{\"a\":0,\"k\":0},\"bm\":1,\"sc\":\"#ff0000\",\"sw\":11,\"sh\":22,\"w\":33,\"h\":44,"
        "\"ao\":1,\"ddd\":1,\"tt\":2,\"td\":1},"
        "{\"ind\":2,\"ty\":5,\"ks\":{},\"t\":{\"d\":{\"k\":[{\"t\":0,\"s\":{\"t\":\"Hello\","
        "\"f\":\"Roboto\",\"s\":24,\"fc\":[1,0,0]}}]}}}],"
        "\"assets\":[{\"id\":\"a1\",\"w\":5,\"h\":6,\"u\":\"img/\",\"p\":\"pic.png\","
        "\"layers\":[{\"ind\":1,\"ty\":2,\"ks\":{}}]}],"
        "\"markers\":[{\"cm\":\"m0\",\"tm\":5,\"dr\":10}]}";
    check_paths_agree(rich, strlen(rich), "rich");
    size_t tgs_len = 0;
    uint8_t *tgs = read_fixture("emoji_wink.tgs", &tgs_len);
    if (tgs) {
        tgs_buf json = {0};
        if (tgs_inflate_tgs(tgs, tgs_len, &json) == TGS_INFLATE_OK && json.len) {
            check_paths_agree((const char *)json.data, json.len, "fixture");
        }
        tgs_buf_free(&json);
        free(tgs);
    }
    const char *json_fixtures[] = {"emoji_shock.json", "emoji_features.json", "static_badge.json",
                                   "cache_stress.json", "emoji_wink.json"};
    for (size_t i = 0; i < sizeof json_fixtures / sizeof json_fixtures[0]; i++) {
        size_t len = 0;
        uint8_t *data = read_fixture(json_fixtures[i], &len);
        check(data != 0, json_fixtures[i]);
        if (!data) continue;
        TgsParserModel *probe = tgs_parser_parse((const char *)data, len, 0);
        check(probe != 0, json_fixtures[i]);
        if (probe) {
            tgs_parser_model_free(probe);
            check_paths_agree((const char *)data, len, json_fixtures[i]);
        }
        free(data);
    }
}

static void test_direct_api(void)
{
    const char *json =
        "{\"w\":64,\"h\":32,\"fr\":24,\"ip\":1,\"op\":13,\"layers\":[{\"ind\":0,\"ty\":4,"
        "\"ks\":{\"p\":{\"a\":0,\"k\":[1,2]}}}],\"markers\":[{\"cm\":\"m\",\"tm\":1,\"dr\":2}]}";
    tgs_arena arena;
    tgs_arena_init(&arena, 0);
    TgsJsonValue *root = 0;
    bool ok = tgs_json_parse(json, strlen(json), &arena, &root);
    check(ok, "direct api json");
    TgsTypesAnimation anim;
    tgs_memset(&anim, 0, sizeof anim);
    bool layers_ok = false;
    check(ok && tgs_direct_parse_animation(&arena, root, &anim, &layers_ok), "direct api parse");
    check(layers_ok, "direct api layers ok");
    check(anim.width == 64.0 && anim.height == 32.0, "direct api size");
    check(anim.fps == 24.0, "direct api fps");
    check(anim.in_frame == 1.0 && anim.out_frame == 13.0, "direct api frames");
    check(anim.duration == 0.5, "direct api duration");
    check(anim.layers_len == 1, "direct api layers");
    check(anim.markers_len == 1, "direct api markers");
    if (anim.layers_len == 1) {
        check(anim.layers[0].transform.position != 0, "direct api transform position");
        check(tgs_types_prop(anim.layers[0].transform.position)->value != 0, "direct api position value");
    }
    tgs_arena_destroy(&arena);

    tgs_arena flat;
    tgs_arena_init(&flat, 0);
    TgsJsonValue *root2 = 0;
    tgs_json_parse("[1]", 3, &flat, &root2);
    TgsTypesAnimation anim2;
    tgs_memset(&anim2, 0, sizeof anim2);
    bool layers2 = true;
    check(tgs_direct_parse_animation(&flat, root2, &anim2, &layers2), "direct api non object");
    check(!layers2, "direct api non object no layers");
    check(anim2.width == 0.0, "direct api non object defaults");
    tgs_arena_destroy(&flat);
}

int main(void)
{
    test_invalid_json();
    test_minimal();
    test_header_defaults();
    test_fixture();
    test_cache_hits();
    test_cache_options();
    test_cache_size_zero();
    test_cache_eviction();
    test_cache_fractional_size();
    test_cache_shrink_keeps_entries();
    test_layer_info();
    test_frame_at_pos();
    test_layer_types();
    test_shape_type_mapping();
    test_markers();
    test_direct_api();
    test_direct_agreement();
    tgs_parser_configure_model_cache_size(0.0);
    if (failures) {
        printf("test_parser: %d failure(s)\n", failures);
        return 1;
    }
    printf("test_parser: all checks passed\n");
    return 0;
}
