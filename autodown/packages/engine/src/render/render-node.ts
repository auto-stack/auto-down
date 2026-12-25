// Node tree -> VNode renderer for the self-hosted MarkdownRender
// (plan 008, Phase 3; registry-driven since plan 017 Phase 2).
//
// Block-level dispatch goes through the panel registry: the palette map
// (auto/palette_map.at, single source) resolves the block type to a panel
// spec, panel-registry resolves the spec to a renderer (custom → builtin →
// degrade). Inline rendering and the streaming typewriter budget stay here.
//
// The DOM shape mirrors what the retired markstream-vue renderer produced
// (node-slot/node-content wrappers, data-node-type, pre[data-language],
// table-node, embedded markdown-renderer containers) so downstream chrome
// (scroll sync via .node-slot, code-header injection via
// pre[data-language], CSS overrides) keeps working unchanged.

import { defineComponent, h, onBeforeUnmount, ref, watch, type VNode } from 'vue'
import { resolvePanelRenderer, specForNode, type RevealBudget } from './panel-registry'
import { openWikilink } from './wikilink-opener'
import {
  hasDocLinkHandler,
  isExternalHref,
  openDocLink,
  openPolicyWikilink,
  wikilinksAreLinks,
} from './doc-link-policy'
import { renderKatexPreview } from './preview'
// side effect only: block-widget-panels registers the family widgets' view
// faces on the registry custom slot (plan 033 T5 renderCodeblockPanel's
// replacement; the Table slot joined at plan 037 T3 — tablePanel retired).
// It must be pulled in OUTSIDE the panel-registry ↔ builtin-panels import
// cycle, and render-node is the dispatch point every rendering consumer
// loads anyway.
import './block-widget-panels'

export type { RevealBudget } from './panel-registry'

// PLAN-054: Relative image asset resolution & safe remote-URL blocking hook.
export type ImageAssetResult = {
  ok: boolean
  src?: string
  resolvedPath?: string
  sha256?: string
  mime?: string
  errorCode?: string
  reason?: string
}

export type ImageAssetPolicy = {
  /** When false (default), remote http(s):// and // URLs are never auto-fetched. */
  allowRemote?: boolean
  resolveAsset: (rawSrc: string) => Promise<ImageAssetResult> | ImageAssetResult
}

let imageAssetPolicy: ImageAssetPolicy | null = null

export function setImageAssetPolicy(policy: ImageAssetPolicy | null): void {
  imageAssetPolicy = policy
}

export function currentImageAssetPolicy(): ImageAssetPolicy | null {
  return imageAssetPolicy
}

function activeImagePolicy(): ImageAssetPolicy | null {
  if (imageAssetPolicy) return imageAssetPolicy
  const g = typeof globalThis !== 'undefined' ? (globalThis as any).__autodownImageAssetPolicy : null
  if (g && typeof g.resolveAsset === 'function') return g as ImageAssetPolicy
  return null
}

/** Remote network URLs (http:, https:, ftp:, protocol-relative //) must never
 *  be auto-fetched when remote loading is unauthorized. */
export function isRemoteImageUrl(rawSrc: string): boolean {
  const s = (rawSrc ?? '').trim()
  if (s.startsWith('//')) return true
  return /^(?:https?|ftp):/i.test(s)
}

const ImageNodeView = defineComponent({
  name: 'AutodownImageNodeView',
  props: {
    src: { type: String, default: '' },
    alt: { type: String, default: '' },
    title: { type: String, default: '' },
  },
  setup(props) {
    const state = ref<'loading' | 'loaded' | 'error' | 'remote'>('loading')
    const resolvedSrc = ref('')
    const resolvedPath = ref('')
    const assetSha256 = ref('')
    const errorCode = ref('')
    const errorReason = ref('')
    let alive = true
    let reqSeq = 0

    const runResolve = () => {
      const policy = activeImagePolicy()
      const raw = props.src ?? ''
      if (!policy) {
        state.value = 'loaded'
        resolvedSrc.value = raw
        resolvedPath.value = raw
        assetSha256.value = ''
        errorCode.value = ''
        errorReason.value = ''
        return
      }
      if (isRemoteImageUrl(raw) && !policy.allowRemote) {
        state.value = 'remote'
        resolvedSrc.value = ''
        resolvedPath.value = ''
        assetSha256.value = ''
        errorCode.value = 'remote-blocked'
        errorReason.value = '远程图片未获授权，仅显示地址（不自动联网）'
        return
      }
      const seq = ++reqSeq
      state.value = 'loading'
      errorCode.value = ''
      errorReason.value = ''
      try {
        const resOrPromise = policy.resolveAsset(raw)
        const applyResult = (res: ImageAssetResult) => {
          if (!alive || seq !== reqSeq) return
          if (res && res.ok && res.src) {
            state.value = 'loaded'
            resolvedSrc.value = res.src
            resolvedPath.value = res.resolvedPath ?? raw
            assetSha256.value = res.sha256 ?? ''
            errorCode.value = ''
            errorReason.value = ''
          } else {
            state.value = 'error'
            resolvedSrc.value = ''
            resolvedPath.value = res?.resolvedPath ?? ''
            assetSha256.value = ''
            errorCode.value = res?.errorCode ?? 'load-failed'
            errorReason.value = res?.reason ?? '文件不存在，原文与替代文本已保留'
          }
        }
        if (resOrPromise && typeof (resOrPromise as Promise<ImageAssetResult>).then === 'function') {
          ;(resOrPromise as Promise<ImageAssetResult>).then(applyResult, (err: any) => {
            if (!alive || seq !== reqSeq) return
            state.value = 'error'
            errorCode.value = 'resolve-error'
            errorReason.value = String(err?.message || '图片读取失败，原文与替代文本已保留')
          })
        } else {
          applyResult(resOrPromise as ImageAssetResult)
        }
      } catch (err: any) {
        state.value = 'error'
        errorCode.value = 'resolve-error'
        errorReason.value = String(err?.message || '图片读取失败，原文与替代文本已保留')
      }
    }

    watch(() => props.src, runResolve, { immediate: true })
    onBeforeUnmount(() => {
      alive = false
      reqSeq++
    })

    const onImgError = () => {
      state.value = 'error'
      errorCode.value = 'decode-error'
      errorReason.value = '图片损坏或无法解码，原文与替代文本已保留'
    }

    return () => {
      const titleAttr = props.title ? props.title : undefined
      if (state.value === 'remote') {
        return h(
          'span',
          {
            class: 'image-node-container image-node-remote',
            'data-image-state': 'remote',
            'data-image-src': props.src,
            'data-image-alt': props.alt,
            'data-image-title': props.title || undefined,
            title: titleAttr,
            style:
              'display:inline-flex;flex-direction:column;gap:4px;padding:10px 14px;border:1px dashed rgba(148,163,184,0.45);border-radius:8px;background:rgba(30,41,59,0.35);max-width:100%;',
          },
          [
            props.alt
              ? h(
                  'span',
                  {
                    class: 'image-node__alt-badge',
                    style: 'font-size:11px;opacity:0.85;',
                  },
                  `alt: ${props.alt}`,
                )
              : null,
            h(
              'span',
              {
                class: 'image-node__path',
                style: 'font-family:monospace;font-size:12px;word-break:break-all;',
              },
              props.src,
            ),
            h(
              'span',
              {
                class: 'image-node__reason',
                style: 'font-size:12px;color:#94a3b8;',
              },
              errorReason.value,
            ),
            props.title
              ? h('span', { class: 'image-node__caption', style: 'font-size:12px;opacity:0.8;' }, props.title)
              : null,
          ].filter(Boolean) as VNode[],
        )
      }
      if (state.value === 'error') {
        return h(
          'span',
          {
            class: 'image-node-container image-node-broken',
            'data-image-state': 'error',
            'data-image-src': props.src,
            'data-image-alt': props.alt,
            'data-image-title': props.title || undefined,
            'data-error-code': errorCode.value,
            title: titleAttr,
            style:
              'display:inline-flex;flex-direction:column;gap:4px;padding:12px 16px;border:1px solid rgba(239,68,68,0.45);border-radius:8px;background:rgba(127,29,29,0.2);max-width:100%;',
          },
          [
            props.alt
              ? h(
                  'span',
                  {
                    class: 'image-node__alt-badge',
                    style:
                      'align-self:flex-end;font-size:11px;padding:2px 6px;border-radius:4px;background:rgba(239,68,68,0.18);color:#fca5a5;',
                  },
                  `alt: ${props.alt}`,
                )
              : null,
            h(
              'span',
              {
                class: 'image-node__path',
                style: 'font-family:monospace;font-size:12px;word-break:break-all;',
              },
              props.src,
            ),
            h(
              'span',
              {
                class: 'image-node__reason',
                style: 'font-size:12px;color:#f87171;',
              },
              errorReason.value,
            ),
            props.title
              ? h('span', { class: 'image-node__caption', style: 'font-size:12px;opacity:0.8;' }, props.title)
              : null,
          ].filter(Boolean) as VNode[],
        )
      }
      if (state.value === 'loading') {
        return h(
          'span',
          {
            class: 'image-node-container image-node-loading',
            'data-image-state': 'loading',
            'data-image-src': props.src,
            'data-image-alt': props.alt,
            'data-image-title': props.title || undefined,
          },
          [h('span', { class: 'image-node__loading-text' }, `正在加载图片：${props.src}`)],
        )
      }
      return h(
        'span',
        {
          class: 'image-node-container image-node-ready',
          'data-image-state': 'loaded',
          'data-image-src': props.src,
          'data-resolved-path': resolvedPath.value,
          'data-asset-sha256': assetSha256.value || undefined,
          'data-image-title': props.title || undefined,
          style: 'display:inline-flex;flex-direction:column;gap:4px;max-width:100%;',
        },
        [
          h('img', {
            src: resolvedSrc.value,
            alt: props.alt,
            title: titleAttr,
            class: 'image-node__img',
            loading: 'lazy',
            onError: onImgError,
          }),
          props.title
            ? h(
                'span',
                {
                  class: 'image-node__caption',
                  style: 'font-size:12px;text-align:center;opacity:0.8;',
                },
                props.title,
              )
            : null,
        ].filter(Boolean) as VNode[],
      )
    }
  },
})

export function renderNodes(nodes: any[], final: boolean | undefined, reveal?: number): VNode[] {
  const budget =
    reveal !== undefined && Number.isFinite(reveal) ? { remaining: reveal } : undefined
  return (nodes ?? []).map((node: any, i: number) => {
    // the typewriter budget applies only to the LAST top-level node
    const isLast = i === nodes.length - 1
    return renderBlockNode(node, i, final, isLast ? budget : undefined)
  })
}

/** Block-level node: wraps the element in node-slot / node-content. */
function renderBlockNode(node: any, index: number, final: boolean | undefined, budget?: RevealBudget): VNode {
  return h('div', { class: 'node-slot', 'data-node-index': String(index), 'data-node-type': node.type }, [
    h('div', { class: 'node-content' }, [renderNodeElement(node, final, budget)]),
  ])
}

/** Nested block content (li body, quote body, table cells) renders as an
 *  embedded markdown-renderer whose entries carry their own slots. */
function renderEmbedded(children: any[], final: boolean | undefined, budget?: RevealBudget): VNode {
  const inner = (children ?? []).map((node: any, i: number) => {
    const isLast = i === (children?.length ?? 0) - 1
    return renderBlockNode(node, i, final, isLast ? budget : undefined)
  })
  // root class dropped the legacy `markstream-vue` segment in plan 017
  // Phase 3 — the only sanctioned DOM break (see the plan); consumers
  // audited clean (demo/jade-garden), musk noted as a plan 020 item
  return h('div', { class: 'markdown-renderer' }, inner)
}

function renderInlineChildren(children: any[] | undefined, final: boolean | undefined, budget?: RevealBudget): VNode[] {
  return (children ?? []).map((child: any) => renderInlineNode(child, final, budget))
}

function inlineFallbackText(node: any): string {
  return node.content ?? node.code ?? ''
}

function clipText(text: string, budget?: RevealBudget): string {
  if (!budget) return text
  if (budget.remaining <= 0) return ''
  const clip = budget.remaining >= text.length ? text : text.slice(0, budget.remaining)
  budget.remaining -= clip.length
  return clip
}

function renderInlineNode(node: any, final: boolean | undefined, budget?: RevealBudget): VNode {
  switch (node.type) {
    case 'text':
      return h('span', { class: 'whitespace-pre-wrap break-words text-node' }, [h('span', clipText(node.content, budget))])
    case 'strong':
      return h('strong', { class: 'strong-node' }, renderInlineChildren(node.children, final, budget))
    case 'emphasis':
      return h('em', { class: 'emphasis-node' }, renderInlineChildren(node.children, final, budget))
    case 'underline':
      return h('u', { class: 'underline-node' }, renderInlineChildren(node.children, final, budget))
    case 'strikethrough':
      return h('del', { class: 'strikethrough-node' }, renderInlineChildren(node.children, final, budget))
    case 'inline_code':
      return h('code', { class: 'inline-code' }, [h('span', node.code)])
    case 'link': {
      // auto-jade PLAN-046: a relative document target inside the workspace
      // is routed to the app's link handler (raw href — path, query and
      // anchor untouched); anything else keeps the plain external anchor.
      const href = node.href ?? ''
      if (hasDocLinkHandler() && !isExternalHref(href)) {
        return h(
          'a',
          {
            class: 'link-node',
            href,
            title: node.title ?? undefined,
            'data-doc-link': '',
            onClick: (ev: MouseEvent) => {
              ev.preventDefault()
              ev.stopPropagation()
              openDocLink(href)
            },
          },
          renderInlineChildren(node.children, final, budget)
        )
      }
      return h(
        'a',
        {
          class: 'link-node',
          href,
          title: node.title ?? undefined,
          target: '_blank',
          rel: 'noopener noreferrer',
        },
        renderInlineChildren(node.children, final, budget)
      )
    }
    case 'image': {
      const rawSrc = node.src ?? ''
      const alt = node.alt ?? ''
      const title = node.title && node.title.length > 0 ? node.title : ''
      if (activeImagePolicy()) {
        return h(ImageNodeView, {
          key: `img:${rawSrc}:${title}`,
          src: rawSrc,
          alt,
          title,
        })
      }
      return h('span', { class: 'image-node-container' }, [
        h('img', {
          src: rawSrc,
          alt,
          title: title || undefined,
          class: 'image-node__img',
          loading: 'lazy',
        }),
      ])
    }
    case 'hardbreak':
      return h('br')
    case 'math_inline': {
      // plan 036 T6: the 031 artifact contract's inline variant —
      // renderKatexPreview at displayMode=false; success injects the katex
      // html into the carrier span, failure degrades to the source literal
      // with the error as the hover hint (math block panel idiom). Atomic
      // under the streaming budget (the image precedent).
      const src = node.code ?? ''
      const res = renderKatexPreview(src, false)
      if (res.error === '') {
        return h('span', { class: 'autodown-math-inline', 'data-math-src': src }, [
          h('span', { class: 'math-inline-render', innerHTML: res.html }),
        ])
      }
      return h(
        'span',
        {
          class: 'autodown-math-inline autodown-math-error',
          'data-math-src': src,
          title: res.error,
        },
        [src],
      )
    }
    case 'wikilink': {
      // plan 036 T5: the parser lifts `[[inner]]` into a wikilink node and
      // the renderer emits the frozen DOM contract the retired 020 decorator
      // produced (span.autodown-wikilink-label[data-wikilink-title], label =
      // title or title#block, click stops propagation and hands the split
      // payload to the app-facing opener). Raw inner keeps `#` out of the
      // title slot; whitespace trims like the old regex did.
      const raw = node.title ?? ''
      // auto-jade PLAN-046: Markdown keeps `[[..]]` literal — the source
      // text is shown and nothing is emitted (no library extension unless
      // the host chose the AutoDown format explicitly).
      if (!wikilinksAreLinks()) {
        return h('span', { class: 'autodown-wikilink-literal', 'data-wikilink-title': raw }, [
          `[[${raw}]]`,
        ])
      }
      const hash = raw.indexOf('#')
      const title = (hash >= 0 ? raw.slice(0, hash) : raw).trim()
      const blockId = hash >= 0 ? raw.slice(hash + 1).trim() : undefined
      const label = blockId ? `${title}#${blockId}` : title
      return h(
        'span',
        {
          class: 'autodown-wikilink-label',
          'data-wikilink-title': title,
          onClick: (ev: MouseEvent) => {
            ev.stopPropagation()
            openWikilink(title, blockId)
            openPolicyWikilink(title, blockId)
          },
        },
        label,
      )
    }
    default:
      return h('span', { class: 'whitespace-pre-wrap break-words text-node' }, [
        h('span', inlineFallbackText(node)),
      ])
  }
}

/** Registry dispatch: palette map resolves the panel spec, the registry
 *  resolves the renderer (custom → builtin), unregistered extension panels
 *  and unknown types degrade to the unknown-node div. */
function renderNodeElement(node: any, final: boolean | undefined, budget?: RevealBudget): VNode {
  const spec = specForNode(node)
  const renderer = resolvePanelRenderer(spec)
  if (renderer) {
    return renderer({ node, final, budget, spec, renderEmbedded, renderInlineChildren })
  }
  return h('div', { class: 'unknown-node' }, String(node.type))
}
