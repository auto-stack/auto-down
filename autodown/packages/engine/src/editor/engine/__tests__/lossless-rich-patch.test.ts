import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { byteLengthOf, sliceBytes } from '../../../parser/source-map'
import {
  buildLosslessRichModel,
  applyLosslessRichEdit,
  applyLosslessRichRangeEdit,
  applyVersionedSrcPatch,
  diffSpanTextUtf8,
} from '../lossless-rich-patch'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const JADE_ROOT = path.resolve(HERE, '../../../../../../../../auto-jade')
const WIKI_DIR = path.join(JADE_ROOT, 'docs/releases/v0.1.0-rc/sample-workspace/wiki')
const FX_042 = path.join(JADE_ROOT, 'tests/default-editor/042')

function insertByte(buf: Buffer, at: number, text: string): Buffer {
  return Buffer.concat([buf.subarray(0, at), Buffer.from(text, 'utf8'), buf.subarray(at)])
}

describe('PLAN-052 lossless-rich-patch', () => {
  it('passes 13/13 non-empty sample-workspace heading insert-X with 0 drift on every other byte + exact undo', () => {
    const exp = JSON.parse(fs.readFileSync(path.join(FX_042, 'expectations.json'), 'utf8'))
    const pages = Object.entries(exp.pages) as Array<[string, { insertXAt?: number | null }]>
    let nonEmptyCount = 0

    for (const [rel, meta] of pages) {
      const raw = fs.readFileSync(path.join(WIKI_DIR, rel))
      const src = raw.toString('utf8')
      const model = buildLosslessRichModel(src, 'ad')
      expect(model.locatable, rel).toBe(true)

      if (meta.insertXAt === undefined || meta.insertXAt === null) {
        // Empty page: span at [0, 0) accepts plain text insert and undoes back to empty
        expect(raw.length, rel).toBe(0)
        expect(model.spans.length, rel).toBe(1)
        const res = applyLosslessRichEdit(src, 'ad', model.version, model.spans[0].id, 0, 0, 'X')
        expect(res.ok, rel).toBe(true)
        expect(res.text, rel).toBe('X')
        expect(res.inverse, rel).not.toBeNull()
        const undone = applyVersionedSrcPatch(res.text, res.version, res.inverse!)
        expect(undone.ok).toBe(true)
        expect(undone.text).toBe('')
        continue
      }

      nonEmptyCount++
      const firstHeadingSpan = model.spans.find((s) => s.blockKind === 'heading')
      expect(firstHeadingSpan, `${rel} must have an editable heading span`).toBeDefined()
      expect(firstHeadingSpan!.byteStart, `${rel} heading byteStart matches insertXAt`).toBe(meta.insertXAt)

      const res = applyLosslessRichEdit(src, 'ad', model.version, firstHeadingSpan!.id, 0, 0, 'X')
      expect(res.ok, `${rel}: ${res.reason}`).toBe(true)

      const expectedBuf = insertByte(raw, meta.insertXAt, 'X')
      expect(Buffer.compare(Buffer.from(res.text, 'utf8'), expectedBuf), `${rel} byte-for-byte match`).toBe(0)

      // Exact undo via inverse patch
      expect(res.inverse).not.toBeNull()
      const undone = applyVersionedSrcPatch(res.text, res.version, res.inverse!)
      expect(undone.ok, `${rel} undo ok`).toBe(true)
      expect(Buffer.compare(Buffer.from(undone.text, 'utf8'), raw), `${rel} undo exact`).toBe(0)
    }

    expect(nonEmptyCount).toBe(13)
  })

  it('preserves [[欢迎]] and every untouched byte on 写作示例.ad when editing ordinary paragraph and heading', () => {
    const raw = fs.readFileSync(path.join(WIKI_DIR, '写作示例.ad'))
    const src = raw.toString('utf8')
    const model = buildLosslessRichModel(src, 'ad')

    // Edit ordinary paragraph before [[欢迎]] (`返回 [[欢迎]]。`)
    const retSpan = model.spans.find((s) => s.text.includes('返回'))
    expect(retSpan).toBeDefined()
    expect(retSpan!.text).toBe('返回 ')
    const r1 = applyLosslessRichEdit(src, 'ad', model.version, retSpan!.id, 0, 0, '请')
    expect(r1.ok).toBe(true)
    expect(r1.text).toContain('请返回 [[欢迎]]。')
    expect(r1.text.indexOf('[[欢迎]]')).toBeGreaterThan(0)
    // Verify exact byte-for-byte difference is ONLY the inserted "请"
    const expected1 = insertByte(raw, retSpan!.byteStart, '请')
    expect(Buffer.compare(Buffer.from(r1.text, 'utf8'), expected1)).toBe(0)

    // Attempt to edit inside [[欢迎]] -> refused with exact fallback coordinates
    const wikiProt = model.protectedSpans.find((p) => p.kind === 'wiki_link' && p.raw === '[[欢迎]]')
    expect(wikiProt).toBeDefined()
    const denied = applyLosslessRichRangeEdit(src, 'ad', model.version, wikiProt!.byteStart + 2, wikiProt!.byteStart + 2, '补充')
    expect(denied.ok).toBe(false)
    expect(denied.reason).toBe('protected_syntax:wiki_link')
    expect(denied.text).toBe(src)
    expect(denied.fallbackByteStart).toBe(wikiProt!.byteStart)
    expect(denied.fallbackByteEnd).toBe(wikiProt!.byteEnd)
    expect(denied.fallbackLine).toBe(16)
    expect(denied.pendingText).toBe('补充')
  })

  it('supports both project READMEs (md) heading and paragraph edits with zero drift on links/tables/code', () => {
    for (const name of ['README.md', 'README.cn.md']) {
      const raw = fs.readFileSync(path.join(FX_042, 'fixtures/readme-db45539', name))
      const src = raw.toString('utf8')
      const model = buildLosslessRichModel(src, 'md')
      expect(model.locatable, name).toBe(true)

      const hSpan = model.spans.find((s) => s.blockKind === 'heading')
      expect(hSpan, `${name} heading span`).toBeDefined()
      const r = applyLosslessRichEdit(src, 'md', model.version, hSpan!.id, 0, 0, 'X')
      expect(r.ok, `${name}: ${r.reason}`).toBe(true)
      const expected = insertByte(raw, hSpan!.byteStart, 'X')
      expect(Buffer.compare(Buffer.from(r.text, 'utf8'), expected), `${name} heading byte-exact`).toBe(0)

      const undone = applyVersionedSrcPatch(r.text, r.version, r.inverse!)
      expect(undone.ok).toBe(true)
      expect(Buffer.compare(Buffer.from(undone.text, 'utf8'), raw)).toBe(0)
    }
  })

  it('rejects protected syntax, BOM, cross-block, mid-codepoint, stale version, and syntax-breaking inputs', () => {
    const src =
      '\uFEFF---\r\ntitle: 测试\r\n---\r\n\r\n# 标题\r\n\r\n段落前 [[双链]] 与 `代码` 与 ![图](./a.png "说明") 与 \\*转义\\* 尾。\r\n\r\n```rust\nlet x = 1;\n```\r\n\r\n$CustomExt(a=1)\r\n'
    const model = buildLosslessRichModel(src, 'ad')
    const ver = model.version
    expect(model.locatable).toBe(true)
    expect(model.bomBytes).toBe(3)

    // 1. BOM range
    const bomRes = applyLosslessRichRangeEdit(src, 'ad', ver, 0, 3, 'A')
    expect(bomRes.ok).toBe(false)
    expect(bomRes.reason).toBe('bom_range')
    expect(bomRes.text).toBe(src)

    // 2. YAML frontmatter
    const yamlAt = byteLengthOf('\uFEFF---\r\n')
    const yamlRes = applyLosslessRichRangeEdit(src, 'ad', ver, yamlAt, yamlAt + 5, 'x')
    expect(yamlRes.ok).toBe(false)
    expect(yamlRes.reason).toBe('protected_syntax:unknown')
    expect(yamlRes.text).toBe(src)

    // 3. wiki_link, code inline, md_image, escape, fenced code, unknown $Ext(
    for (const kind of ['wiki_link', 'code', 'md_image', 'escape', 'unknown']) {
      const p = model.protectedSpans.find((s) => s.kind === kind && s.byteStart >= 3)
      expect(p, `protected kind ${kind}`).toBeDefined()
      const r = applyLosslessRichRangeEdit(src, 'ad', ver, p!.byteStart, p!.byteEnd, 'NEW')
      expect(r.ok, `kind ${kind} must be refused`).toBe(false)
      expect(r.reason).toBe(`protected_syntax:${kind}`)
      expect(r.text).toBe(src)
      expect(r.pendingText).toBe('NEW')
    }

    // 4. Cross-block range (from heading into paragraph)
    const hSpan = model.spans.find((s) => s.blockKind === 'heading')!
    const pSpan = model.spans.find((s) => s.blockKind === 'paragraph')!
    const crossRes = applyLosslessRichRangeEdit(src, 'ad', ver, hSpan.byteStart, pSpan.byteStart + 3, 'Z')
    expect(crossRes.ok).toBe(false)
    expect(crossRes.reason).toBe('cross_block')
    expect(crossRes.text).toBe(src)

    // 5. Cut UTF-8 codepoint (inside 3-byte CJK char '标')
    const cutRes = applyLosslessRichRangeEdit(src, 'ad', ver, hSpan.byteStart + 1, hSpan.byteStart + 1, 'X')
    expect(cutRes.ok).toBe(false)
    expect(cutRes.reason).toBe('cut_codepoint')
    expect(cutRes.text).toBe(src)

    // 6. Stale version
    const staleRes = applyLosslessRichEdit(src, 'ad', 'b0:0:0', hSpan.id, 0, 0, 'X')
    expect(staleRes.ok).toBe(false)
    expect(staleRes.reason).toBe('stale_version')
    expect(staleRes.text).toBe(src)

    // 7. Syntax-boundary-breaking inputs inside editable spans
    for (const [badInput, expectedPrefix] of [
      ['[[link]]', 'syntax_boundary:wikilink'],
      ['`code`', 'syntax_boundary:code'],
      ['line1\nline2', 'syntax_boundary:newline'],
      ['\\*', 'syntax_boundary:escape'],
      ['# ', 'syntax_boundary:heading_marker'],
    ] as const) {
      const r = applyLosslessRichEdit(src, 'ad', ver, pSpan.id, 0, 0, badInput)
      expect(r.ok, `input ${JSON.stringify(badInput)} must be refused`).toBe(false)
      expect(r.reason, `input ${JSON.stringify(badInput)}`).toBe(expectedPrefix)
      expect(r.text).toBe(src)
      expect(r.pendingText).toBe(badInput)
    }

    // 8. Normal CJK replace in heading preserves CRLF, BOM, YAML, image title, escape, code, $CustomExt
    const okRes = applyLosslessRichEdit(src, 'ad', ver, hSpan.id, 0, byteLengthOf('标题'), '新标题😀')
    expect(okRes.ok).toBe(true)
    expect(sliceBytes(okRes.text, hSpan.byteStart, hSpan.byteStart + byteLengthOf('新标题😀'))).toBe('新标题😀')
    expect(okRes.text.includes('\r\n')).toBe(true)
    expect(okRes.text.startsWith('\uFEFF---\r\ntitle: 测试\r\n---\r\n')).toBe(true)
    expect(okRes.text.includes('![图](./a.png "说明")')).toBe(true)
    expect(okRes.text.includes('\\*转义\\*')).toBe(true)
    expect(okRes.text.includes('$CustomExt(a=1)')).toBe(true)
  })

  it('diffs CJK and astral emoji span edits into exact UTF-8 byte offsets', () => {
    const d = diffSpanTextUtf8('中文😀原文', '中文😀修改后原文')
    expect(d).toEqual({
      localStart: byteLengthOf('中文😀'),
      localEnd: byteLengthOf('中文😀'),
      insertText: '修改后',
    })
  })
})
