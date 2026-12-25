import { describe, expect, it } from 'vitest'
import {
  clampDirectionalRange,
  clampUtf16Boundary,
  computeNonOverlappingReplaceAllPatches,
  computeSingleReplacePatch,
  findLiteralMatchesInSource,
  sourceRangeToUtf16,
  utf16RangeToSource,
  utf16ToUtf8Byte,
  utf8ByteToUtf16,
} from '../selection-map'

describe('PLAN-049 selection-map source offset mapping & replace planning', () => {
  it('maps UTF-8 bytes <-> UTF-16 code units accurately across ASCII, CJK, emoji and CRLF', () => {
    const src = 'Hi中文🚀!\r\n第二行'
    const enc = new TextEncoder()
    // 'Hi' (2 bytes, 2 u16), '中' (3 bytes, 1 u16), '文' (3 bytes, 1 u16), '🚀' (4 bytes, 2 u16), '!' (1 byte, 1 u16)
    expect(utf16ToUtf8Byte(src, 0)).toBe(0)
    expect(utf16ToUtf8Byte(src, 2)).toBe(2) // before '中'
    expect(utf16ToUtf8Byte(src, 3)).toBe(5) // before '文'
    expect(utf16ToUtf8Byte(src, 4)).toBe(8) // before '🚀'
    expect(utf16ToUtf8Byte(src, 6)).toBe(12) // after '🚀'
    expect(utf16ToUtf8Byte(src, src.length)).toBe(enc.encode(src).byteLength)

    // Mid-surrogate snaps safely to emoji start
    expect(clampUtf16Boundary(src, 5)).toBe(4)
    expect(utf16ToUtf8Byte(src, 5)).toBe(8)

    // Reverse: UTF-8 -> UTF-16 including mid-char byte offsets
    expect(utf8ByteToUtf16(src, 0)).toBe(0)
    expect(utf8ByteToUtf16(src, 2)).toBe(2)
    expect(utf8ByteToUtf16(src, 3)).toBe(2) // inside '中' -> snaps to start
    expect(utf8ByteToUtf16(src, 5)).toBe(3)
    expect(utf8ByteToUtf16(src, 8)).toBe(4)
    expect(utf8ByteToUtf16(src, 10)).toBe(4) // inside '🚀' -> snaps to start
    expect(utf8ByteToUtf16(src, 12)).toBe(6)
    expect(utf8ByteToUtf16(src, 999)).toBe(src.length)

    // Range roundtrip
    const byteRange = utf16RangeToSource(src, { startUtf16: 2, endUtf16: 6 })
    expect(byteRange).toEqual({ startByte: 2, endByte: 12 })
    expect(sourceRangeToUtf16(src, byteRange)).toEqual({ startUtf16: 2, endUtf16: 6 })
  })

  it('clamps directional selections preserving backward direction (anchor > head)', () => {
    const src = '前🚀后'
    const back = clampDirectionalRange(src, 100, 2)
    expect(back).toEqual({ anchor: src.length, head: 1 }) // low surrogate at 2 snaps to 1
    expect(back.anchor).toBeGreaterThan(back.head)

    const shortened = clampDirectionalRange('短', 50, 20)
    expect(shortened).toEqual({ anchor: 1, head: 1 })
  })

  it('finds literal non-overlapping matches with case toggle, CJK, emoji, multiline, and scope', () => {
    const src = 'Alpha 原文🚀\nalpha 原文🚀\naaaa 原文🚀'
    const ci = findLiteralMatchesInSource(src, 'alpha', { caseSensitive: false, revision: 3 })
    expect(ci.revision).toBe(3)
    expect(ci.matches.map((m) => [m.line, m.col, m.text])).toEqual([
      [0, 0, 'Alpha'],
      [1, 0, 'alpha'],
    ])

    const cs = findLiteralMatchesInSource(src, 'alpha', { caseSensitive: true, revision: 3 })
    expect(cs.matches.map((m) => [m.line, m.col, m.text])).toEqual([[1, 0, 'alpha']])

    // Non-overlapping: 'aa' in 'aaaa' -> 2 non-overlapping hits
    const nonOverlap = findLiteralMatchesInSource(src, 'aa', { caseSensitive: true })
    expect(nonOverlap.matches).toHaveLength(2)
    expect(nonOverlap.matches[1].startUtf16).toBe(nonOverlap.matches[0].endUtf16)

    // Emoji + CJK match with exact byte offsets
    const cjk = findLiteralMatchesInSource(src, '原文🚀', { caseSensitive: true })
    expect(cjk.matches).toHaveLength(3)
    expect(new TextEncoder().encode(src.slice(0, cjk.matches[1].startUtf16)).byteLength).toBe(
      cjk.matches[1].startByte,
    )

    // Selection scope restricts strictly to [from, to]
    const line1Start = src.indexOf('\n') + 1
    const line2Start = src.indexOf('\n', line1Start) + 1
    const scoped = findLiteralMatchesInSource(src, '原文🚀', {
      scope: { from: line2Start, to: line1Start }, // backward scope normalized
    })
    expect(scoped.matches).toHaveLength(1)
    expect(scoped.matches[0].line).toBe(1)

    // Empty query -> 0 matches
    expect(findLiteralMatchesInSource(src, '').matches).toEqual([])
  })

  it('plans revision-bound single replace and reverse-order Replace All without double replacement', () => {
    const src = 'foo bar foo baz foo'
    // Replacement contains query: "foo" -> "foobar" must replace each original occurrence ONCE
    const plan = computeNonOverlappingReplaceAllPatches(src, 'foo', 'foobar', {
      expectedRevision: 7,
      currentRevision: 7,
      caseSensitive: true,
    })
    expect(plan.ok).toBe(true)
    expect(plan.count).toBe(3)
    expect(plan.resultText).toBe('foobar bar foobar baz foobar')
    // Reverse order check
    expect(plan.patches[0].fromUtf16).toBeGreaterThan(plan.patches[1].fromUtf16)
    expect(plan.patches[1].fromUtf16).toBeGreaterThan(plan.patches[2].fromUtf16)

    // Guards: empty query, stale revision, zero matches -> zero writes
    expect(
      computeNonOverlappingReplaceAllPatches(src, '', 'x', {
        expectedRevision: 7,
        currentRevision: 7,
      }),
    ).toMatchObject({ ok: false, reason: 'empty-query', count: 0, patches: [], resultText: src })

    expect(
      computeNonOverlappingReplaceAllPatches(src, 'foo', 'x', {
        expectedRevision: 6,
        currentRevision: 7,
      }),
    ).toMatchObject({ ok: false, reason: 'stale-revision', count: 0, patches: [], resultText: src })

    expect(
      computeNonOverlappingReplaceAllPatches(src, 'missing', 'x', {
        expectedRevision: 7,
        currentRevision: 7,
      }),
    ).toMatchObject({ ok: false, reason: 'no-matches', count: 0, patches: [], resultText: src })

    // Single replace: valid vs stale revision vs stale content
    const hits = findLiteralMatchesInSource(src, 'foo', { revision: 7 }).matches
    const singleOk = computeSingleReplacePatch(src, hits[1], 'QUX', {
      expectedRevision: 7,
      currentRevision: 7,
    })
    expect(singleOk.ok).toBe(true)
    expect(singleOk.resultText).toBe('foo bar QUX baz foo')

    const singleStale = computeSingleReplacePatch(src, hits[1], 'QUX', {
      expectedRevision: 7,
      currentRevision: 8,
    })
    expect(singleStale).toMatchObject({ ok: false, reason: 'stale-revision', patch: null, resultText: src })

    const singleEdited = computeSingleReplacePatch('foo bar XXX baz foo', hits[1], 'QUX', {
      expectedRevision: 7,
      currentRevision: 7,
    })
    expect(singleEdited).toMatchObject({ ok: false, reason: 'stale-content', patch: null })
  })
})
