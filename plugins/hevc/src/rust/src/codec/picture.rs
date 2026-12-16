use super::params::Sps;
use super::sao::SaoParams;
use super::{Frame, PixelData};

#[cfg(target_arch = "wasm32")]
use core::arch::wasm32::*;

#[cfg(target_arch = "wasm32")]
fn pack_row_u8(src: &[u16], dst: &mut [u8], shift: u32) {
    let n = src.len().min(dst.len());
    let mut i = 0usize;
    unsafe {
        if shift == 0 {
            while i + 16 <= n {
                let a = v128_load(src.as_ptr().add(i) as *const v128);
                let b = v128_load(src.as_ptr().add(i + 8) as *const v128);
                let packed = u8x16_narrow_i16x8(a, b);
                v128_store(dst.as_mut_ptr().add(i) as *mut v128, packed);
                i += 16;
            }
        } else {
            while i + 16 <= n {
                let a = u16x8_shr(v128_load(src.as_ptr().add(i) as *const v128), shift);
                let b = u16x8_shr(v128_load(src.as_ptr().add(i + 8) as *const v128), shift);
                let packed = u8x16_narrow_i16x8(a, b);
                v128_store(dst.as_mut_ptr().add(i) as *mut v128, packed);
                i += 16;
            }
        }
    }
    while i < n {
        let v = (src[i] >> shift) as u16;
        dst[i] = if v > 255 { 255 } else { v as u8 };
        i += 1;
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn pack_row_u8(src: &[u16], dst: &mut [u8], shift: u32) {
    let n = src.len().min(dst.len());
    for i in 0..n {
        let v = (src[i] >> shift) as u16;
        dst[i] = if v > 255 { 255 } else { v as u8 };
    }
}

#[derive(Clone, Copy, Default, Debug, PartialEq, Eq)]
pub struct Mv {
    pub x: i16,
    pub y: i16,
}

#[derive(Clone, Copy, Debug)]
pub struct MvField {
    pub pred_flag: u8,
    pub ref_idx: [i8; 2],
    pub mv: [Mv; 2],
}

impl Default for MvField {
    fn default() -> Self {
        Self {
            pred_flag: 0,
            ref_idx: [-1, -1],
            mv: [Mv::default(); 2],
        }
    }
}

impl MvField {
    pub fn is_available(&self) -> bool {
        self.pred_flag != 0
    }

    pub fn remove_l1(&self) -> Self {
        if self.pred_flag & 1 != 0 {
            Self {
                pred_flag: 1,
                ref_idx: [self.ref_idx[0], -1],
                mv: [self.mv[0], Mv::default()],
            }
        } else {
            *self
        }
    }

    pub fn onto_l0_from_l1(&self) -> Self {
        if self.pred_flag & 2 != 0 {
            Self {
                pred_flag: 1,
                ref_idx: [self.ref_idx[1], -1],
                mv: [self.mv[1], Mv::default()],
            }
        } else {
            *self
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Cell {
    pub mode: u8,
    pub intra_luma: u8,
    pub intra_chroma: u8,
    pub skipped: bool,
    pub cbf_luma: bool,
    pub cbf_cb: bool,
    pub cbf_cr: bool,
    pub transform_skip: bool,
    pub transquant_bypass: bool,
    pub ct_depth: u8,
    pub qp_y: i8,
    pub qp_cb: i8,
    pub qp_cr: i8,
}

impl Default for Cell {
    fn default() -> Self {
        Self {
            mode: 0,
            intra_luma: 1,
            intra_chroma: 0,
            skipped: false,
            cbf_luma: false,
            cbf_cb: false,
            cbf_cr: false,
            transform_skip: false,
            transquant_bypass: false,
            ct_depth: 0,
            qp_y: 26,
            qp_cb: 26,
            qp_cr: 26,
        }
    }
}

pub struct Picture {
    pub width: usize,
    pub height: usize,
    pub aligned_width: usize,
    pub aligned_height: usize,
    pub chroma_format_idc: u32,
    pub separate_colour_plane: bool,
    pub bit_depth_y: u8,
    pub bit_depth_c: u8,
    pub ctb_log2: u8,
    pub min_cb_log2: u8,
    pub cell_w: usize,
    pub cell_h: usize,
    pub planes: [Vec<u16>; 3],
    pub strides: [usize; 3],
    pub plane_w: [usize; 3],
    pub plane_h: [usize; 3],
    pub cells: Vec<Cell>,
    pub mv: Vec<MvField>,
    pub slice_addr: Vec<i32>,
    pub tile_id: Vec<u16>,
    pub ctb_rs_to_ts: Vec<u32>,
    pub ctb_ts_to_rs: Vec<u32>,
    pub sao_params: Vec<SaoParams>,
    pub bs_h: Vec<u8>,
    pub bs_v: Vec<u8>,
    pub deblock_disabled: Vec<bool>,
    pub deblock_beta: Vec<i8>,
    pub deblock_tc: Vec<i8>,
    pub filter_slice_edges: Vec<bool>,
    pub ref_pocs: [Vec<i32>; 2],
    pub ref_is_lt: [Vec<bool>; 2],
    pub poc: i32,
    pub is_ref: bool,
    pub decoded: bool,
}

impl Picture {
    pub fn new(sps: &Sps, poc: i32) -> Self {
        let ctb = sps.ctb_size() as usize;
        let aligned_width = ((sps.width as usize + ctb - 1) / ctb).max(1) * ctb;
        let aligned_height = ((sps.height as usize + ctb - 1) / ctb).max(1) * ctb;
        let sub_w = sps.sub_width_c() as usize;
        let sub_h = sps.sub_height_c() as usize;
        let chroma = sps.chroma_array_type();
        let (cw, ch) = match chroma {
            0 => (0, 0),
            1 => (aligned_width / 2, aligned_height / 2),
            2 => (aligned_width / 2, aligned_height),
            _ => (aligned_width, aligned_height),
        };
        let plane_w = [aligned_width, cw, cw];
        let plane_h = [aligned_height, ch, ch];
        let strides = [aligned_width, cw.max(1), cw.max(1)];
        let mut planes = [Vec::new(), Vec::new(), Vec::new()];
        for p in 0..3 {
            let len = plane_w[p] * plane_h[p];
            planes[p] = vec![0u16; len];
        }
        let _ = (sub_w, sub_h);
        let cell_w = aligned_width / 4;
        let cell_h = aligned_height / 4;
        let ctb_cols = sps.pic_width_in_ctbs() as usize;
        let ctb_rows = sps.pic_height_in_ctbs() as usize;
        let total_ctbs = ctb_cols * ctb_rows;
        let cells = vec![Cell::default(); cell_w * cell_h];
        let mv = vec![MvField::default(); cell_w * cell_h];
        Self {
            width: sps.width as usize,
            height: sps.height as usize,
            aligned_width,
            aligned_height,
            chroma_format_idc: chroma,
            separate_colour_plane: sps.separate_colour_plane,
            bit_depth_y: sps.bit_depth_luma,
            bit_depth_c: sps.bit_depth_chroma,
            ctb_log2: sps.ctb_log2_size(),
            min_cb_log2: sps.log2_min_cb_size,
            cell_w,
            cell_h,
            planes,
            strides,
            plane_w,
            plane_h,
            cells,
            mv,
            slice_addr: vec![-1; total_ctbs],
            tile_id: vec![0; total_ctbs],
            ctb_rs_to_ts: (0..total_ctbs as u32).collect(),
            ctb_ts_to_rs: (0..total_ctbs as u32).collect(),
            sao_params: vec![SaoParams::default(); total_ctbs],
            bs_h: vec![0; cell_w * cell_h],
            bs_v: vec![0; cell_w * cell_h],
            deblock_disabled: vec![false; total_ctbs],
            deblock_beta: vec![0; total_ctbs],
            deblock_tc: vec![0; total_ctbs],
            filter_slice_edges: vec![true; total_ctbs],
            ref_pocs: [Vec::new(), Vec::new()],
            ref_is_lt: [Vec::new(), Vec::new()],
            poc,
            is_ref: true,
            decoded: false,
        }
    }

    pub fn ctb_cols(&self, sps: &Sps) -> usize {
        sps.pic_width_in_ctbs() as usize
    }

    pub fn cell_index(&self, x: usize, y: usize) -> usize {
        let cx = (x / 4).min(self.cell_w.saturating_sub(1));
        let cy = (y / 4).min(self.cell_h.saturating_sub(1));
        cy * self.cell_w + cx
    }

    pub fn cell(&self, x: usize, y: usize) -> &Cell {
        &self.cells[self.cell_index(x, y)]
    }

    pub fn cell_mut(&mut self, x: usize, y: usize) -> &mut Cell {
        let idx = self.cell_index(x, y);
        &mut self.cells[idx]
    }

    pub fn mv_at(&self, x: usize, y: usize) -> MvField {
        self.mv[self.cell_index(x, y)]
    }

    pub fn mv_at_mut(&mut self, x: usize, y: usize) -> &mut MvField {
        let idx = self.cell_index(x, y);
        &mut self.mv[idx]
    }

    pub fn set_mv_rect(&mut self, x: usize, y: usize, w: usize, h: usize, field: MvField) {
        let cx0 = x / 4;
        let cy0 = y / 4;
        let cx1 = ((x + w + 3) / 4).min(self.cell_w);
        let cy1 = ((y + h + 3) / 4).min(self.cell_h);
        for cy in cy0..cy1 {
            for cx in cx0..cx1 {
                self.mv[cy * self.cell_w + cx] = field;
            }
        }
    }

    pub fn set_cell_rect<F: Fn(&mut Cell)>(&mut self, x: usize, y: usize, w: usize, h: usize, f: F) {
        let cx0 = x / 4;
        let cy0 = y / 4;
        let cx1 = ((x + w + 3) / 4).min(self.cell_w);
        let cy1 = ((y + h + 3) / 4).min(self.cell_h);
        for cy in cy0..cy1 {
            for cx in cx0..cx1 {
                f(&mut self.cells[cy * self.cell_w + cx]);
            }
        }
    }

    pub fn sample(&self, plane: usize, x: i32, y: i32) -> u16 {
        let w = self.plane_w[plane] as i32;
        let h = self.plane_h[plane] as i32;
        if w <= 0 || h <= 0 {
            return 1u16 << (self.bit_depth_y.saturating_sub(1));
        }
        let x = x.clamp(0, w - 1) as usize;
        let y = y.clamp(0, h - 1) as usize;
        self.planes[plane][y * self.strides[plane] + x]
    }

    pub fn sample_unclamped(&self, plane: usize, x: i32, y: i32) -> Option<u16> {
        let w = self.plane_w[plane] as i32;
        let h = self.plane_h[plane] as i32;
        if x < 0 || y < 0 || x >= w || y >= h {
            return None;
        }
        Some(self.planes[plane][y as usize * self.strides[plane] + x as usize])
    }

    pub fn put(&mut self, plane: usize, x: usize, y: usize, value: u16) {
        if plane >= 3 || self.plane_w[plane] == 0 || self.plane_h[plane] == 0 {
            return;
        }
        if x >= self.plane_w[plane] || y >= self.plane_h[plane] {
            return;
        }
        let idx = y * self.strides[plane] + x;
        self.planes[plane][idx] = value;
    }

    pub fn add_clamped(&mut self, plane: usize, x: usize, y: usize, delta: i32) {
        if plane >= 3 || self.plane_w[plane] == 0 || self.plane_h[plane] == 0 {
            return;
        }
        if x >= self.plane_w[plane] || y >= self.plane_h[plane] {
            return;
        }
        let bd = if plane == 0 { self.bit_depth_y } else { self.bit_depth_c } as u8;
        let max = (1i32 << bd) - 1;
        let idx = y * self.strides[plane] + x;
        let v = self.planes[plane][idx] as i32 + delta;
        self.planes[plane][idx] = v.clamp(0, max) as u16;
    }

    pub fn fill(&mut self, plane: usize, value: u16) {
        self.planes[plane].fill(value);
    }

    pub fn fill_mid_grey(&mut self) {
        let mid_y = 1u16 << (self.bit_depth_y - 1);
        for y in 0..(self.plane_h[0] * self.plane_w[0]) {
            if self.planes[0].get(y).copied() == Some(0) {
                self.planes[0][y] = mid_y;
            }
        }
        if self.chroma_format_idc != 0 {
            for p in 1..3 {
                for v in self.planes[p].iter_mut() {
                    if *v == 0 {
                        *v = 1u16 << (self.bit_depth_c - 1);
                    }
                }
            }
        }
    }

    pub fn to_frame(&self, sps: &Sps) -> Frame {
        let conv_sub_w = match sps.chroma_format_idc {
            1 | 2 => 2,
            _ => 1,
        };
        let conv_sub_h = match sps.chroma_format_idc {
            1 => 2,
            _ => 1,
        };
        let crop_x = (sps.conf_win_left as usize) * conv_sub_w;
        let crop_y = (sps.conf_win_top as usize) * conv_sub_h;
        let disp_w = sps.cropped_width.max(1) as usize;
        let disp_h = sps.cropped_height.max(1) as usize;
        let (cw, ch) = match self.chroma_format_idc {
            0 => (0, 0),
            1 => (disp_w / 2, disp_h / 2),
            2 => (disp_w / 2, disp_h),
            _ => (disp_w, disp_h),
        };
        let c_crop_x = sps.conf_win_left as usize;
        let c_crop_y = sps.conf_win_top as usize;
        let make = |plane: usize, crop_x: usize, crop_y: usize, dst_w: usize, dst_h: usize, bd: u8| -> PixelData {
            let src = &self.planes[plane];
            let stride = self.strides[plane];
            let pw = self.plane_w[plane];
            let ph = self.plane_h[plane];
            if bd <= 8 {
                let mut out = vec![0u8; dst_w * dst_h];
                for row in 0..dst_h {
                    let sy = crop_y + row;
                    if sy >= ph {
                        continue;
                    }
                    let avail = dst_w.min(pw.saturating_sub(crop_x));
                    if avail == 0 {
                        continue;
                    }
                    let src_start = sy * stride + crop_x;
                    let src_row = &src[src_start..src_start + avail];
                    let dst_row = &mut out[row * dst_w..row * dst_w + avail];
                    for (d, &v) in dst_row.iter_mut().zip(src_row) {
                        *d = if v > 255 { 255 } else { v as u8 };
                    }
                }
                PixelData::U8(out)
            } else {
                let mut out = vec![0u16; dst_w * dst_h];
                for row in 0..dst_h {
                    let sy = crop_y + row;
                    if sy >= ph {
                        continue;
                    }
                    let avail = dst_w.min(pw.saturating_sub(crop_x));
                    if avail == 0 {
                        continue;
                    }
                    let src_start = sy * stride + crop_x;
                    out[row * dst_w..row * dst_w + avail].copy_from_slice(&src[src_start..src_start + avail]);
                }
                PixelData::U16(out)
            }
        };
        let y = make(0, crop_x, crop_y, disp_w, disp_h, sps.bit_depth_luma);
        let (u, v) = if self.chroma_format_idc != 0 {
            (
                make(1, c_crop_x, c_crop_y, cw, ch, sps.bit_depth_chroma),
                make(2, c_crop_x, c_crop_y, cw, ch, sps.bit_depth_chroma),
            )
        } else {
            (make(1, 0, 0, 0, 0, sps.bit_depth_chroma), make(2, 0, 0, 0, 0, sps.bit_depth_chroma))
        };
        Frame {
            width: disp_w as u32,
            height: disp_h as u32,
            bit_depth: sps.bit_depth_luma,
            chroma_format_idc: sps.chroma_format_idc,
            y,
            u,
            v,
            yuv420: None,
        }
    }

    pub fn to_yuv420_frame(&self, sps: &Sps) -> Frame {
        let conv_sub_w = match sps.chroma_format_idc {
            1 | 2 => 2,
            _ => 1,
        };
        let conv_sub_h = match sps.chroma_format_idc {
            1 => 2,
            _ => 1,
        };
        let crop_x = (sps.conf_win_left as usize) * conv_sub_w;
        let crop_y = (sps.conf_win_top as usize) * conv_sub_h;
        let c_crop_x = sps.conf_win_left as usize;
        let c_crop_y = sps.conf_win_top as usize;
        let w = sps.cropped_width.max(1) as usize;
        let h = sps.cropped_height.max(1) as usize;
        let chroma = self.chroma_format_idc;
        let cw = (w + 1) / 2;
        let ch = (h + 1) / 2;
        let luma_len = w * h;
        let chroma_len = cw * ch;
        let total = luma_len + chroma_len * 2;
        let mut out = Vec::with_capacity(total);
        unsafe {
            out.set_len(total);
        }
        let bd = sps.bit_depth_luma;
        let shift = bd.saturating_sub(8) as u32;
        let ysrc = &self.planes[0];
        let ystride = self.strides[0];
        let ypw = self.plane_w[0];
        let yph = self.plane_h[0];
        let mut rows_written = 0usize;
        for row in 0..h {
            let sy = crop_y + row;
            if sy >= yph {
                break;
            }
            let avail = w.min(ypw.saturating_sub(crop_x));
            if avail > 0 {
                let src_start = sy * ystride + crop_x;
                let dst_start = row * w;
                pack_row_u8(&ysrc[src_start..src_start + avail], &mut out[dst_start..dst_start + avail], shift);
            }
            if avail < w {
                let tail = row * w + avail;
                out[tail..(row + 1) * w].fill(0);
            }
            rows_written = row + 1;
        }
        if rows_written < h {
            out[rows_written * w..h * w].fill(0);
        }
        if chroma == 0 {
            out[luma_len..].fill(128);
            return Frame {
                width: w as u32,
                height: h as u32,
                bit_depth: bd,
                chroma_format_idc: chroma,
                y: PixelData::U8(Vec::new()),
                u: PixelData::U8(Vec::new()),
                v: PixelData::U8(Vec::new()),
                yuv420: Some((out, cw as u32, ch as u32)),
            };
        }
        if chroma == 2 {
            out[luma_len..].fill(0);
            return Frame {
                width: w as u32,
                height: h as u32,
                bit_depth: bd,
                chroma_format_idc: chroma,
                y: PixelData::U8(Vec::new()),
                u: PixelData::U8(Vec::new()),
                v: PixelData::U8(Vec::new()),
                yuv420: Some((out, cw as u32, ch as u32)),
            };
        }
        let (uw, uh) = if chroma == 1 { (w >> 1, h >> 1) } else { (w, h) };
        if chroma == 1 && bd == 8 && uw > 0 && uh > 0 {
            for plane in 1..=2usize {
                let src = &self.planes[plane];
                let stride = self.strides[plane];
                let pw = self.plane_w[plane];
                let ph = self.plane_h[plane];
                let base_out = luma_len + (plane - 1) * chroma_len;
                for cy in 0..ch {
                    let uy = cy.min(uh - 1);
                    let sy = c_crop_y + uy;
                    let dst_start = base_out + cy * cw;
                    if sy >= ph {
                        out[dst_start..dst_start + cw].fill(0);
                        continue;
                    }
                    let copy_len = cw.min(uw);
                    let avail = copy_len.min(pw.saturating_sub(c_crop_x));
                    if avail > 0 {
                        let src_start = sy * stride + c_crop_x;
                        pack_row_u8(&src[src_start..src_start + avail], &mut out[dst_start..dst_start + avail], 0);
                    }
                    if avail < cw {
                        let fill = if avail > 0 { out[dst_start + avail - 1] } else { 0 };
                        out[dst_start + avail..dst_start + cw].fill(fill);
                    }
                }
            }
        } else {
            let inter = |plane: usize, ux: usize, uy: usize| -> u16 {
                let px = c_crop_x + ux;
                let py = c_crop_y + uy;
                let pw = self.plane_w[plane];
                let ph = self.plane_h[plane];
                if ux >= uw || uy >= uh || px >= pw || py >= ph {
                    return 0;
                }
                self.planes[plane][py * self.strides[plane] + px]
            };
            for cy in 0..ch {
                for cx in 0..cw {
                    let (ux, uy) = if chroma == 1 {
                        (cx.min(uw.saturating_sub(1)), cy.min(uh.saturating_sub(1)))
                    } else {
                        ((cx * 2).min(uw.saturating_sub(1)), (cy * 2).min(uh.saturating_sub(1)))
                    };
                    let u = inter(1, ux, uy) >> shift;
                    let v = inter(2, ux, uy) >> shift;
                    out[luma_len + cy * cw + cx] = u as u8;
                    out[luma_len + chroma_len + cy * cw + cx] = v as u8;
                }
            }
        }
        Frame {
            width: w as u32,
            height: h as u32,
            bit_depth: bd,
            chroma_format_idc: chroma,
            y: PixelData::U8(Vec::new()),
            u: PixelData::U8(Vec::new()),
            v: PixelData::U8(Vec::new()),
            yuv420: Some((out, cw as u32, ch as u32)),
        }
    }
}
