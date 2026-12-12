use std::fs;
use std::path::Path;

use tgs::parse_tgs;
use tgs::rast::PixBuf;
use tgs::render::RenderInstance;

fn fixture(name: &str) -> String {
    fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(name)).unwrap()
}

fn fnv1a(data: &[u8]) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64;
    for &b in data {
        h ^= b as u64;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

fn frame_hashes(name: &str, size: u32, frames: usize) -> Vec<u64> {
    let anim = parse_tgs(&fixture(name), None).unwrap();
    let mut inst = RenderInstance::new(anim);
    let mut pix = PixBuf::new(size, size).unwrap();
    let ip = inst.anim.in_frame;
    let mut out = Vec::with_capacity(frames);
    for f in 0..frames {
        inst.render_frame_into(&mut pix, ip + f as f64);
        out.push(fnv1a(pix.data()));
    }
    out
}

#[test]
fn render_matches_golden_hashes() {
    assert_eq!(frame_hashes("emoji_wink.json", 64, 3), vec![4386529215865596899u64, 1906073253356990147, 969206119073926932]);
    assert_eq!(frame_hashes("static_badge.json", 64, 2), vec![11248824735641314085u64, 11248824735641314085]);
}

#[test]
fn render_is_deterministic() {
    assert_eq!(frame_hashes("emoji_wink.json", 64, 3), frame_hashes("emoji_wink.json", 64, 3));
}
