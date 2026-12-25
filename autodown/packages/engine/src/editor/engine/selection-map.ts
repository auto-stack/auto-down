// Selection mapping (plan 024 Phase 1): DOM Range ↔ (blockId, lo, hi) for a
// single rich host. The offset walk is a pure function over a WalkNode tree
// (headless-testable via walkFromMini); the real-DOM side is a thin adapter
// and is pinned by e2e. Cross-block / cross-host selections return null —
// the documented v1 single-block limitation.

export interface WalkNode {
  readonly raw: unknown
  readonly isText: boolean
  readonly text: string
  readonly children: WalkNode[]
}

/** Minimal structural description of a rich host (test / injectable input). */
export interface MiniNode {
  text?: string
  children?: MiniNode[]
}

export function walkFromMini(m: MiniNode): WalkNode {
  if (m.text !== undefined) return { raw: m, isText: true, text: m.text, children: [] }
  return { raw: m, isText: false, text: '', children: (m.children ?? []).map(walkFromMini) }
}

function walkFromDom(n: Node): WalkNode {
  if (n.nodeType === 3) return { raw: n, isText: true, text: n.textContent ?? '', children: [] }
  return { raw: n, isText: false, text: '', children: Array.from(n.childNodes).map(walkFromDom) }
}

interface Leaf {
  node: WalkNode
  start: number
  len: number
}

function textLeaves(root: WalkNode): { leaves: Leaf[]; total: number } {
  const leaves: Leaf[] = []
  let total = 0
  const walk = (n: WalkNode): void => {
    if (n.isText) {
      leaves.push({ node: n, start: total, len: n.text.length })
      total += n.text.length
    } else {
      n.children.forEach(walk)
    }
  }
  walk(root)
  return { leaves, total }
}

function findNode(root: WalkNode, raw: unknown): WalkNode | null {
  if (root.raw === raw) return root
  for (const c of root.children) {
    const hit = findNode(c, raw)
    if (hit) return hit
  }
  return null
}

/** Model offset of a DOM point (container identity + DOM offset). Text nodes
 *  map through their accumulated prefix; element offsets resolve the child
 *  boundary to the nearest text position. -1 = not under this host / no text. */
export function pointOffset(root: WalkNode, containerRaw: unknown, domOffset: number): number {
  const container = findNode(root, containerRaw)
  if (!container) return -1
  const { leaves } = textLeaves(root)
  if (container.isText) {
    const leaf = leaves.find((l) => l.node.raw === containerRaw)
    if (!leaf) return -1
    return leaf.start + Math.max(0, Math.min(domOffset, leaf.len))
  }
  // element container: boundary before children[domOffset]
  const k = Math.max(0, domOffset)
  const after = leaves.find((l) => {
    // is l.node inside container via a child with index >= k?
    let n: WalkNode | undefined = l.node
    let last: WalkNode | undefined
    while (n && n !== container) {
      last = n
      n = parentOf(root, n)
    }
    if (!n || !last) return false
    return container.children.indexOf(last) >= k
  })
  if (after) return after.start
  // boundary sits after all of container's text
  const inside = leaves.filter((l) => containsRaw(container, l.node.raw))
  if (inside.length === 0) return -1
  const last = inside[inside.length - 1]
  return last.start + last.len
}

function parentOf(root: WalkNode, target: WalkNode): WalkNode | undefined {
  for (const c of root.children) {
    if (c === target) return root
    const hit = parentOf(c, target)
    if (hit) return hit
  }
  return undefined
}

function containsRaw(root: WalkNode, raw: unknown): boolean {
  return !!findNode(root, raw)
}

/** DOM anchor for a model offset: {raw text node, inner offset}. Boundaries
 *  anchor at the end of the earlier leaf. Null only for a textless host. */
export function offsetPoint(root: WalkNode, offset: number): { raw: unknown; inner: number } | null {
  const { leaves, total } = textLeaves(root)
  if (leaves.length === 0) return null
  const o = Math.max(0, Math.min(offset, total))
  for (const l of leaves) {
    if (o <= l.start + l.len) return { raw: l.node.raw, inner: o - l.start }
  }
  const last = leaves[leaves.length - 1]
  return { raw: last.node.raw, inner: last.len }
}

export interface BlockRange {
  blockId: string
  lo: number
  hi: number
}

/** Current window selection as a single-host block range; null when the
 *  selection is empty, outside the host, or crosses hosts (v1: single-block). */
export function domRangeToBlockRange(hostEl: HTMLElement, blockId: string): BlockRange | null {
  const sel = typeof window === 'undefined' ? null : window.getSelection()
  if (!sel || sel.rangeCount === 0) return null
  const range = sel.getRangeAt(0)
  if (range.collapsed) return null
  if (!hostEl.contains(range.startContainer) || !hostEl.contains(range.endContainer)) return null
  const root = walkFromDom(hostEl)
  const lo = pointOffset(root, range.startContainer, range.startOffset)
  const hi = pointOffset(root, range.endContainer, range.endOffset)
  if (lo < 0 || hi < 0) return null
  return { blockId, lo: Math.min(lo, hi), hi: Math.max(lo, hi) }
}

/** Reverse mapping: build a DOM Range for [lo, hi) inside the host. */
export function blockRangeToDomRange(hostEl: HTMLElement, lo: number, hi: number): Range {
  const root = walkFromDom(hostEl)
  const doc = hostEl.ownerDocument
  const range = doc.createRange()
  const a = offsetPoint(root, Math.min(lo, hi))
  const b = offsetPoint(root, Math.max(lo, hi))
  if (!a || !b) {
    range.selectNodeContents(hostEl)
    return range
  }
  range.setStart(a.raw as Node, a.inner)
  range.setEnd(b.raw as Node, b.inner)
  return range
}

// ---------------------------------------------------------------------------
// PLAN-049: Pure source-range ↔ UTF-16 offset mapping & revision-bound
// literal search / non-overlapping Replace All (zero DOM dependencies).
// ---------------------------------------------------------------------------

export interface SourceByteRange {
  startByte: number
  endByte: number
}

export interface Utf16Range {
  startUtf16: number
  endUtf16: number
}

export interface DirectionalOffsetRange {
  anchor: number
  head: number
}

export interface SourceMatch {
  index: number
  startUtf16: number
  endUtf16: number
  startByte: number
  endByte: number
  /** 0-based line number */
  line: number
  /** 0-based UTF-16 column on `line` */
  col: number
  text: string
}

export interface FindMatchesResult {
  revision: number
  query: string
  matches: SourceMatch[]
}

export interface SourceReplacePatch {
  fromUtf16: number
  toUtf16: number
  fromByte: number
  toByte: number
  insert: string
}

export interface ReplaceAllPlan {
  ok: boolean
  reason: 'ok' | 'empty-query' | 'stale-revision' | 'no-matches'
  revision: number
  count: number
  /** Reverse-ordered non-overlapping patches (highest offset first). */
  patches: SourceReplacePatch[]
  resultText: string
}

export interface SingleReplacePlan {
  ok: boolean
  reason: 'ok' | 'stale-revision' | 'no-match' | 'stale-content' | 'out-of-bounds'
  revision: number
  patch: SourceReplacePatch | null
  resultText: string
}

function utf8LenOfCodePoint(cp: number): number {
  if (cp <= 0x7f) return 1
  if (cp <= 0x7ff) return 2
  if (cp <= 0xffff) return 3
  return 4
}

/** Clamp a UTF-16 offset into [0, source.length] without splitting a surrogate pair. */
export function clampUtf16Boundary(source: string, offset: number): number {
  const len = source.length
  let pos = Number.isFinite(offset) ? Math.trunc(offset) : 0
  if (pos <= 0) return 0
  if (pos >= len) return len
  const code = source.charCodeAt(pos)
  // Low surrogate preceded by high surrogate -> snap to start of code point
  if (code >= 0xdc00 && code <= 0xdfff && pos > 0) {
    const prev = source.charCodeAt(pos - 1)
    if (prev >= 0xd800 && prev <= 0xdbff) return pos - 1
  }
  return pos
}

/** Convert a UTF-8 byte offset in `source` to a UTF-16 code unit offset.
 *  Mid-code-point offsets snap cleanly to the starting boundary of that code point;
 *  out-of-range offsets clamp to [0, source.length]. */
export function utf8ByteToUtf16(source: string, byteOffset: number): number {
  if (!Number.isFinite(byteOffset) || byteOffset <= 0) return 0
  const target = Math.trunc(byteOffset)
  let bytes = 0
  let u16 = 0
  const len = source.length
  while (u16 < len) {
    if (bytes >= target) return u16
    const cp = source.codePointAt(u16)!
    const bLen = utf8LenOfCodePoint(cp)
    const uLen = cp > 0xffff ? 2 : 1
    if (bytes + bLen > target) {
      // Target falls inside this multi-byte UTF-8 sequence -> snap to char start.
      return u16
    }
    bytes += bLen
    u16 += uLen
  }
  return len
}

/** Convert a UTF-16 code unit offset in `source` to a UTF-8 byte offset.
 *  Low-surrogate mid-char offsets snap to the starting code point boundary. */
export function utf16ToUtf8Byte(source: string, utf16Offset: number): number {
  const target = clampUtf16Boundary(source, utf16Offset)
  let bytes = 0
  let u16 = 0
  while (u16 < target) {
    const cp = source.codePointAt(u16)!
    bytes += utf8LenOfCodePoint(cp)
    u16 += cp > 0xffff ? 2 : 1
  }
  return bytes
}

/** Map an ordered UTF-8 byte range to UTF-16 offsets. */
export function sourceRangeToUtf16(source: string, range: SourceByteRange): Utf16Range {
  const a = utf8ByteToUtf16(source, Math.min(range.startByte, range.endByte))
  const b = utf8ByteToUtf16(source, Math.max(range.startByte, range.endByte))
  return { startUtf16: a, endUtf16: b }
}

/** Map an ordered UTF-16 range to UTF-8 byte offsets. */
export function utf16RangeToSource(source: string, range: Utf16Range): SourceByteRange {
  const a = utf16ToUtf8Byte(source, Math.min(range.startUtf16, range.endUtf16))
  const b = utf16ToUtf8Byte(source, Math.max(range.startUtf16, range.endUtf16))
  return { startByte: a, endByte: b }
}

/** Clamp a directional (anchor, head) UTF-16 selection into `source` while
 *  preserving selection direction (including backward selection anchor > head)
 *  and never splitting a surrogate pair. */
export function clampDirectionalRange(
  source: string,
  anchor: number,
  head: number,
): DirectionalOffsetRange {
  return {
    anchor: clampUtf16Boundary(source, anchor),
    head: clampUtf16Boundary(source, head),
  }
}

/** Build a folded lowercase view of `source` with exact UTF-16 index mapping
 *  back to original `source` offsets (handles length-changing case folds safely). */
function buildCaseFoldMap(source: string): { folded: string; toOrig: number[] } {
  const lower = source.toLowerCase()
  if (lower.length === source.length) {
    const toOrig = new Array<number>(source.length + 1)
    for (let i = 0; i <= source.length; i++) toOrig[i] = i
    return { folded: lower, toOrig }
  }
  let folded = ''
  const toOrig: number[] = []
  let i = 0
  while (i < source.length) {
    const cp = source.codePointAt(i)!
    const step = cp > 0xffff ? 2 : 1
    const piece = source.slice(i, i + step).toLowerCase()
    for (let k = 0; k < piece.length; k++) {
      toOrig.push(i)
    }
    folded += piece
    i += step
  }
  toOrig.push(source.length)
  return { folded, toOrig }
}

/** Literal (non-regex) non-overlapping search over raw source text.
 *  Supports case-sensitive/insensitive matching, UTF-8/CJK/emoji/CRLF/multiline,
 *  and optional UTF-16 scope restriction `[from, to]`. */
export function findLiteralMatchesInSource(
  source: string,
  query: string,
  opts?: {
    caseSensitive?: boolean
    scope?: { from: number; to: number } | null
    revision?: number
  },
): FindMatchesResult {
  const revision = opts?.revision ?? 0
  if (!query) {
    return { revision, query: '', matches: [] }
  }
  const caseSensitive = opts?.caseSensitive ?? false
  let scopeStart = 0
  let scopeEnd = source.length
  if (opts?.scope) {
    const lo = clampUtf16Boundary(source, Math.min(opts.scope.from, opts.scope.to))
    const hi = clampUtf16Boundary(source, Math.max(opts.scope.from, opts.scope.to))
    scopeStart = lo
    scopeEnd = hi
  }
  if (scopeEnd <= scopeStart) {
    return { revision, query, matches: [] }
  }

  const slice = source.slice(scopeStart, scopeEnd)
  const rawRanges: Array<{ start: number; end: number }> = []

  if (caseSensitive) {
    let pos = 0
    while (pos <= slice.length - query.length) {
      const hit = slice.indexOf(query, pos)
      if (hit < 0) break
      rawRanges.push({ start: scopeStart + hit, end: scopeStart + hit + query.length })
      pos = hit + query.length
    }
  } else {
    const needle = query.toLowerCase()
    if (needle.length > 0) {
      const { folded, toOrig } = buildCaseFoldMap(slice)
      let pos = 0
      while (pos <= folded.length - needle.length) {
        const hit = folded.indexOf(needle, pos)
        if (hit < 0) break
        const origStart = scopeStart + toOrig[hit]
        const origEnd = scopeStart + toOrig[hit + needle.length]
        if (origEnd > origStart) {
          rawRanges.push({ start: origStart, end: origEnd })
        }
        pos = hit + needle.length
      }
    }
  }

  // Single linear pass to compute line, col, and exact UTF-8 byte offsets for all matches.
  const matches: SourceMatch[] = []
  let u16 = 0
  let bytePos = 0
  let line = 0
  let lineStartU16 = 0
  const advanceTo = (target: number): void => {
    while (u16 < target) {
      const cp = source.codePointAt(u16)!
      const uLen = cp > 0xffff ? 2 : 1
      bytePos += utf8LenOfCodePoint(cp)
      u16 += uLen
      if (cp === 0x0a) {
        line += 1
        lineStartU16 = u16
      }
    }
  }

  for (let idx = 0; idx < rawRanges.length; idx++) {
    const { start, end } = rawRanges[idx]
    advanceTo(start)
    const startByte = bytePos
    const matchLine = line
    const matchCol = start - lineStartU16
    advanceTo(end)
    const endByte = bytePos
    matches.push({
      index: idx,
      startUtf16: start,
      endUtf16: end,
      startByte,
      endByte,
      line: matchLine,
      col: matchCol,
      text: source.slice(start, end),
    })
  }

  return { revision, query, matches }
}

/** Plan a revision-bound single replacement on one verified match. */
export function computeSingleReplacePatch(
  source: string,
  match: SourceMatch | null,
  replacement: string,
  opts: { expectedRevision: number; currentRevision: number },
): SingleReplacePlan {
  if (opts.expectedRevision !== opts.currentRevision) {
    return {
      ok: false,
      reason: 'stale-revision',
      revision: opts.currentRevision,
      patch: null,
      resultText: source,
    }
  }
  if (!match) {
    return {
      ok: false,
      reason: 'no-match',
      revision: opts.currentRevision,
      patch: null,
      resultText: source,
    }
  }
  if (
    match.startUtf16 < 0 ||
    match.endUtf16 > source.length ||
    match.startUtf16 >= match.endUtf16
  ) {
    return {
      ok: false,
      reason: 'out-of-bounds',
      revision: opts.currentRevision,
      patch: null,
      resultText: source,
    }
  }
  if (source.slice(match.startUtf16, match.endUtf16) !== match.text) {
    return {
      ok: false,
      reason: 'stale-content',
      revision: opts.currentRevision,
      patch: null,
      resultText: source,
    }
  }
  const patch: SourceReplacePatch = {
    fromUtf16: match.startUtf16,
    toUtf16: match.endUtf16,
    fromByte: match.startByte,
    toByte: match.endByte,
    insert: replacement,
  }
  const resultText =
    source.slice(0, match.startUtf16) + replacement + source.slice(match.endUtf16)
  return {
    ok: true,
    reason: 'ok',
    revision: opts.currentRevision,
    patch,
    resultText,
  }
}

/** Plan a revision-bound non-overlapping Replace All in reverse offset order.
 *  Guarantees zero edits on empty query, stale revision, or zero matches, and
 *  never double-replaces when `replacement` contains `query` (e.g. "foo" -> "foobar"). */
export function computeNonOverlappingReplaceAllPatches(
  source: string,
  query: string,
  replacement: string,
  opts: {
    expectedRevision: number
    currentRevision: number
    caseSensitive?: boolean
    scope?: { from: number; to: number } | null
  },
): ReplaceAllPlan {
  if (!query) {
    return {
      ok: false,
      reason: 'empty-query',
      revision: opts.currentRevision,
      count: 0,
      patches: [],
      resultText: source,
    }
  }
  if (opts.expectedRevision !== opts.currentRevision) {
    return {
      ok: false,
      reason: 'stale-revision',
      revision: opts.currentRevision,
      count: 0,
      patches: [],
      resultText: source,
    }
  }
  const found = findLiteralMatchesInSource(source, query, {
    caseSensitive: opts.caseSensitive,
    scope: opts.scope,
    revision: opts.currentRevision,
  })
  if (found.matches.length === 0) {
    return {
      ok: false,
      reason: 'no-matches',
      revision: opts.currentRevision,
      count: 0,
      patches: [],
      resultText: source,
    }
  }
  // Reverse order (descending offset) so sequential or atomic application
  // never shifts earlier coordinates or re-scans inserted replacement text.
  const patches: SourceReplacePatch[] = []
  let resultText = source
  for (let i = found.matches.length - 1; i >= 0; i--) {
    const m = found.matches[i]
    patches.push({
      fromUtf16: m.startUtf16,
      toUtf16: m.endUtf16,
      fromByte: m.startByte,
      toByte: m.endByte,
      insert: replacement,
    })
    resultText = resultText.slice(0, m.startUtf16) + replacement + resultText.slice(m.endUtf16)
  }
  return {
    ok: true,
    reason: 'ok',
    revision: opts.currentRevision,
    count: patches.length,
    patches,
    resultText,
  }
}
