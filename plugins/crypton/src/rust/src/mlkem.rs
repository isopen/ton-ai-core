use crate::hashes::{sha3_256, sha3_512, shake256, KeccakState};
use crate::CryptoError;

pub const Q: i32 = 3329;
pub const N: usize = 256;
pub const K: usize = 3;
const DU: usize = 10;
const DV: usize = 4;

pub const EK_BYTES: usize = 384 * K + 32;
pub const DK_BYTES: usize = 768 * K + 96;
pub const CT_BYTES: usize = 32 * (DU * K + DV);
pub const SS_BYTES: usize = 32;

type Poly = [i16; N];

fn wipe_polys<const P: usize>(polys: &mut [[i16; N]; P]) {
    for p in polys.iter_mut() {
        crate::wipe(p);
    }
}

const fn pow_mod(base: i32, mut exp: u32, m: i32) -> i16 {
    let mut result: i64 = 1;
    let mut b: i64 = base as i64;
    let modulus = m as i64;
    while exp > 0 {
        if exp & 1 == 1 {
            result = result * b % modulus;
        }
        b = b * b % modulus;
        exp >>= 1;
    }
    result as i16
}

const fn bitrev7(v: u32) -> u32 {
    let mut r = 0;
    let mut x = v;
    let mut i = 0;
    while i < 7 {
        r = (r << 1) | (x & 1);
        x >>= 1;
        i += 1;
    }
    r
}

const fn make_zetas() -> [i16; 128] {
    let mut z = [0i16; 128];
    let mut i = 0;
    while i < 128 {
        z[i] = pow_mod(17, bitrev7(i as u32), Q);
        i += 1;
    }
    z
}

const ZETAS: [i16; 128] = make_zetas();

fn ntt(r: &mut Poly) {
    let mut k = 1;
    let mut len = 128;
    while len >= 2 {
        let mut start = 0;
        while start < N {
            let zeta = ZETAS[k] as i32;
            k += 1;
            for j in start..start + len {
                let t = zeta * r[j + len] as i32 % Q;
                r[j + len] = ((r[j] as i32 - t + Q) % Q) as i16;
                r[j] = ((r[j] as i32 + t) % Q) as i16;
            }
            start += 2 * len;
        }
        len >>= 1;
    }
}

fn invntt(r: &mut Poly) {
    let mut k = 127;
    let mut len = 2;
    while len <= 128 {
        let mut start = 0;
        while start < N {
            let zeta = ZETAS[k] as i32;
            k -= 1;
            for j in start..start + len {
                let t = r[j] as i32;
                r[j] = ((t + r[j + len] as i32) % Q) as i16;
                let diff = (r[j + len] as i32 - t + Q) % Q;
                r[j + len] = (zeta * diff % Q) as i16;
            }
            start += 2 * len;
        }
        len <<= 1;
    }
    for i in 0..N {
        r[i] = (r[i] as i32 * 3303 % Q) as i16;
    }
}

fn basemul(a0: i16, a1: i16, b0: i16, b1: i16, zeta: i16) -> (i16, i16) {
    let z = zeta as i32;
    let t = a1 as i32 * b1 as i32 % Q;
    let c0 = (a0 as i32 * b0 as i32 + z * t).rem_euclid(Q) as i16;
    let c1 = (a0 as i32 * b1 as i32 + a1 as i32 * b0 as i32).rem_euclid(Q) as i16;
    (c0, c1)
}

fn poly_mul_ntt(a: &Poly, b: &Poly) -> Poly {
    let mut out = [0i16; N];
    for i in 0..64 {
        let zeta = ZETAS[64 + i];
        let (c0, c1) = basemul(a[4 * i], a[4 * i + 1], b[4 * i], b[4 * i + 1], zeta);
        out[4 * i] = c0;
        out[4 * i + 1] = c1;
        let (c2, c3) = basemul(a[4 * i + 2], a[4 * i + 3], b[4 * i + 2], b[4 * i + 3], -zeta);
        out[4 * i + 2] = c2;
        out[4 * i + 3] = c3;
    }
    out
}

#[cfg(test)]
fn poly_mul(a: &Poly, b: &Poly) -> Poly {
    let mut ah = *a;
    let mut bh = *b;
    ntt(&mut ah);
    ntt(&mut bh);
    let mut out = poly_mul_ntt(&ah, &bh);
    invntt(&mut out);
    out
}

fn poly_add(a: &Poly, b: &Poly) -> Poly {
    let mut out = [0i16; N];
    for i in 0..N {
        out[i] = ((a[i] as i32 + b[i] as i32) % Q) as i16;
    }
    out
}

fn poly_sub(a: &Poly, b: &Poly) -> Poly {
    let mut out = [0i16; N];
    for i in 0..N {
        out[i] = ((a[i] as i32 - b[i] as i32 + Q) % Q) as i16;
    }
    out
}

fn cbd(buf: &[u8]) -> Poly {
    let mut r = [0i16; N];
    for i in 0..N / 8 {
        let t = u32::from_le_bytes([buf[4 * i], buf[4 * i + 1], buf[4 * i + 2], buf[4 * i + 3]]);
        for j in 0..8 {
            let a = ((t >> (4 * j)) & 1) as i32 + ((t >> (4 * j + 1)) & 1) as i32;
            let b = ((t >> (4 * j + 2)) & 1) as i32 + ((t >> (4 * j + 3)) & 1) as i32;
            r[8 * i + j] = ((a - b + Q) % Q) as i16;
        }
    }
    r
}

fn sample_ntt(seed: &[u8], x: u8, y: u8) -> Poly {
    let mut input = [0u8; 34];
    input[..32].copy_from_slice(&seed[..32]);
    input[32] = x;
    input[33] = y;
    let mut st = KeccakState::new(168);
    st.absorb(&input);
    st.pad(0x1f);
    let mut r = [0i16; N];
    let mut filled = 0;
    let mut block = [0u8; 168];
    while filled < N {
        st.squeeze(&mut block);
        let mut i = 0;
        while i + 3 <= block.len() && filled < N {
            let b0 = block[i] as i32;
            let b1 = block[i + 1] as i32;
            let b2 = block[i + 2] as i32;
            let d1 = b0 | ((b1 & 0x0f) << 8);
            let d2 = (b1 >> 4) | (b2 << 4);
            if d1 < Q {
                r[filled] = d1 as i16;
                filled += 1;
                if filled == N {
                    break;
                }
            }
            if d2 < Q {
                r[filled] = d2 as i16;
                filled += 1;
            }
            i += 3;
        }
    }
    r
}

fn prf(seed: &[u8; 32], nonce: u8) -> Poly {
    let mut input = [0u8; 33];
    input[..32].copy_from_slice(seed);
    input[32] = nonce;
    let mut out = [0u8; 128];
    shake256(&input, &mut out);
    let poly = cbd(&out);
    crate::wipe(&mut input);
    crate::wipe(&mut out);
    poly
}

fn encode12(p: &Poly, out: &mut [u8]) {
    for i in 0..N / 2 {
        let t0 = p[2 * i] as u32;
        let t1 = p[2 * i + 1] as u32;
        out[3 * i] = t0 as u8;
        out[3 * i + 1] = ((t0 >> 8) | (t1 << 4)) as u8;
        out[3 * i + 2] = (t1 >> 4) as u8;
    }
}

fn decode12(input: &[u8]) -> Poly {
    let mut r = [0i16; N];
    for i in 0..N / 2 {
        let b0 = input[3 * i] as u16;
        let b1 = input[3 * i + 1] as u16;
        let b2 = input[3 * i + 2] as u16;
        r[2 * i] = (b0 | ((b1 & 0x0f) << 8)) as i16;
        r[2 * i + 1] = ((b1 >> 4) | (b2 << 4)) as i16;
    }
    r
}

fn encode_valid(input: &[u8]) -> bool {
    for i in 0..N / 2 {
        let b0 = input[3 * i] as u16;
        let b1 = input[3 * i + 1] as u16;
        let b2 = input[3 * i + 2] as u16;
        if (b0 | ((b1 & 0x0f) << 8)) >= Q as u16 {
            return false;
        }
        if ((b1 >> 4) | (b2 << 4)) >= Q as u16 {
            return false;
        }
    }
    true
}

fn compress(p: &Poly, d: usize) -> Poly {
    let mut out = [0i16; N];
    let mask = (1u32 << d) - 1;
    for i in 0..N {
        let v = p[i] as u32;
        out[i] = ((((v << d) + (Q as u32 / 2)) / Q as u32) & mask) as i16;
    }
    out
}

fn decompress(p: &Poly, d: usize) -> Poly {
    let mut out = [0i16; N];
    for i in 0..N {
        let v = p[i] as u32;
        out[i] = (((v * Q as u32) + (1 << (d - 1))) >> d) as i16;
    }
    out
}

fn compress_encode(p: &Poly, d: usize, out: &mut [u8]) {
    let c = compress(p, d);
    if d == 10 {
        for i in 0..N / 4 {
            let u = (c[4 * i] as u64)
                | ((c[4 * i + 1] as u64) << 10)
                | ((c[4 * i + 2] as u64) << 20)
                | ((c[4 * i + 3] as u64) << 30);
            out[5 * i] = u as u8;
            out[5 * i + 1] = (u >> 8) as u8;
            out[5 * i + 2] = (u >> 16) as u8;
            out[5 * i + 3] = (u >> 24) as u8;
            out[5 * i + 4] = (u >> 32) as u8;
        }
    } else {
        for i in 0..N / 2 {
            out[i] = ((c[2 * i] as u8) | ((c[2 * i + 1] as u8) << 4)) as u8;
        }
    }
}

fn decode_decompress(input: &[u8], d: usize) -> Poly {
    let mut c = [0i16; N];
    if d == 10 {
        for i in 0..N / 4 {
            let u = (input[5 * i] as u64)
                | ((input[5 * i + 1] as u64) << 8)
                | ((input[5 * i + 2] as u64) << 16)
                | ((input[5 * i + 3] as u64) << 24)
                | ((input[5 * i + 4] as u64) << 32);
            for j in 0..4 {
                c[4 * i + j] = ((u >> (10 * j)) & 0x3ff) as i16;
            }
        }
    } else {
        for i in 0..N / 2 {
            c[2 * i] = (input[i] & 0x0f) as i16;
            c[2 * i + 1] = (input[i] >> 4) as i16;
        }
    }
    decompress(&c, d)
}

fn msg_to_poly(m: &[u8; 32]) -> Poly {
    let mut r = [0i16; N];
    for i in 0..32 {
        for j in 0..8 {
            if (m[i] >> j) & 1 == 1 {
                r[8 * i + j] = 1665;
            }
        }
    }
    r
}

fn poly_to_msg(p: &Poly) -> [u8; 32] {
    let mut m = [0u8; 32];
    for i in 0..N {
        let bit = ((((p[i] as u32) << 1) + (Q as u32 / 2)) / Q as u32) & 1;
        m[i / 8] |= (bit as u8) << (i % 8);
    }
    m
}

fn matrix_at(a: &[[Poly; K]; K], i: usize, j: usize) -> Poly {
    a[i][j]
}

fn k_pke_keygen(d: &[u8; 32]) -> ([u8; EK_BYTES], [u8; 384 * K]) {
    let mut g_in = [0u8; 33];
    g_in[..32].copy_from_slice(d);
    g_in[32] = K as u8;
    let mut g = sha3_512(&g_in);
    let mut rho = [0u8; 32];
    let mut sigma = [0u8; 32];
    rho.copy_from_slice(&g[..32]);
    sigma.copy_from_slice(&g[32..]);

    let mut a = [[[0i16; N]; K]; K];
    for i in 0..K {
        for j in 0..K {
            a[i][j] = sample_ntt(&rho, j as u8, i as u8);
        }
    }

    let mut s = [[0i16; N]; K];
    let mut e = [[0i16; N]; K];
    for i in 0..K {
        s[i] = prf(&sigma, i as u8);
        e[i] = prf(&sigma, (K + i) as u8);
        ntt(&mut s[i]);
        ntt(&mut e[i]);
    }

    let mut t = [[0i16; N]; K];
    for i in 0..K {
        t[i] = e[i];
        for j in 0..K {
            let prod = poly_mul_ntt(&matrix_at(&a, i, j), &s[j]);
            t[i] = poly_add(&t[i], &prod);
        }
    }

    let mut ek = [0u8; EK_BYTES];
    for i in 0..K {
        encode12(&t[i], &mut ek[384 * i..384 * (i + 1)]);
    }
    ek[384 * K..].copy_from_slice(&rho);

    let mut dk = [0u8; 384 * K];
    for i in 0..K {
        encode12(&s[i], &mut dk[384 * i..384 * (i + 1)]);
    }
    wipe_polys(&mut s);
    wipe_polys(&mut e);
    crate::wipe(&mut g_in);
    crate::wipe(&mut g);
    crate::wipe(&mut sigma);
    (ek, dk)
}

fn k_pke_encrypt(ek: &[u8; EK_BYTES], m: &[u8; 32], r: &[u8; 32]) -> [u8; CT_BYTES] {
    let mut t = [[0i16; N]; K];
    for i in 0..K {
        t[i] = decode12(&ek[384 * i..384 * (i + 1)]);
    }
    let mut rho = [0u8; 32];
    rho.copy_from_slice(&ek[384 * K..]);

    let mut r_hat = [[0i16; N]; K];
    let mut e1 = [[0i16; N]; K];
    for i in 0..K {
        r_hat[i] = prf(r, i as u8);
        ntt(&mut r_hat[i]);
        e1[i] = prf(r, (K + i) as u8);
    }
    let mut e2 = prf(r, (2 * K) as u8);

    let mut u = [[0i16; N]; K];
    for i in 0..K {
        let mut acc = [0i16; N];
        for j in 0..K {
            let at = sample_ntt(&rho, i as u8, j as u8);
            let prod = poly_mul_ntt(&at, &r_hat[j]);
            acc = poly_add(&acc, &prod);
        }
        invntt(&mut acc);
        u[i] = poly_add(&acc, &e1[i]);
    }

    let mut v = [0i16; N];
    for i in 0..K {
        let prod = poly_mul_ntt(&t[i], &r_hat[i]);
        v = poly_add(&v, &prod);
    }
    invntt(&mut v);
    v = poly_add(&v, &e2);
    v = poly_add(&v, &msg_to_poly(m));

    let mut ct = [0u8; CT_BYTES];
    for i in 0..K {
        compress_encode(&u[i], DU, &mut ct[320 * i..320 * (i + 1)]);
    }
    compress_encode(&v, DV, &mut ct[320 * K..]);
    wipe_polys(&mut r_hat);
    wipe_polys(&mut e1);
    crate::wipe(&mut e2);
    ct
}

fn k_pke_decrypt(dk: &[u8; 384 * K], ct: &[u8; CT_BYTES]) -> [u8; 32] {
    let mut s = [[0i16; N]; K];
    for i in 0..K {
        s[i] = decode12(&dk[384 * i..384 * (i + 1)]);
    }
    let mut u = [[0i16; N]; K];
    for i in 0..K {
        u[i] = decode_decompress(&ct[320 * i..320 * (i + 1)], DU);
    }
    let mut v = decode_decompress(&ct[320 * K..], DV);

    let mut acc = [0i16; N];
    for i in 0..K {
        let mut uh = u[i];
        ntt(&mut uh);
        let prod = poly_mul_ntt(&s[i], &uh);
        acc = poly_add(&acc, &prod);
    }
    invntt(&mut acc);
    let mut w = poly_sub(&v, &acc);
    let m = poly_to_msg(&w);
    wipe_polys(&mut s);
    wipe_polys(&mut u);
    crate::wipe(&mut acc);
    crate::wipe(&mut v);
    crate::wipe(&mut w);
    m
}

pub fn keygen_derand(d: &[u8; 32], z: &[u8; 32]) -> ([u8; EK_BYTES], [u8; DK_BYTES]) {
    let (ek, mut dk_pke) = k_pke_keygen(d);
    let mut dk = [0u8; DK_BYTES];
    dk[..384 * K].copy_from_slice(&dk_pke);
    dk[384 * K..384 * K + EK_BYTES].copy_from_slice(&ek);
    let h = sha3_256(&ek);
    dk[384 * K + EK_BYTES..384 * K + EK_BYTES + 32].copy_from_slice(&h);
    dk[384 * K + EK_BYTES + 32..].copy_from_slice(z);
    crate::wipe(&mut dk_pke);
    (ek, dk)
}

pub fn encaps_derand(ek: &[u8; EK_BYTES], m: &[u8; 32]) -> Option<([u8; CT_BYTES], [u8; 32])> {
    for i in 0..K {
        if !encode_valid(&ek[384 * i..384 * (i + 1)]) {
            return None;
        }
    }
    let h = sha3_256(ek);
    let mut g_in = [0u8; 64];
    g_in[..32].copy_from_slice(m);
    g_in[32..].copy_from_slice(&h);
    let mut g = sha3_512(&g_in);
    let mut k = [0u8; 32];
    let mut r = [0u8; 32];
    k.copy_from_slice(&g[..32]);
    r.copy_from_slice(&g[32..]);
    let ct = k_pke_encrypt(ek, m, &r);
    crate::wipe(&mut g);
    crate::wipe(&mut g_in);
    crate::wipe(&mut r);
    Some((ct, k))
}

pub fn decaps(dk: &[u8; DK_BYTES], ct: &[u8; CT_BYTES]) -> Result<[u8; 32], CryptoError> {
    let mut dk_pke = [0u8; 384 * K];
    dk_pke.copy_from_slice(&dk[..384 * K]);
    let mut ek = [0u8; EK_BYTES];
    ek.copy_from_slice(&dk[384 * K..384 * K + EK_BYTES]);
    let mut h = [0u8; 32];
    h.copy_from_slice(&dk[384 * K + EK_BYTES..384 * K + EK_BYTES + 32]);
    let mut z = [0u8; 32];
    z.copy_from_slice(&dk[384 * K + EK_BYTES + 32..]);

    if sha3_256(&ek) != h {
        crate::wipe(&mut dk_pke);
        crate::wipe(&mut ek);
        crate::wipe(&mut h);
        crate::wipe(&mut z);
        return Err(CryptoError::InvalidKeyMaterial);
    }

    let mut m = k_pke_decrypt(&dk_pke, ct);
    let mut g_in = [0u8; 64];
    g_in[..32].copy_from_slice(&m);
    g_in[32..].copy_from_slice(&h);
    let mut g = sha3_512(&g_in);
    let mut k = [0u8; 32];
    let mut r = [0u8; 32];
    k.copy_from_slice(&g[..32]);
    r.copy_from_slice(&g[32..]);
    let mut ct_check = k_pke_encrypt(&ek, &m, &r);
    let mut k_reject = [0u8; 32];
    let mut j_in = [0u8; 32 + CT_BYTES];
    j_in[..32].copy_from_slice(&z);
    j_in[32..].copy_from_slice(ct);
    shake256(&j_in, &mut k_reject);
    let mask = 0u8.wrapping_sub(crate::ct_eq(&ct_check, ct) as u8);
    for i in 0..32 {
        k[i] = (k[i] & mask) | (k_reject[i] & !mask);
    }
    crate::wipe(&mut j_in);
    crate::wipe(&mut k_reject);
    crate::wipe(&mut dk_pke);
    crate::wipe(&mut ek);
    crate::wipe(&mut h);
    crate::wipe(&mut z);
    crate::wipe(&mut m);
    crate::wipe(&mut g);
    crate::wipe(&mut g_in);
    crate::wipe(&mut r);
    crate::wipe(&mut ct_check);
    Ok(k)
}

pub fn keygen() -> Option<([u8; EK_BYTES], [u8; DK_BYTES])> {
    let mut random = crate::get_random_bytes(64).ok()?;
    let mut d = [0u8; 32];
    let mut z = [0u8; 32];
    d.copy_from_slice(&random[..32]);
    z.copy_from_slice(&random[32..]);
    let out = keygen_derand(&d, &z);
    crate::wipe(&mut random);
    crate::wipe(&mut d);
    crate::wipe(&mut z);
    Some(out)
}

pub fn encaps(ek: &[u8; EK_BYTES]) -> Option<([u8; CT_BYTES], [u8; 32])> {
    let mut random = crate::get_random_bytes(32).ok()?;
    let mut m = [0u8; 32];
    m.copy_from_slice(&random);
    let out = encaps_derand(ek, &m);
    crate::wipe(&mut random);
    crate::wipe(&mut m);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::hashes::{sha3_256, sha3_512, shake128, shake256};

    fn hex(bytes: &[u8]) -> String {
        const D: &[u8; 16] = b"0123456789abcdef";
        let mut s = String::new();
        for &b in bytes {
            s.push(D[(b >> 4) as usize] as char);
            s.push(D[(b & 15) as usize] as char);
        }
        s
    }

    #[test]
    fn keccak_vectors() {
        assert_eq!(hex(&sha3_256(b"")), "a7ffc6f8bf1ed76651c14756a061d662f580ff4de43b49fa82d80a4b80f8434a");
        assert_eq!(hex(&sha3_256(b"abc")), "3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532");
        assert_eq!(
            hex(&sha3_512(b"")),
            "a69f73cca23a9ac5c8b567dc185a756e97c982164fe25859e0d1dcc1475c80a615b2123af1f5f94c11e3e9402c3ac558f500199d95b6d3e301758586281dcd26"
        );
        let mut out = [0u8; 32];
        shake128(b"", &mut out);
        assert_eq!(hex(&out), "7f9c2ba4e88f827d616045507605853ed73b8093f6efbc88eb1a6eacfa66ef26");
        let mut out2 = [0u8; 32];
        shake256(b"", &mut out2);
        assert_eq!(hex(&out2), "46b9dd2b0ba88d13233b3feb743eeb243fcd52ea62b81b82b50c27646ed5762f");
    }

    fn next(state: &mut u32) -> u32 {
        let mut x = *state;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        *state = x;
        x
    }

    fn random_poly(state: &mut u32) -> Poly {
        let mut p = [0i16; N];
        for value in p.iter_mut() {
            *value = (next(state) % Q as u32) as i16;
        }
        p
    }

    fn schoolbook(a: &Poly, b: &Poly) -> Poly {
        let mut r = [0i32; N];
        for i in 0..N {
            for j in 0..N {
                let prod = a[i] as i32 * b[j] as i32;
                let k = i + j;
                if k < N {
                    r[k] += prod;
                } else {
                    r[k - N] -= prod;
                }
            }
        }
        let mut out = [0i16; N];
        for i in 0..N {
            out[i] = r[i].rem_euclid(Q) as i16;
        }
        out
    }

    #[test]
    fn ntt_multiplication_matches_schoolbook() {
        let mut state = 0x1234_5678u32;
        for _ in 0..4 {
            let a = random_poly(&mut state);
            let b = random_poly(&mut state);
            assert_eq!(poly_mul(&a, &b), schoolbook(&a, &b));
        }
    }

    #[test]
    fn mlkem_roundtrip_rejection_and_determinism() {
        let d = [7u8; 32];
        let z = [9u8; 32];
        let m = [3u8; 32];
        let (ek, dk) = keygen_derand(&d, &z);
        assert_eq!(keygen_derand(&d, &z), (ek, dk));
        let (ct, ss) = encaps_derand(&ek, &m).expect("valid encapsulation key");
        assert_eq!(encaps_derand(&ek, &m).unwrap(), (ct, ss));
        assert_eq!(decaps(&dk, &ct).unwrap(), ss);
        let mut bad = ct;
        bad[0] ^= 1;
        let rejected = decaps(&dk, &bad).unwrap();
        assert_ne!(rejected, ss);
        assert_eq!(rejected, decaps(&dk, &bad).unwrap());
    }
}

#[cfg(test)]
mod extra_tests {
    use super::*;

    #[test]
    fn const_helpers_run_at_runtime() {
        assert_eq!(pow_mod(17, 0, Q), 1);
        assert_eq!(pow_mod(17, 1, Q), 17);
        assert_eq!(bitrev7(0), 0);
        assert_eq!(bitrev7(1), 64);
        let z = make_zetas();
        assert_eq!(z[0], 1);
        assert_eq!(z[1], pow_mod(17, 64, Q));
    }

    #[test]
    fn keygen_encaps_decaps_roundtrip() {
        let (ek, dk) = keygen().unwrap();
        let (ct, ss) = encaps(&ek).unwrap();
        assert_eq!(decaps(&dk, &ct).unwrap(), ss);
    }

    #[test]
    fn decaps_rejects_inconsistent_decapsulation_key() {
        let (_, dk) = keygen().unwrap();
        let (ct, _) = encaps(&keygen().unwrap().0).unwrap();
        let mut bad = dk;
        bad[384 * K + 10] ^= 1;
        assert_eq!(decaps(&bad, &ct), Err(crate::CryptoError::InvalidKeyMaterial));
    }

    #[test]
    fn encaps_rejects_invalid_ek() {
        let mut ek = [0u8; EK_BYTES];
        ek[0] = 0x01;
        ek[1] = 0x0d;
        assert!(encaps_derand(&ek, &[0u8; 32]).is_none());
        let mut ek2 = [0u8; EK_BYTES];
        ek2[2] = 0xd1;
        assert!(encaps_derand(&ek2, &[0u8; 32]).is_none());
    }
}
