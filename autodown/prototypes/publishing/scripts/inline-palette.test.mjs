import assert from 'node:assert/strict';
import test from 'node:test';
import { parseSourceText } from '../host/doc-parse.mjs';
import { encodeDocWire } from '../host/wire.mjs';
import { inlineTextTypst } from '../host/emit-typst.mjs';

test('only the selected occurrence carries palette fields through doc-wire', async () => {
  const doc = await parseSourceText('palette.ad',
    '# ==标题=={fg=green}\n\n甲==甲=={fg=red bg=yellow}甲\n\n甲甲甲', { locate: true });
  assert.equal(doc.diagnostics.filter(d => d.code === 'W_INLINE_PALETTE_UNSUPPORTED').length, 1);
  const [, first, second] = doc.blocks;
  const plain = { kind: 'text', text: '甲' };
  assert.deepEqual(first.segments, [plain, { ...plain, fg: 'red', bg: 'yellow' }, plain]);
  assert.deepEqual(second.segments, [{ kind: 'text', text: '甲甲甲' }]);
  const rows = encodeDocWire(doc, { version: 2 }).split('\n').filter(s => s.startsWith('inline\ttext\t'));
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.map(r => r.split('\t').slice(4)), [['甲'], ['甲', 'red', 'yellow'], ['甲'], ['甲甲甲']]);
});

test('palette isolates original spaces and monochrome preserves text emphasis', async () => {
  const doc = await parseSourceText('palette.ad', '==蓝=={fg=blue}　==粉=={bg=pink}');
  const [left, space, right] = doc.blocks[0].segments;
  assert.equal(space.text, '　');
  assert.match(inlineTextTypst(left), /#174CA2/);
  assert.match(inlineTextTypst(right), /#FFD5E1/);
  const mono = inlineTextTypst({ ...left, bg: right.bg }, 'mono');
  assert.match(mono, /#E5E5E5.*#underline.*蓝/);
  assert.doesNotMatch(mono, /#174CA2|#FFD5E1/);
  for (const fg of ['constructor', 'unknown', 'red");#pagebreak()', ['red']]) {
    assert.throws(() => inlineTextTypst({ ...left, fg }), { code: 'E_IR_SCHEMA' });
  }
});
