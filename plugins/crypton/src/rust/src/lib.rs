use std::fmt;
use bigint::{Limb, MontCtx, divmod, mont_mod_pow};
pub mod aes_ct;
pub mod hashes;
pub mod bigint;
pub mod mlkem;
pub mod mldsa;

#[cfg(target_arch = "wasm32")]
pub mod wasm;

#[cfg(target_arch = "wasm32")]
const MAX_RANDOM_CHUNK: usize = 65_536;
const MAX_RANDOM_BYTES: usize = 1 << 20;
const MAX_DERIVED_LEN: usize = 255 * 64;
pub(crate) const MAX_MODPOW_LIMBS: usize = 128;
pub(crate) const MAX_LEGACY_MODPOW_LIMBS: usize = 16;
pub(crate) const MAX_LEGACY_EXP_LIMBS: usize = 16;
pub(crate) const MAX_HEX_DIGITS: usize = MAX_MODPOW_LIMBS * 16 + 2;
const MAX_PBKDF2_ITERATIONS: usize = 1_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CryptoError {
    InvalidKeyLength,
    InvalidIvLength,
    InputNotAligned,
    EmptyHex,
    InvalidHexChar,
    DivisionByZero,
    ModulusIsZero,
    ZeroIterations,
    TooManyIterations,
    DerivedKeyTooLong,
    RandomTooLarge,
    AuthenticationFailure,
    NoModularInverse,
    BlindingExhausted,
    OperandTooLarge,
    EntropyFailure,
    InvalidRounds,
    ArithmeticViolation,
    InvalidKeyMaterial,
    InvalidArgument,
    InvalidLength,
}

impl fmt::Display for CryptoError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let s = match self {
            CryptoError::InvalidKeyLength => "invalid AES-256 key length: expected 32 bytes",
            CryptoError::InvalidIvLength => "invalid IV length",
            CryptoError::InputNotAligned => "input length must be a multiple of 16 bytes",
            CryptoError::EmptyHex => "empty hex string",
            CryptoError::InvalidHexChar => "invalid character in hex string",
            CryptoError::DivisionByZero => "division by zero",
            CryptoError::ModulusIsZero => "modulus must be non-zero",
            CryptoError::ZeroIterations => "PBKDF2 iteration count must be greater than zero",
            CryptoError::TooManyIterations => "PBKDF2 iteration count exceeds the allowed maximum",
            CryptoError::DerivedKeyTooLong => "derived output length exceeds 255 * 64 bytes",
            CryptoError::RandomTooLarge => "random length exceeds 1 MiB limit",
            CryptoError::AuthenticationFailure => "authentication failed: MAC mismatch",
            CryptoError::NoModularInverse => "input has no modular inverse for the given modulus",
            CryptoError::BlindingExhausted => "unable to select a blinding factor for the given modulus",
            CryptoError::OperandTooLarge => "mod_pow operand exceeds 8192 bits",
            CryptoError::EntropyFailure => "secure entropy source is unavailable",
            CryptoError::InvalidRounds => "Miller-Rabin round count is invalid for the given operand",
            CryptoError::ArithmeticViolation => "internal bignum arithmetic invariant violated",
            CryptoError::InvalidKeyMaterial => "invalid key material: coefficient exceeds the modulus",
            CryptoError::InvalidArgument => "invalid argument: pointer, length or encoding",
            CryptoError::InvalidLength => "invalid input length",
        };
        f.write_str(s)
    }
}

impl std::error::Error for CryptoError {}

pub(crate) fn wipe<T: Default + Copy>(buf: &mut [T]) {
    for x in buf.iter_mut() {
        unsafe { std::ptr::write_volatile(x, T::default()); }
    }
    std::sync::atomic::compiler_fence(std::sync::atomic::Ordering::SeqCst);
}

fn require_key(key: &[u8]) -> Result<(), CryptoError> {
    if key.len() == 32 { Ok(()) } else { Err(CryptoError::InvalidKeyLength) }
}

fn require_iv(iv: &[u8], len: usize) -> Result<(), CryptoError> {
    if iv.len() == len { Ok(()) } else { Err(CryptoError::InvalidIvLength) }
}

fn require_aligned(data: &[u8]) -> Result<(), CryptoError> {
    if data.len() % 16 == 0 { Ok(()) } else { Err(CryptoError::InputNotAligned) }
}

pub fn require_modpow_size(operands: &[&[u64]]) -> Result<(), CryptoError> {
    for op in operands {
        if op.len() > MAX_MODPOW_LIMBS { return Err(CryptoError::OperandTooLarge); }
    }
    Ok(())
}

#[cfg(target_arch = "wasm32")]
extern "C" {
    #[link_name = "get_random_values"]
    fn imp_get_random_values(ptr: *mut u8, len: u32);
}

pub fn get_random_bytes(len: usize) -> Result<Vec<u8>, CryptoError> {
    if len > MAX_RANDOM_BYTES { return Err(CryptoError::RandomTooLarge); }
    #[cfg(target_arch = "wasm32")]
    {
        let mut buf = vec![0u8; len];
        for chunk in buf.chunks_mut(MAX_RANDOM_CHUNK) {
            unsafe { imp_get_random_values(chunk.as_mut_ptr(), chunk.len() as u32); }
        }
        Ok(buf)
    }
    #[cfg(not(target_arch = "wasm32"))]
    {
        random_bytes(len)
    }
}

pub(crate) fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    let mut diff = ((a.len() ^ b.len()) != 0) as u8;
    for i in 0..a.len().max(b.len()) {
        let x = if i < a.len() { a[i] } else { 0 };
        let y = if i < b.len() { b[i] } else { 0 };
        diff |= x ^ y;
    }
    diff == 0
}

#[cfg(target_arch = "wasm32")]
fn random_bytes(n: usize) -> Result<Vec<u8>, CryptoError> {
    let mut v = vec![0u8; n];
    for chunk in v.chunks_mut(MAX_RANDOM_CHUNK) {
        unsafe { imp_get_random_values(chunk.as_mut_ptr(), chunk.len() as u32); }
    }
    Ok(v)
}

#[cfg(test)]
thread_local! {
    static TEST_RANDOM_BYTE: std::cell::Cell<Option<u8>> = const { std::cell::Cell::new(None) };
}

#[cfg(test)]
fn set_test_random_byte(byte: Option<u8>) {
    TEST_RANDOM_BYTE.with(|c| c.set(byte));
}

#[cfg(all(unix, not(target_arch = "wasm32")))]
fn random_bytes(n: usize) -> Result<Vec<u8>, CryptoError> {
    use std::io::Read;
    #[cfg(test)]
    if let Some(byte) = TEST_RANDOM_BYTE.with(|c| c.get()) {
        return Ok(vec![byte; n]);
    }
    let mut v = vec![0u8; n];
    if n == 0 { return Ok(v); }
    let mut f = std::fs::File::open("/dev/urandom").map_err(|_| CryptoError::EntropyFailure)?;
    f.read_exact(&mut v).map_err(|_| CryptoError::EntropyFailure)?;
    Ok(v)
}

#[cfg(all(not(unix), not(target_arch = "wasm32")))]
fn random_bytes(_n: usize) -> Result<Vec<u8>, CryptoError> {
    Err(CryptoError::EntropyFailure)
}

pub fn mul_mod(a: &[u64], b: &[u64], m: &[u64]) -> Result<Vec<u64>, CryptoError> {
    bigint::divmod(&bigint::mul(a, b), m).map(|(_, r)| r)
}

pub fn mod_pow_blind_with(base: &[u64], exp: &[u64], modulus: &[u64], blinder: &[u64]) -> Result<Vec<u64>, CryptoError> {
    if bigint::is_zero(modulus) { return Err(CryptoError::ModulusIsZero); }
    let mut r = bigint::divmod(blinder, modulus).map(|(_, r)| r)?;
    if bigint::is_zero(&r) { return Err(CryptoError::NoModularInverse); }
    let mut r_inv = match bigint::mod_inv(&r, modulus) {
        Ok(v) => v,
        Err(e) => {
            crate::wipe(&mut r);
            return Err(e);
        }
    };
    let mut blinded_base = match mul_mod(base, &r, modulus) {
        Ok(v) => v,
        Err(e) => {
            crate::wipe(&mut r);
            crate::wipe(&mut r_inv);
            return Err(e);
        }
    };
    let mut core = match bigint::mod_pow(&blinded_base, exp, modulus) {
        Ok(v) => v,
        Err(e) => {
            crate::wipe(&mut r);
            crate::wipe(&mut r_inv);
            crate::wipe(&mut blinded_base);
            return Err(e);
        }
    };
    let mut unblind = match bigint::mod_pow(&r_inv, exp, modulus) {
        Ok(v) => v,
        Err(e) => {
            crate::wipe(&mut r);
            crate::wipe(&mut r_inv);
            crate::wipe(&mut blinded_base);
            crate::wipe(&mut core);
            return Err(e);
        }
    };
    let out = mul_mod(&core, &unblind, modulus);
    crate::wipe(&mut blinded_base);
    crate::wipe(&mut unblind);
    crate::wipe(&mut r);
    crate::wipe(&mut r_inv);
    crate::wipe(&mut core);
    out
}

pub fn mod_pow_auto(base: &[u64], exp: &[u64], modulus: &[u64]) -> Result<Vec<u64>, CryptoError> {
    if bigint::is_zero(modulus) { return Err(CryptoError::ModulusIsZero); }
    if modulus.len() == 1 && modulus[0] == 1 { return Ok(vec![0]); }
    let exp_wide = exp.len() > 1;
    if exp_wide {
        for _ in 0..128 {
            let mut raw = random_bytes(modulus.len() * 8)?;
            let mut cand = bigint::bytes_to_limbs_be(&raw);
            crate::wipe(&mut raw);
            let ok = !bigint::is_zero(&cand)
                && bigint::divmod(&cand, modulus).map(|(_, r)| !bigint::is_zero(&r)).unwrap_or(false);
            if ok {
                match mod_pow_blind_with(base, exp, modulus, &cand) {
                    Ok(v) => return Ok(v),
                    Err(CryptoError::NoModularInverse) => {
                        crate::wipe(&mut cand);
                        continue;
                    }
                    Err(e) => return Err(e),
                }
            }
            crate::wipe(&mut cand);
        }
        return Err(CryptoError::BlindingExhausted);
    }
    bigint::mod_pow(base, exp, modulus)
}

pub fn cbc_encrypt_etm_checked(mac_key: &[u8], enc_key: &[u8], iv: &[u8], plaintext: &[u8]) -> Result<Vec<u8>, CryptoError> {
    require_key(mac_key)?;
    let mut ct = cbc_encrypt_checked(enc_key, iv, plaintext)?;
    let mut mac_input = Vec::with_capacity(iv.len() + ct.len());
    mac_input.extend_from_slice(iv);
    mac_input.extend_from_slice(&ct);
    let tag = hmac_sha256(mac_key, &mac_input);
    crate::wipe(&mut mac_input);
    ct.extend_from_slice(&tag);
    Ok(ct)
}

pub fn cbc_decrypt_etm_checked(mac_key: &[u8], enc_key: &[u8], iv: &[u8], data: &[u8]) -> Result<Vec<u8>, CryptoError> {
    require_key(mac_key)?;
    if data.len() < 32 || (data.len() - 32) % 16 != 0 {
        return Err(CryptoError::AuthenticationFailure);
    }
    let split = data.len() - 32;
    let mut mac_input = Vec::with_capacity(iv.len() + split);
    mac_input.extend_from_slice(iv);
    mac_input.extend_from_slice(&data[..split]);
    let mut expected = hmac_sha256(mac_key, &mac_input);
    crate::wipe(&mut mac_input);
    let ok = ct_eq(&expected, &data[split..]);
    crate::wipe(&mut expected);
    if !ok {
        return Err(CryptoError::AuthenticationFailure);
    }
    cbc_decrypt_checked(enc_key, iv, &data[..split])
}

pub fn cbc_seal_checked(mac_key: &[u8], enc_key: &[u8], plaintext: &[u8]) -> Result<Vec<u8>, CryptoError> {
    require_key(mac_key)?;
    let iv = random_bytes(16)?;
    let mut out = cbc_encrypt_etm_checked(mac_key, enc_key, &iv, plaintext)?;
    let mut sealed = Vec::with_capacity(16 + out.len());
    sealed.extend_from_slice(&iv);
    sealed.append(&mut out);
    Ok(sealed)
}

pub fn cbc_open_checked(mac_key: &[u8], enc_key: &[u8], sealed: &[u8]) -> Result<Vec<u8>, CryptoError> {
    require_key(mac_key)?;
    if sealed.len() < 16 + 32 {
        return Err(CryptoError::AuthenticationFailure);
    }
    let (iv, rest) = sealed.split_at(16);
    cbc_decrypt_etm_checked(mac_key, enc_key, iv, rest)
}

fn ct_key(key: &[u8]) -> Result<&[u8; 32], CryptoError> {
    key.try_into().map_err(|_| CryptoError::InvalidKeyLength)
}

fn run_blocks4(c: &aes_ct::Ct64Aes, data: &[u8], encrypt: bool) -> Vec<u8> {
    let n = data.len() / 16;
    let mut out = vec![0u8; data.len()];
    let mut i = 0usize;
    while i < n {
        let cnt = core::cmp::min(4, n - i);
        let mut batch = [[0u8; 16]; 4];
        for j in 0..cnt {
            let off = (i + j) * 16;
            batch[j].copy_from_slice(&data[off..off + 16]);
        }
        let res = if encrypt { c.encrypt_blocks4(&batch) } else { c.decrypt_blocks4(&batch) };
        for j in 0..cnt {
            let off = (i + j) * 16;
            out[off..off + 16].copy_from_slice(&res[j]);
        }
        i += cnt;
    }
    out
}

pub fn ecb_encrypt_checked(key: &[u8], data: &[u8]) -> Result<Vec<u8>, CryptoError> {
    require_key(key)?;
    require_aligned(data)?;
    let c = aes_ct::Ct64Aes::new(ct_key(key)?);
    Ok(run_blocks4(&c, data, true))
}

pub fn ecb_decrypt_checked(key: &[u8], data: &[u8]) -> Result<Vec<u8>, CryptoError> {
    require_key(key)?;
    require_aligned(data)?;
    let c = aes_ct::Ct64Aes::new(ct_key(key)?);
    Ok(run_blocks4(&c, data, false))
}

pub fn cbc_encrypt_checked(key: &[u8], iv: &[u8], data: &[u8]) -> Result<Vec<u8>, CryptoError> {
    require_key(key)?;
    require_iv(iv, 16)?;
    require_aligned(data)?;
    let c = aes_ct::Ct64Aes::new(ct_key(key)?);
    let mut prev = [0u8; 16];
    prev.copy_from_slice(iv);
    let mut out = vec![0u8; data.len()];
    let mut block = [0u8; 16];
    for (i, chunk) in data.chunks(16).enumerate() {
        for j in 0..16 { block[j] = chunk[j] ^ prev[j]; }
        prev = c.encrypt_block(&block);
        out[i * 16..(i + 1) * 16].copy_from_slice(&prev);
    }
    wipe(&mut block);
    wipe(&mut prev);
    Ok(out)
}

pub fn cbc_decrypt_checked(key: &[u8], iv: &[u8], data: &[u8]) -> Result<Vec<u8>, CryptoError> {
    require_key(key)?;
    require_iv(iv, 16)?;
    require_aligned(data)?;
    let c = aes_ct::Ct64Aes::new(ct_key(key)?);
    let mut prev = [0u8; 16];
    prev.copy_from_slice(iv);
    let mut out = vec![0u8; data.len()];
    let n = data.len() / 16;
    let mut i = 0usize;
    while i < n {
        let cnt = core::cmp::min(4, n - i);
        let mut batch = [[0u8; 16]; 4];
        for j in 0..cnt {
            let off = (i + j) * 16;
            batch[j].copy_from_slice(&data[off..off + 16]);
        }
        let res = c.decrypt_blocks4(&batch);
        for j in 0..cnt {
            let off = (i + j) * 16;
            for t in 0..16 { out[off + t] = res[j][t] ^ prev[t]; }
            prev = batch[j];
        }
        i += cnt;
    }
    wipe(&mut prev);
    Ok(out)
}

fn add_ctr(counter: &mut [u8; 16], amount: u64) {
    let mut carry = amount as u128;
    for i in (0..16).rev() {
        if carry == 0 { break; }
        let sum = counter[i] as u128 + (carry & 0xff);
        counter[i] = sum as u8;
        carry >>= 8;
        carry += sum >> 8;
    }
}

pub fn ige_encrypt_checked(data: &[u8], key: &[u8], iv: &[u8]) -> Result<Vec<u8>, CryptoError> {
    require_key(key)?;
    require_iv(iv, 32)?;
    require_aligned(data)?;
    let c = aes_ct::Ct64Aes::new(ct_key(key)?);
    let mut enc_iv = [0u8; 16];
    let mut dec_iv = [0u8; 16];
    enc_iv.copy_from_slice(&iv[..16]);
    dec_iv.copy_from_slice(&iv[16..32]);
    let mut out = vec![0u8; data.len()];
    let mut pt = [0u8; 16];
    let mut x = [0u8; 16];

    for (bi, chunk) in data.chunks(16).enumerate() {
        pt.copy_from_slice(chunk);
        x.copy_from_slice(&pt);
        for j in 0..16 { x[j] ^= enc_iv[j]; }
        x = c.encrypt_block(&x);
        for j in 0..16 { x[j] ^= dec_iv[j]; }
        out[bi * 16..(bi + 1) * 16].copy_from_slice(&x);
        enc_iv.copy_from_slice(&x);
        dec_iv.copy_from_slice(&pt);
    }
    wipe(&mut pt);
    wipe(&mut x);
    wipe(&mut enc_iv);
    wipe(&mut dec_iv);
    Ok(out)
}

pub fn ige_decrypt_checked(data: &[u8], key: &[u8], iv: &[u8]) -> Result<Vec<u8>, CryptoError> {
    require_key(key)?;
    require_iv(iv, 32)?;
    require_aligned(data)?;
    let c = aes_ct::Ct64Aes::new(ct_key(key)?);
    let mut enc_iv = [0u8; 16];
    let mut dec_iv = [0u8; 16];
    enc_iv.copy_from_slice(&iv[..16]);
    dec_iv.copy_from_slice(&iv[16..32]);
    let mut out = vec![0u8; data.len()];
    let mut ct = [0u8; 16];
    let mut x = [0u8; 16];

    for (bi, chunk) in data.chunks(16).enumerate() {
        ct.copy_from_slice(chunk);
        x.copy_from_slice(&ct);
        for j in 0..16 { x[j] ^= dec_iv[j]; }
        x = c.decrypt_block(&x);
        for j in 0..16 { x[j] ^= enc_iv[j]; }
        out[bi * 16..(bi + 1) * 16].copy_from_slice(&x);
        enc_iv.copy_from_slice(&ct);
        dec_iv.copy_from_slice(&x);
    }
    wipe(&mut ct);
    wipe(&mut x);
    wipe(&mut enc_iv);
    wipe(&mut dec_iv);
    Ok(out)
}

pub fn ctr_process_checked(data: &[u8], key: &[u8], iv: &[u8], byte_offset: u64) -> Result<Vec<u8>, CryptoError> {
    require_key(key)?;
    require_iv(iv, 16)?;
    let c = aes_ct::Ct64Aes::new(ct_key(key)?);

    let mut counter = [0u8; 16];
    counter.copy_from_slice(iv);
    add_ctr(&mut counter, byte_offset / 16);

    let mut out = vec![0u8; data.len()];
    let mut idx = 0usize;
    let mut skip = (byte_offset % 16) as usize;
    let mut keystream = [[0u8; 16]; 4];
    let mut block_idx = 4usize;
    while idx < data.len() {
        if block_idx == 4 {
            let mut batch = [[0u8; 16]; 4];
            for b in batch.iter_mut() {
                *b = counter;
                add_ctr(&mut counter, 1);
            }
            keystream = c.encrypt_blocks4(&batch);
            block_idx = 0;
        }
        let ks = &keystream[block_idx][skip..];
        let take = core::cmp::min(data.len() - idx, 16 - skip);
        for t in 0..take {
            out[idx + t] = data[idx + t] ^ ks[t];
        }
        idx += take;
        skip = 0;
        block_idx += 1;
    }
    wipe(&mut counter);
    for b in keystream.iter_mut() { wipe(b); }
    Ok(out)
}

pub fn sha1_hash(data: &[u8]) -> Vec<u8> {
    hashes::sha1(data).to_vec()
}

pub fn sha256_hash(data: &[u8]) -> Vec<u8> {
    hashes::sha256(data).to_vec()
}

pub fn sha512_hash(data: &[u8]) -> Vec<u8> {
    hashes::sha512(data).to_vec()
}

pub fn hmac_sha256(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut k = key.to_vec();
    if k.len() > 64 { k = hashes::sha256(&k).to_vec(); }
    k.resize(64, 0);

    let mut ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    let mut opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();

    let mut inner_input = [&ipad[..], data].concat();
    let inner = hashes::sha256(&inner_input).to_vec();
    wipe(&mut ipad);
    wipe(&mut inner_input);

    let mut outer_input = [&opad[..], &inner].concat();
    wipe(&mut opad);
    let mac = hashes::sha256(&outer_input).to_vec();
    wipe(&mut outer_input);
    wipe(&mut k);
    mac
}

pub fn hmac_sha512(key: &[u8], data: &[u8]) -> Vec<u8> {
    let mut k = key.to_vec();
    if k.len() > 128 { k = hashes::sha512(&k).to_vec(); }
    k.resize(128, 0);

    let mut ipad: Vec<u8> = k.iter().map(|b| b ^ 0x36).collect();
    let mut opad: Vec<u8> = k.iter().map(|b| b ^ 0x5c).collect();

    let mut inner_input = [&ipad[..], data].concat();
    let inner = hashes::sha512(&inner_input).to_vec();
    wipe(&mut ipad);
    wipe(&mut inner_input);

    let mut outer_input = [&opad[..], &inner].concat();
    wipe(&mut opad);
    let mac = hashes::sha512(&outer_input).to_vec();
    wipe(&mut outer_input);
    wipe(&mut k);
    mac
}

pub fn hkdf_sha512_extract(salt: &[u8], ikm: &[u8]) -> Vec<u8> {
    hmac_sha512(salt, ikm)
}

pub fn hkdf_expand_checked(prk: &[u8], info: &[u8], len: usize) -> Result<Vec<u8>, CryptoError> {
    if len > MAX_DERIVED_LEN { return Err(CryptoError::DerivedKeyTooLong); }
    let n_blocks = len.div_ceil(64);
    let mut okm = Vec::with_capacity(n_blocks * 64);
    let mut t: Vec<u8> = Vec::new();
    for i in 1..=n_blocks {
        let mut input = Vec::with_capacity(t.len() + info.len() + 1);
        input.extend_from_slice(&t);
        input.extend_from_slice(info);
        input.push(i as u8);
        let next = hmac_sha512(prk, &input);
        wipe(&mut input);
        wipe(&mut t);
        t = next;
        okm.extend_from_slice(&t);
    }
    wipe(&mut t);
    okm.truncate(len);
    Ok(okm)
}

pub fn pbkdf2_sha256_checked(password: &[u8], salt: &[u8], iterations: usize, dk_len: usize) -> Result<Vec<u8>, CryptoError> {
    if iterations == 0 { return Err(CryptoError::ZeroIterations); }
    if iterations > MAX_PBKDF2_ITERATIONS { return Err(CryptoError::TooManyIterations); }
    if dk_len > MAX_DERIVED_LEN { return Err(CryptoError::DerivedKeyTooLong); }
    let mut out = Vec::with_capacity(dk_len);
    let mut block_index: u32 = 1;
    while out.len() < dk_len {
        let mut input = Vec::with_capacity(salt.len() + 4);
        input.extend_from_slice(salt);
        input.extend_from_slice(&block_index.to_be_bytes());
        let mut u = hmac_sha256(password, &input);
        let mut acc = u.clone();
        for _ in 1..iterations {
            let next = hmac_sha256(password, &u);
            wipe(&mut u);
            u = next;
            for i in 0..acc.len() { acc[i] ^= u[i]; }
        }
        wipe(&mut input);
        wipe(&mut u);
        out.extend_from_slice(&acc);
        wipe(&mut acc);
        block_index += 1;
    }
    out.truncate(dk_len);
    Ok(out)
}

pub fn mod_pow_hex_checked(base_hex: &str, exp_hex: &str, mod_hex: &str) -> Result<String, CryptoError> {
    let mut base = bigint::hex_to_limbs(base_hex)?;
    let mut exp = bigint::hex_to_limbs(exp_hex)?;
    let mut modulus = bigint::hex_to_limbs(mod_hex)?;
    require_modpow_size(&[&base, &exp, &modulus])?;
    let r = mod_pow_auto(&base, &exp, &modulus)?;
    wipe(&mut base);
    wipe(&mut exp);
    wipe(&mut modulus);
    Ok(bigint::limbs_to_hex(&r))
}

const SMALL_PRIMES: [u64; 25] = [
    2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97,
];

fn eq_limb(v: &[Limb], w: Limb) -> bool {
    let mut hi: Option<usize> = None;
    for (i, &x) in v.iter().enumerate() {
        if x != 0 { hi = Some(i); }
    }
    match hi {
        None => w == 0,
        Some(0) => v[0] == w,
        Some(_) => false,
    }
}

fn sub_one(n: &[Limb]) -> Vec<Limb> {
    let mut out = n.to_vec();
    for i in 0..out.len() {
        if out[i] != 0 { out[i] -= 1; break; }
        out[i] = Limb::MAX;
    }
    bigint::trim_pub(&mut out);
    out
}

fn shr1(n: &[Limb]) -> Vec<Limb> {
    let mut out = vec![0u64; n.len()];
    let mut carry = 0u64;
    for i in (0..n.len()).rev() {
        out[i] = (n[i] >> 1) | (carry << 63);
        carry = n[i] & 1;
    }
    bigint::trim_pub(&mut out);
    out
}

fn random_in_range_2_to_nm1(n: &[Limb]) -> Result<Vec<Limb>, CryptoError> {
    let span = sub_one(&sub_one(&sub_one(n)));
    let l = n.len();
    let mut pow2 = vec![0u64; l + 1];
    pow2[l] = 1;
    let rem0 = divmod(&pow2, &span)?.1;
    let bound = bigint::sub(&pow2, &rem0)?;
    for _ in 0..512 {
        let mut raw = random_bytes(l * 8)?;
        let cand = bigint::bytes_to_limbs_be(&raw);
        crate::wipe(&mut raw);
        if !bigint::cmp_lt(&cand, &bound) { continue; }
        let reduced = divmod(&cand, &span)?.1;
        return Ok(bigint::add(&reduced, &[2]));
    }
    Err(CryptoError::EntropyFailure)
}

fn max_rounds_for(limbs: usize) -> u32 {
    if limbs <= 32 {
        200
    } else if limbs <= 64 {
        40
    } else {
        4
    }
}

pub fn miller_rabin(n: &[Limb], rounds: u32) -> Result<bool, CryptoError> {
    if rounds == 0 { return Err(CryptoError::InvalidRounds); }
    if rounds > max_rounds_for(n.len()) { return Err(CryptoError::InvalidRounds); }
    if bigint::is_zero(n) || eq_limb(n, 1) { return Ok(false); }
    for &p in SMALL_PRIMES.iter() {
        if eq_limb(n, p) { return Ok(true); }
        let (_, r) = divmod(n, &[p])?;
        if bigint::is_zero(&r) { return Ok(false); }
    }

    let nm1 = sub_one(n);
    let mut d = nm1.clone();
    let mut s = 0u32;
    while d[0] & 1 == 0 {
        d = shr1(&d);
        s += 1;
    }

    let ctx = match MontCtx::new(n) { Some(c) => c, None => return Err(CryptoError::ArithmeticViolation) };
    for _ in 0..rounds {
        let a = random_in_range_2_to_nm1(n)?;
        let mut x = mont_mod_pow(&a, &d, &ctx)?;
        if eq_limb(&x, 1) || x == nm1 { continue; }
        let mut composite = true;
        for _ in 0..s.saturating_sub(1) {
            x = mont_mod_pow(&x, &[2], &ctx)?;
            if x == nm1 { composite = false; break; }
            if eq_limb(&x, 1) { break; }
        }
        if composite { return Ok(false); }
    }
    Ok(true)
}

pub fn is_probably_prime(n_hex: &str, rounds: u32) -> Result<bool, CryptoError> {
    is_probably_prime_checked(n_hex, rounds)
}

pub fn is_probably_prime_checked(n_hex: &str, rounds: u32) -> Result<bool, CryptoError> {
    let n = bigint::hex_to_limbs(n_hex)?;
    require_modpow_size(&[&n])?;
    miller_rabin(&n, rounds)
}

pub fn aes256_ecb_encrypt(key: &[u8], data: &[u8]) -> Result<Vec<u8>, CryptoError> {
    ecb_encrypt_checked(key, data)
}

pub fn aes256_ecb_decrypt(key: &[u8], data: &[u8]) -> Result<Vec<u8>, CryptoError> {
    ecb_decrypt_checked(key, data)
}

pub fn aes256_cbc_encrypt(key: &[u8], iv: &[u8], data: &[u8]) -> Result<Vec<u8>, CryptoError> {
    cbc_encrypt_checked(key, iv, data)
}

pub fn aes256_cbc_encrypt_etm(mac_key: &[u8], enc_key: &[u8], iv: &[u8], plaintext: &[u8]) -> Result<Vec<u8>, CryptoError> {
    cbc_encrypt_etm_checked(mac_key, enc_key, iv, plaintext)
}

pub fn aes256_cbc_decrypt_etm(mac_key: &[u8], enc_key: &[u8], iv: &[u8], data: &[u8]) -> Result<Vec<u8>, CryptoError> {
    cbc_decrypt_etm_checked(mac_key, enc_key, iv, data)
}

pub fn aes256_cbc_seal(mac_key: &[u8], enc_key: &[u8], plaintext: &[u8]) -> Result<Vec<u8>, CryptoError> {
    cbc_seal_checked(mac_key, enc_key, plaintext)
}

pub fn aes256_cbc_open(mac_key: &[u8], enc_key: &[u8], sealed: &[u8]) -> Result<Vec<u8>, CryptoError> {
    cbc_open_checked(mac_key, enc_key, sealed)
}

pub fn aes256_cbc_decrypt(key: &[u8], iv: &[u8], data: &[u8]) -> Result<Vec<u8>, CryptoError> {
    cbc_decrypt_checked(key, iv, data)
}

pub fn aes256_ige_encrypt(data: &[u8], key: &[u8], iv: &[u8]) -> Result<Vec<u8>, CryptoError> {
    ige_encrypt_checked(data, key, iv)
}

pub fn aes256_ige_decrypt(data: &[u8], key: &[u8], iv: &[u8]) -> Result<Vec<u8>, CryptoError> {
    ige_decrypt_checked(data, key, iv)
}

pub fn aes256_ctr_process(data: &[u8], key: &[u8], iv: &[u8], byte_offset: u64) -> Result<Vec<u8>, CryptoError> {
    ctr_process_checked(data, key, iv, byte_offset)
}

pub fn hkdf_sha512_expand(prk: &[u8], info: &[u8], len: usize) -> Result<Vec<u8>, CryptoError> {
    hkdf_expand_checked(prk, info, len)
}

pub fn pbkdf2_sha256(password: &[u8], salt: &[u8], iterations: usize, dk_len: usize) -> Result<Vec<u8>, CryptoError> {
    pbkdf2_sha256_checked(password, salt, iterations, dk_len)
}

pub fn mod_pow(base_hex: &str, exp_hex: &str, mod_hex: &str) -> Result<String, CryptoError> {
    mod_pow_hex_checked(base_hex, exp_hex, mod_hex)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn crypto_error_display_covers_all_variants() {
        let variants = [
            CryptoError::InvalidKeyLength,
            CryptoError::InvalidIvLength,
            CryptoError::InputNotAligned,
            CryptoError::EmptyHex,
            CryptoError::InvalidHexChar,
            CryptoError::DivisionByZero,
            CryptoError::ModulusIsZero,
            CryptoError::ZeroIterations,
            CryptoError::TooManyIterations,
            CryptoError::DerivedKeyTooLong,
            CryptoError::RandomTooLarge,
            CryptoError::AuthenticationFailure,
            CryptoError::NoModularInverse,
            CryptoError::BlindingExhausted,
            CryptoError::OperandTooLarge,
            CryptoError::EntropyFailure,
            CryptoError::InvalidRounds,
            CryptoError::ArithmeticViolation,
            CryptoError::InvalidKeyMaterial,
            CryptoError::InvalidArgument,
            CryptoError::InvalidLength,
        ];
        for e in variants {
            let s = e.to_string();
            assert!(!s.is_empty());
            assert_ne!(s, format!("{:?}", e));
        }
    }

    #[test]
    fn private_helpers_cover_edge_branches() {
        assert!(eq_limb(&[], 0));
        assert!(!eq_limb(&[], 1));
        assert!(eq_limb(&[0, 0], 0));
        assert!(eq_limb(&[5], 5));
        assert!(!eq_limb(&[5], 6));
        assert!(!eq_limb(&[0, 5], 5));
        assert_eq!(sub_one(&[0, 2]), vec![Limb::MAX, 1]);
    }

    #[test]
    fn get_random_bytes_native_path() {
        assert_eq!(get_random_bytes(0).unwrap(), Vec::<u8>::new());
        assert_eq!(get_random_bytes(32).unwrap().len(), 32);
        assert_eq!(get_random_bytes(MAX_RANDOM_BYTES + 1).unwrap_err(), CryptoError::RandomTooLarge);
    }

    #[test]
    fn blinding_retry_and_exhaustion_paths() {
        let base = [5u64];
        let exp = [3u64, 1u64];
        let modulus = [15u64];
        set_test_random_byte(Some(5));
        let r = mod_pow_auto(&base, &exp, &modulus);
        set_test_random_byte(None);
        assert_eq!(r.unwrap_err(), CryptoError::BlindingExhausted);
    }

    #[test]
    fn blinding_skips_non_coprime_candidates() {
        let base = [5u64];
        let exp = [3u64, 1u64];
        let modulus = [15u64];
        set_test_random_byte(Some(0));
        let r = mod_pow_auto(&base, &exp, &modulus);
        set_test_random_byte(None);
        assert_eq!(r.unwrap_err(), CryptoError::BlindingExhausted);
    }

    #[test]
    fn random_range_exhaustion_path() {
        let n = bigint::hex_to_limbs("7fffffffffffffffffffffffffffffff").unwrap();
        set_test_random_byte(Some(0xff));
        let r = miller_rabin(&n, 1);
        set_test_random_byte(None);
        assert_eq!(r.unwrap_err(), CryptoError::EntropyFailure);
    }

    #[test]
    fn cbc_open_rejects_short_sealed() {
        let key = [1u8; 32];
        assert_eq!(cbc_open_checked(&key, &key, &[0u8; 47]).unwrap_err(), CryptoError::AuthenticationFailure);
    }

    #[test]
    fn public_wrappers_route_to_checked_implementations() {
        let key = [3u8; 32];
        let iv16 = [4u8; 16];
        let iv32 = [5u8; 32];
        let data = [6u8; 32];
        let mac = [7u8; 32];
        let ecb = aes256_ecb_encrypt(&key, &data).unwrap();
        assert_eq!(aes256_ecb_decrypt(&key, &ecb).unwrap(), data.to_vec());
        let cbc = aes256_cbc_encrypt(&key, &iv16, &data).unwrap();
        assert_eq!(aes256_cbc_decrypt(&key, &iv16, &cbc).unwrap(), data.to_vec());
        let etm = aes256_cbc_encrypt_etm(&mac, &key, &iv16, &data).unwrap();
        assert_eq!(aes256_cbc_decrypt_etm(&mac, &key, &iv16, &etm).unwrap(), data.to_vec());
        let sealed = aes256_cbc_seal(&mac, &key, &data).unwrap();
        assert_eq!(aes256_cbc_open(&mac, &key, &sealed).unwrap(), data.to_vec());
        let ige = aes256_ige_encrypt(&data, &key, &iv32).unwrap();
        assert_eq!(aes256_ige_decrypt(&ige, &key, &iv32).unwrap(), data.to_vec());
        let ctr = aes256_ctr_process(&data, &key, &iv16, 3).unwrap();
        assert_eq!(aes256_ctr_process(&ctr, &key, &iv16, 3).unwrap(), data.to_vec());
        assert_eq!(hkdf_sha512_expand(&[9u8; 64], b"info", 64).unwrap().len(), 64);
        assert_eq!(pbkdf2_sha256(b"pw", b"salt", 2, 32).unwrap().len(), 32);
        assert_eq!(mod_pow("02", "0a", "03e8").unwrap(), "18");
    }
}
