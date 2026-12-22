//! PLAN-042 — cross-end projection bridge, Rust leg.
//!
//! `serve <request-file> <out-dir>` answers a byte-exact, length-prefixed
//! request list (MAP / APPLY / ROUNDTRIP) with one file per answer in
//! `<out-dir>/<n>.txt`. The grammar is the one the TypeScript leg emits
//! (`src/parser/__tests__/source-map-042.projection.test.ts`), so the driver
//! in auto-jade compares the two ends byte for byte. Lengths are UTF-8 bytes;
//! every blob is `<length>\n<bytes>\n`.
//!
//! License: MIT. Hand-written bridge; not a generated module.

use autodown_core::source_map::{
    applySourcePatches, invertPatches, parseSourceMap, sourceVersion, SrcPatch,
};
use std::fs;
use std::path::Path;

struct Reader<'a> {
    b: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn line(&mut self) -> Result<String, String> {
        let end = self.b[self.pos..]
            .iter()
            .position(|&c| c == b'\n')
            .ok_or_else(|| format!("request: missing newline at {}", self.pos))?;
        let s = String::from_utf8_lossy(&self.b[self.pos..self.pos + end]).to_string();
        self.pos += end + 1;
        Ok(s)
    }
    fn blob(&mut self) -> Result<String, String> {
        let n: usize = self
            .line()?
            .trim()
            .parse()
            .map_err(|e| format!("request: bad blob length: {e}"))?;
        if self.pos + n + 1 > self.b.len() || self.b.get(self.pos + n) != Some(&b'\n') {
            return Err(format!("request: blob of {n} bytes overruns the request"));
        }
        let s = String::from_utf8_lossy(&self.b[self.pos..self.pos + n]).to_string();
        self.pos += n + 1;
        Ok(s)
    }
}

fn blob(out: &mut Vec<u8>, s: &str) {
    out.extend_from_slice(format!("{}\n", s.len()).as_bytes());
    out.extend_from_slice(s.as_bytes());
    out.push(b'\n');
}

fn map_answer(seq: usize, src: &str) -> Vec<u8> {
    let doc = parseSourceMap(src, "ad");
    let mut out = format!("R {seq} MAP\n").into_bytes();
    blob(&mut out, &doc.version);
    out.extend_from_slice(
        format!(
            "{} {} {} {} {}\n",
            doc.byteLength,
            doc.bomBytes,
            if doc.locatable { 1 } else { 0 },
            doc.blocks.len(),
            doc.segments.len()
        )
        .as_bytes(),
    );
    for b in &doc.blocks {
        out.extend_from_slice(format!("{} {} {}\n", b.kind, b.start, b.end).as_bytes());
    }
    for s in &doc.segments {
        out.extend_from_slice(
            format!(
                "{} {} {} {} {} {} {}\n",
                s.kind,
                s.start,
                s.end,
                s.targetStart,
                s.targetEnd,
                s.block,
                s.target.len()
            )
            .as_bytes(),
        );
        // the length is the last field of the segment line: bytes + terminator
        out.extend_from_slice(s.target.as_bytes());
        out.push(b'\n');
    }
    out
}

fn apply_answer(seq: usize, src: &str, base: &str, patches: Vec<SrcPatch>) -> Vec<u8> {
    let res = applySourcePatches(src, base, patches);
    let mut out = format!("R {seq} APPLY {}\n", if res.ok { 1 } else { 0 }).into_bytes();
    blob(&mut out, &res.reason);
    out.extend_from_slice(format!("{}\n", res.errors.len()).as_bytes());
    for e in &res.errors {
        out.extend_from_slice(format!("{e}\n").as_bytes());
    }
    blob(&mut out, &res.version);
    blob(&mut out, &res.text);
    out.extend_from_slice(format!("{}\n", res.applied.len()).as_bytes());
    for a in &res.applied {
        out.extend_from_slice(format!("{} {}\n", a.start, a.end).as_bytes());
        blob(&mut out, &a.before);
        blob(&mut out, &a.after);
    }
    out
}

fn roundtrip_answer(seq: usize, src: &str, patches: Vec<SrcPatch>) -> Vec<u8> {
    let first = applySourcePatches(src, &sourceVersion(src), patches);
    if !first.ok {
        let mut out = format!("R {seq} ROUNDTRIP 0 {}\n", first.errors.len()).into_bytes();
        for e in &first.errors {
            out.extend_from_slice(format!("{e}\n").as_bytes());
        }
        return out;
    }
    let back = applySourcePatches(
        &first.text,
        &first.version,
        invertPatches(first.applied.clone()),
    );
    let restored = back.ok && back.text == src;
    let mut out = format!("R {seq} ROUNDTRIP 1\n").into_bytes();
    blob(&mut out, &first.text);
    out.extend_from_slice(
        format!(
            "{} {} {}\n{}\n",
            if restored { 1 } else { 0 },
            if back.ok { 1 } else { 0 },
            if back.version == sourceVersion(src) {
                1
            } else {
                0
            },
            back.errors.len()
        )
        .as_bytes(),
    );
    for e in &back.errors {
        out.extend_from_slice(format!("{e}\n").as_bytes());
    }
    out
}

/// Answers every request; returns the number of answers written.
pub fn serve(request: &Path, out_dir: &Path) -> Result<usize, String> {
    let bytes = fs::read(request)
        .map_err(|e| format!("request: cannot read {}: {e}", request.display()))?;
    fs::create_dir_all(out_dir)
        .map_err(|e| format!("out: cannot create {}: {e}", out_dir.display()))?;
    let mut r = Reader { b: &bytes, pos: 0 };
    let mut n = 0usize;
    while r.pos < bytes.len() {
        if bytes[r.pos] == b'\n' {
            r.pos += 1;
            continue;
        }
        let head = r.line()?;
        let op = head.split(' ').next().unwrap_or("").to_string();
        let answer = match op.as_str() {
            "MAP" => map_answer(n, &r.blob()?),
            "APPLY" => {
                let base = r.blob()?;
                let count: usize = r
                    .line()?
                    .trim()
                    .parse()
                    .map_err(|e| format!("request: bad patch count: {e}"))?;
                let src = r.blob()?;
                apply_answer(n, &src, &base, r.patches_count(count)?)
            }
            "ROUNDTRIP" => {
                let count: usize = r
                    .line()?
                    .trim()
                    .parse()
                    .map_err(|e| format!("request: bad patch count: {e}"))?;
                let src = r.blob()?;
                roundtrip_answer(n, &src, r.patches_count(count)?)
            }
            other => return Err(format!("request: unknown op '{other}'")),
        };
        fs::write(out_dir.join(format!("{n}.txt")), answer)
            .map_err(|e| format!("out: write {n}.txt: {e}"))?;
        n += 1;
    }
    Ok(n)
}

impl<'a> Reader<'a> {
    fn patches_count(&mut self, count: usize) -> Result<Vec<SrcPatch>, String> {
        let mut out = Vec::new();
        for _ in 0..count {
            let head = self.line()?;
            let (s, e) = head
                .split_once(' ')
                .ok_or("request: patch needs start end")?;
            out.push(SrcPatch {
                start: s
                    .trim()
                    .parse()
                    .map_err(|e| format!("request: bad start: {e}"))?,
                end: e
                    .trim()
                    .parse()
                    .map_err(|e| format!("request: bad end: {e}"))?,
                text: self.blob()?,
            });
        }
        Ok(out)
    }
}
