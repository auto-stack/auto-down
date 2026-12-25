// Incremental & Cancellable Source-Map Parse Cache (PLAN-051 T-02).
//
// Wraps PLAN-042 `parseSourceMap(src, format)` without modifying generated
// parser sources, providing:
// 1. Exact cache hit reuse when `(src, format)` is unchanged.
// 2. Safe top-level blank-line prefix/suffix incremental reuse so local edits
//    in 100 KiB - 1 MiB documents only re-parse the modified slice while
//    preserving 100% structural and byte-offset equivalence with a fresh
//    one-shot `parseSourceMap(src, format)`.
// 3. Revision-keyed cancellable `ParseSession` guaranteeing stale in-flight
//    parses are cancelled and NEVER delivered out-of-order.

import {
  SrcBlock,
  SrcDoc,
  SrcSegment,
  parseSourceMap,
} from '../../parser/source-map'
import type { DocFormat } from './lossless-rich-patch'

export type ParseMode = 'cache-hit' | 'incremental' | 'full'

export interface ParseResult {
  revision: number
  format: DocFormat
  doc: SrcDoc
  mode: ParseMode
  elapsedMs: number
  reusedBlocks: number
  reparsedBlocks: number
}

export interface ParseSessionStats {
  totalRequests: number
  deliveredCount: number
  cacheHits: number
  incrementalHits: number
  fullParses: number
  cancelledCount: number
  staleRejectedCount: number
  lastRevision: number
  lastElapsedMs: number
}

export interface CancelHandle {
  readonly revision: number
  readonly cancelled: boolean
  cancel(): void
}

interface CachedParseSnapshot {
  src: string
  format: DocFormat
  doc: SrcDoc
  lines: string[]
  lineStarts: number[]
  totalBytes: number
  fmEndLine: number
}

/** Zero-allocation UTF-8 byte length matching `byteLengthOf` in `source-map.ts`. */
export function fastByteLength(text: string): number {
  let bytes = 0
  const len = text.length
  for (let i = 0; i < len; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x80) {
      bytes += 1
    } else if (code < 0x800) {
      bytes += 2
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < len) {
        const lo = text.charCodeAt(i + 1)
        if (lo >= 0xdc00 && lo <= 0xdfff) {
          i += 1
        }
      }
      bytes += 4
    } else {
      bytes += 3
    }
  }
  return bytes
}

/**
 * Zero-allocation `sourceVersion(src)` matching `source-map.ts` bit-for-bit,
 * avoiding `src.split("")` array allocation on large (100 KiB - 1 MiB) files.
 */
export function fastSourceVersion(src: string): string {
  let h1 = 5381
  let h2 = 5381
  let totalBytes = 0
  const len = src.length
  for (let i = 0; i < len; i++) {
    const code = src.charCodeAt(i)
    let cp = code
    if (code < 0x80) {
      totalBytes += 1
    } else if (code < 0x800) {
      totalBytes += 2
    } else if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < len) {
        const lo = src.charCodeAt(i + 1)
        if (lo >= 0xdc00 && lo <= 0xdfff) {
          cp = 0x10000 + ((code - 0xd800) << 10) + (lo - 0xdc00)
          i += 1
        } else {
          cp = Number.NaN
        }
      } else {
        cp = Number.NaN
      }
      totalBytes += 4
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      cp = 65533
      totalBytes += 3
    } else {
      totalBytes += 3
    }
    h1 = (h1 * 131 + cp) % 1000000007
    h2 = (h2 * 137 + cp) % 998244353
  }
  return `b${totalBytes}:${h1}:${h2}`
}

function trimCR(line: string): string {
  return line.length > 0 && line.charCodeAt(line.length - 1) === 13
    ? line.slice(0, -1)
    : line
}

function isBlankLine(line: string): boolean {
  const s = trimCR(line)
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c !== 32 && c !== 9 && c !== 10 && c !== 13) return false
  }
  return true
}

function lineKey(line: string): string {
  let s = trimCR(line)
  if (s.length > 0 && s.charCodeAt(0) === 0xfeff) {
    s = s.slice(1)
  }
  return s
}

function computeLineStarts(lines: string[]): { starts: number[]; totalBytes: number } {
  const starts = new Array<number>(lines.length)
  let pos = 0
  for (let i = 0; i < lines.length; i++) {
    starts[i] = pos
    pos += fastByteLength(lines[i]) + 1
  }
  const totalBytes = lines.length > 0 ? pos - 1 : 0
  return { starts, totalBytes }
}

function detectFrontmatterEnd(lines: string[]): number {
  if (lines.length === 0) return -1
  if (lineKey(lines[0]) !== '---') return -1
  for (let i = 1; i < lines.length; i++) {
    if (lineKey(lines[i]) === '---') return i
  }
  return -1
}

function makeSnapshot(src: string, format: DocFormat, doc: SrcDoc, preLines?: string[]): CachedParseSnapshot {
  const lines = preLines ?? src.split('\n')
  const { starts, totalBytes } = computeLineStarts(lines)
  return {
    src,
    format,
    doc,
    lines,
    lineStarts: starts,
    totalBytes,
    fmEndLine: detectFrontmatterEnd(lines),
  }
}

/** Check whether a slice of lines contains risky multi-block state transitions. */
function sliceHasBoundaryRisk(lines: string[], from: number, toExclusive: number): boolean {
  for (let i = from; i < toExclusive; i++) {
    const t = trimCR(lines[i]).trimStart()
    if (
      t.startsWith('```') ||
      t.startsWith('~~~') ||
      t.startsWith('$$') ||
      t.startsWith('{:') ||
      t.startsWith('$') ||
      t.startsWith('---') ||
      t.startsWith('===')
    ) {
      return true
    }
  }
  return false
}

/** Find index of first block with `block.start >= bytePos` (or `blocks.length`). */
function lowerBoundBlockStart(blocks: SrcBlock[], bytePos: number): number {
  let lo = 0
  let hi = blocks.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (blocks[mid].start < bytePos) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * Returns true if blank line `lineIdx` is a clean top-level separation point in
 * `snap` (no block or segment spans across `[lineStart, nextLineStart)`).
 */
function isCleanBoundaryLine(snap: CachedParseSnapshot, lineIdx: number): boolean {
  if (lineIdx <= 0 || lineIdx >= snap.lines.length - 1) return false
  if (snap.fmEndLine >= 0 && lineIdx <= snap.fmEndLine + 1) return false
  if (!isBlankLine(snap.lines[lineIdx])) return false

  const lineStart = snap.lineStarts[lineIdx]
  const nextStart = snap.lineStarts[lineIdx + 1]

  const blocks = snap.doc.blocks
  const bIdx = lowerBoundBlockStart(blocks, lineStart)
  // Block immediately before must end strictly before lineStart.
  if (bIdx > 0) {
    const prevBlock = blocks[bIdx - 1]
    if (prevBlock.end > lineStart) return false
    // Conservative guard: avoid splitting immediately after multi-line containers
    // whose loose-list or continuation semantics could merge across a blank line.
    if (
      prevBlock.kind === 'list' ||
      prevBlock.kind === 'blockquote' ||
      prevBlock.kind === 'table' ||
      prevBlock.kind === 'code_block' ||
      prevBlock.kind === 'mermaid' ||
      prevBlock.kind === 'math_block' ||
      prevBlock.kind === 'query' ||
      prevBlock.kind === 'embed'
    ) {
      return false
    }
  }
  // Block at bIdx must start at or after nextStart.
  if (bIdx < blocks.length && blocks[bIdx].start < nextStart) {
    return false
  }
  // Line right after boundary should not be an IAL/setext/continuation line.
  const nextTrim = trimCR(snap.lines[lineIdx + 1]).trimStart()
  if (nextTrim.startsWith('{:') || nextTrim.startsWith('---') || nextTrim.startsWith('===')) {
    return false
  }
  return true
}

function tryIncrementalParse(
  prev: CachedParseSnapshot,
  src: string,
  format: DocFormat,
): { doc: SrcDoc; snapshot: CachedParseSnapshot; reusedBlocks: number; reparsedBlocks: number } | null {
  if (prev.format !== format) return null
  if (!prev.doc.locatable || prev.doc.errors.length > 0) return null
  if (src.includes('\uFEFF') || prev.src.includes('\uFEFF')) return null
  if (prev.doc.blocks.length < 4) return null

  const oldLines = prev.lines
  const newLines = src.split('\n')
  const oldLen = oldLines.length
  const newLen = newLines.length

  // If frontmatter header changed, fall back to full parse.
  const newFmEnd = detectFrontmatterEnd(newLines)
  if (newFmEnd !== prev.fmEndLine) return null

  let commonPrefix = 0
  const maxPrefix = Math.min(oldLen, newLen)
  while (commonPrefix < maxPrefix && oldLines[commonPrefix] === newLines[commonPrefix]) {
    commonPrefix += 1
  }
  if (prev.fmEndLine >= 0 && commonPrefix <= prev.fmEndLine + 1) return null

  let commonSuffix = 0
  const maxSuffix = Math.min(oldLen - commonPrefix, newLen - commonPrefix)
  while (
    commonSuffix < maxSuffix &&
    oldLines[oldLen - 1 - commonSuffix] === newLines[newLen - 1 - commonSuffix]
  ) {
    commonSuffix += 1
  }

  // Locate clean prefix cut line inside [1, commonPrefix - 1].
  let cutPre = -1
  for (let i = commonPrefix - 1; i >= 1; i--) {
    if (isCleanBoundaryLine(prev, i)) {
      cutPre = i
      break
    }
  }

  // Locate clean suffix cut line inside [oldLen - commonSuffix, oldLen - 2].
  let cutSufOld = -1
  const sufStartOld = oldLen - commonSuffix
  for (let i = sufStartOld; i <= oldLen - 2; i++) {
    if (i > cutPre && isCleanBoundaryLine(prev, i)) {
      cutSufOld = i
      break
    }
  }

  // Require meaningful reuse (at least one clean boundary saving >= 25% lines).
  const midStart = cutPre >= 0 ? cutPre : 0
  const midEndNew = cutSufOld >= 0 ? newLen - (oldLen - cutSufOld) + 1 : newLen
  const reusedLines = newLen - (midEndNew - midStart)
  if (reusedLines < 4 || midEndNew - midStart > Math.floor(newLen * 0.85)) {
    return null
  }

  // Conservative boundary safety: no fence/math/IAL/setext markers inside the
  // re-parsed slice so block-level context cannot leak into prefix or suffix.
  if (sliceHasBoundaryRisk(newLines, midStart, midEndNew)) {
    return null
  }
  // Also reject if any old segment spans across cutPre or cutSufOld.
  const cutPreByte = cutPre >= 0 ? prev.lineStarts[cutPre] : 0
  const cutPreNextByte = cutPre >= 0 ? prev.lineStarts[cutPre + 1] : 0
  const cutSufOldByte = cutSufOld >= 0 ? prev.lineStarts[cutSufOld] : prev.totalBytes + 1
  const cutSufOldNextByte = cutSufOld >= 0 ? prev.lineStarts[cutSufOld + 1] : prev.totalBytes + 1

  const oldSegs = prev.doc.segments
  for (let i = 0; i < oldSegs.length; i++) {
    const s = oldSegs[i]
    if (cutPre >= 0 && s.start < cutPreNextByte && s.end > cutPreByte) return null
    if (cutSufOld >= 0 && s.start < cutSufOldNextByte && s.end > cutSufOldByte) return null
  }

  // Parse ONLY the modified middle slice!
  // Note: when cutPre >= 0, newLines[cutPre] is a blank line, so middleSlice
  // starts with an empty/blank line and can NEVER trigger YAML frontmatter.
  const middleSlice = newLines.slice(midStart, midEndNew).join('\n')
  const middleDoc = parseSourceMap(middleSlice, format)
  if (!middleDoc.locatable || middleDoc.errors.length > 0) return null

  // Guard: middleDoc must not end with an open/container block that could merge
  // across the trailing blank line.
  if (middleDoc.blocks.length > 0) {
    const lastMid = middleDoc.blocks[middleDoc.blocks.length - 1]
    if (
      lastMid.kind === 'code_block' ||
      lastMid.kind === 'mermaid' ||
      lastMid.kind === 'math_block' ||
      lastMid.kind === 'list' ||
      lastMid.kind === 'blockquote' ||
      lastMid.kind === 'table' ||
      lastMid.kind === 'query' ||
      lastMid.kind === 'embed'
    ) {
      return null
    }
  }

  // Compute new total bytes & suffix byte delta.
  const newVersion = fastSourceVersion(src)
  const colonIdx = newVersion.indexOf(':')
  const newTotalBytes = Number(newVersion.slice(1, colonIdx))
  const byteDelta = newTotalBytes - prev.totalBytes

  const oldBlocks = prev.doc.blocks
  const preBlockEnd = cutPre >= 0 ? lowerBoundBlockStart(oldBlocks, cutPreByte) : 0
  const sufBlockStart = cutSufOld >= 0 ? lowerBoundBlockStart(oldBlocks, cutSufOldNextByte) : oldBlocks.length

  const mergedBlocks: SrcBlock[] = []
  for (let i = 0; i < preBlockEnd; i++) {
    const b = oldBlocks[i]
    mergedBlocks.push(new SrcBlock(b.kind, b.start, b.end))
  }
  const midBlockOffset = mergedBlocks.length
  for (let i = 0; i < middleDoc.blocks.length; i++) {
    const b = middleDoc.blocks[i]
    mergedBlocks.push(new SrcBlock(b.kind, b.start + cutPreByte, b.end + cutPreByte))
  }
  const sufBlockDelta = mergedBlocks.length - sufBlockStart
  for (let i = sufBlockStart; i < oldBlocks.length; i++) {
    const b = oldBlocks[i]
    mergedBlocks.push(new SrcBlock(b.kind, b.start + byteDelta, b.end + byteDelta))
  }

  const mergedSegs: SrcSegment[] = []
  for (let i = 0; i < oldSegs.length; i++) {
    const s = oldSegs[i]
    if (cutPre >= 0 && s.end <= cutPreByte) {
      mergedSegs.push(new SrcSegment(s.kind, s.start, s.end, s.targetStart, s.targetEnd, s.target, s.block))
    }
  }
  for (let i = 0; i < middleDoc.segments.length; i++) {
    const s = middleDoc.segments[i]
    const hasTarget = s.targetStart > 0 || s.targetEnd > 0
    mergedSegs.push(
      new SrcSegment(
        s.kind,
        s.start + cutPreByte,
        s.end + cutPreByte,
        hasTarget ? s.targetStart + cutPreByte : 0,
        hasTarget ? s.targetEnd + cutPreByte : 0,
        s.target,
        s.block >= 0 ? s.block + midBlockOffset : -1,
      ),
    )
  }
  for (let i = 0; i < oldSegs.length; i++) {
    const s = oldSegs[i]
    if (cutSufOld >= 0 && s.start >= cutSufOldNextByte) {
      const hasTarget = s.targetStart > 0 || s.targetEnd > 0
      mergedSegs.push(
        new SrcSegment(
          s.kind,
          s.start + byteDelta,
          s.end + byteDelta,
          hasTarget ? s.targetStart + byteDelta : 0,
          hasTarget ? s.targetEnd + byteDelta : 0,
          s.target,
          s.block >= 0 ? s.block + sufBlockDelta : -1,
        ),
      )
    }
  }

  const mergedDoc = new SrcDoc(
    format,
    newVersion,
    newTotalBytes,
    0,
    true,
    [],
    mergedBlocks,
    mergedSegs,
  )
  const snapshot = makeSnapshot(src, format, mergedDoc, newLines)
  const reusedBlocks = preBlockEnd + (oldBlocks.length - sufBlockStart)
  return {
    doc: mergedDoc,
    snapshot,
    reusedBlocks,
    reparsedBlocks: middleDoc.blocks.length,
  }
}

interface PendingJob {
  revision: number
  cancelled: boolean
  timer: ReturnType<typeof setTimeout> | null
}

/**
 * Revision-keyed, cancellable incremental parse session for a single document.
 *
 * Guarantees:
 * - Same `(src, format)` hits the cache in O(1).
 * - Local edits reuse unchanged prefix/suffix blocks/segments with 100%
 *   structural equivalence to a fresh `parseSourceMap(src, format)`.
 * - Stale revisions (`revision < latestRevision`) are rejected or cancelled
 *   and NEVER delivered out-of-order.
 */
export class ParseSession {
  private snapshot: CachedParseSnapshot | null = null
  private latestRevision = -1
  private highestDelivered = -1
  private pending = new Set<PendingJob>()
  private stats: ParseSessionStats = {
    totalRequests: 0,
    deliveredCount: 0,
    cacheHits: 0,
    incrementalHits: 0,
    fullParses: 0,
    cancelledCount: 0,
    staleRejectedCount: 0,
    lastRevision: -1,
    lastElapsedMs: 0,
  }

  /**
   * Synchronously parse `src` for `revision`, reusing cached or unchanged
   * prefix/suffix blocks whenever safe. Returns `null` if `revision` is older
   * than an already-accepted revision.
   */
  requestParse(revision: number, src: string, format: DocFormat): ParseResult | null {
    this.stats.totalRequests += 1
    if (revision < this.latestRevision) {
      this.stats.staleRejectedCount += 1
      return null
    }
    this.latestRevision = revision
    this.cancelStale(revision)

    const t0 = performance.now()
    let doc: SrcDoc
    let mode: ParseMode
    let reusedBlocks = 0
    let reparsedBlocks = 0

    if (this.snapshot && this.snapshot.format === format && this.snapshot.src === src) {
      doc = this.snapshot.doc
      mode = 'cache-hit'
      reusedBlocks = doc.blocks.length
      this.stats.cacheHits += 1
    } else {
      const inc = this.snapshot ? tryIncrementalParse(this.snapshot, src, format) : null
      if (inc) {
        doc = inc.doc
        this.snapshot = inc.snapshot
        mode = 'incremental'
        reusedBlocks = inc.reusedBlocks
        reparsedBlocks = inc.reparsedBlocks
        this.stats.incrementalHits += 1
      } else {
        doc = parseSourceMap(src, format)
        this.snapshot = makeSnapshot(src, format, doc)
        mode = 'full'
        reparsedBlocks = doc.blocks.length
        this.stats.fullParses += 1
      }
    }

    const elapsedMs = performance.now() - t0
    this.highestDelivered = Math.max(this.highestDelivered, revision)
    this.stats.deliveredCount += 1
    this.stats.lastRevision = revision
    this.stats.lastElapsedMs = elapsedMs

    return {
      revision,
      format,
      doc,
      mode,
      elapsedMs,
      reusedBlocks,
      reparsedBlocks,
    }
  }

  /**
   * Schedule an asynchronous cancellable parse for `revision`. If a newer
   * revision arrives or `cancelStale` / `handle.cancel()` is invoked before
   * delivery, the callback is NEVER invoked and `cancelledCount` increments.
   */
  scheduleParse(
    revision: number,
    src: string,
    format: DocFormat,
    onResult: (result: ParseResult) => void,
    delayMs = 0,
  ): CancelHandle {
    if (revision < this.latestRevision) {
      this.stats.totalRequests += 1
      this.stats.staleRejectedCount += 1
      return {
        revision,
        cancelled: true,
        cancel() {},
      }
    }
    this.latestRevision = revision
    this.cancelStale(revision)

    const job: PendingJob = {
      revision,
      cancelled: false,
      timer: null,
    }
    this.pending.add(job)

    const run = () => {
      this.pending.delete(job)
      if (job.cancelled || job.revision < this.latestRevision || job.revision < this.highestDelivered) {
        if (!job.cancelled) {
          job.cancelled = true
          this.stats.cancelledCount += 1
        }
        return
      }
      const res = this.requestParse(job.revision, src, format)
      if (res && !job.cancelled && res.revision >= this.latestRevision) {
        onResult(res)
      }
    }

    job.timer = setTimeout(run, Math.max(0, delayMs))

    return {
      revision,
      get cancelled() {
        return job.cancelled
      },
      cancel: () => {
        if (job.cancelled) return
        job.cancelled = true
        if (job.timer !== null) {
          clearTimeout(job.timer)
          job.timer = null
        }
        if (this.pending.delete(job)) {
          this.stats.cancelledCount += 1
        }
      },
    }
  }

  /** Cancel all pending scheduled parses with `revision < minRevision`. */
  cancelStale(minRevision: number): number {
    let count = 0
    for (const job of Array.from(this.pending)) {
      if (job.revision < minRevision && !job.cancelled) {
        job.cancelled = true
        if (job.timer !== null) {
          clearTimeout(job.timer)
          job.timer = null
        }
        this.pending.delete(job)
        this.stats.cancelledCount += 1
        count += 1
      }
    }
    return count
  }

  /** Cancel all pending scheduled parses. */
  cancelAll(): number {
    return this.cancelStale(Number.POSITIVE_INFINITY)
  }

  getStats(): ParseSessionStats {
    return { ...this.stats }
  }

  reset(): void {
    this.cancelAll()
    this.snapshot = null
    this.latestRevision = -1
    this.highestDelivered = -1
    this.stats = {
      totalRequests: 0,
      deliveredCount: 0,
      cacheHits: 0,
      incrementalHits: 0,
      fullParses: 0,
      cancelledCount: 0,
      staleRejectedCount: 0,
      lastRevision: -1,
      lastElapsedMs: 0,
    }
  }
}
