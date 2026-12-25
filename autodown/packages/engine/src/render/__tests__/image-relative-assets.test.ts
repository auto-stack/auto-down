import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from '@vue/server-renderer'
import { parseDocument } from '../markdown-parser.generated'
import { parse_blocks } from '../../parser/markdown-parser'
import { serialize } from '../../parser/serializer'
import { parseSourceMap } from '../../parser/source-map'
import {
  isRemoteImageUrl,
  renderNodes,
  setImageAssetPolicy,
  type ImageAssetResult,
} from '../render-node'

async function renderMdHtml(md: string): Promise<string> {
  const nodes = parseDocument(md, true)
  const app = createSSRApp({
    render() {
      return h('div', renderNodes(nodes, true))
    },
  })
  return renderToString(app)
}

afterEach(() => {
  setImageAssetPolicy(null)
})

describe('PLAN-054 image title, relative path parsing & safe rendering', () => {
  it('preserves image title distinct from alt in parseDocument, parse_blocks, and serialize', () => {
    const md = '![系统架构图](./assets/arch-diagram.png "图 1：系统架构示意")\n'
    const wnodes = parseDocument(md, true)
    const img = wnodes[0]?.children?.[0]
    expect(img?.type).toBe('image')
    expect(img?.src).toBe('./assets/arch-diagram.png')
    expect(img?.alt).toBe('系统架构图')
    expect(img?.title).toBe('图 1：系统架构示意')

    const blocks = parse_blocks(md, true)
    const span = blocks.children[0]?.inlines[0]
    expect(span?.text).toBe('系统架构图')
    expect(span?.attrs.find((a) => a.key === 'title')?.value).toEqual({ _tag: 'Str', value: '图 1：系统架构示意' })
    expect(serialize(blocks, false)).toBe(md)
  })

  it('parses CJK, spaces, balanced parentheses, angle brackets, and escaped alt in images and source_map', () => {
    const line1 = '![架构 \\[v1\\]](./assets/架构 图 (1).png "图题")'
    const line2 = '![说明](<./assets/中文 目录/图 (2).png> "图 2")'
    const w1 = parseDocument(line1, true)[0]?.children?.[0]
    expect(w1?.type).toBe('image')
    expect(w1?.alt).toBe('架构 \\[v1\\]')
    expect(w1?.src).toBe('./assets/架构 图 (1).png')
    expect(w1?.title).toBe('图题')

    const w2 = parseDocument(line2, true)[0]?.children?.[0]
    expect(w2?.type).toBe('image')
    expect(w2?.alt).toBe('说明')
    expect(w2?.src).toBe('./assets/中文 目录/图 (2).png')
    expect(w2?.title).toBe('图 2')

    const sm = parseSourceMap(line2, 'md')
    const seg = sm.segments.find((s) => s.kind === 'md_image')
    expect(seg).toBeDefined()
    expect(seg?.target).toBe('./assets/中文 目录/图 (2).png')
    const bytes = Buffer.from(line2, 'utf8')
    expect(bytes.subarray(seg!.targetStart, seg!.targetEnd).toString('utf8')).toBe('./assets/中文 目录/图 (2).png')
  })

  it('renders actual title attribute on <img> (never substituting alt) without policy', async () => {
    const htmlWithTitle = await renderMdHtml('![alt-text](./a.png "real-title")')
    expect(htmlWithTitle).toContain('alt="alt-text"')
    expect(htmlWithTitle).toContain('title="real-title"')
    expect(htmlWithTitle).not.toContain('title="alt-text"')

    const htmlNoTitle = await renderMdHtml('![only-alt](./b.png)')
    expect(htmlNoTitle).toContain('alt="only-alt"')
    expect(htmlNoTitle).not.toContain('title="only-alt"')
  })

  it('blocks remote http(s):// and // URLs with zero resolver calls and zero <img> tags', async () => {
    expect(isRemoteImageUrl('https://example.com/a.png')).toBe(true)
    expect(isRemoteImageUrl('http://example.com/a.png')).toBe(true)
    expect(isRemoteImageUrl('//cdn.example.com/a.png')).toBe(true)
    expect(isRemoteImageUrl('./assets/local.png')).toBe(false)

    const resolveAsset = vi.fn((): ImageAssetResult => ({ ok: true, src: 'data:image/png;base64,AA==' }))
    setImageAssetPolicy({ allowRemote: false, resolveAsset })

    const html = await renderMdHtml('![远程图](https://remote.invalid/secret.png "远程标题")')
    expect(resolveAsset).not.toHaveBeenCalled()
    expect(html).not.toContain('<img')
    expect(html).toContain('data-image-state="remote"')
    expect(html).toContain('https://remote.invalid/secret.png')
    expect(html).toContain('alt: 远程图')
    expect(html).toContain('远程标题')
  })

  it('renders resolved local image with distinct data URI and broken placeholder on missing/corrupt asset', async () => {
    setImageAssetPolicy({
      allowRemote: false,
      resolveAsset: (rawSrc): ImageAssetResult => {
        if (rawSrc === './assets/ok.png') {
          return {
            ok: true,
            src: 'data:image/png;base64,iVBORw0KGgo=',
            resolvedPath: 'dirA/assets/ok.png',
            sha256: 'abc123',
          }
        }
        return {
          ok: false,
          errorCode: 'not-found',
          reason: '文件不存在，原文与替代文本已保留',
        }
      },
    })

    const okHtml = await renderMdHtml('![架构图](./assets/ok.png "图 1")')
    expect(okHtml).toContain('data-image-state="loaded"')
    expect(okHtml).toContain('data-resolved-path="dirA/assets/ok.png"')
    expect(okHtml).toContain('data-asset-sha256="abc123"')
    expect(okHtml).toContain('src="data:image/png;base64,iVBORw0KGgo="')
    expect(okHtml).toContain('title="图 1"')

    const brokenHtml = await renderMdHtml('![流程图](./assets/missing.png "缺失标题")')
    expect(brokenHtml).not.toContain('<img')
    expect(brokenHtml).toContain('data-image-state="error"')
    expect(brokenHtml).toContain('data-error-code="not-found"')
    expect(brokenHtml).toContain('alt: 流程图')
    expect(brokenHtml).toContain('./assets/missing.png')
    expect(brokenHtml).toContain('文件不存在，原文与替代文本已保留')
  })
})
