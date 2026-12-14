#include "crypton.h"

#define MLKEM_Q 3329
#define MLKEM_N 256
#define MLKEM_K 3
#define MLKEM_ETA1 2
#define MLKEM_ETA2 2
#define MLKEM_DU 10
#define MLKEM_DV 4

#define MLKEM_POLY_BYTES 384
#define MLKEM_PKE_DK_BYTES (384 * MLKEM_K)
#define MLKEM_EK_BYTES (384 * MLKEM_K + 32)
#define MLKEM_DK_BYTES (768 * MLKEM_K + 96)
#define MLKEM_CT_BYTES (32 * (MLKEM_DU * MLKEM_K + MLKEM_DV))

typedef int16_t mlkem_poly[MLKEM_N];

static const int16_t MLKEM_ZETAS[128] = {
    1, 1729, 2580, 3289, 2642, 630, 1897, 848, 1062, 1919, 193, 797,
    2786, 3260, 569, 1746, 296, 2447, 1339, 1476, 3046, 56, 2240, 1333,
    1426, 2094, 535, 2882, 2393, 2879, 1974, 821, 289, 331, 3253, 1756,
    1197, 2304, 2277, 2055, 650, 1977, 2513, 632, 2865, 33, 1320, 1915,
    2319, 1435, 807, 452, 1438, 2868, 1534, 2402, 2647, 2617, 1481, 648,
    2474, 3110, 1227, 910, 17, 2761, 583, 2649, 1637, 723, 2288, 1100,
    1409, 2662, 3281, 233, 756, 2156, 3015, 3050, 1703, 1651, 2789, 1789,
    1847, 952, 1461, 2687, 939, 2308, 2437, 2388, 733, 2337, 268, 641,
    1584, 2298, 2037, 3220, 375, 2549, 2090, 1645, 1063, 319, 2773, 757,
    2099, 561, 2466, 2594, 2804, 1092, 403, 1026, 1143, 2150, 2775, 886,
    1722, 1212, 1874, 1029, 2110, 2935, 885, 2154,
};

static int16_t mod_q(int32_t x)
{
    int32_t r = x % MLKEM_Q;
    if (r < 0) r += MLKEM_Q;
    return (int16_t)r;
}

static void poly_ntt(mlkem_poly r)
{
    size_t k = 1;
    for (size_t len = 128; len >= 2; len >>= 1) {
        for (size_t start = 0; start < MLKEM_N; start += 2 * len) {
            int32_t zeta = MLKEM_ZETAS[k++];
            for (size_t j = start; j < start + len; j++) {
                int32_t t = zeta * r[j + len] % MLKEM_Q;
                r[j + len] = mod_q(r[j] - t);
                r[j] = mod_q(r[j] + t);
            }
        }
    }
}

static void poly_invntt(mlkem_poly r)
{
    size_t k = 127;
    for (size_t len = 2; len <= 128; len <<= 1) {
        for (size_t start = 0; start < MLKEM_N; start += 2 * len) {
            int32_t zeta = MLKEM_ZETAS[k--];
            for (size_t j = start; j < start + len; j++) {
                int32_t t = r[j];
                r[j] = mod_q(t + r[j + len]);
                r[j + len] = (int16_t)(zeta * mod_q(r[j + len] - t) % MLKEM_Q);
            }
        }
    }
    for (size_t i = 0; i < MLKEM_N; i++) r[i] = (int16_t)(r[i] * 3303 % MLKEM_Q);
}

static void poly_basemul(int16_t a0, int16_t a1, int16_t b0, int16_t b1, int16_t zeta, int16_t *c0, int16_t *c1)
{
    int32_t z = zeta;
    int32_t t = a1 * b1 % MLKEM_Q;
    *c0 = mod_q(a0 * b0 + z * t);
    *c1 = mod_q(a0 * b1 + a1 * b0);
}

static void poly_mul_ntt(const mlkem_poly a, const mlkem_poly b, mlkem_poly out)
{
    for (size_t i = 0; i < 64; i++) {
        int16_t zeta = MLKEM_ZETAS[64 + i];
        int16_t c0, c1;
        poly_basemul(a[4 * i], a[4 * i + 1], b[4 * i], b[4 * i + 1], zeta, &c0, &c1);
        out[4 * i] = c0;
        out[4 * i + 1] = c1;
        poly_basemul(a[4 * i + 2], a[4 * i + 3], b[4 * i + 2], b[4 * i + 3], (int16_t)-zeta, &c0, &c1);
        out[4 * i + 2] = c0;
        out[4 * i + 3] = c1;
    }
}

static void poly_add(mlkem_poly out, const mlkem_poly a, const mlkem_poly b)
{
    for (size_t i = 0; i < MLKEM_N; i++) out[i] = mod_q(a[i] + b[i]);
}

static void poly_sub(mlkem_poly out, const mlkem_poly a, const mlkem_poly b)
{
    for (size_t i = 0; i < MLKEM_N; i++) out[i] = mod_q(a[i] - b[i]);
}

static void poly_cbd(mlkem_poly r, const uint8_t *buf)
{
    for (size_t i = 0; i < MLKEM_N / 8; i++) {
        uint32_t t = (uint32_t)buf[4 * i]
            | ((uint32_t)buf[4 * i + 1] << 8)
            | ((uint32_t)buf[4 * i + 2] << 16)
            | ((uint32_t)buf[4 * i + 3] << 24);
        for (size_t j = 0; j < 8; j++) {
            int32_t a = (int32_t)((t >> (4 * j)) & 1) + (int32_t)((t >> (4 * j + 1)) & 1);
            int32_t b = (int32_t)((t >> (4 * j + 2)) & 1) + (int32_t)((t >> (4 * j + 3)) & 1);
            r[8 * i + j] = mod_q(a - b);
        }
    }
}

static void poly_sample_ntt(mlkem_poly r, const uint8_t rho[32], uint8_t x, uint8_t y)
{
    uint8_t input[34];
    cr_memcpy(input, rho, 32);
    input[32] = x;
    input[33] = y;
    crypton_keccak st;
    crypton_keccak_init(&st, 168);
    crypton_keccak_absorb(&st, input, sizeof(input));
    crypton_keccak_pad(&st, 0x1f);
    size_t filled = 0;
    uint8_t block[168];
    while (filled < MLKEM_N) {
        crypton_keccak_squeeze(&st, block, sizeof(block));
        for (size_t i = 0; i + 3 <= sizeof(block) && filled < MLKEM_N; i += 3) {
            int32_t d1 = (int32_t)block[i] | (((int32_t)block[i + 1] & 0x0f) << 8);
            int32_t d2 = ((int32_t)block[i + 1] >> 4) | ((int32_t)block[i + 2] << 4);
            if (d1 < MLKEM_Q) r[filled++] = (int16_t)d1;
            if (filled < MLKEM_N && d2 < MLKEM_Q) r[filled++] = (int16_t)d2;
        }
    }
}

static void poly_prf(mlkem_poly r, const uint8_t seed[32], uint8_t nonce)
{
    uint8_t input[33];
    cr_memcpy(input, seed, 32);
    input[32] = nonce;
    uint8_t out[128];
    crypton_shake256(input, sizeof(input), out, sizeof(out));
    poly_cbd(r, out);
}

static void poly_encode12(const mlkem_poly p, uint8_t *out)
{
    for (size_t i = 0; i < MLKEM_N / 2; i++) {
        uint32_t t0 = (uint32_t)p[2 * i];
        uint32_t t1 = (uint32_t)p[2 * i + 1];
        out[3 * i] = (uint8_t)t0;
        out[3 * i + 1] = (uint8_t)((t0 >> 8) | (t1 << 4));
        out[3 * i + 2] = (uint8_t)(t1 >> 4);
    }
}

static void poly_decode12(mlkem_poly r, const uint8_t *in)
{
    for (size_t i = 0; i < MLKEM_N / 2; i++) {
        uint16_t b0 = in[3 * i];
        uint16_t b1 = in[3 * i + 1];
        uint16_t b2 = in[3 * i + 2];
        r[2 * i] = (int16_t)(b0 | ((b1 & 0x0f) << 8));
        r[2 * i + 1] = (int16_t)((b1 >> 4) | (b2 << 4));
    }
}

static int poly_encode_valid(const uint8_t *in)
{
    for (size_t i = 0; i < MLKEM_N / 2; i++) {
        uint16_t b0 = in[3 * i];
        uint16_t b1 = in[3 * i + 1];
        uint16_t b2 = in[3 * i + 2];
        if ((b0 | ((b1 & 0x0f) << 8)) >= MLKEM_Q) return 0;
        if (((b1 >> 4) | (b2 << 4)) >= MLKEM_Q) return 0;
    }
    return 1;
}

static void poly_compress_encode(const mlkem_poly p, size_t d, uint8_t *out)
{
    int16_t c[MLKEM_N];
    uint32_t mask = (1u << d) - 1u;
    for (size_t i = 0; i < MLKEM_N; i++) {
        uint32_t v = (uint32_t)p[i];
        c[i] = (int16_t)((((v << d) + (MLKEM_Q / 2)) / MLKEM_Q) & mask);
    }
    if (d == 10) {
        for (size_t i = 0; i < MLKEM_N / 4; i++) {
            uint64_t u = (uint64_t)c[4 * i]
                | ((uint64_t)c[4 * i + 1] << 10)
                | ((uint64_t)c[4 * i + 2] << 20)
                | ((uint64_t)c[4 * i + 3] << 30);
            out[5 * i] = (uint8_t)u;
            out[5 * i + 1] = (uint8_t)(u >> 8);
            out[5 * i + 2] = (uint8_t)(u >> 16);
            out[5 * i + 3] = (uint8_t)(u >> 24);
            out[5 * i + 4] = (uint8_t)(u >> 32);
        }
    } else {
        for (size_t i = 0; i < MLKEM_N / 2; i++) {
            out[i] = (uint8_t)(c[2 * i] | (c[2 * i + 1] << 4));
        }
    }
}

static void poly_decode_decompress(mlkem_poly r, const uint8_t *in, size_t d)
{
    int16_t c[MLKEM_N];
    if (d == 10) {
        for (size_t i = 0; i < MLKEM_N / 4; i++) {
            uint64_t u = (uint64_t)in[5 * i]
                | ((uint64_t)in[5 * i + 1] << 8)
                | ((uint64_t)in[5 * i + 2] << 16)
                | ((uint64_t)in[5 * i + 3] << 24)
                | ((uint64_t)in[5 * i + 4] << 32);
            for (size_t j = 0; j < 4; j++) c[4 * i + j] = (int16_t)((u >> (10 * j)) & 0x3ff);
        }
    } else {
        for (size_t i = 0; i < MLKEM_N / 2; i++) {
            c[2 * i] = (int16_t)(in[i] & 0x0f);
            c[2 * i + 1] = (int16_t)(in[i] >> 4);
        }
    }
    for (size_t i = 0; i < MLKEM_N; i++) {
        r[i] = (int16_t)(((uint32_t)c[i] * MLKEM_Q + (1u << (d - 1))) >> d);
    }
}

static void msg_to_poly(mlkem_poly r, const uint8_t m[32])
{
    for (size_t i = 0; i < 32; i++) {
        for (size_t j = 0; j < 8; j++) {
            r[8 * i + j] = ((m[i] >> j) & 1) ? 1665 : 0;
        }
    }
}

static void poly_to_msg(uint8_t m[32], const mlkem_poly p)
{
    cr_memset(m, 0, 32);
    for (size_t i = 0; i < MLKEM_N; i++) {
        uint32_t bit = ((((uint32_t)p[i]) << 1) + (MLKEM_Q / 2)) / MLKEM_Q & 1u;
        m[i / 8] |= (uint8_t)(bit << (i % 8));
    }
}

static void k_pke_keygen(uint8_t *ek, uint8_t *dk_pke, const uint8_t d[32])
{
    uint8_t g_in[33];
    cr_memcpy(g_in, d, 32);
    g_in[32] = MLKEM_K;
    uint8_t g[64];
    crypton_sha3_512(g_in, sizeof(g_in), g);
    const uint8_t *rho = g;
    const uint8_t *sigma = g + 32;

    mlkem_poly a[MLKEM_K][MLKEM_K];
    for (size_t i = 0; i < MLKEM_K; i++) {
        for (size_t j = 0; j < MLKEM_K; j++) {
            poly_sample_ntt(a[i][j], rho, (uint8_t)j, (uint8_t)i);
        }
    }

    mlkem_poly s[MLKEM_K];
    mlkem_poly e[MLKEM_K];
    mlkem_poly t[MLKEM_K];
    for (size_t i = 0; i < MLKEM_K; i++) {
        poly_prf(s[i], sigma, (uint8_t)i);
        poly_prf(e[i], sigma, (uint8_t)(MLKEM_K + i));
        poly_ntt(s[i]);
        poly_ntt(e[i]);
    }

    for (size_t i = 0; i < MLKEM_K; i++) {
        cr_memcpy(t[i], e[i], sizeof(mlkem_poly));
        for (size_t j = 0; j < MLKEM_K; j++) {
            mlkem_poly prod;
            poly_mul_ntt(a[i][j], s[j], prod);
            poly_add(t[i], t[i], prod);
        }
    }

    for (size_t i = 0; i < MLKEM_K; i++) {
        poly_encode12(t[i], ek + 384 * i);
        poly_encode12(s[i], dk_pke + 384 * i);
    }
    cr_memcpy(ek + 384 * MLKEM_K, rho, 32);
    crypton_wipe(s, sizeof(s));
    crypton_wipe(e, sizeof(e));
}

static void k_pke_encrypt(uint8_t *ct, const uint8_t *ek, const uint8_t m[32], const uint8_t r[32])
{
    mlkem_poly t[MLKEM_K];
    for (size_t i = 0; i < MLKEM_K; i++) poly_decode12(t[i], ek + 384 * i);
    const uint8_t *rho = ek + 384 * MLKEM_K;

    mlkem_poly r_hat[MLKEM_K];
    mlkem_poly e1[MLKEM_K];
    for (size_t i = 0; i < MLKEM_K; i++) {
        poly_prf(r_hat[i], r, (uint8_t)i);
        poly_ntt(r_hat[i]);
        poly_prf(e1[i], r, (uint8_t)(MLKEM_K + i));
    }
    mlkem_poly e2;
    poly_prf(e2, r, (uint8_t)(2 * MLKEM_K));

    for (size_t i = 0; i < MLKEM_K; i++) {
        mlkem_poly acc;
        cr_memset(acc, 0, sizeof(acc));
        for (size_t j = 0; j < MLKEM_K; j++) {
            mlkem_poly at;
            poly_sample_ntt(at, rho, (uint8_t)i, (uint8_t)j);
            mlkem_poly prod;
            poly_mul_ntt(at, r_hat[j], prod);
            poly_add(acc, acc, prod);
        }
        poly_invntt(acc);
        mlkem_poly u;
        poly_add(u, acc, e1[i]);
        poly_compress_encode(u, MLKEM_DU, ct + 320 * i);
    }

    mlkem_poly v;
    cr_memset(v, 0, sizeof(v));
    for (size_t i = 0; i < MLKEM_K; i++) {
        mlkem_poly prod;
        poly_mul_ntt(t[i], r_hat[i], prod);
        poly_add(v, v, prod);
    }
    poly_invntt(v);
    poly_add(v, v, e2);
    mlkem_poly msg;
    msg_to_poly(msg, m);
    poly_add(v, v, msg);
    poly_compress_encode(v, MLKEM_DV, ct + 320 * MLKEM_K);
    crypton_wipe(r_hat, sizeof(r_hat));
    crypton_wipe(e1, sizeof(e1));
    crypton_wipe(e2, sizeof(e2));
    crypton_wipe(msg, sizeof(msg));
}

static void k_pke_decrypt(uint8_t m[32], const uint8_t *dk_pke, const uint8_t *ct)
{
    mlkem_poly s[MLKEM_K];
    for (size_t i = 0; i < MLKEM_K; i++) poly_decode12(s[i], dk_pke + 384 * i);
    mlkem_poly v;
    poly_decode_decompress(v, ct + 320 * MLKEM_K, MLKEM_DV);
    mlkem_poly acc;
    cr_memset(acc, 0, sizeof(acc));
    for (size_t i = 0; i < MLKEM_K; i++) {
        mlkem_poly u;
        poly_decode_decompress(u, ct + 320 * i, MLKEM_DU);
        poly_ntt(u);
        mlkem_poly prod;
        poly_mul_ntt(s[i], u, prod);
        poly_add(acc, acc, prod);
    }
    poly_invntt(acc);
    mlkem_poly w;
    poly_sub(w, v, acc);
    poly_to_msg(m, w);
    crypton_wipe(s, sizeof(s));
}

void crypton_mlkem768_keygen_derand(uint8_t *ek, uint8_t *dk, const uint8_t d[32], const uint8_t z[32])
{
    uint8_t dk_pke[MLKEM_PKE_DK_BYTES];
    k_pke_keygen(ek, dk_pke, d);
    cr_memcpy(dk, dk_pke, sizeof(dk_pke));
    cr_memcpy(dk + MLKEM_PKE_DK_BYTES, ek, MLKEM_EK_BYTES);
    crypton_sha3_256(ek, MLKEM_EK_BYTES, dk + MLKEM_PKE_DK_BYTES + MLKEM_EK_BYTES);
    cr_memcpy(dk + MLKEM_PKE_DK_BYTES + MLKEM_EK_BYTES + 32, z, 32);
    crypton_wipe(dk_pke, sizeof(dk_pke));
}

crypton_status crypton_mlkem768_encaps_derand(uint8_t *ct, uint8_t *ss, const uint8_t *ek, const uint8_t m[32])
{
    for (size_t i = 0; i < MLKEM_K; i++) {
        if (!poly_encode_valid(ek + 384 * i)) return CRYPTON_INVALID_KEY_MATERIAL;
    }
    uint8_t h[32];
    crypton_sha3_256(ek, MLKEM_EK_BYTES, h);
    uint8_t g_in[64];
    uint8_t g[64];
    cr_memcpy(g_in, m, 32);
    cr_memcpy(g_in + 32, h, 32);
    crypton_sha3_512(g_in, sizeof(g_in), g);
    cr_memcpy(ss, g, 32);
    k_pke_encrypt(ct, ek, m, g + 32);
    crypton_wipe(g, sizeof(g));
    return CRYPTON_OK;
}

crypton_status crypton_mlkem768_decaps(uint8_t *ss, const uint8_t *dk, const uint8_t *ct)
{
    uint8_t m[32];
    uint8_t h[32];
    uint8_t h_check[32];
    uint8_t g_in[64];
    uint8_t g[64];
    uint8_t ct_check[MLKEM_CT_BYTES];
    crypton_sha3_256(dk + MLKEM_PKE_DK_BYTES, MLKEM_EK_BYTES, h_check);
    cr_memcpy(h, dk + MLKEM_PKE_DK_BYTES + MLKEM_EK_BYTES, 32);
    if (!crypton_ct_eq(h_check, 32, h, 32)) {
        crypton_wipe(h_check, sizeof(h_check));
        crypton_wipe(h, sizeof(h));
        return CRYPTON_INVALID_KEY_MATERIAL;
    }
    crypton_wipe(h_check, sizeof(h_check));
    k_pke_decrypt(m, dk, ct);
    cr_memcpy(g_in, m, 32);
    cr_memcpy(g_in + 32, h, 32);
    crypton_sha3_512(g_in, sizeof(g_in), g);
    k_pke_encrypt(ct_check, dk + MLKEM_PKE_DK_BYTES, m, g + 32);
    uint8_t k_reject[32];
    uint8_t j_in[32 + MLKEM_CT_BYTES];
    cr_memcpy(j_in, dk + MLKEM_PKE_DK_BYTES + MLKEM_EK_BYTES + 32, 32);
    cr_memcpy(j_in + 32, ct, MLKEM_CT_BYTES);
    crypton_shake256(j_in, sizeof(j_in), k_reject, 32);
    uint8_t mask = (uint8_t)(0u - (uint8_t)crypton_ct_eq(ct_check, sizeof(ct_check), ct, MLKEM_CT_BYTES));
    for (size_t i = 0; i < 32; i++) ss[i] = (uint8_t)((g[i] & mask) | (k_reject[i] & (uint8_t)~mask));
    crypton_wipe(k_reject, sizeof(k_reject));
    crypton_wipe(j_in, sizeof(j_in));
    crypton_wipe(h, sizeof(h));
    crypton_wipe(g_in, sizeof(g_in));
    crypton_wipe(ct_check, sizeof(ct_check));
    crypton_wipe(m, sizeof(m));
    crypton_wipe(g, sizeof(g));
    return CRYPTON_OK;
}
