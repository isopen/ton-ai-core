#include "tgs_inflate.h"

enum {
    TGS_INFLATE_GZIP_MAGIC_0 = 0x1f,
    TGS_INFLATE_GZIP_MAGIC_1 = 0x8b,
    TGS_INFLATE_DEFLATE_METHOD = 8,
    TGS_INFLATE_FHCRC = 2,
    TGS_INFLATE_FEXTRA = 4,
    TGS_INFLATE_FNAME = 8,
    TGS_INFLATE_FCOMMENT = 16,
    TGS_INFLATE_FRESERVED = 0xe0,
    TGS_INFLATE_MAX_BITS = 15,
    TGS_INFLATE_FAST_BITS = 9,
    TGS_INFLATE_FAST_SIZE = 1 << 9,
    TGS_INFLATE_MAX_SYMBOLS = 316,
    TGS_INFLATE_MAX_MATCH = 258,
    TGS_INFLATE_HEADER_MIN = 18
};

static const uint16_t TGS_INFLATE_LEN_BASE[29] = {
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258
};

static const uint8_t TGS_INFLATE_LEN_EXTRA[29] = {
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0
};

static const uint16_t TGS_INFLATE_DIST_BASE[30] = {
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577
};

static const uint8_t TGS_INFLATE_DIST_EXTRA[30] = {
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13
};

static const uint8_t TGS_INFLATE_CODE_LENGTH_ORDER[19] = {
    16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15
};

static const uint8_t TGS_INFLATE_REPLACEMENT[3] = { 0xef, 0xbf, 0xbd };

typedef struct {
    uint8_t len;
    uint16_t sym;
} tgs_inflate_entry;

typedef struct {
    uint16_t counts[TGS_INFLATE_MAX_BITS + 1];
    uint16_t symbols[TGS_INFLATE_MAX_SYMBOLS];
    tgs_inflate_entry fast[TGS_INFLATE_FAST_SIZE];
} tgs_inflate_huffman;

typedef struct {
    const uint8_t *data;
    size_t len;
    size_t pos;
    uint32_t buf;
    uint32_t cnt;
} tgs_inflate_bit_reader;

static uint32_t tgs_inflate_reverse_bits(uint32_t v, uint32_t len)
{
    uint32_t out = 0;
    uint32_t i;
    for (i = 0; i < len; i++) {
        out |= ((v >> (len - 1 - i)) & 1u) << i;
    }
    return out;
}

static bool tgs_inflate_huffman_build(tgs_inflate_huffman *h, const uint8_t *lengths, size_t n)
{
    uint32_t next_code[TGS_INFLATE_MAX_BITS + 1];
    uint32_t code = 0;
    uint32_t len;
    size_t i;
    size_t total = 0;
    size_t symbol_index = 0;

    tgs_memset(h, 0, sizeof(*h));
    for (i = 0; i < n; i++) {
        uint8_t l = lengths[i];
        if (l > TGS_INFLATE_MAX_BITS) return false;
        h->counts[l]++;
    }
    h->counts[0] = 0;
    for (len = 1; len <= TGS_INFLATE_MAX_BITS; len++) {
        total += (size_t)h->counts[len] << (TGS_INFLATE_MAX_BITS - len);
    }
    if (total > (size_t)1 << TGS_INFLATE_MAX_BITS) return false;

    tgs_memset(next_code, 0, sizeof(next_code));
    for (len = 1; len <= TGS_INFLATE_MAX_BITS; len++) {
        code = (code + h->counts[len - 1]) << 1;
        next_code[len] = code;
    }

    for (len = 1; len <= TGS_INFLATE_MAX_BITS; len++) {
        size_t sym;
        for (sym = 0; sym < n; sym++) {
            uint32_t c;
            if (lengths[sym] != len) continue;
            c = next_code[len]++;
            h->symbols[symbol_index++] = (uint16_t)sym;
            if (len <= TGS_INFLATE_FAST_BITS) {
                uint32_t t = tgs_inflate_reverse_bits(c, len);
                uint32_t at;
                for (at = t; at < TGS_INFLATE_FAST_SIZE; at += 1u << len) {
                    h->fast[at].len = (uint8_t)len;
                    h->fast[at].sym = (uint16_t)sym;
                }
            }
        }
    }
    return true;
}

static void tgs_inflate_reader_init(tgs_inflate_bit_reader *r, const uint8_t *data, size_t len)
{
    r->data = data;
    r->len = len;
    r->pos = 0;
    r->buf = 0;
    r->cnt = 0;
}

static bool tgs_inflate_need(tgs_inflate_bit_reader *r, uint32_t n)
{
    while (r->cnt < n) {
        if (r->pos >= r->len) return false;
        r->buf |= (uint32_t)r->data[r->pos] << r->cnt;
        r->pos++;
        r->cnt += 8;
    }
    return true;
}

static bool tgs_inflate_bits(tgs_inflate_bit_reader *r, uint32_t n, uint32_t *out)
{
    if (n == 0) {
        *out = 0;
        return true;
    }
    if (!tgs_inflate_need(r, n)) return false;
    *out = r->buf & ((1u << n) - 1);
    r->buf >>= n;
    r->cnt -= n;
    return true;
}

static bool tgs_inflate_bit(tgs_inflate_bit_reader *r, uint32_t *out)
{
    if (r->cnt == 0) {
        if (r->pos >= r->len) return false;
        r->buf = r->data[r->pos];
        r->pos++;
        r->cnt = 8;
    }
    *out = r->buf & 1u;
    r->buf >>= 1;
    r->cnt--;
    return true;
}

static void tgs_inflate_align(tgs_inflate_bit_reader *r)
{
    uint32_t drop = r->cnt & 7u;
    r->buf >>= drop;
    r->cnt -= drop;
}

static bool tgs_inflate_byte(tgs_inflate_bit_reader *r, uint32_t *out)
{
    if (r->cnt >= 8) {
        *out = r->buf & 0xffu;
        r->buf >>= 8;
        r->cnt -= 8;
        return true;
    }
    if (r->pos >= r->len) return false;
    *out = r->data[r->pos];
    r->pos++;
    return true;
}

static size_t tgs_inflate_bit_pos(const tgs_inflate_bit_reader *r)
{
    return r->pos * 8 - (size_t)r->cnt;
}

static bool tgs_inflate_decode(const tgs_inflate_huffman *h, tgs_inflate_bit_reader *r, uint16_t *out)
{
    uint32_t code = 0;
    uint32_t first = 0;
    size_t index = 0;
    uint32_t len;

    (void)tgs_inflate_need(r, TGS_INFLATE_FAST_BITS);
    if (r->cnt >= TGS_INFLATE_FAST_BITS) {
        uint32_t val = r->buf & (TGS_INFLATE_FAST_SIZE - 1);
        tgs_inflate_entry e = h->fast[val];
        if (e.len != 0) {
            r->buf >>= e.len;
            r->cnt -= e.len;
            *out = e.sym;
            return true;
        }
    }
    for (len = 1; len <= TGS_INFLATE_MAX_BITS; len++) {
        uint32_t b;
        uint32_t count;
        if (!tgs_inflate_bit(r, &b)) return false;
        code = (code << 1) | b;
        count = h->counts[len];
        if (code >= first && code < first + count) {
            *out = h->symbols[index + (code - first)];
            return true;
        }
        index += count;
        first += count;
        first <<= 1;
    }
    return false;
}

static bool tgs_inflate_stored(tgs_inflate_bit_reader *r, tgs_buf *out)
{
    uint32_t len0;
    uint32_t len1;
    uint32_t n0;
    uint32_t n1;
    uint32_t len;
    uint32_t nlen;
    uint32_t i;

    tgs_inflate_align(r);
    if (!tgs_inflate_byte(r, &len0)) return false;
    if (!tgs_inflate_byte(r, &len1)) return false;
    if (!tgs_inflate_byte(r, &n0)) return false;
    if (!tgs_inflate_byte(r, &n1)) return false;
    len = len0 | (len1 << 8);
    nlen = n0 | (n1 << 8);
    if (nlen != ((~len) & 0xffffu)) return false;
    if (out->len + (size_t)len > TGS_INFLATE_MAX_PAYLOAD) return false;
    for (i = 0; i < len; i++) {
        uint32_t b;
        uint8_t v;
        if (!tgs_inflate_byte(r, &b)) return false;
        v = (uint8_t)b;
        if (!tgs_buf_push(out, &v, 1)) return false;
    }
    return true;
}

static bool tgs_inflate_copy_match(tgs_buf *out, uint16_t sym, tgs_inflate_bit_reader *r, const tgs_inflate_huffman *dist)
{
    size_t li;
    uint32_t extra;
    size_t len;
    uint16_t dsym;
    size_t distance;

    if (sym > 285) return false;
    li = (size_t)(sym - 257);
    if (!tgs_inflate_bits(r, TGS_INFLATE_LEN_EXTRA[li], &extra)) return false;
    len = (size_t)TGS_INFLATE_LEN_BASE[li] + (size_t)extra;
    if (!tgs_inflate_decode(dist, r, &dsym)) return false;
    if (dsym > 29) return false;
    if (!tgs_inflate_bits(r, TGS_INFLATE_DIST_EXTRA[dsym], &extra)) return false;
    distance = (size_t)TGS_INFLATE_DIST_BASE[dsym] + (size_t)extra;
    if (distance == 0 || distance > out->len) return false;
    if (out->len + len > TGS_INFLATE_MAX_PAYLOAD) return false;
    if (distance >= len) {
        uint8_t tail[TGS_INFLATE_MAX_MATCH];
        size_t start = out->len - distance;
        tgs_memcpy(tail, out->data + start, len);
        if (!tgs_buf_push(out, tail, len)) return false;
    } else {
        size_t i;
        for (i = 0; i < len; i++) {
            uint8_t b = out->data[out->len - distance];
            if (!tgs_buf_push(out, &b, 1)) return false;
        }
    }
    return true;
}

static bool tgs_inflate_block(tgs_inflate_bit_reader *r, tgs_buf *out, const tgs_inflate_huffman *lit, const tgs_inflate_huffman *dist)
{
    for (;;) {
        uint16_t sym;
        if (!tgs_inflate_decode(lit, r, &sym)) return false;
        if (sym < 256) {
            uint8_t b;
            if (out->len >= TGS_INFLATE_MAX_PAYLOAD) return false;
            b = (uint8_t)sym;
            if (!tgs_buf_push(out, &b, 1)) return false;
            continue;
        }
        if (sym == 256) return true;
        if (!tgs_inflate_copy_match(out, sym, r, dist)) return false;
    }
}

static bool tgs_inflate_dynamic_header(tgs_inflate_bit_reader *r, tgs_inflate_huffman *lit, tgs_inflate_huffman *dist)
{
    uint32_t v;
    size_t hlit;
    size_t hdist;
    size_t hclen;
    uint8_t clen[19];
    uint8_t lens[TGS_INFLATE_MAX_SYMBOLS];
    tgs_inflate_huffman cl;
    size_t total;
    size_t i;
    size_t k;

    if (!tgs_inflate_bits(r, 5, &v)) return false;
    hlit = (size_t)v + 257;
    if (!tgs_inflate_bits(r, 5, &v)) return false;
    hdist = (size_t)v + 1;
    if (!tgs_inflate_bits(r, 4, &v)) return false;
    hclen = (size_t)v + 4;
    if (hlit > 286 || hdist > 30) return false;

    tgs_memset(clen, 0, sizeof(clen));
    for (i = 0; i < hclen; i++) {
        if (!tgs_inflate_bits(r, 3, &v)) return false;
        clen[TGS_INFLATE_CODE_LENGTH_ORDER[i]] = (uint8_t)v;
    }
    if (!tgs_inflate_huffman_build(&cl, clen, 19)) return false;

    total = hlit + hdist;
    tgs_memset(lens, 0, total);
    i = 0;
    while (i < total) {
        uint16_t sym;
        if (!tgs_inflate_decode(&cl, r, &sym)) return false;
        if (sym <= 15) {
            lens[i] = (uint8_t)sym;
            i++;
        } else if (sym == 16) {
            size_t rep;
            uint8_t prev;
            if (i == 0) return false;
            if (!tgs_inflate_bits(r, 2, &v)) return false;
            rep = 3 + (size_t)v;
            if (i + rep > total) return false;
            prev = lens[i - 1];
            for (k = 0; k < rep; k++) {
                lens[i] = prev;
                i++;
            }
        } else if (sym == 17) {
            size_t rep;
            if (!tgs_inflate_bits(r, 3, &v)) return false;
            rep = 3 + (size_t)v;
            if (i + rep > total) return false;
            i += rep;
        } else if (sym == 18) {
            size_t rep;
            if (!tgs_inflate_bits(r, 7, &v)) return false;
            rep = 11 + (size_t)v;
            if (i + rep > total) return false;
            i += rep;
        } else {
            return false;
        }
    }
    if (!tgs_inflate_huffman_build(lit, lens, hlit)) return false;
    if (!tgs_inflate_huffman_build(dist, lens + hlit, hdist)) return false;
    return true;
}

static void tgs_inflate_fixed_tables(tgs_inflate_huffman *lit, tgs_inflate_huffman *dist)
{
    uint8_t lit_lens[288];
    uint8_t dist_lens[32];
    size_t s;

    for (s = 0; s < 144; s++) lit_lens[s] = 8;
    for (s = 144; s < 256; s++) lit_lens[s] = 9;
    for (s = 256; s < 280; s++) lit_lens[s] = 7;
    for (s = 280; s < 288; s++) lit_lens[s] = 8;
    tgs_memset(dist_lens, 5, sizeof(dist_lens));
    (void)tgs_inflate_huffman_build(lit, lit_lens, 288);
    (void)tgs_inflate_huffman_build(dist, dist_lens, 32);
}

uint32_t tgs_inflate_crc32(const uint8_t *data, size_t len)
{
    uint32_t table[256];
    uint32_t n;
    uint32_t c = 0xffffffffu;
    size_t i;

    if (len != 0 && data == 0) return 0;
    for (n = 0; n < 256; n++) {
        uint32_t v = n;
        uint32_t k;
        for (k = 0; k < 8; k++) {
            v = (v & 1u) ? 0xedb88320u ^ (v >> 1) : (v >> 1);
        }
        table[n] = v;
    }
    for (i = 0; i < len; i++) {
        c = table[(c ^ data[i]) & 0xffu] ^ (c >> 8);
    }
    return c ^ 0xffffffffu;
}

bool tgs_inflate_deflate(const uint8_t *data, size_t len, tgs_buf *out, size_t *end_bit_pos)
{
    tgs_inflate_bit_reader r;
    tgs_inflate_huffman fixed_lit;
    tgs_inflate_huffman fixed_dist;

    if (out == 0 || end_bit_pos == 0) return false;
    if (len != 0 && data == 0) return false;
    out->data = 0;
    out->len = 0;
    out->cap = 0;
    tgs_inflate_reader_init(&r, data, len);
    tgs_inflate_fixed_tables(&fixed_lit, &fixed_dist);
    for (;;) {
        uint32_t last;
        uint32_t btype;
        if (!tgs_inflate_bits(&r, 1, &last)) goto fail;
        if (!tgs_inflate_bits(&r, 2, &btype)) goto fail;
        if (btype == 0) {
            if (!tgs_inflate_stored(&r, out)) goto fail;
        } else if (btype == 1) {
            if (!tgs_inflate_block(&r, out, &fixed_lit, &fixed_dist)) goto fail;
        } else if (btype == 2) {
            tgs_inflate_huffman lit;
            tgs_inflate_huffman dist;
            if (!tgs_inflate_dynamic_header(&r, &lit, &dist)) goto fail;
            if (!tgs_inflate_block(&r, out, &lit, &dist)) goto fail;
        } else {
            goto fail;
        }
        if (out->len > TGS_INFLATE_MAX_PAYLOAD) goto fail;
        if (last == 1) {
            *end_bit_pos = tgs_inflate_bit_pos(&r);
            return true;
        }
    }
fail:
    tgs_buf_free(out);
    return false;
}

static uint32_t tgs_inflate_le32(const uint8_t *data, size_t at)
{
    return (uint32_t)data[at] | ((uint32_t)data[at + 1] << 8) | ((uint32_t)data[at + 2] << 16) | ((uint32_t)data[at + 3] << 24);
}

static bool tgs_inflate_skip_zero_terminated(const uint8_t *data, size_t len, size_t *p)
{
    while (*p < len) {
        if (data[*p] == 0) {
            (*p)++;
            return true;
        }
        (*p)++;
    }
    return false;
}

static bool tgs_inflate_lossy(tgs_buf *out, const uint8_t *data, size_t len)
{
    size_t i = 0;
    while (i < len) {
        uint8_t b = data[i];
        size_t need;
        uint8_t min_second = 0x80;
        uint8_t max_second = 0xbf;
        size_t k;
        bool bad = false;
        bool truncated = false;

        if (b < 0x80) {
            size_t start = i;
            while (i < len && data[i] < 0x80) i++;
            if (!tgs_buf_push(out, data + start, i - start)) return false;
            continue;
        }
        if (b >= 0xc2 && b <= 0xdf) {
            need = 2;
        } else if (b >= 0xe0 && b <= 0xef) {
            need = 3;
            if (b == 0xe0) min_second = 0xa0;
            else if (b == 0xed) max_second = 0x9f;
        } else if (b >= 0xf0 && b <= 0xf4) {
            need = 4;
            if (b == 0xf0) min_second = 0x90;
            else if (b == 0xf4) max_second = 0x8f;
        } else {
            if (!tgs_buf_push(out, TGS_INFLATE_REPLACEMENT, sizeof(TGS_INFLATE_REPLACEMENT))) return false;
            i++;
            continue;
        }
        for (k = 1; k < need; k++) {
            uint8_t c;
            if (i + k >= len) {
                truncated = true;
                break;
            }
            c = data[i + k];
            if (k == 1) {
                if (c < min_second || c > max_second) {
                    bad = true;
                    break;
                }
            } else if (c < 0x80 || c > 0xbf) {
                bad = true;
                break;
            }
        }
        if (truncated) {
            if (!tgs_buf_push(out, TGS_INFLATE_REPLACEMENT, sizeof(TGS_INFLATE_REPLACEMENT))) return false;
            i = len;
        } else if (bad) {
            if (!tgs_buf_push(out, TGS_INFLATE_REPLACEMENT, sizeof(TGS_INFLATE_REPLACEMENT))) return false;
            i += k;
        } else {
            if (!tgs_buf_push(out, data + i, need)) return false;
            i += need;
        }
    }
    return true;
}

static tgs_inflate_status tgs_inflate_gunzip(const uint8_t *data, size_t len, tgs_buf *out)
{
    uint8_t flg;
    size_t p = 10;
    tgs_buf raw = { 0 };
    size_t rel_end_bits = 0;
    size_t end_bits;
    size_t at;
    uint32_t crc;

    if (len < TGS_INFLATE_HEADER_MIN || data[0] != TGS_INFLATE_GZIP_MAGIC_0 || data[1] != TGS_INFLATE_GZIP_MAGIC_1 || data[2] != TGS_INFLATE_DEFLATE_METHOD) {
        return TGS_INFLATE_ERR_DECOMPRESSION;
    }
    flg = data[3];
    if ((flg & TGS_INFLATE_FRESERVED) != 0) return TGS_INFLATE_ERR_DECOMPRESSION;
    if ((flg & TGS_INFLATE_FEXTRA) != 0) {
        size_t xlen;
        if (len < p + 2) return TGS_INFLATE_ERR_DECOMPRESSION;
        xlen = (size_t)data[p] | ((size_t)data[p + 1] << 8);
        p += 2 + xlen;
    }
    if ((flg & TGS_INFLATE_FNAME) != 0) {
        if (!tgs_inflate_skip_zero_terminated(data, len, &p)) return TGS_INFLATE_ERR_DECOMPRESSION;
    }
    if ((flg & TGS_INFLATE_FCOMMENT) != 0) {
        if (!tgs_inflate_skip_zero_terminated(data, len, &p)) return TGS_INFLATE_ERR_DECOMPRESSION;
    }
    if ((flg & TGS_INFLATE_FHCRC) != 0) {
        uint32_t want;
        uint32_t have;
        if (p + 2 > len) return TGS_INFLATE_ERR_DECOMPRESSION;
        want = (uint32_t)data[p] | ((uint32_t)data[p + 1] << 8);
        have = tgs_inflate_crc32(data, p) & 0xffffu;
        if (want != have) return TGS_INFLATE_ERR_DECOMPRESSION;
        p += 2;
    }
    if (p >= len) return TGS_INFLATE_ERR_DECOMPRESSION;
    if (!tgs_inflate_deflate(data + p, len - p, &raw, &rel_end_bits)) return TGS_INFLATE_ERR_DECOMPRESSION;
    if (raw.len > TGS_INFLATE_MAX_PAYLOAD) {
        tgs_buf_free(&raw);
        return TGS_INFLATE_ERR_DECOMPRESSION;
    }
    end_bits = p * 8 + rel_end_bits;
    at = (end_bits + 7) / 8;
    if (at + 8 > len) {
        tgs_buf_free(&raw);
        return TGS_INFLATE_ERR_DECOMPRESSION;
    }
    crc = tgs_inflate_le32(data, at);
    if (tgs_inflate_crc32(raw.data, raw.len) != crc || tgs_inflate_le32(data, at + 4) != (uint32_t)raw.len) {
        tgs_buf_free(&raw);
        return TGS_INFLATE_ERR_DECOMPRESSION;
    }
    *out = raw;
    return TGS_INFLATE_OK;
}

tgs_inflate_status tgs_inflate_tgs(const uint8_t *data, size_t len, tgs_buf *out)
{
    tgs_buf bytes = { 0 };
    const uint8_t *src = data;
    size_t src_len = len;
    bool ok;

    if (out == 0) return TGS_INFLATE_ERR_INVALID_ARGUMENT;
    if (len != 0 && data == 0) return TGS_INFLATE_ERR_INVALID_ARGUMENT;
    out->data = 0;
    out->len = 0;
    out->cap = 0;
    if (len > TGS_INFLATE_MAX_PAYLOAD) return TGS_INFLATE_ERR_LIMIT;
    if (len >= 2 && data[0] == TGS_INFLATE_GZIP_MAGIC_0 && data[1] == TGS_INFLATE_GZIP_MAGIC_1) {
        tgs_inflate_status st = tgs_inflate_gunzip(data, len, &bytes);
        if (st != TGS_INFLATE_OK) return st;
        src = bytes.data;
        src_len = bytes.len;
    }
    if (src_len > TGS_INFLATE_MAX_PAYLOAD) {
        if (bytes.data != 0) tgs_buf_free(&bytes);
        return TGS_INFLATE_ERR_LIMIT;
    }
    ok = tgs_inflate_lossy(out, src, src_len);
    if (bytes.data != 0) tgs_buf_free(&bytes);
    if (!ok) {
        tgs_buf_free(out);
        return TGS_INFLATE_ERR_ALLOC;
    }
    return TGS_INFLATE_OK;
}
