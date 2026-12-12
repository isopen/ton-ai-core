use std::fs;
use std::path::Path;

use tgs::json;
use tgs::{inflate_tgs, load_tgs, parse_tgs};

fn fixture(name: &str) -> Vec<u8> {
    fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(name)).unwrap()
}

#[test]
fn json_depth_limit_is_enforced() {
    let shallow = format!("{}1{}", "[".repeat(100), "]".repeat(100));
    assert!(json::parse(&shallow).is_ok());
    let deep = format!("{}1{}", "[".repeat(200), "]".repeat(200));
    assert!(json::parse(&deep).is_err());
}

#[test]
fn json_node_limit_is_enforced() {
    let mut s = String::with_capacity(1_500_010);
    s.push('[');
    for i in 0..500_100 {
        if i > 0 {
            s.push(',');
        }
        s.push_str("[]");
    }
    s.push(']');
    assert!(json::parse(&s).is_err());
    assert!(parse_tgs(&s, None).is_err());
}

#[test]
fn inflate_enforces_decompressed_payload_cap() {
    let under = fixture("bomb_15m.tgs");
    assert_eq!(inflate_tgs(&under).unwrap().len(), 15 * 1024 * 1024);
    let over = fixture("bomb_17m.tgs");
    assert!(inflate_tgs(&over).is_err());
}

#[test]
fn inflate_rejects_corrupt_gzip() {
    let good = fixture("emoji_wink.tgs");
    assert!(inflate_tgs(&good).is_ok());

    let mut bad_crc = good.clone();
    let n = bad_crc.len();
    bad_crc[n - 6] ^= 0xff;
    assert!(inflate_tgs(&bad_crc).is_err());

    let mut bad_data = good.clone();
    bad_data[20] ^= 0xff;
    assert!(inflate_tgs(&bad_data).is_err());

    assert!(inflate_tgs(&good[..good.len() / 2]).is_err());
    assert!(inflate_tgs(&[]).unwrap().is_empty());
    assert!(inflate_tgs(&[0x1f, 0x8b]).is_err());
    assert!(inflate_tgs(&[0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 3]).is_err());
    assert!(load_tgs(&[0x1f, 0x8b]).is_err());
}
