use crate::CryptoError;

std::thread_local! {
    static LAST_ERR: std::cell::RefCell<Option<Vec<u8>>> = const { std::cell::RefCell::new(None) };
}

fn set_err(msg: &str) {
    LAST_ERR.with(|e| *e.borrow_mut() = Some(msg.as_bytes().to_vec()));
}

fn pack(ptr: usize, len: u32) -> u64 {
    ((len as u64) << 32) | (ptr as u64 & 0xffff_ffff)
}

fn box_vec(mut v: Vec<u8>) -> u64 {
    v.shrink_to_fit();
    let len = v.len() as u32;
    let mut v = core::mem::ManuallyDrop::new(v);
    pack(v.as_mut_ptr() as usize, len)
}

fn read_err() -> u64 {
    LAST_ERR.with(|e| match e.borrow_mut().take() {
        Some(v) => box_vec(v),
        None => 0,
    })
}

fn bytes_from(ptr: u32, len: u32) -> &'static [u8] {
    if len == 0 {
        return &[];
    }
    assert!(ptr != 0, "crypton: null pointer argument");
    let limit = core::arch::wasm32::memory_size::<0>() << 16;
    assert!(
        (ptr as usize) <= limit && (len as usize) <= limit - (ptr as usize),
        "crypton: pointer or length outside wasm memory"
    );
    unsafe { core::slice::from_raw_parts(ptr as *const u8, len as usize) }
}

fn str_from(ptr: u32, len: u32) -> &'static str {
    if len == 0 {
        return "";
    }
    match core::str::from_utf8(bytes_from(ptr, len)) {
        Ok(s) => s,
        Err(_) => panic!("crypton: invalid utf-8 argument"),
    }
}

fn bytes_of(v: Vec<u8>) -> u64 {
    box_vec(v)
}

fn hex_of(s: String) -> u64 {
    box_vec(s.into_bytes())
}

fn run_bool(r: Result<bool, CryptoError>) -> u8 {
    match r {
        Ok(true) => 1,
        Ok(false) => 0,
        Err(e) => {
            set_err(&e.to_string());
            2
        }
    }
}

fn run_bytes(r: Result<Vec<u8>, CryptoError>) -> u64 {
    match r {
        Ok(v) => bytes_of(v),
        Err(e) => {
            set_err(&e.to_string());
            0
        }
    }
}

fn run_hex(r: Result<String, CryptoError>) -> u64 {
    match r {
        Ok(s) => hex_of(s),
        Err(e) => {
            set_err(&e.to_string());
            0
        }
    }
}

#[no_mangle]
pub extern "C" fn crypton_alloc(len: u32) -> u64 {
    let mut v: Vec<u8> = Vec::with_capacity(len as usize);
    let ptr = v.as_mut_ptr() as usize;
    core::mem::forget(v);
    pack(ptr, len)
}

#[no_mangle]
pub extern "C" fn crypton_free(ptr: u32, len: u32) {
    if ptr == 0 || len == 0 {
        return;
    }
    unsafe {
        let mut v = Vec::from_raw_parts(ptr as *mut u8, len as usize, len as usize);
        crate::wipe(&mut v);
        drop(v);
    }
}

#[no_mangle]
pub extern "C" fn crypton_err() -> u64 {
    read_err()
}

#[no_mangle]
pub extern "C" fn crypton_get_random_bytes(len: u32) -> u64 {
    match crate::get_random_bytes(len as usize) {
        Ok(v) => bytes_of(v),
        Err(e) => {
            set_err(&e.to_string());
            0
        }
    }
}

#[no_mangle]
pub extern "C" fn crypton_sha1(ptr: u32, len: u32) -> u64 {
    bytes_of(crate::hashes::sha1(bytes_from(ptr, len)).to_vec())
}

#[no_mangle]
pub extern "C" fn crypton_sha256(ptr: u32, len: u32) -> u64 {
    bytes_of(crate::hashes::sha256(bytes_from(ptr, len)).to_vec())
}

#[no_mangle]
pub extern "C" fn crypton_sha512(ptr: u32, len: u32) -> u64 {
    bytes_of(crate::hashes::sha512(bytes_from(ptr, len)).to_vec())
}

#[no_mangle]
pub extern "C" fn crypton_hmac_sha256(k_ptr: u32, k_len: u32, d_ptr: u32, d_len: u32) -> u64 {
    bytes_of(crate::hmac_sha256(bytes_from(k_ptr, k_len), bytes_from(d_ptr, d_len)))
}

#[no_mangle]
pub extern "C" fn crypton_hmac_sha512(k_ptr: u32, k_len: u32, d_ptr: u32, d_len: u32) -> u64 {
    bytes_of(crate::hmac_sha512(bytes_from(k_ptr, k_len), bytes_from(d_ptr, d_len)))
}

#[no_mangle]
pub extern "C" fn crypton_hkdf_sha512_extract(salt_ptr: u32, salt_len: u32, ikm_ptr: u32, ikm_len: u32) -> u64 {
    bytes_of(crate::hmac_sha512(bytes_from(salt_ptr, salt_len), bytes_from(ikm_ptr, ikm_len)))
}

#[no_mangle]
pub extern "C" fn crypton_hkdf_sha512_expand(prk_ptr: u32, prk_len: u32, info_ptr: u32, info_len: u32, len: u32) -> u64 {
    run_bytes(crate::hkdf_expand_checked(bytes_from(prk_ptr, prk_len), bytes_from(info_ptr, info_len), len as usize))
}

#[no_mangle]
pub extern "C" fn crypton_pbkdf2_sha256(pw_ptr: u32, pw_len: u32, salt_ptr: u32, salt_len: u32, iters: u32, dk_len: u32) -> u64 {
    run_bytes(crate::pbkdf2_sha256_checked(
        bytes_from(pw_ptr, pw_len),
        bytes_from(salt_ptr, salt_len),
        iters as usize,
        dk_len as usize,
    ))
}

#[no_mangle]
pub extern "C" fn crypton_mod_pow(b_ptr: u32, b_len: u32, e_ptr: u32, e_len: u32, m_ptr: u32, m_len: u32) -> u64 {
    run_hex(crate::mod_pow_hex_checked(
        str_from(b_ptr, b_len),
        str_from(e_ptr, e_len),
        str_from(m_ptr, m_len),
    ))
}

#[no_mangle]
pub extern "C" fn crypton_is_probably_prime(n_ptr: u32, n_len: u32, rounds: u32) -> u8 {
    run_bool(crate::is_probably_prime_checked(str_from(n_ptr, n_len), rounds))
}

#[no_mangle]
pub extern "C" fn crypton_aes256_ecb_encrypt(k_ptr: u32, k_len: u32, d_ptr: u32, d_len: u32) -> u64 {
    run_bytes(crate::ecb_encrypt_checked(bytes_from(k_ptr, k_len), bytes_from(d_ptr, d_len)))
}

#[no_mangle]
pub extern "C" fn crypton_aes256_ecb_decrypt(k_ptr: u32, k_len: u32, d_ptr: u32, d_len: u32) -> u64 {
    run_bytes(crate::ecb_decrypt_checked(bytes_from(k_ptr, k_len), bytes_from(d_ptr, d_len)))
}

#[no_mangle]
pub extern "C" fn crypton_aes256_cbc_encrypt(k_ptr: u32, k_len: u32, iv_ptr: u32, iv_len: u32, d_ptr: u32, d_len: u32) -> u64 {
    run_bytes(crate::cbc_encrypt_checked(bytes_from(k_ptr, k_len), bytes_from(iv_ptr, iv_len), bytes_from(d_ptr, d_len)))
}

#[no_mangle]
pub extern "C" fn crypton_aes256_cbc_decrypt(k_ptr: u32, k_len: u32, iv_ptr: u32, iv_len: u32, d_ptr: u32, d_len: u32) -> u64 {
    run_bytes(crate::cbc_decrypt_checked(bytes_from(k_ptr, k_len), bytes_from(iv_ptr, iv_len), bytes_from(d_ptr, d_len)))
}

#[no_mangle]
pub extern "C" fn crypton_aes256_cbc_encrypt_etm(mk_ptr: u32, mk_len: u32, ek_ptr: u32, ek_len: u32, iv_ptr: u32, iv_len: u32, d_ptr: u32, d_len: u32) -> u64 {
    run_bytes(crate::cbc_encrypt_etm_checked(
        bytes_from(mk_ptr, mk_len),
        bytes_from(ek_ptr, ek_len),
        bytes_from(iv_ptr, iv_len),
        bytes_from(d_ptr, d_len),
    ))
}

#[no_mangle]
pub extern "C" fn crypton_aes256_cbc_decrypt_etm(mk_ptr: u32, mk_len: u32, ek_ptr: u32, ek_len: u32, iv_ptr: u32, iv_len: u32, d_ptr: u32, d_len: u32) -> u64 {
    run_bytes(crate::cbc_decrypt_etm_checked(
        bytes_from(mk_ptr, mk_len),
        bytes_from(ek_ptr, ek_len),
        bytes_from(iv_ptr, iv_len),
        bytes_from(d_ptr, d_len),
    ))
}

#[no_mangle]
pub extern "C" fn crypton_aes256_cbc_seal(mk_ptr: u32, mk_len: u32, ek_ptr: u32, ek_len: u32, d_ptr: u32, d_len: u32) -> u64 {
    run_bytes(crate::cbc_seal_checked(bytes_from(mk_ptr, mk_len), bytes_from(ek_ptr, ek_len), bytes_from(d_ptr, d_len)))
}

#[no_mangle]
pub extern "C" fn crypton_aes256_cbc_open(mk_ptr: u32, mk_len: u32, ek_ptr: u32, ek_len: u32, d_ptr: u32, d_len: u32) -> u64 {
    run_bytes(crate::cbc_open_checked(bytes_from(mk_ptr, mk_len), bytes_from(ek_ptr, ek_len), bytes_from(d_ptr, d_len)))
}

#[no_mangle]
pub extern "C" fn crypton_aes256_ige_encrypt(d_ptr: u32, d_len: u32, k_ptr: u32, k_len: u32, iv_ptr: u32, iv_len: u32) -> u64 {
    run_bytes(crate::ige_encrypt_checked(bytes_from(d_ptr, d_len), bytes_from(k_ptr, k_len), bytes_from(iv_ptr, iv_len)))
}

#[no_mangle]
pub extern "C" fn crypton_aes256_ige_decrypt(d_ptr: u32, d_len: u32, k_ptr: u32, k_len: u32, iv_ptr: u32, iv_len: u32) -> u64 {
    run_bytes(crate::ige_decrypt_checked(bytes_from(d_ptr, d_len), bytes_from(k_ptr, k_len), bytes_from(iv_ptr, iv_len)))
}

#[no_mangle]
pub extern "C" fn crypton_aes256_ctr_process(d_ptr: u32, d_len: u32, k_ptr: u32, k_len: u32, iv_ptr: u32, iv_len: u32, byte_offset: u64) -> u64 {
    run_bytes(crate::ctr_process_checked(
        bytes_from(d_ptr, d_len),
        bytes_from(k_ptr, k_len),
        bytes_from(iv_ptr, iv_len),
        byte_offset,
    ))
}

fn to_array<const N: usize>(b: &[u8]) -> Result<[u8; N], CryptoError> {
    b.try_into().map_err(|_| CryptoError::InvalidKeyLength)
}

fn mlkem768_keygen() -> Result<Vec<u8>, CryptoError> {
    let (ek, dk) = crate::mlkem::keygen().ok_or(CryptoError::EntropyFailure)?;
    let mut out = Vec::with_capacity(ek.len() + dk.len());
    out.extend_from_slice(&ek);
    out.extend_from_slice(&dk);
    Ok(out)
}

fn mlkem768_encaps(ek: &[u8], m: &[u8]) -> Result<Vec<u8>, CryptoError> {
    let ek: [u8; crate::mlkem::EK_BYTES] = to_array(ek)?;
    let m: [u8; crate::mlkem::SS_BYTES] = to_array(m)?;
    let (ct, ss) = crate::mlkem::encaps_derand(&ek, &m).ok_or(CryptoError::InvalidKeyMaterial)?;
    let mut out = Vec::with_capacity(ct.len() + ss.len());
    out.extend_from_slice(&ct);
    out.extend_from_slice(&ss);
    Ok(out)
}

fn mlkem768_decaps(dk: &[u8], ct: &[u8]) -> Result<Vec<u8>, CryptoError> {
    let dk: [u8; crate::mlkem::DK_BYTES] = to_array(dk)?;
    let ct: [u8; crate::mlkem::CT_BYTES] = to_array(ct)?;
    Ok(crate::mlkem::decaps(&dk, &ct).to_vec())
}

fn mldsa65_keygen_from_seed(xi: &[u8]) -> Result<Vec<u8>, CryptoError> {
    let xi: [u8; crate::mldsa::SEED_BYTES] = to_array(xi)?;
    let (pk, sk) = crate::mldsa::keygen_from_seed(&xi);
    let mut out = Vec::with_capacity(pk.len() + sk.len());
    out.extend_from_slice(&pk);
    out.extend_from_slice(&sk);
    Ok(out)
}

fn mldsa65_sign(sk: &[u8], message: &[u8], rnd: &[u8]) -> Result<Vec<u8>, CryptoError> {
    let sk: [u8; crate::mldsa::SK_BYTES] = to_array(sk)?;
    let rnd: [u8; 32] = to_array(rnd)?;
    Ok(crate::mldsa::sign(&sk, message, &rnd).to_vec())
}

fn mldsa65_verify(pk: &[u8], message: &[u8], sig: &[u8]) -> Result<bool, CryptoError> {
    let pk: [u8; crate::mldsa::PK_BYTES] = to_array(pk)?;
    let sig: [u8; crate::mldsa::SIG_BYTES] = to_array(sig)?;
    Ok(crate::mldsa::verify(&pk, message, &sig))
}

#[no_mangle]
pub extern "C" fn crypton_mlkem768_keygen() -> u64 {
    run_bytes(mlkem768_keygen())
}

#[no_mangle]
pub extern "C" fn crypton_mlkem768_encaps(ek_ptr: u32, ek_len: u32, m_ptr: u32, m_len: u32) -> u64 {
    run_bytes(mlkem768_encaps(bytes_from(ek_ptr, ek_len), bytes_from(m_ptr, m_len)))
}

#[no_mangle]
pub extern "C" fn crypton_mlkem768_decaps(dk_ptr: u32, dk_len: u32, ct_ptr: u32, ct_len: u32) -> u64 {
    run_bytes(mlkem768_decaps(bytes_from(dk_ptr, dk_len), bytes_from(ct_ptr, ct_len)))
}

#[no_mangle]
pub extern "C" fn crypton_mldsa65_keygen_from_seed(xi_ptr: u32, xi_len: u32) -> u64 {
    run_bytes(mldsa65_keygen_from_seed(bytes_from(xi_ptr, xi_len)))
}

#[no_mangle]
pub extern "C" fn crypton_mldsa65_sign(sk_ptr: u32, sk_len: u32, msg_ptr: u32, msg_len: u32, rnd_ptr: u32, rnd_len: u32) -> u64 {
    run_bytes(mldsa65_sign(bytes_from(sk_ptr, sk_len), bytes_from(msg_ptr, msg_len), bytes_from(rnd_ptr, rnd_len)))
}

#[no_mangle]
pub extern "C" fn crypton_mldsa65_verify(pk_ptr: u32, pk_len: u32, msg_ptr: u32, msg_len: u32, sig_ptr: u32, sig_len: u32) -> u8 {
    run_bool(mldsa65_verify(bytes_from(pk_ptr, pk_len), bytes_from(msg_ptr, msg_len), bytes_from(sig_ptr, sig_len)))
}
