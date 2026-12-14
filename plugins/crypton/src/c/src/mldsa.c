#include "crypton.h"

#define MLDSA_Q 8380417
#define MLDSA_N 256
#define MLDSA_D 13
#define MLDSA_K 6
#define MLDSA_L 5
#define MLDSA_ETA 4
#define MLDSA_TAU 49
#define MLDSA_BETA 196
#define MLDSA_GAMMA1 (1 << 19)
#define MLDSA_GAMMA2 ((MLDSA_Q - 1) / 32)
#define MLDSA_OMEGA 55

typedef int32_t mldsa_poly[MLDSA_N];

static const int32_t MLDSA_ZETAS[256] = {
    1, 4808194, 3765607, 3761513, 5178923, 5496691, 5234739, 5178987,
    7778734, 3542485, 2682288, 2129892, 3764867, 7375178, 557458, 7159240,
    5010068, 4317364, 2663378, 6705802, 4855975, 7946292, 676590, 7044481,
    5152541, 1714295, 2453983, 1460718, 7737789, 4795319, 2815639, 2283733,
    3602218, 3182878, 2740543, 4793971, 5269599, 2101410, 3704823, 1159875,
    394148, 928749, 1095468, 4874037, 2071829, 4361428, 3241972, 2156050,
    3415069, 1759347, 7562881, 4805951, 3756790, 6444618, 6663429, 4430364,
    5483103, 3192354, 556856, 3870317, 2917338, 1853806, 3345963, 1858416,
    3073009, 1277625, 5744944, 3852015, 4183372, 5157610, 5258977, 8106357,
    2508980, 2028118, 1937570, 4564692, 2811291, 5396636, 7270901, 4158088,
    1528066, 482649, 1148858, 5418153, 7814814, 169688, 2462444, 5046034,
    4213992, 4892034, 1987814, 5183169, 1736313, 235407, 5130263, 3258457,
    5801164, 1787943, 5989328, 6125690, 3482206, 4197502, 7080401, 6018354,
    7062739, 2461387, 3035980, 621164, 3901472, 7153756, 2925816, 3374250,
    1356448, 5604662, 2683270, 5601629, 4912752, 2312838, 7727142, 7921254,
    348812, 8052569, 1011223, 6026202, 4561790, 6458164, 6143691, 1744507,
    1753, 6444997, 5720892, 6924527, 2660408, 6600190, 8321269, 2772600,
    1182243, 87208, 636927, 4415111, 4423672, 6084020, 5095502, 4663471,
    8352605, 822541, 1009365, 5926272, 6400920, 1596822, 4423473, 4620952,
    6695264, 4969849, 2678278, 4611469, 4829411, 635956, 8129971, 5925040,
    4234153, 6607829, 2192938, 6653329, 2387513, 4768667, 8111961, 5199961,
    3747250, 2296099, 1239911, 4541938, 3195676, 2642980, 1254190, 8368000,
    2998219, 141835, 8291116, 2513018, 7025525, 613238, 7070156, 6161950,
    7921677, 6458423, 4040196, 4908348, 2039144, 6500539, 7561656, 6201452,
    6757063, 2105286, 6006015, 6346610, 586241, 7200804, 527981, 5637006,
    6903432, 1994046, 2491325, 6987258, 507927, 7192532, 7655613, 6545891,
    5346675, 8041997, 2647994, 3009748, 5767564, 4148469, 749577, 4357667,
    3980599, 2569011, 6764887, 1723229, 1665318, 2028038, 1163598, 5011144,
    3994671, 8368538, 7009900, 3020393, 3363542, 214880, 545376, 7609976,
    3105558, 7277073, 508145, 7826699, 860144, 3430436, 140244, 6866265,
    6195333, 3123762, 2358373, 6187330, 5365997, 6663603, 2926054, 7987710,
    8077412, 3531229, 4405932, 4606686, 1900052, 7598542, 1054478, 7648983,
};

static int32_t mldsa_mod_q(int64_t x)
{
    int64_t r = x % MLDSA_Q;
    if (r < 0) r += MLDSA_Q;
    return (int32_t)r;
}

static int32_t mldsa_centered(int32_t x)
{
    int32_t v = x < 0 ? x + MLDSA_Q : x;
    if (v > MLDSA_Q / 2) v -= MLDSA_Q;
    return v;
}

static int32_t mldsa_norm_inf(const mldsa_poly p)
{
    int32_t m = 0;
    for (size_t i = 0; i < MLDSA_N; i++) {
        int32_t v = mldsa_centered(p[i]);
        if (v < 0) v = -v;
        if (v > m) m = v;
    }
    return m;
}

static void mldsa_ntt(mldsa_poly a)
{
    size_t k = 0;
    for (size_t len = 128; len >= 1; len >>= 1) {
        for (size_t start = 0; start < MLDSA_N; start += 2 * len) {
            k++;
            int64_t zeta = MLDSA_ZETAS[k];
            for (size_t j = start; j < start + len; j++) {
                int32_t t = mldsa_mod_q(zeta * a[j + len]);
                a[j + len] = mldsa_mod_q((int64_t)a[j] - t);
                a[j] = mldsa_mod_q((int64_t)a[j] + t);
            }
        }
    }
}

static void mldsa_invntt(mldsa_poly a)
{
    size_t k = 256;
    for (size_t len = 1; len < MLDSA_N; len <<= 1) {
        for (size_t start = 0; start < MLDSA_N; start += 2 * len) {
            k--;
            int32_t zeta = mldsa_mod_q(-(int64_t)MLDSA_ZETAS[k]);
            for (size_t j = start; j < start + len; j++) {
                int32_t t = a[j];
                a[j] = mldsa_mod_q((int64_t)t + a[j + len]);
                a[j + len] = mldsa_mod_q((int64_t)zeta * mldsa_mod_q((int64_t)t - a[j + len]));
            }
        }
    }
    for (size_t i = 0; i < MLDSA_N; i++) a[i] = mldsa_mod_q((int64_t)a[i] * 8347681);
}

static void mldsa_poly_pointwise(mldsa_poly out, const mldsa_poly a, const mldsa_poly b)
{
    for (size_t i = 0; i < MLDSA_N; i++) out[i] = mldsa_mod_q((int64_t)a[i] * b[i]);
}

static void mldsa_poly_add(mldsa_poly out, const mldsa_poly a, const mldsa_poly b)
{
    for (size_t i = 0; i < MLDSA_N; i++) out[i] = mldsa_mod_q((int64_t)a[i] + b[i]);
}

static void mldsa_poly_sub(mldsa_poly out, const mldsa_poly a, const mldsa_poly b)
{
    for (size_t i = 0; i < MLDSA_N; i++) out[i] = mldsa_mod_q((int64_t)a[i] - b[i]);
}

static void mldsa_rej_ntt_poly(mldsa_poly r, const uint8_t seed[32], uint8_t x, uint8_t y)
{
    uint8_t input[34];
    cr_memcpy(input, seed, 32);
    input[32] = x;
    input[33] = y;
    crypton_keccak st;
    crypton_keccak_init(&st, 168);
    crypton_keccak_absorb(&st, input, sizeof(input));
    crypton_keccak_pad(&st, 0x1f);
    size_t filled = 0;
    uint8_t block[168];
    while (filled < MLDSA_N) {
        crypton_keccak_squeeze(&st, block, sizeof(block));
        for (size_t i = 0; i + 3 <= sizeof(block) && filled < MLDSA_N; i += 3) {
            int32_t t = ((int32_t)block[i]
                | ((int32_t)block[i + 1] << 8)
                | ((int32_t)block[i + 2] << 16)) & 0x7fffff;
            if (t < MLDSA_Q) r[filled++] = t;
        }
    }
}

static void mldsa_rej_eta_poly(mldsa_poly r, const uint8_t seed[64], uint16_t nonce)
{
    uint8_t input[66];
    cr_memcpy(input, seed, 64);
    input[64] = (uint8_t)(nonce & 0xff);
    input[65] = (uint8_t)(nonce >> 8);
    crypton_keccak st;
    crypton_keccak_init(&st, 136);
    crypton_keccak_absorb(&st, input, sizeof(input));
    crypton_keccak_pad(&st, 0x1f);
    size_t filled = 0;
    uint8_t block[136];
    while (filled < MLDSA_N) {
        crypton_keccak_squeeze(&st, block, sizeof(block));
        for (size_t i = 0; i < sizeof(block); i++) {
            int32_t lo = block[i] & 0x0f;
            int32_t hi = block[i] >> 4;
            if (lo < 9) {
                r[filled++] = mldsa_mod_q(MLDSA_ETA - lo);
                if (filled == MLDSA_N) break;
            }
            if (hi < 9) {
                r[filled++] = mldsa_mod_q(MLDSA_ETA - hi);
                if (filled == MLDSA_N) break;
            }
        }
    }
}

static void mldsa_expand_mask_poly(mldsa_poly r, const uint8_t seed[64], uint16_t nonce)
{
    uint8_t input[66];
    cr_memcpy(input, seed, 64);
    input[64] = (uint8_t)(nonce & 0xff);
    input[65] = (uint8_t)(nonce >> 8);
    uint8_t out[640];
    crypton_shake256(input, sizeof(input), out, sizeof(out));
    for (size_t j = 0; j < MLDSA_N / 2; j++) {
        uint32_t b0 = out[5 * j];
        uint32_t b1 = out[5 * j + 1];
        uint32_t b2 = out[5 * j + 2];
        uint32_t b3 = out[5 * j + 3];
        uint32_t b4 = out[5 * j + 4];
        uint32_t t0 = (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) & 0xfffff;
        uint32_t t1 = ((b2 >> 4) | (b3 << 4) | (b4 << 12)) & 0xfffff;
        r[2 * j] = mldsa_mod_q((int64_t)MLDSA_GAMMA1 - (int32_t)t0);
        r[2 * j + 1] = mldsa_mod_q((int64_t)MLDSA_GAMMA1 - (int32_t)t1);
    }
}

static void mldsa_sample_in_ball(mldsa_poly r, const uint8_t seed[48])
{
    crypton_keccak st;
    crypton_keccak_init(&st, 136);
    crypton_keccak_absorb(&st, seed, 48);
    crypton_keccak_pad(&st, 0x1f);
    uint8_t signs_bytes[8];
    crypton_keccak_squeeze(&st, signs_bytes, sizeof(signs_bytes));
    uint64_t signs = 0;
    for (size_t i = 0; i < 8; i++) signs |= (uint64_t)signs_bytes[i] << (8 * i);
    int32_t c[MLDSA_N];
    cr_memset(c, 0, sizeof(c));
    for (size_t i = MLDSA_N - MLDSA_TAU; i < MLDSA_N; i++) {
        size_t j;
        do {
            uint8_t b;
            crypton_keccak_squeeze(&st, &b, 1);
            j = b;
        } while (j > i);
        c[i] = c[j];
        c[j] = (signs & 1) ? -1 : 1;
        signs >>= 1;
    }
    for (size_t i = 0; i < MLDSA_N; i++) r[i] = mldsa_mod_q(c[i]);
}

static int32_t mldsa_power2round(int32_t *a0, int32_t a)
{
    int32_t a1 = (a + (1 << (MLDSA_D - 1)) - 1) >> MLDSA_D;
    *a0 = a - (a1 << MLDSA_D);
    return a1;
}

static int32_t mldsa_decompose(int32_t *a0, int32_t a)
{
    int32_t rp = a;
    int32_t r0 = rp % (2 * MLDSA_GAMMA2);
    if (r0 > MLDSA_GAMMA2) r0 -= 2 * MLDSA_GAMMA2;
    int32_t r1;
    if (rp - r0 == MLDSA_Q - 1) {
        r1 = 0;
        r0 -= 1;
    } else {
        r1 = (rp - r0) / (2 * MLDSA_GAMMA2);
    }
    *a0 = r0;
    return r1;
}

static int32_t mldsa_high_bits(int32_t a)
{
    int32_t a0;
    return mldsa_decompose(&a0, a);
}

static int32_t mldsa_use_hint(int32_t a, int32_t hint)
{
    int32_t a0;
    int32_t a1 = mldsa_decompose(&a0, a);
    if (hint == 0) return a1;
    if (a0 > 0) return (a1 + 1) % 16;
    return (a1 - 1 + 16) % 16;
}

static void mldsa_pack_bits(uint8_t *out, const uint32_t *values, size_t count, size_t bits)
{
    size_t bit = 0;
    for (size_t i = 0; i < count; i++) {
        uint32_t v = values[i];
        for (size_t b = 0; b < bits; b++) {
            if ((v >> b) & 1u) out[(bit + b) / 8] |= (uint8_t)(1u << ((bit + b) % 8));
        }
        bit += bits;
    }
}

static void mldsa_unpack_bits(uint32_t *values, size_t count, const uint8_t *input, size_t bits)
{
    size_t bit = 0;
    for (size_t i = 0; i < count; i++) {
        uint32_t x = 0;
        for (size_t b = 0; b < bits; b++) {
            if ((input[(bit + b) / 8] >> ((bit + b) % 8)) & 1u) x |= 1u << b;
        }
        values[i] = x;
        bit += bits;
    }
}

static void mldsa_pack_pk(uint8_t *out, const uint8_t rho[32], const mldsa_poly t1[MLDSA_K])
{
    cr_memset(out, 0, CRYPTON_MLDSA65_PK_BYTES);
    cr_memcpy(out, rho, 32);
    uint32_t values[MLDSA_N];
    for (size_t i = 0; i < MLDSA_K; i++) {
        for (size_t j = 0; j < MLDSA_N; j++) values[j] = (uint32_t)t1[i][j];
        mldsa_pack_bits(out + 32 + 320 * i, values, MLDSA_N, 10);
    }
}

static void mldsa_unpack_pk(const uint8_t *pk, uint8_t rho[32], mldsa_poly t1[MLDSA_K])
{
    cr_memcpy(rho, pk, 32);
    uint32_t values[MLDSA_N];
    for (size_t i = 0; i < MLDSA_K; i++) {
        mldsa_unpack_bits(values, MLDSA_N, pk + 32 + 320 * i, 10);
        for (size_t j = 0; j < MLDSA_N; j++) t1[i][j] = (int32_t)values[j];
    }
}

static void mldsa_pack_sk(uint8_t *out, const uint8_t rho[32], const uint8_t key[32], const uint8_t tr[64],
    const mldsa_poly s1[MLDSA_L], const mldsa_poly s2[MLDSA_K], const mldsa_poly t0[MLDSA_K])
{
    cr_memset(out, 0, CRYPTON_MLDSA65_SK_BYTES);
    cr_memcpy(out, rho, 32);
    cr_memcpy(out + 32, key, 32);
    cr_memcpy(out + 64, tr, 64);
    size_t off = 128;
    uint32_t values[MLDSA_N];
    for (size_t i = 0; i < MLDSA_L; i++) {
        for (size_t j = 0; j < MLDSA_N; j++) values[j] = (uint32_t)(MLDSA_ETA - mldsa_centered(s1[i][j]));
        mldsa_pack_bits(out + off, values, MLDSA_N, 4);
        off += 128;
    }
    for (size_t i = 0; i < MLDSA_K; i++) {
        for (size_t j = 0; j < MLDSA_N; j++) values[j] = (uint32_t)(MLDSA_ETA - mldsa_centered(s2[i][j]));
        mldsa_pack_bits(out + off, values, MLDSA_N, 4);
        off += 128;
    }
    for (size_t i = 0; i < MLDSA_K; i++) {
        for (size_t j = 0; j < MLDSA_N; j++) values[j] = (uint32_t)mldsa_mod_q((1 << (MLDSA_D - 1)) - (int64_t)t0[i][j]);
        mldsa_pack_bits(out + off, values, MLDSA_N, 13);
        off += 416;
    }
}

static void mldsa_unpack_sk(const uint8_t *sk, uint8_t rho[32], uint8_t key[32], uint8_t tr[64],
    mldsa_poly s1[MLDSA_L], mldsa_poly s2[MLDSA_K], mldsa_poly t0[MLDSA_K])
{
    cr_memcpy(rho, sk, 32);
    cr_memcpy(key, sk + 32, 32);
    cr_memcpy(tr, sk + 64, 64);
    size_t off = 128;
    uint32_t values[MLDSA_N];
    for (size_t i = 0; i < MLDSA_L; i++) {
        mldsa_unpack_bits(values, MLDSA_N, sk + off, 4);
        for (size_t j = 0; j < MLDSA_N; j++) s1[i][j] = mldsa_mod_q(MLDSA_ETA - (int64_t)values[j]);
        off += 128;
    }
    for (size_t i = 0; i < MLDSA_K; i++) {
        mldsa_unpack_bits(values, MLDSA_N, sk + off, 4);
        for (size_t j = 0; j < MLDSA_N; j++) s2[i][j] = mldsa_mod_q(MLDSA_ETA - (int64_t)values[j]);
        off += 128;
    }
    for (size_t i = 0; i < MLDSA_K; i++) {
        mldsa_unpack_bits(values, MLDSA_N, sk + off, 13);
        for (size_t j = 0; j < MLDSA_N; j++) t0[i][j] = mldsa_mod_q((1 << (MLDSA_D - 1)) - (int64_t)values[j]);
        off += 416;
    }
}

static void mldsa_pack_w1(uint8_t *out, const mldsa_poly w1[MLDSA_K])
{
    cr_memset(out, 0, 768);
    uint32_t values[MLDSA_N];
    for (size_t i = 0; i < MLDSA_K; i++) {
        for (size_t j = 0; j < MLDSA_N; j++) values[j] = (uint32_t)w1[i][j];
        mldsa_pack_bits(out + 128 * i, values, MLDSA_N, 4);
    }
}

static void mldsa_pack_sig(uint8_t *sig, const uint8_t c_tilde[48], const mldsa_poly z[MLDSA_L], const mldsa_poly h[MLDSA_K])
{
    cr_memset(sig, 0, CRYPTON_MLDSA65_SIG_BYTES);
    cr_memcpy(sig, c_tilde, 48);
    size_t off = 48;
    uint32_t values[MLDSA_N];
    for (size_t i = 0; i < MLDSA_L; i++) {
        for (size_t j = 0; j < MLDSA_N; j++) values[j] = (uint32_t)mldsa_mod_q(MLDSA_GAMMA1 - (int64_t)z[i][j]);
        mldsa_pack_bits(sig + off, values, MLDSA_N, 20);
        off += 640;
    }
    size_t hint_off = off;
    size_t count = 0;
    for (size_t i = 0; i < MLDSA_K; i++) {
        for (size_t j = 0; j < MLDSA_N; j++) {
            if (h[i][j] != 0) sig[hint_off + count++] = (uint8_t)j;
        }
        sig[hint_off + MLDSA_OMEGA + i] = (uint8_t)count;
    }
}

static bool mldsa_unpack_sig(const uint8_t *sig, uint8_t c_tilde[48], mldsa_poly z[MLDSA_L], mldsa_poly h[MLDSA_K])
{
    cr_memcpy(c_tilde, sig, 48);
    size_t off = 48;
    uint32_t values[MLDSA_N];
    for (size_t i = 0; i < MLDSA_L; i++) {
        mldsa_unpack_bits(values, MLDSA_N, sig + off, 20);
        for (size_t j = 0; j < MLDSA_N; j++) z[i][j] = mldsa_mod_q(MLDSA_GAMMA1 - (int64_t)values[j]);
        off += 640;
    }
    size_t hint_off = off;
    size_t k = 0;
    for (size_t i = 0; i < MLDSA_K; i++) {
        cr_memset(h[i], 0, sizeof(mldsa_poly));
        size_t end = sig[hint_off + MLDSA_OMEGA + i];
        if (end < k || end > MLDSA_OMEGA) return false;
        for (size_t j = k; j < end; j++) {
            size_t pos = sig[hint_off + j];
            if (j > k && pos <= (size_t)sig[hint_off + j - 1]) return false;
            h[i][pos] = 1;
        }
        k = end;
    }
    return true;
}

static void mldsa_expand_a(mldsa_poly a[MLDSA_K][MLDSA_L], const uint8_t rho[32])
{
    for (size_t i = 0; i < MLDSA_K; i++) {
        for (size_t j = 0; j < MLDSA_L; j++) {
            mldsa_rej_ntt_poly(a[i][j], rho, (uint8_t)j, (uint8_t)i);
        }
    }
}

static void mldsa_mu_from_message(uint8_t mu[64], const uint8_t tr_or_pk_hash[64], const uint8_t *msg, size_t msg_len)
{
    crypton_keccak st;
    crypton_keccak_init(&st, 136);
    crypton_keccak_absorb(&st, tr_or_pk_hash, 64);
    uint8_t pre[2] = {0, 0};
    crypton_keccak_absorb(&st, pre, sizeof(pre));
    crypton_keccak_absorb(&st, msg, msg_len);
    crypton_keccak_pad(&st, 0x1f);
    crypton_keccak_squeeze(&st, mu, 64);
}

void crypton_mldsa65_keygen_from_seed(uint8_t *pk, uint8_t *sk, const uint8_t xi[32])
{
    uint8_t input[34];
    cr_memcpy(input, xi, 32);
    input[32] = MLDSA_K;
    input[33] = MLDSA_L;
    uint8_t expanded[128];
    crypton_shake256(input, sizeof(input), expanded, sizeof(expanded));
    uint8_t rho[32];
    uint8_t rho_prime[64];
    uint8_t key[32];
    cr_memcpy(rho, expanded, 32);
    cr_memcpy(rho_prime, expanded + 32, 64);
    cr_memcpy(key, expanded + 96, 32);

    mldsa_poly a[MLDSA_K][MLDSA_L];
    mldsa_expand_a(a, rho);
    mldsa_poly s1[MLDSA_L];
    mldsa_poly s2[MLDSA_K];
    for (size_t i = 0; i < MLDSA_L; i++) mldsa_rej_eta_poly(s1[i], rho_prime, (uint16_t)i);
    for (size_t i = 0; i < MLDSA_K; i++) mldsa_rej_eta_poly(s2[i], rho_prime, (uint16_t)(MLDSA_L + i));

    mldsa_poly s1_hat[MLDSA_L];
    for (size_t i = 0; i < MLDSA_L; i++) {
        cr_memcpy(s1_hat[i], s1[i], sizeof(mldsa_poly));
        mldsa_ntt(s1_hat[i]);
    }

    mldsa_poly t[MLDSA_K];
    for (size_t i = 0; i < MLDSA_K; i++) {
        mldsa_poly acc;
        cr_memset(acc, 0, sizeof(acc));
        for (size_t j = 0; j < MLDSA_L; j++) {
            mldsa_poly prod;
            mldsa_poly_pointwise(prod, a[i][j], s1_hat[j]);
            mldsa_poly_add(acc, acc, prod);
        }
        mldsa_invntt(acc);
        mldsa_poly_add(t[i], acc, s2[i]);
    }

    mldsa_poly t1[MLDSA_K];
    mldsa_poly t0[MLDSA_K];
    for (size_t i = 0; i < MLDSA_K; i++) {
        for (size_t j = 0; j < MLDSA_N; j++) {
            int32_t lo;
            t1[i][j] = mldsa_power2round(&lo, t[i][j]);
            t0[i][j] = mldsa_mod_q(lo);
        }
    }

    mldsa_pack_pk(pk, rho, t1);
    uint8_t tr[64];
    crypton_shake256(pk, CRYPTON_MLDSA65_PK_BYTES, tr, sizeof(tr));
    mldsa_pack_sk(sk, rho, key, tr, s1, s2, t0);

    crypton_wipe(s1, sizeof(s1));
    crypton_wipe(s2, sizeof(s2));
    crypton_wipe(t0, sizeof(t0));
    crypton_wipe(s1_hat, sizeof(s1_hat));
    crypton_wipe(rho_prime, sizeof(rho_prime));
    crypton_wipe(key, sizeof(key));
    crypton_wipe(expanded, sizeof(expanded));
    crypton_wipe(t, sizeof(t));
}

void crypton_mldsa65_sign_rnd(uint8_t *sig, const uint8_t *sk, const uint8_t *msg, size_t msg_len, const uint8_t rnd[32])
{
    uint8_t rho[32];
    uint8_t key[32];
    uint8_t tr[64];
    mldsa_poly s1[MLDSA_L];
    mldsa_poly s2[MLDSA_K];
    mldsa_poly t0[MLDSA_K];
    mldsa_unpack_sk(sk, rho, key, tr, s1, s2, t0);

    mldsa_poly a[MLDSA_K][MLDSA_L];
    mldsa_expand_a(a, rho);

    mldsa_poly s1_hat[MLDSA_L];
    mldsa_poly s2_hat[MLDSA_K];
    mldsa_poly t0_hat[MLDSA_K];
    for (size_t i = 0; i < MLDSA_L; i++) {
        cr_memcpy(s1_hat[i], s1[i], sizeof(mldsa_poly));
        mldsa_ntt(s1_hat[i]);
    }
    for (size_t i = 0; i < MLDSA_K; i++) {
        cr_memcpy(s2_hat[i], s2[i], sizeof(mldsa_poly));
        mldsa_ntt(s2_hat[i]);
        cr_memcpy(t0_hat[i], t0[i], sizeof(mldsa_poly));
        mldsa_ntt(t0_hat[i]);
    }

    uint8_t mu[64];
    mldsa_mu_from_message(mu, tr, msg, msg_len);

    uint8_t rho_input[128];
    cr_memcpy(rho_input, key, 32);
    cr_memcpy(rho_input + 32, rnd, 32);
    cr_memcpy(rho_input + 64, mu, 64);
    uint8_t rho_pp[64];
    crypton_shake256(rho_input, sizeof(rho_input), rho_pp, sizeof(rho_pp));

    uint16_t kappa = 0;
    for (;;) {
        mldsa_poly y[MLDSA_L];
        mldsa_poly y_hat[MLDSA_L];
        for (size_t i = 0; i < MLDSA_L; i++) mldsa_expand_mask_poly(y[i], rho_pp, (uint16_t)(kappa + i));
        kappa = (uint16_t)(kappa + MLDSA_L);
        for (size_t i = 0; i < MLDSA_L; i++) {
            cr_memcpy(y_hat[i], y[i], sizeof(mldsa_poly));
            mldsa_ntt(y_hat[i]);
        }

        mldsa_poly w[MLDSA_K];
        for (size_t i = 0; i < MLDSA_K; i++) {
            mldsa_poly acc;
            cr_memset(acc, 0, sizeof(acc));
            for (size_t j = 0; j < MLDSA_L; j++) {
                mldsa_poly prod;
                mldsa_poly_pointwise(prod, a[i][j], y_hat[j]);
                mldsa_poly_add(acc, acc, prod);
            }
            mldsa_invntt(acc);
            cr_memcpy(w[i], acc, sizeof(mldsa_poly));
        }

        mldsa_poly w1[MLDSA_K];
        for (size_t i = 0; i < MLDSA_K; i++) {
            for (size_t j = 0; j < MLDSA_N; j++) w1[i][j] = mldsa_high_bits(w[i][j]);
        }
        uint8_t w1_packed[768];
        mldsa_pack_w1(w1_packed, w1);
        uint8_t c_input[64 + 768];
        cr_memcpy(c_input, mu, 64);
        cr_memcpy(c_input + 64, w1_packed, 768);
        uint8_t c_tilde[48];
        crypton_shake256(c_input, sizeof(c_input), c_tilde, sizeof(c_tilde));

        mldsa_poly c;
        mldsa_poly c_hat;
        mldsa_sample_in_ball(c, c_tilde);
        cr_memcpy(c_hat, c, sizeof(mldsa_poly));
        mldsa_ntt(c_hat);

        bool reject = false;
        mldsa_poly z[MLDSA_L];
        for (size_t i = 0; i < MLDSA_L; i++) {
            mldsa_poly prod;
            mldsa_poly_pointwise(prod, c_hat, s1_hat[i]);
            mldsa_invntt(prod);
            mldsa_poly_add(z[i], y[i], prod);
            if (mldsa_norm_inf(z[i]) >= MLDSA_GAMMA1 - MLDSA_BETA) reject = true;
        }
        if (reject) {
            crypton_wipe(y, sizeof(y));
            crypton_wipe(y_hat, sizeof(y_hat));
            crypton_wipe(w, sizeof(w));
            continue;
        }

        mldsa_poly w0[MLDSA_K];
        mldsa_poly ct0[MLDSA_K];
        for (size_t i = 0; i < MLDSA_K; i++) {
            mldsa_poly prod;
            mldsa_poly_pointwise(prod, c_hat, s2_hat[i]);
            mldsa_invntt(prod);
            for (size_t j = 0; j < MLDSA_N; j++) {
                int32_t low;
                mldsa_decompose(&low, w[i][j]);
                w0[i][j] = low - mldsa_centered(prod[j]);
            }
            if (mldsa_norm_inf(w0[i]) >= MLDSA_GAMMA2 - MLDSA_BETA) reject = true;
            mldsa_poly_pointwise(ct0[i], c_hat, t0_hat[i]);
            mldsa_invntt(ct0[i]);
            if (mldsa_norm_inf(ct0[i]) >= MLDSA_GAMMA2) reject = true;
        }
        if (reject) {
            crypton_wipe(y, sizeof(y));
            crypton_wipe(y_hat, sizeof(y_hat));
            crypton_wipe(w, sizeof(w));
            crypton_wipe(w0, sizeof(w0));
            crypton_wipe(ct0, sizeof(ct0));
            continue;
        }

        mldsa_poly h[MLDSA_K];
        size_t hint_count = 0;
        for (size_t i = 0; i < MLDSA_K; i++) {
            for (size_t j = 0; j < MLDSA_N; j++) {
                int32_t a0 = w0[i][j] + mldsa_centered(ct0[i][j]);
                int32_t a1 = mldsa_high_bits(w[i][j]);
                int32_t hint = (a0 > MLDSA_GAMMA2 || a0 < -MLDSA_GAMMA2
                    || (a0 == -MLDSA_GAMMA2 && a1 != 0)) ? 1 : 0;
                h[i][j] = hint;
                hint_count += (size_t)hint;
            }
        }
        if (hint_count > MLDSA_OMEGA) {
            crypton_wipe(y, sizeof(y));
            crypton_wipe(y_hat, sizeof(y_hat));
            crypton_wipe(w, sizeof(w));
            crypton_wipe(w0, sizeof(w0));
            crypton_wipe(ct0, sizeof(ct0));
            continue;
        }

        mldsa_pack_sig(sig, c_tilde, z, h);
        crypton_wipe(mu, sizeof(mu));
        crypton_wipe(rho_pp, sizeof(rho_pp));
        crypton_wipe(rho_input, sizeof(rho_input));
        crypton_wipe(y, sizeof(y));
        crypton_wipe(y_hat, sizeof(y_hat));
        crypton_wipe(w, sizeof(w));
        crypton_wipe(w0, sizeof(w0));
        crypton_wipe(ct0, sizeof(ct0));
        crypton_wipe(s1, sizeof(s1));
        crypton_wipe(s2, sizeof(s2));
        crypton_wipe(t0, sizeof(t0));
        crypton_wipe(s1_hat, sizeof(s1_hat));
        crypton_wipe(s2_hat, sizeof(s2_hat));
        crypton_wipe(t0_hat, sizeof(t0_hat));
        crypton_wipe(key, sizeof(key));
        return;
    }
}

void crypton_mldsa65_sign(uint8_t *sig, const uint8_t *sk, const uint8_t *msg, size_t msg_len)
{
    uint8_t rnd[32];
    cr_memset(rnd, 0, sizeof(rnd));
    crypton_mldsa65_sign_rnd(sig, sk, msg, msg_len, rnd);
}

bool crypton_mldsa65_verify(const uint8_t *pk, const uint8_t *msg, size_t msg_len, const uint8_t *sig)
{
    uint8_t rho[32];
    mldsa_poly t1[MLDSA_K];
    mldsa_unpack_pk(pk, rho, t1);

    uint8_t c_tilde[48];
    mldsa_poly z[MLDSA_L];
    mldsa_poly h[MLDSA_K];
    if (!mldsa_unpack_sig(sig, c_tilde, z, h)) return false;
    for (size_t i = 0; i < MLDSA_L; i++) {
        if (mldsa_norm_inf(z[i]) >= MLDSA_GAMMA1 - MLDSA_BETA) return false;
    }

    uint8_t pk_hash[64];
    crypton_shake256(pk, CRYPTON_MLDSA65_PK_BYTES, pk_hash, sizeof(pk_hash));
    uint8_t mu[64];
    mldsa_mu_from_message(mu, pk_hash, msg, msg_len);

    mldsa_poly c;
    mldsa_poly c_hat;
    mldsa_sample_in_ball(c, c_tilde);
    cr_memcpy(c_hat, c, sizeof(mldsa_poly));
    mldsa_ntt(c_hat);

    mldsa_poly a[MLDSA_K][MLDSA_L];
    mldsa_expand_a(a, rho);

    mldsa_poly z_hat[MLDSA_L];
    for (size_t i = 0; i < MLDSA_L; i++) {
        cr_memcpy(z_hat[i], z[i], sizeof(mldsa_poly));
        mldsa_ntt(z_hat[i]);
    }

    mldsa_poly w1[MLDSA_K];
    for (size_t i = 0; i < MLDSA_K; i++) {
        mldsa_poly acc;
        cr_memset(acc, 0, sizeof(acc));
        for (size_t j = 0; j < MLDSA_L; j++) {
            mldsa_poly prod;
            mldsa_poly_pointwise(prod, a[i][j], z_hat[j]);
            mldsa_poly_add(acc, acc, prod);
        }
        mldsa_invntt(acc);
        mldsa_poly t1_hat;
        cr_memcpy(t1_hat, t1[i], sizeof(mldsa_poly));
        mldsa_ntt(t1_hat);
        mldsa_poly prod;
        mldsa_poly_pointwise(prod, c_hat, t1_hat);
        mldsa_invntt(prod);
        for (size_t j = 0; j < MLDSA_N; j++) prod[j] = mldsa_mod_q((int64_t)prod[j] * (1 << MLDSA_D));
        mldsa_poly w;
        mldsa_poly_sub(w, acc, prod);
        for (size_t j = 0; j < MLDSA_N; j++) w1[i][j] = mldsa_use_hint(w[j], h[i][j]);
    }

    uint8_t w1_packed[768];
    mldsa_pack_w1(w1_packed, w1);
    uint8_t c_input[64 + 768];
    cr_memcpy(c_input, mu, 64);
    cr_memcpy(c_input + 64, w1_packed, 768);
    uint8_t check[48];
    crypton_shake256(c_input, sizeof(c_input), check, sizeof(check));
    return crypton_ct_eq(check, sizeof(check), c_tilde, sizeof(c_tilde));
}
