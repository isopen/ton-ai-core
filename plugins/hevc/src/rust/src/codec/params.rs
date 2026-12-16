use super::bitstream::BitReader;
use super::scaling::{parse_scaling_list_data, ScalingList};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ParseError {
    OutOfData,
    Invalid,
    Unsupported,
}

impl From<()> for ParseError {
    fn from(_: ()) -> Self {
        ParseError::OutOfData
    }
}

pub type PResult<T> = Result<T, ParseError>;

#[derive(Debug, Clone, Default)]
pub struct Vps {
    pub id: u32,
    pub max_sub_layers_minus1: u8,
    pub temporal_id_nesting: bool,
}

#[derive(Debug, Clone, Default)]
pub struct ShortTermRps {
    pub num_negative_pics: usize,
    pub num_positive_pics: usize,
    pub delta_poc_s0: Vec<i32>,
    pub delta_poc_s1: Vec<i32>,
    pub used_by_curr_pic_s0: Vec<bool>,
    pub used_by_curr_pic_s1: Vec<bool>,
}

impl ShortTermRps {
    pub fn num_delta_pocs(&self) -> usize {
        self.num_negative_pics + self.num_positive_pics
    }
}

#[derive(Debug, Clone, Default)]
pub struct SpsRangeExtension {
    pub transform_skip_rotation_enabled: bool,
    pub transform_skip_context_enabled: bool,
    pub implicit_rdpcm_enabled: bool,
    pub explicit_rdpcm_enabled: bool,
    pub extended_precision_processing: bool,
    pub intra_smoothing_disabled: bool,
    pub high_precision_offsets_enabled: bool,
    pub persistent_rice_adaptation: bool,
    pub cabac_bypass_alignment_enabled: bool,
}

#[derive(Debug, Clone, Default)]
pub struct Sps {
    pub id: u32,
    pub vps_id: u32,
    pub max_sub_layers_minus1: u8,
    pub temporal_id_nesting: bool,
    pub chroma_format_idc: u32,
    pub separate_colour_plane: bool,
    pub width: u32,
    pub height: u32,
    pub conf_win_left: u32,
    pub conf_win_right: u32,
    pub conf_win_top: u32,
    pub conf_win_bottom: u32,
    pub bit_depth_luma: u8,
    pub bit_depth_chroma: u8,
    pub log2_max_poc_lsb: u8,
    pub log2_min_cb_size: u8,
    pub log2_diff_max_min_cb_size: u8,
    pub log2_min_tb_size: u8,
    pub log2_diff_max_min_tb_size: u8,
    pub max_transform_hierarchy_inter: u32,
    pub max_transform_hierarchy_intra: u32,
    pub scaling_list_enabled: bool,
    pub amp_enabled: bool,
    pub sao_enabled: bool,
    pub pcm_enabled: bool,
    pub pcm_sample_bit_depth_luma: u8,
    pub pcm_sample_bit_depth_chroma: u8,
    pub log2_min_pcm_luma_coding_block_size: u8,
    pub log2_diff_max_min_pcm_luma_coding_block_size: u8,
    pub pcm_loop_filter_disabled: bool,
    pub num_short_term_ref_pic_sets: u32,
    pub short_term_rps: Vec<ShortTermRps>,
    pub long_term_ref_pics_present: bool,
    pub num_long_term_ref_pics_sps: u32,
    pub lt_ref_pic_poc_lsb_sps: Vec<u32>,
    pub used_by_curr_pic_lt_sps: Vec<bool>,
    pub temporal_mvp_enabled: bool,
    pub strong_intra_smoothing: bool,
    pub max_dec_pic_buffering: Vec<u32>,
    pub max_num_reorder_pics: Vec<u32>,
    pub max_latency_increase: Vec<u32>,
    pub cropped_width: u32,
    pub cropped_height: u32,
    pub range_ext: SpsRangeExtension,
    pub scaling_list: ScalingList,
    pub min_spatial_segmentation_idc: u32,
}

impl Sps {
    pub fn ctb_log2_size(&self) -> u8 {
        self.log2_min_cb_size + self.log2_diff_max_min_cb_size
    }

    pub fn ctb_size(&self) -> u32 {
        1 << self.ctb_log2_size()
    }

    pub fn min_cb_size(&self) -> u32 {
        1 << self.log2_min_cb_size
    }

    pub fn min_tb_size(&self) -> u32 {
        1 << self.log2_min_tb_size
    }

    pub fn max_tb_log2_size(&self) -> u8 {
        self.log2_min_tb_size + self.log2_diff_max_min_tb_size
    }

    pub fn pic_width_in_ctbs(&self) -> u32 {
        (self.width + self.ctb_size() - 1) / self.ctb_size()
    }

    pub fn pic_height_in_ctbs(&self) -> u32 {
        (self.height + self.ctb_size() - 1) / self.ctb_size()
    }

    pub fn total_ctbs(&self) -> u32 {
        self.pic_width_in_ctbs() * self.pic_height_in_ctbs()
    }

    pub fn chroma_array_type(&self) -> u32 {
        if self.separate_colour_plane { 0 } else { self.chroma_format_idc }
    }

    pub fn sub_width_c(&self) -> u32 {
        match self.chroma_format_idc {
            1 => 2,
            2 => 2,
            _ => 1,
        }
    }

    pub fn sub_height_c(&self) -> u32 {
        match self.chroma_format_idc {
            1 => 2,
            _ => 1,
        }
    }

    pub fn has_chroma(&self) -> bool {
        self.chroma_array_type() != 0
    }

    pub fn qp_bd_offset_y(&self) -> i32 {
        6 * (self.bit_depth_luma as i32 - 8)
    }

    pub fn qp_bd_offset_c(&self) -> i32 {
        6 * (self.bit_depth_chroma as i32 - 8)
    }
}

#[derive(Debug, Clone, Default)]
pub struct PpsRangeExtension {
    pub log2_max_transform_skip_block_size_minus2: u32,
    pub cross_component_prediction_enabled: bool,
    pub diff_cu_chroma_qp_offset_depth: u32,
    pub chroma_qp_offset_list_len_minus1: u32,
    pub cb_qp_offset_list: Vec<i32>,
    pub cr_qp_offset_list: Vec<i32>,
    pub log2_sao_offset_scale_luma: u32,
    pub log2_sao_offset_scale_chroma: u32,
}

#[derive(Debug, Clone, Default)]
pub struct Pps {
    pub id: u32,
    pub sps_id: u32,
    pub dependent_slice_segments_enabled: bool,
    pub output_flag_present: bool,
    pub num_extra_slice_header_bits: u8,
    pub sign_data_hiding_enabled: bool,
    pub cabac_init_present: bool,
    pub num_ref_idx_l0_default_active: u32,
    pub num_ref_idx_l1_default_active: u32,
    pub init_qp: i32,
    pub constrained_intra_pred: bool,
    pub transform_skip_enabled: bool,
    pub cu_qp_delta_enabled: bool,
    pub diff_cu_qp_delta_depth: u32,
    pub cb_qp_offset: i32,
    pub cr_qp_offset: i32,
    pub slice_chroma_qp_offsets_present: bool,
    pub weighted_pred: bool,
    pub weighted_bipred: bool,
    pub transquant_bypass_enabled: bool,
    pub tiles_enabled: bool,
    pub entropy_coding_sync_enabled: bool,
    pub num_tile_columns: u32,
    pub num_tile_rows: u32,
    pub uniform_spacing: bool,
    pub column_widths: Vec<u32>,
    pub row_heights: Vec<u32>,
    pub loop_filter_across_tiles_enabled: bool,
    pub loop_filter_across_slices_enabled: bool,
    pub deblocking_filter_control_present: bool,
    pub deblocking_filter_override_enabled: bool,
    pub deblocking_filter_disabled: bool,
    pub beta_offset_div2: i32,
    pub tc_offset_div2: i32,
    pub scaling_list_data_present: bool,
    pub lists_modification_present: bool,
    pub log2_parallel_merge_level_minus2: u32,
    pub slice_segment_header_extension_present: bool,
    pub extension_present: bool,
    pub range_ext: Option<PpsRangeExtension>,
    pub scaling_list: ScalingList,
    pub chroma_qp_offset_list_enabled: bool,
}

impl Pps {
    pub fn log2_parallel_merge_level(&self) -> u8 {
        (self.log2_parallel_merge_level_minus2 + 2) as u8
    }

    pub fn tile_bounds(&self, sps: &Sps) -> (Vec<u32>, Vec<u32>) {
        let w_ctbs = sps.pic_width_in_ctbs();
        let h_ctbs = sps.pic_height_in_ctbs();
        let cols = self.num_tile_columns.max(1) as usize;
        let rows = self.num_tile_rows.max(1) as usize;
        let mut col_bounds = Vec::with_capacity(cols + 1);
        let mut row_bounds = Vec::with_capacity(rows + 1);
        col_bounds.push(0);
        row_bounds.push(0);
        if !self.tiles_enabled {
            col_bounds.push(w_ctbs);
            row_bounds.push(h_ctbs);
            return (col_bounds, row_bounds);
        }
        if self.uniform_spacing {
            for i in 0..cols {
                let cur = (((i + 1) * w_ctbs as usize) / cols) as u32;
                col_bounds.push(cur);
            }
            for i in 0..rows {
                let cur = (((i + 1) * h_ctbs as usize) / rows) as u32;
                row_bounds.push(cur);
            }
        } else {
            let mut sum = 0u32;
            for i in 0..cols.saturating_sub(1) {
                let w = self.column_widths.get(i).copied().unwrap_or(1);
                sum = sum.saturating_add(w);
                col_bounds.push(sum.min(w_ctbs));
            }
            if col_bounds.len() < cols {
                col_bounds.push(w_ctbs.saturating_sub(sum));
            }
            col_bounds.push(w_ctbs);
            let mut sum = 0u32;
            for i in 0..rows.saturating_sub(1) {
                let h = self.row_heights.get(i).copied().unwrap_or(1);
                sum = sum.saturating_add(h);
                row_bounds.push(sum.min(h_ctbs));
            }
            if row_bounds.len() < rows {
                row_bounds.push(h_ctbs.saturating_sub(sum));
            }
            row_bounds.push(h_ctbs);
        }
        (col_bounds, row_bounds)
    }
}

fn skip_profile_tier_level(br: &mut BitReader<'_>, max_sub_layers_minus1: u8, profile_present: bool) -> PResult<()> {
    if profile_present {
        br.skip_bits(88)?;
    }
    br.skip_bits(8)?;
    let mut profile_flags = [false; 8];
    let mut level_flags = [false; 8];
    for i in 0..max_sub_layers_minus1 as usize {
        profile_flags[i] = br.read_flag()?;
        level_flags[i] = br.read_flag()?;
    }
    if max_sub_layers_minus1 > 0 {
        for _ in max_sub_layers_minus1..8 {
            br.skip_bits(2)?;
        }
    }
    for i in 0..max_sub_layers_minus1 as usize {
        if profile_flags[i] {
            br.skip_bits(88)?;
        }
        if level_flags[i] {
            br.skip_bits(8)?;
        }
    }
    Ok(())
}


pub fn parse_st_ref_pic_set(
    br: &mut BitReader<'_>,
    st_rps_idx: usize,
    num_short_term_ref_pic_sets: usize,
    sets: &[ShortTermRps],
) -> PResult<ShortTermRps> {
    let inter_pred = if st_rps_idx != 0 { br.read_flag()? } else { false };
    if inter_pred {
        let delta_idx_minus1 = if st_rps_idx == num_short_term_ref_pic_sets {
            br.read_ue()?
        } else {
            0
        };
        let delta_idx = (delta_idx_minus1 + 1) as usize;
        if delta_idx > st_rps_idx {
            return Err(ParseError::Invalid);
        }
        let ref_idx = st_rps_idx - delta_idx;
        let ref_rps = sets.get(ref_idx).ok_or(ParseError::Invalid)?.clone();
        let delta_rps_sign = br.read_flag()?;
        let abs_delta_rps_minus1 = br.read_ue()?;
        if abs_delta_rps_minus1 >= 32768 {
            return Err(ParseError::Invalid);
        }
        let delta_rps = if delta_rps_sign {
            -((abs_delta_rps_minus1 + 1) as i32)
        } else {
            (abs_delta_rps_minus1 + 1) as i32
        };
        let n_ref = ref_rps.num_delta_pocs();
        let mut used = Vec::with_capacity(n_ref + 1);
        let mut use_delta = Vec::with_capacity(n_ref + 1);
        for _ in 0..=n_ref {
            let u = br.read_flag()?;
            used.push(u);
            if !u {
                use_delta.push(br.read_flag()?);
            } else {
                use_delta.push(true);
            }
        }
        let ref_neg = ref_rps.num_negative_pics;
        let ref_pos = ref_rps.num_positive_pics;
        let mut s0 = Vec::new();
        let mut u0 = Vec::new();
        let mut s1 = Vec::new();
        let mut u1 = Vec::new();
        for j in (0..ref_pos).rev() {
            let dp = ref_rps.delta_poc_s1[j] + delta_rps;
            if dp < 0 && use_delta[ref_neg + j] {
                s0.push(dp);
                u0.push(used[ref_neg + j]);
            }
        }
        if delta_rps < 0 && use_delta[n_ref] {
            s0.push(delta_rps);
            u0.push(used[n_ref]);
        }
        for j in 0..ref_neg {
            let dp = ref_rps.delta_poc_s0[j] + delta_rps;
            if dp < 0 && use_delta[j] {
                s0.push(dp);
                u0.push(used[j]);
            }
        }
        for j in (0..ref_neg).rev() {
            let dp = ref_rps.delta_poc_s0[j] + delta_rps;
            if dp > 0 && use_delta[j] {
                s1.push(dp);
                u1.push(used[j]);
            }
        }
        if delta_rps > 0 && use_delta[n_ref] {
            s1.push(delta_rps);
            u1.push(used[n_ref]);
        }
        for j in 0..ref_pos {
            let dp = ref_rps.delta_poc_s1[j] + delta_rps;
            if dp > 0 && use_delta[ref_neg + j] {
                s1.push(dp);
                u1.push(used[ref_neg + j]);
            }
        }
        if s0.len() > 16 || s1.len() > 16 {
            return Err(ParseError::Invalid);
        }
        Ok(ShortTermRps {
            num_negative_pics: s0.len(),
            num_positive_pics: s1.len(),
            delta_poc_s0: s0,
            delta_poc_s1: s1,
            used_by_curr_pic_s0: u0,
            used_by_curr_pic_s1: u1,
        })
    } else {
        let num_negative_pics = br.read_ue()? as usize;
        let num_positive_pics = br.read_ue()? as usize;
        if num_negative_pics > 16 || num_positive_pics > 16 {
            return Err(ParseError::Invalid);
        }
        let mut s0 = Vec::with_capacity(num_negative_pics);
        let mut u0 = Vec::with_capacity(num_negative_pics);
        let mut prev = 0i32;
        for _ in 0..num_negative_pics {
            let d = br.read_ue()?;
            if d >= 32768 {
                return Err(ParseError::Invalid);
            }
            prev -= (d + 1) as i32;
            s0.push(prev);
            u0.push(br.read_flag()?);
        }
        let mut s1 = Vec::with_capacity(num_positive_pics);
        let mut u1 = Vec::with_capacity(num_positive_pics);
        let mut prev = 0i32;
        for _ in 0..num_positive_pics {
            let d = br.read_ue()?;
            if d >= 32768 {
                return Err(ParseError::Invalid);
            }
            prev += (d + 1) as i32;
            s1.push(prev);
            u1.push(br.read_flag()?);
        }
        Ok(ShortTermRps {
            num_negative_pics,
            num_positive_pics,
            delta_poc_s0: s0,
            delta_poc_s1: s1,
            used_by_curr_pic_s0: u0,
            used_by_curr_pic_s1: u1,
        })
    }
}

pub fn parse_vps(rbsp: &[u8]) -> PResult<Vps> {
    let mut br = BitReader::new(rbsp);
    let mut vps = Vps::default();
    vps.id = br.read_bits(4)?;
    if !br.read_flag()? {
        vps.max_sub_layers_minus1 = 0;
        vps.temporal_id_nesting = br.read_flag()?;
    } else {
        br.skip_bits(1)?;
        vps.max_sub_layers_minus1 = br.read_bits(3)? as u8;
        vps.temporal_id_nesting = br.read_flag()?;
    }
    br.skip_bits(16)?;
    skip_profile_tier_level(&mut br, vps.max_sub_layers_minus1, true)?;
    Ok(vps)
}

pub fn parse_sps(rbsp: &[u8]) -> PResult<Sps> {
    let mut br = BitReader::new(rbsp);
    let mut sps = Sps::default();
    sps.vps_id = br.read_bits(4)?;
    sps.max_sub_layers_minus1 = br.read_bits(3)? as u8;
    sps.temporal_id_nesting = br.read_flag()?;
    skip_profile_tier_level(&mut br, sps.max_sub_layers_minus1, true)?;
    sps.id = br.read_ue()?;
    sps.chroma_format_idc = br.read_ue()?;
    if sps.chroma_format_idc == 3 {
        sps.separate_colour_plane = br.read_flag()?;
    }
    if sps.chroma_format_idc > 3 {
        return Err(ParseError::Unsupported);
    }
    sps.width = br.read_ue()?;
    sps.height = br.read_ue()?;
    if br.read_flag()? {
        sps.conf_win_left = br.read_ue()?;
        sps.conf_win_right = br.read_ue()?;
        sps.conf_win_top = br.read_ue()?;
        sps.conf_win_bottom = br.read_ue()?;
    }
    let sub_w = if sps.chroma_format_idc == 1 || sps.chroma_format_idc == 2 { 2 } else { 1 };
    let sub_h = if sps.chroma_format_idc == 1 { 2 } else { 1 };
    sps.cropped_width = sps.width.saturating_sub((sps.conf_win_left + sps.conf_win_right) * sub_w);
    sps.cropped_height = sps.height.saturating_sub((sps.conf_win_top + sps.conf_win_bottom) * sub_h);
    sps.bit_depth_luma = 8 + br.read_ue()? as u8;
    sps.bit_depth_chroma = 8 + br.read_ue()? as u8;
    sps.log2_max_poc_lsb = 4 + br.read_ue()? as u8;
    let ordering_present = br.read_flag()?;
    let n_sub = sps.max_sub_layers_minus1 as usize + 1;
    sps.max_dec_pic_buffering = vec![0; n_sub];
    sps.max_num_reorder_pics = vec![0; n_sub];
    sps.max_latency_increase = vec![0; n_sub];
    let start = if ordering_present { 0 } else { sps.max_sub_layers_minus1 as usize };
    for i in start..n_sub {
        sps.max_dec_pic_buffering[i] = br.read_ue()? + 1;
        sps.max_num_reorder_pics[i] = br.read_ue()?;
        sps.max_latency_increase[i] = br.read_ue()?;
    }
    sps.log2_min_cb_size = 3 + br.read_ue()? as u8;
    sps.log2_diff_max_min_cb_size = br.read_ue()? as u8;
    sps.log2_min_tb_size = 2 + br.read_ue()? as u8;
    sps.log2_diff_max_min_tb_size = br.read_ue()? as u8;
    sps.max_transform_hierarchy_inter = br.read_ue()?;
    sps.max_transform_hierarchy_intra = br.read_ue()?;
    sps.scaling_list_enabled = br.read_flag()?;
    sps.scaling_list = ScalingList::default();
    if sps.scaling_list_enabled && br.read_flag()? {
        parse_scaling_list_data(&mut br, &mut sps.scaling_list)?;
    }
    sps.amp_enabled = br.read_flag()?;
    sps.sao_enabled = br.read_flag()?;
    sps.pcm_enabled = br.read_flag()?;
    if sps.pcm_enabled {
        sps.pcm_sample_bit_depth_luma = (br.read_bits(4)? + 1) as u8;
        sps.pcm_sample_bit_depth_chroma = (br.read_bits(4)? + 1) as u8;
        sps.log2_min_pcm_luma_coding_block_size = (3 + br.read_ue()? as u8).min(5);
        sps.log2_diff_max_min_pcm_luma_coding_block_size = br.read_ue()? as u8;
        sps.pcm_loop_filter_disabled = br.read_flag()?;
    }
    sps.num_short_term_ref_pic_sets = br.read_ue()?;
    if sps.num_short_term_ref_pic_sets > 64 {
        return Err(ParseError::Invalid);
    }
    for i in 0..sps.num_short_term_ref_pic_sets as usize {
        let rps = parse_st_ref_pic_set(&mut br, i, sps.num_short_term_ref_pic_sets as usize, &sps.short_term_rps)?;
        sps.short_term_rps.push(rps);
    }
    sps.long_term_ref_pics_present = br.read_flag()?;
    if sps.long_term_ref_pics_present {
        sps.num_long_term_ref_pics_sps = br.read_ue()?;
        if sps.num_long_term_ref_pics_sps > 32 {
            return Err(ParseError::Invalid);
        }
        for _ in 0..sps.num_long_term_ref_pics_sps {
            sps.lt_ref_pic_poc_lsb_sps.push(br.read_bits(sps.log2_max_poc_lsb as u32)?);
            sps.used_by_curr_pic_lt_sps.push(br.read_flag()?);
        }
    }
    sps.temporal_mvp_enabled = br.read_flag()?;
    sps.strong_intra_smoothing = br.read_flag()?;
    let vui_present = br.read_flag()?;
    if vui_present {
        let _ = skip_vui(&mut br);
    }
    if br.bits_left() >= 2 && br.read_flag()? {
        let _ = parse_sps_extensions(&mut br, &mut sps);
    }
    Ok(sps)
}

fn skip_vui(br: &mut BitReader<'_>) -> PResult<()> {
    if br.read_flag()? {
        let aspect_idc = br.read_bits(8)?;
        if aspect_idc == 255 {
            br.skip_bits(32)?;
        }
    }
    if br.read_flag()? {
        br.skip_bits(1)?;
    }
    if br.read_flag()? {
        br.skip_bits(3)?;
        br.skip_bits(1)?;
        if br.read_flag()? {
            br.skip_bits(24)?;
        }
    }
    if br.read_flag()? {
        br.read_ue()?;
        br.read_ue()?;
    }
    if br.read_flag()? {
        br.read_ue()?;
        br.read_ue()?;
        br.read_ue()?;
        br.read_ue()?;
    }
    if br.read_flag()? {
        br.skip_bits(32)?;
        br.skip_bits(32)?;
        br.skip_bits(1)?;
    }
    if br.read_flag()? {
        br.read_ue()?;
        br.read_ue()?;
        br.read_ue()?;
        br.read_ue()?;
        br.read_ue()?;
        br.read_ue()?;
    }
    if br.read_flag()? {
        let num_hrd = br.read_ue()?;
        if num_hrd > 1024 {
            return Err(ParseError::Invalid);
        }
        if num_hrd > 0 {
            let nal_hrd = br.read_flag()?;
            let vcl_hrd = br.read_flag()?;
            if nal_hrd || vcl_hrd {
                br.read_flag()?;
            }
            for _ in 0..num_hrd {
                if nal_hrd {
                    skip_sub_layer_hrd(&mut *br)?;
                }
                if vcl_hrd {
                    skip_sub_layer_hrd(&mut *br)?;
                }
            }
        }
        br.read_flag()?;
        br.read_flag()?;
        if br.read_flag()? {
            br.read_ue()?;
            br.read_ue()?;
            br.read_ue()?;
            br.read_ue()?;
        }
    }
    if br.read_flag()? {
        br.skip_bits(1)?;
        br.skip_bits(1)?;
        br.skip_bits(1)?;
    }
    Ok(())
}

fn skip_sub_layer_hrd(br: &mut BitReader<'_>) -> PResult<()> {
    let cpb_cnt = br.read_ue()?;
    if cpb_cnt > 32 {
        return Err(ParseError::Invalid);
    }
    for _ in 0..=cpb_cnt {
        br.read_ue()?;
        br.read_ue()?;
        if br.read_flag()? {
            br.skip_bits(8)?;
        }
        br.read_ue()?;
        br.read_ue()?;
        br.read_ue()?;
        br.read_ue()?;
    }
    Ok(())
}

fn parse_sps_extensions(br: &mut BitReader<'_>, sps: &mut Sps) -> PResult<()> {
    let range_ext = br.read_flag()?;
    let multilayer_ext = br.read_flag()?;
    let ext_3d = br.read_flag()?;
    let scc_ext = br.read_flag()?;
    let ext_4bits = br.read_bits(4)?;
    if range_ext {
        let mut re = SpsRangeExtension::default();
        re.transform_skip_rotation_enabled = br.read_flag()?;
        re.transform_skip_context_enabled = br.read_flag()?;
        re.implicit_rdpcm_enabled = br.read_flag()?;
        re.explicit_rdpcm_enabled = br.read_flag()?;
        re.extended_precision_processing = br.read_flag()?;
        re.intra_smoothing_disabled = br.read_flag()?;
        re.high_precision_offsets_enabled = br.read_flag()?;
        re.persistent_rice_adaptation = br.read_flag()?;
        re.cabac_bypass_alignment_enabled = br.read_flag()?;
        sps.range_ext = re;
    }
    if multilayer_ext || ext_3d || scc_ext || ext_4bits != 0 {
        return Err(ParseError::Unsupported);
    }
    Ok(())
}

pub fn parse_pps(rbsp: &[u8]) -> PResult<Pps> {
    let mut br = BitReader::new(rbsp);
    let mut pps = Pps::default();
    pps.id = br.read_ue()?;
    pps.sps_id = br.read_ue()?;
    pps.dependent_slice_segments_enabled = br.read_flag()?;
    pps.output_flag_present = br.read_flag()?;
    pps.num_extra_slice_header_bits = br.read_bits(3)? as u8;
    pps.sign_data_hiding_enabled = br.read_flag()?;
    pps.cabac_init_present = br.read_flag()?;
    pps.num_ref_idx_l0_default_active = br.read_ue()? + 1;
    pps.num_ref_idx_l1_default_active = br.read_ue()? + 1;
    pps.init_qp = 26 + br.read_se()?;
    pps.constrained_intra_pred = br.read_flag()?;
    pps.transform_skip_enabled = br.read_flag()?;
    pps.cu_qp_delta_enabled = br.read_flag()?;
    if pps.cu_qp_delta_enabled {
        pps.diff_cu_qp_delta_depth = br.read_ue()?;
    }
    pps.cb_qp_offset = br.read_se()?;
    pps.cr_qp_offset = br.read_se()?;
    pps.slice_chroma_qp_offsets_present = br.read_flag()?;
    pps.weighted_pred = br.read_flag()?;
    pps.weighted_bipred = br.read_flag()?;
    pps.transquant_bypass_enabled = br.read_flag()?;
    pps.tiles_enabled = br.read_flag()?;
    pps.entropy_coding_sync_enabled = br.read_flag()?;
    if pps.tiles_enabled {
        pps.num_tile_columns = br.read_ue()? + 1;
        pps.num_tile_rows = br.read_ue()? + 1;
        pps.uniform_spacing = br.read_flag()?;
        if !pps.uniform_spacing {
            pps.column_widths = vec![0; pps.num_tile_columns.saturating_sub(1) as usize];
            pps.row_heights = vec![0; pps.num_tile_rows.saturating_sub(1) as usize];
            for w in pps.column_widths.iter_mut() {
                *w = br.read_ue()? + 1;
            }
            for h in pps.row_heights.iter_mut() {
                *h = br.read_ue()? + 1;
            }
        }
        pps.loop_filter_across_tiles_enabled = br.read_flag()?;
    } else {
        pps.num_tile_columns = 1;
        pps.num_tile_rows = 1;
    }
    pps.loop_filter_across_slices_enabled = br.read_flag()?;
    pps.deblocking_filter_control_present = br.read_flag()?;
    if pps.deblocking_filter_control_present {
        pps.deblocking_filter_override_enabled = br.read_flag()?;
        pps.deblocking_filter_disabled = br.read_flag()?;
        if !pps.deblocking_filter_disabled {
            pps.beta_offset_div2 = br.read_se()?;
            pps.tc_offset_div2 = br.read_se()?;
        }
    }
    pps.scaling_list_data_present = br.read_flag()?;
    pps.scaling_list = ScalingList::default();
    if pps.scaling_list_data_present {
        parse_scaling_list_data(&mut br, &mut pps.scaling_list)?;
    }
    pps.lists_modification_present = br.read_flag()?;
    pps.log2_parallel_merge_level_minus2 = br.read_ue()?;
    pps.slice_segment_header_extension_present = br.read_flag()?;
    if br.bits_left() > 0 {
        let ext_present = br.read_flag()?;
        pps.extension_present = ext_present;
        if ext_present {
            let range_ext = br.read_flag()?;
            let multilayer_ext = br.read_flag()?;
            let ext_3d = br.read_flag()?;
            let scc_ext = br.read_flag()?;
            br.skip_bits(4)?;
            if range_ext {
                let mut re = PpsRangeExtension::default();
                if pps.transform_skip_enabled {
                    re.log2_max_transform_skip_block_size_minus2 = br.read_ue()?;
                }
                re.cross_component_prediction_enabled = br.read_flag()?;
                let chroma_list_enabled = br.read_flag()?;
                if chroma_list_enabled {
                    re.diff_cu_chroma_qp_offset_depth = br.read_ue()?;
                    re.chroma_qp_offset_list_len_minus1 = br.read_ue()?;
                    if re.chroma_qp_offset_list_len_minus1 > 5 {
                        return Err(ParseError::Invalid);
                    }
                    for _ in 0..=re.chroma_qp_offset_list_len_minus1 {
                        re.cb_qp_offset_list.push(br.read_se()?);
                        re.cr_qp_offset_list.push(br.read_se()?);
                    }
                }
                re.log2_sao_offset_scale_luma = br.read_ue()?;
                re.log2_sao_offset_scale_chroma = br.read_ue()?;
                pps.chroma_qp_offset_list_enabled = chroma_list_enabled;
                pps.range_ext = Some(re);
            }
            if multilayer_ext || ext_3d || scc_ext {
                return Err(ParseError::Unsupported);
            }
        }
    }
    Ok(pps)
}
