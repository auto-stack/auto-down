// PLAN-042 · source map & byte-range patches — TypeScript leg of the engine's
// directed corpus (Rust leg: rust/tests/source_map_042.rs over the SAME file).
//
// The corpus lives at <repo>/tests/default-editor/042/corpus.txt and is
// derived from auto-jade's independent expectations (literal byte anchors),
// never from this module. Offsets are UTF-8 bytes of the whole file.
//
// Run only this file:  pnpm exec vitest run src/parser/__tests__/source-map-042.test.ts

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  applySourcePatches,
  byteLengthOf,
  invertPatches,
  isByteBoundary,
  parseSourceMap,
  sliceBytes,
  sourceVersion,
  unitOffsetOfByte,
} from '../source-map.js'
import type { SrcPatch } from '../source-map.js'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const CORPUS_DIR = join(HERE, '../../../../../../tests/default-editor/042')

type Seg = { kind: string; start: number; end: number; ts: number; te: number; target: string }
type Batch = {
  name: string
  stale: boolean
  patches: SrcPatch[]
  expectOk: boolean
  before?: string
  errors: string[]
  invert: boolean
}
type Case = { name: string; src: string; bom: number; segs: Seg[]; batches: Batch[] }

function loadCorpus(dir: string): Case[] {
  const lines = readFileSync(join(dir, 'corpus.txt'), 'utf8').split('\n')
  const cases: Case[] = []
  let cur: Case | null = null
  let batch: Batch | null = null
  for (const raw of lines) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (line === '' || line.startsWith('#')) continue
    const sp = line.indexOf(' ')
    const tag = sp === -1 ? line : line.slice(0, sp)
    const rest = sp === -1 ? '' : line.slice(sp + 1)
    if (tag === 'CASE') {
      cur = { name: rest, src: readFileSync(join(dir, 'directed', rest), 'utf8'), bom: 0, segs: [], batches: [] }
      cases.push(cur)
    } else if (tag === 'BOM' && cur) {
      cur.bom = Number(rest)
    } else if (tag === 'SEG' && cur) {
      const [kind, s, e, ts, te, ...t] = rest.split(' ')
      cur.segs.push({ kind, start: +s, end: +e, ts: +ts, te: +te, target: JSON.parse(t.join(' ')) as string })
    } else if (tag === 'BATCH' && cur) {
      batch = { name: rest, stale: false, patches: [], expectOk: true, errors: [], invert: false }
      cur.batches.push(batch)
    } else if (tag === 'STALE' && batch) {
      batch.stale = true
    } else if (tag === 'P' && batch) {
      const [s, e, ...t] = rest.split(' ')
      batch.patches.push({ start: +s, end: +e, text: JSON.parse(t.join(' ')) as string })
    } else if (tag === 'EXPECT' && batch) {
      const ok = rest.startsWith('ok')
      batch.expectOk = ok
      if (ok) {
        const m = /^ok(?: before=(.*))?$/.exec(rest)
        if (m?.[1]) batch.before = JSON.parse(m[1]) as string
      } else {
        batch.errors = rest.slice('fail '.length).split('|')
      }
    } else if (tag === 'INVERT' && batch) {
      batch.invert = true
    } else if (tag === 'END') {
      cur = null
      batch = null
    } else {
      throw new Error(`corpus: unknown record '${tag}'`)
    }
  }
  return cases
}

const cases = loadCorpus(CORPUS_DIR)

describe('PLAN-042 source map (TS emission) — engine corpus', () => {
  it('corpus loads with the directed inputs', () => {
    expect(cases.length).toBeGreaterThanOrEqual(25)
    for (const c of cases) {
      // every offset in the corpus is derived from the same bytes the engine sees
      expect(byteLengthOf(c.src)).toBe(Buffer.from(c.src, 'utf8').length)
    }
  })

  for (const c of cases) {
    describe(c.name, () => {
      const doc = parseSourceMap(c.src, 'ad')
      const bytes = Buffer.from(c.src, 'utf8')

      it('version covers the exact bytes and the BOM is counted', () => {
        expect(doc.byteLength).toBe(bytes.length)
        expect(doc.bomBytes).toBe(c.bom)
        expect(doc.locatable).toBe(true)
        expect(doc.errors).toEqual([])
        expect(doc.version.startsWith(`b${bytes.length}:`)).toBe(true)
      })

      it('segments match the independent expectations, byte for byte', () => {
        expect(doc.segments.length).toBe(c.segs.length)
        for (const [i, want] of c.segs.entries()) {
          const got = doc.segments[i]
          expect({ kind: got.kind, start: got.start, end: got.end, ts: got.targetStart, te: got.targetEnd, target: got.target }).toEqual(want)
          // The slice at the reported offsets IS the construct, read from the raw bytes.
          const slice = bytes.subarray(want.start, want.end).toString('utf8')
          // an escape is `\x` or the `[[[` literal form
          expect(slice.startsWith('\\') || slice.startsWith('[[[')).toBe(want.kind === 'escape')
          if (want.kind === 'md_link' || want.kind === 'md_image') {
            expect(slice.startsWith(want.kind === 'md_image' ? '![' : '[')).toBe(true)
            expect(slice.endsWith(')')).toBe(true)
          }
          if (want.kind === 'wiki_link') {
            expect(slice.startsWith('[[') && slice.endsWith(']]')).toBe(true)
          }
          if (want.kind === 'md_link' || want.kind === 'md_image' || want.kind === 'wiki_link') {
            expect(bytes.subarray(want.ts, want.te).toString('utf8')).toBe(want.target)
          }
        }
        // segments are ordered and never overlap
        for (let i = 1; i < doc.segments.length; i++) {
          expect(doc.segments[i].start).toBeGreaterThanOrEqual(doc.segments[i - 1].end)
        }
      })

      it('blocks are ordered, disjoint and inside the file', () => {
        let end = 0
        for (const b of doc.blocks) {
          expect(b.start).toBeGreaterThanOrEqual(end)
          expect(b.end).toBeGreaterThanOrEqual(b.start)
          expect(b.end).toBeLessThanOrEqual(bytes.length)
          end = b.end
        }
      })

      for (const b of c.batches) {
        it(`batch ${b.name}`, () => {
          const base = b.stale ? 'b0:0:1:1' : doc.version
          const res = applySourcePatches(c.src, base, b.patches)
          expect(res.ok).toBe(b.expectOk)
          expect(res.errors).toEqual(b.expectOk ? [] : b.errors)
          if (!b.expectOk) {
            // the whole batch is refused: text and revision unchanged
            expect(res.text).toBe(c.src)
            expect(res.version).toBe(doc.version)
            expect(res.applied).toEqual([])
            return
          }
          expect(res.errors).toEqual([])
          if (b.before !== undefined) {
            expect(res.applied[0].before).toBe(b.before)
            // `before` is what the raw bytes hold at the patch range
            const p = b.patches[0]
            expect(bytes.subarray(p.start, p.end).toString('utf8')).toBe(b.before)
          }
          if (b.invert) {
            const back = applySourcePatches(res.text, res.version, invertPatches(res.applied))
            expect(back.ok).toBe(true)
            expect(Buffer.from(back.text, 'utf8').equals(bytes)).toBe(true)
            expect(back.version).toBe(doc.version)
          }
        })
      }
    })
  }

  it('byte <-> host index conversion is exact on astral characters', () => {
    const s = 'a😀b'
    expect(byteLengthOf(s)).toBe(6)
    expect([0, 1, 5, 6].map((o) => isByteBoundary(s, o))).toEqual([true, true, true, true])
    expect([2, 3, 4, 7].map((o) => isByteBoundary(s, o))).toEqual([false, false, false, false])
    // the host index is TARGET-specific: UTF-16 units here, scalars on Rust
    expect(unitOffsetOfByte(s, 1)).toBe(1)
    expect(unitOffsetOfByte(s, 5)).toBe(3)
    // independent oracle over every corpus file: boundaries from Buffer's own
    // UTF-8 encoder agree with the Auto-derived walk at every offset
    for (const c of cases) {
      const buf = Buffer.from(c.src, 'utf8')
      const boundaries = new Set<number>()
      let at = 0
      for (const ch of c.src) {
        boundaries.add(at)
        at += Buffer.byteLength(ch, 'utf8')
      }
      boundaries.add(at)
      expect(byteLengthOf(c.src)).toBe(buf.length)
      for (let o = 0; o <= buf.length; o++) expect(isByteBoundary(c.src, o)).toBe(boundaries.has(o))
    }
    expect(sliceBytes(s, 1, 5)).toBe('😀')
    expect(sliceBytes(s, 2, 5)).toBe('')
    expect(sliceBytes('', 0, 0)).toBe('')
  })

  it('the version is a function of the bytes only', () => {
    expect(sourceVersion('')).toBe('b0:5381:5381')
    expect(sourceVersion('中文😀')).toBe(sourceVersion('中文😀'))
    expect(sourceVersion('中文😀')).not.toBe(sourceVersion('中文😀 '))
    expect(sourceVersion('a\r\nb')).not.toBe(sourceVersion('a\nb'))
  })
})
