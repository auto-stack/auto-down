// PLAN-042 · source map & byte-range patches — Rust leg of the engine's
// directed corpus (TS leg: src/parser/__tests__/source-map-042.test.ts).
//
// The same records run on both emissions of auto/parser/source_map.at, so a
// mismatch here means the a2r and a2ts outputs of one source have drifted.
// Run only this file:  cargo test --test source_map_042

#[path = "../src/bin/source-map-042/check.rs"]
mod check;

use std::path::Path;

fn corpus_dir() -> std::path::PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../../tests/default-editor/042")
}

#[test]
fn source_map_corpus_matches_the_independent_expectations() {
    let (cases, assertions) = check::run_corpus(&corpus_dir()).unwrap_or_else(|e| panic!("{e}"));
    assert!(cases >= 20, "corpus has {cases} cases");
    assert!(
        assertions >= cases,
        "{assertions} assertions across {cases} cases"
    );
}

#[test]
fn byte_offsets_agree_with_rust_utf8_on_astral_characters() {
    check::run_conversion_checks().unwrap_or_else(|e| panic!("{e}"));
}
