use wasm_bindgen::prelude::*;
use crate::analyze_diff;

#[wasm_bindgen]
pub fn durev_version() -> String {
    crate::version().to_string()
}

#[wasm_bindgen]
pub fn durev_stat(text: &str) -> String {
    let s = analyze_diff(text);
    format!("add={} del={} hunks={} score={}", s.add, s.del, s.hunks, s.score)
}
