// @autodown/engine — ./parser exit, frozen in plan 017 Phase 3. Kernel
// layer public surface: document parse (streaming subset) + block parse +
// serialize. The wider kernel internals (block ops, IAL preprocessing)
// stay layer-internal; the vue-free property is asserted at build time
// (scripts/assert-parser-pure.mjs).
export { parseDocument, parse_blocks } from './parser/markdown-parser'
export { serialize, serializeBlocks, inlinesMd } from './parser/serializer'
export { Mark, attrGetStr, withPalette, paletteSpec } from './parser/block-model'
// plan-022 Phase 5 (jade blockParser retirement): block-tree inspection
// helpers for front-side view-model assembly (all vue-free pure kernel).
export { BlockType, anchorOf, attrGetInt, spansText } from './parser/block-model'
export type { BlockNode } from './parser/block-model'
export {
  bookChapterTree,
  locateBookSelection,
  locateBookTarget,
  parseBookChapter,
  projectBookChapter,
  serializeBookChapter,
  sliceBookText,
} from './parser/book-reading'
export type {
  BookBlock,
  BookCard,
  BookChapter,
  BookDiagnostic,
  BookProjection,
  BookSelection,
  BookTarget,
} from './parser/book-reading'

// The publication adapter needs the exact source rows consumed by each top-level block.
export { locateBlockRows } from './parser/source-ranges'
// PLAN-042: the coordinate layer shared by source editing, rich text, links
// and the outline. Offsets are UTF-8 bytes of the ORIGINAL text (half-open,
// 0 = first byte of the file, BOM counted but not editable); the block tree
// above stays the normalized view and is never an expectation for the source.
export {
  applySourcePatches,
  byteLengthOf,
  invertPatches,
  isByteBoundary,
  parseSourceMap,
  sliceBytes,
  sourceVersion,
  unitOffsetOfByte,
} from './parser/source-map'
export type {
  SrcApply,
  SrcApplied,
  SrcBlock,
  SrcDoc,
  SrcPatch,
  SrcSegment,
} from './parser/source-map'
