use crate::hashes::{shake256, KeccakState};
use crate::CryptoError;

pub const Q: i32 = 8380417;
pub const N: usize = 256;
const D: usize = 13;
const K: usize = 6;
const L: usize = 5;
const ETA: usize = 4;
const TAU: usize = 49;
const BETA: i32 = 196;
const GAMMA1: i32 = 1 << 19;
const GAMMA2: i32 = (Q - 1) / 32;
const OMEGA: usize = 55;

pub const SEED_BYTES: usize = 32;
pub const CRH_BYTES: usize = 64;
pub const PK_BYTES: usize = 32 + K * 320;
pub const SK_BYTES: usize = 32 + 32 + 64 + L * 128 + K * 128 + K * 416;
pub const SIG_BYTES: usize = 48 + L * 640 + OMEGA + K;

type Poly = [i32; N];

fn wipe_polys<const P: usize>(polys: &mut [[i32; N]; P]) {
    for p in polys.iter_mut() {
        crate::wipe(p);
    }
}

const fn pow_mod(base: i64, mut exp: u32, m: i64) -> i32 {
    let mut result: i64 = 1;
    let mut b = base % m;
    while exp > 0 {
        if exp & 1 == 1 {
            result = result * b % m;
        }
        b = b * b % m;
        exp >>= 1;
    }
    result as i32
}

const fn bitrev8(v: u32) -> u32 {
    let mut r = 0;
    let mut x = v;
    let mut i = 0;
    while i < 8 {
        r = (r << 1) | (x & 1);
        x >>= 1;
        i += 1;
    }
    r
}

const fn make_zetas() -> [i32; 256] {
    let mut z = [0i32; 256];
    let mut i = 0;
    while i < 256 {
        z[i] = pow_mod(1753, bitrev8(i as u32), Q as i64);
        i += 1;
    }
    z
}

const ZETAS: [i32; 256] = make_zetas();

fn mod_q(x: i64) -> i32 {
    let r = x % Q as i64;
    if r < 0 {
        (r + Q as i64) as i32
    } else {
        r as i32
    }
}

fn centered(x: i32) -> i32 {
    let v = if x < 0 { x + Q } else { x };
    if v > Q / 2 {
        v - Q
    } else {
        v
    }
}

fn norm_inf(p: &Poly) -> i32 {
    let mut m = 0;
    for &c in p.iter() {
        let v = centered(c).abs();
        if v > m {
            m = v;
        }
    }
    m
}

fn ntt(a: &mut Poly) {
    let mut k = 0;
    let mut len = 128;
    while len >= 1 {
        let mut start = 0;
        while start < N {
            k += 1;
            let zeta = ZETAS[k] as i64;
            for j in start..start + len {
                let t = mod_q(zeta * a[j + len] as i64);
                a[j + len] = mod_q(a[j] as i64 - t as i64);
                a[j] = mod_q(a[j] as i64 + t as i64);
            }
            start += 2 * len;
        }
        len >>= 1;
    }
}

fn invntt(a: &mut Poly) {
    let mut k = 256;
    let mut len = 1;
    while len < N {
        let mut start = 0;
        while start < N {
            k -= 1;
            let zeta = mod_q(-(ZETAS[k] as i64));
            for j in start..start + len {
                let t = a[j];
                a[j] = mod_q(t as i64 + a[j + len] as i64);
                a[j + len] = mod_q(zeta as i64 * mod_q(t as i64 - a[j + len] as i64) as i64);
            }
            start += 2 * len;
        }
        len <<= 1;
    }
    for c in a.iter_mut() {
        *c = mod_q(*c as i64 * 8347681);
    }
}

fn poly_pointwise(a: &Poly, b: &Poly) -> Poly {
    let mut out = [0i32; N];
    for i in 0..N {
        out[i] = mod_q(a[i] as i64 * b[i] as i64);
    }
    out
}

fn poly_add(a: &Poly, b: &Poly) -> Poly {
    let mut out = [0i32; N];
    for i in 0..N {
        out[i] = mod_q(a[i] as i64 + b[i] as i64);
    }
    out
}

fn poly_sub(a: &Poly, b: &Poly) -> Poly {
    let mut out = [0i32; N];
    for i in 0..N {
        out[i] = mod_q(a[i] as i64 - b[i] as i64);
    }
    out
}

#[cfg(test)]
fn poly_mul(a: &Poly, b: &Poly) -> Poly {
    let mut ah = *a;
    let mut bh = *b;
    ntt(&mut ah);
    ntt(&mut bh);
    let mut out = poly_pointwise(&ah, &bh);
    invntt(&mut out);
    out
}

fn rej_ntt_poly(seed: &[u8], x: u8, y: u8) -> Poly {
    let mut input = [0u8; 34];
    input[..32].copy_from_slice(&seed[..32]);
    input[32] = x;
    input[33] = y;
    let mut st = KeccakState::new(168);
    st.absorb(&input);
    st.pad(0x1f);
    let mut r = [0i32; N];
    let mut filled = 0;
    let mut block = [0u8; 168];
    while filled < N {
        st.squeeze(&mut block);
        let mut i = 0;
        while i + 3 <= block.len() && filled < N {
            let t = ((block[i] as u32) | ((block[i + 1] as u32) << 8) | ((block[i + 2] as u32) << 16)) & 0x7fffff;
            if (t as i32) < Q {
                r[filled] = t as i32;
                filled += 1;
            }
            i += 3;
        }
    }
    r
}

fn rej_eta_poly(seed: &[u8; 64], nonce: u16) -> Poly {
    let mut input = [0u8; 66];
    input[..64].copy_from_slice(seed);
    input[64] = (nonce & 0xff) as u8;
    input[65] = (nonce >> 8) as u8;
    let mut st = KeccakState::new(136);
    st.absorb(&input);
    st.pad(0x1f);
    let mut r = [0i32; N];
    let mut filled = 0;
    let mut block = [0u8; 136];
    while filled < N {
        st.squeeze(&mut block);
        for &byte in block.iter() {
            let lo = (byte & 0x0f) as i32;
            let hi = (byte >> 4) as i32;
            if lo < 9 {
                r[filled] = mod_q((ETA as i32 - lo) as i64);
                filled += 1;
                if filled == N {
                    break;
                }
            }
            if hi < 9 {
                r[filled] = mod_q((ETA as i32 - hi) as i64);
                filled += 1;
                if filled == N {
                    break;
                }
            }
        }
    }
    crate::wipe(&mut input);
    crate::wipe(&mut block);
    r
}

fn expand_mask_poly(seed: &[u8; 64], nonce: u16) -> Poly {
    let mut input = [0u8; 66];
    input[..64].copy_from_slice(seed);
    input[64] = (nonce & 0xff) as u8;
    input[65] = (nonce >> 8) as u8;
    let mut out = [0u8; 640];
    shake256(&input, &mut out);
    let mut r = [0i32; N];
    for j in 0..N / 2 {
        let b0 = out[5 * j] as u32;
        let b1 = out[5 * j + 1] as u32;
        let b2 = out[5 * j + 2] as u32;
        let b3 = out[5 * j + 3] as u32;
        let b4 = out[5 * j + 4] as u32;
        let t0 = (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) & 0xfffff;
        let t1 = ((b2 >> 4) | (b3 << 4) | (b4 << 12)) & 0xfffff;
        r[2 * j] = mod_q((GAMMA1 - t0 as i32) as i64);
        r[2 * j + 1] = mod_q((GAMMA1 - t1 as i32) as i64);
    }
    crate::wipe(&mut input);
    crate::wipe(&mut out);
    r
}

fn sample_in_ball(seed: &[u8]) -> Poly {
    let mut st = KeccakState::new(136);
    st.absorb(seed);
    st.pad(0x1f);
    let mut signs_bytes = [0u8; 8];
    st.squeeze(&mut signs_bytes);
    let mut signs = u64::from_le_bytes(signs_bytes);
    let mut c = [0i32; N];
    for i in (N - TAU)..N {
        let mut j;
        loop {
            let mut b = [0u8; 1];
            st.squeeze(&mut b);
            j = b[0] as usize;
            if j <= i {
                break;
            }
        }
        c[i] = c[j];
        c[j] = if signs & 1 == 1 { -1 } else { 1 };
        signs >>= 1;
    }
    let mut r = [0i32; N];
    for i in 0..N {
        r[i] = mod_q(c[i] as i64);
    }
    r
}

fn power2round(a: i32) -> (i32, i32) {
    let a1 = (a + (1 << (D - 1)) - 1) >> D;
    let a0 = a - (a1 << D);
    (a1, a0)
}

fn decompose(a: i32) -> (i32, i32) {
    let rp = a;
    let mut r0 = rp % (2 * GAMMA2);
    if r0 > GAMMA2 {
        r0 -= 2 * GAMMA2;
    }
    if rp - r0 == Q - 1 {
        (0, r0 - 1)
    } else {
        ((rp - r0) / (2 * GAMMA2), r0)
    }
}

fn high_bits(a: i32) -> i32 {
    decompose(a).0
}

fn use_hint(hint: i32, a: i32) -> i32 {
    let (r1, r0) = decompose(a);
    if hint == 0 {
        return r1;
    }
    if r0 > 0 {
        (r1 + 1) % 16
    } else {
        (r1 - 1 + 16) % 16
    }
}

#[cfg(test)]
fn make_hint(z: i32, r: i32) -> i32 {
    if high_bits(r) != high_bits(mod_q(r as i64 + z as i64)) {
        1
    } else {
        0
    }
}

fn pack_bits(out: &mut [u8], values: &[u32], bits: usize) {
    let mut bit = 0usize;
    for &v in values {
        for b in 0..bits {
            if (v >> b) & 1 == 1 {
                out[(bit + b) / 8] |= 1 << ((bit + b) % 8);
            }
        }
        bit += bits;
    }
}

fn unpack_bits(values: &mut [u32], input: &[u8], bits: usize) {
    let mut bit = 0usize;
    for v in values.iter_mut() {
        let mut x = 0u32;
        for b in 0..bits {
            if (input[(bit + b) / 8] >> ((bit + b) % 8)) & 1 == 1 {
                x |= 1 << b;
            }
        }
        *v = x;
        bit += bits;
    }
}

fn pack_pk(out: &mut [u8], rho: &[u8; 32], t1: &[Poly; K]) {
    out[..32].copy_from_slice(rho);
    let mut values = [0u32; N];
    for i in 0..K {
        for j in 0..N {
            values[j] = t1[i][j] as u32;
        }
        pack_bits(&mut out[32 + 320 * i..32 + 320 * (i + 1)], &values, 10);
    }
}

fn unpack_pk(pk: &[u8], rho: &mut [u8; 32], t1: &mut [Poly; K]) {
    rho.copy_from_slice(&pk[..32]);
    let mut values = [0u32; N];
    for i in 0..K {
        unpack_bits(&mut values, &pk[32 + 320 * i..32 + 320 * (i + 1)], 10);
        for j in 0..N {
            t1[i][j] = values[j] as i32;
        }
    }
}

fn pack_sk(out: &mut [u8], rho: &[u8; 32], key: &[u8; 32], tr: &[u8; 64], s1: &[Poly; L], s2: &[Poly; K], t0: &[Poly; K]) {
    out[..32].copy_from_slice(rho);
    out[32..64].copy_from_slice(key);
    out[64..128].copy_from_slice(tr);
    let mut off = 128;
    let mut values = [0u32; N];
    for poly in s1.iter() {
        for j in 0..N {
            values[j] = (ETA as i32 - centered(poly[j])) as u32;
        }
        pack_bits(&mut out[off..off + 128], &values, 4);
        off += 128;
    }
    for poly in s2.iter() {
        for j in 0..N {
            values[j] = (ETA as i32 - centered(poly[j])) as u32;
        }
        pack_bits(&mut out[off..off + 128], &values, 4);
        off += 128;
    }
    for poly in t0.iter() {
        for j in 0..N {
            values[j] = mod_q((1 << (D - 1)) as i64 - poly[j] as i64) as u32;
        }
        pack_bits(&mut out[off..off + 416], &values, 13);
        off += 416;
    }
}

fn unpack_sk(sk: &[u8], rho: &mut [u8; 32], key: &mut [u8; 32], tr: &mut [u8; 64], s1: &mut [Poly; L], s2: &mut [Poly; K], t0: &mut [Poly; K]) {
    rho.copy_from_slice(&sk[..32]);
    key.copy_from_slice(&sk[32..64]);
    tr.copy_from_slice(&sk[64..128]);
    let mut off = 128;
    let mut values = [0u32; N];
    for poly in s1.iter_mut() {
        unpack_bits(&mut values, &sk[off..off + 128], 4);
        for j in 0..N {
            poly[j] = mod_q(ETA as i64 - values[j] as i64);
        }
        off += 128;
    }
    for poly in s2.iter_mut() {
        unpack_bits(&mut values, &sk[off..off + 128], 4);
        for j in 0..N {
            poly[j] = mod_q(ETA as i64 - values[j] as i64);
        }
        off += 128;
    }
    for poly in t0.iter_mut() {
        unpack_bits(&mut values, &sk[off..off + 416], 13);
        for j in 0..N {
            poly[j] = mod_q((1 << (D - 1)) as i64 - values[j] as i64);
        }
        off += 416;
    }
}

fn pack_w1(w1: &[Poly; K], out: &mut [u8]) {
    let mut values = [0u32; N];
    for i in 0..K {
        for j in 0..N {
            values[j] = w1[i][j] as u32;
        }
        pack_bits(&mut out[128 * i..128 * (i + 1)], &values, 4);
    }
}

fn pack_sig(sig: &mut [u8], c_tilde: &[u8; 48], z: &[Poly; L], h: &[Poly; K]) {
    sig[..48].copy_from_slice(c_tilde);
    let mut off = 48;
    let mut values = [0u32; N];
    for poly in z.iter() {
        for j in 0..N {
            values[j] = mod_q(GAMMA1 as i64 - poly[j] as i64) as u32;
        }
        pack_bits(&mut sig[off..off + 640], &values, 20);
        off += 640;
    }
    let hint_off = off;
    let mut count = 0usize;
    for i in 0..K {
        for j in 0..N {
            if h[i][j] != 0 {
                sig[hint_off + count] = j as u8;
                count += 1;
            }
        }
        sig[hint_off + OMEGA + i] = count as u8;
    }
}

fn unpack_sig(sig: &[u8], c_tilde: &mut [u8; 48], z: &mut [Poly; L], h: &mut [Poly; K]) -> bool {
    c_tilde.copy_from_slice(&sig[..48]);
    let mut off = 48;
    let mut values = [0u32; N];
    for poly in z.iter_mut() {
        unpack_bits(&mut values, &sig[off..off + 640], 20);
        for j in 0..N {
            poly[j] = mod_q(GAMMA1 as i64 - values[j] as i64);
        }
        off += 640;
    }
    let hint_off = off;
    let mut k = 0usize;
    for i in 0..K {
        for j in 0..N {
            h[i][j] = 0;
        }
        let end = sig[hint_off + OMEGA + i] as usize;
        if end < k || end > OMEGA {
            return false;
        }
        let mut prev = 0usize;
        for j in k..end {
            let pos = sig[hint_off + j] as usize;
            if j > k && pos <= prev {
                return false;
            }
            prev = pos;
            h[i][pos] = 1;
        }
        k = end;
    }
    true
}

fn expand_a(rho: &[u8; 32]) -> [[Poly; L]; K] {
    let mut a = [[[0i32; N]; L]; K];
    for i in 0..K {
        for j in 0..L {
            a[i][j] = rej_ntt_poly(rho, j as u8, i as u8);
        }
    }
    a
}

pub fn keygen_from_seed(xi: &[u8; 32]) -> ([u8; PK_BYTES], [u8; SK_BYTES]) {
    let mut input = [0u8; 34];
    input[..32].copy_from_slice(xi);
    input[32] = K as u8;
    input[33] = L as u8;
    let mut expanded = [0u8; 128];
    shake256(&input, &mut expanded);
    let mut rho = [0u8; 32];
    let mut rho_prime = [0u8; 64];
    let mut key = [0u8; 32];
    rho.copy_from_slice(&expanded[..32]);
    rho_prime.copy_from_slice(&expanded[32..96]);
    key.copy_from_slice(&expanded[96..128]);

    let a = expand_a(&rho);
    let mut s1 = [[0i32; N]; L];
    let mut s2 = [[0i32; N]; K];
    for i in 0..L {
        s1[i] = rej_eta_poly(&rho_prime, i as u16);
    }
    for i in 0..K {
        s2[i] = rej_eta_poly(&rho_prime, (L + i) as u16);
    }
    let mut s1_hat = s1;
    for poly in s1_hat.iter_mut() {
        ntt(poly);
    }
    let mut t = [[0i32; N]; K];
    for i in 0..K {
        let mut acc = [0i32; N];
        for j in 0..L {
            let prod = poly_pointwise(&a[i][j], &s1_hat[j]);
            acc = poly_add(&acc, &prod);
        }
        invntt(&mut acc);
        t[i] = poly_add(&acc, &s2[i]);
    }
    let mut t1 = [[0i32; N]; K];
    let mut t0 = [[0i32; N]; K];
    for i in 0..K {
        for j in 0..N {
            let (hi, lo) = power2round(t[i][j]);
            t1[i][j] = hi;
            t0[i][j] = mod_q(lo as i64);
        }
    }
    let mut pk = [0u8; PK_BYTES];
    pack_pk(&mut pk, &rho, &t1);
    let mut tr = [0u8; 64];
    shake256(&pk, &mut tr);
    let mut sk = [0u8; SK_BYTES];
    pack_sk(&mut sk, &rho, &key, &tr, &s1, &s2, &t0);
    crate::wipe(&mut rho_prime);
    crate::wipe(&mut key);
    crate::wipe(&mut expanded);
    wipe_polys(&mut s1);
    wipe_polys(&mut s2);
    wipe_polys(&mut t0);
    wipe_polys(&mut s1_hat);
    wipe_polys(&mut t);
    (pk, sk)
}

pub fn sign(sk: &[u8; SK_BYTES], message: &[u8], rnd: &[u8; 32]) -> Result<[u8; SIG_BYTES], CryptoError> {
    let mut rho = [0u8; 32];
    let mut key = [0u8; 32];
    let mut tr = [0u8; 64];
    let mut s1 = [[0i32; N]; L];
    let mut s2 = [[0i32; N]; K];
    let mut t0 = [[0i32; N]; K];
    unpack_sk(sk, &mut rho, &mut key, &mut tr, &mut s1, &mut s2, &mut t0);
    let a = expand_a(&rho);

    let mut material_ok = true;
    for poly in s1.iter().chain(s2.iter()) {
        for &c in poly.iter() {
            if centered(c).abs() > ETA as i32 {
                material_ok = false;
            }
        }
    }
    if material_ok {
        let mut t1 = [[0i32; N]; K];
        for i in 0..K {
            let mut acc = [0i32; N];
            for j in 0..L {
                let mut sj = s1[j];
                ntt(&mut sj);
                let prod = poly_pointwise(&a[i][j], &sj);
                acc = poly_add(&acc, &prod);
                crate::wipe(&mut sj);
            }
            invntt(&mut acc);
            let t = poly_add(&acc, &s2[i]);
            for j in 0..N {
                t1[i][j] = power2round(t[j]).0;
            }
            crate::wipe(&mut acc);
        }
        let mut pk = [0u8; PK_BYTES];
        pack_pk(&mut pk, &rho, &t1);
        let mut tr_check = [0u8; 64];
        shake256(&pk, &mut tr_check);
        if tr_check != tr {
            material_ok = false;
        }
        crate::wipe(&mut tr_check);
        crate::wipe(&mut pk);
        wipe_polys(&mut t1);
    }
    if !material_ok {
        crate::wipe(&mut key);
        crate::wipe(&mut rho);
        crate::wipe(&mut tr);
        wipe_polys(&mut s1);
        wipe_polys(&mut s2);
        wipe_polys(&mut t0);
        return Err(CryptoError::InvalidKeyMaterial);
    }

    let mut s1_hat = s1;
    let mut s2_hat = s2;
    let mut t0_hat = t0;
    for poly in s1_hat.iter_mut() {
        ntt(poly);
    }
    for poly in s2_hat.iter_mut() {
        ntt(poly);
    }
    for poly in t0_hat.iter_mut() {
        ntt(poly);
    }

    let mut mu_input = Vec::with_capacity(66 + message.len());
    mu_input.extend_from_slice(&tr);
    mu_input.extend_from_slice(&[0u8, 0u8]);
    mu_input.extend_from_slice(message);
    let mut mu = [0u8; 64];
    shake256(&mu_input, &mut mu);

    let mut rho_input = [0u8; 32 + 32 + 64];
    rho_input[..32].copy_from_slice(&key);
    rho_input[32..64].copy_from_slice(rnd);
    rho_input[64..].copy_from_slice(&mu);
    let mut rho_pp = [0u8; 64];
    shake256(&rho_input, &mut rho_pp);

    let mut kappa: u16 = 0;
    loop {
        let mut y = [[0i32; N]; L];
        for i in 0..L {
            y[i] = expand_mask_poly(&rho_pp, kappa + i as u16);
        }
        kappa += L as u16;
        let mut y_hat = y;
        for poly in y_hat.iter_mut() {
            ntt(poly);
        }
        let mut w = [[0i32; N]; K];
        for i in 0..K {
            let mut acc = [0i32; N];
            for j in 0..L {
                let prod = poly_pointwise(&a[i][j], &y_hat[j]);
                acc = poly_add(&acc, &prod);
            }
            invntt(&mut acc);
            w[i] = acc;
        }
        let mut w1 = [[0i32; N]; K];
        for i in 0..K {
            for j in 0..N {
                w1[i][j] = high_bits(w[i][j]);
            }
        }
        let mut w1_packed = [0u8; 768];
        pack_w1(&w1, &mut w1_packed);
        let mut c_input = [0u8; 64 + 768];
        c_input[..64].copy_from_slice(&mu);
        c_input[64..].copy_from_slice(&w1_packed);
        let mut c_tilde = [0u8; 48];
        shake256(&c_input, &mut c_tilde);
        let c = sample_in_ball(&c_tilde);
        let mut c_hat = c;
        ntt(&mut c_hat);

        let mut z = [[0i32; N]; L];
        let mut reject = false;
        for i in 0..L {
            let prod = poly_pointwise(&c_hat, &s1_hat[i]);
            let mut prod = prod;
            invntt(&mut prod);
            z[i] = poly_add(&y[i], &prod);
            if norm_inf(&z[i]) >= GAMMA1 - BETA {
                reject = true;
            }
        }
        if reject {
            wipe_polys(&mut y);
            wipe_polys(&mut y_hat);
            wipe_polys(&mut z);
            wipe_polys(&mut w);
            continue;
        }
        let mut w0 = [[0i32; N]; K];
        let mut ct0 = [[0i32; N]; K];
        for i in 0..K {
            let prod = poly_pointwise(&c_hat, &s2_hat[i]);
            let mut prod = prod;
            invntt(&mut prod);
            for j in 0..N {
                w0[i][j] = decompose(w[i][j]).1 - centered(prod[j]);
            }
            if norm_inf(&w0[i]) >= GAMMA2 - BETA {
                reject = true;
            }
            let prod0 = poly_pointwise(&c_hat, &t0_hat[i]);
            let mut prod0 = prod0;
            invntt(&mut prod0);
            ct0[i] = prod0;
            if norm_inf(&ct0[i]) >= GAMMA2 {
                reject = true;
            }
        }
        if reject {
            wipe_polys(&mut y);
            wipe_polys(&mut y_hat);
            wipe_polys(&mut z);
            wipe_polys(&mut w);
            wipe_polys(&mut w0);
            wipe_polys(&mut ct0);
            continue;
        }
        let mut h = [[0i32; N]; K];
        let mut hint_count = 0usize;
        for i in 0..K {
            for j in 0..N {
                let a0 = w0[i][j] + centered(ct0[i][j]);
                let a1 = high_bits(w[i][j]);
                let hint = (a0 > GAMMA2 || a0 < -GAMMA2 || (a0 == -GAMMA2 && a1 != 0)) as i32;
                h[i][j] = hint;
                hint_count += hint as usize;
            }
        }
        if hint_count > OMEGA {
            wipe_polys(&mut y);
            wipe_polys(&mut y_hat);
            wipe_polys(&mut z);
            wipe_polys(&mut w);
            wipe_polys(&mut w0);
            wipe_polys(&mut ct0);
            wipe_polys(&mut h);
            continue;
        }
        let mut sig = [0u8; SIG_BYTES];
        pack_sig(&mut sig, &c_tilde, &z, &h);
        crate::wipe(&mut key);
        crate::wipe(&mut rho);
        crate::wipe(&mut rho_pp);
        crate::wipe(&mut mu);
        crate::wipe(&mut mu_input);
        crate::wipe(&mut rho_input);
        wipe_polys(&mut s1);
        wipe_polys(&mut s2);
        wipe_polys(&mut t0);
        wipe_polys(&mut s1_hat);
        wipe_polys(&mut s2_hat);
        wipe_polys(&mut t0_hat);
        wipe_polys(&mut y);
        wipe_polys(&mut y_hat);
        wipe_polys(&mut z);
        wipe_polys(&mut w);
        wipe_polys(&mut w0);
        wipe_polys(&mut ct0);
        crate::wipe(&mut tr);
        break Ok(sig);
    }
}

pub fn verify(pk: &[u8; PK_BYTES], message: &[u8], sig: &[u8; SIG_BYTES]) -> bool {
    let mut rho = [0u8; 32];
    let mut t1 = [[0i32; N]; K];
    unpack_pk(pk, &mut rho, &mut t1);
    let mut c_tilde = [0u8; 48];
    let mut z = [[0i32; N]; L];
    let mut h = [[0i32; N]; K];
    if !unpack_sig(sig, &mut c_tilde, &mut z, &mut h) {
        return false;
    }
    for i in 0..L {
        if norm_inf(&z[i]) >= GAMMA1 - BETA {
            return false;
        }
    }
    let mut pk_hash = [0u8; 64];
    shake256(pk, &mut pk_hash);
    let mut mu_input = Vec::with_capacity(66 + message.len());
    mu_input.extend_from_slice(&pk_hash);
    mu_input.extend_from_slice(&[0u8, 0u8]);
    mu_input.extend_from_slice(message);
    let mut mu = [0u8; 64];
    shake256(&mu_input, &mut mu);

    let c = sample_in_ball(&c_tilde);
    let mut c_hat = c;
    ntt(&mut c_hat);
    let a = expand_a(&rho);

    let mut z_hat = z;
    for poly in z_hat.iter_mut() {
        ntt(poly);
    }
    let mut w1 = [[0i32; N]; K];
    for i in 0..K {
        let mut acc = [0i32; N];
        for j in 0..L {
            let prod = poly_pointwise(&a[i][j], &z_hat[j]);
            acc = poly_add(&acc, &prod);
        }
        invntt(&mut acc);
        let mut t1_hat = t1[i];
        ntt(&mut t1_hat);
        let prod = poly_pointwise(&c_hat, &t1_hat);
        let mut prod = prod;
        invntt(&mut prod);
        for j in 0..N {
            prod[j] = mod_q(prod[j] as i64 * (1 << D) as i64);
        }
        let w = poly_sub(&acc, &prod);
        for j in 0..N {
            w1[i][j] = use_hint(h[i][j], w[j]);
        }
    }
    let mut w1_packed = [0u8; 768];
    pack_w1(&w1, &mut w1_packed);
    let mut c_input = [0u8; 64 + 768];
    c_input[..64].copy_from_slice(&mu);
    c_input[64..].copy_from_slice(&w1_packed);
    let mut check = [0u8; 48];
    shake256(&c_input, &mut check);
    check == c_tilde
}

#[cfg(test)]
mod tests {
    use super::*;

    fn next(state: &mut u32) -> u32 {
        let mut x = *state;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        *state = x;
        x
    }

    fn random_poly(state: &mut u32) -> Poly {
        let mut p = [0i32; N];
        for value in p.iter_mut() {
            *value = (next(state) % Q as u32) as i32;
        }
        p
    }

    fn schoolbook(a: &Poly, b: &Poly) -> Poly {
        let mut r = [0i64; N];
        for i in 0..N {
            for j in 0..N {
                let prod = a[i] as i64 * b[j] as i64;
                let k = i + j;
                if k < N {
                    r[k] += prod;
                } else {
                    r[k - N] -= prod;
                }
            }
        }
        let mut out = [0i32; N];
        for i in 0..N {
            out[i] = mod_q(r[i]);
        }
        out
    }

    #[test]
    fn ntt_multiplication_matches_schoolbook() {
        let mut state = 0x9e37_79b9u32;
        for _ in 0..3 {
            let a = random_poly(&mut state);
            let b = random_poly(&mut state);
            assert_eq!(poly_mul(&a, &b), schoolbook(&a, &b));
        }
    }

    #[test]
    fn hint_functions_are_consistent() {
        let mut state = 0x1234_5678u32;
        for _ in 0..2000 {
            let r = (next(&mut state) % Q as u32) as i32;
            let z = ((next(&mut state) % (2 * GAMMA2 as u32 - 1)) as i32) - (GAMMA2 - 1);
            let hint = make_hint(z, r);
            let expected = high_bits(r);
            let got = use_hint(hint, mod_q(r as i64 + z as i64));
            assert_eq!(got, expected, "r={} z={} hint={}", r, z, hint);
            let (r1, r0) = decompose(r);
            assert_eq!(mod_q((r1 as i64) * (2 * GAMMA2) as i64 + r0 as i64), r);
        }
    }


    #[test]
    fn keygen_sign_verify_roundtrip() {
        let xi = [7u8; 32];
        let (pk, sk) = keygen_from_seed(&xi);
        let message = b"post quantum signatures";
        let sig = sign(&sk, message, &[0u8; 32]).unwrap();
        {
            let mut rho = [0u8; 32];
            let mut key = [0u8; 32];
            let mut tr = [0u8; 64];
            let mut s1 = [[0i32; N]; L];
            let mut s2 = [[0i32; N]; K];
            let mut t0 = [[0i32; N]; K];
            unpack_sk(&sk, &mut rho, &mut key, &mut tr, &mut s1, &mut s2, &mut t0);
            let (mut rho2, mut t12) = ([0u8; 32], [[0i32; N]; K]);
            unpack_pk(&pk, &mut rho2, &mut t12);
            assert_eq!(rho, rho2);
            let mut ct = [0u8; 48];
            let mut z2 = [[0i32; N]; L];
            let mut h2 = [[0i32; N]; K];
            assert!(unpack_sig(&sig, &mut ct, &mut z2, &mut h2));
            let mut zp = [[0i32; N]; L];
            let hp = [[0i32; N]; K];
            for i in 0..L { zp[i] = [3i32; N]; }
            pack_sig(&mut [0u8; SIG_BYTES], &ct, &zp, &hp);
        }
        assert!(verify(&pk, message, &sig));
        assert!(!verify(&pk, b"other message", &sig));
        let mut bad = sig;
        bad[100] ^= 1;
        assert!(!verify(&pk, message, &bad));
        let mut bad_hint = sig;
        bad_hint[SIG_BYTES - 1] ^= 1;
        let _ = verify(&pk, message, &bad_hint);
    }
}

#[cfg(test)]
mod extra_tests {
    use super::*;

    #[test]
    fn const_helpers_run_at_runtime() {
        assert_eq!(pow_mod(1753, 0, Q as i64), 1);
        assert_eq!(pow_mod(1753, 1, Q as i64), 1753);
        assert_eq!(bitrev8(0), 0);
        assert_eq!(bitrev8(1), 128);
        let z = make_zetas();
        assert_eq!(z[0], 1);
        assert_eq!(z[1], pow_mod(1753, 128, Q as i64));
    }

    #[test]
    fn sign_rejections_still_produce_valid_signatures() {
        let (pk, sk) = keygen_from_seed(&[9u8; 32]);
        for i in 0..64u8 {
            let msg = [i; 17];
            let sig = sign(&sk, &msg, &[i; 32]).unwrap();
            assert!(verify(&pk, &msg, &sig));
        }
    }

    #[test]
    fn verify_rejects_malformed_hint_and_z() {
        let (pk, sk) = keygen_from_seed(&[7u8; 32]);
        let message = b"coverage";
        let sig = sign(&sk, message, &[0u8; 32]).unwrap();
        assert!(verify(&pk, message, &sig));
        let hint_off = 48 + L * 640;
        let mut bad_end = sig;
        bad_end[hint_off + OMEGA] = (OMEGA + 1) as u8;
        assert!(!verify(&pk, message, &bad_end));
        let mut bad_z = sig;
        bad_z[48] = 0;
        bad_z[49] = 0;
        bad_z[50] &= 0xf0;
        assert!(!verify(&pk, message, &bad_z));
    }

    #[test]
    fn verify_rejects_non_increasing_hint_indices() {
        let (pk, sk) = keygen_from_seed(&[7u8; 32]);
        let message = b"hint canonicalization";
        let sig = sign(&sk, message, &[0u8; 32]).unwrap();
        let hint_off = 48 + L * 640;
        let counts_off = hint_off + OMEGA;
        let ends: Vec<usize> = (0..K).map(|i| sig[counts_off + i] as usize).collect();
        let total = ends[K - 1];
        assert!(total > 1, "signature carries too few hints for this probe");
        let first = (0..K)
            .find(|&i| ends[i] > if i == 0 { 0 } else { ends[i - 1] })
            .expect("at least one hinted polynomial");
        let start = if first == 0 { 0 } else { ends[first - 1] };
        let mut forged = sig;
        let keep = forged[hint_off + start];
        for j in (hint_off + start + 1..counts_off).rev() {
            forged[j] = forged[j - 1];
        }
        forged[hint_off + start + 1] = keep;
        for i in first..K {
            forged[counts_off + i] = (ends[i] + 1) as u8;
        }
        assert!(!verify(&pk, message, &forged));
    }

    #[test]
    fn sign_rejects_inconsistent_key_material() {
        let (pk, mut sk) = keygen_from_seed(&[11u8; 32]);
        let message = b"inconsistent key";
        assert!(sign(&sk, message, &[0u8; 32]).is_ok());
        sk[128] ^= 0x0f;
        assert_eq!(sign(&sk, message, &[0u8; 32]).unwrap_err(), crate::CryptoError::InvalidKeyMaterial);
        let mut flipped = sk;
        flipped[64] ^= 1;
        assert_eq!(sign(&flipped, message, &[0u8; 32]).unwrap_err(), crate::CryptoError::InvalidKeyMaterial);
        let _ = pk;
    }
}
