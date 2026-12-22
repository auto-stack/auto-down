// PLAN-042 · cross-end projection bridge — TypeScript leg.
//
// Driven by auto-jade's `tests/default-editor/042` cases through two env
// vars; without them this file is skipped (the engine's own corpus lives in
// source-map-042.test.ts and always runs):
//
//   AUTODOWN_042_REQUEST=<file>  AUTODOWN_042_OUT=<dir> pnpm exec vitest run \
//     src/parser/__tests__/source-map-042.projection.test.ts
//
// The request file is a byte-exact, length-prefixed list of MAP / APPLY /
// ROUNDTRIP requests; every answer is written to <out>/<n>.txt with the same
// grammar the Rust bridge emits (rust/src/bin/source-map-042), so the driver
// can compare the two ends byte for byte. Text lengths are UTF-8 bytes.
//
// This file goes through the real `./parser` exit source (src/parser.ts),
// i.e. the module the Vue build consumes.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  applySourcePatches,
  byteLengthOf,
  invertPatches,
  parseSourceMap,
  sourceVersion,
} from '../../parser.js'
import type { SrcPatch } from '../../parser/source-map.js'

const REQ = process.env.AUTODOWN_042_REQUEST
const OUT = process.env.AUTODOWN_042_OUT

class Reader {
  pos = 0
  constructor(readonly buf: Buffer) {}
  line(): string {
    const end = this.buf.indexOf(0x0a, this.pos)
    if (end === -1) throw new Error(`request: missing newline at ${this.pos}`)
    const s = this.buf.subarray(this.pos, end).toString('utf8')
    this.pos = end + 1
    return s
  }
  blob(): string {
    const n = Number(this.line())
    if (!Number.isInteger(n) || n < 0 || this.pos + n + 1 > this.buf.length) {
      throw new Error(`request: bad blob length ${n} at ${this.pos}`)
    }
    const b = this.buf.subarray(this.pos, this.pos + n)
    this.pos += n
    if (this.buf[this.pos] !== 0x0a) throw new Error(`request: blob not terminated at ${this.pos}`)
    this.pos += 1
    return b.toString('utf8')
  }
}

const enc = new TextEncoder()
const utf8 = (s: string): Buffer => Buffer.from(enc.encode(s))
const num = (n: number): string => String(n)
const blob = (s: string): string => `${num(byteLengthOf(s))}\n${s}\n`

function mapAnswer(id: string, src: string): string {
  const doc = parseSourceMap(src, 'ad')
  let out = `R ${id} MAP\n${blob(doc.version)}${num(doc.byteLength)} ${num(doc.bomBytes)} ${doc.locatable ? 1 : 0} ${num(doc.blocks.length)} ${num(doc.segments.length)}\n`
  for (const b of doc.blocks) out += `${b.kind} ${num(b.start)} ${num(b.end)}\n`
  for (const s of doc.segments) {
    out += `${s.kind} ${num(s.start)} ${num(s.end)} ${num(s.targetStart)} ${num(s.targetEnd)} ${num(s.block)} ${num(byteLengthOf(s.target))}\n${s.target}\n`
  }
  return out
}

function applyAnswer(id: string, src: string, base: string, patches: SrcPatch[]): string {
  const res = applySourcePatches(src, base, patches)
  let out = `R ${id} APPLY ${res.ok ? 1 : 0}\n${blob(res.reason)}${num(res.errors.length)}\n`
  for (const e of res.errors) out += `${e}\n`
  out += `${blob(res.version)}${blob(res.text)}${num(res.applied.length)}\n`
  for (const a of res.applied) {
    out += `${num(a.start)} ${num(a.end)}\n${blob(a.before)}${blob(a.after)}`
  }
  return out
}

function roundtripAnswer(id: string, src: string, patches: SrcPatch[]): string {
  const first = applySourcePatches(src, sourceVersion(src), patches)
  if (!first.ok) {
    return `R ${id} ROUNDTRIP 0 ${num(first.errors.length)}\n${first.errors.join('\n')}${first.errors.length ? '\n' : ''}`
  }
  const back = applySourcePatches(first.text, first.version, invertPatches(first.applied))
  const restored = back.ok && utf8(back.text).equals(utf8(src)) ? 1 : 0
  let out = `R ${id} ROUNDTRIP 1\n${blob(first.text)}${restored} ${back.ok ? 1 : 0} ${back.version === sourceVersion(src) ? 1 : 0}\n`
  out += `${num(back.errors.length)}\n`
  for (const e of back.errors) out += `${e}\n`
  return out
}

function run(request: Buffer, outDir: string): number {
  mkdirSync(outDir, { recursive: true })
  const r = new Reader(request)
  let n = 0
  while (r.pos < request.length) {
    if (request[r.pos] === 0x0a) {
      r.pos += 1
      continue
    }
    const head = r.line()
    const [op, id] = head.split(' ')
    const seq = String(n)
    let answer: string
    if (op === 'MAP') {
      answer = mapAnswer(seq, r.blob())
    } else if (op === 'APPLY') {
      const base = r.blob()
      const count = Number(r.line())
      const src = r.blob()
      const patches: SrcPatch[] = []
      for (let i = 0; i < count; i++) {
        const [s, e] = r.line().split(' ')
        patches.push({ start: +s, end: +e, text: r.blob() })
      }
      answer = applyAnswer(seq, src, base, patches)
    } else if (op === 'ROUNDTRIP') {
      const count = Number(r.line())
      const src = r.blob()
      const patches: SrcPatch[] = []
      for (let i = 0; i < count; i++) {
        const [s, e] = r.line().split(' ')
        patches.push({ start: +s, end: +e, text: r.blob() })
      }
      answer = roundtripAnswer(seq, src, patches)
    } else {
      throw new Error(`request: unknown op '${op}'`)
    }
    writeFileSync(join(outDir, `${seq}.txt`), answer, 'utf8')
    n += 1
    void id
  }
  return n
}

it.skipIf(!REQ || !OUT)('PLAN-042 projection bridge answers every request', () => {
  const n = run(readFileSync(REQ!), OUT!)
  expect(n).toBeGreaterThan(0)
})
