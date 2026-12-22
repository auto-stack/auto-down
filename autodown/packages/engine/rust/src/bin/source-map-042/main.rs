//! PLAN-042 — Rust bridge for the `autodown-core` source map.
//!
//!   source-map-042 check <corpus-dir>            the engine's directed corpus
//!                                                (same records as the TS leg)
//!   source-map-042 serve <request> <out-dir>     cross-end projection bridge
//!
//! Prepared before the daily cases run (`cargo build --bin source-map-042`);
//! the cases never build it. License: MIT.
mod check;
mod protocol;

use std::path::Path;
use std::process::exit;

fn main() {
    let a: Vec<String> = std::env::args().collect();
    let r = match a.get(1).map(String::as_str) {
        Some("check") => check::run_corpus(Path::new(&a[2])).and_then(|(cases, n)| {
            let m = check::run_conversion_checks()?;
            println!(
                "source-map-042 check: {cases} cases, {} corpus + {m} conversion assertions",
                n
            );
            Ok(())
        }),
        Some("serve") => protocol::serve(Path::new(&a[2]), Path::new(&a[3])).map(|n| {
            println!("source-map-042 serve: {n} answers");
        }),
        other => Err(format!(
            "usage: source-map-042 check <corpus-dir> | serve <request> <out-dir> (got {other:?})"
        )),
    };
    if let Err(e) = r {
        eprintln!("source-map-042: {e}");
        exit(1);
    }
}
