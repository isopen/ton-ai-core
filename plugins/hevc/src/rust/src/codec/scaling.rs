use super::bitstream::BitReader;
use super::params::ParseError;

const DEFAULT_INTRA: [u8; 64] = [
    16, 16, 16, 16, 17, 18, 21, 24,
    16, 16, 16, 16, 17, 19, 22, 25,
    16, 16, 17, 18, 20, 22, 25, 29,
    16, 16, 18, 21, 24, 27, 31, 36,
    17, 17, 20, 24, 30, 35, 41, 47,
    18, 19, 22, 27, 35, 44, 54, 65,
    21, 22, 25, 31, 41, 54, 70, 88,
    24, 25, 29, 36, 47, 65, 88, 115,
];

const DEFAULT_INTER: [u8; 64] = [
    16, 16, 16, 16, 17, 18, 20, 24,
    16, 16, 16, 17, 18, 20, 24, 25,
    16, 16, 17, 18, 20, 24, 25, 28,
    16, 17, 18, 20, 24, 25, 28, 33,
    17, 18, 20, 24, 25, 28, 33, 41,
    18, 20, 24, 25, 28, 33, 41, 54,
    20, 24, 25, 28, 33, 41, 54, 71,
    24, 25, 28, 33, 41, 54, 71, 91,
];

const DIAG4_X: [usize; 16] = [0, 0, 1, 0, 1, 2, 0, 1, 2, 3, 1, 2, 3, 2, 3, 3];
const DIAG4_Y: [usize; 16] = [0, 1, 0, 2, 1, 0, 3, 2, 1, 0, 3, 2, 1, 3, 2, 3];

const DIAG8_X: [usize; 64] = [
    0, 0, 1, 0, 1, 2, 0, 1, 2, 3, 0, 1, 2, 3, 4, 0,
    1, 2, 3, 4, 5, 0, 1, 2, 3, 4, 5, 6, 0, 1, 2, 3,
    4, 5, 6, 7, 1, 2, 3, 4, 5, 6, 7, 2, 3, 4, 5, 6,
    7, 3, 4, 5, 6, 7, 4, 5, 6, 7, 5, 6, 7, 6, 7, 7,
];

const DIAG8_Y: [usize; 64] = [
    0, 1, 0, 2, 1, 0, 3, 2, 1, 0, 4, 3, 2, 1, 0, 5,
    4, 3, 2, 1, 0, 6, 5, 4, 3, 2, 1, 0, 7, 6, 5, 4,
    3, 2, 1, 0, 7, 6, 5, 4, 3, 2, 1, 7, 6, 5, 4, 3,
    2, 7, 6, 5, 4, 3, 7, 6, 5, 4, 7, 6, 5, 7, 6, 7,
];

#[derive(Debug, Clone)]
pub struct ScalingList {
    pub sl: [[[u8; 64]; 6]; 4],
    pub sl_dc: [[u8; 6]; 2],
}

impl Default for ScalingList {
    fn default() -> Self {
        let mut sl = [[[16u8; 64]; 6]; 4];
        for size_id in 1..4 {
            for matrix_id in 0..6 {
                sl[size_id][matrix_id] = if matrix_id < 3 {
                    DEFAULT_INTRA
                } else {
                    DEFAULT_INTER
                };
            }
        }
        let sl_dc = [[16u8; 6]; 2];
        Self { sl, sl_dc }
    }
}

pub fn parse_scaling_list_data(br: &mut BitReader<'_>, sl: &mut ScalingList) -> Result<(), ParseError> {
    for size_id in 0usize..4 {
        let step = if size_id == 3 { 3 } else { 1 };
        let mut matrix_id = 0usize;
        while matrix_id < 6 {
            let pred_mode_flag = br.read_flag()?;
            if !pred_mode_flag {
                let delta = br.read_ue()? as usize;
                if delta != 0 {
                    let actual = delta * step;
                    if matrix_id < actual {
                        return Err(ParseError::Invalid);
                    }
                    let src_id = matrix_id - actual;
                    let num = if size_id == 0 { 16 } else { 64 };
                    let src = sl.sl[size_id][src_id];
                    sl.sl[size_id][matrix_id][..num].copy_from_slice(&src[..num]);
                    if size_id > 1 {
                        sl.sl_dc[size_id - 2][matrix_id] =
                            sl.sl_dc[size_id - 2][src_id];
                    }
                }
            } else {
                let coef_num = 64usize.min(1usize << (4 + size_id * 2));
                let mut next_coef = 8i32;
                if size_id > 1 {
                    let dc_minus8 = br.read_se()?;
                    if !(-7..=247).contains(&dc_minus8) {
                        return Err(ParseError::Invalid);
                    }
                    let dc = (dc_minus8 + 8) as u8;
                    sl.sl_dc[size_id - 2][matrix_id] = dc;
                    next_coef = dc as i32;
                }
                for i in 0..coef_num {
                    let pos = if size_id == 0 {
                        4 * DIAG4_Y[i] + DIAG4_X[i]
                    } else {
                        8 * DIAG8_Y[i] + DIAG8_X[i]
                    };
                    let delta = br.read_se()?.clamp(-128, 127);
                    next_coef = (next_coef + delta + 256).rem_euclid(256);
                    sl.sl[size_id][matrix_id][pos] = next_coef as u8;
                }
            }
            matrix_id += step;
        }
    }
    Ok(())
}

pub fn resolve_matrix<'a>(
    sps: &'a super::params::Sps,
    pps: &'a super::params::Pps,
    log2_size: u8,
    c_idx: usize,
    is_intra: bool,
) -> Option<(&'a [u8; 64], u8)> {
    if !sps.scaling_list_enabled {
        return None;
    }
    let list = if pps.scaling_list_data_present {
        &pps.scaling_list
    } else {
        &sps.scaling_list
    };
    let matrix_id = if is_intra { 0 } else { 3 } + c_idx;
    let size_id = if log2_size == 5 && c_idx != 0 {
        2
    } else {
        (log2_size - 2) as usize
    };
    let matrix = &list.sl[size_id][matrix_id];
    let dc_scale = if size_id >= 2 {
        list.sl_dc[size_id - 2][matrix_id]
    } else {
        matrix[0]
    };
    Some((matrix, dc_scale))
}

pub fn matrix_scale(matrix: &[u8; 64], dc_scale: u8, log2_size: u8, x: usize, y: usize) -> i64 {
    if x == 0 && y == 0 && log2_size >= 4 {
        return dc_scale as i64;
    }
    let pos = match log2_size {
        2 => (y << 2) + x,
        3 => (y << 3) + x,
        4 => ((y >> 1) << 3) + (x >> 1),
        5 => ((y >> 2) << 3) + (x >> 2),
        _ => 0,
    };
    matrix.get(pos).copied().unwrap_or(16) as i64
}
