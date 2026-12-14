const H: [u32; 5] = [0x67452301, 0xEFCDAB89, 0x98BADCFE, 0x10325476, 0xC3D2E1F0];

fn sha1_compress(h: &mut [u32; 5], block: &[u8]) {
    let mut w = [0u32; 80];
    for i in 0..16 {
        w[i] = u32::from_be_bytes([block[i*4],block[i*4+1],block[i*4+2],block[i*4+3]]);
    }
    for i in 16..80 { w[i] = (w[i-3]^w[i-8]^w[i-14]^w[i-16]).rotate_left(1); }
    let (mut a, mut b, mut c, mut d, mut e) = (h[0],h[1],h[2],h[3],h[4]);
    for i in 0..80 {
        let (f,k) = match i {
            0..=19 => ((b&c)|(!b&d), 0x5A827999),
            20..=39 => (b^c^d, 0x6ED9EBA1),
            40..=59 => ((b&c)|(b&d)|(c&d), 0x8F1BBCDC),
            _ => (b^c^d, 0xCA62C1D6),
        };
        let tmp = a.rotate_left(5).wrapping_add(f).wrapping_add(e).wrapping_add(k).wrapping_add(w[i]);
        e=d; d=c; c=b.rotate_left(30); b=a; a=tmp;
    }
    h[0]=h[0].wrapping_add(a); h[1]=h[1].wrapping_add(b);
    h[2]=h[2].wrapping_add(c); h[3]=h[3].wrapping_add(d); h[4]=h[4].wrapping_add(e);
}

pub fn sha1(data: &[u8]) -> [u8; 20] {
    let mut h = H;
    let bit_len = (data.len() as u64) * 8;
    for block in data.chunks_exact(64) {
        sha1_compress(&mut h, block);
    }
    let rem = data.len() % 64;
    let tail_len = if rem + 9 <= 64 { 64 } else { 128 };
    let mut tail = [0u8; 128];
    tail[..rem].copy_from_slice(&data[data.len() - rem..]);
    tail[rem] = 0x80;
    tail[tail_len - 8..tail_len].copy_from_slice(&bit_len.to_be_bytes());
    sha1_compress(&mut h, &tail[..64]);
    if tail_len == 128 {
        sha1_compress(&mut h, &tail[64..]);
    }
    let mut out=[0u8;20];
    for i in 0..5 { out[i*4..(i+1)*4].copy_from_slice(&h[i].to_be_bytes()); }
    out
}

const K256: [u32; 64] = [
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
    0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
    0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
    0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
    0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
    0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2,
];

fn sha256_compress(h: &mut [u32; 8], block: &[u8]) {
    let mut w = [0u32; 64];
    for i in 0..16 {
        w[i] = u32::from_be_bytes([block[i*4],block[i*4+1],block[i*4+2],block[i*4+3]]);
    }
    for i in 16..64 {
        let s0 = w[i-15].rotate_right(7)^w[i-15].rotate_right(18)^(w[i-15]>>3);
        let s1 = w[i-2].rotate_right(17)^w[i-2].rotate_right(19)^(w[i-2]>>10);
        w[i] = w[i-16].wrapping_add(s0).wrapping_add(w[i-7]).wrapping_add(s1);
    }
    let mut v = *h;
    for i in 0..64 {
        let s1 = v[4].rotate_right(6)^v[4].rotate_right(11)^v[4].rotate_right(25);
        let ch = (v[4]&v[5])|(!v[4]&v[6]);
        let t1 = v[7].wrapping_add(s1).wrapping_add(ch).wrapping_add(K256[i]).wrapping_add(w[i]);
        let s0 = v[0].rotate_right(2)^v[0].rotate_right(13)^v[0].rotate_right(22);
        let maj = (v[0]&v[1])|(v[0]&v[2])|(v[1]&v[2]);
        let t2 = s0.wrapping_add(maj);
        v[7]=v[6]; v[6]=v[5]; v[5]=v[4]; v[4]=v[3].wrapping_add(t1);
        v[3]=v[2]; v[2]=v[1]; v[1]=v[0]; v[0]=t1.wrapping_add(t2);
    }
    for i in 0..8 { h[i] = h[i].wrapping_add(v[i]); }
}

pub fn sha256(data: &[u8]) -> [u8; 32] {
    let mut h: [u32; 8] = [
        0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,
        0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19
    ];
    let bit_len = (data.len() as u64) * 8;
    for block in data.chunks_exact(64) {
        sha256_compress(&mut h, block);
    }
    let rem = data.len() % 64;
    let tail_len = if rem + 9 <= 64 { 64 } else { 128 };
    let mut tail = [0u8; 128];
    tail[..rem].copy_from_slice(&data[data.len() - rem..]);
    tail[rem] = 0x80;
    tail[tail_len - 8..tail_len].copy_from_slice(&bit_len.to_be_bytes());
    sha256_compress(&mut h, &tail[..64]);
    if tail_len == 128 {
        sha256_compress(&mut h, &tail[64..]);
    }
    let mut out=[0u8;32];
    for i in 0..8 { out[i*4..(i+1)*4].copy_from_slice(&h[i].to_be_bytes()); }
    out
}

type W64 = u64;
const K512: [W64; 80] = [
    0x428a2f98d728ae22,0x7137449123ef65cd,0xb5c0fbcfec4d3b2f,0xe9b5dba58189dbbc,
    0x3956c25bf348b538,0x59f111f1b605d019,0x923f82a4af194f9b,0xab1c5ed5da6d8118,
    0xd807aa98a3030242,0x12835b0145706fbe,0x243185be4ee4b28c,0x550c7dc3d5ffb4e2,
    0x72be5d74f27b896f,0x80deb1fe3b1696b1,0x9bdc06a725c71235,0xc19bf174cf692694,
    0xe49b69c19ef14ad2,0xefbe4786384f25e3,0x0fc19dc68b8cd5b5,0x240ca1cc77ac9c65,
    0x2de92c6f592b0275,0x4a7484aa6ea6e483,0x5cb0a9dcbd41fbd4,0x76f988da831153b5,
    0x983e5152ee66dfab,0xa831c66d2db43210,0xb00327c898fb213f,0xbf597fc7beef0ee4,
    0xc6e00bf33da88fc2,0xd5a79147930aa725,0x06ca6351e003826f,0x142929670a0e6e70,
    0x27b70a8546d22ffc,0x2e1b21385c26c926,0x4d2c6dfc5ac42aed,0x53380d139d95b3df,
    0x650a73548baf63de,0x766a0abb3c77b2a8,0x81c2c92e47edaee6,0x92722c851482353b,
    0xa2bfe8a14cf10364,0xa81a664bbc423001,0xc24b8b70d0f89791,0xc76c51a30654be30,
    0xd192e819d6ef5218,0xd69906245565a910,0xf40e35855771202a,0x106aa07032bbd1b8,
    0x19a4c116b8d2d0c8,0x1e376c085141ab53,0x2748774cdf8eeb99,0x34b0bcb5e19b48a8,
    0x391c0cb3c5c95a63,0x4ed8aa4ae3418acb,0x5b9cca4f7763e373,0x682e6ff3d6b2b8a3,
    0x748f82ee5defb2fc,0x78a5636f43172f60,0x84c87814a1f0ab72,0x8cc702081a6439ec,
    0x90befffa23631e28,0xa4506cebde82bde9,0xbef9a3f7b2c67915,0xc67178f2e372532b,
    0xca273eceea26619c,0xd186b8c721c0c207,0xeada7dd6cde0eb1e,0xf57d4f7fee6ed178,
    0x06f067aa72176fba,0x0a637dc5a2c898a6,0x113f9804bef90dae,0x1b710b35131c471b,
    0x28db77f523047d84,0x32caab7b40c72493,0x3c9ebe0a15c9bebc,0x431d67c49c100d4c,
    0x4cc5d4becb3e42b6,0x597f299cfc657e2a,0x5fcb6fab3ad6faec,0x6c44198c4a475817,
];

fn sha512_compress(h: &mut [W64; 8], block: &[u8]) {
    let mut w = [0u64; 80];
    for i in 0..16 {
        w[i] = u64::from_be_bytes(block[i*8..(i+1)*8].try_into().unwrap());
    }
    for i in 16..80 {
        let s0 = w[i-15].rotate_right(1)^w[i-15].rotate_right(8)^(w[i-15]>>7);
        let s1 = w[i-2].rotate_right(19)^w[i-2].rotate_right(61)^(w[i-2]>>6);
        w[i] = w[i-16].wrapping_add(s0).wrapping_add(w[i-7]).wrapping_add(s1);
    }
    let mut v = *h;
    for i in 0..80 {
        let s1 = v[4].rotate_right(14)^v[4].rotate_right(18)^v[4].rotate_right(41);
        let ch = (v[4]&v[5])|(!v[4]&v[6]);
        let t1 = v[7].wrapping_add(s1).wrapping_add(ch).wrapping_add(K512[i]).wrapping_add(w[i]);
        let s0 = v[0].rotate_right(28)^v[0].rotate_right(34)^v[0].rotate_right(39);
        let maj = (v[0]&v[1])|(v[0]&v[2])|(v[1]&v[2]);
        let t2 = s0.wrapping_add(maj);
        v[7]=v[6]; v[6]=v[5]; v[5]=v[4]; v[4]=v[3].wrapping_add(t1);
        v[3]=v[2]; v[2]=v[1]; v[1]=v[0]; v[0]=t1.wrapping_add(t2);
    }
    for i in 0..8 { h[i] = h[i].wrapping_add(v[i]); }
}

pub fn sha512(data: &[u8]) -> [u8; 64] {
    let mut h: [W64; 8] = [
        0x6a09e667f3bcc908,0xbb67ae8584caa73b,0x3c6ef372fe94f82b,0xa54ff53a5f1d36f1,
        0x510e527fade682d1,0x9b05688c2b3e6c1f,0x1f83d9abfb41bd6b,0x5be0cd19137e2179
    ];
    for block in data.chunks_exact(128) {
        sha512_compress(&mut h, block);
    }
    let rem = data.len() % 128;
    let tail_len = if rem + 17 <= 128 { 128 } else { 256 };
    let mut tail = [0u8; 256];
    tail[..rem].copy_from_slice(&data[data.len() - rem..]);
    tail[rem] = 0x80;
    tail[tail_len - 16..tail_len].copy_from_slice(&(data.len() as u128).wrapping_mul(8).to_be_bytes());
    sha512_compress(&mut h, &tail[..128]);
    if tail_len == 256 {
        sha512_compress(&mut h, &tail[128..]);
    }
    let mut out=[0u8;64];
    for i in 0..8 { out[i*8..(i+1)*8].copy_from_slice(&h[i].to_be_bytes()); }
    out
}

const KECCAK_RC: [u64; 24] = [
    0x0000000000000001,0x0000000000008082,0x800000000000808a,0x8000000080008000,
    0x000000000000808b,0x0000000080000001,0x8000000080008081,0x8000000000008009,
    0x000000000000008a,0x0000000000000088,0x0000000080008009,0x000000008000000a,
    0x000000008000808b,0x800000000000008b,0x8000000000008089,0x8000000000008003,
    0x8000000000008002,0x8000000000000080,0x000000000000800a,0x800000008000000a,
    0x8000000080008081,0x8000000000008080,0x0000000080000001,0x8000000080008008,
];

const KECCAK_ROT: [u32; 25] = [
    0,1,62,28,27,36,44,6,55,20,3,10,43,25,39,41,45,15,21,8,18,2,61,56,14,
];

fn keccak_f1600(a: &mut [u64; 25]) {
    for round in 0..24 {
        let mut c = [0u64; 5];
        for x in 0..5 { c[x] = a[x] ^ a[x+5] ^ a[x+10] ^ a[x+15] ^ a[x+20]; }
        for x in 0..5 {
            let d = c[(x + 4) % 5] ^ c[(x + 1) % 5].rotate_left(1);
            for y in 0..5 { a[x + 5*y] ^= d; }
        }
        let mut b = [0u64; 25];
        for x in 0..5 {
            for y in 0..5 {
                let idx = x + 5*y;
                b[y + 5*((2*x + 3*y) % 5)] = a[idx].rotate_left(KECCAK_ROT[idx]);
            }
        }
        for y in 0..5 {
            for x in 0..5 {
                a[x + 5*y] = b[x + 5*y] ^ ((!b[(x + 1) % 5 + 5*y]) & b[(x + 2) % 5 + 5*y]);
            }
        }
        a[0] ^= KECCAK_RC[round];
    }
}

pub(crate) struct KeccakState {
    state: [u64; 25],
    rate: usize,
    pos: usize,
}

impl KeccakState {
    pub(crate) fn new(rate: usize) -> Self {
        KeccakState { state: [0u64; 25], rate, pos: 0 }
    }

    fn xor_byte(&mut self, offset: usize, byte: u8) {
        self.state[offset / 8] ^= (byte as u64) << (8 * (offset % 8));
    }

    fn byte(&self, offset: usize) -> u8 {
        (self.state[offset / 8] >> (8 * (offset % 8))) as u8
    }

    pub fn absorb(&mut self, mut data: &[u8]) {
        while !data.is_empty() {
            let take = (self.rate - self.pos).min(data.len());
            for i in 0..take { self.xor_byte(self.pos + i, data[i]); }
            self.pos += take;
            data = &data[take..];
            if self.pos == self.rate {
                keccak_f1600(&mut self.state);
                self.pos = 0;
            }
        }
    }

    pub fn pad(&mut self, domain: u8) {
        self.xor_byte(self.pos, domain);
        self.xor_byte(self.rate - 1, 0x80);
        keccak_f1600(&mut self.state);
        self.pos = 0;
    }

    pub fn squeeze(&mut self, out: &mut [u8]) {
        let mut written = 0;
        while written < out.len() {
            if self.pos == self.rate {
                keccak_f1600(&mut self.state);
                self.pos = 0;
            }
            let take = (self.rate - self.pos).min(out.len() - written);
            for i in 0..take { out[written + i] = self.byte(self.pos + i); }
            self.pos += take;
            written += take;
        }
    }
}

pub fn sha3_256(data: &[u8]) -> [u8; 32] {
    let mut st = KeccakState::new(136);
    st.absorb(data);
    st.pad(0x06);
    let mut out = [0u8; 32];
    st.squeeze(&mut out);
    out
}

pub fn sha3_512(data: &[u8]) -> [u8; 64] {
    let mut st = KeccakState::new(72);
    st.absorb(data);
    st.pad(0x06);
    let mut out = [0u8; 64];
    st.squeeze(&mut out);
    out
}

pub fn shake128(data: &[u8], out: &mut [u8]) {
    let mut st = KeccakState::new(168);
    st.absorb(data);
    st.pad(0x1f);
    st.squeeze(out);
}

pub fn shake256(data: &[u8], out: &mut [u8]) {
    let mut st = KeccakState::new(136);
    st.absorb(data);
    st.pad(0x1f);
    st.squeeze(out);
}

#[cfg(test)]
mod tests {
    use super::*;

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
    fn sha1_multi_block() {
        assert_eq!(hex(&sha1(&[0x61u8; 1000])), "291e9a6c66994949b57ba5e650361e98fc36b1ba");
    }

    #[test]
    fn sha256_two_block_tail() {
        assert_eq!(hex(&sha256(&[0x61u8; 56])), "b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a");
        assert_eq!(hex(&sha256(&[0x62u8; 63])), "94e419fabac7f930810f9636354042f8c1426d2f834d4ab65c93dc1e69326b13");
    }
}
