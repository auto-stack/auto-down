import { preprocessMarkdown } from './ial'
import { scanBlockRows } from './markdown-parser'

export function locateBlockRows(source: string) {
  const original = source.split('\n')
  const { md, sourceRows } = preprocessMarkdown(source)
  return scanBlockRows(md.split('\n')).map(({ kind, first, end }) => {
    const start = sourceRows[first]
    let after = sourceRows[end - 1] + 1
    // The IAL is consumed by the table even though it is absent from the scan.
    if (kind === 'table' && (sourceRows[end] ?? original.length) === after + 1) after++
    while (after > start + 1 && original[after - 1].trim() === '') after--
    return { start, end: after }
  })
}
