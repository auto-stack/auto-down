// Lossless Source-Range Rich-Text Local Patch Engine (PLAN-052).
//
// Replaces full-text re-serialization (`serialize(doc, true)`) with verifiable
// UTF-8 byte-range local patches built directly on PLAN-042 `parseSourceMap`,
// `applySourcePatches`, and `invertPatches`.
//
// Supported minimum editable set (PLAN-052 §5):
// - Continuous plain-text spans inside ordinary headings (`# ...`) and
//   ordinary paragraphs (insert, delete, replace, including CJK IME commits).
// - Empty documents (0 bytes): one editable empty paragraph span at [0, 0).
// - Mixed-syntax headings/paragraphs expose ONLY the uniquely locatable plain
//   text intervals outside protected segments (`wiki_link`, `md_link`,
//   `md_image`, `code`, `escape`, `unknown`, and leading BOM).
//
// Refused operations (zero source mutation, exact fallback coordinates + pendingText):
// - Protected syntax (`wiki_link`, `md_link`, `md_image`, `code`, `escape`,
//   `unknown` YAML frontmatter / table IAL / `$Ext(`, BOM, unsupported blocks).
// - Cross-block or cross-node/cross-span edits.
// - Syntax-boundary-breaking input (`\n`, `\r`, `[[`, `]]`, `` ` ``, `\`,
//   block markers at line start, or any edit that changes block/segment topology).
// - Stale `baseVersion`, out-of-range offsets, or mid-codepoint UTF-8 offsets.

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

export interface EditableTextSpan {
  /** Deterministic span ID within the parsed document, e.g. `b1:s0`. */
  id: string
  blockIdx: number
  blockKind: 'heading' | 'paragraph'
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

export interface LosslessRichBlock {
  id: string
  kind: 'heading' | 'paragraph' | 'protected'
  blockIdx: number
  headingLevel: number
  byteStart: number
  byteEnd: number
  line: number
  parts: LosslessBlockPart[]
  protectedSeg?: ProtectedSpan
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
    case 'unknown':
      if (raw.startsWith('---')) return 'YAML 元数据'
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
  if (reason === 'out_of_range' || reason === 'invalid_span') {
    return '选区或目标片段已失效，已拒绝写入'
  }
  if (reason.startsWith('syntax_boundary:')) {
    return '该输入会改变 Markdown / AutoDown 语法边界，请切回源码编辑'
  }
  return `当前操作不受受限富文本支持（${reason}），请切回源码编辑`
}

interface Interval {
  start: number
  end: number
  kind: string
  raw: string
}

function mergeIntervals(intervals: Interval[]): Interval[] {
  if (intervals.length <= 1) return intervals.slice()
  const sorted = intervals.slice().sort((a, b) => (a.start !== b.start ? a.start - b.start : a.end - b.end))
  const out: Interval[] = [sorted[0]]
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i]
    const prev = out[out.length - 1]
    if (cur.start <= prev.end) {
      if (cur.end > prev.end) {
        out[out.length - 1] = {
          start: prev.start,
          end: cur.end,
          kind: prev.kind,
          raw: prev.raw,
        }
      }
    } else {
      out.push(cur)
    }
  }
  return out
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
  // Protect trailing block anchor ` ^id`
  const anchorMatch = /[ \t]+\^[A-Za-z0-9_-]+[ \t]*$/.exec(rest)
  let trimmedRest = anchorMatch ? rest.slice(0, anchorMatch.index) : rest
  // Protect optional ATX closing hashes ` ###`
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

  // Empty document: allow inserting ordinary plain text at byte offset 0.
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

  // Record leading BOM as protected.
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

  // Collect detached block-level unknown segments (YAML frontmatter, table IAL rows).
  const detachedUnknowns: SrcSegment[] = doc.segments.filter((s) => s.block === -1)
  const emittedDetached = new Set<number>()

  const allProtectedSegs: SrcSegment[] = doc.segments.slice().sort((a, b) =>
    a.start !== b.start ? a.start - b.start : a.end - b.end,
  )

  // Emit detached segments in source order interspersed with doc.blocks.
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

  for (let bi = 0; bi < doc.blocks.length; bi++) {
    const blk = doc.blocks[bi]
    emitDetachedBefore(blk.start)

    // Skip any parser block that sits inside a detached unknown range (e.g. YAML frontmatter lines).
    const insideDetached = detachedUnknowns.some((seg) =>
      isCoveringRange(seg.start, seg.end, blk.start, blk.end) ||
      (blk.start >= seg.start && blk.start < seg.end),
    )
    if (insideDetached) continue

    const blkLine = lineNumberAtByte(source, blk.start)

    // Check if the whole block is covered by a `code` or `unknown` segment (e.g., fenced/indented code, math, mermaid, query, embed).
    const coveringSeg = allProtectedSegs.find(
      (s) => (s.kind === 'code' || s.kind === 'unknown') && isCoveringRange(s.start, s.end, blk.start, blk.end),
    )

    if (coveringSeg || (blk.kind !== 'heading' && blk.kind !== 'paragraph')) {
      const pKind = coveringSeg ? coveringSeg.kind : blk.kind
      const raw = sliceBytes(source, blk.start, blk.end)
      const p: ProtectedSpan = {
        id: nextProtId(),
        kind: pKind,
        byteStart: blk.start,
        byteEnd: blk.end,
        line: blkLine,
        raw,
        label: protectedLabelOf(pKind, raw),
      }
      protectedSpans.push(p)
      // Also register inner inline protected segments for precise byte lookup inside protected blocks.
      for (const s of allProtectedSegs) {
        if (s.block === bi && (s.start > blk.start || s.end < blk.end)) {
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
        byteStart: blk.start,
        byteEnd: blk.end,
        line: blkLine,
        parts: [],
        protectedSeg: p,
      })
      continue
    }

    // Ordinary heading block
    if (blk.kind === 'heading') {
      const contentOrigin = Math.max(blk.start, doc.bomBytes)
      const headingRaw = sliceBytes(source, contentOrigin, blk.end)
      // Only single-line ATX headings (`# ...`) are in the lossless editable set.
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

      const innerSegs = allProtectedSegs.filter(
        (s) => s.start >= editStart && s.end <= editEnd && s.end > s.start,
      )
      const parts: LosslessBlockPart[] = []
      let cursor = editStart
      let spanIdx = 0

      if (innerSegs.length === 0) {
        const sp: EditableTextSpan = {
          id: `b${bi}:s${spanIdx++}`,
          blockIdx: bi,
          blockKind: 'heading',
          headingLevel: pref.level,
          byteStart: editStart,
          byteEnd: editEnd,
          line: blkLine,
          text: sliceBytes(source, editStart, editEnd),
        }
        spans.push(sp)
        parts.push({ type: 'editable', span: sp })
      } else {
        for (const seg of innerSegs) {
          if (seg.start > cursor) {
            const sp: EditableTextSpan = {
              id: `b${bi}:s${spanIdx++}`,
              blockIdx: bi,
              blockKind: 'heading',
              headingLevel: pref.level,
              byteStart: cursor,
              byteEnd: seg.start,
              line: blkLine,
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
            line: blkLine,
            raw: sRaw,
            label: protectedLabelOf(seg.kind, sRaw),
          }
          protectedSpans.push(p)
          parts.push({ type: 'protected', seg: p })
          cursor = Math.max(cursor, seg.end)
        }
        if (cursor < editEnd) {
          const sp: EditableTextSpan = {
            id: `b${bi}:s${spanIdx++}`,
            blockIdx: bi,
            blockKind: 'heading',
            headingLevel: pref.level,
            byteStart: cursor,
            byteEnd: editEnd,
            line: blkLine,
            text: sliceBytes(source, cursor, editEnd),
          }
          spans.push(sp)
          parts.push({ type: 'editable', span: sp })
        }
      }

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

    // Ordinary paragraph block: walk each physical line inside [blk.start, blk.end)
    // so no editable span ever crosses `\r` or `\n` or a protected syntax segment.
    const parts: LosslessBlockPart[] = []
    let spanIdx = 0
    for (const ln of lines) {
      if (ln.contentEnd < blk.start) continue
      if (ln.byteStart > blk.end) break
      const lineStart = Math.max(ln.byteStart, blk.start, doc.bomBytes)
      const lineEnd = Math.min(ln.contentEnd, blk.end)
      if (lineEnd < lineStart) continue

      const lineNum = ln.index + 1
      // Check if whole line is covered by a protected segment (e.g., `$Ext(...)` unknown row).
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

      // Check for trailing block anchor ` ^id` on the last line of the paragraph.
      let effectiveEnd = lineEnd
      if (ln.contentEnd === blk.end) {
        const lineSlice = sliceBytes(source, lineStart, lineEnd)
        const anchorMatch = /[ \t]+\^[A-Za-z0-9_-]+[ \t]*$/.exec(lineSlice)
        if (anchorMatch) {
          effectiveEnd = lineStart + byteLengthOf(lineSlice.slice(0, anchorMatch.index))
        }
      }

      const lineSegs = allProtectedSegs.filter(
        (s) => s.start >= lineStart && s.end <= effectiveEnd && s.end > s.start,
      )
      let cursor = lineStart
      for (const seg of lineSegs) {
        if (seg.start > cursor) {
          const sp: EditableTextSpan = {
            id: `b${bi}:s${spanIdx++}`,
            blockIdx: bi,
            blockKind: 'paragraph',
            headingLevel: 0,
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
      if (cursor < effectiveEnd || (lineSegs.length === 0 && lineStart === effectiveEnd)) {
        const sp: EditableTextSpan = {
          id: `b${bi}:s${spanIdx++}`,
          blockIdx: bi,
          blockKind: 'paragraph',
          headingLevel: 0,
          byteStart: cursor,
          byteEnd: effectiveEnd,
          line: lineNum,
          text: sliceBytes(source, cursor, effectiveEnd),
        }
        spans.push(sp)
        parts.push({ type: 'editable', span: sp })
      }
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

  // Defensive coverage: any non-blank source line that the block scanner did not
  // emit into `doc.blocks` or detached `unknown` segments (e.g. a trailing
  // unrecognized `$Ext(...)` directive on a CRLF file) is surfaced as a
  // read-only `unknown` protected block so it is never editable or invisible.
  const coveredRanges = blocks.map((b) => ({ start: b.byteStart, end: b.byteEnd }))
  for (const ln of lines) {
    const ls = Math.max(ln.byteStart, doc.bomBytes)
    const le = ln.contentEnd
    if (le <= ls) continue
    const slice = sliceBytes(source, ls, le)
    if (slice.trim() === '') continue
    const alreadyCovered = coveredRanges.some((r) => rangesOverlap(ls, le, r.start, r.end) || isCoveringRange(r.start, r.end, ls, le))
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
    // Disallow turning `# Title` into `# #Title` or creating closing ` ###` or ` ^anchor`.
    if (localStart === 0 && insertText.startsWith('#')) {
      return 'syntax_boundary:heading_marker'
    }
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
 * Verify post-patch structural preservation:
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

  // If editing cleared a paragraph completely to empty string or whitespace-only, disallow
  // structural collapse (block count drops) so the user falls back to source mode.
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

  // Check if the range sits cleanly inside one editable span.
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

  // Check if the range crosses multiple spans or blocks.
  const touchedSpans = model.spans.filter((s) => rangesOverlap(byteStart, byteEnd, s.byteStart, s.byteEnd))
  if (touchedSpans.length >= 2) {
    const distinctBlocks = new Set(touchedSpans.map((s) => s.blockIdx))
    const reason = distinctBlocks.size > 1 ? 'cross_block' : 'cross_node'
    return makeRefusal(source, currentVersion, reason, byteStart, byteEnd, insertText)
  }

  // Check if the range overlaps or touches a protected span (prefer most specific / shortest match).
  const matchingProt = model.protectedSpans
    .filter((p) =>
      rangesOverlap(byteStart, byteEnd, p.byteStart, p.byteEnd) ||
      (byteStart === byteEnd && byteStart >= p.byteStart && byteStart <= p.byteEnd),
    )
    .sort((a, b) => (a.byteEnd - a.byteStart) - (b.byteEnd - b.byteStart))[0]

  if (matchingProt) {
    // If range spans across both an editable span and a protected span, report cross_node when non-empty.
    if (touchedSpans.length === 1 && byteEnd > byteStart && (byteStart < matchingProt.byteStart || byteEnd > matchingProt.byteEnd)) {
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

  // Range crosses newline or syntax prefix (e.g., `# ` or between two blocks).
  const slice = sliceBytes(source, byteStart, byteEnd)
  if (slice.includes('\n') || slice.includes('\r')) {
    return makeRefusal(source, currentVersion, 'cross_block', byteStart, byteEnd, insertText)
  }
  return makeRefusal(source, currentVersion, 'protected_syntax:syntax_prefix', byteStart, byteEnd, insertText, '语法前缀')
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
