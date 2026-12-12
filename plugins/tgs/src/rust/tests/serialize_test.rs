use std::fs;
use std::path::Path;

use tgs::json;
use tgs::serialize::serialize_animation;
use tgs::parse_tgs;

fn fixture(name: &str) -> String {
    fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(name)).unwrap()
}

const FIXTURES: &[&str] = &[
    "emoji_wink.json",
    "emoji_shock.json",
    "emoji_features.json",
    "static_badge.json",
    "cache_stress.json",
];

#[test]
fn serialized_model_is_valid_json_with_core_fields() {
    for name in FIXTURES {
        let anim = parse_tgs(&fixture(name), None).unwrap();
        let s = serialize_animation(&anim).unwrap();
        let v = json::parse(&s).unwrap();
        for key in ["layers", "assets", "width", "height", "fps", "inFrame", "outFrame", "duration"] {
            assert!(v.get(key).is_some(), "{} missing {}", name, key);
        }
    }
}

#[test]
fn serialization_is_deterministic() {
    for name in FIXTURES {
        let a = serialize_animation(&parse_tgs(&fixture(name), None).unwrap()).unwrap();
        let b = serialize_animation(&parse_tgs(&fixture(name), None).unwrap()).unwrap();
        assert_eq!(a, b, "non-deterministic serialization for {}", name);
    }
}
