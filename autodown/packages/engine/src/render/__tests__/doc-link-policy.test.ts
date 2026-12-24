// Document link policy (auto-jade PLAN-046): the read-only preview's two
// grammars stay distinct. Markdown keeps `[[..]]` literal and routes only
// relative standard links to the host (raw href); AutoDown keeps wiki links.
// The 042 source map is the oracle for which source ranges are links, code
// or escapes — the renderer must agree with it on the same sample.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { VNode } from 'vue'
import { renderNodes } from '../render-node'
import { registerWikilinkOpener } from '../wikilink-opener'
import { isExternalHref, setDocLinkPolicy } from '../doc-link-policy'
import { parseSourceMap } from '../../parser/source-map'

function findClass(vnode: VNode, cls: string): any | null {
  let found: any = null
  const walk = (v: any): void => {
    if (!v || typeof v !== 'object' || found) return
    if (v.type === 'span' && v.props?.class === cls) {
      found = v
      return
    }
    if (v.type === 'a' && v.props?.class === cls) {
      found = v
      return
    }
    const kids = v.children
    if (Array.isArray(kids)) for (const k of kids) walk(k)
    else if (kids && typeof kids === 'object' && Array.isArray((kids as any).default)) {
      for (const k of (kids as any).default()) walk(k)
    }
  }
  walk(vnode)
  return found
}

function paragraph(...inner: unknown[]): VNode {
  return renderNodes([{ type: 'paragraph', children: inner }], true)[0]!
}

afterEach(() => {
  setDocLinkPolicy(null)
  registerWikilinkOpener(null)
})

describe('document link policy', () => {
  it('no policy = legacy: [[Target]] renders the wiki-link label', () => {
    setDocLinkPolicy(null)
    expect(findClass(paragraph({ type: 'wikilink', title: 'A' }), 'autodown-wikilink-label')).not.toBeNull()
  })

  it("format 'ad' keeps wiki links and an inert click without opener", () => {
    setDocLinkPolicy({ format: 'ad' })
    const label = findClass(paragraph({ type: 'wikilink', title: 'A' }), 'autodown-wikilink-label')
    expect(label).not.toBeNull()
    const open = vi.fn()
    registerWikilinkOpener(open)
    label.props.onClick({ stopPropagation: vi.fn() })
    expect(open).toHaveBeenCalledWith('A', undefined)
  })

  it("format 'md' keeps [[Target#anchor]] literal: source text, no click handler", () => {
    const open = vi.fn()
    registerWikilinkOpener(open)
    setDocLinkPolicy({ format: 'md' })
    const vnode = paragraph({ type: 'text', content: '见 ' }, { type: 'wikilink', title: 'A#sec' })
    expect(findClass(vnode, 'autodown-wikilink-label')).toBeNull()
    const literal = findClass(vnode, 'autodown-wikilink-literal')
    expect(literal).not.toBeNull()
    expect(literal.children).toEqual(['[[A#sec]]'])
    expect(literal.props.onClick).toBeUndefined()
    expect(open).not.toHaveBeenCalled()
  })

  it('md format routes a relative standard link to the host with the raw href', () => {
    const onLink = vi.fn()
    setDocLinkPolicy({ format: 'md', openDocLink: onLink })
    const a = findClass(paragraph({ type: 'link', href: './b.md?q=1#sec', children: [] }), 'link-node')
    expect(a).not.toBeNull()
    expect(a.props.target).toBeUndefined()
    const click = { preventDefault: vi.fn(), stopPropagation: vi.fn() }
    a.props.onClick(click)
    expect(onLink).toHaveBeenCalledWith('./b.md?q=1#sec')
    expect(click.preventDefault).toHaveBeenCalled()
  })

  it('external URLs keep the plain external anchor and never reach the host', () => {
    const onLink = vi.fn()
    setDocLinkPolicy({ format: 'md', openDocLink: onLink })
    for (const href of ['https://example.com/x', 'http://a.b', 'mailto:a@b.c', '//cdn.example/x']) {
      const a = findClass(paragraph({ type: 'link', href, children: [] }), 'link-node')
      expect(a.props.target).toBe('_blank')
      expect(a.props.onClick).toBeUndefined()
    }
    expect(isExternalHref('sub/page.md')).toBe(false)
    expect(isExternalHref('#sec')).toBe(false)
    expect(isExternalHref('../up.md#a')).toBe(false)
    expect(onLink).not.toHaveBeenCalled()
  })

  it("format 'ad' with a host handler: a wiki link click reaches the host as (title, blockId)", () => {
    const onWiki = vi.fn()
    setDocLinkPolicy({ format: 'ad', openWikiLink: onWiki })
    const label = findClass(paragraph({ type: 'wikilink', title: 'A#sec' }), 'autodown-wikilink-label')
    label.props.onClick({ stopPropagation: vi.fn() })
    expect(onWiki).toHaveBeenCalledWith('A', 'sec')
  })

  it("format 'md': a host wiki handler never fires — literal has no click path", () => {
    const onWiki = vi.fn()
    setDocLinkPolicy({ format: 'md', openWikiLink: onWiki })
    const literal = findClass(paragraph({ type: 'wikilink', title: 'A' }), 'autodown-wikilink-literal')
    expect(literal.props.onClick).toBeUndefined()
    expect(onWiki).not.toHaveBeenCalled()
  })

  it('without a host handler, relative links keep the plain anchor (no crash)', () => {
    setDocLinkPolicy({ format: 'md' })
    const a = findClass(paragraph({ type: 'link', href: 'b.md', children: [] }), 'link-node')
    expect(a.props.target).toBe('_blank')
    expect(a.props.onClick).toBeUndefined()
  })

  it('042 source map agrees: code, escapes and fences hold no wiki/md link ranges', () => {
    const src = [
      '# 标题',
      '',
      '正文 [[A]] 与 [相对](./b.md#sec)。',
      '',
      '`[[B]]` 与 `[[C#x]]`',
      '',
      '\\[\\[D\\]\\]',
      '',
      '```md',
      '[[E]] [f](g.md)',
      '```',
      '',
      '[外](https://example.com)',
    ].join('\n')
    const doc = parseSourceMap(src, 'md')
    const segs = doc.segments
    const kindAt = (k: string) => segs.filter((s) => s.kind === k)
    // Segment ranges cover the whole link; `target` is the inner text
    // (wiki link name / link destination) as 042 reports it.
    const targets = (k: string) => kindAt(k).map((s) => s.target)
    expect(targets('wiki_link')).toEqual(['A'])
    expect(targets('md_link')).toEqual(['./b.md#sec', 'https://example.com'])
    const covered = (s: { start: number; end: number }) =>
      segs.some(
        (o) => (o.kind === 'code' || o.kind === 'escape') && o.start <= s.start && s.end <= o.end,
      )
    for (const s of [...kindAt('wiki_link'), ...kindAt('md_link')]) {
      expect(covered(s)).toBe(false)
    }
  })
})
