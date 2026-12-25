<template>
  <div ref="rendererRef" class="markdown-renderer">
    <template v-for="(vnode, i) in rendered" :key="i">
      <component :is="vnode" />
    </template>
  </div>
</template>

<script setup lang="ts">
// Self-hosted markdown renderer (plan 008, Phase 3): replaces the
// markstream-vue MarkdownRender dependency. The parse layer is the
// Auto-generated parser (moved to @autodown/core in plan 016 Phase 2;
// markdown-parser.generated is a compatibility redirect);
// the VNode rendering lives in render-node.ts and keeps the DOM structure
// (node-slot/node-content wrappers, data-node-type, pre[data-language],
// table-node, code-block-header) compatible so downstream chrome (scroll
// sync, code headers, CSS overrides) keeps working.
//
// Scheduling semantics (batchRendering / maxLiveNodes windowing /
// typewriter) are driven by use-render-scheduler on top of the Auto
// scheduling decisions (auto/render_scheduler.at); the timer goes through
// an injectable port (VM backends supply their own adapter).
import { computed, nextTick, onMounted, onUpdated, ref, watch } from 'vue'
import { parseDocument } from './markdown-parser.generated'
import { stripAnchorTokens } from '../parser/markdown-parser'
import { extractDocumentOutline } from '../editor/engine/outline'
import { renderNodes } from './render-node'
import { useRenderScheduler } from './use-render-scheduler'

const props = withDefaults(
  defineProps<{
    content?: string
    final?: boolean
    batchRendering?: boolean
    initialRenderBatchSize?: number
    renderBatchSize?: number
    renderBatchDelay?: number
    typewriter?: boolean
    fade?: boolean
    maxLiveNodes?: number
  }>(),
  {
    content: '',
    final: true,
    batchRendering: true,
    initialRenderBatchSize: 40,
    renderBatchSize: 80,
    renderBatchDelay: 16,
    typewriter: false,
    fade: true,
    maxLiveNodes: 320,
  }
)

// ^block-anchors are file-level metadata: strip them (fence-aware) so the
// read view never renders the tokens, matching the editor's applyAnchorsDeep.
const allNodes = computed(() => parseDocument(stripAnchorTokens(props.content ?? ''), props.final))

// SSR / non-batched path renders everything synchronously
const ssrNodes = computed(() => renderNodes(allNodes.value, props.final))

const scheduler = useRenderScheduler(allNodes, {
  enabled: props.batchRendering,
  batchSize: props.renderBatchSize,
  batchDelay: props.renderBatchDelay,
  maxLiveNodes: props.maxLiveNodes,
  typewriter: props.typewriter && !props.final,
  typewriterChunk: 2,
})

const isServer = typeof window === 'undefined'
const mounted = ref(false)
const rendererRef = ref<HTMLElement | null>(null)
const outline = computed(() => extractDocumentOutline(props.content ?? '', 'ad', 0))
const clientNodes = computed(() =>
  renderNodes(scheduler.visibleNodes.value, props.final, scheduler.typewriterChars.value)
)
const rendered = computed(() => (isServer || !mounted.value ? ssrNodes.value : clientNodes.value))

// PLAN-053: Attach revision-aligned heading & block anchor attributes onto the
// rendered DOM so Read Mode can scroll deterministically to exact headings and
// explicit anchors (`{#id}` / `^anchor`) without mutating raw Markdown source.
function annotateHeadingAnchors() {
  const root = rendererRef.value
  if (!root) return
  const docOutline = outline.value
  const headingEls = Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6'))
  for (let i = 0; i < headingEls.length; i++) {
    const el = headingEls[i] as HTMLElement
    const h = docOutline.headings[i]
    if (!h) {
      el.removeAttribute('data-heading-line')
      el.removeAttribute('data-heading-level')
      el.removeAttribute('data-anchor')
      el.removeAttribute('data-source-start')
      el.removeAttribute('data-source-end')
      el.removeAttribute('data-outline-id')
      continue
    }
    el.setAttribute('data-heading-line', String(h.line))
    el.setAttribute('data-heading-level', String(h.level))
    el.setAttribute('data-source-start', String(h.byteStart))
    el.setAttribute('data-source-end', String(h.byteEnd))
    el.setAttribute('data-outline-id', h.id)
    el.setAttribute('data-anchor', h.explicitAnchor || h.text)
    if (h.explicitAnchor) {
      el.setAttribute('data-explicit-anchor', h.explicitAnchor)
    } else {
      el.removeAttribute('data-explicit-anchor')
    }
  }
  if (docOutline.blockAnchors.length > 0) {
    const blockEls = Array.from(root.querySelectorAll('.node-slot > .node-content > p, .node-slot > .node-content > blockquote, .node-slot > .node-content > ul, .node-slot > .node-content > ol'))
    const usedEls = new Set<Element>()
    for (const ba of docOutline.blockAnchors) {
      const needle = ba.preview.trim()
      const match = blockEls.find((el) => {
        if (usedEls.has(el)) return false
        const txt = (el.textContent ?? '').trim()
        return needle.length > 0 && txt.includes(needle)
      })
      if (match) {
        usedEls.add(match)
        match.setAttribute('data-anchor', ba.anchor)
        match.setAttribute('data-explicit-anchor', ba.anchor)
        match.setAttribute('data-anchor-line', String(ba.line))
        match.setAttribute('data-source-start', String(ba.byteStart))
        match.setAttribute('data-source-end', String(ba.byteEnd))
        match.setAttribute('data-outline-id', ba.id)
      }
    }
  }
}

watch(
  [rendered, outline],
  () => {
    void nextTick(() => annotateHeadingAnchors())
  },
  { flush: 'post' }
)

// keep the SSR (full) tree until hydration completes, then hand over to the
// batched scheduler
onMounted(() => {
  mounted.value = true
  void nextTick(() => annotateHeadingAnchors())
})
onUpdated(() => {
  annotateHeadingAnchors()
})
</script>
