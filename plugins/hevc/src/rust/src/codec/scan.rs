#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScanOrder {
    Diag,
    Horiz,
    Vert,
}

const fn build_scan<const N: usize>(width: usize, height: usize, order: ScanOrder) -> [(usize, usize); N] {
    let mut out = [(0usize, 0usize); N];
    let mut idx = 0usize;
    match order {
        ScanOrder::Horiz => {
            let mut y = 0usize;
            while y < height {
                let mut x = 0usize;
                while x < width {
                    out[idx] = (x, y);
                    idx += 1;
                    x += 1;
                }
                y += 1;
            }
        }
        ScanOrder::Vert => {
            let mut x = 0usize;
            while x < width {
                let mut y = 0usize;
                while y < height {
                    out[idx] = (x, y);
                    idx += 1;
                    y += 1;
                }
                x += 1;
            }
        }
        ScanOrder::Diag => {
            let max_sum = width + height - 2;
            let mut sum = 0usize;
            while sum <= max_sum {
                let x_min = if sum > height - 1 { sum - (height - 1) } else { 0 };
                let x_max = if sum < width - 1 { sum } else { width - 1 };
                let mut x = x_min;
                while x <= x_max {
                    out[idx] = (x, sum - x);
                    idx += 1;
                    x += 1;
                }
                sum += 1;
            }
        }
    }
    out
}

const fn build_inv<const N: usize>(width: usize, height: usize, order: ScanOrder) -> [u8; N] {
    let scan = build_scan::<N>(width, height, order);
    let mut inv = [0u8; N];
    let mut i = 0usize;
    while i < N {
        let (x, y) = scan[i];
        inv[y * width + x] = i as u8;
        i += 1;
    }
    inv
}

static SCAN4_DIAG: [(usize, usize); 16] = build_scan(4, 4, ScanOrder::Diag);
static SCAN4_HORIZ: [(usize, usize); 16] = build_scan(4, 4, ScanOrder::Horiz);
static SCAN4_VERT: [(usize, usize); 16] = build_scan(4, 4, ScanOrder::Vert);
static SCAN_CG2_DIAG: [(usize, usize); 4] = build_scan(2, 2, ScanOrder::Diag);
static SCAN_CG2_HORIZ: [(usize, usize); 4] = build_scan(2, 2, ScanOrder::Horiz);
static SCAN_CG2_VERT: [(usize, usize); 4] = build_scan(2, 2, ScanOrder::Vert);
static SCAN_CG4_DIAG: [(usize, usize); 16] = build_scan(4, 4, ScanOrder::Diag);
static SCAN_CG8_DIAG: [(usize, usize); 64] = build_scan(8, 8, ScanOrder::Diag);
static SCAN_CG8_HORIZ: [(usize, usize); 64] = build_scan(8, 8, ScanOrder::Horiz);
static SCAN_CG8_VERT: [(usize, usize); 64] = build_scan(8, 8, ScanOrder::Vert);
static SCAN_SINGLE: [(usize, usize); 1] = [(0, 0)];
static INV4_DIAG: [u8; 16] = build_inv(4, 4, ScanOrder::Diag);
static INV4_HORIZ: [u8; 16] = build_inv(4, 4, ScanOrder::Horiz);
static INV4_VERT: [u8; 16] = build_inv(4, 4, ScanOrder::Vert);
static INV_CG2_DIAG: [u8; 4] = build_inv(2, 2, ScanOrder::Diag);
static INV_CG2_HORIZ: [u8; 4] = build_inv(2, 2, ScanOrder::Horiz);
static INV_CG2_VERT: [u8; 4] = build_inv(2, 2, ScanOrder::Vert);
static INV_CG4_DIAG: [u8; 16] = build_inv(4, 4, ScanOrder::Diag);
static INV_CG8_DIAG: [u8; 64] = build_inv(8, 8, ScanOrder::Diag);
static INV_CG8_HORIZ: [u8; 64] = build_inv(8, 8, ScanOrder::Horiz);
static INV_CG8_VERT: [u8; 64] = build_inv(8, 8, ScanOrder::Vert);

pub fn scan_table_4(order: ScanOrder) -> &'static [(usize, usize)] {
    match order {
        ScanOrder::Diag => &SCAN4_DIAG,
        ScanOrder::Horiz => &SCAN4_HORIZ,
        ScanOrder::Vert => &SCAN4_VERT,
    }
}

pub fn scan_table_cg(size: usize, order: ScanOrder) -> &'static [(usize, usize)] {
    match (size, order) {
        (2, ScanOrder::Diag) => &SCAN_CG2_DIAG,
        (2, ScanOrder::Horiz) => &SCAN_CG2_HORIZ,
        (2, ScanOrder::Vert) => &SCAN_CG2_VERT,
        (4, ScanOrder::Horiz) => &SCAN4_HORIZ,
        (4, ScanOrder::Vert) => &SCAN4_VERT,
        (4, _) => &SCAN_CG4_DIAG,
        (8, ScanOrder::Horiz) => &SCAN_CG8_HORIZ,
        (8, ScanOrder::Vert) => &SCAN_CG8_VERT,
        (8, _) => &SCAN_CG8_DIAG,
        _ => &SCAN_SINGLE,
    }
}

pub fn scan_inv_4(order: ScanOrder, x: usize, y: usize) -> usize {
    let idx = y * 4 + x;
    match order {
        ScanOrder::Diag => INV4_DIAG[idx] as usize,
        ScanOrder::Horiz => INV4_HORIZ[idx] as usize,
        ScanOrder::Vert => INV4_VERT[idx] as usize,
    }
}

pub fn scan_inv_cg(size: usize, order: ScanOrder, x: usize, y: usize) -> usize {
    let idx = y * size + x;
    match (size, order) {
        (2, ScanOrder::Diag) => INV_CG2_DIAG[idx] as usize,
        (2, ScanOrder::Horiz) => INV_CG2_HORIZ[idx] as usize,
        (2, ScanOrder::Vert) => INV_CG2_VERT[idx] as usize,
        (4, ScanOrder::Horiz) => INV4_HORIZ[idx] as usize,
        (4, ScanOrder::Vert) => INV4_VERT[idx] as usize,
        (4, _) => INV_CG4_DIAG[idx] as usize,
        (8, ScanOrder::Horiz) => INV_CG8_HORIZ[idx] as usize,
        (8, ScanOrder::Vert) => INV_CG8_VERT[idx] as usize,
        (8, _) => INV_CG8_DIAG[idx] as usize,
        _ => 0,
    }
}


pub fn fill_scan_positions(width: usize, height: usize, order: ScanOrder, out: &mut [(usize, usize)]) -> usize {
    let mut idx = 0usize;
    match order {
        ScanOrder::Horiz => {
            for y in 0..height {
                for x in 0..width {
                    out[idx] = (x, y);
                    idx += 1;
                }
            }
        }
        ScanOrder::Vert => {
            for x in 0..width {
                for y in 0..height {
                    out[idx] = (x, y);
                    idx += 1;
                }
            }
        }
        ScanOrder::Diag => {
            let max_sum = width + height - 2;
            for sum in 0..=max_sum {
                let x_min = sum.saturating_sub(height - 1);
                let x_max = (width - 1).min(sum);
                for x in x_min..=x_max {
                    let y = sum - x;
                    out[idx] = (x, y);
                    idx += 1;
                }
            }
        }
    }
    idx
}

pub fn scan_positions(width: usize, height: usize, order: ScanOrder) -> Vec<(usize, usize)> {
    let mut out = Vec::with_capacity(width * height);
    match order {
        ScanOrder::Horiz => {
            for y in 0..height {
                for x in 0..width {
                    out.push((x, y));
                }
            }
        }
        ScanOrder::Vert => {
            for x in 0..width {
                for y in 0..height {
                    out.push((x, y));
                }
            }
        }
        ScanOrder::Diag => {
            let max_sum = width + height - 2;
            for sum in 0..=max_sum {
                let x_min = sum.saturating_sub(height - 1);
                let x_max = (width - 1).min(sum);
                for x in x_min..=x_max {
                    let y = sum - x;
                    out.push((x, y));
                }
            }
        }
    }
    out
}

pub fn scan_index(width: usize, height: usize, order: ScanOrder, x: usize, y: usize) -> usize {
    let positions = scan_positions(width, height, order);
    positions.iter().position(|&(px, py)| px == x && py == y).unwrap_or(0)
}

pub fn scan_xy(width: usize, height: usize, order: ScanOrder, idx: usize) -> (usize, usize) {
    let positions = scan_positions(width, height, order);
    positions.get(idx).copied().unwrap_or((0, 0))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diag_4x4_matches_standard_order() {
        let expected = vec![
            (0, 0), (0, 1), (1, 0), (0, 2),
            (1, 1), (2, 0), (0, 3), (1, 2),
            (2, 1), (3, 0), (1, 3), (2, 2),
            (3, 1), (2, 3), (3, 2), (3, 3),
        ];
        assert_eq!(scan_positions(4, 4, ScanOrder::Diag), expected);
    }

    #[test]
    fn horizontal_and_vertical_orders_cover_block() {
        let h = scan_positions(4, 2, ScanOrder::Horiz);
        assert_eq!(h[0], (0, 0));
        assert_eq!(h[3], (3, 0));
        assert_eq!(h[4], (0, 1));
        let v = scan_positions(2, 4, ScanOrder::Vert);
        assert_eq!(v[0], (0, 0));
        assert_eq!(v[1], (0, 1));
        assert_eq!(v[4], (1, 0));
    }

    #[test]
    fn scan_index_is_inverse_position() {
        for (idx, (x, y)) in scan_positions(8, 8, ScanOrder::Diag).into_iter().enumerate() {
            assert_eq!(scan_index(8, 8, ScanOrder::Diag, x, y), idx);
        }
    }
}
