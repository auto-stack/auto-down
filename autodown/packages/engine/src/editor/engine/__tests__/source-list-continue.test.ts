import { describe, expect, it } from 'vitest'
import {
  applySourceEnter,
  computeSourceEnter,
  isInsideFencedCodeBlock,
} from '../source-list-continue'

describe('source-list-continue (PLAN-048)', () => {
  it('continues unordered lists (-, *, +) with preserved indent', () => {
    expect(applySourceEnter('- 第一项', 5).text).toBe('- 第一项\n- ')
    expect(applySourceEnter('  * 缩进项', 7).text).toBe('  * 缩进项\n  * ')
    expect(applySourceEnter('\t+ tab项', 7).text).toBe('\t+ tab项\n\t+ ')
  })

  it('continues ordered lists and increments item numbers (. and ))', () => {
    const r1 = applySourceEnter('1. 第一项', 6)
    expect(r1.text).toBe('1. 第一项\n2. ')
    expect(r1.edit?.kind).toBe('continue-ordered')

    const r2 = applySourceEnter('  9) 第九项', 8)
    expect(r2.text).toBe('  9) 第九项\n  10) ')
  })

  it('continues task lists as unchecked (- [ ] ) even from checked items', () => {
    const r1 = applySourceEnter('- [ ] 待办事项', 10)
    expect(r1.text).toBe('- [ ] 待办事项\n- [ ] ')
    expect(r1.edit?.kind).toBe('continue-task')

    const r2 = applySourceEnter('  - [x] 已完成', 11)
    expect(r2.text).toBe('  - [x] 已完成\n  - [ ] ')

    const r3 = applySourceEnter('- [X] 大写完成', 10)
    expect(r3.text).toBe('- [X] 大写完成\n- [ ] ')
  })

  it('continues single and nested blockquotes', () => {
    expect(applySourceEnter('> 引用正文', 6).text).toBe('> 引用正文\n> ')
    expect(applySourceEnter('> > 嵌套引用', 8).text).toBe('> > 嵌套引用\n> > ')
  })

  it('splits mid-line content cleanly into the continued item', () => {
    const src = '- [ ] 前半后半'
    const r = applySourceEnter(src, 8) // between 前半 and 后半
    expect(r.text).toBe('- [ ] 前半\n- [ ] 后半')
    expect(r.caret).toBe('- [ ] 前半\n- [ ] '.length)
  })

  it('exits list or blockquote on empty item', () => {
    for (const marker of ['- ', '* ', '+ ', '1. ', '2) ', '- [ ] ', '- [x] ', '> ', '> > ']) {
      const r = applySourceEnter(marker, marker.length)
      expect(r.text, `exit for ${JSON.stringify(marker)}`).toBe('')
      expect(r.caret).toBe(0)
      expect(r.edit?.kind).toBe('exit')
    }
  })

  it('does NOT continue inside fenced code blocks (``` or ~~~)', () => {
    expect(isInsideFencedCodeBlock(['```md'])).toBe(true)
    expect(isInsideFencedCodeBlock(['```md', '- item', '```'])).toBe(false)
    expect(isInsideFencedCodeBlock(['~~~'])).toBe(true)
    expect(isInsideFencedCodeBlock(['~~~', '> quote', '~~~'])).toBe(false)

    const insideBacktick = '```md\n- 代码中的列表'
    const r1 = applySourceEnter(insideBacktick, insideBacktick.length)
    expect(r1.edit).toBeNull()
    expect(r1.text).toBe('```md\n- 代码中的列表\n')

    const insideTilde = '~~~\n> 代码中的引用'
    const r2 = applySourceEnter(insideTilde, insideTilde.length)
    expect(r2.edit).toBeNull()
    expect(r2.text).toBe('~~~\n> 代码中的引用\n')

    const afterClose = '```\n- inside\n```\n- outside'
    const r3 = applySourceEnter(afterClose, afterClose.length)
    expect(r3.text).toBe('```\n- inside\n```\n- outside\n- ')
  })

  it('ignores thematic breaks and caret placed before marker', () => {
    expect(computeSourceEnter([], '- - -', 5)).toBeNull()
    expect(computeSourceEnter([], '---', 3)).toBeNull()
    expect(computeSourceEnter([], '- item', 0)).toBeNull()
  })

  it('preserves CRLF lineBreak when requested', () => {
    const r = applySourceEnter('- 条目一', 5, '\r\n')
    expect(r.text).toBe('- 条目一\r\n- ')
  })
})
