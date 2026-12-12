#![recursion_limit = "1024"]
use std::fs;
use std::path::Path;

use tgs::json::{self, jarr, jn, jobj, js, Value};
use tgs::{inflate_tgs, load_tgs, parse_tgs};

struct Rng(u64);

impl Rng {
    fn next(&mut self) -> u64 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.0 = x;
        x
    }

    fn below(&mut self, n: usize) -> usize {
        if n == 0 { 0 } else { (self.next() % n as u64) as usize }
    }
}

fn fixture(name: &str) -> Vec<u8> {
    fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(name)).unwrap()
}

const TOKENS: &[&str] = &[
    "{", "}", "[", "]", "\"", ":", ",", "tgs", "layers", "assets", "w", "h", "fr", "ip", "op", "ty",
    "refId", "0", "1", "-1", "0.5", "1e999", "-0", "null", "true", "false", "\\u0000", "\\", "e",
];

fn token_soup(rng: &mut Rng) -> String {
    let n = rng.below(64);
    let mut s = String::new();
    for _ in 0..n {
        s.push_str(TOKENS[rng.below(TOKENS.len())]);
    }
    s
}

fn mutate(rng: &mut Rng, src: &[u8]) -> Vec<u8> {
    let mut m = src.to_vec();
    for _ in 0..(1 + rng.below(8)) {
        if m.is_empty() {
            break;
        }
        let i = rng.below(m.len());
        m[i] ^= 1 << rng.below(8);
    }
    let cut = rng.below(m.len() + 1);
    m.truncate(cut);
    m
}

fn gen_value(rng: &mut Rng, depth: usize) -> Value {
    let choice = if depth >= 5 { rng.below(3) } else { rng.below(5) };
    match choice {
        0 => jn((rng.next() % 100_000) as f64 / 64.0),
        1 => js(&format!("s{}", rng.next() % 1000)),
        2 => jarr((0..rng.below(4)).map(|_| gen_value(rng, depth + 1)).collect()),
        3 => jobj(vec![("a", gen_value(rng, depth + 1)), ("b", gen_value(rng, depth + 1))]),
        _ => jn(0.0),
    }
}

#[test]
fn parse_never_panics_on_token_soup() {
    let mut rng = Rng(0x1234_5678_9abc_def0);
    for _ in 0..300 {
        let s = token_soup(&mut rng);
        let _ = parse_tgs(&s, None);
    }
}

#[test]
fn parse_never_panics_on_mutated_fixture() {
    let base = fixture("emoji_wink.json");
    let mut rng = Rng(0xdead_beef_cafe_f00d);
    for _ in 0..200 {
        let m = mutate(&mut rng, &base);
        let s = String::from_utf8_lossy(&m);
        let _ = parse_tgs(&s, None);
    }
}

#[test]
fn load_and_inflate_never_panic_on_random_bytes() {
    let base = fixture("emoji_wink.tgs");
    let mut rng = Rng(0x0f0f_1234_5678_9a9a);
    for _ in 0..200 {
        let m = mutate(&mut rng, &base);
        let _ = load_tgs(&m);
        let _ = inflate_tgs(&m);
    }
    for _ in 0..200 {
        let n = rng.below(256);
        let b: Vec<u8> = (0..n).map(|_| (rng.next() & 0xff) as u8).collect();
        let _ = load_tgs(&b);
        let _ = inflate_tgs(&b);
    }
}

#[test]
fn valid_tgs_fixture_inflates_and_parses() {
    let tgs = fixture("emoji_wink.tgs");
    let json = inflate_tgs(&tgs).expect("inflate");
    assert!(parse_tgs(&json, None).is_ok());
    assert!(load_tgs(&tgs).is_ok());
}

#[test]
fn json_roundtrip_for_generated_values() {
    let mut rng = Rng(0xa5a5_5a5a_1234_4321);
    for _ in 0..200 {
        let v = gen_value(&mut rng, 0);
        let s = json::to_string(&v);
        let back = json::parse(&s).unwrap();
        assert_eq!(json::to_string(&back), s);
    }
}

#[test]
fn deep_nesting_is_rejected_without_stack_overflow() {
    let deep = "[".repeat(2000);
    assert!(json::parse(&deep).is_err());
    assert!(parse_tgs(&deep, None).is_err());
}
