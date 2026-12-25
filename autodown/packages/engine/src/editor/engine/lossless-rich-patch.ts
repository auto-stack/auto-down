// Lossless Source-Range Rich-Text Local Patch Engine (PLAN-052 + PLAN-059).
//
// Replaces full-text re-serialization (`serialize(doc, true)`) with verifiable
// UTF-8 byte-range local patches built directly on PLAN-042 `parseSourceMap`,
// `applySourcePatches`, and `invertPatches`.
//
// Supported editable block set:
// - `heading` (single-line ATX `# ...`, preserving prefix, anchors, inline protected syntax)
// - `paragraph` (ordinary paragraphs, preserving inline protected syntax & anchors)
// - `task_list` / `list` (checkbox 1-byte toggle `[ ]` <-> `[x]`, item text editing, item insert)
// - `callout` (`> [!NOTE|TIP|WARNING|IMPORTANT|CAUTION]` type toggle & body editing)
// - `blockquote` (`> ...` body editing preserving `> ` prefixes)
// - `code_block` (fenced ``` / ~~~ language & inner body editing preserving fences)
// - `table` (GFM pipe tables: per-cell editing, add row, add col preserving delimiter row)
// - `hr` (thematic break `---`/`***`/`___`: selectable, movable, duplicatable, deletable)
// - Block-level atomic operations: insert after, delete, duplicate, move, convert type,
//   and inline mark wrap/unwrap (`**`, `*`, `~~`, `` ` ``, `==`, `[text](href)`).
// - `protected`: YAML frontmatter, UTF-8 BOM, raw HTML, math/mermaid, query/embed,
//   `$Ext(...)`, indented code — strictly read-only, zero silent overwrite.

import {
  SrcPatch,
  applySourcePatches,
  byteLengthOf,
  invertPatches,
  isByteBoundary,
  parseSourceMap,
  sliceBytes,
  sourceVersion,
  unitOffsetOfByte,
  type SrcDoc,
  type SrcSegment,
} from '../../parser/source-map'

export type DocFormat = 'ad' | 'md'

export type EditableSpanBlockKind =
  | 'heading'
  | 'paragraph'
  | 'list_item'
  | 'task_item'
  | 'blockquote'
  | 'callout'

export type LosslessBlockKind =
  | 'heading'
  | 'paragraph'
  | 'task_list'
  | 'list'
  | 'callout'
  | 'blockquote'
  | 'code_block'
  | 'table'
  | 'hr'
  | 'protected'

export type BlockInsertKind =
  | 'paragraph'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'task'
  | 'bullet'
  | 'ordered'
  | 'quote'
  | 'callout'
  | 'code'
  | 'table'
  | 'hr'

export type BlockConvertKind =
  | 'paragraph'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'task'
  | 'bullet'
  | 'ordered'
  | 'quote'
  | 'callout'
  | 'code'

export type InlineMarkKind = 'bold' | 'italic' | 'strike' | 'code' | 'highlight' | 'link'

export interface EditableTextSpan {
  /** Deterministic span ID within the parsed document, e.g. `b1:s0`. */
  id: string
  blockIdx: number
  blockKind: EditableSpanBlockKind
  headingLevel: number
  /** Half-open UTF-8 byte range in the original source. */
  byteStart: number
  byteEnd: number
  /** 1-based source line number where this span begins. */
  line: number
  /** Exact UTF-8 slice of the original source at [byteStart, byteEnd). */
  text: string
  /** True only for a 0-byte empty document placeholder span. */
  isEmptyDocPlaceholder?: boolean
}

export interface ProtectedSpan {
  id: string
  kind: string
  byteStart: number
  byteEnd: number
  line: number
  raw: string
  label: string
}

export type LosslessBlockPart =
  | { type: 'editable'; span: EditableTextSpan }
  | { type: 'protected'; seg: ProtectedSpan }

export interface LosslessListItem {
  id: string
  blockId: string
  line: number
  indent: string
  marker: string
  isTask: boolean
  checked: boolean
  /** Exact 1-byte offset of `' '` / `'x'` / `'X'` inside `[ ]` / `[x]`, or `-1`. */
  checkboxByteStart: number
  checkboxByteEnd: number
  lineByteStart: number
  lineByteEnd: number
  parts: LosslessBlockPart[]
}

export interface LosslessQuoteLine {
  line: number
  prefixBytes: number
  byteStart: number
  byteEnd: number
  parts: LosslessBlockPart[]
}

export interface LosslessCalloutMeta {
  calloutType: string
  typeByteStart: number
  typeByteEnd: number
  title: string
  titleSpan?: EditableTextSpan
  bodyLines: LosslessQuoteLine[]
}

export interface LosslessBlockquoteMeta {
  lines: LosslessQuoteLine[]
}

export interface LosslessCodeBlockMeta {
  fenceChar: '`' | '~'
  fenceLen: number
  indent: string
  lang: string
  langByteStart: number
  langByteEnd: number
  bodyByteStart: number
  bodyByteEnd: number
  /** Byte offset of the closing fence line start (for clearing body cleanly). */
  closingFenceByteStart: number
  body: string
  hasClosingFence: boolean
}

export interface LosslessTableCell {
  rowIdx: number
  colIdx: number
  byteStart: number
  byteEnd: number
  rawByteStart: number
  rawByteEnd: number
  text: string
  isHeader: boolean
}

export interface LosslessTableRow {
  rowIdx: number
  line: number
  byteStart: number
  byteEnd: number
  cells: LosslessTableCell[]
}

export interface LosslessTableMeta {
  colCount: number
  headerRow: LosslessTableRow
  delimiterRow: { line: number; byteStart: number; byteEnd: number; raw: string }
  bodyRows: LosslessTableRow[]
}

export interface LosslessRichBlock {
  id: string
  kind: LosslessBlockKind
  blockIdx: number
  headingLevel: number
  byteStart: number
  byteEnd: number
  line: number
  parts: LosslessBlockPart[]
  protectedSeg?: ProtectedSpan
  ordered?: boolean
  items?: LosslessListItem[]
  callout?: LosslessCalloutMeta
  blockquote?: LosslessBlockquoteMeta
  codeBlock?: LosslessCodeBlockMeta
  table?: LosslessTableMeta
}

export interface LosslessRichModel {
  format: DocFormat
  version: string
  locatable: boolean
  errors: string[]
  byteLength: number
  bomBytes: number
  spans: EditableTextSpan[]
  protectedSpans: ProtectedSpan[]
  blocks: LosslessRichBlock[]
}

export interface LosslessRichEditResult {
  ok: boolean
  reason: string
  message: string
  text: string
  version: string
  patch: SrcPatch | null
  inverse: SrcPatch | null
  /** Host UTF-16 unit offsets of the accepted patch in the pre-edit source. */
  unitStart: number
  unitEnd: number
  /** Exact original slice replaced by the patch. */
  before: string
  fallbackByteStart: number
  fallbackByteEnd: number
  fallbackLine: number
  pendingText: string
}

export interface VersionedPatchApplyResult {
  ok: boolean
  reason: string
  text: string
  version: string
  inverse: SrcPatch | null
}

/** Detect the document's line-ending convention (`\r\n` if any CRLF is present, else `\n`). */
export function detectDocumentEol(source: string): '\r\n' | '\n' {
  return source.includes('\r\n') ? '\r\n' : '\n'
}

function normalizeEol(text: string, eol: '\r\n' | '\n'): string {
  return text.replace(/\r?\n/g, eol)
}

/** 1-based line number of a UTF-8 byte offset in `source`. */
export function lineNumberAtByte(source: string, byteOffset: number): number {
  const clamped = Math.max(0, byteOffset)
  let line = 1
  let bp = 0
  for (const ch of source) {
    if (bp >= clamped) break
    if (ch === '\n') line += 1
    bp += utf8CharBytes(ch)
  }
  return line
}

function utf8CharBytes(ch: string): number {
  const cp = ch.codePointAt(0) ?? 0
  if (cp < 0x80) return 1
  if (cp < 0x800) return 2
  if (cp < 0x10000) return 3
  return 4
}

interface LineSpan {
  index: number
  byteStart: number
  /** Byte end excluding trailing `\r` and `\n`. */
  contentEnd: number
  /** Byte end excluding `\n` (includes `\r` if CRLF). */
  rawEnd: number
  text: string
}

function computeLineSpans(source: string): LineSpan[] {
  const rawLines = source.split('\n')
  const out: LineSpan[] = []
  let pos = 0
  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i]
    const rawBytes = byteLengthOf(raw)
    const hasCr = raw.endsWith('\r')
    const trimmed = hasCr ? raw.slice(0, -1) : raw
    const contentBytes = hasCr ? rawBytes - 1 : rawBytes
    out.push({
      index: i,
      byteStart: pos,
      contentEnd: pos + contentBytes,
      rawEnd: pos + rawBytes,
      text: trimmed,
    })
    pos += rawBytes + 1
  }
  return out
}

function isYamlFrontmatterRaw(raw: string): boolean {
  const clean = raw.startsWith('\uFEFF') ? raw.slice(1) : raw
  return clean.startsWith('---')
}

function protectedLabelOf(kind: string, raw: string): string {
  switch (kind) {
    case 'wiki_link':
      return '双链'
    case 'md_link':
      return 'Markdown 链接'
    case 'md_image':
      return '图片标记'
    case 'code':
      return '代码'
    case 'escape':
      return '转义字符'
    case 'raw_html':
      return '原始 HTML'
    case 'unknown':
      if (isYamlFrontmatterRaw(raw)) return 'YAML 元数据'
      if (raw.trimStart().startsWith('$')) return '未知扩展语法'
      return '受保护扩展 / 属性行'
    case 'bom':
      return 'UTF-8 BOM'
    default:
      return `受保护块（${kind}）`
  }
}

function reasonMessageOf(reason: string, kindLabel?: string): string {
  if (reason.startsWith('protected_syntax:')) {
    const label = kindLabel || protectedLabelOf(reason.slice('protected_syntax:'.length), '')
    return `受保护语法（${label}）不可直接富文本改写`
  }
  if (reason === 'cross_block' || reason === 'cross_node') {
    return '跨节点 / 跨块改写不可直接富文本提交，请切回源码编辑'
  }
  if (reason === 'stale_version') {
    return '文档版本已变化（过期修订），已拒绝写入'
  }
  if (reason === 'cut_codepoint') {
    return '编辑范围落入多字节 UTF-8 字符内部，已拒绝写入'
  }
  if (reason === 'bom_range') {
    return '文件头 UTF-8 BOM 区域受保护，不可直接改写'
  }
  if (reason === 'unlocatable') {
    return '当前文档无法唯一定位原文范围，请切回源码编辑'
  }
  if (
    reason === 'out_of_range' ||
    reason === 'invalid_span' ||
    reason === 'invalid_block' ||
    reason === 'invalid_task_item'
  ) {
    return '选区或目标片段已失效，已拒绝写入'
  }
  if (reason === 'empty_selection') {
    return '请先选中要设置格式的文字'
  }
  if (reason === 'noop_move') {
    return '目标位置与当前位置相同'
  }
  if (reason.startsWith('syntax_boundary:')) {
    return '该输入会改变 Markdown / AutoDown 语法边界，请切回源码编辑'
  }
  return `当前操作不受受限富文本支持（${reason}），请切回源码编辑`
}

function headingPrefixInfo(lineText: string): { level: number; prefixBytes: number } | null {
  let i = 0
  let spaces = 0
  while (i < lineText.length && lineText[i] === ' ' && spaces < 3) {
    i++
    spaces++
  }
  let hashes = 0
  while (i < lineText.length && lineText[i] === '#' && hashes < 6) {
    i++
    hashes++
  }
  if (hashes === 0) return null
  if (i < lineText.length && lineText[i] !== ' ' && lineText[i] !== '\t') return null
  while (i < lineText.length && (lineText[i] === ' ' || lineText[i] === '\t')) {
    i++
  }
  return { level: hashes, prefixBytes: byteLengthOf(lineText.slice(0, i)) }
}

/** Trim optional trailing ` ^anchor` or closing ` ###` from an editable heading suffix. */
function headingEditableEnd(lineText: string, prefixEndUnit: number, lineByteStart: number): number {
  const rest = lineText.slice(prefixEndUnit)
  const anchorMatch = /[ \t]+\^[A-Za-z0-9_-]+[ \t]*$/.exec(rest)
  let trimmedRest = anchorMatch ? rest.slice(0, anchorMatch.index) : rest
  const closeHashMatch = /[ \t]+#+[ \t]*$/.exec(trimmedRest)
  if (closeHashMatch) {
    trimmedRest = trimmedRest.slice(0, closeHashMatch.index)
  }
  return lineByteStart + byteLengthOf(lineText.slice(0, prefixEndUnit)) + byteLengthOf(trimmedRest)
}

function isCoveringRange(outerStart: number, outerEnd: number, innerStart: number, innerEnd: number): boolean {
  return outerStart <= innerStart && innerEnd <= outerEnd
}

function rangesOverlap(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  if (aStart === aEnd) {
    return aStart > bStart && aStart < bEnd
  }
  if (bStart === bEnd) {
    return bStart > aStart && bStart < aEnd
  }
  return aStart < bEnd && bStart < aEnd
}

const RAW_HTML_BLOCK_RE =
  /^ {0,3}(?:<!--|<\/?(?:address|article|aside|base|basefont|blockquote|body|caption|center|col|colgroup|dd|details|dialog|dir|div|dl|dt|fieldset|figcaption|figure|footer|form|frame|frameset|h[1-6]|head|header|hr|html|iframe|legend|li|link|main|menu|menuitem|nav|noframes|ol|optgroup|option|p|param|pre|script|search|section|style|summary|table|tbody|td|tfoot|th|thead|title|tr|track|ul)(?=[\s/>]|$))/i

function isRawHtmlStart(lineText: string): boolean {
  const clean = lineText.startsWith('\uFEFF') ? lineText.slice(1) : lineText
  return RAW_HTML_BLOCK_RE.test(clean)
}

function splitInlineParts(
  source: string,
  bi: number,
  blockKind: EditableSpanBlockKind,
  headingLevel: number,
  lineNum: number,
  rangeStart: number,
  rangeEnd: number,
  allProtectedSegs: SrcSegment[],
  spans: EditableTextSpan[],
  protectedSpans: ProtectedSpan[],
  nextSpanIdx: () => number,
  nextProtId: () => string,
): LosslessBlockPart[] {
  const innerSegs = allProtectedSegs.filter(
    (s) => s.start >= rangeStart && s.end <= rangeEnd && s.end > s.start,
  )
  const parts: LosslessBlockPart[] = []
  let cursor = rangeStart

  for (const seg of innerSegs) {
    if (seg.start > cursor) {
      const sp: EditableTextSpan = {
        id: `b${bi}:s${nextSpanIdx()}`,
        blockIdx: bi,
        blockKind,
        headingLevel,
        byteStart: cursor,
        byteEnd: seg.start,
        line: lineNum,
        text: sliceBytes(source, cursor, seg.start),
      }
      spans.push(sp)
      parts.push({ type: 'editable', span: sp })
    }
    const sRaw = sliceBytes(source, seg.start, seg.end)
    const p: ProtectedSpan = {
      id: nextProtId(),
      kind: seg.kind,
      byteStart: seg.start,
      byteEnd: seg.end,
      line: lineNum,
      raw: sRaw,
      label: protectedLabelOf(seg.kind, sRaw),
    }
    protectedSpans.push(p)
    parts.push({ type: 'protected', seg: p })
    cursor = Math.max(cursor, seg.end)
  }

  if (cursor < rangeEnd || (innerSegs.length === 0 && rangeStart === rangeEnd)) {
    const sp: EditableTextSpan = {
      id: `b${bi}:s${nextSpanIdx()}`,
      blockIdx: bi,
      blockKind,
      headingLevel,
      byteStart: cursor,
      byteEnd: rangeEnd,
      line: lineNum,
      text: sliceBytes(source, cursor, rangeEnd),
    }
    spans.push(sp)
    parts.push({ type: 'editable', span: sp })
  }

  return parts
}

/** Split a single GFM table row into pipe-delimited cell ranges, respecting `\|` escapes and backtick code spans. */
function parseTableRowCells(
  source: string,
  lineStart: number,
  lineEnd: number,
  rowIdx: number,
  isHeader: boolean,
): LosslessTableCell[] | null {
  const rowText = sliceBytes(source, lineStart, lineEnd)
  if (!rowText.includes('|')) return null

  const pipeUnits: number[] = []
  let inCode = false
  let codeTicks = 0
  for (let i = 0; i < rowText.length; i++) {
    const ch = rowText[i]
    if (ch === '\\' && !inCode && i + 1 < rowText.length) {
      i++
      continue
    }
    if (ch === '`') {
      let run = 0
      while (i + run < rowText.length && rowText[i + run] === '`') run++
      if (!inCode) {
        inCode = true
        codeTicks = run
      } else if (run === codeTicks) {
        inCode = false
        codeTicks = 0
      }
      i += run - 1
      continue
    }
    if (ch === '|' && !inCode) {
      pipeUnits.push(i)
    }
  }
  if (pipeUnits.length === 0) return null

  const trimmed = rowText.trim()
  const hasLeadingPipe = trimmed.startsWith('|')
  const hasTrailingPipe = trimmed.endsWith('|') && !(trimmed.length >= 2 && trimmed[trimmed.length - 2] === '\\')

  const segBounds: Array<{ uStart: number; uEnd: number }> = []
  if (hasLeadingPipe) {
    const lastIdx = hasTrailingPipe ? pipeUnits.length - 1 : pipeUnits.length
    for (let k = 0; k < lastIdx; k++) {
      const uStart = pipeUnits[k] + 1
      const uEnd = k + 1 < pipeUnits.length ? pipeUnits[k + 1] : rowText.length
      segBounds.push({ uStart, uEnd })
    }
  } else {
    let prev = 0
    for (const pu of pipeUnits) {
      segBounds.push({ uStart: prev, uEnd: pu })
      prev = pu + 1
    }
    if (!hasTrailingPipe) {
      segBounds.push({ uStart: prev, uEnd: rowText.length })
    }
  }
  if (segBounds.length === 0) return null

  const cells: LosslessTableCell[] = []
  for (let c = 0; c < segBounds.length; c++) {
    const { uStart, uEnd } = segBounds[c]
    const rawSlice = rowText.slice(uStart, uEnd)
    const rawByteStart = lineStart + byteLengthOf(rowText.slice(0, uStart))
    const rawByteEnd = lineStart + byteLengthOf(rowText.slice(0, uEnd))
    const leadWs = /^([ \t]*)/.exec(rawSlice)?.[1] ?? ''
    const trailWs = /([ \t]*)$/.exec(rawSlice)?.[1] ?? ''
    const trimmedText = rawSlice.trim()
    let byteStart: number
    let byteEnd: number
    if (trimmedText.length > 0) {
      byteStart = rawByteStart + byteLengthOf(leadWs)
      byteEnd = rawByteEnd - byteLengthOf(trailWs)
    } else {
      const midOffset = rawSlice.length >= 1 ? 1 : 0
      byteStart = rawByteStart + midOffset
      byteEnd = byteStart
    }
    cells.push({
      rowIdx,
      colIdx: c,
      byteStart,
      byteEnd,
      rawByteStart,
      rawByteEnd,
      text: trimmedText,
      isHeader,
    })
  }
  return cells
}

const TABLE_DELIM_RE = /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$/

function parseFencedCodeBlock(
  source: string,
  blkStart: number,
  blkEnd: number,
  bomBytes: number,
  lines: LineSpan[],
): LosslessCodeBlockMeta | null {
  const blockLines = lines.filter((ln) => ln.contentEnd >= blkStart && ln.byteStart <= blkEnd)
  if (blockLines.length < 2) return null

  const first = blockLines[0]
  const last = blockLines[blockLines.length - 1]
  const firstStart = Math.max(first.byteStart, blkStart, bomBytes)
  const firstText = sliceBytes(source, firstStart, Math.min(first.contentEnd, blkEnd))
  const openMatch = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(firstText)
  if (!openMatch) return null

  const indent = openMatch[1]
  const fence = openMatch[2]
  const fenceChar = fence[0] as '`' | '~'
  const fenceLen = fence.length
  const rawInfo = openMatch[3]

  const lastStart = Math.max(last.byteStart, blkStart, bomBytes)
  const lastText = sliceBytes(source, lastStart, Math.min(last.contentEnd, blkEnd))
  const closeRe = new RegExp(`^ {0,3}${fenceChar === '`' ? '`' : '~'}{${fenceLen},}[ \\t]*$`)
  if (!closeRe.test(lastText)) return null

  const langByteStart = firstStart + byteLengthOf(indent + fence)
  const langByteEnd = Math.min(first.contentEnd, blkEnd)
  const lang = rawInfo.trim()

  const closingFenceByteStart = last.byteStart
  let bodyByteStart: number
  let bodyByteEnd: number
  let body: string

  if (blockLines.length === 2) {
    bodyByteStart = closingFenceByteStart
    bodyByteEnd = closingFenceByteStart
    body = ''
  } else {
    bodyByteStart = blockLines[1].byteStart
    bodyByteEnd = blockLines[blockLines.length - 2].contentEnd
    body = sliceBytes(source, bodyByteStart, bodyByteEnd)
  }

  return {
    fenceChar,
    fenceLen,
    indent,
    lang,
    langByteStart,
    langByteEnd,
    bodyByteStart,
    bodyByteEnd,
    closingFenceByteStart,
    body,
    hasClosingFence: true,
  }
}

/**
 * Build the lossless rich-editing model from original source bytes using PLAN-042 `parseSourceMap`.
 */
export function buildLosslessRichModel(source: string, format: DocFormat = 'ad'): LosslessRichModel {
  const doc: SrcDoc = parseSourceMap(source, format)
  const spans: EditableTextSpan[] = []
  const protectedSpans: ProtectedSpan[] = []
  const blocks: LosslessRichBlock[] = []

  if (!doc.locatable) {
    return {
      format,
      version: doc.version,
      locatable: false,
      errors: [...doc.errors],
      byteLength: doc.byteLength,
      bomBytes: doc.bomBytes,
      spans,
      protectedSpans,
      blocks,
    }
  }

  if (doc.byteLength === 0) {
    const emptySpan: EditableTextSpan = {
      id: 'b0:s0',
      blockIdx: 0,
      blockKind: 'paragraph',
      headingLevel: 0,
      byteStart: 0,
      byteEnd: 0,
      line: 1,
      text: '',
      isEmptyDocPlaceholder: true,
    }
    spans.push(emptySpan)
    blocks.push({
      id: 'blk-0',
      kind: 'paragraph',
      blockIdx: 0,
      headingLevel: 0,
      byteStart: 0,
      byteEnd: 0,
      line: 1,
      parts: [{ type: 'editable', span: emptySpan }],
    })
    return {
      format,
      version: doc.version,
      locatable: true,
      errors: [],
      byteLength: 0,
      bomBytes: 0,
      spans,
      protectedSpans,
      blocks,
    }
  }

  const lines = computeLineSpans(source)
  let protCounter = 0
  const nextProtId = () => `p:${protCounter++}`

  if (doc.bomBytes > 0) {
    protectedSpans.push({
      id: nextProtId(),
      kind: 'bom',
      byteStart: 0,
      byteEnd: doc.bomBytes,
      line: 1,
      raw: sliceBytes(source, 0, doc.bomBytes),
      label: protectedLabelOf('bom', ''),
    })
  }

  const detachedUnknowns: SrcSegment[] = doc.segments.filter((s) => s.block === -1)
  const emittedDetached = new Set<number>()

  const allProtectedSegs: SrcSegment[] = doc.segments
    .slice()
    .sort((a, b) => (a.start !== b.start ? a.start - b.start : a.end - b.end))

  const emitDetachedBefore = (byteLimit: number) => {
    for (let idx = 0; idx < detachedUnknowns.length; idx++) {
      if (emittedDetached.has(idx)) continue
      const seg = detachedUnknowns[idx]
      if (seg.start < byteLimit) {
        emittedDetached.add(idx)
        const raw = sliceBytes(source, seg.start, seg.end)
        const p: ProtectedSpan = {
          id: nextProtId(),
          kind: seg.kind,
          byteStart: seg.start,
          byteEnd: seg.end,
          line: lineNumberAtByte(source, seg.start),
          raw,
          label: protectedLabelOf(seg.kind, raw),
        }
        protectedSpans.push(p)
        blocks.push({
          id: `prot-${blocks.length}`,
          kind: 'protected',
          blockIdx: -1,
          headingLevel: 0,
          byteStart: seg.start,
          byteEnd: seg.end,
          line: p.line,
          parts: [],
          protectedSeg: p,
        })
      }
    }
  }

  const pushProtectedBlock = (bi: number, pKind: string, blkStart: number, blkEnd: number, blkLine: number) => {
    const raw = sliceBytes(source, blkStart, blkEnd)
    const p: ProtectedSpan = {
      id: nextProtId(),
      kind: pKind,
      byteStart: blkStart,
      byteEnd: blkEnd,
      line: blkLine,
      raw,
      label: protectedLabelOf(pKind, raw),
    }
    protectedSpans.push(p)
    for (const s of allProtectedSegs) {
      if (s.block === bi && (s.start > blkStart || s.end < blkEnd)) {
        const sRaw = sliceBytes(source, s.start, s.end)
        protectedSpans.push({
          id: nextProtId(),
          kind: s.kind,
          byteStart: s.start,
          byteEnd: s.end,
          line: lineNumberAtByte(source, s.start),
          raw: sRaw,
          label: protectedLabelOf(s.kind, sRaw),
        })
      }
    }
    blocks.push({
      id: `blk-${bi}`,
      kind: 'protected',
      blockIdx: bi,
      headingLevel: 0,
      byteStart: blkStart,
      byteEnd: blkEnd,
      line: blkLine,
      parts: [],
      protectedSeg: p,
    })
  }

  for (let bi = 0; bi < doc.blocks.length; bi++) {
    const blk = doc.blocks[bi]
    emitDetachedBefore(blk.start)

    const insideDetached = detachedUnknowns.some(
      (seg) =>
        isCoveringRange(seg.start, seg.end, blk.start, blk.end) ||
        (blk.start >= seg.start && blk.start < seg.end),
    )
    if (insideDetached) continue

    const blkLine = lineNumberAtByte(source, blk.start)

    // 1. Fenced code block (`code_block`, NOT mermaid/math_block/indented paragraph)
    if (blk.kind === 'code_block') {
      const meta = parseFencedCodeBlock(source, blk.start, blk.end, doc.bomBytes, lines)
      if (meta) {
        // Keep raw byte range registered in protectedSpans for PLAN-052 raw-range edit refusal parity.
        const raw = sliceBytes(source, blk.start, blk.end)
        protectedSpans.push({
          id: nextProtId(),
          kind: 'code',
          byteStart: blk.start,
          byteEnd: blk.end,
          line: blkLine,
          raw,
          label: protectedLabelOf('code', raw),
        })
        blocks.push({
          id: `blk-${bi}`,
          kind: 'code_block',
          blockIdx: bi,
          headingLevel: 0,
          byteStart: blk.start,
          byteEnd: blk.end,
          line: blkLine,
          parts: [],
          codeBlock: meta,
        })
        continue
      }
      pushProtectedBlock(bi, 'code', blk.start, blk.end, blkLine)
      continue
    }

    // 2. Thematic break (`hr`)
    if (blk.kind === 'thematic_break') {
      blocks.push({
        id: `blk-${bi}`,
        kind: 'hr',
        blockIdx: bi,
        headingLevel: 0,
        byteStart: blk.start,
        byteEnd: blk.end,
        line: blkLine,
        parts: [],
      })
      continue
    }

    // 3. Check whole-block covering `code` or `unknown` segment (indented code, math, mermaid, query, embed)
    const coveringSeg = allProtectedSegs.find(
      (s) => (s.kind === 'code' || s.kind === 'unknown') && isCoveringRange(s.start, s.end, blk.start, blk.end),
    )
    if (coveringSeg) {
      pushProtectedBlock(bi, coveringSeg.kind, blk.start, blk.end, blkLine)
      continue
    }

    // 4. List & Task List (`list`)
    if (blk.kind === 'list') {
      const blkLines = lines.filter((ln) => ln.contentEnd >= blk.start && ln.byteStart <= blk.end)
      const hasEmbeddedCode = allProtectedSegs.some(
        (s) => s.block === bi && s.kind === 'code' && blkLines.some((ln) => isCoveringRange(s.start, s.end, Math.max(ln.byteStart, blk.start), Math.min(ln.contentEnd, blk.end))),
      )
      if (!hasEmbeddedCode && blkLines.length > 0) {
        const parsedItems: LosslessListItem[] = []
        const localSpans: EditableTextSpan[] = []
        const localProts: ProtectedSpan[] = []
        let spanCounter = 0
        let allLinesValid = true

        for (let li = 0; li < blkLines.length; li++) {
          const ln = blkLines[li]
          const lStart = Math.max(ln.byteStart, blk.start, doc.bomBytes)
          const lEnd = Math.min(ln.contentEnd, blk.end)
          if (lEnd < lStart) continue
          const lineText = sliceBytes(source, lStart, lEnd)
          if (lineText.trim() === '') continue

          const m = /^([ \t]*)([-*+]|\d+[.)])([ \t]+)(.*)$/.exec(lineText)
          if (!m) {
            allLinesValid = false
            break
          }
          const indent = m[1]
          const marker = m[2]
          const afterMarkerSp = m[3]
          const rest = m[4]
          const prefixBytes = byteLengthOf(indent + marker + afterMarkerSp)

          let isTask = false
          let checked = false
          let checkboxByteStart = -1
          let checkboxByteEnd = -1
          let textStart = lStart + prefixBytes

          const tm = /^\[([ xX])\]([ \t]+)(.*)$/.exec(rest)
          if (tm) {
            isTask = true
            checked = tm[1] !== ' '
            checkboxByteStart = lStart + prefixBytes + 1
            checkboxByteEnd = checkboxByteStart + 1
            textStart = lStart + prefixBytes + 3 + byteLengthOf(tm[2])
          }

          let effectiveEnd = lEnd
          const tailSlice = sliceBytes(source, textStart, lEnd)
          const anchorMatch = /[ \t]+\^[A-Za-z0-9_-]+[ \t]*$/.exec(tailSlice)
          if (anchorMatch) {
            effectiveEnd = textStart + byteLengthOf(tailSlice.slice(0, anchorMatch.index))
          }

          const itemParts = splitInlineParts(
            source,
            bi,
            isTask ? 'task_item' : 'list_item',
            0,
            ln.index + 1,
            textStart,
            effectiveEnd,
            allProtectedSegs,
            localSpans,
            localProts,
            () => spanCounter++,
            nextProtId,
          )
          parsedItems.push({
            id: `b${bi}:item${parsedItems.length}`,
            blockId: `blk-${bi}`,
            line: ln.index + 1,
            indent,
            marker,
            isTask,
            checked,
            checkboxByteStart,
            checkboxByteEnd,
            lineByteStart: lStart,
            lineByteEnd: lEnd,
            parts: itemParts,
          })
        }

        if (allLinesValid && parsedItems.length > 0) {
          spans.push(...localSpans)
          protectedSpans.push(...localProts)
          const hasTasks = parsedItems.some((it) => it.isTask)
          const ordered = /^\d/.test(parsedItems[0].marker)
          blocks.push({
            id: `blk-${bi}`,
            kind: hasTasks ? 'task_list' : 'list',
            blockIdx: bi,
            headingLevel: 0,
            byteStart: blk.start,
            byteEnd: blk.end,
            line: blkLine,
            parts: [],
            ordered,
            items: parsedItems,
          })
          continue
        }
      }
      pushProtectedBlock(bi, blk.kind, blk.start, blk.end, blkLine)
      continue
    }

    // 5. Blockquote & GitHub/Obsidian Callout (`> [!NOTE]` ...)
    if (blk.kind === 'blockquote') {
      const blkLines = lines.filter((ln) => ln.contentEnd >= blk.start && ln.byteStart <= blk.end)
      const hasEmbeddedCode = allProtectedSegs.some(
        (s) => s.block === bi && s.kind === 'code' && blkLines.some((ln) => isCoveringRange(s.start, s.end, Math.max(ln.byteStart, blk.start), Math.min(ln.contentEnd, blk.end))),
      )
      if (!hasEmbeddedCode && blkLines.length > 0) {
        const firstLn = blkLines[0]
        const firstStart = Math.max(firstLn.byteStart, blk.start, doc.bomBytes)
        const firstEnd = Math.min(firstLn.contentEnd, blk.end)
        const firstText = sliceBytes(source, firstStart, firstEnd)
        const qFirst = /^([ \t]*>[ \t]?)(.*)$/.exec(firstText)

        if (qFirst) {
          const firstPrefixBytes = byteLengthOf(qFirst[1])
          const firstContent = qFirst[2]
          const calloutMatch = /^\[!([A-Za-z]+)\](?:([ \t]+)(.*))?$/.exec(firstContent)
          let spanCounter = 0

          if (calloutMatch) {
            const rawType = calloutMatch[1]
            const typeByteStart = firstStart + firstPrefixBytes + 2
            const typeByteEnd = typeByteStart + byteLengthOf(rawType)
            const titleText = calloutMatch[3] ?? ''
            let titleSpan: EditableTextSpan | undefined
            if (calloutMatch[2] && titleText.length > 0) {
              const tStart = typeByteEnd + 1 + byteLengthOf(calloutMatch[2])
              const tEnd = firstEnd
              titleSpan = {
                id: `b${bi}:s${spanCounter++}`,
                blockIdx: bi,
                blockKind: 'callout',
                headingLevel: 0,
                byteStart: tStart,
                byteEnd: tEnd,
                line: firstLn.index + 1,
                text: sliceBytes(source, tStart, tEnd),
              }
              spans.push(titleSpan)
            }

            const bodyLines: LosslessQuoteLine[] = []
            for (let li = 1; li < blkLines.length; li++) {
              const ln = blkLines[li]
              const lStart = Math.max(ln.byteStart, blk.start, doc.bomBytes)
              const lEnd = Math.min(ln.contentEnd, blk.end)
              const lText = sliceBytes(source, lStart, lEnd)
              const qm = /^([ \t]*>[ \t]?)(.*)$/.exec(lText)
              const prefBytes = qm ? byteLengthOf(qm[1]) : 0
              const contentStart = lStart + prefBytes
              const lineParts = splitInlineParts(
                source,
                bi,
                'callout',
                0,
                ln.index + 1,
                contentStart,
                lEnd,
                allProtectedSegs,
                spans,
                protectedSpans,
                () => spanCounter++,
                nextProtId,
              )
              bodyLines.push({
                line: ln.index + 1,
                prefixBytes: prefBytes,
                byteStart: contentStart,
                byteEnd: lEnd,
                parts: lineParts,
              })
            }

            blocks.push({
              id: `blk-${bi}`,
              kind: 'callout',
              blockIdx: bi,
              headingLevel: 0,
              byteStart: blk.start,
              byteEnd: blk.end,
              line: blkLine,
              parts: [],
              callout: {
                calloutType: rawType.toUpperCase(),
                typeByteStart,
                typeByteEnd,
                title: titleText,
                titleSpan,
                bodyLines,
              },
            })
            continue
          }

          // Plain blockquote
          const quoteLines: LosslessQuoteLine[] = []
          for (let li = 0; li < blkLines.length; li++) {
            const ln = blkLines[li]
            const lStart = Math.max(ln.byteStart, blk.start, doc.bomBytes)
            const lEnd = Math.min(ln.contentEnd, blk.end)
            const lText = sliceBytes(source, lStart, lEnd)
            const qm = /^([ \t]*>[ \t]?)(.*)$/.exec(lText)
            const prefBytes = qm ? byteLengthOf(qm[1]) : 0
            const contentStart = lStart + prefBytes
            const lineParts = splitInlineParts(
              source,
              bi,
              'blockquote',
              0,
              ln.index + 1,
              contentStart,
              lEnd,
              allProtectedSegs,
              spans,
              protectedSpans,
              () => spanCounter++,
              nextProtId,
            )
            quoteLines.push({
              line: ln.index + 1,
              prefixBytes: prefBytes,
              byteStart: contentStart,
              byteEnd: lEnd,
              parts: lineParts,
            })
          }

          blocks.push({
            id: `blk-${bi}`,
            kind: 'blockquote',
            blockIdx: bi,
            headingLevel: 0,
            byteStart: blk.start,
            byteEnd: blk.end,
            line: blkLine,
            parts: [],
            blockquote: { lines: quoteLines },
          })
          continue
        }
      }
      pushProtectedBlock(bi, blk.kind, blk.start, blk.end, blkLine)
      continue
    }

    // 6. GFM Pipe Table (`table`)
    if (blk.kind === 'table') {
      const blkLines = lines.filter((ln) => ln.contentEnd >= blk.start && ln.byteStart <= blk.end)
      if (blkLines.length >= 2) {
        const hLn = blkLines[0]
        const dLn = blkLines[1]
        const hStart = Math.max(hLn.byteStart, blk.start, doc.bomBytes)
        const hEnd = Math.min(hLn.contentEnd, blk.end)
        const dStart = Math.max(dLn.byteStart, blk.start, doc.bomBytes)
        const dEnd = Math.min(dLn.contentEnd, blk.end)
        const delimRaw = sliceBytes(source, dStart, dEnd)
        const headerCells = parseTableRowCells(source, hStart, hEnd, 0, true)

        if (headerCells && headerCells.length > 0 && TABLE_DELIM_RE.test(delimRaw)) {
          const colCount = headerCells.length
          const bodyRows: LosslessTableRow[] = []
          let tableValid = true

          for (let ri = 2; ri < blkLines.length; ri++) {
            const rLn = blkLines[ri]
            const rStart = Math.max(rLn.byteStart, blk.start, doc.bomBytes)
            const rEnd = Math.min(rLn.contentEnd, blk.end)
            const rText = sliceBytes(source, rStart, rEnd)
            if (rText.trim() === '') continue
            const cells = parseTableRowCells(source, rStart, rEnd, bodyRows.length + 1, false)
            if (!cells || cells.length !== colCount) {
              tableValid = false
              break
            }
            bodyRows.push({
              rowIdx: bodyRows.length + 1,
              line: rLn.index + 1,
              byteStart: rStart,
              byteEnd: rEnd,
              cells,
            })
          }

          if (tableValid) {
            blocks.push({
              id: `blk-${bi}`,
              kind: 'table',
              blockIdx: bi,
              headingLevel: 0,
              byteStart: blk.start,
              byteEnd: blk.end,
              line: blkLine,
              parts: [],
              table: {
                colCount,
                headerRow: {
                  rowIdx: 0,
                  line: hLn.index + 1,
                  byteStart: hStart,
                  byteEnd: hEnd,
                  cells: headerCells,
                },
                delimiterRow: {
                  line: dLn.index + 1,
                  byteStart: dStart,
                  byteEnd: dEnd,
                  raw: delimRaw,
                },
                bodyRows,
              },
            })
            continue
          }
        }
      }
      pushProtectedBlock(bi, blk.kind, blk.start, blk.end, blkLine)
      continue
    }

    // 7. Unsupported block kinds remain safely protected
    if (blk.kind !== 'heading' && blk.kind !== 'paragraph') {
      pushProtectedBlock(bi, blk.kind, blk.start, blk.end, blkLine)
      continue
    }

    // 8. Ordinary heading block
    if (blk.kind === 'heading') {
      const contentOrigin = Math.max(blk.start, doc.bomBytes)
      const headingRaw = sliceBytes(source, contentOrigin, blk.end)
      if (headingRaw.includes('\n') || headingRaw.includes('\r')) {
        const p: ProtectedSpan = {
          id: nextProtId(),
          kind: 'heading_multiline',
          byteStart: blk.start,
          byteEnd: blk.end,
          line: blkLine,
          raw: sliceBytes(source, blk.start, blk.end),
          label: '多行 / Setext 标题',
        }
        protectedSpans.push(p)
        blocks.push({
          id: `blk-${bi}`,
          kind: 'protected',
          blockIdx: bi,
          headingLevel: 0,
          byteStart: blk.start,
          byteEnd: blk.end,
          line: blkLine,
          parts: [],
          protectedSeg: p,
        })
        continue
      }

      const pref = headingPrefixInfo(headingRaw)
      if (!pref) {
        const p: ProtectedSpan = {
          id: nextProtId(),
          kind: 'heading_setext',
          byteStart: blk.start,
          byteEnd: blk.end,
          line: blkLine,
          raw: headingRaw,
          label: 'Setext 标题',
        }
        protectedSpans.push(p)
        blocks.push({
          id: `blk-${bi}`,
          kind: 'protected',
          blockIdx: bi,
          headingLevel: 0,
          byteStart: blk.start,
          byteEnd: blk.end,
          line: blkLine,
          parts: [],
          protectedSeg: p,
        })
        continue
      }

      const prefixUnitLen = unitOffsetOfByte(headingRaw, pref.prefixBytes)
      const editStart = contentOrigin + pref.prefixBytes
      const editEnd = headingEditableEnd(headingRaw, prefixUnitLen >= 0 ? prefixUnitLen : 0, contentOrigin)

      let spanIdx = 0
      const parts = splitInlineParts(
        source,
        bi,
        'heading',
        pref.level,
        blkLine,
        editStart,
        editEnd,
        allProtectedSegs,
        spans,
        protectedSpans,
        () => spanIdx++,
        nextProtId,
      )

      blocks.push({
        id: `blk-${bi}`,
        kind: 'heading',
        blockIdx: bi,
        headingLevel: pref.level,
        byteStart: blk.start,
        byteEnd: blk.end,
        line: blkLine,
        parts,
      })
      continue
    }

    // 9. Raw HTML blocks parsed as paragraph -> keep safely protected
    const firstParaStart = Math.max(blk.start, doc.bomBytes)
    const firstParaRaw = sliceBytes(source, firstParaStart, blk.end)
    const firstParaLine = firstParaRaw.split(/\r?\n/, 1)[0] ?? ''
    if (isRawHtmlStart(firstParaLine)) {
      pushProtectedBlock(bi, 'raw_html', blk.start, blk.end, blkLine)
      continue
    }

    // 10. Ordinary paragraph block
    const parts: LosslessBlockPart[] = []
    let spanIdx = 0
    for (const ln of lines) {
      if (ln.contentEnd < blk.start) continue
      if (ln.byteStart > blk.end) break
      const lineStart = Math.max(ln.byteStart, blk.start, doc.bomBytes)
      const lineEnd = Math.min(ln.contentEnd, blk.end)
      if (lineEnd < lineStart) continue

      const lineNum = ln.index + 1
      const lineCovered = allProtectedSegs.find(
        (s) => (s.kind === 'unknown' || s.kind === 'code') && isCoveringRange(s.start, s.end, lineStart, lineEnd),
      )
      if (lineCovered) {
        const sRaw = sliceBytes(source, lineCovered.start, lineCovered.end)
        const p: ProtectedSpan = {
          id: nextProtId(),
          kind: lineCovered.kind,
          byteStart: lineCovered.start,
          byteEnd: lineCovered.end,
          line: lineNum,
          raw: sRaw,
          label: protectedLabelOf(lineCovered.kind, sRaw),
        }
        protectedSpans.push(p)
        parts.push({ type: 'protected', seg: p })
        continue
      }

      let effectiveEnd = lineEnd
      if (ln.contentEnd === blk.end) {
        const lineSlice = sliceBytes(source, lineStart, lineEnd)
        const anchorMatch = /[ \t]+\^[A-Za-z0-9_-]+[ \t]*$/.exec(lineSlice)
        if (anchorMatch) {
          effectiveEnd = lineStart + byteLengthOf(lineSlice.slice(0, anchorMatch.index))
        }
      }

      const lineParts = splitInlineParts(
        source,
        bi,
        'paragraph',
        0,
        lineNum,
        lineStart,
        effectiveEnd,
        allProtectedSegs,
        spans,
        protectedSpans,
        () => spanIdx++,
        nextProtId,
      )
      parts.push(...lineParts)
    }

    const hasEditable = parts.some((p) => p.type === 'editable')
    if (!hasEditable) {
      const firstProt = parts.find((p): p is { type: 'protected'; seg: ProtectedSpan } => p.type === 'protected')
      const fallbackProt: ProtectedSpan = firstProt?.seg ?? {
        id: nextProtId(),
        kind: 'unknown',
        byteStart: blk.start,
        byteEnd: blk.end,
        line: blkLine,
        raw: sliceBytes(source, blk.start, blk.end),
        label: '受保护段落',
      }
      blocks.push({
        id: `blk-${bi}`,
        kind: 'protected',
        blockIdx: bi,
        headingLevel: 0,
        byteStart: blk.start,
        byteEnd: blk.end,
        line: blkLine,
        parts: [],
        protectedSeg: fallbackProt,
      })
    } else {
      blocks.push({
        id: `blk-${bi}`,
        kind: 'paragraph',
        blockIdx: bi,
        headingLevel: 0,
        byteStart: blk.start,
        byteEnd: blk.end,
        line: blkLine,
        parts,
      })
    }
  }

  emitDetachedBefore(doc.byteLength + 1)

  const coveredRanges = blocks.map((b) => ({ start: b.byteStart, end: b.byteEnd }))
  for (const ln of lines) {
    const ls = Math.max(ln.byteStart, doc.bomBytes)
    const le = ln.contentEnd
    if (le <= ls) continue
    const slice = sliceBytes(source, ls, le)
    if (slice.trim() === '') continue
    const alreadyCovered = coveredRanges.some(
      (r) => rangesOverlap(ls, le, r.start, r.end) || isCoveringRange(r.start, r.end, ls, le),
    )
    if (!alreadyCovered) {
      const p: ProtectedSpan = {
        id: nextProtId(),
        kind: 'unknown',
        byteStart: ls,
        byteEnd: le,
        line: ln.index + 1,
        raw: slice,
        label: protectedLabelOf('unknown', slice),
      }
      protectedSpans.push(p)
      blocks.push({
        id: `prot-uncovered-${ln.index}`,
        kind: 'protected',
        blockIdx: -1,
        headingLevel: 0,
        byteStart: ls,
        byteEnd: le,
        line: ln.index + 1,
        parts: [],
        protectedSeg: p,
      })
    }
  }
  blocks.sort((a, b) => (a.byteStart !== b.byteStart ? a.byteStart - b.byteStart : a.byteEnd - b.byteEnd))

  return {
    format,
    version: doc.version,
    locatable: true,
    errors: [],
    byteLength: doc.byteLength,
    bomBytes: doc.bomBytes,
    spans,
    protectedSpans,
    blocks,
  }
}

/** Check whether `insertText` or the resulting line would break syntax boundaries. */
function checkSyntaxBoundary(
  span: EditableTextSpan,
  source: string,
  localStart: number,
  localEnd: number,
  insertText: string,
): string | null {
  if (insertText.includes('\n') || insertText.includes('\r')) {
    return 'syntax_boundary:newline'
  }
  if (insertText.includes('[[') || insertText.includes(']]')) {
    return 'syntax_boundary:wikilink'
  }
  if (insertText.includes('`')) {
    return 'syntax_boundary:code'
  }
  if (insertText.includes('\\')) {
    return 'syntax_boundary:escape'
  }
  if (insertText.includes('![') || insertText.includes('](') || insertText.includes('[') || insertText.includes(']')) {
    return 'syntax_boundary:bracket'
  }
  if (/\$[A-Za-z_][A-Za-z0-9_]*\(/.test(insertText)) {
    return 'syntax_boundary:extension'
  }

  const lines = computeLineSpans(source)
  const ln = lines[span.line - 1]
  const lineStart = ln ? ln.byteStart : span.byteStart
  const lineEnd = ln ? ln.contentEnd : span.byteEnd
  const absStart = span.byteStart + localStart
  const absEnd = span.byteStart + localEnd
  const beforeOnLine = sliceBytes(source, lineStart, absStart)
  const afterOnLine = sliceBytes(source, absEnd, lineEnd)
  const nextLine = beforeOnLine + insertText + afterOnLine

  if (span.blockKind === 'heading') {
    if (localStart === 0 && insertText.startsWith('#')) {
      return 'syntax_boundary:heading_marker'
    }
    if (/[ \t]+\^[A-Za-z0-9_-]+[ \t]*$/.test(nextLine)) {
      return 'syntax_boundary:anchor'
    }
    return null
  }

  if (
    span.blockKind === 'list_item' ||
    span.blockKind === 'task_item' ||
    span.blockKind === 'blockquote' ||
    span.blockKind === 'callout'
  ) {
    if (/[ \t]+\^[A-Za-z0-9_-]+[ \t]*$/.test(nextLine)) {
      return 'syntax_boundary:anchor'
    }
    return null
  }

  // Paragraph / empty-doc line-start block-marker guards.
  const stripped = nextLine.startsWith('\uFEFF') ? nextLine.slice(1) : nextLine
  if (/^(?: {4}|\t)/.test(stripped)) {
    return 'syntax_boundary:indented_code'
  }
  const lead = stripped.replace(/^ {0,3}/, '')
  if (/^#{1,6}(?:[ \t]|$)/.test(lead)) {
    return 'syntax_boundary:heading_marker'
  }
  if (/^(?:```|~~~)/.test(lead)) {
    return 'syntax_boundary:fence'
  }
  if (/^(?:---+|___+|\*\*\*+)[ \t]*$/.test(lead)) {
    return 'syntax_boundary:thematic_break'
  }
  if (/^>/.test(lead)) {
    return 'syntax_boundary:blockquote'
  }
  if (/^(?:[-*+][ \t]|\d+[.)][ \t])/.test(lead)) {
    return 'syntax_boundary:list_marker'
  }
  if (/^\|/.test(lead)) {
    return 'syntax_boundary:table'
  }
  if (/^\$[A-Z][A-Za-z0-9_]*\(/.test(lead)) {
    return 'syntax_boundary:extension'
  }
  if (/^:::[a-zA-Z]/.test(lead)) {
    return 'syntax_boundary:container'
  }
  if (/[ \t]+\^[A-Za-z0-9_-]+[ \t]*$/.test(stripped)) {
    return 'syntax_boundary:anchor'
  }

  return null
}

function makeRefusal(
  source: string,
  version: string,
  reason: string,
  fallbackByteStart: number,
  fallbackByteEnd: number,
  pendingText: string,
  kindLabel?: string,
): LosslessRichEditResult {
  const safeStart = Math.max(0, Math.min(fallbackByteStart, byteLengthOf(source)))
  const safeEnd = Math.max(safeStart, Math.min(fallbackByteEnd, byteLengthOf(source)))
  return {
    ok: false,
    reason,
    message: reasonMessageOf(reason, kindLabel),
    text: source,
    version,
    patch: null,
    inverse: null,
    unitStart: -1,
    unitEnd: -1,
    before: '',
    fallbackByteStart: safeStart,
    fallbackByteEnd: safeEnd,
    fallbackLine: lineNumberAtByte(source, safeStart),
    pendingText,
  }
}

/**
 * Shared atomic single-patch commit helper for PLAN-059 block operations.
 * Guarantees version match, BOM safety, UTF-8 char-boundary safety, exact roundtrip undo,
 * and post-patch parseability without ever serializing the document.
 */
function commitAtomicBlockPatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  byteStart: number,
  byteEnd: number,
  replacement: string,
  verifyNext?: (nextDoc: SrcDoc) => boolean,
): LosslessRichEditResult {
  const prevDoc = parseSourceMap(source, format)
  const currentVersion = prevDoc.version

  if (expectedVersion !== currentVersion) {
    return makeRefusal(source, currentVersion, 'stale_version', byteStart, byteEnd, replacement)
  }
  if (!prevDoc.locatable) {
    return makeRefusal(source, currentVersion, 'unlocatable', byteStart, byteEnd, replacement)
  }
  if (
    !Number.isInteger(byteStart) ||
    !Number.isInteger(byteEnd) ||
    byteStart < 0 ||
    byteEnd < byteStart ||
    byteEnd > prevDoc.byteLength
  ) {
    return makeRefusal(source, currentVersion, 'out_of_range', Math.max(0, byteStart), Math.max(0, byteEnd), replacement)
  }
  if (prevDoc.bomBytes > 0 && byteStart < prevDoc.bomBytes) {
    return makeRefusal(source, currentVersion, 'bom_range', 0, prevDoc.bomBytes, replacement, 'UTF-8 BOM')
  }
  if (!isByteBoundary(source, byteStart) || !isByteBoundary(source, byteEnd)) {
    return makeRefusal(source, currentVersion, 'cut_codepoint', byteStart, byteEnd, replacement)
  }

  const patch = new SrcPatch(byteStart, byteEnd, replacement)
  const applied = applySourcePatches(source, expectedVersion, [patch])
  if (!applied.ok) {
    return makeRefusal(source, currentVersion, applied.reason || 'patch_rejected', byteStart, byteEnd, replacement)
  }

  const inv = invertPatches(applied.applied)
  const roundtrip = applySourcePatches(applied.text, applied.version, inv)
  if (!roundtrip.ok || roundtrip.text !== source) {
    return makeRefusal(source, currentVersion, 'invert_mismatch', byteStart, byteEnd, replacement)
  }

  const nextDoc = parseSourceMap(applied.text, format)
  if (!nextDoc.locatable) {
    return makeRefusal(source, currentVersion, 'syntax_boundary:unlocatable_after_patch', byteStart, byteEnd, replacement)
  }
  if (verifyNext && !verifyNext(nextDoc)) {
    return makeRefusal(source, currentVersion, 'syntax_boundary:structure_changed', byteStart, byteEnd, replacement)
  }

  const uStart = unitOffsetOfByte(source, byteStart)
  const uEnd = unitOffsetOfByte(source, byteEnd)
  const before = sliceBytes(source, byteStart, byteEnd)

  return {
    ok: true,
    reason: '',
    message: '',
    text: applied.text,
    version: applied.version,
    patch,
    inverse: inv[0] ?? null,
    unitStart: uStart,
    unitEnd: uEnd,
    before,
    fallbackByteStart: byteStart,
    fallbackByteEnd: byteEnd,
    fallbackLine: lineNumberAtByte(source, byteStart),
    pendingText: '',
  }
}

/**
 * Verify post-patch structural preservation for inline plain-text edits:
 * - No blocks split/merged/changed kind
 * - No protected segments created, destroyed, or retargeted
 * - `invertPatches` restores original source byte-for-byte
 */
function verifyPostPatchInvariants(
  source: string,
  format: DocFormat,
  prevDoc: SrcDoc,
  nextText: string,
  nextVersion: string,
  applied: ReturnType<typeof applySourcePatches>['applied'],
  wasEmptyDoc: boolean,
): boolean {
  const inv = invertPatches(applied)
  const roundtrip = applySourcePatches(nextText, nextVersion, inv)
  if (!roundtrip.ok || roundtrip.text !== source) return false

  const nextDoc = parseSourceMap(nextText, format)
  if (!nextDoc.locatable) return false

  if (wasEmptyDoc) {
    if (nextText.length === 0) return nextDoc.blocks.length === 0 && nextDoc.segments.length === 0
    return (
      nextDoc.segments.length === 0 &&
      nextDoc.blocks.length === 1 &&
      nextDoc.blocks[0].kind === 'paragraph'
    )
  }

  if (nextDoc.blocks.length !== prevDoc.blocks.length) return false
  for (let i = 0; i < prevDoc.blocks.length; i++) {
    if (nextDoc.blocks[i].kind !== prevDoc.blocks[i].kind) return false
  }
  if (nextDoc.segments.length !== prevDoc.segments.length) return false
  for (let i = 0; i < prevDoc.segments.length; i++) {
    if (nextDoc.segments[i].kind !== prevDoc.segments[i].kind) return false
    if (nextDoc.segments[i].target !== prevDoc.segments[i].target) return false
  }
  return true
}

/**
 * Apply a single versioned lossless rich-text edit inside an identified `EditableTextSpan`.
 * Uses PLAN-042 `applySourcePatches` & `invertPatches` — never re-serializes the document.
 */
export function applyLosslessRichEdit(
  source: string,
  format: DocFormat,
  baseVersion: string,
  spanId: string,
  localStart: number,
  localEnd: number,
  insertText: string,
): LosslessRichEditResult {
  const prevDoc = parseSourceMap(source, format)
  const currentVersion = prevDoc.version

  if (baseVersion !== currentVersion) {
    return makeRefusal(source, currentVersion, 'stale_version', 0, 0, insertText)
  }
  if (!prevDoc.locatable) {
    return makeRefusal(source, currentVersion, 'unlocatable', 0, 0, insertText)
  }

  const model = buildLosslessRichModel(source, format)
  const span = model.spans.find((s) => s.id === spanId)
  if (!span) {
    const prot = model.protectedSpans.find((p) => p.id === spanId)
    if (prot) {
      return makeRefusal(
        source,
        currentVersion,
        `protected_syntax:${prot.kind}`,
        prot.byteStart,
        prot.byteEnd,
        insertText,
        prot.label,
      )
    }
    return makeRefusal(source, currentVersion, 'invalid_span', 0, 0, insertText)
  }

  const spanBytes = span.byteEnd - span.byteStart
  if (
    !Number.isInteger(localStart) ||
    !Number.isInteger(localEnd) ||
    localStart < 0 ||
    localEnd < localStart ||
    localEnd > spanBytes
  ) {
    return makeRefusal(source, currentVersion, 'out_of_range', span.byteStart, span.byteEnd, insertText)
  }

  const absStart = span.byteStart + localStart
  const absEnd = span.byteStart + localEnd

  if (prevDoc.bomBytes > 0 && absStart < prevDoc.bomBytes) {
    return makeRefusal(source, currentVersion, 'bom_range', 0, prevDoc.bomBytes, insertText, 'UTF-8 BOM')
  }

  if (!isByteBoundary(source, absStart) || !isByteBoundary(source, absEnd)) {
    return makeRefusal(source, currentVersion, 'cut_codepoint', span.byteStart, span.byteEnd, insertText)
  }

  const boundaryErr = checkSyntaxBoundary(span, source, localStart, localEnd, insertText)
  if (boundaryErr) {
    return makeRefusal(source, currentVersion, boundaryErr, absStart, absEnd, insertText)
  }

  const patch = new SrcPatch(absStart, absEnd, insertText)
  const applied = applySourcePatches(source, baseVersion, [patch])
  if (!applied.ok) {
    return makeRefusal(source, currentVersion, applied.reason || 'patch_rejected', absStart, absEnd, insertText)
  }

  const invariantOk = verifyPostPatchInvariants(
    source,
    format,
    prevDoc,
    applied.text,
    applied.version,
    applied.applied,
    Boolean(span.isEmptyDocPlaceholder),
  )
  if (!invariantOk) {
    return makeRefusal(source, currentVersion, 'syntax_boundary:structure_changed', absStart, absEnd, insertText)
  }

  const inv = invertPatches(applied.applied)
  const uStart = unitOffsetOfByte(source, absStart)
  const uEnd = unitOffsetOfByte(source, absEnd)
  const before = sliceBytes(source, absStart, absEnd)

  return {
    ok: true,
    reason: '',
    message: '',
    text: applied.text,
    version: applied.version,
    patch,
    inverse: inv[0] ?? null,
    unitStart: uStart,
    unitEnd: uEnd,
    before,
    fallbackByteStart: absStart,
    fallbackByteEnd: absEnd,
    fallbackLine: lineNumberAtByte(source, absStart),
    pendingText: '',
  }
}

/**
 * Apply a lossless rich-text edit specified by raw UTF-8 byte range `[byteStart, byteEnd)`.
 * Resolves to the containing editable span or refuses with exact protected/cross-node/boundary reason.
 */
export function applyLosslessRichRangeEdit(
  source: string,
  format: DocFormat,
  baseVersion: string,
  byteStart: number,
  byteEnd: number,
  insertText: string,
): LosslessRichEditResult {
  const prevDoc = parseSourceMap(source, format)
  const currentVersion = prevDoc.version

  if (baseVersion !== currentVersion) {
    return makeRefusal(source, currentVersion, 'stale_version', byteStart, byteEnd, insertText)
  }
  if (!prevDoc.locatable) {
    return makeRefusal(source, currentVersion, 'unlocatable', byteStart, byteEnd, insertText)
  }
  if (
    !Number.isInteger(byteStart) ||
    !Number.isInteger(byteEnd) ||
    byteStart < 0 ||
    byteEnd < byteStart ||
    byteEnd > prevDoc.byteLength
  ) {
    return makeRefusal(source, currentVersion, 'out_of_range', Math.max(0, byteStart), Math.max(0, byteEnd), insertText)
  }
  if (prevDoc.bomBytes > 0 && byteStart < prevDoc.bomBytes) {
    return makeRefusal(source, currentVersion, 'bom_range', 0, prevDoc.bomBytes, insertText, 'UTF-8 BOM')
  }
  if (!isByteBoundary(source, byteStart) || !isByteBoundary(source, byteEnd)) {
    return makeRefusal(source, currentVersion, 'cut_codepoint', byteStart, byteEnd, insertText)
  }

  const model = buildLosslessRichModel(source, format)

  const exactSpan = model.spans.find((s) => byteStart >= s.byteStart && byteEnd <= s.byteEnd)
  if (exactSpan) {
    return applyLosslessRichEdit(
      source,
      format,
      baseVersion,
      exactSpan.id,
      byteStart - exactSpan.byteStart,
      byteEnd - exactSpan.byteStart,
      insertText,
    )
  }

  const touchedSpans = model.spans.filter((s) => rangesOverlap(byteStart, byteEnd, s.byteStart, s.byteEnd))
  if (touchedSpans.length >= 2) {
    const distinctBlocks = new Set(touchedSpans.map((s) => s.blockIdx))
    const reason = distinctBlocks.size > 1 ? 'cross_block' : 'cross_node'
    return makeRefusal(source, currentVersion, reason, byteStart, byteEnd, insertText)
  }

  const matchingProt = model.protectedSpans
    .filter(
      (p) =>
        rangesOverlap(byteStart, byteEnd, p.byteStart, p.byteEnd) ||
        (byteStart === byteEnd && byteStart >= p.byteStart && byteStart <= p.byteEnd),
    )
    .sort((a, b) => a.byteEnd - a.byteStart - (b.byteEnd - b.byteStart))[0]

  if (matchingProt) {
    if (
      touchedSpans.length === 1 &&
      byteEnd > byteStart &&
      (byteStart < matchingProt.byteStart || byteEnd > matchingProt.byteEnd)
    ) {
      return makeRefusal(source, currentVersion, 'cross_node', byteStart, byteEnd, insertText)
    }
    return makeRefusal(
      source,
      currentVersion,
      `protected_syntax:${matchingProt.kind}`,
      matchingProt.byteStart,
      matchingProt.byteEnd,
      insertText,
      matchingProt.label,
    )
  }

  const slice = sliceBytes(source, byteStart, byteEnd)
  if (slice.includes('\n') || slice.includes('\r')) {
    return makeRefusal(source, currentVersion, 'cross_block', byteStart, byteEnd, insertText)
  }
  return makeRefusal(source, currentVersion, 'protected_syntax:syntax_prefix', byteStart, byteEnd, insertText, '语法前缀')
}

// ---------------------------------------------------------------------------
// PLAN-059: Block-Level Lossless Patch Generators
// ---------------------------------------------------------------------------

function effectiveBlockStart(blk: LosslessRichBlock, bomBytes: number): number {
  return Math.max(blk.byteStart, bomBytes)
}

function eolLengthAt(source: string, byteOffset: number, totalBytes: number): number {
  if (byteOffset >= totalBytes) return 0
  if (byteOffset + 2 <= totalBytes && sliceBytes(source, byteOffset, byteOffset + 2) === '\r\n') {
    return 2
  }
  if (byteOffset + 1 <= totalBytes && sliceBytes(source, byteOffset, byteOffset + 1) === '\n') {
    return 1
  }
  return 0
}

function blockTemplateFor(kind: BlockInsertKind, eol: '\r\n' | '\n'): string {
  switch (kind) {
    case 'paragraph':
      return '新段落'
    case 'h1':
      return '# 标题 1'
    case 'h2':
      return '## 标题 2'
    case 'h3':
      return '### 标题 3'
    case 'task':
      return '- [ ] 待办事项'
    case 'bullet':
      return '- 列表项'
    case 'ordered':
      return '1. 列表项'
    case 'quote':
      return '> 引用内容'
    case 'callout':
      return `> [!NOTE]${eol}> 提示内容`
    case 'code':
      return `\`\`\`ts${eol}// code${eol}\`\`\``
    case 'table':
      return `| 列 1 | 列 2 |${eol}| --- | --- |${eol}| 内容 | 内容 |`
    case 'hr':
      return '---'
  }
}

function buildInsertAfterRange(
  source: string,
  model: LosslessRichModel,
  afterBlock: LosslessRichBlock | null,
  rawBlockContent: string,
): { byteStart: number; byteEnd: number; replacement: string } {
  const eol = detectDocumentEol(source)
  const total = model.byteLength

  if (!afterBlock) {
    if (total === 0) {
      return { byteStart: 0, byteEnd: 0, replacement: rawBlockContent }
    }
    // Keep YAML frontmatter pinned at top of document if present.
    const first = model.blocks[0]
    if (
      first &&
      first.kind === 'protected' &&
      isYamlFrontmatterRaw(first.protectedSeg?.raw ?? '') &&
      first.byteStart <= model.bomBytes
    ) {
      return buildInsertAfterRange(source, model, first, rawBlockContent)
    }
    const at = model.bomBytes
    return { byteStart: at, byteEnd: at, replacement: `${rawBlockContent}${eol}${eol}` }
  }

  const end = afterBlock.byteEnd
  // Detached YAML frontmatter already ends with its own trailing newline.
  if (
    afterBlock.kind === 'protected' &&
    isYamlFrontmatterRaw(afterBlock.protectedSeg?.raw ?? '') &&
    sliceBytes(source, afterBlock.byteStart, end).endsWith('\n')
  ) {
    const nextBlank = eolLengthAt(source, end, total)
    if (end >= total) {
      return { byteStart: end, byteEnd: end, replacement: `${eol}${rawBlockContent}${eol}` }
    }
    if (nextBlank > 0) {
      return { byteStart: end, byteEnd: end, replacement: `${eol}${rawBlockContent}${eol}` }
    }
    return { byteStart: end, byteEnd: end, replacement: `${eol}${rawBlockContent}${eol}${eol}` }
  }

  const eolLen = eolLengthAt(source, end, total)
  if (eolLen === 0) {
    // Block is at EOF with no trailing newline.
    return { byteStart: end, byteEnd: end, replacement: `${eol}${eol}${rawBlockContent}` }
  }

  const afterLine = end + eolLen
  if (afterLine >= total) {
    return { byteStart: afterLine, byteEnd: afterLine, replacement: `${eol}${rawBlockContent}${eol}` }
  }
  const nextBlankLen = eolLengthAt(source, afterLine, total)
  if (nextBlankLen > 0) {
    return { byteStart: afterLine, byteEnd: afterLine, replacement: `${eol}${rawBlockContent}${eol}` }
  }
  return { byteStart: afterLine, byteEnd: afterLine, replacement: `${eol}${rawBlockContent}${eol}${eol}` }
}

/**
 * Toggle a single task list item checkbox (`[ ]` <-> `[x]`) with an exact 1-byte `SrcPatch`.
 */
export function toggleTaskItemPatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  itemId: string,
): LosslessRichEditResult {
  const model = buildLosslessRichModel(source, format)
  if (expectedVersion !== model.version) {
    return makeRefusal(source, model.version, 'stale_version', 0, 0, '')
  }
  if (!model.locatable) {
    return makeRefusal(source, model.version, 'unlocatable', 0, 0, '')
  }

  let target: LosslessListItem | undefined
  for (const blk of model.blocks) {
    if ((blk.kind === 'task_list' || blk.kind === 'list') && blk.items) {
      const found = blk.items.find((it) => it.id === itemId)
      if (found) {
        target = found
        break
      }
    }
  }

  if (!target || !target.isTask || target.checkboxByteStart < 0 || target.checkboxByteEnd !== target.checkboxByteStart + 1) {
    return makeRefusal(source, model.version, 'invalid_task_item', 0, 0, '')
  }

  const cur = sliceBytes(source, target.checkboxByteStart, target.checkboxByteEnd)
  const next = cur === 'x' || cur === 'X' ? ' ' : 'x'
  return commitAtomicBlockPatch(source, format, expectedVersion, target.checkboxByteStart, target.checkboxByteEnd, next)
}

/**
 * Insert a new peer list/task item immediately after `itemId`, preserving indentation, marker style, and EOL.
 */
export function insertListItemAfterPatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  itemId: string,
  initialText = '新项',
): LosslessRichEditResult {
  const model = buildLosslessRichModel(source, format)
  if (expectedVersion !== model.version) {
    return makeRefusal(source, model.version, 'stale_version', 0, 0, '')
  }
  if (!model.locatable) {
    return makeRefusal(source, model.version, 'unlocatable', 0, 0, '')
  }

  let target: LosslessListItem | undefined
  for (const blk of model.blocks) {
    if ((blk.kind === 'task_list' || blk.kind === 'list') && blk.items) {
      const found = blk.items.find((it) => it.id === itemId)
      if (found) {
        target = found
        break
      }
    }
  }
  if (!target) {
    return makeRefusal(source, model.version, 'invalid_task_item', 0, 0, '')
  }

  const eol = detectDocumentEol(source)
  let nextMarker = target.marker
  const ordMatch = /^(\d+)([.)])$/.exec(target.marker)
  if (ordMatch) {
    nextMarker = `${Number(ordMatch[1]) + 1}${ordMatch[2]}`
  }
  const cleanText = initialText.replace(/[\r\n]/g, ' ')
  const prefix = target.isTask ? `${target.indent}${nextMarker} [ ] ` : `${target.indent}${nextMarker} `
  const replacement = `${eol}${prefix}${cleanText}`
  return commitAtomicBlockPatch(source, format, expectedVersion, target.lineByteEnd, target.lineByteEnd, replacement)
}

/**
 * Insert a new block after `afterBlockId` (or at document start if `afterBlockId === ''`),
 * respecting the document's CRLF/LF convention and leaving all existing blocks byte-for-byte intact.
 */
export function insertBlockAfterPatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  afterBlockId: string,
  blockKind: BlockInsertKind,
): LosslessRichEditResult {
  const model = buildLosslessRichModel(source, format)
  if (expectedVersion !== model.version) {
    return makeRefusal(source, model.version, 'stale_version', 0, 0, '')
  }
  if (!model.locatable) {
    return makeRefusal(source, model.version, 'unlocatable', 0, 0, '')
  }

  let afterBlock: LosslessRichBlock | null = null
  if (afterBlockId !== '') {
    const found = model.blocks.find((b) => b.id === afterBlockId)
    if (!found) {
      return makeRefusal(source, model.version, 'invalid_block', 0, 0, '')
    }
    afterBlock = found
  }

  const eol = detectDocumentEol(source)
  const template = blockTemplateFor(blockKind, eol)
  const { byteStart, byteEnd, replacement } = buildInsertAfterRange(source, model, afterBlock, template)
  return commitAtomicBlockPatch(source, format, expectedVersion, byteStart, byteEnd, replacement)
}

/**
 * Delete a non-protected block cleanly along with its separating newline,
 * never touching YAML frontmatter, BOM, or any other block.
 */
export function deleteBlockPatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  blockId: string,
): LosslessRichEditResult {
  const model = buildLosslessRichModel(source, format)
  if (expectedVersion !== model.version) {
    return makeRefusal(source, model.version, 'stale_version', 0, 0, '')
  }
  if (!model.locatable) {
    return makeRefusal(source, model.version, 'unlocatable', 0, 0, '')
  }

  const idx = model.blocks.findIndex((b) => b.id === blockId)
  if (idx === -1) {
    return makeRefusal(source, model.version, 'invalid_block', 0, 0, '')
  }
  const blk = model.blocks[idx]
  if (blk.kind === 'protected') {
    const pKind = blk.protectedSeg?.kind ?? 'protected'
    return makeRefusal(
      source,
      model.version,
      `protected_syntax:${pKind}`,
      blk.byteStart,
      blk.byteEnd,
      '',
      blk.protectedSeg?.label,
    )
  }

  const total = model.byteLength
  let delStart = effectiveBlockStart(blk, model.bomBytes)
  let delEnd = blk.byteEnd

  // Consume block's own trailing EOL plus at most one blank separator line after it.
  const eol1 = eolLengthAt(source, delEnd, total)
  if (eol1 > 0) {
    delEnd += eol1
    const eol2 = eolLengthAt(source, delEnd, total)
    if (eol2 > 0) {
      delEnd += eol2
    }
  }

  // If deleting the final block in the document, also clean up one preceding separating blank line
  // without ever encroaching on the previous block's own bytes or BOM.
  if (delEnd >= total && idx > 0) {
    const prev = model.blocks[idx - 1]
    const prevHardFloor = Math.max(prev.byteEnd, model.bomBytes)
    const gap = sliceBytes(source, prevHardFloor, delStart)
    if (gap.startsWith('\r\n\r\n')) {
      delStart = prevHardFloor + 2
    } else if (gap.startsWith('\n\n')) {
      delStart = prevHardFloor + 1
    } else if (
      prev.kind === 'protected' &&
      isYamlFrontmatterRaw(prev.protectedSeg?.raw ?? '') &&
      sliceBytes(source, prev.byteStart, prev.byteEnd).endsWith('\n')
    ) {
      // YAML frontmatter already ends with its own EOL; remove blank lines between YAML and deleted last block.
      delStart = prevHardFloor
    }
  }

  return commitAtomicBlockPatch(source, format, expectedVersion, delStart, delEnd, '')
}

/**
 * Duplicate a non-protected block by cloning its exact raw UTF-8 bytes immediately after itself.
 */
export function duplicateBlockPatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  blockId: string,
): LosslessRichEditResult {
  const model = buildLosslessRichModel(source, format)
  if (expectedVersion !== model.version) {
    return makeRefusal(source, model.version, 'stale_version', 0, 0, '')
  }
  if (!model.locatable) {
    return makeRefusal(source, model.version, 'unlocatable', 0, 0, '')
  }

  const blk = model.blocks.find((b) => b.id === blockId)
  if (!blk) {
    return makeRefusal(source, model.version, 'invalid_block', 0, 0, '')
  }
  if (blk.kind === 'protected') {
    const pKind = blk.protectedSeg?.kind ?? 'protected'
    return makeRefusal(
      source,
      model.version,
      `protected_syntax:${pKind}`,
      blk.byteStart,
      blk.byteEnd,
      '',
      blk.protectedSeg?.label,
    )
  }

  const rawStart = effectiveBlockStart(blk, model.bomBytes)
  const rawBlock = sliceBytes(source, rawStart, blk.byteEnd)
  const { byteStart, byteEnd, replacement } = buildInsertAfterRange(source, model, blk, rawBlock)
  return commitAtomicBlockPatch(source, format, expectedVersion, byteStart, byteEnd, replacement)
}

/**
 * Move `sourceBlockId` before or after `targetBlockId` as ONE minimal atomic `SrcPatch`
 * spanning ONLY `[minStart, maxEnd)` of the affected blocks — every block outside remains
 * 100% untouched, and a single `Ctrl+Z` undoes the entire move cleanly.
 */
export function moveBlockPatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  sourceBlockId: string,
  targetBlockId: string,
  position: 'before' | 'after',
): LosslessRichEditResult {
  const model = buildLosslessRichModel(source, format)
  if (expectedVersion !== model.version) {
    return makeRefusal(source, model.version, 'stale_version', 0, 0, '')
  }
  if (!model.locatable) {
    return makeRefusal(source, model.version, 'unlocatable', 0, 0, '')
  }

  const sIdx = model.blocks.findIndex((b) => b.id === sourceBlockId)
  const tIdx = model.blocks.findIndex((b) => b.id === targetBlockId)
  if (sIdx === -1 || tIdx === -1) {
    return makeRefusal(source, model.version, 'invalid_block', 0, 0, '')
  }

  const sBlk = model.blocks[sIdx]
  const tBlk = model.blocks[tIdx]
  if (sBlk.kind === 'protected') {
    return makeRefusal(
      source,
      model.version,
      `protected_syntax:${sBlk.protectedSeg?.kind ?? 'protected'}`,
      sBlk.byteStart,
      sBlk.byteEnd,
      '',
      sBlk.protectedSeg?.label,
    )
  }
  if (tBlk.kind === 'protected') {
    return makeRefusal(
      source,
      model.version,
      `protected_syntax:${tBlk.protectedSeg?.kind ?? 'protected'}`,
      tBlk.byteStart,
      tBlk.byteEnd,
      '',
      tBlk.protectedSeg?.label,
    )
  }
  if (sIdx === tIdx) {
    return makeRefusal(source, model.version, 'noop_move', sBlk.byteStart, sBlk.byteEnd, '')
  }
  if ((position === 'before' && sIdx + 1 === tIdx) || (position === 'after' && tIdx + 1 === sIdx)) {
    return makeRefusal(source, model.version, 'noop_move', sBlk.byteStart, sBlk.byteEnd, '')
  }

  const lo = Math.min(sIdx, tIdx)
  const hi = Math.max(sIdx, tIdx)

  // Ensure we never drag across YAML frontmatter.
  for (let i = lo; i <= hi; i++) {
    const b = model.blocks[i]
    if (b.kind === 'protected' && isYamlFrontmatterRaw(b.protectedSeg?.raw ?? '') && b.byteStart <= model.bomBytes) {
      return makeRefusal(source, model.version, 'protected_syntax:unknown', b.byteStart, b.byteEnd, '', 'YAML 元数据')
    }
  }

  const minStart = effectiveBlockStart(model.blocks[lo], model.bomBytes)
  const maxEnd = model.blocks[hi].byteEnd
  const eol = detectDocumentEol(source)

  const rawSlices: string[] = []
  const gaps: string[] = []
  for (let i = lo; i <= hi; i++) {
    const b = model.blocks[i]
    rawSlices.push(sliceBytes(source, effectiveBlockStart(b, model.bomBytes), b.byteEnd))
    if (i < hi) {
      const next = model.blocks[i + 1]
      const g = sliceBytes(source, b.byteEnd, effectiveBlockStart(next, model.bomBytes))
      gaps.push(g.length > 0 ? g : `${eol}${eol}`)
    }
  }

  const order = Array.from({ length: hi - lo + 1 }, (_, k) => k)
  const relS = sIdx - lo
  const relT = tIdx - lo
  order.splice(order.indexOf(relS), 1)
  const tPos = order.indexOf(relT)
  order.splice(position === 'before' ? tPos : tPos + 1, 0, relS)

  let replacement = ''
  for (let i = 0; i < order.length; i++) {
    replacement += rawSlices[order[i]]
    if (i < order.length - 1) {
      replacement += gaps[i]
    }
  }

  return commitAtomicBlockPatch(source, format, expectedVersion, minStart, maxEnd, replacement)
}

function extractConvertibleLines(source: string, blk: LosslessRichBlock, bomBytes: number): string[] | null {
  const rawStart = effectiveBlockStart(blk, bomBytes)
  const raw = sliceBytes(source, rawStart, blk.byteEnd)
  const rawLines = raw.split(/\r?\n/)

  switch (blk.kind) {
    case 'heading': {
      const stripped = rawLines[0].replace(/^ {0,3}#{1,6}[ \t]+/, '').replace(/[ \t]+#+[ \t]*$/, '')
      return [stripped]
    }
    case 'paragraph':
      return rawLines
    case 'task_list':
    case 'list':
      return rawLines.map((l) => l.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/, ''))
    case 'callout': {
      const body = rawLines.slice(1).map((l) => l.replace(/^[ \t]*>[ \t]?/, ''))
      if (body.length > 0) return body
      return [blk.callout?.title || '']
    }
    case 'blockquote':
      return rawLines.map((l) => l.replace(/^[ \t]*>[ \t]?/, ''))
    case 'code_block':
      return (blk.codeBlock?.body ?? '').split(/\r?\n/)
    default:
      return null
  }
}

/**
 * Convert a non-protected block between paragraph / headings / task / bullet / ordered / quote / callout / code
 * by patching ONLY `[block.byteStart, block.byteEnd)`.
 */
export function convertBlockTypePatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  blockId: string,
  targetKind: BlockConvertKind,
): LosslessRichEditResult {
  const model = buildLosslessRichModel(source, format)
  if (expectedVersion !== model.version) {
    return makeRefusal(source, model.version, 'stale_version', 0, 0, '')
  }
  if (!model.locatable) {
    return makeRefusal(source, model.version, 'unlocatable', 0, 0, '')
  }

  const blk = model.blocks.find((b) => b.id === blockId)
  if (!blk) {
    return makeRefusal(source, model.version, 'invalid_block', 0, 0, '')
  }
  if (blk.kind === 'protected') {
    const pKind = blk.protectedSeg?.kind ?? 'protected'
    return makeRefusal(
      source,
      model.version,
      `protected_syntax:${pKind}`,
      blk.byteStart,
      blk.byteEnd,
      '',
      blk.protectedSeg?.label,
    )
  }

  const extracted = extractConvertibleLines(source, blk, model.bomBytes)
  if (!extracted) {
    return makeRefusal(source, model.version, 'unsupported_conversion', blk.byteStart, blk.byteEnd, '')
  }

  const eol = detectDocumentEol(source)
  const nonEmptyLines = extracted.length > 0 ? extracted : ['']
  const singleLine = nonEmptyLines.map((l) => l.trim()).filter(Boolean).join(' ') || '标题'

  let replacement: string
  switch (targetKind) {
    case 'paragraph':
      replacement = nonEmptyLines.join(eol).trim() ? nonEmptyLines.join(eol) : '新段落'
      break
    case 'h1':
      replacement = `# ${singleLine}`
      break
    case 'h2':
      replacement = `## ${singleLine}`
      break
    case 'h3':
      replacement = `### ${singleLine}`
      break
    case 'task':
      replacement = nonEmptyLines.map((l) => `- [ ] ${l}`).join(eol)
      break
    case 'bullet':
      replacement = nonEmptyLines.map((l) => `- ${l}`).join(eol)
      break
    case 'ordered':
      replacement = nonEmptyLines.map((l, idx) => `${idx + 1}. ${l}`).join(eol)
      break
    case 'quote':
      replacement = nonEmptyLines.map((l) => `> ${l}`).join(eol)
      break
    case 'callout':
      replacement = `> [!NOTE]${eol}${nonEmptyLines.map((l) => `> ${l}`).join(eol)}`
      break
    case 'code':
      replacement = `\`\`\`text${eol}${nonEmptyLines.join(eol)}${eol}\`\`\``
      break
  }

  const start = effectiveBlockStart(blk, model.bomBytes)
  return commitAtomicBlockPatch(source, format, expectedVersion, start, blk.byteEnd, replacement)
}

/**
 * Toggle an inline formatting mark (`bold`, `italic`, `strike`, `code`, `highlight`, `link`)
 * strictly within `span`'s UTF-8 byte range, smartly unwrapping when already wrapped.
 */
export function toggleInlineMarkPatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  spanOrId: EditableTextSpan | string,
  selByteStart: number,
  selByteEnd: number,
  mark: InlineMarkKind,
  linkHref?: string,
): LosslessRichEditResult {
  const model = buildLosslessRichModel(source, format)
  if (expectedVersion !== model.version) {
    return makeRefusal(source, model.version, 'stale_version', selByteStart, selByteEnd, '')
  }
  if (!model.locatable) {
    return makeRefusal(source, model.version, 'unlocatable', selByteStart, selByteEnd, '')
  }

  const spanId = typeof spanOrId === 'string' ? spanOrId : spanOrId.id
  const span = model.spans.find((s) => s.id === spanId)
  if (!span) {
    return makeRefusal(source, model.version, 'invalid_span', selByteStart, selByteEnd, '')
  }

  if (
    !Number.isInteger(selByteStart) ||
    !Number.isInteger(selByteEnd) ||
    selByteStart < span.byteStart ||
    selByteEnd > span.byteEnd ||
    selByteStart > selByteEnd
  ) {
    return makeRefusal(source, model.version, 'out_of_range', selByteStart, selByteEnd, '')
  }
  if (selByteStart === selByteEnd) {
    return makeRefusal(source, model.version, 'empty_selection', selByteStart, selByteEnd, '')
  }
  if (!isByteBoundary(source, selByteStart) || !isByteBoundary(source, selByteEnd)) {
    return makeRefusal(source, model.version, 'cut_codepoint', selByteStart, selByteEnd, '')
  }

  const selected = sliceBytes(source, selByteStart, selByteEnd)
  if (selected.includes('\n') || selected.includes('\r')) {
    return makeRefusal(source, model.version, 'syntax_boundary:newline', selByteStart, selByteEnd, selected)
  }
  if (selected.includes('[[') || selected.includes(']]')) {
    return makeRefusal(source, model.version, 'syntax_boundary:wikilink', selByteStart, selByteEnd, selected)
  }

  if (mark === 'link') {
    const unwrapMatch = /^\[([^\]]+)\]\([^)]+\)$/.exec(selected)
    if (unwrapMatch) {
      return commitAtomicBlockPatch(source, format, expectedVersion, selByteStart, selByteEnd, unwrapMatch[1])
    }
    const href = (linkHref ?? 'https://example.com').trim() || 'https://example.com'
    if (href.includes('\n') || href.includes('\r') || href.includes('(') || href.includes(')')) {
      return makeRefusal(source, model.version, 'syntax_boundary:link_href', selByteStart, selByteEnd, href)
    }
    if (selected.includes('[') || selected.includes(']')) {
      return makeRefusal(source, model.version, 'syntax_boundary:bracket', selByteStart, selByteEnd, selected)
    }
    return commitAtomicBlockPatch(source, format, expectedVersion, selByteStart, selByteEnd, `[${selected}](${href})`)
  }

  const delimMap: Record<Exclude<InlineMarkKind, 'link'>, string> = {
    bold: '**',
    italic: '*',
    strike: '~~',
    code: '`',
    highlight: '==',
  }
  const delim = delimMap[mark]
  const dBytes = byteLengthOf(delim)

  if (mark === 'code' && selected.includes('`')) {
    if (selected.startsWith('`') && selected.endsWith('`') && selected.length > 2 && !selected.slice(1, -1).includes('`')) {
      return commitAtomicBlockPatch(source, format, expectedVersion, selByteStart, selByteEnd, selected.slice(1, -1))
    }
    return makeRefusal(source, model.version, 'syntax_boundary:code', selByteStart, selByteEnd, selected)
  }

  const isSelfWrapped = (): boolean => {
    if (selected.length <= delim.length * 2) return false
    if (!selected.startsWith(delim) || !selected.endsWith(delim)) return false
    if (mark === 'italic' && selected.startsWith('**') && selected.endsWith('**')) return false
    return true
  }

  if (isSelfWrapped()) {
    const inner = selected.slice(delim.length, selected.length - delim.length)
    return commitAtomicBlockPatch(source, format, expectedVersion, selByteStart, selByteEnd, inner)
  }

  // Check if surrounding bytes inside the SAME span wrap the selection.
  if (selByteStart - dBytes >= span.byteStart && selByteEnd + dBytes <= span.byteEnd) {
    const beforeD = sliceBytes(source, selByteStart - dBytes, selByteStart)
    const afterD = sliceBytes(source, selByteEnd, selByteEnd + dBytes)
    const doubleStarGuard =
      mark === 'italic' &&
      selByteStart - 2 >= span.byteStart &&
      selByteEnd + 2 <= span.byteEnd &&
      sliceBytes(source, selByteStart - 2, selByteStart) === '**' &&
      sliceBytes(source, selByteEnd, selByteEnd + 2) === '**'
    if (beforeD === delim && afterD === delim && !doubleStarGuard) {
      return commitAtomicBlockPatch(
        source,
        format,
        expectedVersion,
        selByteStart - dBytes,
        selByteEnd + dBytes,
        selected,
      )
    }
  }

  return commitAtomicBlockPatch(source, format, expectedVersion, selByteStart, selByteEnd, `${delim}${selected}${delim}`)
}

/**
 * Edit ONLY the language info string on a fenced code block's opening fence line.
 */
export function editCodeBlockLangPatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  blockId: string,
  newLang: string,
): LosslessRichEditResult {
  const model = buildLosslessRichModel(source, format)
  if (expectedVersion !== model.version) {
    return makeRefusal(source, model.version, 'stale_version', 0, 0, newLang)
  }
  if (!model.locatable) {
    return makeRefusal(source, model.version, 'unlocatable', 0, 0, newLang)
  }

  const blk = model.blocks.find((b) => b.id === blockId)
  if (!blk || blk.kind !== 'code_block' || !blk.codeBlock) {
    return makeRefusal(source, model.version, 'invalid_block', 0, 0, newLang)
  }

  const cleaned = newLang.trim()
  if (/[\r\n`~]/.test(cleaned)) {
    return makeRefusal(
      source,
      model.version,
      'syntax_boundary:code_lang',
      blk.codeBlock.langByteStart,
      blk.codeBlock.langByteEnd,
      newLang,
    )
  }

  return commitAtomicBlockPatch(
    source,
    format,
    expectedVersion,
    blk.codeBlock.langByteStart,
    blk.codeBlock.langByteEnd,
    cleaned,
  )
}

/**
 * Edit ONLY the inner body of a fenced code block, preserving opening fence, language, closing fence, and EOL.
 */
export function editCodeBlockBodyPatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  blockId: string,
  newBody: string,
): LosslessRichEditResult {
  const model = buildLosslessRichModel(source, format)
  if (expectedVersion !== model.version) {
    return makeRefusal(source, model.version, 'stale_version', 0, 0, newBody)
  }
  if (!model.locatable) {
    return makeRefusal(source, model.version, 'unlocatable', 0, 0, newBody)
  }

  const blk = model.blocks.find((b) => b.id === blockId)
  if (!blk || blk.kind !== 'code_block' || !blk.codeBlock) {
    return makeRefusal(source, model.version, 'invalid_block', 0, 0, newBody)
  }

  const meta = blk.codeBlock
  const closeFenceGuard = new RegExp(`^ {0,3}${meta.fenceChar === '`' ? '`' : '~'}{${meta.fenceLen},}[ \\t]*$`)
  for (const ln of newBody.split(/\r?\n/)) {
    if (closeFenceGuard.test(ln)) {
      return makeRefusal(source, model.version, 'syntax_boundary:fence', meta.bodyByteStart, meta.bodyByteEnd, newBody)
    }
  }

  const eol = detectDocumentEol(source)
  const normalized = normalizeEol(newBody, eol)

  if (meta.bodyByteStart === meta.bodyByteEnd && meta.body === '') {
    if (normalized === '') {
      return commitAtomicBlockPatch(source, format, expectedVersion, meta.bodyByteStart, meta.bodyByteStart, '')
    }
    return commitAtomicBlockPatch(
      source,
      format,
      expectedVersion,
      meta.bodyByteStart,
      meta.bodyByteStart,
      `${normalized}${eol}`,
    )
  }

  if (normalized === '') {
    return commitAtomicBlockPatch(source, format, expectedVersion, meta.bodyByteStart, meta.closingFenceByteStart, '')
  }

  return commitAtomicBlockPatch(source, format, expectedVersion, meta.bodyByteStart, meta.bodyByteEnd, normalized)
}

/**
 * Edit ONLY the callout type token inside `> [!TYPE]` (e.g. `NOTE` -> `WARNING`).
 */
export function editCalloutTypePatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  blockId: string,
  newType: string,
): LosslessRichEditResult {
  const model = buildLosslessRichModel(source, format)
  if (expectedVersion !== model.version) {
    return makeRefusal(source, model.version, 'stale_version', 0, 0, newType)
  }
  if (!model.locatable) {
    return makeRefusal(source, model.version, 'unlocatable', 0, 0, newType)
  }

  const blk = model.blocks.find((b) => b.id === blockId)
  if (!blk || blk.kind !== 'callout' || !blk.callout) {
    return makeRefusal(source, model.version, 'invalid_block', 0, 0, newType)
  }

  const normalized = newType.trim().toUpperCase()
  if (!/^[A-Z]{2,16}$/.test(normalized)) {
    return makeRefusal(
      source,
      model.version,
      'syntax_boundary:callout_type',
      blk.callout.typeByteStart,
      blk.callout.typeByteEnd,
      newType,
    )
  }

  return commitAtomicBlockPatch(
    source,
    format,
    expectedVersion,
    blk.callout.typeByteStart,
    blk.callout.typeByteEnd,
    normalized,
  )
}

/**
 * Edit ONLY the target cell's UTF-8 byte range in a GFM pipe table, preserving delimiter row and all other cells.
 */
export function editTableCellPatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  blockId: string,
  rowIdx: number,
  colIdx: number,
  newCellText: string,
): LosslessRichEditResult {
  const model = buildLosslessRichModel(source, format)
  if (expectedVersion !== model.version) {
    return makeRefusal(source, model.version, 'stale_version', 0, 0, newCellText)
  }
  if (!model.locatable) {
    return makeRefusal(source, model.version, 'unlocatable', 0, 0, newCellText)
  }

  const blk = model.blocks.find((b) => b.id === blockId)
  if (!blk || blk.kind !== 'table' || !blk.table) {
    return makeRefusal(source, model.version, 'invalid_block', 0, 0, newCellText)
  }

  if (/[\r\n]/.test(newCellText) || /(^|[^\\])\|/.test(newCellText)) {
    return makeRefusal(source, model.version, 'syntax_boundary:table_cell', blk.byteStart, blk.byteEnd, newCellText)
  }

  const row = rowIdx === 0 ? blk.table.headerRow : blk.table.bodyRows[rowIdx - 1]
  if (!row || colIdx < 0 || colIdx >= row.cells.length) {
    return makeRefusal(source, model.version, 'out_of_range', blk.byteStart, blk.byteEnd, newCellText)
  }

  const cell = row.cells[colIdx]
  if (cell.byteStart < cell.byteEnd && newCellText !== '') {
    return commitAtomicBlockPatch(source, format, expectedVersion, cell.byteStart, cell.byteEnd, newCellText)
  }
  const padded = newCellText === '' ? ' ' : ` ${newCellText} `
  return commitAtomicBlockPatch(source, format, expectedVersion, cell.rawByteStart, cell.rawByteEnd, padded)
}

/**
 * Append a new body row to the end of a GFM pipe table without touching existing rows or other blocks.
 */
export function addTableRowPatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  blockId: string,
  cells?: string[],
): LosslessRichEditResult {
  const model = buildLosslessRichModel(source, format)
  if (expectedVersion !== model.version) {
    return makeRefusal(source, model.version, 'stale_version', 0, 0, '')
  }
  if (!model.locatable) {
    return makeRefusal(source, model.version, 'unlocatable', 0, 0, '')
  }

  const blk = model.blocks.find((b) => b.id === blockId)
  if (!blk || blk.kind !== 'table' || !blk.table) {
    return makeRefusal(source, model.version, 'invalid_block', 0, 0, '')
  }

  const eol = detectDocumentEol(source)
  const colCount = blk.table.colCount
  const renderedCells = Array.from({ length: colCount }, (_, i) => {
    const val = (cells?.[i] ?? '').replace(/[\r\n|]/g, ' ').trim()
    return val ? ` ${val} ` : '   '
  })
  const newRow = `|${renderedCells.join('|')}|`
  return commitAtomicBlockPatch(source, format, expectedVersion, blk.byteEnd, blk.byteEnd, `${eol}${newRow}`)
}

/**
 * Append a new column to every row of a GFM pipe table as one atomic `SrcPatch` over `[block.byteStart, block.byteEnd)`.
 */
export function addTableColPatch(
  source: string,
  format: DocFormat,
  expectedVersion: string,
  blockId: string,
  headerTitle = '新列',
): LosslessRichEditResult {
  const model = buildLosslessRichModel(source, format)
  if (expectedVersion !== model.version) {
    return makeRefusal(source, model.version, 'stale_version', 0, 0, '')
  }
  if (!model.locatable) {
    return makeRefusal(source, model.version, 'unlocatable', 0, 0, '')
  }

  const blk = model.blocks.find((b) => b.id === blockId)
  if (!blk || blk.kind !== 'table' || !blk.table) {
    return makeRefusal(source, model.version, 'invalid_block', 0, 0, '')
  }

  const cleanTitle = headerTitle.replace(/[\r\n|]/g, ' ').trim() || '新列'
  const eol = detectDocumentEol(source)
  const start = effectiveBlockStart(blk, model.bomBytes)
  const raw = sliceBytes(source, start, blk.byteEnd)
  const rawLines = raw.split(/\r?\n/)

  const appendToRow = (line: string, cellContent: string): string => {
    const trimmedRight = line.replace(/[ \t]+$/, '')
    if (trimmedRight.endsWith('|')) {
      return `${trimmedRight} ${cellContent} |`
    }
    return `${trimmedRight} | ${cellContent} |`
  }

  const nextLines = rawLines.map((line, i) => {
    if (i === 0) return appendToRow(line, cleanTitle)
    if (i === 1) return appendToRow(line, '---')
    if (line.trim() === '') return line
    return appendToRow(line, ' ')
  })

  return commitAtomicBlockPatch(source, format, expectedVersion, start, blk.byteEnd, nextLines.join(eol))
}

/**
 * Apply an already-constructed versioned `SrcPatch` (e.g. undo/redo replay) directly via `applySourcePatches`.
 */
export function applyVersionedSrcPatch(
  source: string,
  baseVersion: string,
  patch: SrcPatch,
): VersionedPatchApplyResult {
  const res = applySourcePatches(source, baseVersion, [new SrcPatch(patch.start, patch.end, patch.text)])
  if (!res.ok) {
    return {
      ok: false,
      reason: res.reason || 'patch_rejected',
      text: source,
      version: sourceVersion(source),
      inverse: null,
    }
  }
  const inv = invertPatches(res.applied)
  return {
    ok: true,
    reason: '',
    text: res.text,
    version: res.version,
    inverse: inv[0] ?? null,
  }
}

/**
 * Diff two single-span plain-text strings into UTF-8 byte offsets (localStart, localEnd, insertText).
 */
export function diffSpanTextUtf8(
  before: string,
  after: string,
): { localStart: number; localEnd: number; insertText: string } | null {
  if (before === after) return null
  const a = Array.from(before)
  const b = Array.from(after)
  let pre = 0
  while (pre < a.length && pre < b.length && a[pre] === b[pre]) {
    pre++
  }
  let suf = 0
  while (
    suf < a.length - pre &&
    suf < b.length - pre &&
    a[a.length - 1 - suf] === b[b.length - 1 - suf]
  ) {
    suf++
  }
  const prefixStr = a.slice(0, pre).join('')
  const removedStr = a.slice(pre, a.length - suf).join('')
  const insertedStr = b.slice(pre, b.length - suf).join('')
  const localStart = byteLengthOf(prefixStr)
  const localEnd = localStart + byteLengthOf(removedStr)
  return { localStart, localEnd, insertText: insertedStr }
}
