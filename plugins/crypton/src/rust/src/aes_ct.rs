const ROUNDS: usize = 14;
const RCON: [u32; 10] = [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80, 0x1B, 0x36];
const GROUP_HEAD: u64 = 0x7777_7777_7777_7777;
const GROUP_TAIL: u64 = 0x8888_8888_8888_8888;

#[inline]
fn shift_rows(q: &mut [u64; 8]) {
    for x in q.iter_mut() {
        let v = *x;
        *x = ((v & 0x0002_0002_0002_0002) << 12)
            | ((v & 0x0044_0044_0044_0044) << 8)
            | ((v & 0x0888_0888_0888_0888) << 4)
            | (v & 0x1111_1111_1111_1111)
            | ((v & 0x2220_2220_2220_2220) >> 4)
            | ((v & 0x4400_4400_4400_4400) >> 8)
            | ((v & 0x8000_8000_8000_8000) >> 12);
    }
}

#[inline]
fn inv_shift_rows(q: &mut [u64; 8]) {
    for x in q.iter_mut() {
        let v = *x;
        *x = ((v & 0x0008_0008_0008_0008) << 12)
            | ((v & 0x0044_0044_0044_0044) << 8)
            | ((v & 0x0222_0222_0222_0222) << 4)
            | (v & 0x1111_1111_1111_1111)
            | ((v & 0x8880_8880_8880_8880) >> 4)
            | ((v & 0x4400_4400_4400_4400) >> 8)
            | ((v & 0x2000_2000_2000_2000) >> 12);
    }
}

fn bitslice_sbox(q: &mut [u64; 8]) {
    let x0 = q[7];
    let x1 = q[6];
    let x2 = q[5];
    let x3 = q[4];
    let x4 = q[3];
    let x5 = q[2];
    let x6 = q[1];
    let x7 = q[0];

    let y14 = x3 ^ x5;
    let y13 = x0 ^ x6;
    let y9 = x0 ^ x3;
    let y8 = x0 ^ x5;
    let t0 = x1 ^ x2;
    let y1 = t0 ^ x7;
    let y4 = y1 ^ x3;
    let y12 = y13 ^ y14;
    let y2 = y1 ^ x0;
    let y5 = y1 ^ x6;
    let y3 = y5 ^ y8;
    let t1 = x4 ^ y12;
    let y15 = t1 ^ x5;
    let y20 = t1 ^ x1;
    let y6 = y15 ^ x7;
    let y10 = y15 ^ t0;
    let y11 = y20 ^ y9;
    let y7 = x7 ^ y11;
    let y17 = y10 ^ y11;
    let y19 = y10 ^ y8;
    let y16 = t0 ^ y11;
    let y21 = y13 ^ y16;
    let y18 = x0 ^ y16;

    let t2 = y12 & y15;
    let t3 = y3 & y6;
    let t4 = t3 ^ t2;
    let t5 = y4 & x7;
    let t6 = t5 ^ t2;
    let t7 = y13 & y16;
    let t8 = y5 & y1;
    let t9 = t8 ^ t7;
    let t10 = y2 & y7;
    let t11 = t10 ^ t7;
    let t12 = y9 & y11;
    let t13 = y14 & y17;
    let t14 = t13 ^ t12;
    let t15 = y8 & y10;
    let t16 = t15 ^ t12;
    let t17 = t4 ^ t14;
    let t18 = t6 ^ t16;
    let t19 = t9 ^ t14;
    let t20 = t11 ^ t16;
    let t21 = t17 ^ y20;
    let t22 = t18 ^ y19;
    let t23 = t19 ^ y21;
    let t24 = t20 ^ y18;
    let t25 = t21 ^ t22;
    let t26 = t21 & t23;
    let t27 = t24 ^ t26;
    let t28 = t25 & t27;
    let t29 = t28 ^ t22;
    let t30 = t23 ^ t24;
    let t31 = t22 ^ t26;
    let t32 = t31 & t30;
    let t33 = t32 ^ t24;
    let t34 = t23 ^ t33;
    let t35 = t27 ^ t33;
    let t36 = t24 & t35;
    let t37 = t36 ^ t34;
    let t38 = t27 ^ t36;
    let t39 = t29 & t38;
    let t40 = t25 ^ t39;
    let t41 = t40 ^ t37;
    let t42 = t29 ^ t33;
    let t43 = t29 ^ t40;
    let t44 = t33 ^ t37;
    let t45 = t42 ^ t41;
    let z0 = t44 & y15;
    let z1 = t37 & y6;
    let z2 = t33 & x7;
    let z3 = t43 & y16;
    let z4 = t40 & y1;
    let z5 = t29 & y7;
    let z6 = t42 & y11;
    let z7 = t45 & y17;
    let z8 = t41 & y10;
    let z9 = t44 & y12;
    let z10 = t37 & y3;
    let z11 = t33 & y4;
    let z12 = t43 & y13;
    let z13 = t40 & y5;
    let z14 = t29 & y2;
    let z15 = t42 & y9;
    let z16 = t45 & y14;
    let z17 = t41 & y8;
    let t46 = z15 ^ z16;
    let t47 = z10 ^ z11;
    let t48 = z5 ^ z13;
    let t49 = z9 ^ z10;
    let t50 = z2 ^ z12;
    let t51 = z2 ^ z5;
    let t52 = z7 ^ z8;
    let t53 = z0 ^ z3;
    let t54 = z6 ^ z7;
    let t55 = z16 ^ z17;
    let t56 = z12 ^ t48;
    let t57 = t50 ^ t53;
    let t58 = z4 ^ t46;
    let t59 = z3 ^ t54;
    let t60 = t46 ^ t57;
    let t61 = z14 ^ t57;
    let t62 = t52 ^ t58;
    let t63 = t49 ^ t58;
    let t64 = z4 ^ t59;
    let t65 = t61 ^ t62;
    let t66 = z1 ^ t63;
    let s0 = t59 ^ t63;
    let s6 = t56 ^ !t62;
    let s7 = t48 ^ !t60;
    let t67 = t64 ^ t65;
    let s3 = t53 ^ t66;
    let s4 = t51 ^ t66;
    let s5 = t47 ^ t65;
    let s1 = t64 ^ !s3;
    let s2 = t55 ^ !t67;

    q[7] = s0;
    q[6] = s1;
    q[5] = s2;
    q[4] = s3;
    q[3] = s4;
    q[2] = s5;
    q[1] = s6;
    q[0] = s7;
}

fn affine_inverse(q: &mut [u64; 8]) {
    let q0 = !q[0];
    let q1 = !q[1];
    let q2 = q[2];
    let q3 = q[3];
    let q4 = q[4];
    let q5 = !q[5];
    let q6 = !q[6];
    let q7 = q[7];
    q[7] = q1 ^ q4 ^ q6;
    q[6] = q0 ^ q3 ^ q5;
    q[5] = q7 ^ q2 ^ q4;
    q[4] = q6 ^ q1 ^ q3;
    q[3] = q5 ^ q0 ^ q2;
    q[2] = q4 ^ q7 ^ q1;
    q[1] = q3 ^ q6 ^ q0;
    q[0] = q2 ^ q5 ^ q7;
}

fn bitslice_invsbox(q: &mut [u64; 8]) {
    affine_inverse(q);
    bitslice_sbox(q);
    affine_inverse(q);
}

fn add_round_key(q: &mut [u64; 8], rk: &[u64; 8]) {
    for i in 0..8 {
        q[i] ^= rk[i];
    }
}

#[inline]
fn rot_group(x: u64) -> u64 {
    ((x >> 1) & GROUP_HEAD) | ((x << 3) & GROUP_TAIL)
}

fn mix_columns(q: &mut [u64; 8]) {
    let q0 = q[0];
    let q1 = q[1];
    let q2 = q[2];
    let q3 = q[3];
    let q4 = q[4];
    let q5 = q[5];
    let q6 = q[6];
    let q7 = q[7];
    let r0 = rot_group(q0);
    let r1 = rot_group(q1);
    let r2 = rot_group(q2);
    let r3 = rot_group(q3);
    let r4 = rot_group(q4);
    let r5 = rot_group(q5);
    let r6 = rot_group(q6);
    let r7 = rot_group(q7);
    let t0 = q0 ^ r0;
    let t1 = q1 ^ r1;
    let t2 = q2 ^ r2;
    let t3 = q3 ^ r3;
    let t4 = q4 ^ r4;
    let t5 = q5 ^ r5;
    let t6 = q6 ^ r6;
    let t7 = q7 ^ r7;
    let e0 = t7;
    let e1 = t0 ^ t7;
    let e2 = t1;
    let e3 = t2 ^ t7;
    let e4 = t3 ^ t7;
    let e5 = t4;
    let e6 = t5;
    let e7 = t6;
    let s0 = rot_group(r0);
    let s1 = rot_group(r1);
    let s2 = rot_group(r2);
    let s3 = rot_group(r3);
    let s4 = rot_group(r4);
    let s5 = rot_group(r5);
    let s6 = rot_group(r6);
    let s7 = rot_group(r7);
    let u0 = rot_group(s0);
    let u1 = rot_group(s1);
    let u2 = rot_group(s2);
    let u3 = rot_group(s3);
    let u4 = rot_group(s4);
    let u5 = rot_group(s5);
    let u6 = rot_group(s6);
    let u7 = rot_group(s7);
    q[0] = e0 ^ r0 ^ s0 ^ u0;
    q[1] = e1 ^ r1 ^ s1 ^ u1;
    q[2] = e2 ^ r2 ^ s2 ^ u2;
    q[3] = e3 ^ r3 ^ s3 ^ u3;
    q[4] = e4 ^ r4 ^ s4 ^ u4;
    q[5] = e5 ^ r5 ^ s5 ^ u5;
    q[6] = e6 ^ r6 ^ s6 ^ u6;
    q[7] = e7 ^ r7 ^ s7 ^ u7;
}

#[inline]
fn xtime_planes(p: &[u64; 8]) -> [u64; 8] {
    [p[7], p[0] ^ p[7], p[1], p[2] ^ p[7], p[3] ^ p[7], p[4], p[5], p[6]]
}

#[inline]
fn xor8(a: &[u64; 8], b: &[u64; 8]) -> [u64; 8] {
    [a[0] ^ b[0], a[1] ^ b[1], a[2] ^ b[2], a[3] ^ b[3], a[4] ^ b[4], a[5] ^ b[5], a[6] ^ b[6], a[7] ^ b[7]]
}

#[inline]
fn rot_arr(p: &[u64; 8]) -> [u64; 8] {
    [
        rot_group(p[0]), rot_group(p[1]), rot_group(p[2]), rot_group(p[3]),
        rot_group(p[4]), rot_group(p[5]), rot_group(p[6]), rot_group(p[7]),
    ]
}

fn inv_mix_columns(q: &mut [u64; 8]) {
    let a = *q;
    let r1 = rot_arr(&a);
    let r2 = rot_arr(&r1);
    let r3 = rot_arr(&r2);
    let a1 = xtime_planes(&a);
    let a2 = xtime_planes(&a1);
    let a3 = xtime_planes(&a2);
    let r1_1 = rot_arr(&a1);
    let r1_2 = rot_arr(&a2);
    let r1_3 = rot_arr(&a3);
    let r2_2 = rot_arr(&r1_2);
    let r2_3 = rot_arr(&r1_3);
    let r3_3 = rot_arr(&r2_3);
    let t0 = xor8(&xor8(&a3, &a2), &a1);
    let t1 = xor8(&xor8(&r1_3, &r1_1), &r1);
    let t2 = xor8(&xor8(&r2_3, &r2_2), &r2);
    let t3 = xor8(&r3_3, &r3);
    *q = xor8(&xor8(&xor8(&t0, &t1), &t2), &t3);
}

fn sbox_byte_ct(x: u8) -> u8 {
    let mut q = [0u64; 8];
    for b in 0..8 {
        q[b] = ((x >> b) & 1) as u64;
    }
    bitslice_sbox(&mut q);
    let mut out = 0u8;
    for b in 0..8 {
        out |= ((q[b] & 1) as u8) << b;
    }
    out
}

fn sub_word(x: u32) -> u32 {
    let mut out = 0u32;
    for i in 0..4 {
        let b = ((x >> (8 * i)) & 0xff) as u8;
        out |= (sbox_byte_ct(b) as u32) << (8 * i);
    }
    out
}

fn round_key_words(key: &[u8; 32]) -> [u32; 60] {
    let mut w = [0u32; 60];
    for i in 0..8 {
        w[i] = u32::from_be_bytes([key[4 * i], key[4 * i + 1], key[4 * i + 2], key[4 * i + 3]]);
    }
    let mut j = 0usize;
    let mut rcon = 0usize;
    let mut tmp = w[7];
    for i in 8..60 {
        if j == 0 {
            tmp = tmp.rotate_left(8);
            tmp = sub_word(tmp) ^ ((RCON[rcon] as u32) << 24);
            rcon += 1;
        } else if j == 4 {
            tmp = sub_word(tmp);
        }
        tmp ^= w[i - 8];
        w[i] = tmp;
        j += 1;
        if j == 8 {
            j = 0;
        }
    }
    w
}

fn expand_round_key(w: &[u32; 60], round: usize) -> [u64; 8] {
    let mut bytes = [0u8; 16];
    for i in 0..4 {
        bytes[4 * i..4 * i + 4].copy_from_slice(&w[4 * round + i].to_be_bytes());
    }
    let mut rk = [0u64; 8];
    for b in 0..8 {
        let mut pattern = 0u16;
        for i in 0..16 {
            pattern |= (((bytes[i] >> b) & 1) as u16) << i;
        }
        rk[b] = (pattern as u64).wrapping_mul(0x0001_0001_0001_0001);
    }
    rk
}

fn encrypt_rounds(sk: &[[u64; 8]; ROUNDS + 1], q: &mut [u64; 8]) {
    add_round_key(q, &sk[0]);
    for r in 1..ROUNDS {
        bitslice_sbox(q);
        shift_rows(q);
        mix_columns(q);
        add_round_key(q, &sk[r]);
    }
    bitslice_sbox(q);
    shift_rows(q);
    add_round_key(q, &sk[ROUNDS]);
}

fn decrypt_rounds(sk: &[[u64; 8]; ROUNDS + 1], q: &mut [u64; 8]) {
    add_round_key(q, &sk[ROUNDS]);
    for r in (1..ROUNDS).rev() {
        inv_shift_rows(q);
        bitslice_invsbox(q);
        add_round_key(q, &sk[r]);
        inv_mix_columns(q);
    }
    inv_shift_rows(q);
    bitslice_invsbox(q);
    add_round_key(q, &sk[0]);
}

#[inline]
fn transpose8(x: u64) -> u64 {
    let mut x = x;
    x = (x & 0xAA55_AA55_AA55_AA55) | ((x & 0x00AA_00AA_00AA_00AA) << 7) | ((x >> 7) & 0x00AA_00AA_00AA_00AA);
    x = (x & 0xCCCC_3333_CCCC_3333) | ((x & 0x0000_CCCC_0000_CCCC) << 14) | ((x >> 14) & 0x0000_CCCC_0000_CCCC);
    x = (x & 0xF0F0_F0F0_0F0F_0F0F) | ((x & 0x0000_0000_F0F0_F0F0) << 28) | ((x >> 28) & 0x0000_0000_F0F0_F0F0);
    x
}

fn to_planes(blocks: &[[u8; 16]; 4]) -> [u64; 8] {
    let mut t = [0u64; 8];
    for k in 0..8 {
        let mut w = 0u64;
        for j in 0..8 {
            let flat = 8 * k + j;
            w |= (blocks[flat / 16][flat % 16] as u64) << (8 * j);
        }
        t[k] = transpose8(w);
    }
    let mut q = [0u64; 8];
    for b in 0..8 {
        let mut plane = 0u64;
        for k in 0..8 {
            plane |= ((t[k] >> (8 * b)) & 0xff) << (8 * k);
        }
        q[b] = plane;
    }
    q
}

fn from_planes(q: &[u64; 8]) -> [[u8; 16]; 4] {
    let mut out = [[0u8; 16]; 4];
    for k in 0..8 {
        let mut t = 0u64;
        for b in 0..8 {
            t |= ((q[b] >> (8 * k)) & 0xff) << (8 * b);
        }
        let w = transpose8(t);
        for j in 0..8 {
            let flat = 8 * k + j;
            out[flat / 16][flat % 16] = ((w >> (8 * j)) & 0xff) as u8;
        }
    }
    out
}

pub struct Ct64Aes {
    sk: [[u64; 8]; ROUNDS + 1],
}

impl Ct64Aes {
    pub fn new(key: &[u8; 32]) -> Ct64Aes {
        let w = round_key_words(key);
        let mut sk = [[0u64; 8]; ROUNDS + 1];
        for r in 0..=ROUNDS {
            sk[r] = expand_round_key(&w, r);
        }
        Ct64Aes { sk }
    }

    pub fn encrypt_blocks4(&self, blocks: &[[u8; 16]; 4]) -> [[u8; 16]; 4] {
        let mut q = to_planes(blocks);
        encrypt_rounds(&self.sk, &mut q);
        from_planes(&q)
    }

    pub fn decrypt_blocks4(&self, blocks: &[[u8; 16]; 4]) -> [[u8; 16]; 4] {
        let mut q = to_planes(blocks);
        decrypt_rounds(&self.sk, &mut q);
        from_planes(&q)
    }

    pub fn encrypt_block(&self, block: &[u8; 16]) -> [u8; 16] {
        let mut batch = [[0u8; 16]; 4];
        batch[0] = *block;
        self.encrypt_blocks4(&batch)[0]
    }

    pub fn decrypt_block(&self, block: &[u8; 16]) -> [u8; 16] {
        let mut batch = [[0u8; 16]; 4];
        batch[0] = *block;
        self.decrypt_blocks4(&batch)[0]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex(s: &str) -> Vec<u8> {
        (0..s.len())
            .step_by(2)
            .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
            .collect()
    }

    #[test]
    fn fips197_encrypt_decrypt() {
        let key: [u8; 32] = hex("000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f")
            .try_into()
            .unwrap();
        let pt: [u8; 16] = hex("00112233445566778899aabbccddeeff").try_into().unwrap();
        let c = Ct64Aes::new(&key);
        let ct = c.encrypt_block(&pt);
        assert_eq!(ct.to_vec(), hex("8ea2b7ca516745bfeafc49904b496089"));
        assert_eq!(c.decrypt_block(&ct), pt);
    }

    #[test]
    fn profile_now() {
        let c = Ct64Aes::new(&[7u8; 32]);
        let blocks = [[0x5au8; 16]; 4];
        let n = 3000;
        let t = std::time::Instant::now();
        for _ in 0..n { let _ = c.encrypt_blocks4(std::hint::black_box(&blocks)); }
        println!("full {:?}", t.elapsed() / n);
        let mut q = to_planes(&blocks);
        macro_rules! bench { ($name:expr, $f:ident, $cnt:expr) => {{
            let t = std::time::Instant::now();
            for _ in 0..n { for _ in 0..$cnt { $f(std::hint::black_box(&mut q)); } }
            println!("{} {:?}", $name, t.elapsed() / n);
            std::hint::black_box(&q);
        }}; }
        bench!("sbox14", bitslice_sbox, 14);
        bench!("shift14", shift_rows, 14);
        bench!("mix14", mix_columns, 14);
        bench!("invmix14", inv_mix_columns, 14);
        let t = std::time::Instant::now();
        for _ in 0..n { let _ = to_planes(&blocks); }
        println!("toplanes {:?}", t.elapsed() / n);
        let qq = to_planes(&blocks);
        let t = std::time::Instant::now();
        for _ in 0..n { let _ = from_planes(std::hint::black_box(&qq)); }
        println!("fromplanes {:?}", t.elapsed() / n);
    }

    #[test]
    fn batch_matches_single_block() {
        let key: [u8; 32] = hex("603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4")
            .try_into()
            .unwrap();
        let c = Ct64Aes::new(&key);
        let mut batch = [[0u8; 16]; 4];
        for i in 0..4 {
            for j in 0..16 {
                batch[i][j] = (i * 16 + j) as u8;
            }
        }
        let enc = c.encrypt_blocks4(&batch);
        for i in 0..4 {
            assert_eq!(enc[i], c.encrypt_block(&batch[i]));
        }
        assert_eq!(c.decrypt_blocks4(&enc), batch);
    }
}
