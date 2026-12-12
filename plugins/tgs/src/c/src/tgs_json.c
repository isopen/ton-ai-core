#include "tgs_json.h"

#define TGS_JSON_MAX_DEPTH 128
#define TGS_JSON_MAX_NODES 500000
#define TGS_JSON_BIG_LIMBS 160
#define TGS_JSON_MAX_DIGITS 800

static const double json_pow10[23] = {
    1e0, 1e1, 1e2, 1e3, 1e4, 1e5, 1e6, 1e7, 1e8, 1e9, 1e10, 1e11,
    1e12, 1e13, 1e14, 1e15, 1e16, 1e17, 1e18, 1e19, 1e20, 1e21, 1e22
};

static bool json_is_digit(char c)
{
    return c >= '0' && c <= '9';
}

static bool json_is_ws(uint8_t c)
{
    return c == ' ' || c == '\t' || c == '\n' || c == '\r';
}

static bool json_bytes_eq(const char *a, const char *b, size_t len)
{
    for (size_t i = 0; i < len; i++) {
        if ((uint8_t)a[i] != (uint8_t)b[i]) return false;
    }
    return true;
}

static double json_f64_from_bits(uint64_t bits)
{
    double v;
    tgs_memcpy(&v, &bits, sizeof v);
    return v;
}

static uint64_t json_f64_bits(double v)
{
    uint64_t bits;
    tgs_memcpy(&bits, &v, sizeof bits);
    return bits;
}

static double json_infinity(void)
{
    return json_f64_from_bits(0x7ff0000000000000ull);
}

static bool json_is_finite(double v)
{
    return v == v && v - v == 0.0;
}

typedef struct {
    uint32_t w[TGS_JSON_BIG_LIMBS];
    size_t n;
} JsonBig;

static void json_big_zero(JsonBig *a)
{
    a->n = 0;
}

static void json_big_set_u64(JsonBig *a, uint64_t v)
{
    a->n = 0;
    while (v) {
        a->w[a->n++] = (uint32_t)v;
        v >>= 32;
    }
}

static void json_big_set_pow2(JsonBig *a, size_t e)
{
    a->n = (e >> 5) + 1;
    for (size_t i = 0; i < a->n; i++) a->w[i] = 0;
    a->w[e >> 5] = (uint32_t)1u << (e & 31);
}

static void json_big_normalize(JsonBig *a)
{
    while (a->n && a->w[a->n - 1] == 0) a->n--;
}

static size_t json_big_bitlen(const JsonBig *a)
{
    if (a->n == 0) return 0;
    uint32_t top = a->w[a->n - 1];
    size_t bits = 0;
    while (top) {
        bits++;
        top >>= 1;
    }
    return (a->n - 1) * 32 + bits;
}

static bool json_big_mul_small(JsonBig *a, uint32_t m)
{
    uint64_t carry = 0;
    for (size_t i = 0; i < a->n; i++) {
        uint64_t t = (uint64_t)a->w[i] * m + carry;
        a->w[i] = (uint32_t)t;
        carry = t >> 32;
    }
    if (carry) {
        if (a->n >= TGS_JSON_BIG_LIMBS) return false;
        a->w[a->n++] = (uint32_t)carry;
    }
    return true;
}

static bool json_big_add_small(JsonBig *a, uint32_t v)
{
    uint64_t carry = v;
    size_t i = 0;
    while (carry && i < a->n) {
        uint64_t t = (uint64_t)a->w[i] + carry;
        a->w[i] = (uint32_t)t;
        carry = t >> 32;
        i++;
    }
    if (carry) {
        if (a->n >= TGS_JSON_BIG_LIMBS) return false;
        a->w[a->n++] = (uint32_t)carry;
    }
    return true;
}

static bool json_big_add(JsonBig *a, const JsonBig *b)
{
    size_t n = a->n > b->n ? a->n : b->n;
    if (n > TGS_JSON_BIG_LIMBS) return false;
    uint64_t carry = 0;
    for (size_t i = 0; i < n; i++) {
        uint64_t t = carry;
        if (i < a->n) t += a->w[i];
        if (i < b->n) t += b->w[i];
        a->w[i] = (uint32_t)t;
        carry = t >> 32;
    }
    a->n = n;
    if (carry) {
        if (a->n >= TGS_JSON_BIG_LIMBS) return false;
        a->w[a->n++] = (uint32_t)carry;
    }
    return true;
}

static void json_big_sub(JsonBig *a, const JsonBig *b)
{
    uint64_t borrow = 0;
    for (size_t i = 0; i < a->n; i++) {
        uint64_t av = a->w[i];
        uint64_t bv = i < b->n ? b->w[i] : 0;
        uint64_t t = av - bv - borrow;
        borrow = av < bv + borrow ? 1 : 0;
        a->w[i] = (uint32_t)t;
    }
    json_big_normalize(a);
}

static int json_big_cmp(const JsonBig *a, const JsonBig *b)
{
    if (a->n != b->n) return a->n < b->n ? -1 : 1;
    for (size_t i = a->n; i-- > 0;) {
        if (a->w[i] != b->w[i]) return a->w[i] < b->w[i] ? -1 : 1;
    }
    return 0;
}

static bool json_big_shl(JsonBig *a, size_t bits)
{
    if (a->n == 0 || bits == 0) return true;
    size_t words = bits >> 5;
    unsigned rem = (unsigned)(bits & 31);
    size_t old_n = a->n;
    size_t need = old_n + words + (rem ? 1 : 0);
    if (need > TGS_JSON_BIG_LIMBS) return false;
    if (words) {
        for (size_t i = old_n; i-- > 0;) a->w[i + words] = a->w[i];
        for (size_t i = 0; i < words; i++) a->w[i] = 0;
    }
    if (rem) {
        a->w[old_n + words] = 0;
        for (size_t i = old_n + words; i > words; i--) {
            a->w[i] = (a->w[i] << rem) | (a->w[i - 1] >> (32 - rem));
        }
        a->w[words] <<= rem;
    }
    a->n = need;
    json_big_normalize(a);
    return true;
}

static bool json_big_mul_pow10(JsonBig *a, unsigned k)
{
    for (unsigned i = 0; i < k; i++) {
        if (!json_big_mul_small(a, 10)) return false;
    }
    return true;
}

static int json_cmp_scaled(const JsonBig *n, const JsonBig *q, int k, bool sticky)
{
    int cmp;
    if (k >= 0) {
        JsonBig t = *q;
        if (!json_big_shl(&t, (size_t)k)) return -1;
        cmp = json_big_cmp(n, &t);
    } else {
        JsonBig t = *n;
        if (!json_big_shl(&t, (size_t)(-k))) return 1;
        cmp = json_big_cmp(&t, q);
    }
    if (cmp == 0 && sticky) return 1;
    return cmp;
}

static bool json_parse_f64(const char *text, size_t len, double *out)
{
    size_t i = 0;
    bool neg = false;
    if (i < len && text[i] == '-') {
        neg = true;
        i++;
    }
    uint8_t digits[TGS_JSON_MAX_DIGITS];
    size_t nd = 0;
    size_t extra = 0;
    bool sticky = false;
    int64_t frac = 0;
    bool frac_seen = false;
    for (; i < len; i++) {
        char c = text[i];
        if (c >= '0' && c <= '9') {
            uint8_t d = (uint8_t)(c - '0');
            if (nd == 0 && d == 0) {
                if (frac_seen) frac++;
                continue;
            }
            if (nd < TGS_JSON_MAX_DIGITS) {
                digits[nd++] = d;
            } else {
                extra++;
                if (d) sticky = true;
            }
            if (frac_seen) frac++;
        } else if (c == '.') {
            frac_seen = true;
        } else {
            break;
        }
    }
    int64_t exp_part = 0;
    if (i < len && (text[i] | 0x20) == 'e') {
        i++;
        bool eneg = false;
        if (i < len && (text[i] == '+' || text[i] == '-')) {
            eneg = text[i] == '-';
            i++;
        }
        int64_t e = 0;
        for (; i < len; i++) {
            char c = text[i];
            if (c < '0' || c > '9') break;
            if (e < 100000000) e = e * 10 + (c - '0');
        }
        exp_part = eneg ? -e : e;
    }
    if (nd == 0) {
        *out = neg ? -0.0 : 0.0;
        return true;
    }
    int64_t e10 = exp_part - frac + (int64_t)extra;
    while (nd > 1 && digits[nd - 1] == 0) {
        nd--;
        e10++;
    }
    int64_t mag = (int64_t)nd - 1 + e10;
    if (mag > 308) {
        double inf = json_infinity();
        *out = neg ? -inf : inf;
        return true;
    }
    if (mag < -324) {
        *out = neg ? -0.0 : 0.0;
        return true;
    }
    if (nd <= 19) {
        uint64_t mant = 0;
        for (size_t d = 0; d < nd; d++) mant = mant * 10 + digits[d];
        if (mant <= (1ull << 53) && e10 >= -22 && e10 <= 22) {
            double v = e10 >= 0 ? (double)mant * json_pow10[e10] : (double)mant / json_pow10[-e10];
            *out = neg ? -v : v;
            return true;
        }
    }
    JsonBig n;
    JsonBig q;
    json_big_zero(&n);
    for (size_t d = 0; d < nd; d++) {
        json_big_mul_small(&n, 10);
        json_big_add_small(&n, digits[d]);
    }
    json_big_zero(&q);
    json_big_add_small(&q, 1);
    if (e10 >= 0) {
        if (!json_big_mul_pow10(&n, (unsigned)e10)) return false;
    } else {
        if (!json_big_mul_pow10(&q, (unsigned)(-e10))) return false;
    }
    int e2 = (int)json_big_bitlen(&n) - (int)json_big_bitlen(&q);
    while (json_cmp_scaled(&n, &q, e2, sticky) < 0) e2--;
    while (json_cmp_scaled(&n, &q, e2 + 1, sticky) >= 0) e2++;
    if (e2 > 1023) {
        double inf = json_infinity();
        *out = neg ? -inf : inf;
        return true;
    }
    JsonBig ns = n;
    JsonBig qs = q;
    int t = e2 < -1022 ? -1021 : e2 + 1;
    if (t >= 0) {
        if (!json_big_shl(&qs, (size_t)t)) return false;
    } else {
        if (!json_big_shl(&ns, (size_t)(-t))) return false;
    }
    uint64_t sig = 0;
    for (int bit = 0; bit < 53; bit++) {
        if (!json_big_shl(&ns, 1)) return false;
        sig <<= 1;
        if (json_big_cmp(&ns, &qs) >= 0) {
            json_big_sub(&ns, &qs);
            sig |= 1;
        }
    }
    JsonBig twice = ns;
    if (!json_big_mul_small(&twice, 2)) return false;
    int rcmp = json_big_cmp(&twice, &qs);
    bool round_up;
    if (rcmp > 0) round_up = true;
    else if (rcmp < 0) round_up = false;
    else if (sticky) round_up = true;
    else round_up = (sig & 1) != 0;
    if (round_up) sig++;
    double result;
    if (e2 < -1022) {
        result = sig ? json_f64_from_bits(sig) : 0.0;
    } else {
        if (sig == (1ull << 53)) {
            sig >>= 1;
            e2++;
        }
        if (e2 > 1023) {
            result = json_infinity();
        } else {
            uint64_t bits = ((uint64_t)(e2 + 1023) << 52) | (sig & ((1ull << 52) - 1));
            result = json_f64_from_bits(bits);
        }
    }
    *out = neg ? -result : result;
    return true;
}

static int json_bitlen_u64(uint64_t v)
{
    int n = 0;
    while (v) {
        v >>= 1;
        n++;
    }
    return n;
}

static int64_t json_floor_div(int64_t a, int64_t b)
{
    int64_t q = a / b;
    int64_t r = a % b;
    if (r != 0 && ((r < 0) != (b < 0))) q--;
    return q;
}

static bool json_shorten_digits(double v, char *digits, size_t *nd, int *k);

static bool json_format_digits(double v, char *digits, size_t *out_nd, int *out_k)
{
    uint64_t bits = json_f64_bits(v);
    int expf = (int)((bits >> 52) & 0x7ff);
    uint64_t frac = bits & ((1ull << 52) - 1);
    uint64_t dmant;
    uint64_t dminus;
    uint64_t dplus;
    int dexp;
    bool inclusive;
    if (expf == 0) {
        dmant = frac << 1;
        dexp = -1075;
        dminus = 1;
        dplus = 1;
        inclusive = true;
    } else {
        uint64_t m = frac | (1ull << 52);
        inclusive = (m & 1) == 0;
        if (expf == 1) {
            dmant = m << 2;
            dexp = -1076;
            dminus = 1;
            dplus = 2;
        } else {
            dmant = m << 1;
            dexp = expf - 1076;
            dminus = 1;
            dplus = 1;
        }
    }
    int nbits = json_bitlen_u64(dmant + dplus);
    int64_t estimate = ((int64_t)nbits + dexp) * 1292913986;
    int k = (int)json_floor_div(estimate, 4294967296);
    JsonBig r;
    JsonBig s;
    JsonBig mp;
    JsonBig mm;
    if (dexp < 0) {
        json_big_set_u64(&r, dmant);
        json_big_set_pow2(&s, (size_t)(-dexp));
        json_big_set_u64(&mp, dplus);
        json_big_set_u64(&mm, dminus);
    } else {
        json_big_set_u64(&r, dmant);
        if (!json_big_shl(&r, (size_t)dexp)) return false;
        json_big_set_u64(&s, 1);
        json_big_set_u64(&mp, dplus);
        if (!json_big_shl(&mp, (size_t)dexp)) return false;
        json_big_set_u64(&mm, dminus);
        if (!json_big_shl(&mm, (size_t)dexp)) return false;
    }
    if (k > 0) {
        if (!json_big_mul_pow10(&s, (unsigned)k)) return false;
    } else if (k < 0) {
        unsigned u = (unsigned)(-k);
        if (!json_big_mul_pow10(&r, u)) return false;
        if (!json_big_mul_pow10(&mp, u)) return false;
        if (!json_big_mul_pow10(&mm, u)) return false;
    }
    JsonBig upper = r;
    if (!json_big_add(&upper, &mp)) return false;
    int fixcmp = json_big_cmp(&s, &upper);
    if (inclusive ? fixcmp <= 0 : fixcmp < 0) {
        k += 1;
    } else {
        if (!json_big_mul_small(&r, 10)) return false;
        if (!json_big_mul_small(&mp, 10)) return false;
        if (!json_big_mul_small(&mm, 10)) return false;
    }
    size_t nd = 0;
    bool done = false;
    for (int guard = 0; guard < 40; guard++) {
        int d = 0;
        while (json_big_cmp(&r, &s) >= 0) {
            json_big_sub(&r, &s);
            d++;
        }
        bool down = inclusive ? json_big_cmp(&r, &mm) <= 0 : json_big_cmp(&r, &mm) < 0;
        JsonBig sum = r;
        if (!json_big_add(&sum, &mp)) return false;
        bool up = inclusive ? json_big_cmp(&sum, &s) >= 0 : json_big_cmp(&sum, &s) > 0;
        digits[nd++] = (char)d;
        if (down || up) {
            bool round_up = false;
            if (up) {
                if (!down) {
                    round_up = true;
                } else {
                    JsonBig twice = r;
                    if (!json_big_mul_small(&twice, 2)) return false;
                    round_up = json_big_cmp(&twice, &s) >= 0;
                }
            }
            if (round_up) digits[nd - 1] = (char)(d + 1);
            done = true;
            break;
        }
        if (!json_big_mul_small(&r, 10)) return false;
        if (!json_big_mul_small(&mp, 10)) return false;
        if (!json_big_mul_small(&mm, 10)) return false;
    }
    if (!done || nd == 0) return false;
    if (digits[nd - 1] == 10) {
        size_t j = nd - 1;
        bool carry = true;
        digits[j] = 0;
        while (carry && j > 0) {
            j--;
            if (digits[j] < 9) {
                digits[j]++;
                carry = false;
            } else {
                digits[j] = 0;
            }
        }
        if (carry) {
            digits[0] = 1;
            for (size_t t = 1; t < nd; t++) digits[t] = 0;
            digits[nd++] = 0;
            k++;
        }
    }
    for (size_t j = 0; j < nd; j++) digits[j] = (char)('0' + digits[j]);
    if (frac == 0 || expf == 1) {
        if (!json_shorten_digits(v, digits, &nd, &k)) return false;
    }
    *out_nd = nd;
    *out_k = k;
    return true;
}

static bool json_decimal_candidate(char *out, size_t *out_len, uint64_t mantissa, int exp)
{
    char tmp[24];
    size_t td = 0;
    do {
        tmp[td++] = (char)('0' + (mantissa % 10));
        mantissa /= 10;
    } while (mantissa);
    size_t len = 0;
    while (td) out[len++] = tmp[--td];
    out[len++] = 'e';
    if (exp < 0) {
        out[len++] = '-';
        exp = -exp;
    }
    char etmp[12];
    size_t ed = 0;
    do {
        etmp[ed++] = (char)('0' + (exp % 10));
        exp /= 10;
    } while (exp);
    while (ed) out[len++] = etmp[--ed];
    *out_len = len;
    return true;
}

static bool json_shorten_digits(double v, char *digits, size_t *nd, int *k)
{
    size_t n = *nd;
    uint64_t bits = json_f64_bits(v) & 0x7fffffffffffffffull;
    for (size_t p = 1; p < n; p++) {
        uint64_t d = 0;
        for (size_t i = 0; i < p; i++) d = d * 10 + (uint64_t)(digits[i] - '0');
        int exp = *k - (int)p;
        char text[48];
        size_t tl = 0;
        bool a_ok = false;
        bool b_ok = false;
        double a = 0.0;
        double b = 0.0;
        json_decimal_candidate(text, &tl, d, exp);
        if (json_parse_f64(text, tl, &a)) a_ok = json_f64_bits(a) == bits;
        json_decimal_candidate(text, &tl, d + 1, exp);
        if (json_parse_f64(text, tl, &b)) b_ok = json_f64_bits(b) == bits;
        if (!a_ok && !b_ok) continue;
        bool pick_up = false;
        if (a_ok && b_ok) {
            char next = digits[p];
            if (next > '5') {
                pick_up = true;
            } else if (next == '5') {
                bool nonzero = false;
                for (size_t i = p + 1; i < n; i++) {
                    if (digits[i] != '0') nonzero = true;
                }
                pick_up = nonzero ? true : (((digits[p - 1] - '0') & 1) != 0);
            }
        } else {
            pick_up = b_ok;
        }
        if (pick_up) {
            size_t j = p;
            bool carry = true;
            while (carry && j > 0) {
                j--;
                if (digits[j] < '9') {
                    digits[j]++;
                    carry = false;
                } else {
                    digits[j] = '0';
                }
            }
            if (carry) {
                digits[0] = '1';
                *nd = 1;
                (*k)++;
                return true;
            }
        }
        *nd = p;
        while (*nd > 1 && digits[*nd - 1] == '0') (*nd)--;
        return true;
    }
    return true;
}

static bool json_buf_push_byte(tgs_buf *out, char c)
{
    return tgs_buf_push(out, &c, 1);
}

static bool json_buf_push_text(tgs_buf *out, const char *s, size_t len)
{
    return tgs_buf_push(out, s, len);
}

bool tgs_json_write_number(tgs_buf *out, double n)
{
    uint64_t bits = json_f64_bits(n);
    bool neg = (bits >> 63) != 0;
    int expf = (int)((bits >> 52) & 0x7ff);
    uint64_t frac = bits & ((1ull << 52) - 1);
    if (expf == 0x7ff) {
        if (frac == 0) return json_buf_push_text(out, neg ? "-inf" : "inf", neg ? 4 : 3);
        return json_buf_push_text(out, "NaN", 3);
    }
    if (expf == 0 && frac == 0) {
        return json_buf_push_text(out, neg ? "-0" : "0", neg ? 2 : 1);
    }
    if (n > -9007199254740992.0 && n < 9007199254740992.0 && n == (double)(int64_t)n) {
        char tmp[24];
        size_t len = 0;
        uint64_t mag = (uint64_t)(n < 0.0 ? -n : n);
        do {
            tmp[len++] = (char)('0' + (int)(mag % 10));
            mag /= 10;
        } while (mag);
        if (n < 0.0 && !json_buf_push_byte(out, '-')) return false;
        while (len) {
            if (!json_buf_push_byte(out, tmp[--len])) return false;
        }
        return true;
    }
    char digits[48];
    size_t nd = 0;
    int k = 0;
    if (!json_format_digits(n, digits, &nd, &k)) return false;
    if (neg && !json_buf_push_byte(out, '-')) return false;
    if (k >= 1) {
        size_t int_digits = (size_t)k;
        for (size_t i = 0; i < int_digits; i++) {
            char c = i < nd ? digits[i] : '0';
            if (!json_buf_push_byte(out, c)) return false;
        }
        if (nd > int_digits) {
            if (!json_buf_push_byte(out, '.')) return false;
            if (!json_buf_push_text(out, digits + int_digits, nd - int_digits)) return false;
        }
    } else {
        if (!json_buf_push_text(out, "0.", 2)) return false;
        for (size_t i = 0; i < (size_t)(-k); i++) {
            if (!json_buf_push_byte(out, '0')) return false;
        }
        if (!json_buf_push_text(out, digits, nd)) return false;
    }
    return true;
}

TgsJsonStr tgs_json_str(const char *s, size_t len)
{
    TgsJsonStr out;
    out.ptr = s;
    out.len = len;
    return out;
}

TgsJsonStr tgs_json_str_copy(tgs_arena *arena, const char *s, size_t len)
{
    TgsJsonStr out;
    out.ptr = 0;
    out.len = 0;
    if (!arena) return out;
    char *copy = (char *)tgs_arena_alloc(arena, len ? len : 1, 1);
    if (!copy) return out;
    if (len) tgs_memcpy(copy, s, len);
    out.ptr = copy;
    out.len = len;
    return out;
}

bool tgs_json_str_eq(TgsJsonStr a, TgsJsonStr b)
{
    if (a.len != b.len) return false;
    return json_bytes_eq(a.ptr, b.ptr, a.len);
}

bool tgs_json_str_eq_bytes(TgsJsonStr a, const char *s, size_t len)
{
    if (a.len != len) return false;
    return json_bytes_eq(a.ptr, s, len);
}

TgsJsonNums tgs_json_nums1(double a)
{
    TgsJsonNums n;
    n.kind = TGS_JSON_NUMS_1;
    n.v[0] = a;
    n.v[1] = 0.0;
    n.v[2] = 0.0;
    return n;
}

TgsJsonNums tgs_json_nums2(double a, double b)
{
    TgsJsonNums n;
    n.kind = TGS_JSON_NUMS_2;
    n.v[0] = a;
    n.v[1] = b;
    n.v[2] = 0.0;
    return n;
}

TgsJsonNums tgs_json_nums3(double a, double b, double c)
{
    TgsJsonNums n;
    n.kind = TGS_JSON_NUMS_3;
    n.v[0] = a;
    n.v[1] = b;
    n.v[2] = c;
    return n;
}

size_t tgs_json_nums_len(const TgsJsonNums *nums)
{
    if (!nums) return 0;
    return (size_t)nums->kind;
}

bool tgs_json_nums_is_empty(const TgsJsonNums *nums)
{
    (void)nums;
    return false;
}

bool tgs_json_nums_get(const TgsJsonNums *nums, size_t i, double *out)
{
    if (!nums || i >= (size_t)nums->kind) return false;
    if (out) *out = nums->v[i];
    return true;
}

bool tgs_json_nums_first(const TgsJsonNums *nums, double *out)
{
    return tgs_json_nums_get(nums, 0, out);
}

static TgsJsonValue *json_value_alloc(tgs_arena *arena, TgsJsonKind kind)
{
    TgsJsonValue *v = (TgsJsonValue *)tgs_arena_alloc(arena, sizeof(TgsJsonValue), 8);
    if (!v) return 0;
    tgs_memset(v, 0, sizeof *v);
    v->kind = kind;
    return v;
}

TgsJsonValue *tgs_json_value_new(tgs_arena *arena, TgsJsonKind kind)
{
    return json_value_alloc(arena, kind);
}

TgsJsonValue *tgs_json_value_null(tgs_arena *arena)
{
    return json_value_alloc(arena, TGS_JSON_NULL);
}

TgsJsonValue *tgs_json_value_bool(tgs_arena *arena, bool b)
{
    TgsJsonValue *v = json_value_alloc(arena, TGS_JSON_BOOL);
    if (v) v->data.boolean = b;
    return v;
}

TgsJsonValue *tgs_json_value_number(tgs_arena *arena, double n)
{
    TgsJsonValue *v = json_value_alloc(arena, TGS_JSON_NUMBER);
    if (v) v->data.number = n;
    return v;
}

TgsJsonValue *tgs_json_value_string(tgs_arena *arena, TgsJsonStr s)
{
    TgsJsonValue *v = json_value_alloc(arena, TGS_JSON_STRING);
    if (v) v->data.string = s;
    return v;
}

TgsJsonValue *tgs_json_value_array(tgs_arena *arena)
{
    return json_value_alloc(arena, TGS_JSON_ARRAY);
}

TgsJsonValue *tgs_json_value_nums(tgs_arena *arena, TgsJsonNums nums)
{
    TgsJsonValue *v = json_value_alloc(arena, TGS_JSON_NUMS);
    if (v) v->data.nums = nums;
    return v;
}

TgsJsonValue *tgs_json_value_object(tgs_arena *arena)
{
    return json_value_alloc(arena, TGS_JSON_OBJECT);
}

bool tgs_json_array_push(tgs_arena *arena, TgsJsonArray *array, TgsJsonValue *item)
{
    if (!array) return false;
    if (array->len == array->cap) {
        size_t cap = array->cap ? array->cap * 2 : 4;
        TgsJsonValue **items = (TgsJsonValue **)tgs_arena_alloc(arena, cap * sizeof(TgsJsonValue *), 8);
        if (!items) return false;
        if (array->len) tgs_memcpy(items, array->items, array->len * sizeof(TgsJsonValue *));
        array->items = items;
        array->cap = cap;
    }
    array->items[array->len++] = item;
    return true;
}

bool tgs_json_map_push(tgs_arena *arena, TgsJsonMap *map, TgsJsonStr key, TgsJsonValue *value)
{
    if (!map) return false;
    if (map->len == map->cap) {
        size_t cap = map->cap ? map->cap * 2 : 4;
        TgsJsonEntry *entries = (TgsJsonEntry *)tgs_arena_alloc(arena, cap * sizeof(TgsJsonEntry), 8);
        if (!entries) return false;
        if (map->len) tgs_memcpy(entries, map->entries, map->len * sizeof(TgsJsonEntry));
        map->entries = entries;
        map->cap = cap;
    }
    map->entries[map->len].key = key;
    map->entries[map->len].value = value;
    map->len++;
    return true;
}

bool tgs_json_map_insert(tgs_arena *arena, TgsJsonMap *map, TgsJsonStr key, TgsJsonValue *value)
{
    if (!map) return false;
    for (size_t i = 0; i < map->len; i++) {
        if (tgs_json_str_eq(map->entries[i].key, key)) {
            map->entries[i].value = value;
            return true;
        }
    }
    return tgs_json_map_push(arena, map, key, value);
}

TgsJsonValue *tgs_json_map_get(const TgsJsonMap *map, TgsJsonStr key)
{
    if (!map) return 0;
    for (size_t i = map->len; i-- > 0;) {
        if (tgs_json_str_eq(map->entries[i].key, key)) return map->entries[i].value;
    }
    return 0;
}

TgsJsonValue *tgs_json_map_get_mut(TgsJsonMap *map, TgsJsonStr key)
{
    if (!map) return 0;
    for (size_t i = map->len; i-- > 0;) {
        if (tgs_json_str_eq(map->entries[i].key, key)) return map->entries[i].value;
    }
    return 0;
}

TgsJsonValue *tgs_json_map_take(tgs_arena *arena, TgsJsonMap *map, TgsJsonStr key)
{
    if (!map) return 0;
    for (size_t i = map->len; i-- > 0;) {
        if (tgs_json_str_eq(map->entries[i].key, key)) {
            TgsJsonValue *old = map->entries[i].value;
            TgsJsonValue *replacement = json_value_alloc(arena, TGS_JSON_NULL);
            if (!replacement) return 0;
            map->entries[i].value = replacement;
            return old;
        }
    }
    return 0;
}

bool tgs_json_is_null(const TgsJsonValue *v)
{
    return v && v->kind == TGS_JSON_NULL;
}

bool tgs_json_is_object(const TgsJsonValue *v)
{
    return v && v->kind == TGS_JSON_OBJECT;
}

bool tgs_json_is_array(const TgsJsonValue *v)
{
    return v && (v->kind == TGS_JSON_ARRAY || v->kind == TGS_JSON_NUMS);
}

bool tgs_json_is_nums(const TgsJsonValue *v)
{
    return v && v->kind == TGS_JSON_NUMS;
}

const TgsJsonNums *tgs_json_as_nums(const TgsJsonValue *v)
{
    if (!v || v->kind != TGS_JSON_NUMS) return 0;
    return &v->data.nums;
}

bool tgs_json_arr_len(const TgsJsonValue *v, size_t *out)
{
    if (!v) return false;
    if (v->kind == TGS_JSON_ARRAY) {
        if (out) *out = v->data.array.len;
        return true;
    }
    if (v->kind == TGS_JSON_NUMS) {
        if (out) *out = tgs_json_nums_len(&v->data.nums);
        return true;
    }
    return false;
}

bool tgs_json_arr_at(const TgsJsonValue *v, size_t i, double *out)
{
    if (!v) return false;
    if (v->kind == TGS_JSON_ARRAY) {
        if (i >= v->data.array.len) return false;
        return tgs_json_as_f64(v->data.array.items[i], out);
    }
    if (v->kind == TGS_JSON_NUMS) return tgs_json_nums_get(&v->data.nums, i, out);
    return false;
}

bool tgs_json_arr_first_num(const TgsJsonValue *v, double *out)
{
    return tgs_json_arr_at(v, 0, out);
}

bool tgs_json_is_num_array(const TgsJsonValue *v)
{
    if (!v) return false;
    if (v->kind == TGS_JSON_NUMS) return true;
    if (v->kind != TGS_JSON_ARRAY) return false;
    for (size_t i = 0; i < v->data.array.len; i++) {
        if (!tgs_json_is_number(v->data.array.items[i])) return false;
    }
    return true;
}

bool tgs_json_is_number(const TgsJsonValue *v)
{
    return v && v->kind == TGS_JSON_NUMBER;
}

bool tgs_json_is_string(const TgsJsonValue *v)
{
    return v && v->kind == TGS_JSON_STRING;
}

bool tgs_json_as_f64(const TgsJsonValue *v, double *out)
{
    if (!v || v->kind != TGS_JSON_NUMBER) return false;
    if (out) *out = v->data.number;
    return true;
}

const TgsJsonArray *tgs_json_as_array(const TgsJsonValue *v)
{
    if (!v || v->kind != TGS_JSON_ARRAY) return 0;
    return &v->data.array;
}

TgsJsonArray *tgs_json_as_array_mut(TgsJsonValue *v)
{
    if (!v || v->kind != TGS_JSON_ARRAY) return 0;
    return &v->data.array;
}

bool tgs_json_as_str(const TgsJsonValue *v, TgsJsonStr *out)
{
    if (!v || v->kind != TGS_JSON_STRING) return false;
    if (out) *out = v->data.string;
    return true;
}

const TgsJsonValue *tgs_json_get(const TgsJsonValue *v, TgsJsonStr key)
{
    if (!v || v->kind != TGS_JSON_OBJECT) return 0;
    return tgs_json_map_get(&v->data.object, key);
}

TgsJsonValue *tgs_json_get_mut(TgsJsonValue *v, TgsJsonStr key)
{
    if (!v || v->kind != TGS_JSON_OBJECT) return 0;
    return tgs_json_map_get_mut(&v->data.object, key);
}

TgsJsonValue *tgs_json_take(tgs_arena *arena, TgsJsonValue *v, TgsJsonStr key)
{
    if (!v || v->kind != TGS_JSON_OBJECT) return 0;
    return tgs_json_map_take(arena, &v->data.object, key);
}

const TgsJsonMap *tgs_json_as_object(const TgsJsonValue *v)
{
    if (!v || v->kind != TGS_JSON_OBJECT) return 0;
    return &v->data.object;
}

TgsJsonMap *tgs_json_as_object_mut(TgsJsonValue *v)
{
    if (!v || v->kind != TGS_JSON_OBJECT) return 0;
    return &v->data.object;
}

TgsJsonValue *tgs_json_jn(tgs_arena *arena, double n)
{
    return tgs_json_value_number(arena, n);
}

TgsJsonValue *tgs_json_js(tgs_arena *arena, TgsJsonStr s)
{
    TgsJsonStr owned = tgs_json_str_copy(arena, s.ptr, s.len);
    return tgs_json_value_string(arena, owned);
}

TgsJsonValue *tgs_json_jarr(tgs_arena *arena)
{
    return tgs_json_value_array(arena);
}

TgsJsonValue *tgs_json_jobj(tgs_arena *arena, const TgsJsonEntry *entries, size_t len)
{
    TgsJsonValue *v = tgs_json_value_object(arena);
    if (!v) return 0;
    for (size_t i = 0; i < len; i++) {
        if (!tgs_json_map_insert(arena, &v->data.object, entries[i].key, entries[i].value)) return 0;
    }
    return v;
}

static bool json_nums_eq(const TgsJsonNums *a, const TgsJsonNums *b)
{
    if (a->kind != b->kind) return false;
    for (size_t i = 0; i < (size_t)a->kind; i++) {
        if (a->v[i] != b->v[i]) return false;
    }
    return true;
}

static bool json_nums_array_eq(const TgsJsonNums *n, const TgsJsonArray *a)
{
    if (a->len != (size_t)n->kind) return false;
    for (size_t i = 0; i < a->len; i++) {
        double x;
        if (!tgs_json_as_f64(a->items[i], &x)) return false;
        if (x != n->v[i]) return false;
    }
    return true;
}

static bool json_value_eq_impl(const TgsJsonValue *a, const TgsJsonValue *b, bool deep)
{
    if (!a || !b) return a == b;
    if (a->kind == TGS_JSON_NUMS && b->kind == TGS_JSON_NUMS) {
        return json_nums_eq(&a->data.nums, &b->data.nums);
    }
    if (a->kind == TGS_JSON_NUMS && b->kind == TGS_JSON_ARRAY) {
        return json_nums_array_eq(&a->data.nums, &b->data.array);
    }
    if (a->kind == TGS_JSON_ARRAY && b->kind == TGS_JSON_NUMS) {
        return json_nums_array_eq(&b->data.nums, &a->data.array);
    }
    if (a->kind != b->kind) return false;
    switch (a->kind) {
    case TGS_JSON_NULL:
        return true;
    case TGS_JSON_BOOL:
        return a->data.boolean == b->data.boolean;
    case TGS_JSON_NUMBER:
        return a->data.number == b->data.number;
    case TGS_JSON_STRING:
        return tgs_json_str_eq(a->data.string, b->data.string);
    case TGS_JSON_ARRAY:
        if (a->data.array.len != b->data.array.len) return false;
        for (size_t i = 0; i < a->data.array.len; i++) {
            bool eq = deep ? json_value_eq_impl(a->data.array.items[i], b->data.array.items[i], true)
                           : json_value_eq_impl(a->data.array.items[i], b->data.array.items[i], false);
            if (!eq) return false;
        }
        return true;
    case TGS_JSON_OBJECT:
        if (a->data.object.len != b->data.object.len) return false;
        for (size_t i = 0; i < a->data.object.len; i++) {
            if (!tgs_json_str_eq(a->data.object.entries[i].key, b->data.object.entries[i].key)) return false;
            bool eq = deep ? json_value_eq_impl(a->data.object.entries[i].value, b->data.object.entries[i].value, true)
                           : json_value_eq_impl(a->data.object.entries[i].value, b->data.object.entries[i].value, false);
            if (!eq) return false;
        }
        return true;
    case TGS_JSON_NUMS:
        return json_nums_eq(&a->data.nums, &b->data.nums);
    }
    return false;
}

bool tgs_json_value_eq(const TgsJsonValue *a, const TgsJsonValue *b)
{
    return json_value_eq_impl(a, b, false);
}

bool tgs_json_eq(const TgsJsonValue *a, const TgsJsonValue *b)
{
    return json_value_eq_impl(a, b, true);
}

bool tgs_json_write_string(tgs_buf *out, TgsJsonStr s)
{
    if (!json_buf_push_byte(out, '"')) return false;
    for (size_t i = 0; i < s.len; i++) {
        uint8_t c = (uint8_t)s.ptr[i];
        switch (c) {
        case '"':
            if (!json_buf_push_text(out, "\\\"", 2)) return false;
            break;
        case '\\':
            if (!json_buf_push_text(out, "\\\\", 2)) return false;
            break;
        case 0x08:
            if (!json_buf_push_text(out, "\\b", 2)) return false;
            break;
        case 0x0c:
            if (!json_buf_push_text(out, "\\f", 2)) return false;
            break;
        case '\n':
            if (!json_buf_push_text(out, "\\n", 2)) return false;
            break;
        case '\r':
            if (!json_buf_push_text(out, "\\r", 2)) return false;
            break;
        case '\t':
            if (!json_buf_push_text(out, "\\t", 2)) return false;
            break;
        default:
            if (c < 0x20) {
                static const char hex[] = "0123456789abcdef";
                char esc[6];
                esc[0] = '\\';
                esc[1] = 'u';
                esc[2] = '0';
                esc[3] = '0';
                esc[4] = hex[c >> 4];
                esc[5] = hex[c & 15];
                if (!json_buf_push_text(out, esc, 6)) return false;
            } else {
                if (!json_buf_push_byte(out, (char)c)) return false;
            }
            break;
        }
    }
    return json_buf_push_byte(out, '"');
}

bool tgs_json_write_value(tgs_buf *out, const TgsJsonValue *v)
{
    if (!v) return false;
    switch (v->kind) {
    case TGS_JSON_NULL:
        return json_buf_push_text(out, "null", 4);
    case TGS_JSON_BOOL:
        return v->data.boolean ? json_buf_push_text(out, "true", 4)
                               : json_buf_push_text(out, "false", 5);
    case TGS_JSON_NUMBER:
        if (json_is_finite(v->data.number)) return tgs_json_write_number(out, v->data.number);
        return true;
    case TGS_JSON_STRING:
        return tgs_json_write_string(out, v->data.string);
    case TGS_JSON_ARRAY:
        if (!json_buf_push_byte(out, '[')) return false;
        for (size_t i = 0; i < v->data.array.len; i++) {
            if (i > 0 && !json_buf_push_byte(out, ',')) return false;
            if (!tgs_json_write_value(out, v->data.array.items[i])) return false;
        }
        return json_buf_push_byte(out, ']');
    case TGS_JSON_NUMS:
        if (!json_buf_push_byte(out, '[')) return false;
        for (size_t i = 0; i < tgs_json_nums_len(&v->data.nums); i++) {
            if (i > 0 && !json_buf_push_byte(out, ',')) return false;
            double item = v->data.nums.v[i];
            if (json_is_finite(item) && !tgs_json_write_number(out, item)) return false;
        }
        return json_buf_push_byte(out, ']');
    case TGS_JSON_OBJECT:
        if (!json_buf_push_byte(out, '{')) return false;
        for (size_t i = 0; i < v->data.object.len; i++) {
            if (i > 0 && !json_buf_push_byte(out, ',')) return false;
            if (!tgs_json_write_string(out, v->data.object.entries[i].key)) return false;
            if (!json_buf_push_byte(out, ':')) return false;
            if (!tgs_json_write_value(out, v->data.object.entries[i].value)) return false;
        }
        return json_buf_push_byte(out, '}');
    }
    return false;
}

bool tgs_json_to_string(tgs_buf *out, const TgsJsonValue *v)
{
    return tgs_json_write_value(out, v);
}

static void json_skip_ws(TgsJsonLexer *lexer)
{
    while (lexer->i < lexer->len && json_is_ws((uint8_t)lexer->s[lexer->i])) lexer->i++;
}

void tgs_json_lexer_init(TgsJsonLexer *lexer, const char *json, size_t len, tgs_arena *arena)
{
    lexer->s = json;
    lexer->len = len;
    lexer->i = 0;
    lexer->nodes = 0;
    lexer->arena = arena;
}

static unsigned json_ctz64(uint64_t v)
{
    unsigned n = 0;
    while ((v & 1) == 0) {
        v >>= 1;
        n++;
    }
    return n;
}

static uint64_t json_swar_stop_mask(uint64_t v)
{
    const uint64_t lo = 0x0101010101010101ull;
    const uint64_t hi = 0x8080808080808080ull;
    uint64_t q = v ^ (lo * 0x22);
    uint64_t s = v ^ (lo * 0x5c);
    uint64_t c = v ^ (lo * 0x20);
    return (((q - lo) & ~q) | ((s - lo) & ~s) | ((c - lo) & ~c)) & hi;
}

static bool json_string_scan(TgsJsonLexer *lexer, size_t start, size_t *end_out, bool *escaped_out)
{
    const uint8_t *b = (const uint8_t *)lexer->s;
    size_t len = lexer->len;
    size_t j = start;
    bool escaped = false;
    for (;;) {
        while (j + 8 <= len) {
            uint64_t v;
            tgs_memcpy(&v, b + j, 8);
            uint64_t mask = json_swar_stop_mask(v);
            if (mask != 0) {
                j += json_ctz64(mask) >> 3;
                break;
            }
            j += 8;
        }
        if (j >= len) return false;
        uint8_t c = b[j];
        if (c == '"') break;
        if (c == '\\') {
            escaped = true;
            j += 2;
            continue;
        }
        if (c < 0x20) return false;
        j++;
    }
    if (j >= len) return false;
    lexer->i = j + 1;
    *end_out = j;
    *escaped_out = escaped;
    return true;
}

static bool json_hex4(const TgsJsonLexer *lexer, size_t pos, uint32_t *out)
{
    if (pos + 4 > lexer->len) return false;
    uint32_t n = 0;
    for (size_t j = 0; j < 4; j++) {
        uint8_t c = (uint8_t)lexer->s[pos + j];
        uint32_t d;
        if (c >= '0' && c <= '9') d = c - '0';
        else if (c >= 'a' && c <= 'f') d = c - 'a' + 10;
        else if (c >= 'A' && c <= 'F') d = c - 'A' + 10;
        else return false;
        n = n * 16 + d;
    }
    *out = n;
    return true;
}

static size_t json_utf8(uint8_t *dst, uint32_t cp)
{
    if (cp < 0x80) {
        dst[0] = (uint8_t)cp;
        return 1;
    }
    if (cp < 0x800) {
        dst[0] = (uint8_t)(0xc0 | (cp >> 6));
        dst[1] = (uint8_t)(0x80 | (cp & 0x3f));
        return 2;
    }
    if (cp < 0x10000) {
        dst[0] = (uint8_t)(0xe0 | (cp >> 12));
        dst[1] = (uint8_t)(0x80 | ((cp >> 6) & 0x3f));
        dst[2] = (uint8_t)(0x80 | (cp & 0x3f));
        return 3;
    }
    dst[0] = (uint8_t)(0xf0 | (cp >> 18));
    dst[1] = (uint8_t)(0x80 | ((cp >> 12) & 0x3f));
    dst[2] = (uint8_t)(0x80 | ((cp >> 6) & 0x3f));
    dst[3] = (uint8_t)(0x80 | (cp & 0x3f));
    return 4;
}

static bool json_string_decode(TgsJsonLexer *lexer, size_t start, size_t end, TgsJsonStr *out)
{
    const uint8_t *b = (const uint8_t *)lexer->s;
    size_t cap = end - start;
    uint8_t *dst = (uint8_t *)tgs_arena_alloc(lexer->arena, cap ? cap : 1, 1);
    if (!dst) return false;
    size_t used = 0;
    size_t k = start;
    while (k < end) {
        if (b[k] != '\\') {
            size_t run = k;
            while (k < end && b[k] != '\\') k++;
            tgs_memcpy(dst + used, b + run, k - run);
            used += k - run;
            continue;
        }
        k++;
        if (k >= end) return false;
        uint8_t c = b[k];
        switch (c) {
        case '"': dst[used++] = '"'; break;
        case '\\': dst[used++] = '\\'; break;
        case '/': dst[used++] = '/'; break;
        case 'b': dst[used++] = 0x08; break;
        case 'f': dst[used++] = 0x0c; break;
        case 'n': dst[used++] = '\n'; break;
        case 'r': dst[used++] = '\r'; break;
        case 't': dst[used++] = '\t'; break;
        case 'u': {
            uint32_t n1;
            if (!json_hex4(lexer, k + 1, &n1)) return false;
            uint32_t cp;
            if (n1 >= 0xd800 && n1 <= 0xdbff) {
                if (k + 5 >= lexer->len || b[k + 5] != '\\') return false;
                if (k + 6 >= lexer->len || b[k + 6] != 'u') return false;
                uint32_t n2;
                if (!json_hex4(lexer, k + 7, &n2)) return false;
                if (n2 < 0xdc00 || n2 > 0xdfff) return false;
                cp = 0x10000 + ((n1 - 0xd800) << 10) + (n2 - 0xdc00);
                k += 10;
            } else if (n1 >= 0xdc00 && n1 <= 0xdfff) {
                return false;
            } else {
                cp = n1;
                k += 4;
            }
            used += json_utf8(dst + used, cp);
            break;
        }
        default:
            return false;
        }
        k++;
    }
    out->ptr = (const char *)dst;
    out->len = used;
    return true;
}

static bool json_lex_string(TgsJsonLexer *lexer, TgsJsonStr *out)
{
    size_t start = lexer->i;
    size_t end = 0;
    bool escaped = false;
    if (!json_string_scan(lexer, start, &end, &escaped)) return false;
    if (!escaped) {
        TgsJsonStr copy = tgs_json_str_copy(lexer->arena, lexer->s + start, end - start);
        if (!copy.ptr) return false;
        *out = copy;
        return true;
    }
    return json_string_decode(lexer, start, end, out);
}

static bool json_lex_string_view(TgsJsonLexer *lexer, TgsJsonStr *out)
{
    size_t start = lexer->i;
    size_t end = 0;
    bool escaped = false;
    if (!json_string_scan(lexer, start, &end, &escaped)) return false;
    if (!escaped) {
        *out = tgs_json_str(lexer->s + start, end - start);
        return true;
    }
    return json_string_decode(lexer, start, end, out);
}

static bool json_lex_number_raw(TgsJsonLexer *lexer, double *out)
{
    size_t start = lexer->i;
    const uint8_t *b = (const uint8_t *)lexer->s;
    size_t len = lexer->len;
    size_t k = lexer->i;
    bool neg = k < len && b[k] == '-';
    if (neg) k++;
    if (k >= len) return false;
    uint64_t mant = 0;
    int32_t exp = 0;
    uint32_t ndig = 0;
    bool is_real = false;
    if (b[k] == '0') {
        k++;
        if (k < len && json_is_digit((char)b[k])) return false;
    } else if (json_is_digit((char)b[k])) {
        while (k < len && json_is_digit((char)b[k])) {
            mant = mant * 10 + (uint64_t)(b[k] - '0');
            ndig++;
            k++;
        }
    } else {
        return false;
    }
    if (k < len && b[k] == '.') {
        is_real = true;
        k++;
        if (k >= len || !json_is_digit((char)b[k])) return false;
        size_t frac = k;
        while (k < len && json_is_digit((char)b[k])) {
            mant = mant * 10 + (uint64_t)(b[k] - '0');
            ndig++;
            k++;
        }
        int64_t shifted = (int64_t)exp - (int64_t)(k - frac);
        if (shifted < INT32_MIN) exp = INT32_MIN;
        else if (shifted > INT32_MAX) exp = INT32_MAX;
        else exp = (int32_t)shifted;
    }
    bool overflow = ndig > 19;
    if (k < len && (b[k] | 0x20) == 'e') {
        is_real = true;
        k++;
        bool eneg = k < len && b[k] == '-';
        if (k < len && (b[k] == '+' || b[k] == '-')) k++;
        if (k >= len || !json_is_digit((char)b[k])) return false;
        int32_t e = 0;
        while (k < len && json_is_digit((char)b[k])) {
            int32_t d = (int32_t)(b[k] - '0');
            if (e > (INT32_MAX - d) / 10) e = INT32_MAX;
            else e = e * 10 + d;
            k++;
        }
        int64_t sum = (int64_t)exp + (eneg ? -(int64_t)e : (int64_t)e);
        if (sum > INT32_MAX) exp = INT32_MAX;
        else if (sum < INT32_MIN) exp = INT32_MIN;
        else exp = (int32_t)sum;
    }
    lexer->i = k;
    const uint64_t fast_mant_max = 1ull << 53;
    int64_t abs_exp = exp < 0 ? -(int64_t)exp : (int64_t)exp;
    double f;
    if (overflow || mant > fast_mant_max || abs_exp > 22) {
        if (!json_parse_f64(lexer->s + start, k - start, &f)) return false;
        if (!json_is_finite(f)) return false;
    } else {
        double v = (double)mant * (exp >= 0 ? json_pow10[exp] : json_f64_from_bits(0x7ff8000000000000ull));
        if (exp < 0) v = (double)mant / json_pow10[-exp];
        if (neg) v = -v;
        if (!json_is_finite(v)) return false;
        f = v;
    }
    if (!is_real && f == 0.0) f = 0.0;
    *out = f;
    return true;
}

static bool json_lex_enter(TgsJsonLexer *lexer, size_t depth)
{
    if (depth >= TGS_JSON_MAX_DEPTH) return false;
    lexer->nodes++;
    if (lexer->nodes > TGS_JSON_MAX_NODES) return false;
    return true;
}

static bool json_lex_value(TgsJsonLexer *lexer, size_t depth, TgsJsonValue **out);

static bool json_lex_lit_skip(TgsJsonLexer *lexer, const char *word, size_t wlen)
{
    if (lexer->i <= lexer->len && lexer->len - lexer->i >= wlen
        && json_bytes_eq(lexer->s + lexer->i, word, wlen)) {
        lexer->i += wlen;
        return true;
    }
    return false;
}

static bool json_lex_lit(TgsJsonLexer *lexer, const char *word, size_t wlen, TgsJsonValue **out, TgsJsonKind kind, bool bv)
{
    if (!json_lex_lit_skip(lexer, word, wlen)) return false;
    TgsJsonValue *v = json_value_alloc(lexer->arena, kind);
    if (!v) return false;
    if (kind == TGS_JSON_BOOL) v->data.boolean = bv;
    *out = v;
    return true;
}

static bool json_array_tail(TgsJsonLexer *lexer, size_t depth, TgsJsonValue *arr, TgsJsonValue **out)
{
    for (;;) {
        json_skip_ws(lexer);
        if (lexer->i >= lexer->len) return false;
        char c = lexer->s[lexer->i];
        if (c == ',') {
            lexer->i++;
            TgsJsonValue *item = 0;
            if (!json_lex_value(lexer, depth + 1, &item)) return false;
            if (!tgs_json_array_push(lexer->arena, &arr->data.array, item)) return false;
        } else if (c == ']') {
            lexer->i++;
            *out = arr;
            return true;
        } else {
            return false;
        }
    }
}

static bool json_array_from_numbers(TgsJsonLexer *lexer, size_t depth, size_t count,
                                    double a, double b, double c, TgsJsonValue **out)
{
    TgsJsonValue *arr = json_value_alloc(lexer->arena, TGS_JSON_ARRAY);
    if (!arr) return false;
    double values[3];
    values[0] = a;
    values[1] = b;
    values[2] = c;
    for (size_t i = 0; i < count; i++) {
        TgsJsonValue *num = tgs_json_value_number(lexer->arena, values[i]);
        if (!num) return false;
        if (!tgs_json_array_push(lexer->arena, &arr->data.array, num)) return false;
    }
    return json_array_tail(lexer, depth, arr, out);
}

static bool json_lex_array(TgsJsonLexer *lexer, size_t depth, TgsJsonValue **out)
{
    if (!json_lex_enter(lexer, depth)) return false;
    lexer->i++;
    json_skip_ws(lexer);
    if (lexer->i < lexer->len && lexer->s[lexer->i] == ']') {
        lexer->i++;
        TgsJsonValue *empty = json_value_alloc(lexer->arena, TGS_JSON_ARRAY);
        if (!empty) return false;
        *out = empty;
        return true;
    }
    if (lexer->i < lexer->len) {
        char c = lexer->s[lexer->i];
        if (c == '-' || json_is_digit(c)) {
            double first;
            if (!json_lex_number_raw(lexer, &first)) return false;
            json_skip_ws(lexer);
            if (lexer->i < lexer->len && lexer->s[lexer->i] == ']') {
                lexer->i++;
                TgsJsonValue *v = json_value_alloc(lexer->arena, TGS_JSON_NUMS);
                if (!v) return false;
                v->data.nums = tgs_json_nums1(first);
                *out = v;
                return true;
            }
            if (lexer->i < lexer->len && lexer->s[lexer->i] == ',') {
                size_t comma = lexer->i;
                lexer->i++;
                json_skip_ws(lexer);
                if (lexer->i < lexer->len) {
                    char c2 = lexer->s[lexer->i];
                    if (c2 == '-' || json_is_digit(c2)) {
                        double second;
                        if (!json_lex_number_raw(lexer, &second)) return false;
                        json_skip_ws(lexer);
                        if (lexer->i < lexer->len && lexer->s[lexer->i] == ']') {
                            lexer->i++;
                            TgsJsonValue *v = json_value_alloc(lexer->arena, TGS_JSON_NUMS);
                            if (!v) return false;
                            v->data.nums = tgs_json_nums2(first, second);
                            *out = v;
                            return true;
                        }
                        if (lexer->i < lexer->len && lexer->s[lexer->i] == ',') {
                            size_t comma2 = lexer->i;
                            lexer->i++;
                            json_skip_ws(lexer);
                            if (lexer->i < lexer->len) {
                                char c3 = lexer->s[lexer->i];
                                if (c3 == '-' || json_is_digit(c3)) {
                                    double third;
                                    if (!json_lex_number_raw(lexer, &third)) return false;
                                    json_skip_ws(lexer);
                                    if (lexer->i < lexer->len && lexer->s[lexer->i] == ']') {
                                        lexer->i++;
                                        TgsJsonValue *v = json_value_alloc(lexer->arena, TGS_JSON_NUMS);
                                        if (!v) return false;
                                        v->data.nums = tgs_json_nums3(first, second, third);
                                        *out = v;
                                        return true;
                                    }
                                    return json_array_from_numbers(lexer, depth, 3, first, second, third, out);
                                }
                            }
                            lexer->i = comma2;
                        }
                        return json_array_from_numbers(lexer, depth, 2, first, second, 0.0, out);
                    }
                }
                lexer->i = comma;
                return json_array_from_numbers(lexer, depth, 1, first, 0.0, 0.0, out);
            }
            return json_array_from_numbers(lexer, depth, 1, first, 0.0, 0.0, out);
        }
    }
    TgsJsonValue *first = 0;
    if (!json_lex_value(lexer, depth + 1, &first)) return false;
    TgsJsonValue *arr = json_value_alloc(lexer->arena, TGS_JSON_ARRAY);
    if (!arr) return false;
    if (!tgs_json_array_push(lexer->arena, &arr->data.array, first)) return false;
    return json_array_tail(lexer, depth, arr, out);
}

static bool json_lex_object(TgsJsonLexer *lexer, size_t depth, TgsJsonValue **out)
{
    if (!json_lex_enter(lexer, depth)) return false;
    lexer->i++;
    TgsJsonValue *obj = json_value_alloc(lexer->arena, TGS_JSON_OBJECT);
    if (!obj) return false;
    json_skip_ws(lexer);
    if (lexer->i < lexer->len && lexer->s[lexer->i] == '}') {
        lexer->i++;
        *out = obj;
        return true;
    }
    for (;;) {
        json_skip_ws(lexer);
        if (lexer->i >= lexer->len || lexer->s[lexer->i] != '"') return false;
        lexer->i++;
        TgsJsonStr key;
        if (!json_lex_string(lexer, &key)) return false;
        json_skip_ws(lexer);
        if (lexer->i >= lexer->len || lexer->s[lexer->i] != ':') return false;
        lexer->i++;
        TgsJsonValue *val = 0;
        if (!json_lex_value(lexer, depth + 1, &val)) return false;
        if (!tgs_json_map_push(lexer->arena, &obj->data.object, key, val)) return false;
        json_skip_ws(lexer);
        if (lexer->i >= lexer->len) return false;
        char c = lexer->s[lexer->i];
        if (c == ',') {
            lexer->i++;
        } else if (c == '}') {
            lexer->i++;
            *out = obj;
            return true;
        } else {
            return false;
        }
    }
}

static bool json_lex_value(TgsJsonLexer *lexer, size_t depth, TgsJsonValue **out)
{
    json_skip_ws(lexer);
    if (lexer->i >= lexer->len) return false;
    char c = lexer->s[lexer->i];
    switch (c) {
    case '{':
        return json_lex_object(lexer, depth, out);
    case '[':
        return json_lex_array(lexer, depth, out);
    case '"': {
        lexer->i++;
        TgsJsonStr s;
        if (!json_lex_string(lexer, &s)) return false;
        TgsJsonValue *v = json_value_alloc(lexer->arena, TGS_JSON_STRING);
        if (!v) return false;
        v->data.string = s;
        *out = v;
        return true;
    }
    case 't':
        return json_lex_lit(lexer, "true", 4, out, TGS_JSON_BOOL, true);
    case 'f':
        return json_lex_lit(lexer, "false", 5, out, TGS_JSON_BOOL, false);
    case 'n':
        return json_lex_lit(lexer, "null", 4, out, TGS_JSON_NULL, false);
    default:
        break;
    }
    if (c == '-' || json_is_digit(c)) {
        double n;
        if (!json_lex_number_raw(lexer, &n)) return false;
        TgsJsonValue *v = tgs_json_value_number(lexer->arena, n);
        if (!v) return false;
        *out = v;
        return true;
    }
    return false;
}

bool tgs_json_parse(const char *json, size_t len, tgs_arena *arena, TgsJsonValue **out)
{
    TgsJsonLexer lexer;
    tgs_json_lexer_init(&lexer, json, len, arena);
    TgsJsonValue *v = 0;
    if (!json_lex_value(&lexer, 0, &v)) return false;
    json_skip_ws(&lexer);
    if (lexer.i != lexer.len) return false;
    *out = v;
    return true;
}

int tgs_json_lexer_peek_byte(TgsJsonLexer *lexer)
{
    json_skip_ws(lexer);
    if (lexer->i >= lexer->len) return -1;
    return (int)(uint8_t)lexer->s[lexer->i];
}

bool tgs_json_lexer_eat(TgsJsonLexer *lexer, uint8_t c)
{
    json_skip_ws(lexer);
    if (lexer->i < lexer->len && (uint8_t)lexer->s[lexer->i] == c) {
        lexer->i++;
        return true;
    }
    return false;
}

bool tgs_json_lexer_expect(TgsJsonLexer *lexer, uint8_t c)
{
    return tgs_json_lexer_eat(lexer, c);
}

bool tgs_json_lexer_key(TgsJsonLexer *lexer, TgsJsonStr *out)
{
    json_skip_ws(lexer);
    if (lexer->i >= lexer->len || lexer->s[lexer->i] != '"') return false;
    lexer->i++;
    return json_lex_string_view(lexer, out);
}

bool tgs_json_lexer_value(TgsJsonLexer *lexer, size_t depth, TgsJsonValue **out)
{
    return json_lex_value(lexer, depth, out);
}

bool tgs_json_lexer_enter(TgsJsonLexer *lexer, size_t depth)
{
    return json_lex_enter(lexer, depth);
}

size_t tgs_json_lexer_pos(const TgsJsonLexer *lexer)
{
    return lexer->i;
}

void tgs_json_lexer_seek(TgsJsonLexer *lexer, size_t pos)
{
    lexer->i = pos;
}

bool tgs_json_lexer_finish(TgsJsonLexer *lexer)
{
    json_skip_ws(lexer);
    return lexer->i == lexer->len;
}

static bool json_lex_skip_quoted(TgsJsonLexer *lexer)
{
    json_skip_ws(lexer);
    if (lexer->i >= lexer->len || lexer->s[lexer->i] != '"') return false;
    lexer->i++;
    TgsJsonStr ignored;
    return json_lex_string_view(lexer, &ignored);
}

static bool json_lex_skip_number(TgsJsonLexer *lexer)
{
    const uint8_t *b = (const uint8_t *)lexer->s;
    size_t len = lexer->len;
    size_t start = lexer->i;
    size_t k = start;
    if (k < len && b[k] == '-') k++;
    if (k >= len) return false;
    if (b[k] == '0') {
        k++;
        if (k < len && json_is_digit((char)b[k])) return false;
    } else if (json_is_digit((char)b[k])) {
        while (k < len && json_is_digit((char)b[k])) k++;
    } else {
        return false;
    }
    if (k < len && (b[k] == '.' || (b[k] | 0x20) == 'e')) {
        lexer->i = start;
        double ignored;
        return json_lex_number_raw(lexer, &ignored);
    }
    lexer->i = k;
    return true;
}

bool tgs_json_lexer_skip_value(TgsJsonLexer *lexer, size_t depth)
{
    json_skip_ws(lexer);
    if (lexer->i >= lexer->len) return false;
    char c = lexer->s[lexer->i];
    if (c == '{') {
        if (!json_lex_enter(lexer, depth)) return false;
        lexer->i++;
        if (tgs_json_lexer_eat(lexer, '}')) return true;
        for (;;) {
            if (!json_lex_skip_quoted(lexer)) return false;
            if (!tgs_json_lexer_expect(lexer, ':')) return false;
            if (!tgs_json_lexer_skip_value(lexer, depth + 1)) return false;
            int next = tgs_json_lexer_peek_byte(lexer);
            if (next == ',') {
                tgs_json_lexer_eat(lexer, ',');
            } else if (next == '}') {
                tgs_json_lexer_eat(lexer, '}');
                return true;
            } else {
                return false;
            }
        }
    }
    if (c == '[') {
        if (!json_lex_enter(lexer, depth)) return false;
        lexer->i++;
        if (tgs_json_lexer_eat(lexer, ']')) return true;
        for (;;) {
            if (!tgs_json_lexer_skip_value(lexer, depth + 1)) return false;
            int next = tgs_json_lexer_peek_byte(lexer);
            if (next == ',') {
                tgs_json_lexer_eat(lexer, ',');
            } else if (next == ']') {
                tgs_json_lexer_eat(lexer, ']');
                return true;
            } else {
                return false;
            }
        }
    }
    if (c == '"') return json_lex_skip_quoted(lexer);
    if (c == 't') return json_lex_lit_skip(lexer, "true", 4);
    if (c == 'f') return json_lex_lit_skip(lexer, "false", 5);
    if (c == 'n') return json_lex_lit_skip(lexer, "null", 4);
    if (c == '-' || json_is_digit(c)) return json_lex_skip_number(lexer);
    return false;
}
