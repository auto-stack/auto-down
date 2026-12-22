# tests/default-editor/042 — PLAN-042 engine corpus

The directed corpus of the source map and byte-range patch kernel
(`auto/parser/source_map.at` → `src/parser/source-map.ts` +
`rust/src/source_map.rs`). Both legs of the engine run the SAME records:

- `corpus.txt` — per directed input: the hand-anchored syntax segments
  (`SEG kind start end targetStart targetEnd target`) and the patch batches
  (`BATCH` / `P` / `EXPECT ok|fail` / `INVERT`). Offsets are UTF-8 bytes of
  the whole file, half-open; text fields are JSON-escaped.
- `directed/*.ad` — byte-for-byte copies of auto-jade's fixtures
  (`tests/default-editor/042/fixtures/directed`); `tools/make-corpus.py`
  derives this directory from auto-jade's `expectations.json` and
  `batches.json`, which are the single source (never the engine).

Run only this plan's samples:

```bash
# TS leg (inside autodown/packages/engine)
pnpm exec vitest run src/parser/__tests__/source-map-042.test.ts
# Rust leg
cargo test --manifest-path autodown/packages/engine/rust/Cargo.toml --test source_map_042
```

`rust/src/bin/source-map-042` is the prepared bridge auto-jade's
`node scripts/editor-check.mjs --plan 042` drives (`check <this dir>` runs
the same corpus; `serve` answers cross-end requests):

```bash
cargo build --manifest-path autodown/packages/engine/rust/Cargo.toml --bin source-map-042
```
