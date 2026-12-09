export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface CryptonInitOptions {
    module_or_path?: InitInput;
}

export default function __wbg_init(options?: CryptonInitOptions | InitInput): Promise<boolean>;
export function __wbg_init(options?: CryptonInitOptions | InitInput): Promise<boolean>;

export function init(options?: CryptonInitOptions | InitInput): Promise<boolean>;

export function get_random_bytes(len: number): Uint8Array;

export function sha1_hash(data: Uint8Array): Uint8Array;

export function sha256_hash(data: Uint8Array): Uint8Array;

export function sha512_hash(data: Uint8Array): Uint8Array;

export function hmac_sha256(key: Uint8Array, data: Uint8Array): Uint8Array;

export function hmac_sha512(key: Uint8Array, data: Uint8Array): Uint8Array;

export function hkdf_sha512_extract(salt: Uint8Array, ikm: Uint8Array): Uint8Array;

export function hkdf_sha512_expand(prk: Uint8Array, info: Uint8Array, len: number): Uint8Array;

export function pbkdf2_sha256(password: Uint8Array, salt: Uint8Array, iterations: number, dk_len: number): Uint8Array;

export function is_probably_prime(n_hex: string, rounds: number): boolean;

export function mod_pow(base_hex: string, exp_hex: string, mod_hex: string): string;

export function aes256_cbc_decrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array;

export function aes256_cbc_decrypt_etm(mac_key: Uint8Array, enc_key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array;

export function aes256_cbc_encrypt(key: Uint8Array, iv: Uint8Array, data: Uint8Array): Uint8Array;

export function aes256_cbc_encrypt_etm(mac_key: Uint8Array, enc_key: Uint8Array, iv: Uint8Array, plaintext: Uint8Array): Uint8Array;

export function aes256_cbc_open(mac_key: Uint8Array, enc_key: Uint8Array, sealed: Uint8Array): Uint8Array;

export function aes256_cbc_seal(mac_key: Uint8Array, enc_key: Uint8Array, plaintext: Uint8Array): Uint8Array;

export function aes256_ctr_process(data: Uint8Array, key: Uint8Array, iv: Uint8Array, byte_offset: bigint): Uint8Array;

export function aes256_ecb_decrypt(key: Uint8Array, data: Uint8Array): Uint8Array;

export function aes256_ecb_encrypt(key: Uint8Array, data: Uint8Array): Uint8Array;

export function aes256_ige_decrypt(data: Uint8Array, key: Uint8Array, iv: Uint8Array): Uint8Array;

export function aes256_ige_encrypt(data: Uint8Array, key: Uint8Array, iv: Uint8Array): Uint8Array;

export interface MlKem768KeyPair {
    ek: Uint8Array;
    dk: Uint8Array;
}

export interface MlKem768Encapsulation {
    ct: Uint8Array;
    ss: Uint8Array;
}

export interface MlDsa65KeyPair {
    pk: Uint8Array;
    sk: Uint8Array;
}

export function mlkem768_keygen(): MlKem768KeyPair;

export function mlkem768_encaps(ek: Uint8Array, m: Uint8Array): MlKem768Encapsulation;

export function mlkem768_decaps(dk: Uint8Array, ct: Uint8Array): Uint8Array;

export function mldsa65_keygen_from_seed(xi: Uint8Array): MlDsa65KeyPair;

export function mldsa65_sign(sk: Uint8Array, message: Uint8Array, rnd: Uint8Array): Uint8Array;

export function mldsa65_verify(pk: Uint8Array, message: Uint8Array, sig: Uint8Array): boolean;
