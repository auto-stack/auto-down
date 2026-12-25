<template>
  <div
    ref="root"
    class="autodown-editor"
    :class="{ 'is-dark': isDarkActive }"
    :data-accent="accentAttr"
  >
    <div ref="wrapper" class="autodown-editor-content-wrapper">
      <!-- PLAN-052 + PLAN-059: Lossless Feishu/Notion block-based rich editing surface (never calls serialize()) -->
      <div
        v-if="props.losslessMode"
        ref="losslessRoot"
        class="autodown-editor-content autodown-lossless-editor"
        data-lossless-editor="true"
        :data-doc-version="losslessModel.version"
        :data-doc-format="losslessModel.format"
        tabindex="-1"
        @keydown="onLosslessKeydown"
        @click="onLosslessCanvasClick"
      >
        <div v-if="!losslessModel.locatable" class="autodown-lossless-unlocatable">
          当前文档无法唯一定位原文范围，请切回源码编辑。
        </div>
        <template v-else>
          <!-- PLAN-059: Selection Bubble Menu -->
          <div
            v-if="losslessBubble.visible && canLosslessEdit"
            class="autodown-bubble-menu autodown-lossless-bubble"
            :style="{ top: losslessBubble.top + 'px', left: losslessBubble.left + 'px' }"
            data-lossless-bubble="true"
            @mousedown.prevent
            @click.stop
          >
            <button type="button" class="autodown-bubble-btn" title="加粗 (Ctrl+B)" data-bubble-mark="bold" @click="applyBubbleMark('bold')"><strong>B</strong></button>
            <button type="button" class="autodown-bubble-btn" title="斜体 (Ctrl+I)" data-bubble-mark="italic" @click="applyBubbleMark('italic')"><em>I</em></button>
            <button type="button" class="autodown-bubble-btn" title="删除线" data-bubble-mark="strike" @click="applyBubbleMark('strike')"><s>S</s></button>
            <button type="button" class="autodown-bubble-btn" title="行内代码" data-bubble-mark="code" @click="applyBubbleMark('code')">&lt;/&gt;</button>
            <button type="button" class="autodown-bubble-btn" title="高亮 (==)" data-bubble-mark="highlight" @click="applyBubbleMark('highlight')">H</button>
            <button type="button" class="autodown-bubble-btn" title="链接 (Ctrl+K)" data-bubble-mark="link" @click="openBubbleLinkInput">🔗</button>
            <form
              v-if="losslessBubble.linkMode"
              class="autodown-bubble-link-form"
              @submit.prevent="confirmBubbleLink"
              @mousedown.stop
            >
              <input
                ref="bubbleLinkInputEl"
                v-model="losslessBubble.linkHref"
                type="text"
                class="autodown-bubble-link-input"
                placeholder="https://..."
                @keydown.escape.stop="losslessBubble.linkMode = false"
              />
              <button type="submit" class="autodown-bubble-link-ok">确定</button>
            </form>
          </div>

          <!-- PLAN-059: Block rows with Feishu/Notion left gutter (+ / ⋮⋮), drag reorder & rich interactive cards -->
          <div
            v-for="blk in losslessModel.blocks"
            :key="blk.id"
            class="autodown-block-row"
            :class="{
              'is-dragging': dragState.sourceBlockId === blk.id,
              'is-menu-open': blockMenuState.visible && blockMenuState.blockId === blk.id,
              'is-protected-row': blk.kind === 'protected',
            }"
            :data-block-id="blk.id"
            :data-block-kind="blk.kind"
            :data-line="blk.line"
            :data-byte-start="blk.byteStart"
            :data-byte-end="blk.byteEnd"
            @dragover="onBlockDragOver(blk, $event)"
            @dragleave="onBlockDragLeave(blk)"
            @drop="onBlockDrop(blk, $event)"
          >
            <div
              v-if="dragState.targetBlockId === blk.id && dragState.position === 'before'"
              class="autodown-drop-indicator is-top"
            />

            <!-- Left Gutter (+ insert & ⋮⋮ drag / block menu) -->
            <div v-if="canLosslessEdit" class="autodown-block-gutter" contenteditable="false">
              <button
                type="button"
                class="autodown-gutter-btn autodown-gutter-plus"
                title="在下方插入块 (/)"
                data-gutter-plus="true"
                @click.stop="openSlashMenuForBlock(blk, $event)"
              >+</button>
              <button
                v-if="blk.kind !== 'protected'"
                type="button"
                class="autodown-gutter-btn autodown-gutter-drag"
                title="拖拽排序 / 点击打开块菜单"
                data-gutter-drag="true"
                draggable="true"
                @dragstart="onBlockDragStart(blk, $event)"
                @dragend="onBlockDragEnd"
                @click.stop="toggleBlockMenu(blk, $event)"
              >⋮⋮</button>
            </div>

            <!-- Block Body -->
            <div class="autodown-block-body">
              <!-- Heading -->
              <component
                :is="'h' + blk.headingLevel"
                v-if="blk.kind === 'heading'"
                class="autodown-lossless-heading"
              >
                <span class="autodown-lossless-heading-marker" contenteditable="false">{{ '#'.repeat(blk.headingLevel) }}</span>
                <template v-for="(part, pidx) in blk.parts" :key="pidx">
                  <span
                    v-if="part.type === 'editable'"
                    :ref="(el) => syncLosslessSpanEl(el, part.span)"
                    class="autodown-lossless-span"
                    :contenteditable="canLosslessEdit"
                    :data-span-id="part.span.id"
                    data-block-kind="heading"
                    :data-line="part.span.line"
                    :data-byte-start="part.span.byteStart"
                    :data-byte-end="part.span.byteEnd"
                    spellcheck="false"
                    @compositionstart="onSpanCompStart(part.span)"
                    @compositionend="onSpanCompEnd(part.span, $event)"
                    @beforeinput="onSpanBeforeInput(part.span, $event)"
                    @input="onSpanInput(part.span, $event)"
                    @keydown="onSpanKeydown(part.span, $event, blk)"
                    @paste="onSpanPaste(part.span, $event)"
                  />
                  <span
                    v-else
                    class="autodown-protected-inline"
                    contenteditable="false"
                    tabindex="0"
                    :data-protected-id="part.seg.id"
                    :data-protected-kind="part.seg.kind"
                    :data-line="part.seg.line"
                    :data-byte-start="part.seg.byteStart"
                    :data-byte-end="part.seg.byteEnd"
                    @keydown="onProtectedKeydown(part.seg, $event)"
                    @paste="onProtectedPaste(part.seg, $event)"
                    @beforeinput="onProtectedBeforeInput(part.seg, $event)"
                    @click="onProtectedClick(part.seg, $event)"
                  >🔒 {{ part.seg.raw }}</span>
                </template>
              </component>

              <!-- Paragraph -->
              <p
                v-else-if="blk.kind === 'paragraph'"
                class="autodown-lossless-paragraph"
              >
                <template v-for="(part, pidx) in blk.parts" :key="pidx">
                  <span
                    v-if="part.type === 'editable'"
                    :ref="(el) => syncLosslessSpanEl(el, part.span)"
                    class="autodown-lossless-span"
                    :class="{ 'is-empty-placeholder': part.span.isEmptyDocPlaceholder }"
                    :contenteditable="canLosslessEdit"
                    :data-span-id="part.span.id"
                    data-block-kind="paragraph"
                    :data-line="part.span.line"
                    :data-byte-start="part.span.byteStart"
                    :data-byte-end="part.span.byteEnd"
                    :data-placeholder="part.span.isEmptyDocPlaceholder ? (props.placeholder || '输入文字，或键入 / 插入块…') : undefined"
                    spellcheck="false"
                    @compositionstart="onSpanCompStart(part.span)"
                    @compositionend="onSpanCompEnd(part.span, $event)"
                    @beforeinput="onSpanBeforeInput(part.span, $event)"
                    @input="onSpanInput(part.span, $event)"
                    @keydown="onSpanKeydown(part.span, $event, blk)"
                    @paste="onSpanPaste(part.span, $event)"
                  />
                  <span
                    v-else
                    class="autodown-protected-inline"
                    contenteditable="false"
                    tabindex="0"
                    :data-protected-id="part.seg.id"
                    :data-protected-kind="part.seg.kind"
                    :data-line="part.seg.line"
                    :data-byte-start="part.seg.byteStart"
                    :data-byte-end="part.seg.byteEnd"
                    @keydown="onProtectedKeydown(part.seg, $event)"
                    @paste="onProtectedPaste(part.seg, $event)"
                    @beforeinput="onProtectedBeforeInput(part.seg, $event)"
                    @click="onProtectedClick(part.seg, $event)"
                  >🔒 {{ part.seg.raw }}</span>
                </template>
              </p>

              <!-- Task List / Bullet / Ordered List -->
              <component
                :is="blk.ordered ? 'ol' : 'ul'"
                v-else-if="(blk.kind === 'task_list' || blk.kind === 'list') && blk.items"
                class="autodown-lossless-list"
                :class="{ 'is-task-list': blk.kind === 'task_list', 'is-ordered-list': blk.ordered }"
              >
                <li
                  v-for="item in blk.items"
                  :key="item.id"
                  class="autodown-lossless-list-item"
                  :class="{ 'is-task': item.isTask, 'is-checked': item.checked }"
                  :data-item-id="item.id"
                  :data-line="item.line"
                >
                  <input
                    v-if="item.isTask"
                    type="checkbox"
                    class="autodown-lossless-checkbox"
                    :checked="item.checked"
                    :disabled="!canLosslessEdit"
                    :data-task-checkbox="item.id"
                    @change="onToggleTaskItem(item)"
                  />
                  <span v-else-if="blk.ordered" class="autodown-lossless-list-marker" contenteditable="false">{{ item.marker }}</span>
                  <span v-else class="autodown-lossless-list-bullet" contenteditable="false">•</span>
                  <span class="autodown-lossless-list-text">
                    <template v-for="(part, pidx) in item.parts" :key="pidx">
                      <span
                        v-if="part.type === 'editable'"
                        :ref="(el) => syncLosslessSpanEl(el, part.span)"
                        class="autodown-lossless-span"
                        :contenteditable="canLosslessEdit"
                        :data-span-id="part.span.id"
                        :data-block-kind="part.span.blockKind"
                        :data-line="part.span.line"
                        :data-byte-start="part.span.byteStart"
                        :data-byte-end="part.span.byteEnd"
                        spellcheck="false"
                        @compositionstart="onSpanCompStart(part.span)"
                        @compositionend="onSpanCompEnd(part.span, $event)"
                        @beforeinput="onSpanBeforeInput(part.span, $event)"
                        @input="onSpanInput(part.span, $event)"
                        @keydown="onSpanKeydown(part.span, $event, blk, item)"
                        @paste="onSpanPaste(part.span, $event)"
                      />
                      <span
                        v-else
                        class="autodown-protected-inline"
                        contenteditable="false"
                        tabindex="0"
                        :data-protected-id="part.seg.id"
                        :data-protected-kind="part.seg.kind"
                        :data-line="part.seg.line"
                        :data-byte-start="part.seg.byteStart"
                        :data-byte-end="part.seg.byteEnd"
                        @keydown="onProtectedKeydown(part.seg, $event)"
                        @paste="onProtectedPaste(part.seg, $event)"
                        @beforeinput="onProtectedBeforeInput(part.seg, $event)"
                        @click="onProtectedClick(part.seg, $event)"
                      >🔒 {{ part.seg.raw }}</span>
                    </template>
                  </span>
                </li>
              </component>

              <!-- Callout Card (> [!NOTE|TIP|WARNING|IMPORTANT|CAUTION]) -->
              <div
                v-else-if="blk.kind === 'callout' && blk.callout"
                class="autodown-lossless-callout"
                :class="'is-' + blk.callout.calloutType.toLowerCase()"
                :data-callout-type="blk.callout.calloutType"
              >
                <div class="autodown-lossless-callout-header" contenteditable="false">
                  <span class="autodown-lossless-callout-icon">{{ calloutIconOf(blk.callout.calloutType) }}</span>
                  <select
                    class="autodown-lossless-callout-select"
                    :value="blk.callout.calloutType"
                    :disabled="!canLosslessEdit"
                    :data-callout-select="blk.id"
                    @change="onChangeCalloutType(blk, $event)"
                  >
                    <option v-for="ct in calloutTypesFor(blk.callout.calloutType)" :key="ct" :value="ct">{{ calloutLabelOf(ct) }}</option>
                  </select>
                </div>
                <div class="autodown-lossless-callout-body">
                  <div v-for="(ql, qidx) in blk.callout.bodyLines" :key="qidx" class="autodown-lossless-quote-line">
                    <template v-for="(part, pidx) in ql.parts" :key="pidx">
                      <span
                        v-if="part.type === 'editable'"
                        :ref="(el) => syncLosslessSpanEl(el, part.span)"
                        class="autodown-lossless-span"
                        :contenteditable="canLosslessEdit"
                        :data-span-id="part.span.id"
                        data-block-kind="callout"
                        :data-line="part.span.line"
                        :data-byte-start="part.span.byteStart"
                        :data-byte-end="part.span.byteEnd"
                        spellcheck="false"
                        @compositionstart="onSpanCompStart(part.span)"
                        @compositionend="onSpanCompEnd(part.span, $event)"
                        @beforeinput="onSpanBeforeInput(part.span, $event)"
                        @input="onSpanInput(part.span, $event)"
                        @keydown="onSpanKeydown(part.span, $event, blk)"
                        @paste="onSpanPaste(part.span, $event)"
                      />
                      <span
                        v-else
                        class="autodown-protected-inline"
                        contenteditable="false"
                        tabindex="0"
                        :data-protected-id="part.seg.id"
                        :data-protected-kind="part.seg.kind"
                        :data-line="part.seg.line"
                        :data-byte-start="part.seg.byteStart"
                        :data-byte-end="part.seg.byteEnd"
                        @keydown="onProtectedKeydown(part.seg, $event)"
                        @paste="onProtectedPaste(part.seg, $event)"
                        @beforeinput="onProtectedBeforeInput(part.seg, $event)"
                        @click="onProtectedClick(part.seg, $event)"
                      >🔒 {{ part.seg.raw }}</span>
                    </template>
                  </div>
                </div>
              </div>

              <!-- Blockquote -->
              <blockquote
                v-else-if="blk.kind === 'blockquote' && blk.blockquote"
                class="autodown-lossless-blockquote"
              >
                <div v-for="(ql, qidx) in blk.blockquote.lines" :key="qidx" class="autodown-lossless-quote-line">
                  <template v-for="(part, pidx) in ql.parts" :key="pidx">
                    <span
                      v-if="part.type === 'editable'"
                      :ref="(el) => syncLosslessSpanEl(el, part.span)"
                      class="autodown-lossless-span"
                      :contenteditable="canLosslessEdit"
                      :data-span-id="part.span.id"
                      data-block-kind="blockquote"
                      :data-line="part.span.line"
                      :data-byte-start="part.span.byteStart"
                      :data-byte-end="part.span.byteEnd"
                      spellcheck="false"
                      @compositionstart="onSpanCompStart(part.span)"
                      @compositionend="onSpanCompEnd(part.span, $event)"
                      @beforeinput="onSpanBeforeInput(part.span, $event)"
                      @input="onSpanInput(part.span, $event)"
                      @keydown="onSpanKeydown(part.span, $event, blk)"
                      @paste="onSpanPaste(part.span, $event)"
                    />
                    <span
                      v-else
                      class="autodown-protected-inline"
                      contenteditable="false"
                      tabindex="0"
                      :data-protected-id="part.seg.id"
                      :data-protected-kind="part.seg.kind"
                      :data-line="part.seg.line"
                      :data-byte-start="part.seg.byteStart"
                      :data-byte-end="part.seg.byteEnd"
                      @keydown="onProtectedKeydown(part.seg, $event)"
                      @paste="onProtectedPaste(part.seg, $event)"
                      @beforeinput="onProtectedBeforeInput(part.seg, $event)"
                      @click="onProtectedClick(part.seg, $event)"
                    >🔒 {{ part.seg.raw }}</span>
                  </template>
                </div>
              </blockquote>

              <!-- Fenced Code Block Card -->
              <div
                v-else-if="blk.kind === 'code_block' && blk.codeBlock"
                class="autodown-lossless-codeblock"
                :data-language="blk.codeBlock.lang"
              >
                <div class="autodown-lossless-code-header" contenteditable="false">
                  <select
                    class="autodown-lossless-code-lang"
                    :value="blk.codeBlock.lang"
                    :disabled="!canLosslessEdit"
                    :data-code-lang-select="blk.id"
                    @change="onChangeCodeLang(blk, $event)"
                  >
                    <option v-for="lg in codeLangOptionsFor(blk.codeBlock.lang)" :key="lg" :value="lg">{{ lg || 'plain' }}</option>
                  </select>
                  <button
                    type="button"
                    class="autodown-lossless-code-copy"
                    @click="copyCodeBlock(blk)"
                  >{{ copiedCodeBlockId === blk.id ? '已复制 ✓' : '复制' }}</button>
                </div>
                <textarea
                  class="autodown-lossless-code-textarea"
                  :value="blk.codeBlock.body"
                  :rows="Math.max(2, blk.codeBlock.body.split(/\r?\n/).length)"
                  :readonly="!canLosslessEdit"
                  :data-code-body="blk.id"
                  spellcheck="false"
                  @compositionstart="composingCodeBlockId = blk.id"
                  @compositionend="onCodeBodyCompEnd(blk, $event)"
                  @input="onCodeBodyInput(blk, $event)"
                />
              </div>

              <!-- Interactive GFM Table Grid -->
              <div
                v-else-if="blk.kind === 'table' && blk.table"
                class="autodown-lossless-table-wrap"
              >
                <div class="autodown-lossless-table-main">
                  <table class="autodown-lossless-table">
                    <thead>
                      <tr>
                        <th v-for="cell in blk.table.headerRow.cells" :key="'h-' + cell.colIdx">
                          <input
                            type="text"
                            class="autodown-lossless-table-cell is-header"
                            :value="cell.text"
                            :readonly="!canLosslessEdit"
                            :data-table-cell="blk.id + ':0:' + cell.colIdx"
                            @change="onTableCellCommit(blk, 0, cell.colIdx, $event)"
                            @keydown.enter.prevent="($event.target as HTMLInputElement)?.blur()"
                          />
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr v-for="row in blk.table.bodyRows" :key="'r-' + row.rowIdx">
                        <td v-for="cell in row.cells" :key="'c-' + row.rowIdx + '-' + cell.colIdx">
                          <input
                            type="text"
                            class="autodown-lossless-table-cell"
                            :value="cell.text"
                            :readonly="!canLosslessEdit"
                            :data-table-cell="blk.id + ':' + row.rowIdx + ':' + cell.colIdx"
                            @change="onTableCellCommit(blk, row.rowIdx, cell.colIdx, $event)"
                            @keydown.enter.prevent="($event.target as HTMLInputElement)?.blur()"
                          />
                        </td>
                      </tr>
                    </tbody>
                  </table>
                  <button
                    v-if="canLosslessEdit"
                    type="button"
                    class="autodown-lossless-table-add-col"
                    title="新增一列"
                    :data-table-add-col="blk.id"
                    @click="onTableAddCol(blk)"
                  >+ 列</button>
                </div>
                <button
                  v-if="canLosslessEdit"
                  type="button"
                  class="autodown-lossless-table-add-row"
                  title="新增一行"
                  :data-table-add-row="blk.id"
                  @click="onTableAddRow(blk)"
                >+ 行</button>
              </div>

              <!-- Horizontal Rule -->
              <div
                v-else-if="blk.kind === 'hr'"
                class="autodown-lossless-hr"
              >
                <hr />
              </div>

              <!-- Truly Protected Unsupported Block (YAML frontmatter, raw HTML, $Ext, math/mermaid) -->
              <div
                v-else-if="blk.protectedSeg"
                class="autodown-protected-block"
                tabindex="0"
                :data-protected-id="blk.protectedSeg.id"
                :data-protected-kind="blk.protectedSeg.kind"
                :data-line="blk.line"
                :data-byte-start="blk.byteStart"
                :data-byte-end="blk.byteEnd"
                @keydown="onProtectedKeydown(blk.protectedSeg, $event)"
                @paste="onProtectedPaste(blk.protectedSeg, $event)"
                @beforeinput="onProtectedBeforeInput(blk.protectedSeg, $event)"
              >
                <div class="autodown-protected-block-header">
                  <span class="autodown-protected-badge">🔒 只读保护 · {{ blk.protectedSeg.label }}</span>
                </div>
                <pre class="autodown-protected-pre">{{ blk.protectedSeg.raw }}</pre>
              </div>
            </div>

            <div
              v-if="dragState.targetBlockId === blk.id && dragState.position === 'after'"
              class="autodown-drop-indicator is-bottom"
            />
          </div>

          <!-- PLAN-059: Block Action Menu (⋮⋮) -->
          <div
            v-if="blockMenuState.visible && canLosslessEdit"
            class="autodown-block-menu"
            :style="{ top: blockMenuState.top + 'px', left: blockMenuState.left + 'px' }"
            data-lossless-block-menu="true"
            @click.stop
          >
            <div class="autodown-block-menu-section">
              <div class="autodown-block-menu-title">转换为</div>
              <div class="autodown-block-menu-convert-grid">
                <button
                  v-for="opt in BLOCK_CONVERT_OPTIONS"
                  :key="opt.kind"
                  type="button"
                  class="autodown-block-menu-pill"
                  :data-convert-kind="opt.kind"
                  @click="onBlockMenuConvert(opt.kind)"
                >{{ opt.label }}</button>
              </div>
            </div>
            <div class="autodown-block-menu-divider" />
            <button type="button" class="autodown-block-menu-item" data-block-action="duplicate" @click="onBlockMenuDuplicate">复制块副本</button>
            <button type="button" class="autodown-block-menu-item" data-block-action="move-up" @click="onBlockMenuMove(-1)">上移块</button>
            <button type="button" class="autodown-block-menu-item" data-block-action="move-down" @click="onBlockMenuMove(1)">下移块</button>
            <div class="autodown-block-menu-divider" />
            <button type="button" class="autodown-block-menu-item is-danger" data-block-action="delete" @click="onBlockMenuDelete">删除块</button>
          </div>

          <!-- PLAN-059: Lossless `/` Slash Command Menu -->
          <div
            v-if="losslessSlash.visible && canLosslessEdit"
            class="autodown-slash-menu autodown-lossless-slash"
            :style="{ top: losslessSlash.top + 'px', left: losslessSlash.left + 'px' }"
            data-lossless-slash-menu="true"
            @click.stop
          >
            <div class="autodown-lossless-slash-search-wrap">
              <input
                ref="slashSearchInputEl"
                v-model="losslessSlash.query"
                type="text"
                class="autodown-lossless-slash-search"
                placeholder="搜索块类型（如 h1 / 待办 / 代码 / 表格）…"
                @keydown="onLosslessSlashKeydown"
              />
            </div>
            <div v-if="filteredLosslessSlashItems.length === 0" class="autodown-slash-menu-empty">无匹配块类型</div>
            <div v-else class="autodown-lossless-slash-grid">
              <button
                v-for="(item, idx) in filteredLosslessSlashItems"
                :key="item.kind"
                type="button"
                class="autodown-slash-menu-item autodown-lossless-slash-item"
                :class="{ active: idx === losslessSlash.selectedIdx }"
                :data-slash-kind="item.kind"
                @mouseenter="losslessSlash.selectedIdx = idx"
                @click="executeLosslessSlash(item.kind)"
              >
                <span class="autodown-lossless-slash-icon">{{ item.icon }}</span>
                <span class="autodown-slash-menu-title">{{ item.label }}</span>
              </button>
            </div>
          </div>
        </template>
      </div>
      <div v-else class="autodown-editor-content" data-engine-editor tabindex="-1" @keydown="onContentKeydown">
        <SlashMenu :editor="adapter" :items="slashItems" />
        <BubbleMenu :editor="adapter" />
        <!-- CodeBlockMenu anchors root-relative, mounts bare. TableMenu was
             retired (plan 037 T5): its verbs live in the table family
             widget's toolbar since the 026 #1 absorption — single table
             entry, no floating menu face at all. -->
        <CodeBlockMenu :editor="adapter" />
        <component
          :is="block.view"
          v-for="block in views"
          :key="block.id"
          v-bind="block.props"
        />
      </div>
    </div>
    <div v-if="!props.losslessMode && props.showActions !== false" class="autodown-editor-actions">
      <button type="button" class="autodown-editor-save" @click="emitSave">Save</button>
    </div>
  </div>
</template>

<script lang="ts">
// plan 033 T6: the pilot kinds' three-mode faces are the family widgets —
// ONE .at widget per kind serves view/stream (panel custom slot, panelOf)
// and edit (BlockComponent slots, registerBlockWidget), so the chrome has
// a single source and cross-mode style drift is structurally impossible.
// The edit-slot wrappers the widgets absorbed (fenceEditSlot's
// .autodown-codeblock-node + badge host chrome, math/mermaid's
// controller-construction shims) live INSIDE the widgets now. This lives
// in a PLAIN script block because <script setup> statements compile into
// setup() — they would only run at component creation, not at import.
// Keys are BlockType enum names ('Fence' IS the code block kind).
import { Value, attrGetStr, blockText } from '../../parser/block-model'
import type { BlockNode } from '../../parser/block-model'
import type { BlockEditCtx } from '../../render/block-component'
import { registerBlockWidget, panelOf } from '../../render/block-widget'
import { tableStreamFace } from '../../render/block-widget-panels'
import { registerPanel } from '../../render/panel-registry'
import { blockOfWNode } from '../../render/block-wnode'
import { TableEditorController } from '../engine/table-editor-controller'
import { currentNodeViewHost } from '../engine/node-view-host'
import TableBlockWidget from './TableBlockWidget.vue'
import CodeBlockWidget from './CodeBlockWidget.vue'
import MathBlockWidget from './MathBlockWidget.vue'
import MermaidBlockWidget from './MermaidBlockWidget.vue'
import DetailsBlockWidget from './DetailsBlockWidget.vue'
import QueryBlockWidget from './QueryBlockWidget.vue'
import EmbedBlockWidget from './EmbedBlockWidget.vue'
import CalloutBlockWidget from './CalloutBlockWidget.vue'
import BlockquoteBlockWidget from './BlockquoteBlockWidget.vue'
import ListBlockWidget from './ListBlockWidget.vue'

// the three pilot families (plan 033): one widget, three modes — the
// BlockComponent slots mount the widget with the right mode, and the panel
// registrations below mount the SAME widget's view face for the preview
// column / static render (CodeBlockMenu's host contract — badge +
// data-language wrapper — rides the widget's edit mode).
registerBlockWidget('Fence', CodeBlockWidget)
registerBlockWidget('MathBlock', MathBlockWidget)
registerBlockWidget('Mermaid', MermaidBlockWidget)

// the container families (plan 042 T2): the same family contract for the
// composite kinds — the registered edit slot mounts the widget, and the
// assembly injects the focus-path recursion (children/items closures +
// repaint version) through BlockEditCtx; the retired hand-rolled
// containerEditSlot dispatch lived in the setup script's assembly. A
// directly-selected container (engine.select on the kind, never via click —
// focus-path.ts keeps descending for composite kinds) takes the preview-
// pipeline fallback below: its children are off-path by definition.
// This retires the node-view fallback arm for these kinds: the widget comes
// from the registry (one chrome source, three slots), the recursion stays
// at the single assembly point (the BlockChildren hole's contract).
function previewChildrenOf(node: BlockNode): () => VNode[] {
  return () => renderNodes(blockNodesToWNodes(node.children), true)
}

/** List items flattened to the widget's chrome data with preview bodies —
 *  listEditItems' module-scope sibling (the assembly's injected closure
 *  carries the focus-path recursion; this is the fallback face). */
function previewItemsOf(node: BlockNode): unknown[] {
  return node.children.map((item) => {
    const task = attrGet(item.attrs, 'checked') != null
    return {
      id: item.id,
      task,
      checked: attrGetBool(item.attrs, 'checked', false),
      cls: 'list-item' + (task ? ' task-item' : ''),
      children_slot: () => renderNodes(blockNodesToWNodes(item.children), true),
    }
  })
}

/** The container families' edit slot: the widget mount plus the kind's
 *  chrome-data prop (children closure / list items), from the assembly
 *  injection when present, the preview fallback otherwise. */
function containerEditFace(
  widget: unknown,
  extra: (node: BlockNode, ctx: BlockEditCtx) => Record<string, unknown>,
) {
  return (node: BlockNode, ctx: BlockEditCtx) =>
    h(widget as any, {
      mode: 'edit',
      node,
      ctx: { engine: ctx.engine, blockId: ctx.blockId, readonly: ctx.readonly },
      final: true,
      version: ctx.version ?? 0,
      ...extra(node, ctx),
    })
}

registerBlockWidget('Callout', CalloutBlockWidget, {
  edit: containerEditFace(CalloutBlockWidget, (node, ctx) => ({ children: ctx.children ?? previewChildrenOf(node) })),
})
registerBlockWidget('Blockquote', BlockquoteBlockWidget, {
  edit: containerEditFace(BlockquoteBlockWidget, (node, ctx) => ({ children: ctx.children ?? previewChildrenOf(node) })),
})
registerBlockWidget('ListBlock', ListBlockWidget, {
  // items is FLAT DATA (the widget v-fors the array itself), unlike the
  // children closure — call the injection at slot-call time (the assembly's
  // render closure re-runs per repaint, so the timing matches the retired
  // hand-rolled dispatch)
  edit: containerEditFace(ListBlockWidget, (node, ctx) => ({ items: ctx.items ? ctx.items() : previewItemsOf(node) })),
})
// Details joins the family registration (its T1 parity diff was real — the
// streaming pane's summary row rendered unstyled); the editor-side PANEL
// registration below stays (its marker verb needs the live host window's
// engine), the assembly's hand-rolled edit dispatch retires with the rest.
registerBlockWidget('Details', DetailsBlockWidget, {
  edit: containerEditFace(DetailsBlockWidget, (node, ctx) => ({ children: ctx.children ?? previewChildrenOf(node) })),
})

// The table family (plan 042 T3): registerBlockWidget replaces the 037
// edit-only registration — TableEditorController semantics unchanged (the
// edit slot constructs it internally, verbatim from the retired
// tableEditSlot); the STREAM slot reuses the render-side tableStreamFace
// (block-widget-panels registers it for pure-render consumers too — the
// ```json table segments hand the slot a render-model payload {columns,
// rows}, which the generic family wrapper's node prop would not deliver to
// the widget's columns/rows props), and the view slot mounts the view face
// from a model node (flat cells with preview bodies — the panel adapter's
// sibling; the panel registry keeps serving the renderNodes pipeline).
function tableAlignClass(align: string): string {
  if (align === 'center') return 'text-center'
  if (align === 'right') return 'text-right'
  return 'text-left'
}

/** Edit-cell chrome data: flat {id, text, cls} over the model — the 037
 *  TableEditorBlock boundary (commands/cell-commit semantics stay on the
 *  controller). */
function tableEditCell(c: BlockNode) {
  return { id: c.id, text: blockText(c), cls: tableAlignClass(attrGetStr(c.attrs, 'align', 'left')) }
}

/** View-cell chrome data: the same flat boundary with a preview body slot
 *  (the panel adapter's children_slot shape). */
function tableViewCell(c: BlockNode) {
  return {
    id: c.id,
    cls: tableAlignClass(attrGetStr(c.attrs, 'align', 'left')),
    children_slot: () => renderNodes(blockNodesToWNodes(c.children), true),
  }
}

registerBlockWidget('Table', TableBlockWidget, {
  edit: (node: BlockNode, ctx: BlockEditCtx) => {
    const rows = node.children
    return h(TableBlockWidget, {
      mode: 'edit',
      controller: new TableEditorController(ctx.engine, ctx.blockId),
      blockId: ctx.blockId,
      readonly: ctx.readonly,
      final: true,
      header_cells: (rows[0]?.children ?? []).map(tableEditCell),
      body_rows: rows.slice(1).map((row) => ({ id: row.id, cells: row.children.map(tableEditCell) })),
      // filler for the generated required-prop checks (the 033 ctx:null
      // idiom) — the edit face reads none
      columns: [],
      rows: [],
    })
  },
  stream: tableStreamFace,
  view: (node: BlockNode, final: boolean) => {
    const rows = node.children
    return h(TableBlockWidget, {
      mode: 'view',
      controller: null,
      blockId: '',
      readonly: false,
      final,
      header_cells: (rows[0]?.children ?? []).map(tableViewCell),
      body_rows: rows.slice(1).map((row) => ({ id: row.id, cells: row.children.map(tableViewCell) })),
      columns: [],
      rows: [],
    })
  },
})

// Node-view preview panels: the pilot kinds mount their family widgets'
// view face through the 017 panel registry's custom slot (plan 033 — same
// registration surface as the edit slots above, module scope). Plan 038
// T6 closes the family conversion: Query/Embed join panelOf too (their
// node views retired — 17 kinds, one widget each). renderNodes comes from
// the setup script's imports (dual-script hoisting — the `h` rule).
import type { PanelRenderCtx } from '../../render/panel-registry'

/** Static-render fallback model (Details panel only — query/embed went
 *  through panelOf's own fallback in plan 038 T6): kind + the WNode slot
 *  data the widget reads (attrs for the details summary/open). */
function wnodeFallbackModel(kindValue: BlockType, w: any): BlockNode {
  const attrs: { key: string; value: Value }[] = []
  if (w?.type === 'details') {
    attrs.push({ key: 'summary', value: Value.Str(String(w.text ?? '')) })
    if (w?.loading === true) attrs.push({ key: 'open', value: Value.Bool(true) })
  }
  return {
    id: 'nv',
    kind: kindValue,
    attrs,
    children: [],
    inlines: [],
    source: { start: 0, end: 0 },
  } as unknown as BlockNode
}

registerPanel(
  'Details',
  // plan 035 T6: the family widget replaces the retired DetailsNodeView —
  // same view face, plus the marker verb riding the live host window's
  // engine (the preview-side toggle writes `open` back through the model,
  // the host-protocol contract) and the body through the BlockChildren
  // closure instead of the node-view injection key.
  (ctx: PanelRenderCtx) => {
    const host = currentNodeViewHost()
    const model = blockOfWNode(ctx.node) ?? wnodeFallbackModel(BlockType.Details, ctx.node)
    return h(DetailsBlockWidget, {
      mode: 'view',
      node: model,
      final: ctx.final ?? true,
      ctx: host ? { engine: host.engine, blockId: model.id, readonly: true } : null,
      children: decorateBody(currentPanelDecorator(), () =>
        renderNodes((ctx.node as any).children ?? [], true)),
      version: 0,
    })
  },
)

// the render-type families: the widget's view face IS the panel (panelOf
// resolves the model back-link / fabricates one from the WNode slots).
// Plan 038 T6: Query/Embed join — the two node views retired, 17 kinds
// now one family widget each.
registerPanel('MathBlock', panelOf(MathBlockWidget))
registerPanel('Mermaid', panelOf(MermaidBlockWidget))
registerPanel('Query', panelOf(QueryBlockWidget))
registerPanel('Embed', panelOf(EmbedBlockWidget))

// frozen expose contract (EDITOR-CONTRACT.md) — declared in the plain
// script block: with dual scripts, type exports must live here, and the
// script setup below sees the module-scope type.
export interface BlockInfo {
  id: string
  index: number
  pos: number
  el: HTMLElement
  top: number
  height: number
}
</script>

<script setup lang="ts">
// EngineEditor (plan 018 Phase 2/3) — the self-built editor top level:
// per-leaf-block contenteditable hosts + the ./render pipeline for preview
// (live-preview compromise: the focused leaf block renders SOURCE, every
// other block renders PREVIEW — 块粒度 text/code 翻转, design §8 v1).
//
// Experimental parallel component during the Tiptap retirement (plan 018);
// AutoDownEditor switches to this assembly in Phase 4. The frozen external
// contract (EDITOR-CONTRACT.md) — root classes, data-block-id, getBlockMap —
// is preserved from day one.
import { computed, defineComponent, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
// Value comes from the plain script block's import (dual scripts share
// one module scope)
import { BlockPos, BlockType, Selection, attrGet, attrGetBool, attrGetInt, findBlock } from '../../parser/block-model'
import { parse_blocks } from '../../parser/markdown-parser'
import { serialize } from '../../parser/serializer'
import { renderNodes } from '../../render/render-node'
import { blockNodesToWNodes } from '../../render/block-wnode'
import { editSlotFor } from '../../render/block-component'
import { h, type VNode } from 'vue'
import { EditorEngine } from '../engine/editor-engine'
import { BlockHostController, isEditableLeaf } from '../engine/host-controller'
import { captureClickCaret, resolveClickHit, slotAnchorOf } from '../engine/click-caret'
import { historyActionOf, runHistory } from '../engine/undo-wiring'
import { focusPathOf, focusTargetOf, lastFocusTargetOf } from '../engine/focus-path'
import { domRangeToBlockRange } from '../engine/selection-map'
import { spansToHtml } from '../engine/rich-html'
import RichTextHost from './RichTextHost.vue'
import BubbleMenu from '../menus/BubbleMenu.vue'
import CodeBlockMenu from '../menus/CodeBlockMenu.vue'
import { SlashMenu, getSlashItems } from '../slash-manifest'
import { createEditorAdapter } from '../engine/tiptap-adapter'
import { pushNodeViewHost, popNodeViewHost } from '../engine/node-view-host'
import { currentPanelDecorator } from '../../render/panel-registry'
import { decorateBody } from '../../render/block-widget'
import { registerWikilinkOpener, currentWikilinkOpener, type WikilinkOpener } from '../../render/wikilink-opener'
import { setDataLoaders, getDataLoaders, type RunQueryFn, type LoadBlockFn } from '../engine/data-loaders'
import {
  buildLosslessRichModel,
  applyLosslessRichEdit,
  diffSpanTextUtf8,
  lineNumberAtByte,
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
  type DocFormat,
  type EditableTextSpan,
  type ProtectedSpan,
  type LosslessRichBlock,
  type LosslessListItem,
  type LosslessRichEditResult,
  type BlockInsertKind,
  type BlockConvertKind,
  type InlineMarkKind,
} from '../engine/lossless-rich-patch'
import { byteLengthOf } from '../../parser/source-map'

const props = defineProps<{
  content?: string
  modelValue?: string
  placeholder?: string
  extraSlashItems?: unknown[]
  /** stream→edit v1 gate (plan 023 P2T2): while true the focused editing
   *  faces render read-only (banner + disabled) via BlockEditCtx.readonly;
   *  the stream landing flips it back and the faces unlock. */
  streaming?: boolean
  /** Query/Embed data loaders (plan 038 T1): jade passes both straight
   *  through EditorShell — unpassed props keep the "No query runner
   *  configured" placeholder states. */
  runQuery?: RunQueryFn
  loadBlock?: LoadBlockFn
  /** Theme declaration entry (PLAN-051 T4): mirrors StreamingRenderer's
   *  darkMode/accent — the DSL `dark_mode:`/`accent:` bindings land here so
   *  the editor pane renders the same palette档 as the view pane. Values
   *  per auto-lang Design 22 §7; unpassed = light/indigo (现状零差异). */
  darkMode?: boolean
  accent?: 'indigo' | 'coral' | 'ocean' | 'sage' | 'amber'
  /** PLAN-052: Lossless source-range rich editing mode. When true, never
   *  calls `serialize()` to overwrite source; emits versioned local `rich-patch`
   *  or `rich-fallback` events instead and hides the engine Save button. */
  losslessMode?: boolean
  format?: 'ad' | 'md'
  docUid?: number
  docKey?: string
  docRev?: number
  canEdit?: boolean
  showActions?: boolean
}>()

const ACCENTS = ['indigo', 'coral', 'ocean', 'sage', 'amber'] as const
const accentAttr = computed(() =>
  ACCENTS.includes(props.accent as (typeof ACCENTS)[number]) ? props.accent : 'indigo'
)

const ambientDark = ref(false)
const isDarkActive = computed(() => props.darkMode || ambientDark.value)

onMounted(() => {
  if (typeof document !== 'undefined') {
    const checkDark = () => {
      ambientDark.value = Boolean(
        document.documentElement.classList.contains('dark') ||
        document.documentElement.getAttribute('data-theme') === 'dark' ||
        root.value?.closest('.dark, [data-theme="dark"]')
      )
    }
    checkDark()
    const observer = new MutationObserver(checkDark)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    if (root.value?.parentElement) {
      observer.observe(root.value.parentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] })
    }
    onBeforeUnmount(() => observer.disconnect())
  }
})

const emit = defineEmits<{
  (e: 'update', md: string): void
  (e: 'update:modelValue', md: string): void
  (e: 'save', md: string): void
  (e: 'focusblock', block: { id: string; height: number } | null): void
  (e: 'open-wiki-link', title: string, blockId?: string): void
  (
    e: 'rich-patch',
    uid: number,
    key: string,
    rev: number,
    baseVersion: string,
    byteStart: number,
    byteEnd: number,
    unitStart: number,
    unitEnd: number,
    insertText: string,
    beforeText: string,
  ): void
  (
    e: 'rich-fallback',
    uid: number,
    key: string,
    rev: number,
    reason: string,
    message: string,
    line: number,
    byteStart: number,
    byteEnd: number,
    pendingText: string,
  ): void
  (e: 'rich-undo'): void
  (e: 'rich-redo'): void
}>()

// -- PLAN-052 + PLAN-059 lossless rich-edit surface --------------------------------
const losslessRoot = ref<HTMLElement | null>(null)
const slashSearchInputEl = ref<HTMLInputElement | null>(null)
const bubbleLinkInputEl = ref<HTMLInputElement | null>(null)
const canLosslessEdit = computed(() => props.canEdit !== false && !props.streaming)
const losslessSource = computed(() => props.modelValue ?? props.content ?? '')
const losslessFormat = computed<DocFormat>(() => (props.format === 'md' ? 'md' : 'ad'))
const losslessModel = computed(() =>
  props.losslessMode
    ? buildLosslessRichModel(losslessSource.value, losslessFormat.value)
    : buildLosslessRichModel('', 'ad'),
)
const composingSpans = new Set<string>()
const lastSpanCaret = new Map<string, number>()
const composingCodeBlockId = ref<string | null>(null)
const copiedCodeBlockId = ref<string | null>(null)

const BLOCK_CONVERT_OPTIONS: Array<{ kind: BlockConvertKind; label: string }> = [
  { kind: 'paragraph', label: '正文' },
  { kind: 'h1', label: 'H1' },
  { kind: 'h2', label: 'H2' },
  { kind: 'h3', label: 'H3' },
  { kind: 'task', label: '待办' },
  { kind: 'bullet', label: '列表' },
  { kind: 'ordered', label: '编号' },
  { kind: 'quote', label: '引用' },
  { kind: 'callout', label: '提示块' },
  { kind: 'code', label: '代码块' },
]

const LOSSLESS_SLASH_ITEMS: Array<{ kind: BlockInsertKind; icon: string; label: string; keywords: string }> = [
  { kind: 'h1', icon: 'H1', label: '标题 1', keywords: 'h1 heading 1 标题 bt' },
  { kind: 'h2', icon: 'H2', label: '标题 2', keywords: 'h2 heading 2 标题 bt' },
  { kind: 'h3', icon: 'H3', label: '标题 3', keywords: 'h3 heading 3 标题 bt' },
  { kind: 'task', icon: '☑', label: '待办清单 [ ]', keywords: 'task todo checkbox 待办 db' },
  { kind: 'bullet', icon: '•', label: '无序列表', keywords: 'bullet ul list 无序 列表 lb' },
  { kind: 'ordered', icon: '1.', label: '有序列表', keywords: 'ordered ol number 有序 编号 bh' },
  { kind: 'quote', icon: '❝', label: '引用', keywords: 'quote blockquote 引用 yy' },
  { kind: 'callout', icon: '💡', label: '高亮提示块 Callout', keywords: 'callout note tip warning 提示 高亮 ts' },
  { kind: 'code', icon: '</>', label: '代码块', keywords: 'code fence 代码 dm' },
  { kind: 'table', icon: '⊞', label: '表格', keywords: 'table grid 表格 bg' },
  { kind: 'hr', icon: '—', label: '分割线', keywords: 'hr divider line 分割线 fg' },
  { kind: 'paragraph', icon: '¶', label: '正文段落', keywords: 'paragraph text 正文 段落 zw' },
]

const CODE_LANG_PRESETS = ['rust', 'ts', 'js', 'python', 'bash', 'json', 'auto', 'html', 'css', 'sql', 'yaml', 'text', '']
const CALLOUT_PRESETS = ['NOTE', 'TIP', 'WARNING', 'IMPORTANT', 'CAUTION']

const blockMenuState = ref<{ visible: boolean; blockId: string; top: number; left: number }>({
  visible: false,
  blockId: '',
  top: 0,
  left: 0,
})

const losslessSlash = ref<{
  visible: boolean
  afterBlockId: string
  convertEmptyBlock: boolean
  query: string
  selectedIdx: number
  top: number
  left: number
}>({
  visible: false,
  afterBlockId: '',
  convertEmptyBlock: false,
  query: '',
  selectedIdx: 0,
  top: 0,
  left: 0,
})

const losslessBubble = ref<{
  visible: boolean
  spanId: string
  selByteStart: number
  selByteEnd: number
  top: number
  left: number
  linkMode: boolean
  linkHref: string
}>({
  visible: false,
  spanId: '',
  selByteStart: 0,
  selByteEnd: 0,
  top: 0,
  left: 0,
  linkMode: false,
  linkHref: 'https://',
})

const dragState = ref<{
  sourceBlockId: string
  targetBlockId: string
  position: 'before' | 'after' | null
}>({
  sourceBlockId: '',
  targetBlockId: '',
  position: null,
})

const filteredLosslessSlashItems = computed(() => {
  const q = losslessSlash.value.query.trim().toLowerCase()
  if (!q) return LOSSLESS_SLASH_ITEMS
  return LOSSLESS_SLASH_ITEMS.filter(
    (it) => it.label.toLowerCase().includes(q) || it.keywords.toLowerCase().includes(q) || it.kind.includes(q),
  )
})

function closeLosslessPopups(): void {
  blockMenuState.value.visible = false
  losslessSlash.value.visible = false
}

function onLosslessCanvasClick(): void {
  closeLosslessPopups()
}

function emitLosslessPatch(res: LosslessRichEditResult): boolean {
  if (res.ok && res.patch) {
    emit(
      'rich-patch',
      props.docUid ?? 0,
      props.docKey ?? '',
      props.docRev ?? 0,
      losslessModel.value.version,
      res.patch.start,
      res.patch.end,
      res.unitStart,
      res.unitEnd,
      res.patch.text,
      res.before,
    )
    return true
  }
  emitRichFallback(
    res.reason,
    res.message,
    res.fallbackLine,
    res.fallbackByteStart,
    res.fallbackByteEnd,
    res.pendingText,
  )
  return false
}

function relativeCoordsFor(el: HTMLElement | null): { top: number; left: number } {
  const host = losslessRoot.value
  if (!host || !el) return { top: 24, left: 48 }
  const hRect = host.getBoundingClientRect()
  const eRect = el.getBoundingClientRect()
  return {
    top: Math.max(4, eRect.bottom - hRect.top + 6),
    left: Math.max(8, eRect.left - hRect.left),
  }
}

function calloutIconOf(ct: string): string {
  switch (ct.toUpperCase()) {
    case 'TIP':
      return '💡'
    case 'WARNING':
      return '⚠️'
    case 'IMPORTANT':
      return '❗'
    case 'CAUTION':
      return '🔥'
    default:
      return 'ℹ️'
  }
}

function calloutLabelOf(ct: string): string {
  switch (ct.toUpperCase()) {
    case 'TIP':
      return '提示 TIP'
    case 'WARNING':
      return '警告 WARNING'
    case 'IMPORTANT':
      return '重要 IMPORTANT'
    case 'CAUTION':
      return '注意 CAUTION'
    case 'NOTE':
      return '备注 NOTE'
    default:
      return ct.toUpperCase()
  }
}

function calloutTypesFor(current: string): string[] {
  const upper = current.toUpperCase()
  return CALLOUT_PRESETS.includes(upper) ? CALLOUT_PRESETS : [upper, ...CALLOUT_PRESETS]
}

function codeLangOptionsFor(current: string): string[] {
  return CODE_LANG_PRESETS.includes(current) ? CODE_LANG_PRESETS : [current, ...CODE_LANG_PRESETS]
}

function onToggleTaskItem(item: LosslessListItem): void {
  if (!canLosslessEdit.value) return
  const res = toggleTaskItemPatch(losslessSource.value, losslessFormat.value, losslessModel.value.version, item.id)
  emitLosslessPatch(res)
}

function onChangeCalloutType(blk: LosslessRichBlock, e: Event): void {
  if (!canLosslessEdit.value) return
  const nextType = (e.target as HTMLSelectElement).value
  const res = editCalloutTypePatch(losslessSource.value, losslessFormat.value, losslessModel.value.version, blk.id, nextType)
  emitLosslessPatch(res)
}

function onChangeCodeLang(blk: LosslessRichBlock, e: Event): void {
  if (!canLosslessEdit.value) return
  const nextLang = (e.target as HTMLSelectElement).value
  const res = editCodeBlockLangPatch(losslessSource.value, losslessFormat.value, losslessModel.value.version, blk.id, nextLang)
  emitLosslessPatch(res)
}

function commitCodeBody(blk: LosslessRichBlock, nextBody: string): void {
  if (!canLosslessEdit.value) return
  if (blk.codeBlock && nextBody === blk.codeBlock.body) return
  const res = editCodeBlockBodyPatch(losslessSource.value, losslessFormat.value, losslessModel.value.version, blk.id, nextBody)
  emitLosslessPatch(res)
}

function onCodeBodyCompEnd(blk: LosslessRichBlock, e: CompositionEvent): void {
  composingCodeBlockId.value = null
  const el = e.currentTarget as HTMLTextAreaElement | null
  if (el) commitCodeBody(blk, el.value)
}

function onCodeBodyInput(blk: LosslessRichBlock, e: Event): void {
  if (composingCodeBlockId.value === blk.id || (e as InputEvent).isComposing) return
  const el = e.currentTarget as HTMLTextAreaElement | null
  if (el) commitCodeBody(blk, el.value)
}

function copyCodeBlock(blk: LosslessRichBlock): void {
  const body = blk.codeBlock?.body ?? ''
  if (typeof navigator !== 'undefined' && navigator.clipboard) {
    void navigator.clipboard.writeText(body)
  }
  copiedCodeBlockId.value = blk.id
  setTimeout(() => {
    if (copiedCodeBlockId.value === blk.id) copiedCodeBlockId.value = null
  }, 1500)
}

function onTableCellCommit(blk: LosslessRichBlock, rowIdx: number, colIdx: number, e: Event): void {
  if (!canLosslessEdit.value) return
  const el = e.target as HTMLInputElement
  const res = editTableCellPatch(
    losslessSource.value,
    losslessFormat.value,
    losslessModel.value.version,
    blk.id,
    rowIdx,
    colIdx,
    el.value,
  )
  if (!emitLosslessPatch(res)) {
    const row = rowIdx === 0 ? blk.table?.headerRow : blk.table?.bodyRows[rowIdx - 1]
    el.value = row?.cells[colIdx]?.text ?? ''
  }
}

function onTableAddRow(blk: LosslessRichBlock): void {
  if (!canLosslessEdit.value) return
  const res = addTableRowPatch(losslessSource.value, losslessFormat.value, losslessModel.value.version, blk.id)
  emitLosslessPatch(res)
}

function onTableAddCol(blk: LosslessRichBlock): void {
  if (!canLosslessEdit.value) return
  const res = addTableColPatch(losslessSource.value, losslessFormat.value, losslessModel.value.version, blk.id)
  emitLosslessPatch(res)
}

// -- Block gutter & block action menu ----------------------------------------------
function toggleBlockMenu(blk: LosslessRichBlock, e: MouseEvent): void {
  if (!canLosslessEdit.value || blk.kind === 'protected') return
  losslessSlash.value.visible = false
  if (blockMenuState.value.visible && blockMenuState.value.blockId === blk.id) {
    blockMenuState.value.visible = false
    return
  }
  const pos = relativeCoordsFor(e.currentTarget as HTMLElement | null)
  blockMenuState.value = {
    visible: true,
    blockId: blk.id,
    top: pos.top,
    left: pos.left,
  }
}

function onBlockMenuConvert(targetKind: BlockConvertKind): void {
  const id = blockMenuState.value.blockId
  blockMenuState.value.visible = false
  if (!id) return
  const res = convertBlockTypePatch(losslessSource.value, losslessFormat.value, losslessModel.value.version, id, targetKind)
  emitLosslessPatch(res)
}

function onBlockMenuDuplicate(): void {
  const id = blockMenuState.value.blockId
  blockMenuState.value.visible = false
  if (!id) return
  const res = duplicateBlockPatch(losslessSource.value, losslessFormat.value, losslessModel.value.version, id)
  emitLosslessPatch(res)
}

function onBlockMenuDelete(): void {
  const id = blockMenuState.value.blockId
  blockMenuState.value.visible = false
  if (!id) return
  const res = deleteBlockPatch(losslessSource.value, losslessFormat.value, losslessModel.value.version, id)
  emitLosslessPatch(res)
}

function onBlockMenuMove(delta: -1 | 1): void {
  const id = blockMenuState.value.blockId
  blockMenuState.value.visible = false
  if (!id) return
  const blocks = losslessModel.value.blocks
  const idx = blocks.findIndex((b) => b.id === id)
  if (idx === -1) return
  let targetIdx = idx + delta
  while (targetIdx >= 0 && targetIdx < blocks.length && blocks[targetIdx].kind === 'protected') {
    targetIdx += delta
  }
  if (targetIdx < 0 || targetIdx >= blocks.length) return
  const targetBlk = blocks[targetIdx]
  const res = moveBlockPatch(
    losslessSource.value,
    losslessFormat.value,
    losslessModel.value.version,
    id,
    targetBlk.id,
    delta < 0 ? 'before' : 'after',
  )
  emitLosslessPatch(res)
}

// -- HTML5 Drag Reorder ------------------------------------------------------------
function onBlockDragStart(blk: LosslessRichBlock, e: DragEvent): void {
  if (!canLosslessEdit.value || blk.kind === 'protected') {
    e.preventDefault()
    return
  }
  closeLosslessPopups()
  dragState.value = { sourceBlockId: blk.id, targetBlockId: '', position: null }
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move'
    e.dataTransfer.setData('text/plain', blk.id)
  }
}

function onBlockDragOver(blk: LosslessRichBlock, e: DragEvent): void {
  if (!dragState.value.sourceBlockId || dragState.value.sourceBlockId === blk.id || blk.kind === 'protected') return
  e.preventDefault()
  const rowEl = e.currentTarget as HTMLElement | null
  if (!rowEl) return
  const rect = rowEl.getBoundingClientRect()
  const pos: 'before' | 'after' = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after'
  dragState.value.targetBlockId = blk.id
  dragState.value.position = pos
}

function onBlockDragLeave(blk: LosslessRichBlock): void {
  if (dragState.value.targetBlockId === blk.id) {
    dragState.value.targetBlockId = ''
    dragState.value.position = null
  }
}

function onBlockDrop(blk: LosslessRichBlock, e: DragEvent): void {
  e.preventDefault()
  e.stopPropagation()
  const srcId = dragState.value.sourceBlockId
  const pos = dragState.value.position ?? 'after'
  dragState.value = { sourceBlockId: '', targetBlockId: '', position: null }
  if (!srcId || srcId === blk.id || blk.kind === 'protected') return
  const res = moveBlockPatch(losslessSource.value, losslessFormat.value, losslessModel.value.version, srcId, blk.id, pos)
  emitLosslessPatch(res)
}

function onBlockDragEnd(): void {
  dragState.value = { sourceBlockId: '', targetBlockId: '', position: null }
}

// -- Lossless `/` Slash Command Menu -----------------------------------------------
function openSlashMenuForBlock(blk: LosslessRichBlock, e: Event, convertEmpty = false): void {
  if (!canLosslessEdit.value) return
  blockMenuState.value.visible = false
  const triggerEl = e.currentTarget as HTMLElement | null
  const rowEl = triggerEl?.closest<HTMLElement>('.autodown-block-row') ?? triggerEl
  const pos = relativeCoordsFor(rowEl)
  losslessSlash.value = {
    visible: true,
    afterBlockId: blk.id,
    convertEmptyBlock: convertEmpty,
    query: '',
    selectedIdx: 0,
    top: pos.top,
    left: Math.max(44, pos.left),
  }
  nextTick(() => slashSearchInputEl.value?.focus())
}

function onLosslessSlashKeydown(e: KeyboardEvent): void {
  const items = filteredLosslessSlashItems.value
  if (e.key === 'Escape') {
    e.preventDefault()
    losslessSlash.value.visible = false
    return
  }
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    if (items.length > 0) {
      losslessSlash.value.selectedIdx = (losslessSlash.value.selectedIdx + 1) % items.length
    }
    return
  }
  if (e.key === 'ArrowUp') {
    e.preventDefault()
    if (items.length > 0) {
      losslessSlash.value.selectedIdx = (losslessSlash.value.selectedIdx - 1 + items.length) % items.length
    }
    return
  }
  if (e.key === 'Enter') {
    e.preventDefault()
    const picked = items[losslessSlash.value.selectedIdx] ?? items[0]
    if (picked) executeLosslessSlash(picked.kind)
  }
}

function executeLosslessSlash(kind: BlockInsertKind): void {
  const { afterBlockId, convertEmptyBlock } = losslessSlash.value
  losslessSlash.value.visible = false
  if (convertEmptyBlock && afterBlockId) {
    const blk = losslessModel.value.blocks.find((b) => b.id === afterBlockId)
    if (blk && blk.parts.length === 1 && blk.parts[0].type === 'editable' && blk.parts[0].span.isEmptyDocPlaceholder) {
      const res = insertBlockAfterPatch(losslessSource.value, losslessFormat.value, losslessModel.value.version, '', kind)
      emitLosslessPatch(res)
      return
    }
  }
  const res = insertBlockAfterPatch(losslessSource.value, losslessFormat.value, losslessModel.value.version, afterBlockId, kind)
  emitLosslessPatch(res)
}

// -- Lossless Selection Bubble Menu ------------------------------------------------
function getSingleSpanSelectionBytes(): { span: EditableTextSpan; selByteStart: number; selByteEnd: number; rect: DOMRect } | null {
  if (typeof window === 'undefined' || !props.losslessMode) return null
  const sel = window.getSelection()
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null
  const range = sel.getRangeAt(0)
  const startNode = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : (range.startContainer as HTMLElement)
  const endNode = range.endContainer.nodeType === 3 ? range.endContainer.parentElement : (range.endContainer as HTMLElement)
  const startSpanEl = startNode?.closest<HTMLElement>('[data-span-id]')
  const endSpanEl = endNode?.closest<HTMLElement>('[data-span-id]')
  if (!startSpanEl || !endSpanEl || startSpanEl !== endSpanEl || !losslessRoot.value?.contains(startSpanEl)) {
    return null
  }
  const spanId = startSpanEl.dataset.spanId
  if (!spanId) return null
  const span = losslessModel.value.spans.find((s) => s.id === spanId)
  if (!span) return null

  const preStart = document.createRange()
  preStart.selectNodeContents(startSpanEl)
  preStart.setEnd(range.startContainer, range.startOffset)
  const preEnd = document.createRange()
  preEnd.selectNodeContents(startSpanEl)
  preEnd.setEnd(range.endContainer, range.endOffset)

  const uStart = preStart.toString().length
  const uEnd = preEnd.toString().length
  if (uEnd <= uStart) return null
  const localByteStart = byteLengthOf(span.text.slice(0, uStart))
  const localByteEnd = byteLengthOf(span.text.slice(0, uEnd))
  return {
    span,
    selByteStart: span.byteStart + localByteStart,
    selByteEnd: span.byteStart + localByteEnd,
    rect: range.getBoundingClientRect(),
  }
}

function updateLosslessBubbleFromSelection(): void {
  if (!props.losslessMode || !canLosslessEdit.value) {
    losslessBubble.value.visible = false
    return
  }
  if (losslessBubble.value.linkMode) return
  const info = getSingleSpanSelectionBytes()
  const host = losslessRoot.value
  if (!info || !host) {
    losslessBubble.value.visible = false
    return
  }
  const hRect = host.getBoundingClientRect()
  const top = Math.max(0, info.rect.top - hRect.top - 42)
  const left = Math.max(8, Math.min(hRect.width - 220, info.rect.left - hRect.left + info.rect.width / 2 - 96))
  losslessBubble.value = {
    visible: true,
    spanId: info.span.id,
    selByteStart: info.selByteStart,
    selByteEnd: info.selByteEnd,
    top,
    left,
    linkMode: false,
    linkHref: 'https://',
  }
}

function applyBubbleMark(mark: InlineMarkKind, href?: string): void {
  if (!canLosslessEdit.value) return
  const { spanId, selByteStart, selByteEnd } = losslessBubble.value
  if (!spanId || selByteEnd <= selByteStart) return
  const res = toggleInlineMarkPatch(
    losslessSource.value,
    losslessFormat.value,
    losslessModel.value.version,
    spanId,
    selByteStart,
    selByteEnd,
    mark,
    href,
  )
  losslessBubble.value.visible = false
  losslessBubble.value.linkMode = false
  emitLosslessPatch(res)
}

function openBubbleLinkInput(): void {
  losslessBubble.value.linkMode = true
  nextTick(() => bubbleLinkInputEl.value?.focus())
}

function confirmBubbleLink(): void {
  applyBubbleMark('link', losslessBubble.value.linkHref)
}

function currentCaretOffsetIn(el: HTMLElement): number {
  const sel = typeof window === 'undefined' ? null : window.getSelection()
  if (!sel || sel.rangeCount === 0) return (el.textContent ?? '').length
  const range = sel.getRangeAt(0)
  if (!el.contains(range.endContainer)) return (el.textContent ?? '').length
  const pre = document.createRange()
  pre.selectNodeContents(el)
  pre.setEnd(range.endContainer, range.endOffset)
  return pre.toString().length
}

function restoreCaretOffsetIn(el: HTMLElement, offset: number): void {
  if (typeof document === 'undefined' || typeof window === 'undefined') return
  const sel = window.getSelection()
  if (!sel) return
  const text = el.textContent ?? ''
  const target = Math.max(0, Math.min(offset, text.length))
  const range = document.createRange()
  if (el.firstChild && el.firstChild.nodeType === 3) {
    range.setStart(el.firstChild, Math.min(target, (el.firstChild.textContent ?? '').length))
  } else {
    range.setStart(el, 0)
  }
  range.collapse(true)
  sel.removeAllRanges()
  sel.addRange(range)
}

function syncLosslessSpanEl(el: unknown, span: EditableTextSpan): void {
  if (!el || !(el instanceof HTMLElement)) return
  if (composingSpans.has(span.id)) return
  if (el.textContent !== span.text) {
    const isFocused = typeof document !== 'undefined' && document.activeElement === el
    const savedCaret = lastSpanCaret.get(span.id) ?? currentCaretOffsetIn(el)
    el.textContent = span.text
    if (isFocused) {
      restoreCaretOffsetIn(el, savedCaret)
    }
  }
}

function emitRichFallback(
  reason: string,
  message: string,
  line: number,
  byteStart: number,
  byteEnd: number,
  pendingText: string,
): void {
  emit(
    'rich-fallback',
    props.docUid ?? 0,
    props.docKey ?? '',
    props.docRev ?? 0,
    reason,
    message,
    line,
    byteStart,
    byteEnd,
    pendingText,
  )
}

function detectCrossNodeSelection(pendingText: string): boolean {
  const sel = typeof window === 'undefined' ? null : window.getSelection()
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return false
  const range = sel.getRangeAt(0)
  const startNode = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : (range.startContainer as HTMLElement)
  const endNode = range.endContainer.nodeType === 3 ? range.endContainer.parentElement : (range.endContainer as HTMLElement)
  const startHost = startNode?.closest<HTMLElement>('[data-span-id], [data-protected-id]')
  const endHost = endNode?.closest<HTMLElement>('[data-span-id], [data-protected-id]')
  if (!startHost || !endHost || startHost !== endHost || startHost.hasAttribute('data-protected-id')) {
    const sStart = Number(startHost?.dataset.byteStart ?? 0)
    const sEnd = Number(startHost?.dataset.byteEnd ?? sStart)
    const eStart = Number(endHost?.dataset.byteStart ?? sStart)
    const eEnd = Number(endHost?.dataset.byteEnd ?? sEnd)
    const bStart = Math.min(sStart, eStart)
    const bEnd = Math.max(sEnd, eEnd)
    const startBlk = startHost?.closest<HTMLElement>('[data-block-id]')?.dataset.blockId
    const endBlk = endHost?.closest<HTMLElement>('[data-block-id]')?.dataset.blockId
    const reason = startBlk && endBlk && startBlk !== endBlk ? 'cross_block' : 'cross_node'
    emitRichFallback(
      reason,
      '跨节点 / 跨块改写不可直接富文本提交，请切回源码编辑',
      lineNumberAtByte(losslessSource.value, bStart),
      bStart,
      bEnd,
      pendingText,
    )
    return true
  }
  return false
}

function commitSpanDomDiff(span: EditableTextSpan, el: HTMLElement): void {
  const newText = el.textContent ?? ''
  if (newText === span.text) return
  const diff = diffSpanTextUtf8(span.text, newText)
  if (!diff) return
  lastSpanCaret.set(span.id, currentCaretOffsetIn(el))
  const res = applyLosslessRichEdit(
    losslessSource.value,
    losslessFormat.value,
    losslessModel.value.version,
    span.id,
    diff.localStart,
    diff.localEnd,
    diff.insertText,
  )
  if (res.ok && res.patch) {
    emit(
      'rich-patch',
      props.docUid ?? 0,
      props.docKey ?? '',
      props.docRev ?? 0,
      losslessModel.value.version,
      res.patch.start,
      res.patch.end,
      res.unitStart,
      res.unitEnd,
      res.patch.text,
      res.before,
    )
  } else {
    // Refused: revert span DOM immediately (zero mutation) and trigger safe fallback banner.
    const prevCaret = Math.max(0, Math.min(lastSpanCaret.get(span.id) ?? span.text.length, span.text.length))
    el.textContent = span.text
    restoreCaretOffsetIn(el, prevCaret)
    emitRichFallback(
      res.reason,
      res.message,
      res.fallbackLine,
      res.fallbackByteStart,
      res.fallbackByteEnd,
      res.pendingText,
    )
  }
}

function onSpanCompStart(span: EditableTextSpan): void {
  composingSpans.add(span.id)
}

function onSpanCompEnd(span: EditableTextSpan, e: CompositionEvent): void {
  composingSpans.delete(span.id)
  const el = e.currentTarget as HTMLElement | null
  if (el) commitSpanDomDiff(span, el)
}

function onSpanBeforeInput(span: EditableTextSpan, e: InputEvent): void {
  if (props.canEdit === false || props.streaming) {
    e.preventDefault()
    return
  }
  const pending = typeof e.data === 'string' ? e.data : ''
  if (detectCrossNodeSelection(pending)) {
    e.preventDefault()
    return
  }
  if (e.inputType === 'insertParagraph' || e.inputType === 'insertLineBreak') {
    e.preventDefault()
    emitRichFallback(
      'syntax_boundary:newline',
      '换行会改变块级结构边界，请切回源码编辑',
      span.line,
      span.byteEnd,
      span.byteEnd,
      '\n',
    )
  }
}

function onSpanInput(span: EditableTextSpan, e: Event): void {
  if (composingSpans.has(span.id) || (e as InputEvent).isComposing) return
  const el = e.currentTarget as HTMLElement | null
  if (el) commitSpanDomDiff(span, el)
}

function onSpanKeydown(
  span: EditableTextSpan,
  e: KeyboardEvent,
  blk?: LosslessRichBlock,
  listItem?: LosslessListItem,
): void {
  const mod = e.ctrlKey || e.metaKey
  if (mod && !e.altKey) {
    const k = e.key.toLowerCase()
    if (k === 'z' && !e.shiftKey) {
      if (composingSpans.size > 0) return
      e.preventDefault()
      e.stopPropagation()
      emit('rich-undo')
      return
    }
    if (k === 'y' || (k === 'z' && e.shiftKey)) {
      if (composingSpans.size > 0) return
      e.preventDefault()
      e.stopPropagation()
      emit('rich-redo')
      return
    }
    if ((k === 'b' || k === 'i' || k === 'k') && !e.shiftKey) {
      const selInfo = getSingleSpanSelectionBytes()
      if (selInfo && selInfo.span.id === span.id) {
        e.preventDefault()
        e.stopPropagation()
        if (k === 'k') {
          updateLosslessBubbleFromSelection()
          openBubbleLinkInput()
        } else {
          const mark: InlineMarkKind = k === 'b' ? 'bold' : 'italic'
          const res = toggleInlineMarkPatch(
            losslessSource.value,
            losslessFormat.value,
            losslessModel.value.version,
            selInfo.span,
            selInfo.selByteStart,
            selInfo.selByteEnd,
            mark,
          )
          losslessBubble.value.visible = false
          emitLosslessPatch(res)
        }
        return
      }
    }
  }
  if (!mod && !e.altKey && e.key === '/' && blk && span.blockKind === 'paragraph' && canLosslessEdit.value) {
    const el = e.currentTarget as HTMLElement | null
    const caret = el ? currentCaretOffsetIn(el) : 0
    const txt = el?.textContent ?? ''
    if (txt.length === 0 || caret === 0 || /\s/.test(txt[caret - 1])) {
      e.preventDefault()
      e.stopPropagation()
      openSlashMenuForBlock(blk, e, Boolean(span.isEmptyDocPlaceholder))
      return
    }
  }
  if (e.key === 'Enter' && !e.isComposing && !composingSpans.has(span.id)) {
    e.preventDefault()
    e.stopPropagation()
    if (listItem && canLosslessEdit.value) {
      const res = insertListItemAfterPatch(
        losslessSource.value,
        losslessFormat.value,
        losslessModel.value.version,
        listItem.id,
      )
      emitLosslessPatch(res)
      return
    }
    emitRichFallback(
      'syntax_boundary:newline',
      '换行会改变块级结构边界，请切回源码编辑',
      span.line,
      span.byteEnd,
      span.byteEnd,
      '\n',
    )
    return
  }
  if (!mod && !e.altKey && (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete')) {
    const pending = e.key.length === 1 ? e.key : ''
    if (detectCrossNodeSelection(pending)) {
      e.preventDefault()
      e.stopPropagation()
    }
  }
}

function onSpanPaste(span: EditableTextSpan, e: ClipboardEvent): void {
  e.preventDefault()
  e.stopPropagation()
  const pasted = e.clipboardData?.getData('text/plain') ?? ''
  if (!pasted) return
  if (detectCrossNodeSelection(pasted)) return
  const el = e.currentTarget as HTMLElement | null
  if (!el) return
  const caret = currentCaretOffsetIn(el)
  const beforeStr = span.text
  const nextStr = beforeStr.slice(0, caret) + pasted + beforeStr.slice(caret)
  const diff = diffSpanTextUtf8(beforeStr, nextStr)
  if (!diff) return
  const res = applyLosslessRichEdit(
    losslessSource.value,
    losslessFormat.value,
    losslessModel.value.version,
    span.id,
    diff.localStart,
    diff.localEnd,
    diff.insertText,
  )
  if (res.ok && res.patch) {
    el.textContent = nextStr
    lastSpanCaret.set(span.id, caret + pasted.length)
    restoreCaretOffsetIn(el, caret + pasted.length)
    emit(
      'rich-patch',
      props.docUid ?? 0,
      props.docKey ?? '',
      props.docRev ?? 0,
      losslessModel.value.version,
      res.patch.start,
      res.patch.end,
      res.unitStart,
      res.unitEnd,
      res.patch.text,
      res.before,
    )
  } else {
    emitRichFallback(
      res.reason,
      res.message,
      res.fallbackLine,
      res.fallbackByteStart,
      res.fallbackByteEnd,
      res.pendingText,
    )
  }
}

function onProtectedClick(seg: ProtectedSpan, e: MouseEvent): void {
  ;(e.currentTarget as HTMLElement | null)?.focus?.()
  // Clicking a protected wikilink with Ctrl/Alt opens it; regular click focuses it so editing triggers fallback.
  if (seg.kind === 'wiki_link' && (e.ctrlKey || e.metaKey)) {
    const inner = seg.raw.slice(2, -2).trim()
    if (inner) emit('open-wiki-link', inner)
  }
}

function onProtectedKeydown(seg: ProtectedSpan, e: KeyboardEvent): void {
  const mod = e.ctrlKey || e.metaKey
  if (mod && !e.altKey) {
    const k = e.key.toLowerCase()
    if (k === 'z' && !e.shiftKey) {
      e.preventDefault()
      e.stopPropagation()
      emit('rich-undo')
      return
    }
    if (k === 'y' || (k === 'z' && e.shiftKey)) {
      e.preventDefault()
      e.stopPropagation()
      emit('rich-redo')
      return
    }
    return
  }
  if (e.altKey) return
  if (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete' || e.key === 'Enter') {
    e.preventDefault()
    e.stopPropagation()
    const pending = e.key === 'Enter' ? '\n' : e.key.length === 1 ? e.key : ''
    emitRichFallback(
      `protected_syntax:${seg.kind}`,
      `受保护语法（${seg.label}）不可直接富文本改写`,
      seg.line,
      seg.byteStart,
      seg.byteEnd,
      pending,
    )
  }
}

function onProtectedPaste(seg: ProtectedSpan, e: ClipboardEvent): void {
  e.preventDefault()
  e.stopPropagation()
  const pending = e.clipboardData?.getData('text/plain') ?? ''
  emitRichFallback(
    `protected_syntax:${seg.kind}`,
    `受保护语法（${seg.label}）不可直接富文本改写`,
    seg.line,
    seg.byteStart,
    seg.byteEnd,
    pending,
  )
}

function onProtectedBeforeInput(seg: ProtectedSpan, e: InputEvent): void {
  e.preventDefault()
  e.stopPropagation()
  const pending = typeof e.data === 'string' ? e.data : ''
  emitRichFallback(
    `protected_syntax:${seg.kind}`,
    `受保护语法（${seg.label}）不可直接富文本改写`,
    seg.line,
    seg.byteStart,
    seg.byteEnd,
    pending,
  )
}

function onLosslessKeydown(e: KeyboardEvent): void {
  const mod = e.ctrlKey || e.metaKey
  if (mod && !e.altKey) {
    const k = e.key.toLowerCase()
    if (k === 'z' && !e.shiftKey) {
      if (composingSpans.size > 0) return
      e.preventDefault()
      e.stopPropagation()
      emit('rich-undo')
      return
    }
    if (k === 'y' || (k === 'z' && e.shiftKey)) {
      if (composingSpans.size > 0) return
      e.preventDefault()
      e.stopPropagation()
      emit('rich-redo')
      return
    }
  }
  if (!mod && !e.altKey && (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete')) {
    const pending = e.key.length === 1 ? e.key : ''
    if (detectCrossNodeSelection(pending)) {
      e.preventDefault()
      e.stopPropagation()
    }
  }
}

// PLAN-044 T5: focus-block channel — emits the anchor block (id +
// getBlockMap-measured height, null = clear). Push-emit form per the engine's
// existing update/save family (choice recorded in EDITOR-CONTRACT §3); at
// most one emit per distinct switch (lastEmitted dedup — watch-equivalent
// throttle). PLAN-044 待澄清① gate: `dirty` = this onChange carried a text
// change — the block emits only in the un-echoed window (typing); pure
// selection changes clear. Rides the onChange seam; height measured after
// the repaint tick (mount-time select fires before the wrapper exists).
let lastEmittedFocus: string | null = null
let focusEmitTimer: ReturnType<typeof setTimeout> | null = null
const FOCUS_GHOST_DELAY_MS = 250
function emitFocusBlockNow(id: string | null): void {
  const key = id ?? '\0null'
  if (key === lastEmittedFocus) return
  lastEmittedFocus = key
  nextTick(() => {
    const info = id ? getBlockMap().find((b) => b.id === id) : undefined
    emit('focusblock', id && info ? { id, height: info.height } : null)
  })
}
function emitFocusBlock(dirty: boolean): void {
  if (suppressNextFocusEmit) {
    suppressNextFocusEmit = false
    lastEmittedFocus = null // 程序化替换：不发射，也归零去重键
    return
  }
  // 尾沿 gate：文本变更后 FOCUS_GHOST_DELAY_MS 仍在同块（持续编辑）才
  // 亮 ghost；选区变化/程序化替换/新变更节拍都取消或推迟挂起发射。
  // 瞬态编辑（单键/一次 mark 切换后立刻点走）不闪现——ghost 经
  // useSyncedScroll 注入补偿 margin，闪现会造成两栏 ±px 级布局抖动
  //（wysiwyg zero-jump 套件实测）；持续编辑的真实占位不受影响。
  if (focusEmitTimer != null) {
    clearTimeout(focusEmitTimer)
    focusEmitTimer = null
  }
  if (!dirty) {
    emitFocusBlockNow(null)
    return
  }
  const id = engine.selection.anchor.blockId || null
  if (!id) return
  focusEmitTimer = setTimeout(() => {
    focusEmitTimer = null
    emitFocusBlockNow(id)
  }, FOCUS_GHOST_DELAY_MS)
}

// Wikilink clicks (plan 036 T5): the label span is rendered deep inside the
// pure render pipeline, so the app-facing callback registers on the
// render-side seam instead of threading through every render call. Single
// global slot with the same last-mounted-wins semantics as the
// focused-rich-host registration (plan 034).
const wikilinkOpener: WikilinkOpener = (title, blockId) => emit('open-wiki-link', title, blockId)
registerWikilinkOpener(wikilinkOpener)
onBeforeUnmount(() => {
  if (currentWikilinkOpener() === wikilinkOpener) registerWikilinkOpener(null)
})

// Data-loader channel (plan 038 T2, refined in T7): the nodeViewProps
// fabricator sits at the bottom of the render pipeline with no
// component-tree context, so the loaders register on the module-level slot
// and this watch keeps them current (the wikilink-opener seam's shape).
// An editor that DECLARES at least one loader owns the slot; an editor
// with neither prop leaves any existing registration intact — the demo
// registers mock loaders at entry and mounts a prop-less editor, and
// clobbering them with undefined would sink every load to the
// "No … configured" placeholder (T7 e2e catch).
let ownsLoaders = false
watch(
  () => [props.runQuery, props.loadBlock],
  () => {
    if (props.runQuery != null || props.loadBlock != null) {
      setDataLoaders({ runQuery: props.runQuery, loadBlock: props.loadBlock })
      ownsLoaders = true
    } else if (ownsLoaders) {
      // this editor owned the slot and just dropped both props — restore
      // the un-owned state (placeholder fallback)
      setDataLoaders({})
      ownsLoaders = false
    }
  },
  { immediate: true }
)
onBeforeUnmount(() => {
  if (!ownsLoaders) return
  const cur = getDataLoaders()
  if (cur.runQuery === props.runQuery && cur.loadBlock === props.loadBlock) setDataLoaders({})
})

const root = ref<HTMLElement | null>(null)
const wrapper = ref<HTMLElement | null>(null)

// -- engine session ----------------------------------------------------------------

function docFromMarkdown(md: string) {
  return parse_blocks(md ?? '', true)
}

const engine = new EditorEngine(docFromMarkdown(props.modelValue ?? props.content ?? ''))
const adapter = createEditorAdapter(engine)
const slashItems = getSlashItems({ extraSlashItems: props.extraSlashItems })

// Content-event dedup: `update` means the DOCUMENT CHANGED. Selection-only
// engine changes (mount-time focusFirstBlock, caret moves, history hops that
// restore the same tree) re-emit byte-identical md — consumers would run
// their save path for nothing, and jade's EditorTab handler isn't even
// initialized before the child mounts (mount-time select crashed it — found
// by the plan 026 jade e2e supplement). Seeded with the initial doc so the
// mount-time select never emits.
let lastEmittedMd: string | null = serialize(engine.doc, true)

engine.onChange(() => {
  if (props.losslessMode) return
  repaintVersion.value++ // async content loads / every change repaints
  // PLAN-044 T5/待澄清①: focus-block channel — vue 臂 gate：仅文本变更
  //（未回显窗口）发射聚焦块，纯选区变化发射 null（清空 ghost）。聚焦即
  // 灰盒实测打断 zero-jump 语义（useSyncedScroll 按 ghost 高差给编辑栏
  // 注入补偿 margin，wysiwyg 套件 3 用例 +52px 跳变）——gate 属发射端
  // 策略，renderer 契约（props 非 null 即显）不动；VM 臂维持聚焦即显
  //（goal 1 原文，无 zero-jump 约束）。裁定记录计划 044 待澄清①。
  const textChanged = emitUpdate()
  emitFocusBlock(textChanged)
})

function emitUpdate(): boolean {
  if (props.losslessMode) return false
  // emitIds=true: re-emit persistent ^anchors from the `anchor` attr so the
  // store/save round trip never loses them (the text itself stays clean —
  // applyAnchorsDeep stripped them at parse time).
  const md = serialize(engine.doc, true)
  if (md === lastEmittedMd) return false
  lastEmittedMd = md
  emit('update', md)
  emit('update:modelValue', md)
  return true
}

// PLAN-044 待澄清①：程序化内容替换（外部 value 差分 seed）不算「未回显
// 窗口」——抑制其触发的 focus 发射，ghost 只跟用户编辑走（否则载入即
// ghost，wysiwyg zero-jump 基线被种子期注入的补偿 margin 毒化）。
let suppressNextFocusEmit = false

watch(
  () => props.modelValue ?? props.content,
  (md) => {
    if (props.losslessMode) return
    if (md != null && md !== serialize(engine.doc, true)) {
      suppressNextFocusEmit = true
      engine.replaceDoc(docFromMarkdown(md))
      // D17: the replacement reshuffles block->content mapping while block
      // ids stay deterministic (`block-N`), so cached controllers (knownText
      // baselines, composition sessions) and mounted host DOMs all go stale.
      // Drop them and remount every host via the docEpoch key bump.
      hosts.clear()
      docEpoch.value++
    }
  }
)

// -- DOM selection → engine selection bridge (plan 024 P3T2) ---------------------
// A non-collapsed selection inside a rich host maps to (blockId, lo, hi) so
// adapter.isActive / the bubble address the selected range. Collapsed carets
// deliberately do NOT sync (block-granular baseline; avoids per-keystroke
// re-emits).

function onDocSelectionChange(): void {
  if (props.losslessMode) {
    updateLosslessBubbleFromSelection()
    return
  }
  const sel = typeof window === 'undefined' ? null : window.getSelection()
  if (!sel || sel.rangeCount === 0) return
  const range = sel.getRangeAt(0)
  if (range.collapsed) return
  const start = range.startContainer
  const startEl = start.nodeType === 3 ? start.parentElement : (start as HTMLElement)
  const hostEl = startEl?.closest<HTMLElement>('.autodown-block-host')
  if (!hostEl || !root.value?.contains(hostEl)) return
  const blockId = hostEl.dataset.blockId
  if (!blockId) return
  const br = domRangeToBlockRange(hostEl, blockId)
  if (!br || br.lo === br.hi) return
  if (engine.selection.anchor.blockId === blockId && engine.selection.anchor.offset === br.lo && engine.selection.head.offset === br.hi) return
  engine.select(new Selection(new BlockPos(blockId, br.lo), new BlockPos(blockId, br.hi)))
}

onMounted(() => document.addEventListener('selectionchange', onDocSelectionChange))
onBeforeUnmount(() => document.removeEventListener('selectionchange', onDocSelectionChange))
// PLAN-044 待澄清①：尾沿 gate 挂起发射随卸载清理。
onBeforeUnmount(() => {
  if (focusEmitTimer != null) clearTimeout(focusEmitTimer)
})

// -- live preview assembly ----------------------------------------------------------

const repaintVersion = ref(0)

// History-hop epoch (plan 028 P0T1): bumped after each undo/redo. The
// focused edit face's draft DOM (BlockHost v-html / CodeEditorBlock
// textarea) is deliberately non-reactive to protect the user's caret, so a
// restored tree would not show up in it — the epoch lands in the focused
// view's vnode key and remounts that face from the live model (fresh DOM,
// caret re-placed at end). Preview slots always re-read the model, so they
// need nothing here.
const historyEpoch = ref(0)
// D17: bumped on external doc replacement (replaceDoc) so host vnodes remount
// and cached per-block controllers are discarded — deterministic block ids
// (`block-N`) collide across documents, and a stale controller (old
// knownText / stuck composition session) silently swallowed keystrokes.
const docEpoch = ref(0)

interface BlockView {
  id: string
  view: unknown
  props: Record<string, unknown>
}

interface AssemblyCtx {
  /** ancestor ids of the focused block — these containers render expanded */
  path: Set<string>
  focusedId: string
  /** running data-node-index across the whole assembled document */
  counter: { n: number }
}

// Stable shell for the vnode-producing views (plan 025 P2T1). Handing the
// template a fresh `{ render }` object per assembly made Vue treat every
// repaint as a component-type change → the whole subtree (nested hosts
// included) unmounted and remounted on EVERY engine emit: the focused
// host's DOM was rebuilt mid-typing (trailing spaces normalized away,
// caret churn). One component type + the render closure as a prop patches
// the same instance and re-runs only the closure.
const AssemblyView = defineComponent({
  name: 'AssemblyView',
  props: { render: { type: Function, required: true } },
  setup(rp) {
    return () => (rp.render as () => VNode)()
  },
})

const views = computed<BlockView[]>(() => {
  void repaintVersion.value
  const focusedId = engine.selection.anchor.blockId
  const ctx: AssemblyCtx = { path: focusPathOf(engine.doc, focusedId), focusedId, counter: { n: 0 } }
  return engine.doc.children.map((node) => assembleView(node, ctx, true))
})

/** Preview render of an off-path subtree: BlockNode → WNode → renderNodes —
 *  no serialize->parseDocument round trip (plan 023 P0T0, one pipeline for
 *  editor preview / MarkdownRender / StreamingRenderer). [[wikilinks]] are
 *  model spans since plan 036: renderInlineNode emits the label span
 *  directly and the click reaches this component's open-wiki-link event
 *  through the registered opener (the 020 post-render decorator retired).
 *  The host window (plan 026 P1T2) scopes the mounted node-view panels to
 *  THIS editor's engine — panel renderers execute synchronously inside
 *  renderNodes, so push/pop brackets the whole conversion+render leg. */
function previewVNodeOf(node: BlockNode): VNode {
  pushNodeViewHost({ engine, adapter })
  try {
    const vnode = renderNodes(blockNodesToWNodes([node]), true)[0]
    return vnode ?? h('div', { class: 'unknown-node' }, '')
  } finally {
    popNodeViewHost()
  }
}

/** The node-slot chrome around every assembled node: data-block-id makes the
 *  block deep-addressable (getBlockMap + click-to-focus); the boundary
 *  marker stays top-level only (preview DOM parity with renderEmbedded).
 *  `withBoundary: false` serves the FOCUSED face (plan 039 T4b): the insert
 *  affordance is meaningless for the block being edited, and its hit zone
 *  would swallow caret clicks on the focused block's own tail. */
function slotChrome(
  node: BlockNode,
  inner: VNode,
  topLevel: boolean,
  counter: { n: number },
  withBoundary = true,
): VNode {
  return h(
    'div',
    {
      class: 'node-slot',
      'data-node-index': String(counter.n++),
      'data-node-type': BlockType[node.kind],
      'data-block-id': node.id,
      // the innermost addressable slot wins — an expanded container's outer
      // chrome must not re-handle the bubbled click (it would resolve the
      // whole container back to its first leaf)
      onClick: (ev: MouseEvent) => {
        ev.stopPropagation()
        // click-caret handoff (engine/click-caret.ts): resolve WHAT the click
        // addresses and WHERE it pointed before the repaint swaps this
        // preview for the edit face. Without it every first click on an
        // unfocused block threw the caret to the block end, and a collapsed
        // container resolved focus to its FIRST leaf instead of the clicked
        // item. Only the RichTextHost face consumes a point, so only its
        // anchors capture (widget faces own their handoff — the fence records
        // a text offset in its own pre handler and a point entry for the same
        // block would clobber it; the table rides the cellId payload).
        const hit = resolveClickHit(node, ev.currentTarget as HTMLElement | null, ev)
        // only a resolved hit records — an unresolved click (container
        // chrome, a widget face's own handoff like the fence's pre handler)
        // must leave the store untouched; the channel's expiry clears stale
        // entries
        if (hit.anchor) captureClickCaret(ev, hit.targetId, hit.anchor, hit.cellId)
        selectBlock(node.id, hit.targetId)
      },
    },
    [
      h('div', { class: 'node-content' }, [inner]),
      ...(topLevel && withBoundary ? [h('div', { class: 'autodown-block-boundary', 'data-boundary-for': node.id })] : []),
    ]
  )
}

/** The focus-path container face (plan 035, family-registered in plan 042
 *  T2): the kind's REGISTERED family edit slot, invoked with the
 *  assembly-built closures injected through BlockEditCtx — chrome is
 *  .at-sourced (callout/details/blockquote/list_block_widget.at), the
 *  recursion stays HERE at the single assembly point (the BlockChildren
 *  hole's closure: epoch remounts / host registry / focus path all ride the
 *  captured ctx). Plan 030's keep-card-while-focused ruling carries over
 *  unchanged: the widgets render the same card chains the retired
 *  expandedElement hand-built (byte-pinned by the widget suites). */

/** List items flattened to the widget's chrome data ({id, task, checked,
 *  cls, children_slot}) — the TableEditorBlock flat-data boundary; the task
 *  checkbox verb (toggleTaskChecked, ONE undo step) lives in the widget's
 *  ext bridge now. */
function listEditItems(node: BlockNode, ctx: AssemblyCtx) {
  return node.children.map((item) => {
    const task = attrGet(item.attrs, 'checked') != null
    return {
      id: item.id,
      task,
      checked: attrGetBool(item.attrs, 'checked', false),
      cls: 'list-item' + (task ? ' task-item' : ''),
      children_slot: () => item.children.map((ch) => childSlot(ch, ctx)),
    }
  })
}

/** A child of an expanded container: on the focus path → recursive assembly
 *  (deepest focused leaf mounts the BlockHost); off it → preview subtree in
 *  its own clickable slot. */
function childSlot(ch: BlockNode, ctx: AssemblyCtx): VNode {
  if (ch.id === ctx.focusedId || ctx.path.has(ch.id)) return viewVNode(assembleView(ch, ctx, false))
  return slotChrome(ch, previewVNodeOf(ch), false, ctx.counter)
}

function viewVNode(v: BlockView): VNode {
  return h(v.view as Parameters<typeof h>[0], v.props)
}

/** One assembled node: focused leaf → edit face / BlockHost (plan 023 P1T3
 *  contract, bare — no node-slot); focus-path container → expanded chrome;
 *  everything else → preview slot. VNode-producing views go through the
 *  stable AssemblyView shell (see its comment). plan 039 T4b: the focused
 *  face rides the SAME slotChrome as preview (structural parity — see the
 *  comment inside; revises plan 029's bare-host mounting). */
function assembleView(node: BlockNode, ctx: AssemblyCtx, topLevel: boolean): BlockView {
  if (node.id === ctx.focusedId) {
    // plan 039 T4b (engine-layer focus parity — revises plan 029's
    // bare-host ruling): the focused face mounts INSIDE the same slotChrome
    // as its preview twin. The two faces of one block are structurally
    // identical now, so structure-sensitive host logic (the demo's
    // scroll-sync margin injections, any future VM layout keyed on the
    // slot) sees ONE shape, not two — the 1-4px focus-toggle jump dies at
    // the root instead of being patched per consumer. The semantic host
    // keeps its own data-block-id (adapter host lookup); getBlockMap
    // dedupes to the slot.
    const edit = editSlotFor(BlockType[node.kind])
    if (edit) {
      return {
        id: node.id,
        view: AssemblyView,
        props: {
          render: () =>
            slotChrome(node, edit(node, { engine, blockId: node.id, readonly: props.streaming === true }), topLevel, ctx.counter, false),
          key: `edit:${node.id}:${historyEpoch.value}`,
        },
      }
    }
    if (isEditableLeaf(node)) {
      const controller = hostFor(node.id)
      const level = node.kind === BlockType.Heading ? attrGetInt(node.attrs, 'level', 1) : undefined
      return {
        id: node.id,
        view: AssemblyView,
        props: {
          render: () =>
            slotChrome(
              node,
              h(RichTextHost, {
                controller,
                // flat chrome data (plan 034 D4): the widget derives tag/cls from
                // blockKind/level itself (the host-face computation is absorbed);
                // initial_html is the mount-once rich snapshot, evaluated here —
                // the engine is not Vue-reactive, the snapshot never invalidates.
                blockId: controller.id,
                blockKind: BlockType[node.kind],
                level: level ?? 0,
                initial_html: spansToHtml(controller.inlines),
                // The face lives in the key: a kind/level flip mid-typing (input
                // rules) must REMOUNT the host. <component :is> would swap the
                // DOM element under the caret without re-running onMounted —
                // focus lands nowhere and every post-flip keystroke is lost.
                // The remount re-focuses at end (plan 029; rules match only a
                // whole-block marker, so the caret IS at end on every flip).
                key: `host:${node.id}:${BlockType[node.kind]}:${level ?? ''}:${historyEpoch.value}:${docEpoch.value}`,
              }),
              topLevel,
              ctx.counter,
              false,
            ),
        },
      }
    }
    // a focused non-hostable node (empty container / ThematicBreak) degrades
    // to preview — selection resolution normally never lands here
  }
  if (ctx.path.has(node.id) && isExpandableContainer(node)) {
    // plan 042 T2: the family edit slot from the registry (the retired
    // hand-rolled dispatch), fed with the assembly's recursion closures —
    // children for Callout/Details/Blockquote, items for ListBlock (the
    // edit face reads whichever prop its widget takes).
    const edit = editSlotFor(BlockType[node.kind])
    if (edit) {
      return {
        id: node.id,
        view: AssemblyView,
        props: {
          render: () =>
            slotChrome(node, edit(node, {
              engine,
              blockId: node.id,
              readonly: props.streaming === true,
              children: () => node.children.map((ch) => childSlot(ch, ctx)),
              items: () => listEditItems(node, ctx),
              version: repaintVersion.value,
            }), topLevel, ctx.counter),
        },
      }
    }
  }
  return {
    id: node.id,
    view: AssemblyView,
    props: { render: () => slotChrome(node, previewVNodeOf(node), topLevel, ctx.counter) },
  }
}

function isExpandableContainer(node: BlockNode): boolean {
  // plan 030: Callout/Details keep their card chrome while a child is
  // focused (029's WYSIWYG ruling extended to container blocks)
  return (
    node.children.length > 0 &&
    (node.kind === BlockType.ListBlock ||
      node.kind === BlockType.Blockquote ||
      node.kind === BlockType.Callout ||
      node.kind === BlockType.Details)
  )
}

// -- host registry -------------------------------------------------------------------

const hosts = new Map<string, BlockHostController>()

function hostFor(blockId: string): BlockHostController {
  let c = hosts.get(blockId)
  if (!c) {
    c = new BlockHostController(engine, blockId)
    hosts.set(blockId, c)
  }
  return c
}

// -- frozen expose contract (EDITOR-CONTRACT.md) ---------------------------------------
// BlockInfo lives in the plain <script> block above (dual-script type exports).

/** getBlockMap parity: DOM-anchored block geometry for scroll sync. */
function getBlockMap(): BlockInfo[] {
  const out: BlockInfo[] = []
  const content = wrapper.value
  if (!content) return out
  const els = Array.from(content.querySelectorAll<HTMLElement>('[data-block-id]'))
  els.forEach((el, i) => {
    out.push({
      id: el.dataset.blockId ?? '',
      index: i,
      pos: i,
      el,
      top: el.offsetTop,
      height: el.offsetHeight,
    })
  })
  return out
}

function selectBlock(id: string, deepTargetId?: string): void {
  // deep selection (plan 025 P1T1): a clicked container resolves to its
  // first focusable descendant — containers never host. A resolved click
  // (click-caret's container/table hit) names the descendant the user
  // actually pointed at, which wins over the first-leaf default.
  const found = findBlock(engine.doc, id)
  if (!found) return
  const deep = deepTargetId && deepTargetId !== id ? findBlock(engine.doc, deepTargetId) : null
  const target = (deep && focusTargetOf(deep) === deep ? deep : null) ?? focusTargetOf(found) ?? found
  const p = new BlockPos(target.id, 0)
  engine.select(new Selection(p, p))
  repaintVersion.value++
}

function onContentKeydown(e: KeyboardEvent): void {
  // undo/redo wiring (plan 028 P0T1): Ctrl/Cmd+Z (Shift variant) and
  // Ctrl/Cmd+Y. While any host is mid-composition the IME owns the key
  // stream — pass through untouched.
  const action = historyActionOf(e)
  if (action) {
    if (Array.from(hosts.values()).some((c) => c.composition.composing)) return
    e.preventDefault()
    if (runHistory(engine, hosts.values(), action)) historyEpoch.value++
    return
  }
  if (e.ctrlKey && e.key === 'End') {
    e.preventDefault()
    const last = lastFocusTargetOf(engine.doc)
    if (last) selectBlock(last.id)
  }
}

function focusFirstBlock(): void {
  const first = focusTargetOf(engine.doc)
  if (first) {
    const p = new BlockPos(first.id, 0)
    engine.select(new Selection(p, p))
  }
}

focusFirstBlock()

function emitSave(): void {
  emit('save', serialize(engine.doc, true))
}

defineExpose({ getBlockMap, handleSave: emitSave })
</script>
