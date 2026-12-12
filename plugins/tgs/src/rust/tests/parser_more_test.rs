#![recursion_limit = "1024"]
use std::fs;
use std::path::Path;

use tgs::json::{self, jarr, jn, jobj, js};
use tgs::parser::{configure_model_cache_size, parse_tgs_lex, parse_tgs_shared, ParseOptions};
use tgs::{analyze_tgs_features, parse_tgs, parse_tgs_parts};

fn fixture(name: &str) -> String {
    fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures").join(name)).unwrap()
}

fn gradient(ty: &str) -> tgs::json::Value {
    jobj(vec![
        ("ty", js(ty)),
        ("o", jn(1.0)),
        ("w", jn(2.0)),
        ("lc", jn(2.0)),
        ("lj", jn(1.0)),
        ("ml", jn(4.0)),
        ("g", jobj(vec![
            ("p", jn(2.0)),
            ("k", jobj(vec![("k", jarr(vec![jn(0.0), jn(1.0), jn(0.0), jn(1.0), jn(1.0)]))])),
        ])),
        ("d", jarr(vec![jobj(vec![("n", js("dash")), ("v", jarr(vec![jn(1.0), jn(2.0)]))])])),
    ])
}

fn rich_json() -> String {
    let shapes = jarr(vec![
        jobj(vec![
            ("ty", js("gr")),
            ("it", jarr(vec![
                gradient("gradientFill"),
                gradient("gradientStroke"),
                jobj(vec![
                    ("ty", js("ellipse")),
                    ("p", jarr(vec![jn(0.0), jn(0.0)])),
                    ("s", jarr(vec![jn(1.0), jn(1.0)])),
                    ("d", jn(1.0)),
                ]),
                jobj(vec![
                    ("ty", js("rect")),
                    ("p", jarr(vec![jn(0.0), jn(0.0)])),
                    ("s", jarr(vec![jn(1.0), jn(1.0)])),
                    ("r", jn(0.0)),
                ]),
                jobj(vec![
                    ("ty", js("st")),
                    ("c", jobj(vec![("k", jarr(vec![jn(1.0), jn(2.0), jn(3.0), jn(1.0)]))])),
                    ("o", jn(1.0)),
                    ("w", jn(2.0)),
                    ("d", jarr(vec![jobj(vec![("n", js("dash")), ("v", jarr(vec![jn(1.0), jn(2.0)]))])])),
                ]),
            ])),
        ]),
    ]);
    let layer = jobj(vec![
        ("ty", jn(4.0)),
        ("bm", jn(1.0)),
        ("tt", jn(1.0)),
        ("td", jn(1.0)),
        ("tm", jn(1.0)),
        ("parent", jn(1.0)),
        ("masksProperties", jarr(vec![])),
        ("ef", jarr(vec![jobj(vec![("ty", jn(1.0))])])),
        ("ks", jobj(vec![("s", jobj(vec![("k", jarr(vec![jn(-1.0), jn(-2.0), jn(1.0)]))]))])),
        ("shapes", shapes),
    ]);
    let precomp = jobj(vec![("id", js("p1")), ("layers", jarr(vec![jobj(vec![("ty", jn(0.0))])]))]);
    json::to_string(&jobj(vec![
        ("tgs", jn(1.0)),
        ("v", js("5.5.2")),
        ("fr", jn(60.0)),
        ("ip", jn(0.0)),
        ("op", jn(60.0)),
        ("w", jn(512.0)),
        ("h", jn(512.0)),
        ("layers", jarr(vec![layer])),
        ("assets", jarr(vec![precomp])),
    ]))
}

#[test]
fn analyze_features_covers_flags() {
    let src = rich_json();
    let v = json::parse(&src).unwrap();
    let rep = analyze_tgs_features(&v);
    assert!(rep.layers.keys().any(|k| k.starts_with("ty:")));
    for flag in [
        "layerBlend",
        "matteTarget",
        "matteSource",
        "timeRemap",
        "parented",
        "effects",
        "negScaleX",
        "negScaleY",
        "assetPrecompLayers",
    ] {
        assert!(rep.flags.contains_key(flag), "missing flag {} in {:?}", flag, rep.flags.keys().collect::<Vec<_>>());
    }
    for shape in ["gr", "ellipse", "rect", "st", "gradientFill", "gradientStroke"] {
        assert!(rep.shapes.contains_key(shape), "missing shape {}", shape);
    }
    let empty = json::parse("{}").unwrap();
    assert!(analyze_tgs_features(&empty).layers.is_empty());
}

#[test]
fn parse_parts_and_lex_cover_wrappers() {
    let src = fixture("emoji_wink.json");
    let parts = parse_tgs_parts(&src).unwrap();
    assert!(parts.0 >= 0.0 && parts.1 >= 0.0 && parts.2 >= 0.0 && parts.3 >= 0.0);
    assert!(parse_tgs_lex(&src, None).is_ok());
    assert!(parse_tgs_parts("not json").is_err());
}

#[test]
fn model_cache_can_be_disabled_and_restored() {
    configure_model_cache_size(0.0);
    let src = fixture("emoji_wink.json");
    let opts = || Some(ParseOptions { key: Some("audit-key".to_string()), cache: true });
    let a = parse_tgs_shared(&src, opts()).unwrap();
    let b = parse_tgs_shared(&src, opts()).unwrap();
    assert_eq!(a.layers.len(), b.layers.len());
    configure_model_cache_size(10.0);
    let c = parse_tgs_shared(&src, opts()).unwrap();
    assert_eq!(a.layers.len(), c.layers.len());
}

#[test]
fn rich_document_parses() {
    assert!(parse_tgs(&rich_json(), None).is_ok());
}
