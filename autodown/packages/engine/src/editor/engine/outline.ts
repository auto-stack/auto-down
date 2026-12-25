// Document outline extraction and anchor resolution (PLAN-053).
//
// Builds a revision-bound heading hierarchy and block-anchor index directly
// from raw source text and the PLAN-042 byte-exact source map (`parseSourceMap`).
//
// Design guarantees:
// - Never mutates raw source text (trailing `{#id}` / `^anchor` tokens are
//   stripped ONLY from display labels).
// - Preserves skipped heading levels (e.g. H1 -> H3) without inventing fake
//   intermediate headings.
// - Keeps duplicate headings as distinct entries with exact 1-based line
//   numbers, UTF-8 byte ranges, UTF-16 unit ranges, and parent context.
// - Skips pseudo-headings (`# fake`) inside fenced code blocks, indented code
//   blocks, YAML frontmatter, math blocks, and mermaid blocks.
// - Anchor resolution order: explicit anchor (`{#id}` / `^anchor`) first ->
//   unique readable heading text -> ambiguous candidates with line/section
//   context -> missing.

import {
  byteLengthOf,
  parseSourceMap,
  unitOffsetOfByte,
  type SrcDoc,
} from '../../parser/source-map'

export type OutlineFormat = 'ad' | 'md'

export interface OutlineHeading {
  id: string
  index: number
  level: number
  text: string
  rawText: string
  line: number
  byteStart: number
  byteEnd: number
  unitStart: number
  unitEnd: number
  explicitAnchor: string
  parentIndex: number
  parentTitle: string
  duplicateIndex: number
  duplicateTotal: number
}

export interface OutlineBlockAnchor {
  id: string
  anchor: string
  line: number
  byteStart: number
  byteEnd: number
  unitStart: number
  unitEnd: number
  preview: string
  sectionTitle: string
}

export interface DocumentOutline {
  revision: number
  version: string
  format: OutlineFormat
  locatable: boolean
  errors: string[]
  headings: OutlineHeading[]
  blockAnchors: OutlineBlockAnchor[]
}

export interface AnchorCandidate {
  kind: 'heading' | 'block'
  id: string
  label: string
  anchor: string
  line: number
  level: number
  byteStart: number
  byteEnd: number
  unitStart: number
  unitEnd: number
  context: string
}

export type AnchorResolutionStatus = 'unique' | 'ambiguous' | 'missing'

export interface AnchorResolution {
  status: AnchorResolutionStatus
  query: string
  normalizedQuery: string
  matchKind: 'explicit' | 'heading' | 'none'
  target: AnchorCandidate | null
  candidates: AnchorCandidate[]
}

interface ByteInterval {
  start: number
  end: number
}

const EXCLUDED_BLOCK_KINDS = new Set([
  'code_block',
  'code',
  'fence',
  'math_block',
  'math',
  'mermaid',
  'yaml',
  'frontmatter',
])

function collectExcludedRanges(doc: SrcDoc): ByteInterval[] {
  const ranges: ByteInterval[] = []
  for (const seg of doc.segments) {
    if (seg.kind === 'code' || seg.kind === 'unknown') {
      if (seg.end > seg.start) {
        ranges.push({ start: seg.start, end: seg.end })
      }
    }
  }
  for (const blk of doc.blocks) {
    if (EXCLUDED_BLOCK_KINDS.has(blk.kind) && blk.end > blk.start) {
      ranges.push({ start: blk.start, end: blk.end })
    }
  }
  return ranges
}

function isRangeExcluded(start: number, end: number, excluded: ByteInterval[]): boolean {
  for (let i = 0; i < excluded.length; i++) {
    const r = excluded[i]
    if (start >= r.start && end <= r.end && end > start) {
      return true
    }
    // Single-line empty or overlapping completely inside an excluded block
    if (start >= r.start && start < r.end) {
      return true
    }
  }
  return false
}

function isIndentedCodeLine(line: string): boolean {
  if (line.startsWith('\t')) return true
  let spaces = 0
  while (spaces < line.length && line[spaces] === ' ') {
    spaces += 1
    if (spaces >= 4) return true
  }
  return false
}

function cleanClosingHashes(raw: string): string {
  // CommonMark ATX closing sequence: optional spaces + one or more `#` preceded
  // by space/tab (or covering the whole content), not escaped.
  const trimmedEnd = raw.replace(/[ \t]+$/, '')
  const m = trimmedEnd.match(/^(.*?)[ \t]+#+$/)
  if (m && !m[1].endsWith('\\')) {
    return m[1].trimEnd()
  }
  if (/^#+$/.test(trimmedEnd)) {
    return ''
  }
  return trimmedEnd
}

function extractHeadingAnchor(inner: string): { text: string; explicitAnchor: string } {
  let working = inner.trim()
  let explicitAnchor = ''

  // 1. Trailing `{#anchor-id}` syntax (e.g. `## Architecture {#arch-sec}`)
  const braceMatch = working.match(/^(.*?)(?:[ \t]*)\{#([^\s{}#]+)\}[ \t]*$/)
  if (braceMatch) {
    explicitAnchor = braceMatch[2].trim()
    working = braceMatch[1].trim()
  } else {
    // 2. Trailing `^anchor-id` syntax (e.g. `## Architecture ^arch-sec`)
    const caretMatch = working.match(/^(.*?)[ \t]+\^([^\s^#]+)[ \t]*$/)
    if (caretMatch) {
      explicitAnchor = caretMatch[2].trim()
      working = caretMatch[1].trim()
    }
  }

  // Re-clean closing hashes if anchor followed them or preceded them.
  working = cleanClosingHashes(working).trim()
  return { text: working, explicitAnchor }
}

function normalizeAnchorText(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLowerCase()
}

function slugifyHeading(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[`*_~[\]()]/g, '')
    .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

function decodeAnchorQuery(raw: string): string {
  let q = String(raw ?? '').trim()
  if (q.startsWith('#')) {
    q = q.slice(1).trim()
  }
  if (!q) return ''
  try {
    q = decodeURIComponent(q)
  } catch {
    // Keep raw string if percent-encoding is malformed.
  }
  return q.trim()
}

/**
 * Extract a revision-bound heading outline and block-anchor table directly from
 * raw Markdown / AutoDown source text without mutating the source.
 */
export function extractDocumentOutline(
  source: string,
  format: OutlineFormat = 'ad',
  revision = 0,
): DocumentOutline {
  const src = String(source ?? '')
  const doc = parseSourceMap(src, format)
  const excluded = collectExcludedRanges(doc)

  const headings: OutlineHeading[] = []
  const blockAnchors: OutlineBlockAnchor[] = []

  const rawLines = src.split('\n')
  let byteCursor = 0
  let unitCursor = 0

  // Defense-in-depth structural guards alongside parseSourceMap excluded ranges:
  // YAML frontmatter, fenced code blocks (``` / ~~~), and $$ math blocks.
  let inFrontmatter = false
  let frontmatterChecked = false
  let fenceChar = ''
  let fenceLen = 0
  let inMathBlock = false

  // Track heading ancestor stack for parent context (preserving skipped levels).
  const stack: Array<{ index: number; level: number; text: string }> = []

  for (let i = 0; i < rawLines.length; i++) {
    const rawLine = rawLines[i]
    const hasCR = rawLine.endsWith('\r')
    const lineNoCR = hasCR ? rawLine.slice(0, -1) : rawLine

    const lineByteStart = byteCursor
    const lineByteLenNoCR = byteLengthOf(lineNoCR)
    const lineByteEnd = lineByteStart + lineByteLenNoCR
    const lineUnitStart = unitCursor
    const lineUnitEnd = unitCursor + lineNoCR.length

    // Advance cursors for next line (rawLine + '\n' if not last line)
    const rawLineBytes = byteLengthOf(rawLine)
    byteCursor += rawLineBytes + (i < rawLines.length - 1 ? 1 : 0)
    unitCursor += rawLine.length + (i < rawLines.length - 1 ? 1 : 0)

    // Strip leading UTF-8 BOM only for pattern matching on line 1; offsets keep exact coordinates.
    const matchLine = i === 0 && lineNoCR.startsWith('\uFEFF') ? lineNoCR.slice(1) : lineNoCR
    const trimmed = matchLine.trim()
    const lineNum = i + 1

    // 1. YAML frontmatter at top of file
    if (!frontmatterChecked) {
      frontmatterChecked = true
      if (trimmed === '---') {
        inFrontmatter = true
        continue
      }
    } else if (inFrontmatter) {
      if (trimmed === '---' || trimmed === '...') {
        inFrontmatter = false
      }
      continue
    }

    // 2. Fenced code blocks (``` or ~~~)
    if (fenceChar) {
      const closeRe = fenceChar === '`' ? /^[ ]{0,3}(`{3,})[ \t]*$/ : /^[ ]{0,3}(~{3,})[ \t]*$/
      const cm = matchLine.match(closeRe)
      if (cm && cm[1].length >= fenceLen) {
        fenceChar = ''
        fenceLen = 0
      }
      continue
    }
    const openFence = matchLine.match(/^[ ]{0,3}(`{3,}|~{3,})(.*)$/)
    if (openFence) {
      const ch = openFence[1][0]
      // CommonMark: backtick fence info string cannot contain backticks
      if (!(ch === '`' && openFence[2].includes('`'))) {
        fenceChar = ch
        fenceLen = openFence[1].length
        continue
      }
    }

    // 3. Display math blocks ($$ ... $$)
    if (inMathBlock) {
      if (/^[ ]{0,3}\$\$[ \t]*$/.test(matchLine)) {
        inMathBlock = false
      }
      continue
    }
    if (/^[ ]{0,3}\$\$[ \t]*$/.test(matchLine)) {
      inMathBlock = true
      continue
    }

    // 4. Indented code block (>= 4 spaces or leading tab)
    if (isIndentedCodeLine(matchLine)) {
      continue
    }

    // 5. PLAN-042 parseSourceMap excluded segments (code/unknown/frontmatter/mermaid/math)
    if (isRangeExcluded(lineByteStart, lineByteEnd, excluded)) {
      continue
    }

    // 6. ATX Headings (`#`..`######` followed by whitespace or end-of-line)
    const headingMatch = matchLine.match(/^[ ]{0,3}(#{1,6})(?:[ \t]+(.*))?$/)
    if (headingMatch) {
      const level = headingMatch[1].length
      const rawInner = (headingMatch[2] ?? '').trim()
      const cleanedInner = cleanClosingHashes(rawInner)
      const { text, explicitAnchor } = extractHeadingAnchor(cleanedInner)
      const displayText = text || rawInner || `标题 (第 ${lineNum} 行)`

      while (stack.length > 0 && stack[stack.length - 1].level >= level) {
        stack.pop()
      }
      const parent = stack.length > 0 ? stack[stack.length - 1] : null
      const index = headings.length

      // Verify byte->UTF-16 alignment via PLAN-042 unitOffsetOfByte
      const exactUnitStart = unitOffsetOfByte(src, lineByteStart)
      const exactUnitEnd = unitOffsetOfByte(src, lineByteEnd)

      headings.push({
        id: `h-${index}-L${lineNum}`,
        index,
        level,
        text: displayText,
        rawText: rawInner,
        line: lineNum,
        byteStart: lineByteStart,
        byteEnd: lineByteEnd,
        unitStart: exactUnitStart >= 0 ? exactUnitStart : lineUnitStart,
        unitEnd: exactUnitEnd >= 0 ? exactUnitEnd : lineUnitEnd,
        explicitAnchor,
        parentIndex: parent ? parent.index : -1,
        parentTitle: parent ? parent.text : '',
        duplicateIndex: 0,
        duplicateTotal: 1,
      })
      stack.push({ index, level, text: displayText })
      continue
    }

    // 7. Block-level explicit `^anchor` targets (outside code & headings)
    const blockAnchorMatch = matchLine.match(/^(.*?)(?:^|[ \t]+)\^([A-Za-z0-9_\-\u4e00-\u9fff]+)[ \t]*$/)
    if (blockAnchorMatch) {
      const anchor = blockAnchorMatch[2].trim()
      const preview = blockAnchorMatch[1].trim()
      const currentSection = stack.length > 0 ? stack[stack.length - 1].text : ''
      const bIndex = blockAnchors.length
      const exactUnitStart = unitOffsetOfByte(src, lineByteStart)
      const exactUnitEnd = unitOffsetOfByte(src, lineByteEnd)
      blockAnchors.push({
        id: `b-${bIndex}-L${lineNum}`,
        anchor,
        line: lineNum,
        byteStart: lineByteStart,
        byteEnd: lineByteEnd,
        unitStart: exactUnitStart >= 0 ? exactUnitStart : lineUnitStart,
        unitEnd: exactUnitEnd >= 0 ? exactUnitEnd : lineUnitEnd,
        preview: preview || `^${anchor}`,
        sectionTitle: currentSection,
      })
    }
  }

  // Mark duplicate readable headings (case-insensitive normalized text)
  const counts = new Map<string, number>()
  for (const h of headings) {
    const key = normalizeAnchorText(h.text)
    counts.set(key, (counts.get(key) ?? 0) + 1)
  }
  const seen = new Map<string, number>()
  for (const h of headings) {
    const key = normalizeAnchorText(h.text)
    const total = counts.get(key) ?? 1
    h.duplicateTotal = total
    if (total > 1) {
      const idx = (seen.get(key) ?? 0) + 1
      seen.set(key, idx)
      h.duplicateIndex = idx
    }
  }

  return {
    revision,
    version: doc.version,
    format,
    locatable: doc.locatable,
    errors: doc.errors,
    headings,
    blockAnchors,
  }
}

function headingToCandidate(h: OutlineHeading): AnchorCandidate {
  return {
    kind: 'heading',
    id: h.id,
    label: h.text,
    anchor: h.explicitAnchor,
    line: h.line,
    level: h.level,
    byteStart: h.byteStart,
    byteEnd: h.byteEnd,
    unitStart: h.unitStart,
    unitEnd: h.unitEnd,
    context: h.parentTitle,
  }
}

function blockAnchorToCandidate(b: OutlineBlockAnchor): AnchorCandidate {
  return {
    kind: 'block',
    id: b.id,
    label: b.preview,
    anchor: b.anchor,
    line: b.line,
    level: 0,
    byteStart: b.byteStart,
    byteEnd: b.byteEnd,
    unitStart: b.unitStart,
    unitEnd: b.unitEnd,
    context: b.sectionTitle,
  }
}

/**
 * Resolve an anchor query against a revision-bound DocumentOutline.
 *
 * Resolution priority (PLAN-053):
 * 1. Explicit anchor (`{#id}` on headings or `^anchor` on headings/blocks).
 * 2. Readable heading text (exact normalized match first, then slug match).
 * 3. Multiple matches -> `status: 'ambiguous'` with full candidate list.
 * 4. Zero matches -> `status: 'missing'`.
 */
export function resolveAnchorTargets(
  outline: DocumentOutline,
  anchorQuery: string,
): AnchorResolution {
  const decoded = decodeAnchorQuery(anchorQuery)
  const normalizedQuery = normalizeAnchorText(decoded)
  if (!normalizedQuery) {
    return {
      status: 'missing',
      query: String(anchorQuery ?? ''),
      normalizedQuery: '',
      matchKind: 'none',
      target: null,
      candidates: [],
    }
  }

  const strippedCaret = decoded.startsWith('^') ? decoded.slice(1).trim() : decoded
  const normExplicit = normalizeAnchorText(strippedCaret)

  // Priority 1: Explicit anchors (`{#id}` and `^anchor`)
  const explicitHits: AnchorCandidate[] = []
  for (const h of outline.headings) {
    if (h.explicitAnchor && normalizeAnchorText(h.explicitAnchor) === normExplicit) {
      explicitHits.push(headingToCandidate(h))
    }
  }
  for (const b of outline.blockAnchors) {
    if (b.anchor && normalizeAnchorText(b.anchor) === normExplicit) {
      explicitHits.push(blockAnchorToCandidate(b))
    }
  }
  if (explicitHits.length === 1) {
    return {
      status: 'unique',
      query: decoded,
      normalizedQuery,
      matchKind: 'explicit',
      target: explicitHits[0],
      candidates: explicitHits,
    }
  }
  if (explicitHits.length > 1) {
    return {
      status: 'ambiguous',
      query: decoded,
      normalizedQuery,
      matchKind: 'explicit',
      target: null,
      candidates: explicitHits,
    }
  }

  // Priority 2: Readable heading text (exact normalized match first)
  const exactHeadingHits: AnchorCandidate[] = []
  for (const h of outline.headings) {
    if (normalizeAnchorText(h.text) === normalizedQuery) {
      exactHeadingHits.push(headingToCandidate(h))
    }
  }
  if (exactHeadingHits.length === 1) {
    return {
      status: 'unique',
      query: decoded,
      normalizedQuery,
      matchKind: 'heading',
      target: exactHeadingHits[0],
      candidates: exactHeadingHits,
    }
  }
  if (exactHeadingHits.length > 1) {
    return {
      status: 'ambiguous',
      query: decoded,
      normalizedQuery,
      matchKind: 'heading',
      target: null,
      candidates: exactHeadingHits,
    }
  }

  // Priority 2b: Slugified heading match (e.g. `#architecture-plan` -> `## Architecture Plan`)
  const querySlug = slugifyHeading(decoded)
  if (querySlug) {
    const slugHits: AnchorCandidate[] = []
    for (const h of outline.headings) {
      if (slugifyHeading(h.text) === querySlug) {
        slugHits.push(headingToCandidate(h))
      }
    }
    if (slugHits.length === 1) {
      return {
        status: 'unique',
        query: decoded,
        normalizedQuery,
        matchKind: 'heading',
        target: slugHits[0],
        candidates: slugHits,
      }
    }
    if (slugHits.length > 1) {
      return {
        status: 'ambiguous',
        query: decoded,
        normalizedQuery,
        matchKind: 'heading',
        target: null,
        candidates: slugHits,
      }
    }
  }

  return {
    status: 'missing',
    query: decoded,
    normalizedQuery,
    matchKind: 'none',
    target: null,
    candidates: [],
  }
}
