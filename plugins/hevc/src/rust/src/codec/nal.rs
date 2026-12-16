use std::borrow::Cow;

use super::bitstream::{rbsp_cow_positions, split_annexb, split_hvcc};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum NalUnitType {
    #[default]
    TrailN,
    TrailR,
    TsaN,
    TsaR,
    StsaN,
    StsaR,
    RadlN,
    RadlR,
    RaslN,
    RaslR,
    BlaWLp,
    BlaWRadl,
    BlaNLp,
    IdrWRadl,
    IdrNLp,
    Cra,
    Vps,
    Sps,
    Pps,
    Aud,
    Eos,
    Eob,
    Fd,
    PrefixSei,
    SuffixSei,
    Other(u8),
}

impl NalUnitType {
    pub fn from_code(code: u8) -> Self {
        match code {
            0 => Self::TrailN,
            1 => Self::TrailR,
            2 => Self::TsaN,
            3 => Self::TsaR,
            4 => Self::StsaN,
            5 => Self::StsaR,
            6 => Self::RadlN,
            7 => Self::RadlR,
            8 => Self::RaslN,
            9 => Self::RaslR,
            16 => Self::BlaWLp,
            17 => Self::BlaWRadl,
            18 => Self::BlaNLp,
            19 => Self::IdrWRadl,
            20 => Self::IdrNLp,
            21 => Self::Cra,
            32 => Self::Vps,
            33 => Self::Sps,
            34 => Self::Pps,
            35 => Self::Aud,
            36 => Self::Eos,
            37 => Self::Eob,
            38 => Self::Fd,
            39 => Self::PrefixSei,
            40 => Self::SuffixSei,
            other => Self::Other(other),
        }
    }

    pub fn is_vcl(self) -> bool {
        match self {
            Self::TrailN
            | Self::TrailR
            | Self::TsaN
            | Self::TsaR
            | Self::StsaN
            | Self::StsaR
            | Self::RadlN
            | Self::RadlR
            | Self::RaslN
            | Self::RaslR
            | Self::BlaWLp
            | Self::BlaWRadl
            | Self::BlaNLp
            | Self::IdrWRadl
            | Self::IdrNLp
            | Self::Cra => true,
            Self::Other(code) => code < 32,
            _ => false,
        }
    }

    pub fn is_idr(self) -> bool {
        matches!(self, Self::IdrWRadl | Self::IdrNLp)
    }

    pub fn is_irap(self) -> bool {
        matches!(
            self,
            Self::BlaWLp
                | Self::BlaWRadl
                | Self::BlaNLp
                | Self::IdrWRadl
                | Self::IdrNLp
                | Self::Cra
        ) || matches!(self, Self::Other(code) if (16..=23).contains(&code))
    }
}

#[derive(Debug, Clone)]
pub struct NalUnit<'a> {
    pub nal_type: NalUnitType,
    pub layer_id: u8,
    pub temporal_id: u8,
    pub rbsp: Cow<'a, [u8]>,
    pub epb_positions: Vec<u32>,
}

pub fn parse_nal(data: &[u8]) -> Option<NalUnit<'_>> {
    if data.len() < 2 {
        return None;
    }
    let b0 = data[0];
    let b1 = data[1];
    if b0 & 0x80 != 0 {
        return None;
    }
    let temporal_id_plus1 = b1 & 0x07;
    if temporal_id_plus1 == 0 {
        return None;
    }
    let code = (b0 >> 1) & 0x3f;
    let layer_id = ((b0 & 0x01) << 5) | (b1 >> 3);
    let (rbsp, epb_positions) = rbsp_cow_positions(&data[2..]);
    Some(NalUnit {
        nal_type: NalUnitType::from_code(code),
        layer_id,
        temporal_id: temporal_id_plus1 - 1,
        rbsp,
        epb_positions,
    })
}

pub fn parse_annex_b(data: &[u8]) -> Vec<NalUnit<'_>> {
    let mut out = Vec::new();
    for raw in split_annexb(data) {
        if let Some(nal) = parse_nal(raw) {
            out.push(nal);
        }
    }
    out
}

pub fn parse_hvcc(data: &[u8], length_size: usize) -> Vec<NalUnit<'_>> {
    let mut out = Vec::new();
    for raw in split_hvcc(data, length_size) {
        if let Some(nal) = parse_nal(raw) {
            out.push(nal);
        }
    }
    out
}
