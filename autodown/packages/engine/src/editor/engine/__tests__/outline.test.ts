import { describe, expect, it } from 'vitest'
import { extractDocumentOutline, resolveAnchorTargets } from '../outline'

describe('PLAN-053 document outline & anchor resolution', () => {
  it('extracts ATX headings preserving skipped levels and skipping pseudo-headings in code/frontmatter/math', () => {
    const src = [
      '---',
      'title: Frontmatter',
      '# Fake YAML Heading',
      '---',
      '',
      '# 1. Root Title',
      '',
      '### 1.1 Skipped H2 Directly to H3',
      '',
      '```markdown',
      '# Fake Fenced Heading',
      '## Another Fake Heading ^fake-anchor',
      '```',
      '',
      '~~~python',
      '# Fake Tilde Fence Heading',
      '~~~',
      '',
      '    # Fake Indented Code Heading',
      '\t## Fake Tab Indented Heading',
      '',
      '$$',
      '# Fake Math Heading',
      '$$',
      '',
      '```mermaid',
      '# Fake Mermaid Heading',
      '```',
      '',
      'Not a #hashtag heading',
      '',
      '## 2. Architecture {#arch-sec}',
      'Some paragraph with block anchor ^blk-note',
      '',
      '### 2.1 Details ^detail-anchor',
    ].join('\n')

    const outline = extractDocumentOutline(src, 'ad', 7)
    expect(outline.revision).toBe(7)
    expect(outline.locatable).toBe(true)
    expect(outline.headings.map((h) => [h.level, h.text, h.line, h.explicitAnchor])).toEqual([
      [1, '1. Root Title', 6, ''],
      [3, '1.1 Skipped H2 Directly to H3', 8, ''],
      [2, '2. Architecture', 32, 'arch-sec'],
      [3, '2.1 Details', 35, 'detail-anchor'],
    ])

    // Skipped level parent points directly to H1 (no fake H2 invented)
    expect(outline.headings[1].parentIndex).toBe(0)
    expect(outline.headings[1].parentTitle).toBe('1. Root Title')

    // Source text is never mutated; unitStart/unitEnd slice exact raw lines
    expect(src.slice(outline.headings[2].unitStart, outline.headings[2].unitEnd)).toBe(
      '## 2. Architecture {#arch-sec}',
    )
    expect(src.slice(outline.headings[3].unitStart, outline.headings[3].unitEnd)).toBe(
      '### 2.1 Details ^detail-anchor',
    )

    // Block anchor captured outside code blocks (pseudo-anchor in fence skipped)
    expect(outline.blockAnchors).toHaveLength(1)
    expect(outline.blockAnchors[0].anchor).toBe('blk-note')
    expect(outline.blockAnchors[0].line).toBe(33)
    expect(outline.blockAnchors[0].sectionTitle).toBe('2. Architecture')
  })

  it('keeps duplicate headings as distinct entries with parent context and resolves ambiguity', () => {
    const src = [
      '# 指南',
      '',
      '## 2. 核心需求',
      '',
      '### 示例',
      '第一处示例内容',
      '',
      '## 3. 架构方案',
      '',
      '### 示例',
      '第二处示例内容',
      '',
      '### 唯一标题 {#custom-id}',
    ].join('\n')

    const outline = extractDocumentOutline(src, 'md', 3)
    const dups = outline.headings.filter((h) => h.text === '示例')
    expect(dups).toHaveLength(2)
    expect(dups[0].line).toBe(5)
    expect(dups[0].parentTitle).toBe('2. 核心需求')
    expect(dups[0].duplicateTotal).toBe(2)
    expect(dups[0].duplicateIndex).toBe(1)
    expect(dups[1].line).toBe(10)
    expect(dups[1].parentTitle).toBe('3. 架构方案')
    expect(dups[1].duplicateTotal).toBe(2)
    expect(dups[1].duplicateIndex).toBe(2)

    // Ambiguous duplicate heading
    const amb = resolveAnchorTargets(outline, '示例')
    expect(amb.status).toBe('ambiguous')
    expect(amb.target).toBeNull()
    expect(amb.candidates).toHaveLength(2)
    expect(amb.candidates.map((c) => [c.line, c.context])).toEqual([
      [5, '2. 核心需求'],
      [10, '3. 架构方案'],
    ])

    // Explicit anchor takes priority over heading text
    const exp = resolveAnchorTargets(outline, '#custom-id')
    expect(exp.status).toBe('unique')
    expect(exp.matchKind).toBe('explicit')
    expect(exp.target?.line).toBe(13)

    // Unique readable heading match
    const uniq = resolveAnchorTargets(outline, '3. 架构方案')
    expect(uniq.status).toBe('unique')
    expect(uniq.matchKind).toBe('heading')
    expect(uniq.target?.line).toBe(8)

    // Missing anchor
    const miss = resolveAnchorTargets(outline, '不存在的锚点')
    expect(miss.status).toBe('missing')
    expect(miss.target).toBeNull()
    expect(miss.candidates).toHaveLength(0)
  })

  it('gives explicit anchor priority even when another heading shares the same readable text', () => {
    const src = [
      '# overview',
      'First section',
      '',
      '## Different Title {#overview}',
      'Explicitly anchored section',
      '',
      'Paragraph anchored here ^p-note',
    ].join('\n')

    const outline = extractDocumentOutline(src, 'ad', 1)
    const hit = resolveAnchorTargets(outline, 'overview')
    expect(hit.status).toBe('unique')
    expect(hit.matchKind).toBe('explicit')
    expect(hit.target?.line).toBe(4)

    const blk = resolveAnchorTargets(outline, '^p-note')
    expect(blk.status).toBe('unique')
    expect(blk.matchKind).toBe('explicit')
    expect(blk.target?.kind).toBe('block')
    expect(blk.target?.line).toBe(7)
  })

  it('preserves exact byte and UTF-16 ranges with CRLF, BOM, CJK, and emoji', () => {
    const src = '\uFEFF# 标题 🚀\r\n正文内容\r\n## 第二节 {#sec-2}\r\n'
    const outline = extractDocumentOutline(src, 'ad', 2)
    expect(outline.headings).toHaveLength(2)
    expect(outline.headings[0].text).toBe('标题 🚀')
    expect(outline.headings[0].line).toBe(1)
    expect(outline.headings[1].text).toBe('第二节')
    expect(outline.headings[1].explicitAnchor).toBe('sec-2')
    expect(outline.headings[1].line).toBe(3)
    expect(src.slice(outline.headings[1].unitStart, outline.headings[1].unitEnd)).toBe('## 第二节 {#sec-2}')
  })
})
