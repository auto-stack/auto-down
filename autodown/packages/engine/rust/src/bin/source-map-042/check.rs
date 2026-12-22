//! PLAN-042 — the engine's directed corpus, Rust leg.
//!
//! Shared by the integration test (`rust/tests/source_map_042.rs`) and the
//! bridge binary (`rust/src/bin/source-map-042`, `check` subcommand). The
//! corpus itself lives at `<repo>/tests/default-editor/042/corpus.txt` and is
//! derived from auto-jade's independent byte-anchor expectations — the same
//! records the TypeScript leg runs (`src/parser/__tests__/source-map-042.test.ts`).
//!
//! Offsets are UTF-8 bytes of the whole file, half-open. Text fields are
//! JSON-escaped strings (raw UTF-8; `\\ \" \n \r \t \uXXXX`).
//!
//! License: MIT. Hand-written test support; not a generated module.

use autodown_core::source_map::{
    applySourcePatches, byteLengthOf, invertPatches, isByteBoundary, parseSourceMap, sourceVersion,
    SrcPatch,
};
use std::fs;
use std::path::Path;

pub fn unescape(s: &str) -> Result<String, String> {
    let mut out = String::new();
    let mut it = s.chars().peekable();
    while let Some(c) = it.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        let e = it.next().ok_or("dangling backslash")?;
        match e {
            '"' => out.push('"'),
            '\\' => out.push('\\'),
            '/' => out.push('/'),
            'n' => out.push('\n'),
            'r' => out.push('\r'),
            't' => out.push('\t'),
            'b' => out.push('\u{8}'),
            'f' => out.push('\u{c}'),
            'u' => {
                let hex: String = it.by_ref().take(4).collect();
                let mut cp = u32::from_str_radix(&hex, 16).map_err(|_| "bad \\u escape")?;
                if (0xD800..0xDC00).contains(&cp) && it.peek() == Some(&'\\') {
                    let mut rest = it.clone();
                    rest.next();
                    if rest.next() == Some('u') {
                        let low: String = rest.by_ref().take(4).collect();
                        let lo = u32::from_str_radix(&low, 16).map_err(|_| "bad \\u escape")?;
                        if (0xDC00..0xE000).contains(&lo) {
                            cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                            it = rest;
                        }
                    }
                }
                out.push(char::from_u32(cp).ok_or("bad code point")?);
            }
            other => return Err(format!("unknown escape \\{other}")),
        }
    }
    Ok(out)
}

/// A JSON string literal (the corpus writes `"…"` with the escapes above).
pub fn json_str(s: &str) -> Result<String, String> {
    let t = s.trim();
    if t.len() >= 2 && t.starts_with('"') && t.ends_with('"') {
        return unescape(&t[1..t.len() - 1]);
    }
    Err(format!("not a JSON string literal: {s}"))
}

pub struct Seg {
    pub kind: String,
    pub start: i64,
    pub end: i64,
    pub ts: i64,
    pub te: i64,
    pub target: String,
}

pub struct Batch {
    pub name: String,
    pub stale: bool,
    pub patches: Vec<SrcPatch>,
    pub expect_ok: bool,
    pub before: Option<String>,
    pub errors: Vec<String>,
    pub invert: bool,
}

pub struct Case {
    pub name: String,
    pub src: String,
    pub bom: i64,
    pub segs: Vec<Seg>,
    pub batches: Vec<Batch>,
}

fn num(s: &str, what: &str) -> Result<i64, String> {
    s.trim()
        .parse::<i64>()
        .map_err(|e| format!("{what}: '{s}' is not an integer: {e}"))
}

pub fn load_corpus(dir: &Path) -> Result<Vec<Case>, String> {
    let text = fs::read_to_string(dir.join("corpus.txt")).map_err(|e| {
        format!(
            "corpus: cannot read {}: {e}",
            dir.join("corpus.txt").display()
        )
    })?;
    let mut cases: Vec<Case> = Vec::new();
    let mut batch: Option<usize> = None;
    for (no, raw) in text.lines().enumerate() {
        let line = raw.trim_end_matches('\r');
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let (tag, rest) = match line.find(' ') {
            Some(i) => (&line[..i], &line[i + 1..]),
            None => (line, ""),
        };
        let ctx = |what: &str| format!("corpus line {}: {what}", no + 1);
        match tag {
            "CASE" => {
                let src = fs::read_to_string(dir.join("directed").join(rest))
                    .map_err(|e| ctx(&format!("{rest}: {e}")))?;
                cases.push(Case {
                    name: rest.to_string(),
                    src,
                    bom: 0,
                    segs: Vec::new(),
                    batches: Vec::new(),
                });
                batch = None;
            }
            "BOM" => {
                cases.last_mut().ok_or_else(|| ctx("BOM outside CASE"))?.bom = num(rest, "BOM")?;
            }
            "SEG" => {
                let f: Vec<&str> = rest.splitn(6, ' ').collect();
                if f.len() != 6 {
                    return Err(ctx("SEG needs kind start end ts te target"));
                }
                cases
                    .last_mut()
                    .ok_or_else(|| ctx("SEG outside CASE"))?
                    .segs
                    .push(Seg {
                        kind: f[0].to_string(),
                        start: num(f[1], "SEG start")?,
                        end: num(f[2], "SEG end")?,
                        ts: num(f[3], "SEG targetStart")?,
                        te: num(f[4], "SEG targetEnd")?,
                        target: json_str(f[5])?,
                    });
            }
            "BATCH" => {
                cases
                    .last_mut()
                    .ok_or_else(|| ctx("BATCH outside CASE"))?
                    .batches
                    .push(Batch {
                        name: rest.to_string(),
                        stale: false,
                        patches: Vec::new(),
                        expect_ok: true,
                        before: None,
                        errors: Vec::new(),
                        invert: false,
                    });
                batch = Some(cases.last().unwrap().batches.len() - 1);
            }
            "STALE" => batch_mut(&mut cases, batch, &ctx)?.stale = true,
            "P" => {
                let f: Vec<&str> = rest.splitn(3, ' ').collect();
                if f.len() != 3 {
                    return Err(ctx("P needs start end text"));
                }
                batch_mut(&mut cases, batch, &ctx)?.patches.push(SrcPatch {
                    start: num(f[0], "P start")?,
                    end: num(f[1], "P end")?,
                    text: json_str(f[2])?,
                });
            }
            "EXPECT" => {
                let b = batch_mut(&mut cases, batch, &ctx)?;
                if let Some(before) = rest.strip_prefix("ok before=") {
                    b.expect_ok = true;
                    b.before = Some(json_str(before)?);
                } else if rest == "ok" {
                    b.expect_ok = true;
                } else if let Some(errs) = rest.strip_prefix("fail ") {
                    b.expect_ok = false;
                    b.errors = errs.split('|').map(str::to_string).collect();
                } else {
                    return Err(ctx(&format!("bad EXPECT '{rest}'")));
                }
            }
            "INVERT" => batch_mut(&mut cases, batch, &ctx)?.invert = true,
            "END" => batch = None,
            other => return Err(ctx(&format!("unknown record '{other}'"))),
        }
    }
    Ok(cases)
}

fn batch_mut<'a>(
    cases: &'a mut [Case],
    idx: Option<usize>,
    ctx: &dyn Fn(&str) -> String,
) -> Result<&'a mut Batch, String> {
    let i = idx.ok_or_else(|| ctx("record outside BATCH"))?;
    let c = cases.last_mut().ok_or_else(|| ctx("record outside CASE"))?;
    Ok(&mut c.batches[i])
}

struct Checks {
    assertions: usize,
    failures: Vec<String>,
}

impl Checks {
    fn ok(&mut self, cond: bool, label: impl Into<String>) {
        self.assertions += 1;
        if !cond {
            self.failures.push(label.into());
        }
    }
}

/// Runs every corpus case; returns (cases, assertions) or the failure list.
pub fn run_corpus(dir: &Path) -> Result<(usize, usize), String> {
    let cases = load_corpus(dir)?;
    let mut k = Checks {
        assertions: 0,
        failures: Vec::new(),
    };
    for c in &cases {
        let src = c.src.as_str();
        let bytes = src.as_bytes();
        let doc = parseSourceMap(src, "ad");
        let fail = |label: &str| format!("{}: {label}", c.name);
        k.ok(
            byteLengthOf(src) as usize == bytes.len(),
            fail("byteLengthOf == UTF-8 length"),
        );
        k.ok(
            doc.byteLength as usize == bytes.len(),
            fail("doc.byteLength"),
        );
        k.ok(doc.bomBytes == c.bom, fail("bomBytes"));
        k.ok(doc.locatable, fail("locatable"));
        k.ok(doc.errors.is_empty(), fail("no errors"));
        k.ok(
            doc.version.starts_with(&format!("b{}:", bytes.len())),
            fail("version prefix"),
        );

        // Auto string indexing on the Rust target agrees with Rust's own UTF-8 logic
        // at every offset (the index-conversion point for native hosts).
        let mut boundary_ok = true;
        for o in 0..=bytes.len() {
            if isByteBoundary(src, o as i64) != src.is_char_boundary(o) {
                boundary_ok = false;
            }
        }
        k.ok(
            boundary_ok,
            fail("isByteBoundary == str::is_char_boundary at every offset"),
        );

        k.ok(
            doc.segments.len() == c.segs.len(),
            fail(&format!(
                "segment count {} == {}",
                doc.segments.len(),
                c.segs.len()
            )),
        );
        for (i, want) in c.segs.iter().enumerate() {
            let got = match doc.segments.get(i) {
                Some(g) => g,
                None => {
                    k.ok(false, fail(&format!("segment {i} present")));
                    continue;
                }
            };
            let same = got.kind == want.kind
                && got.start == want.start
                && got.end == want.end
                && got.targetStart == want.ts
                && got.targetEnd == want.te
                && got.target == want.target;
            k.ok(same, fail(&format!("segment {i} {}", want.kind)));
            if want.start < 0 || want.end > bytes.len() as i64 || want.start > want.end {
                k.ok(false, fail(&format!("segment {i} inside the file")));
                continue;
            }
            let s = o(want.start);
            let e = o(want.end);
            let slice = String::from_utf8_lossy(&bytes[s..e]).to_string();
            let is_escape = slice.starts_with('\\') || slice.starts_with("[[[");
            k.ok(
                is_escape == (want.kind == "escape"),
                fail(&format!("segment {i} escape shape")),
            );
            if want.kind == "md_link" || want.kind == "md_image" {
                k.ok(
                    slice.starts_with(if want.kind == "md_image" { "![" } else { "[" })
                        && slice.ends_with(')'),
                    fail(&format!("segment {i} link shape")),
                );
            }
            if want.kind == "wiki_link" {
                k.ok(
                    slice.starts_with("[[") && slice.ends_with("]]"),
                    fail(&format!("segment {i} wikilink shape")),
                );
            }
            if matches!(want.kind.as_str(), "md_link" | "md_image" | "wiki_link") {
                let t = String::from_utf8_lossy(&bytes[o(want.ts)..o(want.te)]).to_string();
                k.ok(t == want.target, fail(&format!("segment {i} target bytes")));
            }
            if i > 0 {
                k.ok(
                    doc.segments[i].start >= doc.segments[i - 1].end,
                    fail(&format!("segment {i} ordered")),
                );
            }
        }

        let mut end = 0i64;
        for b in &doc.blocks {
            k.ok(
                b.start >= end && b.end >= b.start && b.end <= bytes.len() as i64,
                fail(&format!("block {} in range", b.kind)),
            );
            end = b.end;
        }

        for b in &c.batches {
            let base = if b.stale {
                "b0:0:1:1"
            } else {
                doc.version.as_str()
            };
            let patches: Vec<SrcPatch> = b
                .patches
                .iter()
                .map(|p| SrcPatch {
                    start: p.start,
                    end: p.end,
                    text: p.text.clone(),
                })
                .collect();
            let res = applySourcePatches(src, base, patches);
            let label = format!("{}: batch {}", c.name, b.name);
            k.ok(
                res.ok == b.expect_ok,
                format!("{label}: ok == {}", b.expect_ok),
            );
            k.ok(
                res.errors
                    == (if b.expect_ok {
                        Vec::new()
                    } else {
                        b.errors.clone()
                    }),
                label.clone(),
            );
            if !b.expect_ok {
                k.ok(
                    res.text == c.src && res.version == doc.version && res.applied.is_empty(),
                    format!("{label}: refused batch leaves text and revision unchanged"),
                );
                continue;
            }
            if let Some(before) = &b.before {
                let p = &b.patches[0];
                k.ok(
                    res.applied[0].before == *before,
                    format!("{label}: applied.before"),
                );
                k.ok(
                    &String::from_utf8_lossy(&bytes[o(p.start)..o(p.end)]) == before,
                    format!("{label}: before == raw bytes"),
                );
            }
            if b.invert {
                let back =
                    applySourcePatches(&res.text, &res.version, invertPatches(res.applied.clone()));
                k.ok(
                    back.ok && back.text == c.src,
                    format!("{label}: inverse restores the original bytes"),
                );
                k.ok(
                    back.version == doc.version,
                    format!("{label}: inverse restores the revision"),
                );
            }
        }
    }
    if k.failures.is_empty() {
        return Ok((cases.len(), k.assertions));
    }
    let mut msg = format!("{} of {} assertions failed", k.failures.len(), k.assertions);
    for f in k.failures.iter().take(20) {
        msg.push_str("\n  FAIL ");
        msg.push_str(f);
    }
    Err(msg)
}

fn o(v: i64) -> usize {
    v.max(0) as usize
}

/// The two conversion checks that are not corpus-driven (kept in sync with the
/// TS leg's last two tests).
pub fn run_conversion_checks() -> Result<usize, String> {
    let mut k = Checks {
        assertions: 0,
        failures: Vec::new(),
    };
    let s = "a😀b";
    k.ok(byteLengthOf(s) == 6, "byteLengthOf('a😀b') == 6");
    for off in [0, 1, 5, 6] {
        k.ok(isByteBoundary(s, off), format!("boundary at {off}"));
    }
    for off in [2, 3, 4, 7] {
        k.ok(!isByteBoundary(s, off), format!("no boundary at {off}"));
    }
    // The host index is TARGET-specific: Rust strings index by Unicode scalar
    // (a, 😀, b -> 0, 1, 2), TS by UTF-16 unit (0, 1, 3). Byte offsets are the
    // only coordinate that is identical on both ends — hosts convert at this
    // one function.
    k.ok(
        autodown_core::source_map::unitOffsetOfByte(s, 5) == 2,
        "unitOffsetOfByte(5) == 2 (scalar index on the Rust target)",
    );
    k.ok(
        autodown_core::source_map::sliceBytes(s, 1, 5) == "😀",
        "sliceBytes(1, 5)",
    );
    k.ok(
        autodown_core::source_map::sliceBytes(s, 2, 5).is_empty(),
        "sliceBytes inside a code point is empty",
    );
    k.ok(
        autodown_core::source_map::sliceBytes("", 0, 0).is_empty(),
        "sliceBytes of the empty file",
    );
    k.ok(sourceVersion("") == "b0:5381:5381", "empty version");
    k.ok(
        sourceVersion("中文😀") == sourceVersion("中文😀"),
        "version is deterministic",
    );
    k.ok(
        sourceVersion("中文😀") != sourceVersion("中文😀 "),
        "version sees a trailing space",
    );
    k.ok(
        sourceVersion("a\r\nb") != sourceVersion("a\nb"),
        "version sees CRLF vs LF",
    );
    if k.failures.is_empty() {
        Ok(k.assertions)
    } else {
        Err(format!("conversion checks: {:?}", k.failures))
    }
}
