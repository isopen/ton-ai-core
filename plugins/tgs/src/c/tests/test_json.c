#include "../src/tgs_json.h"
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

static bool parse_str(tgs_arena *arena, const char *s, TgsJsonValue **out)
{
    return tgs_json_parse(s, strlen(s), arena, out);
}

static bool buf_eq(const tgs_buf *buf, const char *s)
{
    size_t len = strlen(s);
    if (buf->len != len) return false;
    return len == 0 || memcmp(buf->data, s, len) == 0;
}

static uint64_t double_bits(double v)
{
    uint64_t b;
    memcpy(&b, &v, sizeof b);
    return b;
}

static void test_empty_input(void)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 256);
    TgsJsonValue *v = 0;
    check(!parse_str(&arena, "", &v), "empty input rejected");
    check(!parse_str(&arena, "   ", &v), "whitespace input rejected");
    check(!parse_str(&arena, "\n\t", &v), "newline tab input rejected");
    tgs_arena_destroy(&arena);
}

static void test_valid_values(void)
{
    const char *valid[] = {
        "{}", "[]", "0", "-0", "1", "-1", "1.5", "-2.25", "0.1", "1e2", "1E2", "-1.5e-3",
        "\"\"", "\"abc\"", "\"\\u0041\"", "\"\\ud83d\\ude00\"", "true", "false", "null",
        "{\"a\":1,\"b\":[2,3],\"c\":{\"d\":\"e\"}}", "[1,[2,[3]]]",
        "  {\"a\" : [ 1 , 2 ] }  ", "\"a string longer than twenty two bytes in total\""
    };
    for (size_t i = 0; i < sizeof valid / sizeof valid[0]; i++) {
        tgs_arena arena;
        tgs_arena_init(&arena, 256);
        TgsJsonValue *v = 0;
        check(parse_str(&arena, valid[i], &v), valid[i]);
        check(v != 0, "parsed value present");
        tgs_arena_destroy(&arena);
    }
}

static void test_invalid_values(void)
{
    const char *invalid[] = {
        "", "{", "}", "[", "]", "[1", "{\"a\"}", "{\"a\":}", "01", "1.", ".5", "+1", "01.2",
        "tru", "nul", "\"\\q\"", "\"\\u12\"", "\"unterminated", "{\"a\":1,}", "[1,]",
        "1 2", "{\"a\":1\":[2]}", "- 1", "--1", "1e", "1e+", "0x10", "'a'", "`a`",
        "truex", "nullx", "falsex", "[,1]", "{,}", "{\"a\" 1}", "[1 2]", "\"\\ud800\"",
        "\"\\udc00\"", "\"\\ud800x\"", "\"\\ud800\\u0041\"", "[]x", "{}x", "1x"
    };
    for (size_t i = 0; i < sizeof invalid / sizeof invalid[0]; i++) {
        tgs_arena arena;
        tgs_arena_init(&arena, 256);
        TgsJsonValue *v = 0;
        check(!parse_str(&arena, invalid[i], &v), invalid[i]);
        tgs_arena_destroy(&arena);
    }
}

static void check_number_oracle(const char *text)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 512);
    TgsJsonValue *v = 0;
    check(parse_str(&arena, text, &v), text);
    if (v) {
        double got = 0.0;
        check(tgs_json_as_f64(v, &got), "number kind");
        double want = strtod(text, 0);
        check(double_bits(got) == double_bits(want), text);
    }
    tgs_arena_destroy(&arena);
}

static void test_numbers(void)
{
    const char *numbers[] = {
        "0", "0.0", "1", "-1", "1.5", "-2.25", "0.1", "1e2", "1E2", "-1.5e-3",
        "123456789012345678901234567890", "9007199254740993", "2.2250738585072014e-308",
        "5e-324", "1.7976931348623157e308", "1e-7", "0.30000000000000004",
        "3.141592653589793", "1.0000000000000002", "2.2250738585072011e-308",
        "4.9406564584124654e-324", "1e23", "8.98846567431158e307",
        "0.0000000000000000000000000000000000000000000001", "1e-400", "-1e-400",
        "1.2345678901234567890123456789e10"
    };
    for (size_t i = 0; i < sizeof numbers / sizeof numbers[0]; i++) check_number_oracle(numbers[i]);

    tgs_arena arena;
    tgs_arena_init(&arena, 512);
    TgsJsonValue *v = 0;
    check(parse_str(&arena, "-0", &v), "negative zero parses");
    double d = 1.0;
    check(v && tgs_json_as_f64(v, &d) && d == 0.0 && double_bits(d) == 0, "negative zero normalized");
    check(parse_str(&arena, "-0.0", &v), "negative zero real parses");
    check(v && tgs_json_as_f64(v, &d) && double_bits(d) == double_bits(-0.0), "negative zero real kept");
    check(!parse_str(&arena, "1e400", &v), "overflow rejected");
    check(!parse_str(&arena, "1e309", &v), "overflow above max rejected");
    check(!parse_str(&arena, "-1e400", &v), "negative overflow rejected");
    check(parse_str(&arena, "1e-400", &v), "underflow accepted");
    check(v && tgs_json_as_f64(v, &d) && d == 0.0, "underflow is zero");
    check(!parse_str(&arena, "NaN", &v), "NaN rejected");
    check(!parse_str(&arena, "Infinity", &v), "Infinity rejected");
    check(!parse_str(&arena, "0x10", &v), "hex rejected");
    tgs_arena_destroy(&arena);
}

static void test_escapes_unicode(void)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 256);
    TgsJsonValue *v = 0;
    TgsJsonStr s;

    check(parse_str(&arena, "\"\\u0041\"", &v), "unicode A");
    check(v && tgs_json_as_str(v, &s) && s.len == 1 && s.ptr[0] == 'A', "unicode A decoded");

    check(parse_str(&arena, "\"\\ud83d\\ude00\"", &v), "surrogate pair");
    check(v && tgs_json_as_str(v, &s) && s.len == 4
          && (unsigned char)s.ptr[0] == 0xf0 && (unsigned char)s.ptr[1] == 0x9f
          && (unsigned char)s.ptr[2] == 0x98 && (unsigned char)s.ptr[3] == 0x80, "surrogate pair decoded");

    check(parse_str(&arena, "\"\\\"\\\\\\/\\b\\f\\n\\r\\t\"", &v), "simple escapes");
    check(v && tgs_json_as_str(v, &s) && s.len == 8
          && s.ptr[0] == '"' && s.ptr[1] == '\\' && s.ptr[2] == '/'
          && s.ptr[3] == 0x08 && s.ptr[4] == 0x0c && s.ptr[5] == '\n'
          && s.ptr[6] == '\r' && s.ptr[7] == '\t', "simple escapes decoded");

    check(parse_str(&arena, "\"\\u00e9\\u20ac\"", &v), "two byte and three byte");
    check(v && tgs_json_as_str(v, &s) && s.len == 5
          && (unsigned char)s.ptr[0] == 0xc3 && (unsigned char)s.ptr[1] == 0xa9
          && (unsigned char)s.ptr[2] == 0xe2 && (unsigned char)s.ptr[3] == 0x82
          && (unsigned char)s.ptr[4] == 0xac, "two byte and three byte decoded");

    check(parse_str(&arena, "\"\\uffff\"", &v), "max BMP unit");
    check(v && tgs_json_as_str(v, &s) && s.len == 3, "max BMP unit decoded");

    check(!parse_str(&arena, "\"\\u\"", &v), "short unicode escape");
    check(!parse_str(&arena, "\"\\ud83d\"", &v), "lone high surrogate");
    check(!parse_str(&arena, "\"\\ude00\"", &v), "lone low surrogate");
    check(!parse_str(&arena, "\"\\ud83d\\u0041\"", &v), "high surrogate with non surrogate");
    tgs_arena_destroy(&arena);
}

static void test_embedded_nul(void)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 256);
    TgsJsonValue *v = 0;
    TgsJsonStr s;

    check(parse_str(&arena, "\"a\\u0000b\"", &v), "escaped NUL parses");
    check(v && tgs_json_as_str(v, &s) && s.len == 3
          && s.ptr[0] == 'a' && s.ptr[1] == 0 && s.ptr[2] == 'b', "escaped NUL preserved");

    const char raw[] = {'"', 'a', 0, 'b', '"'};
    check(!tgs_json_parse(raw, sizeof raw, &arena, &v), "raw NUL rejected");

    TgsJsonValue *made = tgs_json_value_string(&arena, tgs_json_str("a\0b", 3));
    check(made != 0, "string with NUL constructed");
    tgs_buf buf = {0};
    check(tgs_json_to_string(&buf, made), "string with NUL written");
    check(buf_eq(&buf, "\"a\\u0000b\""), "string with NUL escaped on write");
    tgs_buf_free(&buf);
    tgs_arena_destroy(&arena);
}

static void test_nested(void)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 512);
    TgsJsonValue *v = 0;
    check(parse_str(&arena, "{\"a\":{\"b\":[1,[2,{\"c\":null}]]}}", &v), "nested document");
    const TgsJsonValue *a = tgs_json_get(v, tgs_json_str("a", 1));
    check(a != 0 && tgs_json_is_object(a), "nested object");
    const TgsJsonValue *b = tgs_json_get(a, tgs_json_str("b", 1));
    check(b != 0 && tgs_json_is_array(b), "nested array");
    size_t len = 0;
    check(tgs_json_arr_len(b, &len) && len == 2, "nested array length");
    double first = 0.0;
    check(tgs_json_arr_at(b, 0, &first) && first == 1.0, "nested first number");
    const TgsJsonArray *arr = tgs_json_as_array(b);
    check(arr != 0 && arr->len == 2, "array accessor");
    const TgsJsonValue *inner = arr->items[1];
    check(inner != 0 && tgs_json_is_array(inner), "inner array");
    const TgsJsonArray *inner_arr = tgs_json_as_array(inner);
    check(inner_arr != 0 && inner_arr->len == 2, "inner array length");
    const TgsJsonValue *obj = inner_arr->items[1];
    check(obj != 0 && tgs_json_is_object(obj), "inner object");
    const TgsJsonValue *c = tgs_json_get(obj, tgs_json_str("c", 1));
    check(c != 0 && tgs_json_is_null(c), "inner null");
    tgs_arena_destroy(&arena);
}

static void test_object_order_and_duplicates(void)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 256);
    TgsJsonValue *v = 0;
    check(parse_str(&arena, "{\"z\":1,\"a\":2,\"z\":3}", &v), "object with duplicates");
    const TgsJsonMap *map = tgs_json_as_object(v);
    check(map != 0 && map->len == 3, "duplicate entries preserved");
    check(map && map->entries[0].key.len == 1 && map->entries[0].key.ptr[0] == 'z', "insertion order first");
    check(map && map->entries[1].key.ptr[0] == 'a', "insertion order second");
    double d = 0.0;
    const TgsJsonValue *got = tgs_json_get(v, tgs_json_str("z", 1));
    check(got && tgs_json_as_f64(got, &d) && d == 3.0, "last duplicate wins on get");

    TgsJsonValue *taken = tgs_json_take(&arena, v, tgs_json_str("z", 1));
    check(taken && tgs_json_as_f64(taken, &d) && d == 3.0, "take returns last duplicate");
    const TgsJsonValue *after = tgs_json_get(v, tgs_json_str("z", 1));
    check(after != 0 && tgs_json_is_null(after), "take leaves null");
    tgs_arena_destroy(&arena);
}

static void test_nums_fast_paths(void)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 256);
    TgsJsonValue *v = 0;
    size_t len = 0;

    check(parse_str(&arena, "[1]", &v), "[1] parses");
    check(v && tgs_json_is_nums(v) && !tgs_json_as_array(v), "[1] is nums");
    check(v && tgs_json_arr_len(v, &len) && len == 1, "[1] length");

    check(parse_str(&arena, "[1,2.5]", &v), "[1,2.5] parses");
    check(v && tgs_json_is_nums(v), "[1,2.5] is nums");
    double d = 0.0;
    check(v && tgs_json_arr_at(v, 1, &d) && d == 2.5, "[1,2.5] second");

    check(parse_str(&arena, "[1,2,3]", &v), "[1,2,3] parses");
    check(v && tgs_json_is_nums(v), "[1,2,3] is nums");
    check(v && tgs_json_arr_len(v, &len) && len == 3, "[1,2,3] length");

    check(parse_str(&arena, "[1,2,3,4]", &v), "[1,2,3,4] parses");
    check(v && !tgs_json_is_nums(v) && tgs_json_is_array(v), "[1,2,3,4] is array");
    check(v && tgs_json_arr_len(v, &len) && len == 4, "[1,2,3,4] length");

    check(tgs_json_is_array(v) && tgs_json_is_num_array(v), "[1,2,3,4] num array");

    check(parse_str(&arena, "[\"x\",1]", &v), "mixed array parses");
    check(v && !tgs_json_is_num_array(v), "mixed array not num array");
    tgs_arena_destroy(&arena);
}

static void fill_arrays(char *buffer, size_t depth)
{
    for (size_t i = 0; i < depth; i++) buffer[i] = '[';
    for (size_t i = 0; i < depth; i++) buffer[depth + i] = ']';
    buffer[2 * depth] = 0;
}

static void fill_objects(char *buffer, size_t depth)
{
    size_t pos = 0;
    for (size_t i = 0; i < depth; i++) {
        memcpy(buffer + pos, "{\"a\":", 5);
        pos += 5;
    }
    buffer[pos++] = '1';
    for (size_t i = 0; i < depth; i++) buffer[pos++] = '}';
    buffer[pos] = 0;
}

static void test_deep_nesting(void)
{
    char buffer[1024];
    tgs_arena arena;
    tgs_arena_init(&arena, 256);
    TgsJsonValue *v = 0;

    fill_arrays(buffer, 128);
    check(tgs_json_parse(buffer, strlen(buffer), &arena, &v), "128 nested arrays accepted");
    check(v && tgs_json_is_array(v), "128 nested arrays value");

    fill_arrays(buffer, 129);
    check(!tgs_json_parse(buffer, strlen(buffer), &arena, &v), "129 nested arrays rejected");

    fill_objects(buffer, 128);
    check(tgs_json_parse(buffer, strlen(buffer), &arena, &v), "128 nested objects accepted");

    fill_objects(buffer, 129);
    check(!tgs_json_parse(buffer, strlen(buffer), &arena, &v), "129 nested objects rejected");
    tgs_arena_destroy(&arena);
}

static void check_format(const char *json, const char *expected)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 256);
    TgsJsonValue *v = 0;
    check(parse_str(&arena, json, &v), json);
    if (v) {
        tgs_buf buf = {0};
        check(tgs_json_to_string(&buf, v), "write value");
        check(buf_eq(&buf, expected), expected);
        tgs_buf_free(&buf);
    }
    tgs_arena_destroy(&arena);
}

static void check_format_roundtrip(double value)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 256);
    TgsJsonValue *v = tgs_json_jn(&arena, value);
    tgs_buf buf = {0};
    check(tgs_json_to_string(&buf, v), "format roundtrip write");
    char text[512];
    size_t len = buf.len < sizeof text - 1 ? buf.len : sizeof text - 1;
    if (len) memcpy(text, buf.data, len);
    text[len] = 0;
    double back = strtod(text, 0);
    check(double_bits(back) == double_bits(value), text);
    tgs_buf_free(&buf);
    tgs_arena_destroy(&arena);
}

static void test_number_formatting(void)
{
    check_format("1.0", "1");
    check_format("1e2", "100");
    check_format("0.1", "0.1");
    check_format("1e-7", "0.0000001");
    check_format("1e21", "1000000000000000000000");
    check_format("2.5e-3", "0.0025");
    check_format("-0.0", "-0");
    check_format("-0", "0");
    check_format("1.5", "1.5");
    check_format("100", "100");
    check_format("123.456", "123.456");
    check_format("[1,2.5]", "[1,2.5]");
    check_format("[\"a\",true,null]", "[\"a\",true,null]");
    check_format("{\"a\":1,\"b\":[2,3]}", "{\"a\":1,\"b\":[2,3]}");

    double values[] = {
        0.0, -0.0, 1.0, -1.0, 0.1, 1.0 / 3.0, 1e-300, 1e300, 5e-324,
        1.7976931348623157e308, 2.2250738585072014e-308, 9007199254740992.0,
        123456789.123456789, -0.000123456, 1e21, 1e-7, 6.02214076e23
    };
    for (size_t i = 0; i < sizeof values / sizeof values[0]; i++) check_format_roundtrip(values[i]);
}

static void test_roundtrip(void)
{
    const char *src = "{\"a\":[1,2.5,\"x y\",null,true],\"b\":{\"c\":[]},\"d\":\"\\u00e9\"}";
    tgs_arena arena;
    tgs_arena_init(&arena, 512);
    TgsJsonValue *v = 0;
    check(parse_str(&arena, src, &v), "roundtrip source");
    tgs_buf buf = {0};
    check(tgs_json_to_string(&buf, v), "roundtrip write");
    TgsJsonValue *v2 = 0;
    check(tgs_json_parse((const char *)buf.data, buf.len, &arena, &v2), "roundtrip reparse");
    check(tgs_json_eq(v, v2), "roundtrip equality");
    check(tgs_json_value_eq(v, v2), "roundtrip value equality");
    tgs_buf_free(&buf);
    tgs_arena_destroy(&arena);
}

static void test_equality(void)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 512);
    TgsJsonValue *a = 0;
    TgsJsonValue *b = 0;
    check(parse_str(&arena, "{\"a\":[1,2],\"b\":\"x\"}", &a), "equality a");
    check(parse_str(&arena, "{\"a\":[1,2],\"b\":\"x\"}", &b), "equality b");
    check(tgs_json_eq(a, b), "equal documents");
    check(tgs_json_value_eq(a, b), "equal values");
    TgsJsonValue *c = 0;
    check(parse_str(&arena, "{\"a\":[1,3],\"b\":\"x\"}", &c), "inequality c");
    check(!tgs_json_eq(a, c), "unequal documents");
    check(!tgs_json_value_eq(a, c), "unequal values");
    TgsJsonValue *nums = 0;
    check(parse_str(&arena, "[1,2]", &nums), "nums value");
    check(tgs_json_is_nums(nums), "nums kind");
    TgsJsonValue *arr = tgs_json_value_array(&arena);
    check(tgs_json_array_push(&arena, &arr->data.array, tgs_json_value_number(&arena, 1.0)), "push 1");
    check(tgs_json_array_push(&arena, &arr->data.array, tgs_json_value_number(&arena, 2.0)), "push 2");
    check(tgs_json_eq(nums, arr), "nums equals array");
    check(tgs_json_value_eq(nums, arr), "nums value equals array");
    tgs_arena_destroy(&arena);
}

static void test_map_api(void)
{
    tgs_arena arena;
    tgs_arena_init(&arena, 256);
    TgsJsonValue *obj = tgs_json_jobj(&arena, 0, 0);
    check(obj != 0 && tgs_json_is_object(obj), "empty jobj");
    check(tgs_json_map_insert(&arena, &obj->data.object, tgs_json_str("k", 1), tgs_json_value_number(&arena, 1.0)), "map insert");
    check(tgs_json_map_push(&arena, &obj->data.object, tgs_json_str("k", 1), tgs_json_value_number(&arena, 2.0)), "map push duplicate");
    double d = 0.0;
    const TgsJsonValue *got = tgs_json_get(obj, tgs_json_str("k", 1));
    check(got && tgs_json_as_f64(got, &d) && d == 2.0, "map get reverse");
    TgsJsonValue *mut = tgs_json_map_get_mut(&obj->data.object, tgs_json_str("k", 1));
    check(mut != 0, "map get mut");
    TgsJsonEntry entries[2];
    entries[0].key = tgs_json_str("x", 1);
    entries[0].value = tgs_json_value_number(&arena, 10.0);
    entries[1].key = tgs_json_str("y", 1);
    entries[1].value = tgs_json_value_number(&arena, 20.0);
    TgsJsonValue *built = tgs_json_jobj(&arena, entries, 2);
    check(built && tgs_json_as_object(built)->len == 2, "jobj entries");
    tgs_arena_destroy(&arena);
}

static void test_lexer_api(void)
{
    const char *text = "{\"a\":[1,2,{\"b\":\"c\"}],\"d\":true}";
    tgs_arena arena;
    tgs_arena_init(&arena, 256);
    TgsJsonLexer lexer;
    tgs_json_lexer_init(&lexer, text, strlen(text), &arena);
    check(tgs_json_lexer_peek_byte(&lexer) == '{', "peek object");
    check(tgs_json_lexer_eat(&lexer, '{'), "eat object");
    TgsJsonStr key;
    check(tgs_json_lexer_key(&lexer, &key) && key.len == 1 && key.ptr[0] == 'a', "key a");
    check(tgs_json_lexer_expect(&lexer, ':'), "expect colon");
    size_t pos = tgs_json_lexer_pos(&lexer);
    check(tgs_json_lexer_skip_value(&lexer, 1), "skip value");
    check(tgs_json_lexer_pos(&lexer) > pos, "skip advanced");
    check(tgs_json_lexer_eat(&lexer, ','), "eat comma");
    check(tgs_json_lexer_key(&lexer, &key) && key.len == 1 && key.ptr[0] == 'd', "key d");
    check(tgs_json_lexer_expect(&lexer, ':'), "expect colon 2");
    check(tgs_json_lexer_skip_value(&lexer, 1), "skip true");
    check(tgs_json_lexer_eat(&lexer, '}'), "eat close");
    check(tgs_json_lexer_finish(&lexer), "lexer finish");

    tgs_json_lexer_seek(&lexer, 0);
    check(tgs_json_lexer_enter(&lexer, 0), "enter ok");
    check(tgs_json_lexer_pos(&lexer) == 0, "seek position");
    tgs_arena_destroy(&arena);
}

static void test_skip_value_full(void)
{
    const char *docs[] = {
        "{}", "[]", "1", "-1.5e3", "true", "false", "null", "\"x\\u0041\"",
        "{\"a\":[1,{\"b\":null}],\"c\":\"d\"}", "[[[[1]]]]"
    };
    for (size_t i = 0; i < sizeof docs / sizeof docs[0]; i++) {
        tgs_arena arena;
        tgs_arena_init(&arena, 256);
        TgsJsonLexer lexer;
        tgs_json_lexer_init(&lexer, docs[i], strlen(docs[i]), &arena);
        check(tgs_json_lexer_skip_value(&lexer, 0), docs[i]);
        check(tgs_json_lexer_finish(&lexer), "skip finishes document");
        tgs_arena_destroy(&arena);
    }
}

int main(void)
{
    test_empty_input();
    test_valid_values();
    test_invalid_values();
    test_numbers();
    test_escapes_unicode();
    test_embedded_nul();
    test_nested();
    test_object_order_and_duplicates();
    test_nums_fast_paths();
    test_deep_nesting();
    test_number_formatting();
    test_roundtrip();
    test_equality();
    test_map_api();
    test_lexer_api();
    test_skip_value_full();
    if (failures) {
        printf("json tests: %d failures\n", failures);
        return 1;
    }
    printf("json tests: ok\n");
    return 0;
}
