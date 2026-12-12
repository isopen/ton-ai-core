#include "../src/tgs_inflate.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int failures = 0;

static const uint8_t small_gz[] = {
    0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0x03, 0xab, 0x56,
    0x2a, 0x53, 0xb2, 0x52, 0x32, 0xd5, 0x33, 0xd5, 0x33, 0x57, 0xd2, 0x51,
    0x4a, 0x2b, 0x52, 0xb2, 0x32, 0x36, 0xd0, 0x51, 0xca, 0x2c, 0x50, 0xb2,
    0x02, 0x52, 0xf9, 0x05, 0x10, 0x6e, 0xb9, 0x92, 0x95, 0xa9, 0xa1, 0x91,
    0x8e, 0x52, 0x06, 0x94, 0xce, 0x49, 0xac, 0x4c, 0x2d, 0x2a, 0x56, 0xb2,
    0x8a, 0x8e, 0xad, 0x05, 0x00, 0x31, 0x54, 0x28, 0x1c, 0x40, 0x00, 0x00,
    0x00
};

static const uint8_t empty_gz[] = {
    0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0x03, 0x03, 0x00,
    0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00
};

static const uint8_t dynamic_gz[] = {
    0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0x03, 0x75, 0x52,
    0xcb, 0x4e, 0xc4, 0x30, 0x0c, 0xfc, 0x95, 0xca, 0x67, 0x6b, 0x95, 0x2e,
    0x14, 0xa4, 0x5c, 0x91, 0xe0, 0xc2, 0x01, 0x01, 0xb7, 0x55, 0x0e, 0xa1,
    0x8f, 0xdd, 0xaa, 0x8f, 0x54, 0x49, 0x00, 0xad, 0xaa, 0xfe, 0x3b, 0x76,
    0x1a, 0x01, 0xdd, 0x76, 0x0f, 0xa9, 0x9b, 0xb1, 0x3d, 0x9e, 0xb1, 0x32,
    0xc2, 0x17, 0x48, 0xc8, 0x76, 0xd9, 0xee, 0x1e, 0x10, 0x2a, 0x0b, 0xf2,
    0x46, 0x20, 0xd4, 0x03, 0x48, 0x0a, 0x66, 0x98, 0xaf, 0xdf, 0x20, 0xb3,
    0x74, 0x8f, 0x70, 0x8a, 0xb1, 0xef, 0xa8, 0xe7, 0xc1, 0x74, 0x43, 0x92,
    0x52, 0x53, 0x51, 0x14, 0xa1, 0x5a, 0x3b, 0x57, 0x7a, 0x07, 0xf2, 0xa0,
    0x10, 0x5a, 0x7d, 0x2e, 0x2d, 0xff, 0x8f, 0xbf, 0xe9, 0xba, 0xa7, 0x98,
    0x22, 0xf8, 0x33, 0xc8, 0xdb, 0xc8, 0xf1, 0x76, 0xd2, 0x43, 0x99, 0x3c,
    0x73, 0x71, 0xa0, 0x72, 0x36, 0x94, 0x34, 0xd4, 0x39, 0x82, 0xe1, 0x8f,
    0x0e, 0xbd, 0x0d, 0xc1, 0x42, 0x4c, 0x08, 0x76, 0x81, 0x31, 0x32, 0x2c,
    0x90, 0xc3, 0x3e, 0xbb, 0x43, 0x3e, 0x42, 0x51, 0x4e, 0x2f, 0x73, 0x02,
    0xc5, 0x8c, 0xbb, 0x25, 0x4e, 0xd4, 0x18, 0x8f, 0x9a, 0xb8, 0xcd, 0x84,
    0x94, 0x63, 0x71, 0xb3, 0x07, 0xd6, 0x0c, 0x47, 0x4b, 0x0a, 0x6b, 0xff,
    0x07, 0xd8, 0x9c, 0xdd, 0x07, 0xc5, 0xdb, 0x8c, 0x6a, 0xad, 0x2f, 0x2a,
    0x58, 0xfb, 0x08, 0xfb, 0x78, 0x2d, 0x73, 0xaf, 0xfb, 0x63, 0x5b, 0x26,
    0x2f, 0xda, 0x9f, 0x68, 0x25, 0x13, 0xc6, 0x59, 0x55, 0x4b, 0xb3, 0xf2,
    0x8b, 0x29, 0xec, 0x07, 0x53, 0xe6, 0xbb, 0xb2, 0xab, 0x34, 0xf2, 0x3e,
    0xd6, 0x6d, 0xfb, 0x9f, 0xcd, 0xb3, 0x95, 0x6d, 0x65, 0x7a, 0x13, 0xbd,
    0xee, 0x6f, 0xed, 0x64, 0x4b, 0x8b, 0x6b, 0x56, 0x65, 0x4e, 0x6f, 0xef,
    0xe0, 0xdd, 0xea, 0xde, 0x55, 0xc6, 0x76, 0x30, 0xa9, 0x08, 0x3d, 0x59,
    0xf3, 0xc9, 0x6f, 0x8d, 0x81, 0x8b, 0xa7, 0xe9, 0x7c, 0xb8, 0x7e, 0x74,
    0xcc, 0xa0, 0xa6, 0x1f, 0xd5, 0xb7, 0xcb, 0x69, 0xcf, 0x02, 0x00, 0x00
};

static const char small_json[] = "{\"v\":\"5.5.7\",\"fr\":30,\"ip\":0,\"op\":30,\"w\":512,\"h\":512,\"layers\":[]}";

static const char dynamic_json[] = "{\"v\":\"5.5.7\",\"fr\":30,\"ip\":0,\"op\":30,\"w\":512,\"h\":512,\"nm\":\"Comp 1\",\"ddd\":0,\"assets\":[],\"layers\":[{\"ddd\":0,\"ind\":1,\"ty\":4,\"nm\":\"Shape Layer 1\",\"sr\":1,\"ks\":{\"o\":{\"a\":0,\"k\":100},\"r\":{\"a\":0,\"k\":0},\"p\":{\"a\":0,\"k\":[256,256,0]},\"a\":{\"a\":0,\"k\":[0,0,0]},\"s\":{\"a\":0,\"k\":[100,100,100]}},\"ao\":0,\"shapes\":[{\"ty\":\"gr\",\"it\":[{\"ty\":\"rc\",\"d\":1,\"s\":{\"a\":0,\"k\":[100,100]},\"p\":{\"a\":0,\"k\":[0,0]},\"r\":{\"a\":0,\"k\":0},\"nm\":\"Rectangle Path 1\"},{\"ty\":\"fl\",\"c\":{\"a\":0,\"k\":[1,0,0,1]},\"o\":{\"a\":0,\"k\":100},\"r\":1,\"nm\":\"Fill 1\"},{\"ty\":\"tr\",\"p\":{\"a\":0,\"k\":[0,0]},\"a\":{\"a\":0,\"k\":[0,0]},\"s\":{\"a\":0,\"k\":[100,100]},\"r\":{\"a\":0,\"k\":0},\"o\":{\"a\":0,\"k\":100},\"sk\":{\"a\":0,\"k\":0},\"sa\":{\"a\":0,\"k\":0},\"nm\":\"Transform\"}],\"nm\":\"Group 1\"}],\"ip\":0,\"op\":30,\"st\":0,\"bm\":0}]}";

static void check(bool condition, const char *label)
{
    if (!condition) {
        failures++;
        printf("FAIL %s\n", label);
    }
}

static void check_bytes(const uint8_t *got, size_t got_len, const void *want, size_t want_len, const char *label)
{
    bool ok = got_len == want_len && (want_len == 0 || memcmp(got, want, want_len) == 0);
    if (!ok) {
        failures++;
        printf("FAIL %s (got %zu bytes, want %zu)\n", label, got_len, want_len);
    }
}

static void test_passthrough(void)
{
    tgs_buf out = { 0 };
    tgs_inflate_status st = tgs_inflate_tgs((const uint8_t *)small_json, sizeof(small_json) - 1, &out);
    check(st == TGS_INFLATE_OK, "passthrough status");
    check_bytes(out.data, out.len, small_json, sizeof(small_json) - 1, "passthrough bytes");
    tgs_buf_free(&out);
}

static void test_passthrough_empty(void)
{
    tgs_buf out = { 0 };
    tgs_inflate_status st = tgs_inflate_tgs(0, 0, &out);
    check(st == TGS_INFLATE_OK, "empty passthrough status");
    check(out.len == 0, "empty passthrough length");
    tgs_buf_free(&out);
}

static void test_small_gzip(void)
{
    tgs_buf out = { 0 };
    tgs_inflate_status st = tgs_inflate_tgs(small_gz, sizeof(small_gz), &out);
    check(st == TGS_INFLATE_OK, "small gzip status");
    check_bytes(out.data, out.len, small_json, sizeof(small_json) - 1, "small gzip bytes");
    tgs_buf_free(&out);
}

static void test_dynamic_gzip(void)
{
    tgs_buf out = { 0 };
    tgs_inflate_status st = tgs_inflate_tgs(dynamic_gz, sizeof(dynamic_gz), &out);
    check(st == TGS_INFLATE_OK, "dynamic gzip status");
    check_bytes(out.data, out.len, dynamic_json, sizeof(dynamic_json) - 1, "dynamic gzip bytes");
    tgs_buf_free(&out);
}

static void test_empty_gzip(void)
{
    tgs_buf out = { 0 };
    tgs_inflate_status st = tgs_inflate_tgs(empty_gz, sizeof(empty_gz), &out);
    check(st == TGS_INFLATE_OK, "empty gzip status");
    check(out.len == 0, "empty gzip length");
    tgs_buf_free(&out);
}

static void test_gzip_header_variants(void)
{
    uint8_t buf[64];
    size_t n;
    uint32_t hcrc;
    tgs_buf out = { 0 };
    tgs_inflate_status st;

    memcpy(buf, empty_gz, 10);
    buf[3] = 0x08;
    n = 10;
    buf[n++] = 'x';
    buf[n++] = 0;
    memcpy(buf + n, empty_gz + 10, 10);
    n += 10;
    st = tgs_inflate_tgs(buf, n, &out);
    check(st == TGS_INFLATE_OK && out.len == 0, "gzip fname");
    tgs_buf_free(&out);

    memcpy(buf, empty_gz, 10);
    buf[3] = 0x04;
    n = 10;
    buf[n++] = 4;
    buf[n++] = 0;
    buf[n++] = 1;
    buf[n++] = 2;
    buf[n++] = 3;
    buf[n++] = 4;
    memcpy(buf + n, empty_gz + 10, 10);
    n += 10;
    st = tgs_inflate_tgs(buf, n, &out);
    check(st == TGS_INFLATE_OK && out.len == 0, "gzip fextra");
    tgs_buf_free(&out);

    memcpy(buf, empty_gz, 10);
    buf[3] = 0x02;
    hcrc = tgs_inflate_crc32(buf, 10) & 0xffffu;
    buf[10] = (uint8_t)(hcrc & 0xffu);
    buf[11] = (uint8_t)(hcrc >> 8);
    memcpy(buf + 12, empty_gz + 10, 10);
    st = tgs_inflate_tgs(buf, 22, &out);
    check(st == TGS_INFLATE_OK && out.len == 0, "gzip fhcrc valid");
    tgs_buf_free(&out);

    buf[10] ^= 0xff;
    st = tgs_inflate_tgs(buf, 22, &out);
    check(st == TGS_INFLATE_ERR_DECOMPRESSION, "gzip fhcrc invalid");
    check(out.len == 0 && out.data == 0, "gzip fhcrc invalid cleaned");
}

static void test_stored_block(void)
{
    static const uint8_t stored[] = { 0x01, 0x05, 0x00, 0xfa, 0xff, 'h', 'e', 'l', 'l', 'o' };
    static const uint8_t bad_nlen[] = { 0x01, 0x05, 0x00, 0x00, 0x00, 'h', 'e', 'l', 'l', 'o' };
    tgs_buf out = { 0 };
    size_t end = 0;
    check(tgs_inflate_deflate(stored, sizeof(stored), &out, &end), "stored block status");
    check_bytes(out.data, out.len, "hello", 5, "stored block bytes");
    check(end == 80, "stored block end bit");
    tgs_buf_free(&out);

    out.data = 0;
    out.len = 0;
    out.cap = 0;
    check(!tgs_inflate_deflate(bad_nlen, sizeof(bad_nlen), &out, &end), "stored block bad nlen rejected");
    check(out.data == 0 && out.len == 0, "stored block bad nlen cleaned");
}

static void test_deflate_errors(void)
{
    static const uint8_t bad_type[] = { 0x07 };
    static const uint8_t truncated[] = { 0x03 };
    tgs_buf out = { 0 };
    size_t end = 0;
    check(!tgs_inflate_deflate(bad_type, sizeof(bad_type), &out, &end), "invalid block type rejected");
    check(!tgs_inflate_deflate(truncated, sizeof(truncated), &out, &end), "truncated deflate rejected");
    check(!tgs_inflate_deflate(0, 0, &out, &end), "empty deflate rejected");
}

static void test_truncated(void)
{
    tgs_buf out = { 0 };
    tgs_inflate_status st = tgs_inflate_tgs(small_gz, sizeof(small_gz) / 2, &out);
    check(st == TGS_INFLATE_ERR_DECOMPRESSION, "truncated gzip rejected");
    check(out.data == 0 && out.len == 0, "truncated gzip cleaned");
}

static void test_invalid_header(void)
{
    static const uint8_t short_magic[] = { 0x1f, 0x8b };
    static const uint8_t header_only[] = { 0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03 };
    static const uint8_t no_terminator[] = {
        0x1f, 0x8b, 0x08, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x03,
        'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'
    };
    uint8_t tmp[128];
    tgs_buf out = { 0 };

    check(tgs_inflate_tgs(short_magic, sizeof(short_magic), &out) == TGS_INFLATE_ERR_DECOMPRESSION, "short magic rejected");
    check(tgs_inflate_tgs(header_only, sizeof(header_only), &out) == TGS_INFLATE_ERR_DECOMPRESSION, "header only rejected");
    check(tgs_inflate_tgs(no_terminator, sizeof(no_terminator), &out) == TGS_INFLATE_ERR_DECOMPRESSION, "unterminated fname rejected");

    memcpy(tmp, empty_gz, sizeof(empty_gz));
    tmp[2] = 7;
    check(tgs_inflate_tgs(tmp, sizeof(empty_gz), &out) == TGS_INFLATE_ERR_DECOMPRESSION, "bad method rejected");

    memcpy(tmp, empty_gz, sizeof(empty_gz));
    tmp[3] = 0x20;
    check(tgs_inflate_tgs(tmp, sizeof(empty_gz), &out) == TGS_INFLATE_ERR_DECOMPRESSION, "reserved flag rejected");

    memcpy(tmp, small_gz, sizeof(small_gz));
    tmp[sizeof(small_gz) - 8] ^= 0xff;
    check(tgs_inflate_tgs(tmp, sizeof(small_gz), &out) == TGS_INFLATE_ERR_DECOMPRESSION, "bad crc rejected");

    memcpy(tmp, small_gz, sizeof(small_gz));
    tmp[sizeof(small_gz) - 1] ^= 0xff;
    check(tgs_inflate_tgs(tmp, sizeof(small_gz), &out) == TGS_INFLATE_ERR_DECOMPRESSION, "bad isize rejected");

    check(out.data == 0 && out.len == 0, "invalid header cleaned");
}

static void test_input_limit(void)
{
    size_t len = (size_t)TGS_INFLATE_MAX_PAYLOAD + 1;
    uint8_t *big = (uint8_t *)malloc(len);
    tgs_buf out = { 0 };
    check(big != 0, "input limit allocation");
    if (big != 0) {
        memset(big, 0, len);
        check(tgs_inflate_tgs(big, len, &out) == TGS_INFLATE_ERR_LIMIT, "input limit rejected");
        check(out.data == 0 && out.len == 0, "input limit cleaned");
        free(big);
    }
}

typedef struct {
    uint8_t *data;
    size_t len;
    size_t cap;
    uint32_t buf;
    uint32_t cnt;
} test_bit_writer;

static void writer_reserve(test_bit_writer *w, size_t extra)
{
    size_t need = w->len + extra;
    size_t cap;
    uint8_t *next;
    if (need <= w->cap) return;
    cap = w->cap ? w->cap : 256;
    while (cap < need) cap *= 2;
    next = (uint8_t *)realloc(w->data, cap);
    if (next == 0) {
        printf("FAIL test writer allocation\n");
        exit(1);
    }
    w->data = next;
    w->cap = cap;
}

static void writer_bits(test_bit_writer *w, uint32_t v, uint32_t n)
{
    w->buf |= v << w->cnt;
    w->cnt += n;
    while (w->cnt >= 8) {
        writer_reserve(w, 1);
        w->data[w->len++] = (uint8_t)(w->buf & 0xffu);
        w->buf >>= 8;
        w->cnt -= 8;
    }
}

static uint32_t writer_reverse(uint32_t v, uint32_t n)
{
    uint32_t out = 0;
    uint32_t i;
    for (i = 0; i < n; i++) {
        out |= ((v >> (n - 1 - i)) & 1u) << i;
    }
    return out;
}

static void writer_code(test_bit_writer *w, uint32_t code, uint32_t n)
{
    writer_bits(w, writer_reverse(code, n), n);
}

static void writer_flush(test_bit_writer *w)
{
    if (w->cnt != 0) {
        writer_reserve(w, 1);
        w->data[w->len++] = (uint8_t)(w->buf & 0xffu);
        w->buf = 0;
        w->cnt = 0;
    }
}

static void test_output_limit(void)
{
    test_bit_writer w = { 0 };
    tgs_buf out = { 0 };
    size_t end = 0;
    size_t i;

    writer_bits(&w, 1, 1);
    writer_bits(&w, 1, 2);
    writer_code(&w, 0x71, 8);
    for (i = 0; i < 70000; i++) {
        writer_code(&w, 0xc5, 8);
        writer_code(&w, 0, 5);
    }
    writer_code(&w, 0, 7);
    writer_flush(&w);

    check(!tgs_inflate_deflate(w.data, w.len, &out, &end), "output limit rejected");
    check(out.data == 0 && out.len == 0, "output limit cleaned");
    free(w.data);
}

static void test_lossy_utf8(void)
{
    static const uint8_t invalid[] = { 0x61, 0x80, 0x62, 0xe0, 0x80, 0xff };
    static const uint8_t invalid_want[] = {
        0x61, 0xef, 0xbf, 0xbd, 0x62, 0xef, 0xbf, 0xbd, 0xef, 0xbf, 0xbd, 0xef, 0xbf, 0xbd
    };
    static const uint8_t truncated[] = { 0xe1, 0x80 };
    static const uint8_t truncated_want[] = { 0xef, 0xbf, 0xbd };
    static const uint8_t valid[] = { 0xc3, 0xa9 };
    tgs_buf out = { 0 };

    check(tgs_inflate_tgs(invalid, sizeof(invalid), &out) == TGS_INFLATE_OK, "lossy invalid status");
    check_bytes(out.data, out.len, invalid_want, sizeof(invalid_want), "lossy invalid bytes");
    tgs_buf_free(&out);

    check(tgs_inflate_tgs(truncated, sizeof(truncated), &out) == TGS_INFLATE_OK, "lossy truncated status");
    check_bytes(out.data, out.len, truncated_want, sizeof(truncated_want), "lossy truncated bytes");
    tgs_buf_free(&out);

    check(tgs_inflate_tgs(valid, sizeof(valid), &out) == TGS_INFLATE_OK, "lossy valid status");
    check_bytes(out.data, out.len, valid, sizeof(valid), "lossy valid bytes");
    tgs_buf_free(&out);
}

static void test_crc32(void)
{
    static const char digits[] = "123456789";
    check(tgs_inflate_crc32((const uint8_t *)digits, 9) == 0xcbf43926u, "crc32 digits");
    check(tgs_inflate_crc32(0, 0) == 0, "crc32 empty");
}

int main(void)
{
    test_passthrough();
    test_passthrough_empty();
    test_small_gzip();
    test_dynamic_gzip();
    test_empty_gzip();
    test_gzip_header_variants();
    test_stored_block();
    test_deflate_errors();
    test_truncated();
    test_invalid_header();
    test_input_limit();
    test_output_limit();
    test_lossy_utf8();
    test_crc32();
    if (failures != 0) {
        printf("inflate tests: %d failures\n", failures);
        return 1;
    }
    printf("inflate tests: ok\n");
    return 0;
}
