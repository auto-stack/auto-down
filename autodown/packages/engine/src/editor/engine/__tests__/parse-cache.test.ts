import { describe, expect, it } from 'vitest'
import {
  byteLengthOf,
  parseSourceMap,
  sourceVersion,
  type SrcDoc,
} from '../../../parser/source-map'
import {
  ParseSession,
  fastByteLength,
  fastSourceVersion,
} from '../parse-cache'

function normalizeDoc(doc: SrcDoc) {
  return {
    format: doc.format,
    version: doc.version,
    byteLength: doc.byteLength,
    bomBytes: doc.bomBytes,
    locatable: doc.locatable,
    errors: doc.errors,
    blocks: doc.blocks.map((b) => ({ kind: b.kind, start: b.start, end: b.end })),
    segments: doc.segments.map((s) => ({
      kind: s.kind,
      start: s.start,
      end: s.end,
      targetStart: s.targetStart,
      targetEnd: s.targetEnd,
      target: s.target,
      block: s.block,
    })),
  }
}

function buildSectionDoc(sectionCount: number, withFrontmatter = true, crlf = false): string {
  const nl = crlf ? '\r\n' : '\n'
  const parts: string[] = []
  if (withFrontmatter) {
    parts.push(`---${nl}title: 性能基准文档${nl}tags:${nl}- perf${nl}- 基准${nl}---`)
  }
  for (let i = 0; i < sectionCount; i++) {
    parts.push(
      `## 第 ${i} 节 Section ${i}${nl}${nl}` +
        `这是第 ${i} 节的中文与 English 混合段落，包含 [[目标页面-${i % 17}]]、\`code_${i}\`、[外链](https://example.com/${i}) 与转义 \\*星号\\* 以及 🚀 emoji。`,
    )
  }
  return parts.join(`${nl}${nl}`) + nl
}

describe('parse-cache (PLAN-051 T-02)', () => {
  it('fastByteLength and fastSourceVersion match source-map bit-for-bit', () => {
    const samples = [
      '',
      'hello world\n',
      '中文内容测试\r\n第二行\r\n',
      '\uFEFF# BOM 标题\n\n含四字节表情 🚀🎉🧪 与 [[双链]]\n',
      'a\uD800b', // lone high surrogate
      'a\uDC00b', // lone low surrogate
      buildSectionDoc(30, true, false),
      buildSectionDoc(15, true, true),
    ]
    for (const s of samples) {
      expect(fastByteLength(s)).toBe(byteLengthOf(s))
      expect(fastSourceVersion(s)).toBe(sourceVersion(s))
    }
  })

  it('hits exact cache on unchanged source and reuses unchanged prefix/suffix on local edits', () => {
    const session = new ParseSession()
    const base = buildSectionDoc(24, true, false)

    const r1 = session.requestParse(1, base, 'ad')
    expect(r1).not.toBeNull()
    expect(r1!.mode).toBe('full')
    expect(normalizeDoc(r1!.doc)).toEqual(normalizeDoc(parseSourceMap(base, 'ad')))

    // Exact cache hit
    const r2 = session.requestParse(2, base, 'ad')
    expect(r2).not.toBeNull()
    expect(r2!.mode).toBe('cache-hit')
    expect(normalizeDoc(r2!.doc)).toEqual(normalizeDoc(parseSourceMap(base, 'ad')))

    // Edit middle section (insert CJK + wikilink + emoji)
    const editedMid = base.replace(
      '这是第 12 节的中文与 English 混合段落',
      '这是第 12 节增量修改后的中文段落（含 [[新增目标]] 与 ✨）',
    )
    const r3 = session.requestParse(3, editedMid, 'ad')
    expect(r3).not.toBeNull()
    expect(r3!.mode).toBe('incremental')
    expect(r3!.reusedBlocks).toBeGreaterThan(20)
    expect(normalizeDoc(r3!.doc)).toEqual(normalizeDoc(parseSourceMap(editedMid, 'ad')))

    // Edit near end of document (suffix minimal, prefix reused)
    const editedTail = editedMid.replace(
      '这是第 23 节的中文与 English 混合段落',
      '这是末节增量修改的文本',
    )
    const r4 = session.requestParse(4, editedTail, 'ad')
    expect(r4).not.toBeNull()
    expect(r4!.mode).toBe('incremental')
    expect(normalizeDoc(r4!.doc)).toEqual(normalizeDoc(parseSourceMap(editedTail, 'ad')))

    // CRLF document incremental edit in .md mode
    const crlfBase = buildSectionDoc(20, true, true)
    session.reset()
    session.requestParse(1, crlfBase, 'md')
    const crlfEdited = crlfBase.replace('Section 10', 'Section 10 Updated 中文')
    const r5 = session.requestParse(2, crlfEdited, 'md')
    expect(r5).not.toBeNull()
    expect(r5!.mode).toBe('incremental')
    expect(normalizeDoc(r5!.doc)).toEqual(normalizeDoc(parseSourceMap(crlfEdited, 'md')))
  })

  it('safely falls back to full parse on frontmatter, fence, or BOM mutations with 100% parity', () => {
    const session = new ParseSession()
    const base = buildSectionDoc(12, true, false)
    session.requestParse(1, base, 'ad')

    // Frontmatter edit -> fallback full
    const fmEdited = base.replace('title: 性能基准文档', 'title: 新标题')
    const rFm = session.requestParse(2, fmEdited, 'ad')
    expect(rFm!.mode).toBe('full')
    expect(normalizeDoc(rFm!.doc)).toEqual(normalizeDoc(parseSourceMap(fmEdited, 'ad')))

    // Code fence inserted in middle -> fallback full (no leaked fence state)
    const fenceEdited = fmEdited.replace(
      '这是第 6 节的中文与 English 混合段落',
      '```ts\nconst x = 1\n```\n这是第 6 节带代码围栏的段落',
    )
    const rFence = session.requestParse(3, fenceEdited, 'ad')
    expect(rFence!.mode).toBe('full')
    expect(normalizeDoc(rFence!.doc)).toEqual(normalizeDoc(parseSourceMap(fenceEdited, 'ad')))

    // Unclosed fence inserted in middle -> fallback full, exact parity
    const unclosed = fmEdited.replace(
      '这是第 6 节的中文与 English 混合段落',
      '```\nunclosed fence body',
    )
    const rUnclosed = session.requestParse(4, unclosed, 'ad')
    expect(rUnclosed!.mode).toBe('full')
    expect(normalizeDoc(rUnclosed!.doc)).toEqual(normalizeDoc(parseSourceMap(unclosed, 'ad')))

    // BOM prepended -> fallback full, exact parity
    const withBom = '\uFEFF' + fmEdited
    const rBom = session.requestParse(5, withBom, 'ad')
    expect(rBom!.mode).toBe('full')
    expect(normalizeDoc(rBom!.doc)).toEqual(normalizeDoc(parseSourceMap(withBom, 'ad')))
  })

  it('preserves 100% parity on 100 KiB and 1 MiB documents with incremental speedup', () => {
    // ~100 KiB document
    const doc100k = buildSectionDoc(520, true, false)
    expect(fastByteLength(doc100k)).toBeGreaterThanOrEqual(95 * 1024)
    const s100 = new ParseSession()
    const init100 = s100.requestParse(1, doc100k, 'ad')!
    expect(init100.mode).toBe('full')

    const edit100 = doc100k.replace('Section 260', 'Section 260 增量编辑验证')
    const inc100 = s100.requestParse(2, edit100, 'ad')!
    const fresh100 = parseSourceMap(edit100, 'ad')
    expect(inc100.mode).toBe('incremental')
    expect(normalizeDoc(inc100.doc)).toEqual(normalizeDoc(fresh100))

    // ~1 MiB document
    const doc1m = buildSectionDoc(5400, true, false)
    expect(fastByteLength(doc1m)).toBeGreaterThanOrEqual(1024 * 1024)
    const s1m = new ParseSession()
    s1m.requestParse(1, doc1m, 'ad')

    const edit1m = doc1m.replace('Section 2700', 'Section 2700 大文档增量校验')
    const inc1m = s1m.requestParse(2, edit1m, 'ad')!
    const fresh1m = parseSourceMap(edit1m, 'ad')
    expect(inc1m.mode).toBe('incremental')
    expect(inc1m.reusedBlocks).toBeGreaterThan(10000)
    expect(normalizeDoc(inc1m.doc)).toEqual(normalizeDoc(fresh1m))
  })

  it('cancels stale scheduled parses and never delivers out-of-order results', async () => {
    const session = new ParseSession()
    const base = buildSectionDoc(12, true, false)
    const delivered: number[] = []

    const h1 = session.scheduleParse(1, base, 'ad', (r) => delivered.push(r.revision), 30)
    const h2 = session.scheduleParse(2, base + '\nrev2\n', 'ad', (r) => delivered.push(r.revision), 20)
    const h3 = session.scheduleParse(3, base + '\nrev3\n', 'ad', (r) => delivered.push(r.revision), 5)

    expect(h1.cancelled).toBe(true)
    expect(h2.cancelled).toBe(true)
    expect(h3.cancelled).toBe(false)

    // Stale synchronous request is rejected immediately
    const staleSync = session.requestParse(2, base, 'ad')
    expect(staleSync).toBeNull()

    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(delivered).toEqual([3])

    // Explicit cancelStale + handle.cancel
    const h4 = session.scheduleParse(4, base + '\nrev4\n', 'ad', (r) => delivered.push(r.revision), 40)
    const cancelled = session.cancelStale(5)
    expect(cancelled).toBe(1)
    expect(h4.cancelled).toBe(true)

    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(delivered).toEqual([3])

    const stats = session.getStats()
    expect(stats.cancelledCount).toBeGreaterThanOrEqual(3)
    expect(stats.staleRejectedCount).toBeGreaterThanOrEqual(1)
    expect(stats.deliveredCount).toBe(1)
  })
})
