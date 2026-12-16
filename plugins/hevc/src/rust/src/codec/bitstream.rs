use std::borrow::Cow;

pub struct BitReader<'a> {
    data: &'a [u8],
    bit_pos: usize,
}

impl<'a> BitReader<'a> {
    pub fn new(data: &'a [u8]) -> Self {
        Self { data, bit_pos: 0 }
    }

    pub fn bits_left(&self) -> usize {
        self.data.len().saturating_mul(8).saturating_sub(self.bit_pos)
    }

    pub fn position(&self) -> usize {
        self.bit_pos
    }

    pub fn read_bit(&mut self) -> Result<u32, ()> {
        if self.bit_pos >= self.data.len() * 8 {
            return Err(());
        }
        let byte = self.data[self.bit_pos >> 3];
        let bit = (byte >> (7 - (self.bit_pos & 7))) & 1;
        self.bit_pos += 1;
        Ok(bit as u32)
    }

    pub fn read_bits(&mut self, count: u32) -> Result<u32, ()> {
        if count > 32 || self.bits_left() < count as usize {
            return Err(());
        }
        let mut out = 0u32;
        for _ in 0..count {
            out = (out << 1) | self.read_bit()?;
        }
        Ok(out)
    }

    pub fn read_flag(&mut self) -> Result<bool, ()> {
        Ok(self.read_bit()? != 0)
    }

    pub fn read_ue(&mut self) -> Result<u32, ()> {
        let mut zeros = 0u32;
        while self.read_bit()? == 0 {
            zeros += 1;
            if zeros > 31 {
                return Err(());
            }
        }
        if zeros == 0 {
            return Ok(0);
        }
        let rest = self.read_bits(zeros)?;
        Ok(((1u64 << zeros) - 1 + rest as u64) as u32)
    }

    pub fn read_se(&mut self) -> Result<i32, ()> {
        let value = self.read_ue()? as i64;
        let signed = if value % 2 == 0 { -(value / 2) } else { (value + 1) / 2 };
        Ok(signed as i32)
    }

    pub fn align_to_byte(&mut self) {
        let rem = self.bit_pos & 7;
        if rem != 0 {
            self.bit_pos += 8 - rem;
        }
    }

    pub fn skip_bits(&mut self, count: usize) -> Result<(), ()> {
        if self.bits_left() < count {
            return Err(());
        }
        self.bit_pos += count;
        Ok(())
    }

    pub fn more_rbsp_data(&self) -> bool {
        let total = self.data.len() * 8;
        if self.bit_pos >= total {
            return false;
        }
        let rem = total - self.bit_pos;
        if rem <= 8 {
            let byte = self.data[self.data.len() - 1];
            let mask = if rem == 8 { 0xff } else { 0xffu8 << (8 - rem) };
            return byte & mask != (1u8 << (rem - 1));
        }
        true
    }
}

pub fn split_annexb(data: &[u8]) -> Vec<&[u8]> {
    let mut out = Vec::new();
    let mut i = 0usize;
    let mut start: Option<usize> = None;
    while i + 2 < data.len() {
        let sc3 = data[i] == 0 && data[i + 1] == 0 && data[i + 2] == 1;
        let sc4 = i + 3 < data.len() && data[i] == 0 && data[i + 1] == 0 && data[i + 2] == 0 && data[i + 3] == 1;
        if sc3 || sc4 {
            if let Some(s) = start {
                let mut e = i;
                while e > s && data[e - 1] == 0 {
                    e -= 1;
                }
                if e > s {
                    out.push(&data[s..e]);
                }
            }
            i += if sc4 { 4 } else { 3 };
            start = Some(i);
        } else {
            i += 1;
        }
    }
    if let Some(s) = start {
        let mut e = data.len();
        while e > s && data[e - 1] == 0 {
            e -= 1;
        }
        if e > s {
            out.push(&data[s..e]);
        }
    }
    out
}

pub fn remove_emulation_prevention(data: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(data.len());
    let mut zeros = 0usize;
    for &b in data {
        if zeros >= 2 && b == 3 {
            zeros = 0;
            continue;
        }
        out.push(b);
        if b == 0 {
            zeros += 1;
        } else {
            zeros = 0;
        }
    }
    out
}

pub fn split_hvcc(data: &[u8], length_size: usize) -> Vec<&[u8]> {
    let mut out = Vec::new();
    if length_size == 0 || length_size > 4 {
        return out;
    }
    let mut off = 0usize;
    while off + length_size <= data.len() {
        let mut len = 0usize;
        for i in 0..length_size {
            len = (len << 8) | data[off + i] as usize;
        }
        off += length_size;
        if len == 0 || off + len > data.len() {
            break;
        }
        out.push(&data[off..off + len]);
        off += len;
    }
    out
}

pub fn rbsp_cow<'a>(data: &'a [u8]) -> Cow<'a, [u8]> {
    if data.windows(3).any(|w| w == [0, 0, 3]) {
        Cow::Owned(remove_emulation_prevention(data))
    } else {
        Cow::Borrowed(data)
    }
}

pub fn rbsp_cow_positions<'a>(data: &'a [u8]) -> (Cow<'a, [u8]>, Vec<u32>) {
    if !data.windows(3).any(|w| w == [0, 0, 3]) {
        return (Cow::Borrowed(data), Vec::new());
    }
    let mut out = Vec::with_capacity(data.len());
    let mut positions = Vec::new();
    let mut zeros = 0usize;
    for (i, &b) in data.iter().enumerate() {
        if zeros >= 2 && b == 3 {
            positions.push(i as u32);
            zeros = 0;
            continue;
        }
        out.push(b);
        if b == 0 {
            zeros += 1;
        } else {
            zeros = 0;
        }
    }
    (Cow::Owned(out), positions)
}
