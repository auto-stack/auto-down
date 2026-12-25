// Raw-source Markdown/AutoDown list & blockquote Enter continuation (PLAN-048).
//
// Pure text-level rule used by source-mode editors (Vue CodeEditor + Rust
// code_editor parity):
// - Unordered lists: `- `, `* `, `+ ` (preserving leading indent and marker)
// - Ordered lists: `1. ` / `1) ` (incrementing the item number)
// - Task lists: `- [ ] ` / `- [x] ` / `- [X] ` (always continuing as unchecked `- [ ] `)
// - Blockquotes: `> `, `> > ` (preserving nested quote depth)
// - Empty item exits the list/quote by clearing the marker on the current line
// - Inside fenced code blocks (``` or ~~~) or on thematic breaks (--- / - - -),
//   returns null so the caller performs a plain newline without continuation
// - Produces a single atomic replacement `{ replaceFromCol, replaceToCol, insert }`
//   so one undo restores the exact prior source bytes.

export interface SourceEnterEdit {
  /** UTF-16 offset within `currentLine` where replacement begins. */
  replaceFromCol: number
  /** UTF-16 offset within `currentLine` where replacement ends. */
  replaceToCol: number
  /** Replacement string (e.g. `lineBreak + nextPrefix`, or `""` when exiting). */
  insert: string
  /** Resulting caret offset relative to `replaceFromCol` (always `insert.length`). */
  caretOffset: number
  /** Kind of transition for diagnostics and tests. */
  kind: 'continue-unordered' | 'continue-ordered' | 'continue-task' | 'continue-quote' | 'exit'
}

interface FenceInfo {
  ch: '`' | '~'
  len: number
  rest: string
}

function parseFenceLine(line: string): FenceInfo | null {
  const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
  if (!m) return null
  return { ch: m[1][0] as '`' | '~', len: m[1].length, rest: m[2] }
}

/** Returns true if `linesBefore` leaves an unclosed fenced code block. */
export function isInsideFencedCodeBlock(linesBefore: readonly string[]): boolean {
  let fence: { ch: '`' | '~'; len: number } | null = null
  for (const prev of linesBefore) {
    const f = parseFenceLine(prev)
    if (fence) {
      if (f && f.ch === fence.ch && f.len >= fence.len && /^[ \t]*$/.test(f.rest)) {
        fence = null
      }
    } else if (f && (f.ch === '~' || !f.rest.includes('`'))) {
      fence = { ch: f.ch, len: f.len }
    }
  }
  return fence !== null
}

/**
 * Compute the raw-source Enter edit for a Markdown/AutoDown line, or `null`
 * when no list/quote rule applies (caller falls back to plain newline+indent).
 */
export function computeSourceEnter(
  linesBefore: readonly string[],
  currentLine: string,
  col: number,
  lineBreak = '\n',
): SourceEnterEdit | null {
  if (isInsideFencedCodeBlock(linesBefore) || parseFenceLine(currentLine) !== null) {
    return null
  }

  // Thematic break (`---`, `***`, `- - -`, etc.) is never a list item.
  if (/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(currentLine)) {
    return null
  }

  // 1. Blockquote (`> `, `> > `)
  const qm = /^([ \t]*(?:>[ \t]?)+)(.*)$/.exec(currentLine)
  if (qm) {
    const prefix = qm[1]
    const content = qm[2]
    if (col < prefix.length) return null
    if (content.trim() === '') {
      return {
        replaceFromCol: 0,
        replaceToCol: currentLine.length,
        insert: '',
        caretOffset: 0,
        kind: 'exit',
      }
    }
    const nextPrefix = /[ \t]$/.test(prefix) ? prefix : `${prefix} `
    const insert = lineBreak + nextPrefix
    return {
      replaceFromCol: col,
      replaceToCol: col,
      insert,
      caretOffset: insert.length,
      kind: 'continue-quote',
    }
  }

  // 2. Task list (`- [ ] `, `- [x] `, `- [X] `)
  const tm = /^([ \t]*)([-*+])([ \t]+)\[([ xX])\]([ \t]+|$)(.*)$/.exec(currentLine)
  if (tm) {
    const [, indent, bullet, sp1, , sp2, content] = tm
    const prefixLen = indent.length + bullet.length + sp1.length + 3 + sp2.length
    if (col < prefixLen) return null
    if (content.trim() === '') {
      return {
        replaceFromCol: 0,
        replaceToCol: currentLine.length,
        insert: '',
        caretOffset: 0,
        kind: 'exit',
      }
    }
    const insert = lineBreak + `${indent}${bullet}${sp1}[ ]${sp2 || ' '}`
    return {
      replaceFromCol: col,
      replaceToCol: col,
      insert,
      caretOffset: insert.length,
      kind: 'continue-task',
    }
  }

  // 3. Unordered list (`- `, `* `, `+ `)
  const um = /^([ \t]*)([-*+])([ \t]+)(.*)$/.exec(currentLine)
  if (um) {
    const [, indent, bullet, sp, content] = um
    const prefixLen = indent.length + bullet.length + sp.length
    if (col < prefixLen) return null
    if (content.trim() === '') {
      return {
        replaceFromCol: 0,
        replaceToCol: currentLine.length,
        insert: '',
        caretOffset: 0,
        kind: 'exit',
      }
    }
    const insert = lineBreak + `${indent}${bullet}${sp}`
    return {
      replaceFromCol: col,
      replaceToCol: col,
      insert,
      caretOffset: insert.length,
      kind: 'continue-unordered',
    }
  }

  // 4. Ordered list (`1. `, `1) `)
  const om = /^([ \t]*)(\d+)([.)])([ \t]+)(.*)$/.exec(currentLine)
  if (om) {
    const [, indent, numStr, delim, sp, content] = om
    const prefixLen = indent.length + numStr.length + delim.length + sp.length
    if (col < prefixLen) return null
    if (content.trim() === '') {
      return {
        replaceFromCol: 0,
        replaceToCol: currentLine.length,
        insert: '',
        caretOffset: 0,
        kind: 'exit',
      }
    }
    const nextNum = String(Number(numStr) + 1)
    const insert = lineBreak + `${indent}${nextNum}${delim}${sp}`
    return {
      replaceFromCol: col,
      replaceToCol: col,
      insert,
      caretOffset: insert.length,
      kind: 'continue-ordered',
    }
  }

  return null
}

/** Convenience helper applying `computeSourceEnter` directly to a whole source string + caret offset. */
export function applySourceEnter(
  source: string,
  caretOffset: number,
  lineBreak = '\n',
): { text: string; caret: number; edit: SourceEnterEdit | null } {
  const beforeCaret = source.slice(0, caretOffset)
  const lineStart = beforeCaret.lastIndexOf('\n') + 1
  const nextNl = source.indexOf('\n', lineStart)
  const rawLineEnd = nextNl === -1 ? source.length : nextNl
  const hasCr = rawLineEnd > lineStart && source.charCodeAt(rawLineEnd - 1) === 13
  const lineEnd = hasCr ? rawLineEnd - 1 : rawLineEnd
  const currentLine = source.slice(lineStart, lineEnd)
  const col = Math.min(caretOffset - lineStart, currentLine.length)
  const linesBefore = lineStart === 0
    ? []
    : source.slice(0, lineStart - 1).split(/\r?\n/)

  const edit = computeSourceEnter(linesBefore, currentLine, col, lineBreak)
  if (!edit) {
    const indent = /^[ \t]*/.exec(currentLine)?.[0] ?? ''
    const ins = lineBreak + indent
    return {
      text: source.slice(0, caretOffset) + ins + source.slice(caretOffset),
      caret: caretOffset + ins.length,
      edit: null,
    }
  }
  const from = lineStart + edit.replaceFromCol
  const to = lineStart + edit.replaceToCol
  return {
    text: source.slice(0, from) + edit.insert + source.slice(to),
    caret: from + edit.caretOffset,
    edit,
  }
}
