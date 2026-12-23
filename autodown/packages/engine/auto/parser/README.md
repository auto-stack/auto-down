# Auto source of `@autodown/core`

`src/ial.ts`, `src/block-model.ts` and `src/markdown-parser.ts` are
**generated from Auto source** — do not edit them by hand. `src/index.ts` is a
generated pure re-export barrel (`export * from` the three modules).

- `ial.at` — the Auto language source of the IAL (Inline Attribute List) utilities
  (`TableAttr`, `PreDoc`, `preprocessMarkdown`, `buildIAL`, `formatValue`,
  `formatArray`, `hasAnyValue`, plus the dual-portable string vocabulary —
  `startsWithStr`/`findStr`/`scanIntPrefix`/...; `parseValue`/`parseArray`
  stay internal). Plan 019 Phase 1: no RegExp/lambdas/parseInt — the
  table+IAL extraction is a line scan; `preprocessMarkdown` returns the
  typed `PreDoc` struct.
- `block_model.at` — the unified block model (plan 016 Phase 1): `BlockNode` /
  `InlineSpan` / `Mark` / `BlockType` / `Attr` / `Value` / `BlockPos` /
  `Selection`, tree lookup/surgery helpers, the `Op` operation set
  (`InsertText`/`SplitBlock`/`MergeBlocks`/`SetBlockType`/`LiftBlock`/`WrapBlock`/
  `ReplaceRange`) as pure functions (`applyOp`), and `invertOp` for undo.
  Generated to `src/block-model.ts`.
- `markdown_parser.at` — the incremental markdown parser (plan 016 Phase 2,
  moved here from `packages/vue/auto`). **Plan 019 Phase 1** retyped the
  weak-tree layer for dual emission: `parseDocument` now builds `WNode`
  structs (property-compatible with the old plain objects; unset optional
  fields are `null`) through per-kind factories, all RegExp scans are
  manual character scans (ial.at helper vocabulary + `char_at` code tests),
  and `scanDelim`/`scanLink` return `DelimScan`/`LinkScan` structs instead
  of tuple arrays. TS behavior is pinned by markdown-parity (vs the real
  stream-markdown-parser) and the rust-parse-parity golden; the same source
  a2r-emits into `packages/engine/rust` (see that crate's README for the
  registered divergences). The strong typed-tree output layer:
 `parse_blocks(src, isFinal)` runs
  `preprocessMarkdown` as a pre-step, converts the weak tree to `BlockNode`
  (`convertBlock`/`convertInlines`/table converters), attaches extracted IAL
  table attrs to top-level `Table` blocks (`ial` attr, `AttrsV[cols, rows]`,
  `int?` nulls → `Value.Null`), and assigns editor-convention block ids
  (`^anchor` wins, else `block-<i>` top-level / `<parent>-<j>` nested).
  Generated to `src/markdown-parser.ts`; post-fix M1 rewrites the
  `use block_model:` / `use ial:` imports to `./block-model.js` / `./ial.js`
  and hoists them to the top of the file, plus B1 (struct-`new`).
- `serializer.at` — block tree → `.ad` text (plan 016 Phase 3):
  `serialize(root, emitIds)` / `serializeBlocks(blocks, emitIds)`. Covers the
  plan-008 whitelist set plus structural placeholders for the extended blocks
  (`$callout(type: …) {…}` / `$details(…)` / `[[wikilink]]` / `$query(…)` /
  `$embed(…)` / mermaid fence / `%{…}%` math). Re-emits table IAL in the
  exact `preprocessMarkdown` shape (ialText mirrors `buildIAL`; reimplemented
  so the serializer depends on block_model ONLY and stays in the a2r-clean
  Phase 4 subset). Multi-line (setext) headings round-trip as setext.
  Roundtrip-pinned by `src/__tests__/serializer-roundtrip.test.ts` (three
  layers: semantic equivalence / byte-stable snapshots / BlockId roundtrip).
  Post-fixes: M1 (shared helper `hoistUseImports`), B1 lenient.
- `gen.mjs` — build pipeline: runs `auto trans --path auto/X.at ts` per source,
  keeps the raw compiler output at `X.raw.ts`, applies the documented post-fixes
  (listed at the top of `gen.mjs`), writes `src/*.ts` and the `src/index.ts`
  barrel (a barrel, not a module the parser imports — avoids an ESM cycle).
- `index.handwritten.ts.bak` — the original hand-written `src/index.ts`, kept for
  reference/comparison only (not compiled, not imported).

## Regenerate

```bash
cd packages/core
pnpm gen        # = node auto/gen.mjs
pnpm build      # = tsc, emits dist/ (src/__tests__ excluded from the build)
pnpm test       # = vitest run (block-model 43 + block-parser 15
                #   + serializer-roundtrip 46 + rust-parity-gen 1 = 105)
```

Regenerate the Rust pilot crate after changing `block_model.at` or
`serializer.at`: see `rust/README.md` (two `auto trans … rust` calls + copy),
then `cd rust && cargo test` (smoke + TS-parity).

The Auto compiler binary comes from a local checkout of the auto-lang repo
(`D:/autostack/auto-lang`); override with `AUTO_EXE=/path/to/auto.exe`.

## Compiler drift note (2026-08-25)

Current auto.exe (auto-lang master bd629c7a) natively emits `export` keywords and
parenthesized union arrays, so the old F1/F2 post-fixes were retired; the
`main()` trailer strip (F5) is moot for sources without a `main`. Remaining ial
post-fixes: I1 (class→interface `TableAttr`), I2 (precise `preprocessMarkdown`
return type). Remaining block_model post-fixes: B1 (struct constructions outside
argument position miss `new` → inserted by regex), B2 (`const enum` → `enum` for
isolatedModules safety).

## Dual-emission discipline (block_model.at)

`block_model.at` is written to compile through BOTH a2ts (acceptance here) and
a2r (the rust crate at `packages/engine/rust/`). The rules are documented at the
top of the .at file and verified by `tmp/dsl-probes/plan016/` probes; highlights:

- every top-level `fn`/`type`/`enum` carries an explicit `pub` — a2ts exports
  everything anyway (no TS-side change), and a2r follows the explicit `pub`
  when the modules land in a multi-module crate;
- enum payloads in paren form; `Op` variants carry single-field payload structs
  (a2ts emits broken multi-arg calls for multi-payload variants);
- no `else ->` arm in `is` (broken in a2ts); no `is` on optionals (consume via
  `??` on plain identifiers);
- attrs are `List<Attr>` and marks `List<Mark>` — deliberately NOT
  `Map<str, Value>`/`Set<Mark>` from the docs/designs/09 §5.1 sketch: a2ts maps `Map`
  to `Record` but passes `.contains` through unmapped, and a2r cannot index
  maps (probe A3). List scans over tiny sets are portable on both targets;
- string ops restricted to `.slice(a, b)` / `.length` / `+` / `==`;
- `.length.to(int)` wherever a length feeds arithmetic or `<`;
- field names avoid Rust keywords (`kind`, not `type`).

## a2r status (plan 016 Phase 4, 2026-08-25)

`block_model.at` + `serializer.at` emit through a2r and compile clean
(`cargo check` zero errors) into the pilot crate at `packages/engine/rust/`
(crate `autodown-core`, zero deps). The Phase-1-recorded emitter gaps are
fixed in the a2r backend itself (auto-lang side, uncommitted — see
tmp/dsl-probes/plan016/REPORT.md Phase 4 addendum):

- R1 (21× E0308): root cause was `borrowed_iter_vars`/`by_value_iter_bindings`
  leaking across function boundaries (a `for a in …` loop poisoned same-named
  match bindings in later functions) — fixed by clearing both sets at fn
  entry; the 1-level dot-chain `.as_str()` treatment then works as designed;
- R4 (2× E0382): owned `Vec` args passed to by-value `List` params are now
  cloned (initially loop-scoped, then generalized to all call sites after
  non-loop reuse surfaced in `ialText`);
- new Phase-4 classes fixed along the way: imported-module signatures/struct
  fields/enum variants registration, unit-variant calls (`Value.Null()` →
  `Value::Null`), string-concat detection for method calls/str fields/str-ret
  fns, Dot-arg moves (E0382/E0507), struct-literal field moves, `vec![x]`
  element moves, and `unwrap_or`/fn-ret type inference.

Regenerate the rust crate with the commands in `rust/README.md`.

## Known a2ts (Auto -> TypeScript backend) gaps worked around here

- No regex literal syntax; `RegExp(pattern, flags)` calls pass through as plain JS,
  so patterns are expressed as strings (see `ial.at`).
- `type X { ... }` becomes a TS `class` with a constructor, not an `interface`
  (post-fix I1 for `TableAttr`; block-model keeps the generated classes).
- `parseInt` / `isNaN` / string methods (`.trim()/.split()/.replace()/.map()/.join()/.some()`)
  are not Auto builtins but pass through transparently to their JS equivalents
  (ial.at and markdown_parser.at only — block_model.at avoids them for a2r
  compatibility; the parser is a2ts-only territory, it also reads the weak tree
  via `any` indexing which a2r cannot do).

## Parser migration note (plan 016 Phase 2)

`markdown_parser.at` lived in `packages/vue/auto/` under plan 008 and moved
here in plan 016 Phase 2 so both the vue renderer and the editor share one
parser. The vue package keeps `src/markdown-parser.generated.ts` as a
hand-maintained redirect (`export { parseDocument } from '@autodown/core'`) so
existing import sites did not change; the vue parity suite (43 cases) now
exercises the core build through that redirect. `parse_blocks` is the new
strong-typed entry; its invariants are pinned by
`src/__tests__/block-parser.test.ts`.

## AutoDown reading profile (PLAN-087)

`book_reading.at` defines the shared chapter index, card projection, and
selection-mapping logic for TypeScript and Rust. Run `node auto/parser/gen.mjs --book-only` from the engine package with `AUTO_EXE` set to the Auto compiler
to regenerate the book module independently. The book module consumes
`scanBlockRows` and `plainInlineText` from the shared Markdown parser.

## Source map and byte-range patches (PLAN-042)

`source_map.at` is the coordinate layer shared by source editing, rich text,
links and the outline. It does NOT replace the block tree: `parse_blocks`
stays the normalized view, and a normalized render is never an expectation
for the source. The source map reports where things are in the ORIGINAL text:

- every offset is a UTF-8 byte offset of the whole file (0 = first byte),
  every range half-open `[start, end)`; a BOM is counted but never editable;
  CRLF widths count as written;
- `parseSourceMap(src, format)` → blocks (the real parser's rows, mapped back
  through `preprocessMarkdown`'s `sourceRows`, so removed table IAL rows are
  found again) + segments `md_link` / `md_image` / `wiki_link` / `code` /
  `escape` / `unknown` (YAML front matter, IAL rows, unknown `$ext(` rows,
  fenced / mermaid / math / indented code) + a content `version`;
- `applySourcePatches(src, baseVersion, patches)` validates every patch before
  applying anything: a stale version, an out-of-range offset, an offset inside
  a code point, the BOM region or an overlap rejects the WHOLE batch with a
  reason list — text and revision unchanged;
- `invertPatches(applied)` restores the original bytes exactly. Precondition:
  `applied` is the list `applySourcePatches` returned, in its order (ascending
  by offset); a reordered list is outside the contract.
- `locatable` is a defensive flag: the current `preprocessMarkdown` builds
  `sourceRows` in lockstep with its output rows, so `source_rows_mismatch`
  cannot fire; it exists so a future parser change that breaks the row
  mapping is refused instead of mis-located.
- Code is recognized in lists and after one blockquote marker (a fence in
  a quote nested in a list, or in a two-level quote, is not tracked and its
  links are reported). Inside every block a row is read
  after one blockquote marker (`unquote`) and relative to the container's
  content column (`containerIndent`: past a list marker): a ``` / ~~~ fence
  opened at most 3 columns past it is tracked row by row until a closer at
  the same bound, and a row 4+ columns past it is indented code — neither is
  scanned for links. Approximations, both in the safe direction: a tab is 4
  columns; a marker not followed by a blank (`1.item`) is treated as a marker.
- Blanks are the portable set (space, tab, CR, LF): `trimAscii`, never
  `.trim()`, whose treatment of U+FEFF differs between the targets.

Both targets are written by ONE run: `node auto/parser/gen.mjs --source-map-only`
emits `src/parser/source-map.ts` (post-fixes M1 + C1) and `rust/src/source_map.rs`
(a2r emission through `rustfmt`, the crate's committed style). Patching one
target's artifact is forbidden; regenerate.

### Index units — the conversion point

Auto strings index UTF-16 code units through a2ts and Unicode scalars through
a2r. The module therefore never exposes a unit offset: all public offsets are
UTF-8 bytes. `unitOffsetOfByte(text, byteOffset)` returns the HOST index of a
byte offset (UTF-16 unit on TS, scalar on Rust) — hosts convert there and
nowhere else; on the Rust target `str::is_char_boundary` agrees with
`isByteBoundary` at every offset (asserted by the corpus).

### Walking a document (O(n), both targets)

`char_at(i)`, `.slice(i, j)` and `.length` cost O(i) per use on the Rust
target (`chars().nth(i)` / `chars().count()`), so a whole document is never
walked by index. `charsOf(text)` is the portable one-pass walk: `split("")`
gives UTF-16 units on TS (lead + trail pairs are folded back into one astral
character) and whole characters plus two edge empty strings on Rust (dropped).

### Known a2r/a2ts divergences (minimal cases under
`plan-artifacts/plan-042/evidence/divergences/`, found by the PLAN-042
cross-end parity; the legacy emitters that produce them are retired in
auto-lang, so they are recorded for the ACE A2R lane's owner)

1. `.trim()` and U+FEFF — `line.trim()` is `String.prototype.trim` on TS
   (strips the BOM) and `str::trim` on Rust (keeps it). The parser's first
   row of a BOM file therefore classifies differently on the two targets; the
   source map sidesteps it by feeding the block-row parser the text with
   EVERY U+FEFF removed (`srcWithoutBom`) and by never calling `.trim()`.
2. a `for c in s` loop variable through `.to(str)` — TS emits `String(c)`,
   Rust emits `format!("{:?}", c)`, i.e. the Debug form `'x'` with quotes and
   escapes. It compiles and silently corrupts text; `charsOf` avoids it.
3. Pre-existing drift fixed here: `rust/src/ial.rs` had not been regenerated
   for the `sourceRows` field `ial.at` gained on 2026-12-02 (TS-only
   regeneration). It is regenerated from the same source.

### Toolchain note (2026-12-23)

The legacy `a2ts` / `a2r` transpilers were removed from auto-lang master
(PLAN-1315) and the current `auto` CLI refuses `trans … ts` off Windows. The
emissions above were produced with the last toolchain that still carries them
(`auto-lang-core` at a4b98e854, 2026-12-02) behind a two-command wrapper; the
exact recipe is recorded in auto-jade `docs/plans/archived/042-*.md` §9.
