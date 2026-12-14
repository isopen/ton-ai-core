#include "crypton.h"

#ifdef __wasm__

#define CR_DATA_CAP ((uint32_t)1 << 20)

static uint8_t cr_block[12 + CR_DATA_CAP];
static uint32_t cr_last_len;

static void cr_clear_result(void)
{
    crypton_wipe(cr_block, 12 + (size_t)cr_last_len);
    cr_last_len = 0;
}

static void cr_store(crypton_status st, const uint8_t *src, size_t len)
{
    cr_clear_result();
    uint32_t flen = (uint32_t)len;
    if (st == CRYPTON_OK && flen > CR_DATA_CAP) st = CRYPTON_OUTPUT_TOO_LARGE;
    cr_block[0] = (uint8_t)(st & 0xffu);
    cr_block[1] = 0;
    cr_block[2] = 0;
    cr_block[3] = 0;
    cr_block[4] = (uint8_t)(flen & 0xffu);
    cr_block[5] = (uint8_t)((flen >> 8) & 0xffu);
    cr_block[6] = (uint8_t)((flen >> 16) & 0xffu);
    cr_block[7] = (uint8_t)((flen >> 24) & 0xffu);
    cr_block[8] = (uint8_t)(CR_DATA_CAP & 0xffu);
    cr_block[9] = (uint8_t)((CR_DATA_CAP >> 8) & 0xffu);
    cr_block[10] = (uint8_t)((CR_DATA_CAP >> 16) & 0xffu);
    cr_block[11] = (uint8_t)((CR_DATA_CAP >> 24) & 0xffu);
    if (st == CRYPTON_OK) {
        cr_memcpy(cr_block + 12, src, len);
        cr_last_len = flen;
        return;
    }
    cr_block[4] = 0;
    cr_block[5] = 0;
    cr_block[6] = 0;
    cr_block[7] = 0;
}

static bool cr_range_ok(uint32_t ptr, size_t len)
{
    if (len == 0) return true;
    if (ptr == 0) return false;
    size_t limit = (size_t)__builtin_wasm_memory_size(0) << 16;
    return (size_t)ptr <= limit && len <= limit - (size_t)ptr;
}

#define CR_REQUIRE(cond) do { \
    if (!(cond)) { \
        cr_store(CRYPTON_INVALID_POINTER, 0, 0); \
        return (uint32_t)(uintptr_t)cr_block; \
    } \
} while (0)

#define CR_REQUIRE_VERIFY(cond) do { \
    if (!(cond)) return 2; \
} while (0)

__attribute__((export_name("crw_alloc"))) void *crw_alloc(uint32_t n)
{
    return cr_alloc((size_t)n);
}

__attribute__((export_name("crw_free"))) void crw_free(void *ptr, uint32_t n)
{
    if (!cr_range_ok((uint32_t)(uintptr_t)ptr, (size_t)n)) return;
    crypton_wipe(ptr, (size_t)n);
    cr_free(ptr, (size_t)n);
}

__attribute__((export_name("crw_result_ptr"))) uint32_t crw_result_ptr(void)
{
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_result_clear"))) void crw_result_clear(void)
{
    cr_clear_result();
}

__attribute__((export_name("crw_kat"))) int32_t crw_kat(void)
{
    return (int32_t)crypton_run_kat();
}

__attribute__((export_name("crw_get_random_bytes"))) uint32_t crw_get_random_bytes(uint32_t len)
{
    crypton_buf out;
    crypton_buf_init(&out);
    crypton_status st = crypton_get_random_bytes((size_t)len, &out);
    if (st == CRYPTON_OK) cr_store(st, out.data, out.len);
    else cr_store(st, 0, 0);
    crypton_buf_free(&out);
    return (uint32_t)(uintptr_t)cr_block;
}

static uint32_t cr_hash_op(void (*fn)(const uint8_t *, size_t, uint8_t *), uint32_t dp, uint32_t dl, uint32_t outlen)
{
    CR_REQUIRE(cr_range_ok(dp, dl));
    uint8_t digest[64];
    fn((const uint8_t *)(uintptr_t)dp, (size_t)dl, digest);
    cr_store(CRYPTON_OK, digest, outlen);
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_sha1_hash"))) uint32_t crw_sha1_hash(uint32_t dp, uint32_t dl)
{
    return cr_hash_op(crypton_sha1, dp, dl, 20);
}

__attribute__((export_name("crw_sha256_hash"))) uint32_t crw_sha256_hash(uint32_t dp, uint32_t dl)
{
    return cr_hash_op(crypton_sha256, dp, dl, 32);
}

__attribute__((export_name("crw_sha512_hash"))) uint32_t crw_sha512_hash(uint32_t dp, uint32_t dl)
{
    return cr_hash_op(crypton_sha512, dp, dl, 64);
}

__attribute__((export_name("crw_hmac_sha256"))) uint32_t crw_hmac_sha256(uint32_t kp, uint32_t kl, uint32_t dp, uint32_t dl)
{
    CR_REQUIRE(cr_range_ok(kp, kl) && cr_range_ok(dp, dl));
    crypton_buf out;
    crypton_buf_init(&out);
    crypton_status st = crypton_hmac_sha256((const uint8_t *)(uintptr_t)kp, (size_t)kl, (const uint8_t *)(uintptr_t)dp, (size_t)dl, &out);
    if (st == CRYPTON_OK) cr_store(st, out.data, out.len);
    else cr_store(st, 0, 0);
    crypton_buf_free(&out);
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_hmac_sha512"))) uint32_t crw_hmac_sha512(uint32_t kp, uint32_t kl, uint32_t dp, uint32_t dl)
{
    CR_REQUIRE(cr_range_ok(kp, kl) && cr_range_ok(dp, dl));
    crypton_buf out;
    crypton_buf_init(&out);
    crypton_status st = crypton_hmac_sha512((const uint8_t *)(uintptr_t)kp, (size_t)kl, (const uint8_t *)(uintptr_t)dp, (size_t)dl, &out);
    if (st == CRYPTON_OK) cr_store(st, out.data, out.len);
    else cr_store(st, 0, 0);
    crypton_buf_free(&out);
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_hkdf_sha512_extract"))) uint32_t crw_hkdf_sha512_extract(uint32_t sp, uint32_t sl, uint32_t ip, uint32_t il)
{
    CR_REQUIRE(cr_range_ok(sp, sl) && cr_range_ok(ip, il));
    crypton_buf out;
    crypton_buf_init(&out);
    crypton_status st = crypton_hkdf_sha512_extract((const uint8_t *)(uintptr_t)sp, (size_t)sl, (const uint8_t *)(uintptr_t)ip, (size_t)il, &out);
    if (st == CRYPTON_OK) cr_store(st, out.data, out.len);
    else cr_store(st, 0, 0);
    crypton_buf_free(&out);
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_hkdf_sha512_expand"))) uint32_t crw_hkdf_sha512_expand(uint32_t pp, uint32_t pl, uint32_t ip, uint32_t il, uint32_t len)
{
    CR_REQUIRE(cr_range_ok(pp, pl) && cr_range_ok(ip, il));
    crypton_buf out;
    crypton_buf_init(&out);
    crypton_status st = crypton_hkdf_sha512_expand((const uint8_t *)(uintptr_t)pp, (size_t)pl, (const uint8_t *)(uintptr_t)ip, (size_t)il, (size_t)len, &out);
    if (st == CRYPTON_OK) cr_store(st, out.data, out.len);
    else cr_store(st, 0, 0);
    crypton_buf_free(&out);
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_pbkdf2_sha256"))) uint32_t crw_pbkdf2_sha256(uint32_t pp, uint32_t pl, uint32_t sp, uint32_t sl, uint32_t iters, uint32_t dklen)
{
    CR_REQUIRE(cr_range_ok(pp, pl) && cr_range_ok(sp, sl));
    crypton_buf out;
    crypton_buf_init(&out);
    crypton_status st = crypton_pbkdf2_sha256((const uint8_t *)(uintptr_t)pp, (size_t)pl, (const uint8_t *)(uintptr_t)sp, (size_t)sl, (size_t)iters, (size_t)dklen, &out);
    if (st == CRYPTON_OK) cr_store(st, out.data, out.len);
    else cr_store(st, 0, 0);
    crypton_buf_free(&out);
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_mod_pow"))) uint32_t crw_mod_pow(uint32_t bp, uint32_t bl, uint32_t ep, uint32_t el, uint32_t mp, uint32_t ml)
{
    CR_REQUIRE(cr_range_ok(bp, bl) && cr_range_ok(ep, el) && cr_range_ok(mp, ml));
    crypton_buf out;
    crypton_buf_init(&out);
    crypton_status st = crypton_mod_pow_hex((const char *)(uintptr_t)bp, (size_t)bl, (const char *)(uintptr_t)ep, (size_t)el, (const char *)(uintptr_t)mp, (size_t)ml, &out);
    if (st == CRYPTON_OK) cr_store(st, out.data, out.len);
    else cr_store(st, 0, 0);
    crypton_buf_free(&out);
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_is_probably_prime"))) uint32_t crw_is_probably_prime(uint32_t np, uint32_t nl, uint32_t rounds)
{
    CR_REQUIRE(cr_range_ok(np, nl));
    bool r = false;
    crypton_status st = crypton_is_probably_prime((const char *)(uintptr_t)np, (size_t)nl, rounds, &r);
    if (st == CRYPTON_OK) {
        uint8_t b = r ? 1u : 0u;
        cr_store(st, &b, 1);
    } else {
        cr_store(st, 0, 0);
    }
    return (uint32_t)(uintptr_t)cr_block;
}

static uint32_t cr_aes_op(crypton_status (*fn)(const uint8_t *, size_t, const uint8_t *, size_t, crypton_buf *), uint32_t kp, uint32_t kl, uint32_t dp, uint32_t dl)
{
    CR_REQUIRE(cr_range_ok(kp, kl) && cr_range_ok(dp, dl));
    crypton_buf out;
    crypton_buf_init(&out);
    crypton_status st = fn((const uint8_t *)(uintptr_t)kp, (size_t)kl, (const uint8_t *)(uintptr_t)dp, (size_t)dl, &out);
    if (st == CRYPTON_OK) cr_store(st, out.data, out.len);
    else cr_store(st, 0, 0);
    crypton_buf_free(&out);
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_aes256_ecb_encrypt"))) uint32_t crw_aes256_ecb_encrypt(uint32_t kp, uint32_t kl, uint32_t dp, uint32_t dl)
{
    return cr_aes_op(crypton_ecb_encrypt, kp, kl, dp, dl);
}

__attribute__((export_name("crw_aes256_ecb_decrypt"))) uint32_t crw_aes256_ecb_decrypt(uint32_t kp, uint32_t kl, uint32_t dp, uint32_t dl)
{
    return cr_aes_op(crypton_ecb_decrypt, kp, kl, dp, dl);
}

static uint32_t cr_cbc_op(crypton_status (*fn)(const uint8_t *, size_t, const uint8_t *, size_t, const uint8_t *, size_t, crypton_buf *), uint32_t kp, uint32_t kl, uint32_t ip, uint32_t il, uint32_t dp, uint32_t dl)
{
    CR_REQUIRE(cr_range_ok(kp, kl) && cr_range_ok(ip, il) && cr_range_ok(dp, dl));
    crypton_buf out;
    crypton_buf_init(&out);
    crypton_status st = fn((const uint8_t *)(uintptr_t)kp, (size_t)kl, (const uint8_t *)(uintptr_t)ip, (size_t)il, (const uint8_t *)(uintptr_t)dp, (size_t)dl, &out);
    if (st == CRYPTON_OK) cr_store(st, out.data, out.len);
    else cr_store(st, 0, 0);
    crypton_buf_free(&out);
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_aes256_cbc_encrypt"))) uint32_t crw_aes256_cbc_encrypt(uint32_t kp, uint32_t kl, uint32_t ip, uint32_t il, uint32_t dp, uint32_t dl)
{
    return cr_cbc_op(crypton_cbc_encrypt, kp, kl, ip, il, dp, dl);
}

__attribute__((export_name("crw_aes256_cbc_decrypt"))) uint32_t crw_aes256_cbc_decrypt(uint32_t kp, uint32_t kl, uint32_t ip, uint32_t il, uint32_t dp, uint32_t dl)
{
    return cr_cbc_op(crypton_cbc_decrypt, kp, kl, ip, il, dp, dl);
}

static uint32_t cr_etm_op(crypton_status (*fn)(const uint8_t *, size_t, const uint8_t *, size_t, const uint8_t *, size_t, const uint8_t *, size_t, crypton_buf *), uint32_t mk, uint32_t mkl, uint32_t ek, uint32_t ekl, uint32_t ip, uint32_t il, uint32_t dp, uint32_t dl)
{
    CR_REQUIRE(cr_range_ok(mk, mkl) && cr_range_ok(ek, ekl) && cr_range_ok(ip, il) && cr_range_ok(dp, dl));
    crypton_buf out;
    crypton_buf_init(&out);
    crypton_status st = fn((const uint8_t *)(uintptr_t)mk, (size_t)mkl, (const uint8_t *)(uintptr_t)ek, (size_t)ekl, (const uint8_t *)(uintptr_t)ip, (size_t)il, (const uint8_t *)(uintptr_t)dp, (size_t)dl, &out);
    if (st == CRYPTON_OK) cr_store(st, out.data, out.len);
    else cr_store(st, 0, 0);
    crypton_buf_free(&out);
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_aes256_cbc_encrypt_etm"))) uint32_t crw_aes256_cbc_encrypt_etm(uint32_t mk, uint32_t mkl, uint32_t ek, uint32_t ekl, uint32_t ip, uint32_t il, uint32_t dp, uint32_t dl)
{
    return cr_etm_op(crypton_cbc_encrypt_etm, mk, mkl, ek, ekl, ip, il, dp, dl);
}

__attribute__((export_name("crw_aes256_cbc_decrypt_etm"))) uint32_t crw_aes256_cbc_decrypt_etm(uint32_t mk, uint32_t mkl, uint32_t ek, uint32_t ekl, uint32_t ip, uint32_t il, uint32_t dp, uint32_t dl)
{
    return cr_etm_op(crypton_cbc_decrypt_etm, mk, mkl, ek, ekl, ip, il, dp, dl);
}

__attribute__((export_name("crw_aes256_cbc_seal"))) uint32_t crw_aes256_cbc_seal(uint32_t mk, uint32_t mkl, uint32_t ek, uint32_t ekl, uint32_t dp, uint32_t dl)
{
    CR_REQUIRE(cr_range_ok(mk, mkl) && cr_range_ok(ek, ekl) && cr_range_ok(dp, dl));
    crypton_buf out;
    crypton_buf_init(&out);
    crypton_status st = crypton_cbc_seal((const uint8_t *)(uintptr_t)mk, (size_t)mkl, (const uint8_t *)(uintptr_t)ek, (size_t)ekl, (const uint8_t *)(uintptr_t)dp, (size_t)dl, &out);
    if (st == CRYPTON_OK) cr_store(st, out.data, out.len);
    else cr_store(st, 0, 0);
    crypton_buf_free(&out);
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_aes256_cbc_open"))) uint32_t crw_aes256_cbc_open(uint32_t mk, uint32_t mkl, uint32_t ek, uint32_t ekl, uint32_t dp, uint32_t dl)
{
    CR_REQUIRE(cr_range_ok(mk, mkl) && cr_range_ok(ek, ekl) && cr_range_ok(dp, dl));
    crypton_buf out;
    crypton_buf_init(&out);
    crypton_status st = crypton_cbc_open((const uint8_t *)(uintptr_t)mk, (size_t)mkl, (const uint8_t *)(uintptr_t)ek, (size_t)ekl, (const uint8_t *)(uintptr_t)dp, (size_t)dl, &out);
    if (st == CRYPTON_OK) cr_store(st, out.data, out.len);
    else cr_store(st, 0, 0);
    crypton_buf_free(&out);
    return (uint32_t)(uintptr_t)cr_block;
}

static uint32_t cr_ige_op(crypton_status (*fn)(const uint8_t *, size_t, const uint8_t *, size_t, const uint8_t *, size_t, crypton_buf *), uint32_t dp, uint32_t dl, uint32_t kp, uint32_t kl, uint32_t ip, uint32_t il)
{
    CR_REQUIRE(cr_range_ok(dp, dl) && cr_range_ok(kp, kl) && cr_range_ok(ip, il));
    crypton_buf out;
    crypton_buf_init(&out);
    crypton_status st = fn((const uint8_t *)(uintptr_t)dp, (size_t)dl, (const uint8_t *)(uintptr_t)kp, (size_t)kl, (const uint8_t *)(uintptr_t)ip, (size_t)il, &out);
    if (st == CRYPTON_OK) cr_store(st, out.data, out.len);
    else cr_store(st, 0, 0);
    crypton_buf_free(&out);
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_aes256_ige_encrypt"))) uint32_t crw_aes256_ige_encrypt(uint32_t dp, uint32_t dl, uint32_t kp, uint32_t kl, uint32_t ip, uint32_t il)
{
    return cr_ige_op(crypton_ige_encrypt, dp, dl, kp, kl, ip, il);
}

__attribute__((export_name("crw_aes256_ige_decrypt"))) uint32_t crw_aes256_ige_decrypt(uint32_t dp, uint32_t dl, uint32_t kp, uint32_t kl, uint32_t ip, uint32_t il)
{
    return cr_ige_op(crypton_ige_decrypt, dp, dl, kp, kl, ip, il);
}

__attribute__((export_name("crw_aes256_ctr_process"))) uint32_t crw_aes256_ctr_process(uint32_t dp, uint32_t dl, uint32_t kp, uint32_t kl, uint32_t ip, uint32_t il, int64_t byte_offset)
{
    CR_REQUIRE(cr_range_ok(dp, dl) && cr_range_ok(kp, kl) && cr_range_ok(ip, il));
    crypton_buf out;
    crypton_buf_init(&out);
    crypton_status st = crypton_ctr_process((const uint8_t *)(uintptr_t)dp, (size_t)dl, (const uint8_t *)(uintptr_t)kp, (size_t)kl, (const uint8_t *)(uintptr_t)ip, (size_t)il, (uint64_t)byte_offset, &out);
    if (st == CRYPTON_OK) cr_store(st, out.data, out.len);
    else cr_store(st, 0, 0);
    crypton_buf_free(&out);
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_mlkem768_keygen"))) uint32_t crw_mlkem768_keygen(void)
{
    crypton_buf seed;
    crypton_buf_init(&seed);
    crypton_status st = crypton_get_random_bytes(64, &seed);
    if (st != CRYPTON_OK) {
        cr_store(st, 0, 0);
        crypton_buf_free(&seed);
        return (uint32_t)(uintptr_t)cr_block;
    }
    uint8_t out[CRYPTON_MLKEM768_EK_BYTES + CRYPTON_MLKEM768_DK_BYTES];
    crypton_mlkem768_keygen_derand(out, out + CRYPTON_MLKEM768_EK_BYTES, seed.data, seed.data + 32);
    cr_store(CRYPTON_OK, out, sizeof(out));
    crypton_wipe(out, sizeof(out));
    crypton_buf_free(&seed);
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_mlkem768_encaps"))) uint32_t crw_mlkem768_encaps(uint32_t ekp, uint32_t ekl, uint32_t mp, uint32_t ml)
{
    CR_REQUIRE(cr_range_ok(ekp, ekl) && cr_range_ok(mp, ml));
    if (ekl != CRYPTON_MLKEM768_EK_BYTES || ml != CRYPTON_MLKEM768_SS_BYTES) {
        cr_store(CRYPTON_INVALID_KEY_MATERIAL, 0, 0);
        return (uint32_t)(uintptr_t)cr_block;
    }
    uint8_t out[CRYPTON_MLKEM768_CT_BYTES + CRYPTON_MLKEM768_SS_BYTES];
    crypton_status st = crypton_mlkem768_encaps_derand(out, out + CRYPTON_MLKEM768_CT_BYTES, (const uint8_t *)(uintptr_t)ekp, (const uint8_t *)(uintptr_t)mp);
    if (st == CRYPTON_OK) cr_store(st, out, sizeof(out));
    else cr_store(st, 0, 0);
    crypton_wipe(out, sizeof(out));
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_mlkem768_decaps"))) uint32_t crw_mlkem768_decaps(uint32_t dkp, uint32_t dkl, uint32_t ctp, uint32_t ctl)
{
    CR_REQUIRE(cr_range_ok(dkp, dkl) && cr_range_ok(ctp, ctl));
    if (dkl != CRYPTON_MLKEM768_DK_BYTES || ctl != CRYPTON_MLKEM768_CT_BYTES) {
        cr_store(CRYPTON_INVALID_KEY_MATERIAL, 0, 0);
        return (uint32_t)(uintptr_t)cr_block;
    }
    uint8_t ss[CRYPTON_MLKEM768_SS_BYTES];
    crypton_status st = crypton_mlkem768_decaps(ss, (const uint8_t *)(uintptr_t)dkp, (const uint8_t *)(uintptr_t)ctp);
    cr_store(st, st == CRYPTON_OK ? ss : NULL, st == CRYPTON_OK ? sizeof(ss) : 0);
    crypton_wipe(ss, sizeof(ss));
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_mldsa65_keygen_from_seed"))) uint32_t crw_mldsa65_keygen_from_seed(uint32_t xp, uint32_t xl)
{
    CR_REQUIRE(cr_range_ok(xp, xl));
    if (xl != 32) {
        cr_store(CRYPTON_INVALID_KEY_MATERIAL, 0, 0);
        return (uint32_t)(uintptr_t)cr_block;
    }
    uint8_t out[CRYPTON_MLDSA65_PK_BYTES + CRYPTON_MLDSA65_SK_BYTES];
    crypton_mldsa65_keygen_from_seed(out, out + CRYPTON_MLDSA65_PK_BYTES, (const uint8_t *)(uintptr_t)xp);
    cr_store(CRYPTON_OK, out, sizeof(out));
    crypton_wipe(out, sizeof(out));
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_mldsa65_sign"))) uint32_t crw_mldsa65_sign(uint32_t skp, uint32_t skl, uint32_t mp, uint32_t ml, uint32_t rp, uint32_t rl)
{
    CR_REQUIRE(cr_range_ok(skp, skl) && cr_range_ok(mp, ml) && cr_range_ok(rp, rl));
    if (skl != CRYPTON_MLDSA65_SK_BYTES || rl != 32) {
        cr_store(CRYPTON_INVALID_KEY_MATERIAL, 0, 0);
        return (uint32_t)(uintptr_t)cr_block;
    }
    uint8_t sig[CRYPTON_MLDSA65_SIG_BYTES];
    crypton_mldsa65_sign_rnd(sig, (const uint8_t *)(uintptr_t)skp, (const uint8_t *)(uintptr_t)mp, (size_t)ml, (const uint8_t *)(uintptr_t)rp);
    cr_store(CRYPTON_OK, sig, sizeof(sig));
    crypton_wipe(sig, sizeof(sig));
    return (uint32_t)(uintptr_t)cr_block;
}

__attribute__((export_name("crw_mldsa65_verify"))) int32_t crw_mldsa65_verify(uint32_t pkp, uint32_t pkl, uint32_t mp, uint32_t ml, uint32_t sp, uint32_t sl)
{
    CR_REQUIRE_VERIFY(cr_range_ok(pkp, pkl) && cr_range_ok(mp, ml) && cr_range_ok(sp, sl));
    if (pkl != CRYPTON_MLDSA65_PK_BYTES || sl != CRYPTON_MLDSA65_SIG_BYTES) return 2;
    return crypton_mldsa65_verify((const uint8_t *)(uintptr_t)pkp, (const uint8_t *)(uintptr_t)mp, (size_t)ml, (const uint8_t *)(uintptr_t)sp) ? 1 : 0;
}

#endif
