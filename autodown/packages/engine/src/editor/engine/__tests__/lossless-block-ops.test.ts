import { describe, expect, it } from 'vitest'
import { byteLengthOf, sliceBytes } from '../../../parser/source-map'
import {
  buildLosslessRichModel,
  applyLosslessRichEdit,
  applyVersionedSrcPatch,
  toggleTaskItemPatch,
  insertListItemAfterPatch,
  insertBlockAfterPatch,
  deleteBlockPatch,
  duplicateBlockPatch,
  moveBlockPatch,
  convertBlockTypePatch,
  toggleInlineMarkPatch,
  editCodeBlockLangPatch,
  editCodeBlockBodyPatch,
  editCalloutTypePatch,
  editTableCellPatch,
  addTableRowPatch,
  addTableColPatch,
  type BlockInsertKind,
  type BlockConvertKind,
  type DocFormat,
} from '../lossless-rich-patch'

const RICH_DOC_CRLF = [
  '\uFEFF---',
  'title: PLAN-059 保真测试',
  'tags: [lossless, block]',
  '---',
  '',
  '# 主标题',
  '',
  '普通段落包含 [[欢迎]] 双链与 `行内代码` 以及普通文字。',
  '',
  '- [ ] 待办一：检查 [[双链]] 保真',
  '- [x] 待办二：完成引擎',
  '',
  '1. 有序一',
  '2. 有序二',
  '',
  '> [!NOTE]',
  '> 提示内容包含 [[欢迎]] 链接',
  '',
  '> 普通引用第一行',
  '> 普通引用第二行',
  '',
  '```rust',
  'pub fn patch() -> bool {',
  '    true',
  '}',
  '```',
  '',
  '| 模块 | 字节区间 | 状态 |',
  '| --- | --- | --- |',
  '| 块引擎 | [0..128] | 已验证 |',
  '| 补丁器 | [128..312] | 开发中 |',
  '',
  '---',
  '',
  '<div class="raw-html">原生 HTML 受保护</div>',
  '',
  '$CustomExt(mode="strict")',
  '',
].join('\r\n')

const YAML_PREFIX_CRLF = '\uFEFF---\r\ntitle: PLAN-059 保真测试\r\ntags: [lossless, block]\r\n---\r\n'
const RAW_HTML_TAIL_CRLF = '<div class="raw-html">原生 HTML 受保护</div>\r\n\r\n$CustomExt(mode="strict")\r\n'

function assertUntouchedSurroundings(
  original: string,
  next: string,
  patchStart: number,
  patchEnd: number,
  replacement: string,
) {
  const origBuf = Buffer.from(original, 'utf8')
  const nextBuf = Buffer.from(next, 'utf8')
  const expectedBuf = Buffer.concat([
    origBuf.subarray(0, patchStart),
    Buffer.from(replacement, 'utf8'),
    origBuf.subarray(patchEnd),
  ])
  expect(Buffer.compare(nextBuf, expectedBuf)).toBe(0)
}

function assertExactUndo(original: string, next: string, nextVersion: string, inverse: { start: number; end: number; text: string } | null) {
  expect(inverse).not.toBeNull()
  const undone = applyVersionedSrcPatch(next, nextVersion, inverse as any)
  expect(undone.ok).toBe(true)
  expect(Buffer.compare(Buffer.from(undone.text, 'utf8'), Buffer.from(original, 'utf8'))).toBe(0)
}

describe('PLAN-059 lossless block operations', () => {
  it.each<DocFormat>(['ad', 'md'])(
    'classifies all interactive block kinds and protects YAML/raw HTML/$Ext in %s',
    (fmt) => {
      const model = buildLosslessRichModel(RICH_DOC_CRLF, fmt)
      expect(model.locatable).toBe(true)
      expect(model.bomBytes).toBe(3)

      const kinds = model.blocks.map((b) => b.kind)
      expect(kinds).toContain('protected') // YAML + raw HTML + $CustomExt
      expect(kinds).toContain('heading')
      expect(kinds).toContain('paragraph')
      expect(kinds).toContain('task_list')
      expect(kinds).toContain('list')
      expect(kinds).toContain('callout')
      expect(kinds).toContain('blockquote')
      expect(kinds).toContain('code_block')
      expect(kinds).toContain('table')
      expect(kinds).toContain('hr')

      const rawHtmlBlk = model.blocks.find((b) => b.protectedSeg?.kind === 'raw_html')
      expect(rawHtmlBlk).toBeDefined()
      expect(rawHtmlBlk!.kind).toBe('protected')
    },
  )

  it.each<DocFormat>(['ad', 'md'])(
    'toggles task item checkbox with an exact 1-byte patch preserving BOM/YAML/CRLF/wikilinks (%s)',
    (fmt) => {
      const model = buildLosslessRichModel(RICH_DOC_CRLF, fmt)
      const taskBlk = model.blocks.find((b) => b.kind === 'task_list')!
      expect(taskBlk.items?.length).toBe(2)
      const item0 = taskBlk.items![0]
      const item1 = taskBlk.items![1]
      expect(item0.checked).toBe(false)
      expect(item1.checked).toBe(true)

      // Toggle unchecked -> checked (exact 1 byte)
      const r1 = toggleTaskItemPatch(RICH_DOC_CRLF, fmt, model.version, item0.id)
      expect(r1.ok, r1.reason).toBe(true)
      expect(r1.patch!.end - r1.patch!.start).toBe(1)
      expect(r1.patch!.text).toBe('x')
      assertUntouchedSurroundings(RICH_DOC_CRLF, r1.text, r1.patch!.start, r1.patch!.end, 'x')
      expect(r1.text.startsWith(YAML_PREFIX_CRLF)).toBe(true)
      expect(r1.text.endsWith(RAW_HTML_TAIL_CRLF)).toBe(true)
      expect(r1.text).toContain('- [x] 待办一：检查 [[双链]] 保真\r\n')
      assertExactUndo(RICH_DOC_CRLF, r1.text, r1.version, r1.inverse)

      // Toggle checked -> unchecked (exact 1 byte)
      const r2 = toggleTaskItemPatch(r1.text, fmt, r1.version, item1.id)
      expect(r2.ok, r2.reason).toBe(true)
      expect(r2.patch!.end - r2.patch!.start).toBe(1)
      expect(r2.patch!.text).toBe(' ')
      expect(r2.text).toContain('- [ ] 待办二：完成引擎\r\n')

      // Insert peer task item after item0
      const r3 = insertListItemAfterPatch(RICH_DOC_CRLF, fmt, model.version, item0.id, '新待办')
      expect(r3.ok, r3.reason).toBe(true)
      expect(r3.text).toContain('- [ ] 待办一：检查 [[双链]] 保真\r\n- [ ] 新待办\r\n- [x] 待办二：完成引擎\r\n')
      assertExactUndo(RICH_DOC_CRLF, r3.text, r3.version, r3.inverse)
    },
  )

  it('edits list item, callout body, and blockquote body spans losslessly while preserving [[wikilinks]]', () => {
    const model = buildLosslessRichModel(RICH_DOC_CRLF, 'ad')

    // 1. Task item text before [[双链]]
    const taskSpan = model.spans.find((s) => s.blockKind === 'task_item' && s.text.includes('待办一'))!
    expect(taskSpan).toBeDefined()
    const rTask = applyLosslessRichEdit(RICH_DOC_CRLF, 'ad', model.version, taskSpan.id, 0, 0, '【高优】')
    expect(rTask.ok, rTask.reason).toBe(true)
    expect(rTask.text).toContain('- [ ] 【高优】待办一：检查 [[双链]] 保真\r\n')
    assertExactUndo(RICH_DOC_CRLF, rTask.text, rTask.version, rTask.inverse)

    // 2. Callout body span before [[欢迎]]
    const calloutSpan = model.spans.find((s) => s.blockKind === 'callout' && s.text.includes('提示内容'))!
    expect(calloutSpan).toBeDefined()
    const rCallout = applyLosslessRichEdit(RICH_DOC_CRLF, 'ad', model.version, calloutSpan.id, 0, 0, '重要：')
    expect(rCallout.ok, rCallout.reason).toBe(true)
    expect(rCallout.text).toContain('> [!NOTE]\r\n> 重要：提示内容包含 [[欢迎]] 链接\r\n')
    assertExactUndo(RICH_DOC_CRLF, rCallout.text, rCallout.version, rCallout.inverse)

    // 3. Blockquote body span
    const quoteSpan = model.spans.find((s) => s.blockKind === 'blockquote' && s.text.includes('普通引用第一行'))!
    expect(quoteSpan).toBeDefined()
    const rQuote = applyLosslessRichEdit(RICH_DOC_CRLF, 'ad', model.version, quoteSpan.id, 0, 0, '前缀 ')
    expect(rQuote.ok, rQuote.reason).toBe(true)
    expect(rQuote.text).toContain('> 前缀 普通引用第一行\r\n> 普通引用第二行\r\n')
    assertExactUndo(RICH_DOC_CRLF, rQuote.text, rQuote.version, rQuote.inverse)
  })

  it.each<DocFormat>(['ad', 'md'])(
    'edits callout type, code block language & body, and table cells/rows/cols losslessly (%s)',
    (fmt) => {
      const model = buildLosslessRichModel(RICH_DOC_CRLF, fmt)

      // 1. Callout type: NOTE -> WARNING (only touches 4 bytes)
      const calloutBlk = model.blocks.find((b) => b.kind === 'callout')!
      const rCalloutType = editCalloutTypePatch(RICH_DOC_CRLF, fmt, model.version, calloutBlk.id, 'warning')
      expect(rCalloutType.ok, rCalloutType.reason).toBe(true)
      expect(rCalloutType.patch!.end - rCalloutType.patch!.start).toBe(4)
      expect(rCalloutType.text).toContain('> [!WARNING]\r\n> 提示内容包含 [[欢迎]] 链接\r\n')
      assertUntouchedSurroundings(RICH_DOC_CRLF, rCalloutType.text, rCalloutType.patch!.start, rCalloutType.patch!.end, 'WARNING')
      assertExactUndo(RICH_DOC_CRLF, rCalloutType.text, rCalloutType.version, rCalloutType.inverse)

      // 2. Code block lang: rust -> ts
      const codeBlk = model.blocks.find((b) => b.kind === 'code_block')!
      const rLang = editCodeBlockLangPatch(RICH_DOC_CRLF, fmt, model.version, codeBlk.id, 'ts')
      expect(rLang.ok, rLang.reason).toBe(true)
      expect(rLang.text).toContain('```ts\r\npub fn patch() -> bool {\r\n')
      assertUntouchedSurroundings(RICH_DOC_CRLF, rLang.text, rLang.patch!.start, rLang.patch!.end, 'ts')
      assertExactUndo(RICH_DOC_CRLF, rLang.text, rLang.version, rLang.inverse)

      // 3. Code block body (normalizes LF input to document CRLF!)
      const rBody = editCodeBlockBodyPatch(RICH_DOC_CRLF, fmt, model.version, codeBlk.id, 'const x = 1\nconst y = 2')
      expect(rBody.ok, rBody.reason).toBe(true)
      expect(rBody.text).toContain('```rust\r\nconst x = 1\r\nconst y = 2\r\n```\r\n')
      assertExactUndo(RICH_DOC_CRLF, rBody.text, rBody.version, rBody.inverse)

      // 4. Table cell edit
      const tableBlk = model.blocks.find((b) => b.kind === 'table')!
      const rCell = editTableCellPatch(RICH_DOC_CRLF, fmt, model.version, tableBlk.id, 2, 2, '已完成')
      expect(rCell.ok, rCell.reason).toBe(true)
      expect(rCell.text).toContain('| 补丁器 | [128..312] | 已完成 |\r\n')
      expect(rCell.text).toContain('| --- | --- | --- |\r\n')
      assertUntouchedSurroundings(RICH_DOC_CRLF, rCell.text, rCell.patch!.start, rCell.patch!.end, '已完成')
      assertExactUndo(RICH_DOC_CRLF, rCell.text, rCell.version, rCell.inverse)

      // 5. Table add row
      const rRow = addTableRowPatch(RICH_DOC_CRLF, fmt, model.version, tableBlk.id, ['渲染层', '[312..512]', '就绪'])
      expect(rRow.ok, rRow.reason).toBe(true)
      expect(rRow.text).toContain('| 补丁器 | [128..312] | 开发中 |\r\n| 渲染层 | [312..512] | 就绪 |\r\n')
      assertExactUndo(RICH_DOC_CRLF, rRow.text, rRow.version, rRow.inverse)

      // 6. Table add column
      const rCol = addTableColPatch(RICH_DOC_CRLF, fmt, model.version, tableBlk.id, '备注')
      expect(rCol.ok, rCol.reason).toBe(true)
      expect(rCol.text).toContain('| 模块 | 字节区间 | 状态 | 备注 |\r\n| --- | --- | --- | --- |\r\n')
      assertExactUndo(RICH_DOC_CRLF, rCol.text, rCol.version, rCol.inverse)
    },
  )

  it('inserts all 12 block kinds cleanly respecting CRLF & LF, including empty doc and doc start after YAML', () => {
    const allKinds: BlockInsertKind[] = [
      'paragraph',
      'h1',
      'h2',
      'h3',
      'task',
      'bullet',
      'ordered',
      'quote',
      'callout',
      'code',
      'table',
      'hr',
    ]

    const model = buildLosslessRichModel(RICH_DOC_CRLF, 'ad')
    const headingBlk = model.blocks.find((b) => b.kind === 'heading')!

    for (const kind of allKinds) {
      const res = insertBlockAfterPatch(RICH_DOC_CRLF, 'ad', model.version, headingBlk.id, kind)
      expect(res.ok, `insert ${kind}: ${res.reason}`).toBe(true)
      expect(res.text.startsWith(YAML_PREFIX_CRLF), `YAML intact for ${kind}`).toBe(true)
      expect(res.text.endsWith(RAW_HTML_TAIL_CRLF), `Tail intact for ${kind}`).toBe(true)
      // Inserted block uses CRLF (no stray bare \n)
      expect(res.patch!.text.replace(/\r\n/g, '').includes('\n'), `${kind} uses CRLF`).toBe(false)
      assertUntouchedSurroundings(RICH_DOC_CRLF, res.text, res.patch!.start, res.patch!.end, res.patch!.text)
      assertExactUndo(RICH_DOC_CRLF, res.text, res.version, res.inverse)
    }

    // Insert at doc start (afterBlockId === '') keeps YAML frontmatter at byte 0..
    const atTop = insertBlockAfterPatch(RICH_DOC_CRLF, 'ad', model.version, '', 'callout')
    expect(atTop.ok, atTop.reason).toBe(true)
    expect(atTop.text.startsWith(YAML_PREFIX_CRLF)).toBe(true)
    expect(atTop.text.indexOf('> [!NOTE]')).toBeLessThan(atTop.text.indexOf('# 主标题'))
    assertExactUndo(RICH_DOC_CRLF, atTop.text, atTop.version, atTop.inverse)

    // Insert into empty document (LF)
    const emptyModel = buildLosslessRichModel('', 'md')
    const onEmpty = insertBlockAfterPatch('', 'md', emptyModel.version, '', 'task')
    expect(onEmpty.ok).toBe(true)
    expect(onEmpty.text).toBe('- [ ] 待办事项')
    assertExactUndo('', onEmpty.text, onEmpty.version, onEmpty.inverse)
  })

  it('duplicates, deletes, moves (single atomic SrcPatch), and converts blocks with zero drift on untouched blocks', () => {
    const model = buildLosslessRichModel(RICH_DOC_CRLF, 'ad')
    const paraBlk = model.blocks.find((b) => b.kind === 'paragraph')!
    const listBlk = model.blocks.find((b) => b.kind === 'list')!
    const hrBlk = model.blocks.find((b) => b.kind === 'hr')!

    // 1. Duplicate paragraph (exact raw bytes including [[欢迎]] and `行内代码`)
    const dup = duplicateBlockPatch(RICH_DOC_CRLF, 'ad', model.version, paraBlk.id)
    expect(dup.ok, dup.reason).toBe(true)
    expect(dup.text.split('普通段落包含 [[欢迎]] 双链与 `行内代码` 以及普通文字。').length).toBe(3)
    expect(dup.text.startsWith(YAML_PREFIX_CRLF)).toBe(true)
    expect(dup.text.endsWith(RAW_HTML_TAIL_CRLF)).toBe(true)
    assertExactUndo(RICH_DOC_CRLF, dup.text, dup.version, dup.inverse)

    // 2. Delete hr block
    const del = deleteBlockPatch(RICH_DOC_CRLF, 'ad', model.version, hrBlk.id)
    expect(del.ok, del.reason).toBe(true)
    expect(del.text.startsWith(YAML_PREFIX_CRLF)).toBe(true)
    expect(del.text.endsWith(RAW_HTML_TAIL_CRLF)).toBe(true)
    expect(del.text).not.toContain('\r\n---\r\n\r\n<div')
    assertExactUndo(RICH_DOC_CRLF, del.text, del.version, del.inverse)

    // 3. Move list block BEFORE paragraph block -> minimal single patch strictly in [para.start, list.end)
    const mv = moveBlockPatch(RICH_DOC_CRLF, 'ad', model.version, listBlk.id, paraBlk.id, 'before')
    expect(mv.ok, mv.reason).toBe(true)
    expect(mv.patch!.start).toBe(paraBlk.byteStart)
    expect(mv.patch!.end).toBe(listBlk.byteEnd)
    expect(mv.text.indexOf('1. 有序一')).toBeLessThan(mv.text.indexOf('普通段落包含 [[欢迎]]'))
    expect(mv.text.startsWith(YAML_PREFIX_CRLF)).toBe(true)
    expect(mv.text.endsWith(RAW_HTML_TAIL_CRLF)).toBe(true)
    // Bytes before paraBlk.byteStart and after listBlk.byteEnd are 100% untouched
    assertUntouchedSurroundings(RICH_DOC_CRLF, mv.text, mv.patch!.start, mv.patch!.end, mv.patch!.text)
    assertExactUndo(RICH_DOC_CRLF, mv.text, mv.version, mv.inverse)

    // 4. Convert paragraph to every supported target kind
    const convertTargets: BlockConvertKind[] = [
      'h1',
      'h2',
      'h3',
      'task',
      'bullet',
      'ordered',
      'quote',
      'callout',
      'code',
      'paragraph',
    ]
    for (const target of convertTargets) {
      const cv = convertBlockTypePatch(RICH_DOC_CRLF, 'ad', model.version, paraBlk.id, target)
      expect(cv.ok, `convert -> ${target}: ${cv.reason}`).toBe(true)
      expect(cv.patch!.start).toBe(paraBlk.byteStart)
      expect(cv.patch!.end).toBe(paraBlk.byteEnd)
      assertUntouchedSurroundings(RICH_DOC_CRLF, cv.text, cv.patch!.start, cv.patch!.end, cv.patch!.text)
      assertExactUndo(RICH_DOC_CRLF, cv.text, cv.version, cv.inverse)
    }
  })

  it('toggles inline marks (wrap + smart unwrap) strictly within span UTF-8 byte range', () => {
    const src = '# 标题\n\n这里有重要文本与 [[双链]] 结束。\n'
    const model = buildLosslessRichModel(src, 'ad')
    const pSpan = model.spans.find((s) => s.blockKind === 'paragraph' && s.text.includes('重要文本'))!
    const selStart = pSpan.byteStart + byteLengthOf('这里有')
    const selEnd = selStart + byteLengthOf('重要文本')
    expect(sliceBytes(src, selStart, selEnd)).toBe('重要文本')

    // Bold wrap -> unwrap
    const b1 = toggleInlineMarkPatch(src, 'ad', model.version, pSpan, selStart, selEnd, 'bold')
    expect(b1.ok, b1.reason).toBe(true)
    expect(b1.text).toBe('# 标题\n\n这里有**重要文本**与 [[双链]] 结束。\n')
    assertExactUndo(src, b1.text, b1.version, b1.inverse)

    const m2 = buildLosslessRichModel(b1.text, 'ad')
    const p2 = m2.spans.find((s) => s.blockKind === 'paragraph' && s.text.includes('**重要文本**'))!
    const innerStart = p2.byteStart + byteLengthOf('这里有**')
    const innerEnd = innerStart + byteLengthOf('重要文本')
    const b2 = toggleInlineMarkPatch(b1.text, 'ad', m2.version, p2, innerStart, innerEnd, 'bold')
    expect(b2.ok, b2.reason).toBe(true)
    expect(b2.text).toBe(src)

    // Italic, strike, code, highlight, link
    const itRes = toggleInlineMarkPatch(src, 'ad', model.version, pSpan, selStart, selEnd, 'italic')
    expect(itRes.ok && itRes.text.includes('*重要文本*')).toBe(true)

    const stRes = toggleInlineMarkPatch(src, 'ad', model.version, pSpan, selStart, selEnd, 'strike')
    expect(stRes.ok && stRes.text.includes('~~重要文本~~')).toBe(true)

    const cdRes = toggleInlineMarkPatch(src, 'ad', model.version, pSpan, selStart, selEnd, 'code')
    expect(cdRes.ok && cdRes.text.includes('`重要文本`')).toBe(true)

    const hlRes = toggleInlineMarkPatch(src, 'ad', model.version, pSpan, selStart, selEnd, 'highlight')
    expect(hlRes.ok && hlRes.text.includes('==重要文本==')).toBe(true)

    const lkRes = toggleInlineMarkPatch(src, 'ad', model.version, pSpan, selStart, selEnd, 'link', 'https://autojade.dev')
    expect(lkRes.ok && lkRes.text.includes('[重要文本](https://autojade.dev)')).toBe(true)
    assertExactUndo(src, lkRes.text, lkRes.version, lkRes.inverse)
  })

  it('rejects stale versions, out-of-bounds, cut codepoints, syntax violations, and mutations on protected blocks', () => {
    const model = buildLosslessRichModel(RICH_DOC_CRLF, 'ad')
    const ver = model.version
    const taskBlk = model.blocks.find((b) => b.kind === 'task_list')!
    const codeBlk = model.blocks.find((b) => b.kind === 'code_block')!
    const tableBlk = model.blocks.find((b) => b.kind === 'table')!
    const pSpan = model.spans.find((s) => s.blockKind === 'paragraph')!
    const rawHtmlBlk = model.blocks.find((b) => b.protectedSeg?.kind === 'raw_html')!
    const yamlBlk = model.blocks.find((b) => b.protectedSeg?.label === 'YAML 元数据')!
    expect(yamlBlk).toBeDefined()
    expect(rawHtmlBlk).toBeDefined()

    // Stale version rejected across operations
    expect(toggleTaskItemPatch(RICH_DOC_CRLF, 'ad', 'stale:0:0', taskBlk.items![0].id).reason).toBe('stale_version')
    expect(insertBlockAfterPatch(RICH_DOC_CRLF, 'ad', 'stale:0:0', taskBlk.id, 'hr').reason).toBe('stale_version')
    expect(deleteBlockPatch(RICH_DOC_CRLF, 'ad', 'stale:0:0', taskBlk.id).reason).toBe('stale_version')
    expect(moveBlockPatch(RICH_DOC_CRLF, 'ad', 'stale:0:0', taskBlk.id, codeBlk.id, 'after').reason).toBe('stale_version')
    expect(convertBlockTypePatch(RICH_DOC_CRLF, 'ad', 'stale:0:0', taskBlk.id, 'h2').reason).toBe('stale_version')

    // Protected blocks (YAML & raw HTML) strictly refuse delete, duplicate, convert, move
    for (const prot of [yamlBlk, rawHtmlBlk]) {
      const rDel = deleteBlockPatch(RICH_DOC_CRLF, 'ad', ver, prot.id)
      expect(rDel.ok).toBe(false)
      expect(rDel.reason).toContain('protected_syntax:')
      expect(rDel.text).toBe(RICH_DOC_CRLF)

      const rDup = duplicateBlockPatch(RICH_DOC_CRLF, 'ad', ver, prot.id)
      expect(rDup.ok).toBe(false)
      expect(rDup.reason).toContain('protected_syntax:')

      const rConv = convertBlockTypePatch(RICH_DOC_CRLF, 'ad', ver, prot.id, 'paragraph')
      expect(rConv.ok).toBe(false)
      expect(rConv.reason).toContain('protected_syntax:')

      const rMove = moveBlockPatch(RICH_DOC_CRLF, 'ad', ver, prot.id, taskBlk.id, 'after')
      expect(rMove.ok).toBe(false)
      expect(rMove.reason).toContain('protected_syntax:')
    }

    // Out-of-bounds & mid-codepoint inline mark rejected
    expect(toggleInlineMarkPatch(RICH_DOC_CRLF, 'ad', ver, pSpan, pSpan.byteStart - 2, pSpan.byteEnd, 'bold').reason).toBe('out_of_range')
    expect(toggleInlineMarkPatch(RICH_DOC_CRLF, 'ad', ver, pSpan, pSpan.byteStart + 1, pSpan.byteStart + 3, 'bold').reason).toBe('cut_codepoint')
    expect(toggleInlineMarkPatch(RICH_DOC_CRLF, 'ad', ver, pSpan, pSpan.byteStart, pSpan.byteStart, 'bold').reason).toBe('empty_selection')

    // Syntax violations in code block / table cell / callout type rejected
    expect(editCodeBlockLangPatch(RICH_DOC_CRLF, 'ad', ver, codeBlk.id, 'rs\nbad').reason).toBe('syntax_boundary:code_lang')
    expect(editCodeBlockBodyPatch(RICH_DOC_CRLF, 'ad', ver, codeBlk.id, 'ok\n```\nescape').reason).toBe('syntax_boundary:fence')
    expect(editTableCellPatch(RICH_DOC_CRLF, 'ad', ver, tableBlk.id, 1, 0, 'bad | pipe').reason).toBe('syntax_boundary:table_cell')
    expect(editTableCellPatch(RICH_DOC_CRLF, 'ad', ver, tableBlk.id, 99, 0, 'oob').reason).toBe('out_of_range')
  })
})
