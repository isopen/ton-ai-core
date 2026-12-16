use super::cabac_tables::{CABAC_TRANS, HEVC_CONTEXTS, INIT_VALUES};

pub struct Cabac<'a> {
    low: u32,
    range: u32,
    data: &'a [u8],
    pos: usize,
}

impl<'a> Cabac<'a> {
    pub fn new(data: &'a [u8], offset: usize) -> Result<Self, ()> {
        if offset + 2 > data.len() {
            return Err(());
        }
        let low = ((data[offset] as u32) << 18) | ((data[offset + 1] as u32) << 10) | (1 << 9);
        Ok(Self { low, range: 0x1FE, data, pos: offset + 2 })
    }

    fn read_pair(&self, pos: usize) -> u32 {
        let b0 = self.data.get(pos).copied().unwrap_or(0) as u32;
        let b1 = self.data.get(pos + 1).copied().unwrap_or(0) as u32;
        (b0 << 9) | (b1 << 1)
    }

    pub fn decode_bin(&mut self, state: &mut u8) -> u32 {
        let s = *state as usize & 127;
        let q = ((self.range >> 6) & 3) as usize;
        let idx = (q << 7) | s;
        let t = CABAC_TRANS[idx];
        let range_lps = t & 0xFF;
        let mut range = self.range - range_lps;
        let threshold = range << 17;
        let lps = self.low > threshold;
        let bit = ((s as u32) & 1) ^ (lps as u32);
        if lps {
            self.low = self.low.wrapping_sub(threshold);
            range = range_lps;
            *state = ((t >> 16) & 0xFF) as u8;
        } else {
            *state = ((t >> 8) & 0xFF) as u8;
        }
        self.range = range;
        let shift = range.leading_zeros().saturating_sub(23);
        self.range <<= shift;
        self.low = self.low.wrapping_shl(shift);
        if self.low & 0xFFFF == 0 {
            let pair = self.read_pair(self.pos);
            let i = self.low.trailing_zeros().wrapping_sub(16);
            self.low = self.low.wrapping_add(pair.wrapping_sub(0xFFFF) << i);
            self.pos += 2;
        }
        bit
    }

    pub fn bypass(&mut self) -> u32 {
        self.low = self.low.wrapping_add(self.low);
        if self.low & 0xFFFF == 0 {
            let pair = self.read_pair(self.pos);
            self.low = self.low.wrapping_add(pair).wrapping_sub(0xFFFF);
            self.pos += 2;
        }
        if self.low < (self.range << 17) {
            0
        } else {
            self.low = self.low.wrapping_sub(self.range << 17);
            1
        }
    }

    pub fn bypass_bits(&mut self, count: u32) -> u32 {
        let mut v = 0u32;
        for _ in 0..count {
            v = (v << 1) | self.bypass();
        }
        v
    }

    pub fn terminate(&mut self) -> u32 {
        self.range -= 2;
        if self.low < (self.range << 17) {
            let shift = if self.range < 0x100 { 1 } else { 0 };
            self.range <<= shift;
            self.low = self.low.wrapping_shl(shift);
            if self.low & 0xFFFF == 0 {
                let pair = self.read_pair(self.pos);
                self.low = self.low.wrapping_add(pair).wrapping_sub(0xFFFF);
                self.pos += 2;
            }
            0
        } else {
            1
        }
    }

    pub fn reinit_at(&mut self, offset: usize) -> Result<(), ()> {
        if offset + 2 > self.data.len() {
            return Err(());
        }
        self.low = ((self.data[offset] as u32) << 18)
            | ((self.data[offset + 1] as u32) << 10)
            | (1 << 9);
        self.range = 0x1FE;
        self.pos = offset + 2;
        Ok(())
    }

    pub fn align_bypass(&mut self) {
        self.range = 256;
    }

    pub fn position(&self) -> usize {
        self.pos
    }

    pub fn rbsp(&self) -> &[u8] {
        self.data
    }

    pub fn pcm_byte_position(&self) -> usize {
        let mut ptr = self.pos;
        if self.low & 0x1 != 0 {
            ptr = ptr.saturating_sub(1);
        }
        if self.low & 0x1FF != 0 {
            ptr = ptr.saturating_sub(1);
        }
        ptr
    }
}

pub fn init_state(init_value: u8, qp: i32) -> u8 {
    let slope = (init_value >> 4) as i32;
    let offset = (init_value & 0x0f) as i32;
    let m = slope * 5 - 45;
    let n = (offset << 3) - 16;
    let q = qp.clamp(0, 51);
    let mut pre = 2 * (((m * q) >> 4) + n) - 127;
    pre ^= pre >> 31;
    if pre > 124 {
        pre = 124 + (pre & 1);
    }
    pre as u8
}

#[derive(Clone)]
pub struct Contexts {
    pub state: [u8; HEVC_CONTEXTS],
    pub stat_coeff: [u8; 4],
}

impl Contexts {
    pub fn new(slice_type: u8, qp: i32, cabac_init_flag: bool) -> Self {
        let base = 2i32 - slice_type as i32;
        let idx = if slice_type != 2 && cabac_init_flag { base ^ 3 } else { base };
        let row = &INIT_VALUES[idx.clamp(0, 2) as usize];
        let mut state = [0u8; HEVC_CONTEXTS];
        for (dst, &src) in state.iter_mut().zip(row.iter()) {
            *dst = init_state(src, qp);
        }
        Self { state, stat_coeff: [0; 4] }
    }
}
