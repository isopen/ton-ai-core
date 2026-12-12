#include "tgs_jsutil.h"

static bool jsutil_is_finite(double v)
{
    return __builtin_isfinite(v);
}

static double jsutil_from_bits(uint64_t bits)
{
    double v;
    tgs_memcpy(&v, &bits, sizeof v);
    return v;
}

static double jsutil_infinity(void)
{
    return jsutil_from_bits(0x7ff0000000000000ull);
}

static double jsutil_nan(void)
{
    return jsutil_from_bits(0x7ff8000000000000ull);
}

static size_t jsutil_ws_at(const uint8_t *p, size_t n)
{
    if (n == 0) return 0;
    uint8_t c = p[0];
    if (c == 0x20 || (c >= 0x09 && c <= 0x0d)) return 1;
    if (c == 0xc2 && n >= 2 && (p[1] == 0xa0 || p[1] == 0x85)) return 2;
    if (c == 0xe1 && n >= 3 && p[1] == 0x9a && p[2] == 0x80) return 3;
    if (c == 0xe2 && n >= 3) {
        uint8_t b = p[1];
        uint8_t d = p[2];
        if (b == 0x80 && ((d >= 0x80 && d <= 0x8a) || d == 0xa8 || d == 0xa9 || d == 0xaf)) return 3;
        if (b == 0x81 && d == 0x9f) return 3;
    }
    if (c == 0xe3 && n >= 3 && p[1] == 0x80 && p[2] == 0x80) return 3;
    return 0;
}

static void jsutil_trim(const char **text, size_t *len)
{
    const char *s = *text;
    size_t n = *len;
    size_t start = 0;
    while (start < n) {
        size_t w = jsutil_ws_at((const uint8_t *)s + start, n - start);
        if (!w) break;
        start += w;
    }
    size_t i = start;
    size_t end = start;
    while (i < n) {
        size_t w = jsutil_ws_at((const uint8_t *)s + i, n - i);
        if (w) {
            i += w;
        } else {
            i++;
            end = i;
        }
    }
    *text = s + start;
    *len = end - start;
}

static bool jsutil_digit(char c)
{
    return c >= '0' && c <= '9';
}

static bool jsutil_match_ci(const char *s, size_t len, const char *word, size_t word_len)
{
    if (len != word_len) return false;
    for (size_t i = 0; i < len; i++) {
        char a = s[i];
        char b = word[i];
        if (a >= 'A' && a <= 'Z') a = (char)(a - 'A' + 'a');
        if (b >= 'A' && b <= 'Z') b = (char)(b - 'A' + 'a');
        if (a != b) return false;
    }
    return true;
}

static bool jsutil_parse_number(const char *text, size_t len, double *out)
{
    static const double pow10[23] = {
        1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11,
        1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22
    };
    jsutil_trim(&text, &len);
    if (len == 0) {
        *out = 0.0;
        return true;
    }
    size_t i = 0;
    bool neg = false;
    if (text[i] == '+' || text[i] == '-') {
        neg = text[i] == '-';
        i++;
    }
    if (jsutil_match_ci(text + i, len - i, "infinity", 8)
        || jsutil_match_ci(text + i, len - i, "inf", 3)) {
        *out = neg ? -jsutil_infinity() : jsutil_infinity();
        return true;
    }
    if (jsutil_match_ci(text + i, len - i, "nan", 3)) {
        *out = jsutil_nan();
        return true;
    }
    double mant = 0.0;
    size_t digits = 0;
    int64_t exp10 = 0;
    while (i < len && jsutil_digit(text[i])) {
        mant = mant * 10.0 + (double)(text[i] - '0');
        digits++;
        i++;
    }
    if (i < len && text[i] == '.') {
        i++;
        while (i < len && jsutil_digit(text[i])) {
            mant = mant * 10.0 + (double)(text[i] - '0');
            digits++;
            exp10--;
            i++;
        }
    }
    if (digits == 0) return false;
    if (i < len && (text[i] == 'e' || text[i] == 'E')) {
        i++;
        bool eneg = false;
        if (i < len && (text[i] == '+' || text[i] == '-')) {
            eneg = text[i] == '-';
            i++;
        }
        if (i >= len || !jsutil_digit(text[i])) return false;
        int64_t e = 0;
        while (i < len && jsutil_digit(text[i])) {
            if (e < 100000000) e = e * 10 + (text[i] - '0');
            i++;
        }
        exp10 += eneg ? -e : e;
    }
    if (i != len) return false;
    while (exp10 > 22) {
        mant *= 1e22;
        exp10 -= 22;
    }
    while (exp10 < -22) {
        mant /= 1e22;
        exp10 += 22;
    }
    if (exp10 >= 0) {
        mant *= pow10[(size_t)exp10];
    } else {
        mant /= pow10[(size_t)(-exp10)];
    }
    *out = neg ? -mant : mant;
    return true;
}

double tgs_jsutil_number(const TgsJsonValue *v)
{
    if (!v) return jsutil_nan();
    switch (v->kind) {
    case TGS_JSON_NUMBER:
        return v->data.number;
    case TGS_JSON_STRING: {
        double out = 0.0;
        if (jsutil_parse_number(v->data.string.ptr, v->data.string.len, &out)) return out;
        return jsutil_nan();
    }
    case TGS_JSON_BOOL:
        return v->data.boolean ? 1.0 : 0.0;
    case TGS_JSON_NULL:
        return 0.0;
    default:
        return jsutil_nan();
    }
}

double tgs_jsutil_number_of(const TgsJsonValue *v)
{
    if (!v) return jsutil_nan();
    return tgs_jsutil_number(v);
}

bool tgs_jsutil_truthy(const TgsJsonValue *v)
{
    if (!v) return false;
    switch (v->kind) {
    case TGS_JSON_BOOL:
        return v->data.boolean;
    case TGS_JSON_NUMBER: {
        double f = v->data.number;
        return f != 0.0 && f == f;
    }
    case TGS_JSON_STRING:
        return v->data.string.len != 0;
    case TGS_JSON_NULL:
        return false;
    default:
        return true;
    }
}

bool tgs_jsutil_is_object(const TgsJsonValue *v)
{
    return tgs_json_is_object(v) || tgs_json_is_array(v);
}

static TgsJsonStr jsutil_number_str(tgs_arena *arena, double v)
{
    if (!jsutil_is_finite(v)) return tgs_json_str("NaN", 3);
    double av = v < 0.0 ? -v : v;
    if (av < 1e15) {
        int64_t iv = (int64_t)v;
        if ((double)iv == v) {
            char tmp[32];
            size_t n = 0;
            bool neg = iv < 0;
            uint64_t u = neg ? (uint64_t)(-(iv + 1)) + 1 : (uint64_t)iv;
            do {
                tmp[n++] = (char)('0' + (u % 10));
                u /= 10;
            } while (u);
            if (neg) tmp[n++] = '-';
            char *out = (char *)tgs_arena_alloc(arena, n, 1);
            if (!out) return tgs_json_str("", 0);
            for (size_t i = 0; i < n; i++) out[i] = tmp[n - 1 - i];
            return tgs_json_str(out, n);
        }
    }
    tgs_buf buf = {0};
    TgsJsonStr out = {0, 0};
    if (tgs_json_write_number(&buf, v)) {
        char *copy = (char *)tgs_arena_alloc(arena, buf.len ? buf.len : 1, 1);
        if (copy) {
            if (buf.len) tgs_memcpy(copy, buf.data, buf.len);
            out = tgs_json_str(copy, buf.len);
        }
    }
    tgs_buf_free(&buf);
    return out;
}

TgsJsonStr tgs_jsutil_str(tgs_arena *arena, const TgsJsonValue *v)
{
    if (!v) return tgs_json_str("", 0);
    switch (v->kind) {
    case TGS_JSON_STRING:
        return v->data.string;
    case TGS_JSON_NUMBER:
        return jsutil_number_str(arena, v->data.number);
    case TGS_JSON_BOOL:
        return v->data.boolean ? tgs_json_str("true", 4) : tgs_json_str("false", 5);
    case TGS_JSON_NULL:
        return tgs_json_str("null", 4);
    default:
        return tgs_json_str("[object Object]", 15);
    }
}

bool tgs_jsutil_opt_str(tgs_arena *arena, const TgsJsonValue *v, TgsJsonStr *out)
{
    if (!v) return false;
    if (out) *out = tgs_jsutil_str(arena, v);
    return true;
}

TgsJsonStr tgs_jsutil_owned_str(tgs_arena *arena, const TgsJsonValue *v)
{
    return tgs_jsutil_str(arena, v);
}

bool tgs_jsutil_owned_opt_str(tgs_arena *arena, const TgsJsonValue *v, TgsJsonStr *out)
{
    return tgs_jsutil_opt_str(arena, v, out);
}

bool tgs_jsutil_strict_number(const TgsJsonValue *v, double *out)
{
    if (!v || v->kind != TGS_JSON_NUMBER) return false;
    if (!jsutil_is_finite(v->data.number)) return false;
    if (out) *out = v->data.number;
    return true;
}

bool tgs_jsutil_strict_eq(const TgsJsonValue *a, const TgsJsonValue *b)
{
    if (!a || !b) return false;
    if (a->kind == TGS_JSON_NUMBER && b->kind == TGS_JSON_NUMBER) {
        return a->data.number == b->data.number;
    }
    if (a->kind == TGS_JSON_STRING && b->kind == TGS_JSON_STRING) {
        return tgs_json_str_eq(a->data.string, b->data.string);
    }
    if (a->kind == TGS_JSON_BOOL && b->kind == TGS_JSON_BOOL) {
        return a->data.boolean == b->data.boolean;
    }
    if (a->kind == TGS_JSON_NULL && b->kind == TGS_JSON_NULL) return true;
    return !tgs_json_is_array(a) && !tgs_json_is_array(b);
}

const TgsJsonValue *tgs_jsutil_unwrap_value(const TgsJsonValue *v)
{
    if (v && v->kind == TGS_JSON_ARRAY && v->data.array.len == 1) {
        TgsJsonValue *item = v->data.array.items[0];
        if (item && (item->kind == TGS_JSON_OBJECT || item->kind == TGS_JSON_NULL)) return item;
    }
    return v;
}

const TgsJsonValue *tgs_jsutil_unwrap_value_owned(const TgsJsonValue *v)
{
    return tgs_jsutil_unwrap_value(v);
}

bool tgs_jsutil_is_num_array(const TgsJsonValue *v)
{
    return tgs_json_is_num_array(v);
}

TgsJsonValue *tgs_jsutil_num_value(tgs_arena *arena, double v)
{
    if (jsutil_is_finite(v)) return tgs_json_value_number(arena, v);
    return tgs_json_value_null(arena);
}

bool tgs_jsutil_f64_vec(tgs_arena *arena, const TgsJsonValue *v, double **out, size_t *out_len)
{
    if (out) *out = 0;
    if (out_len) *out_len = 0;
    if (!v) return false;
    if (v->kind == TGS_JSON_NUMS) {
        size_t len = tgs_json_nums_len(&v->data.nums);
        double *items = (double *)tgs_arena_alloc(arena, (len ? len : 1) * sizeof(double), 8);
        if (!items) return false;
        for (size_t i = 0; i < len; i++) {
            if (!tgs_json_nums_get(&v->data.nums, i, &items[i])) items[i] = jsutil_nan();
        }
        if (out) *out = items;
        if (out_len) *out_len = len;
        return true;
    }
    if (v->kind == TGS_JSON_ARRAY) {
        size_t len = v->data.array.len;
        double *items = (double *)tgs_arena_alloc(arena, (len ? len : 1) * sizeof(double), 8);
        if (!items) return false;
        for (size_t i = 0; i < len; i++) items[i] = tgs_jsutil_number(v->data.array.items[i]);
        if (out) *out = items;
        if (out_len) *out_len = len;
        return true;
    }
    return false;
}
