import assert from 'node:assert/strict';
import test from 'node:test';
import { pathToFileURL } from 'node:url';

// The harness prepares the parser bundle before tests. Never build at import.
const url = process.env.AUTODOWN_PARSER
  ? pathToFileURL(process.env.AUTODOWN_PARSER)
  : new URL('../dist/parser.js', import.meta.url);
const { parse_blocks, attrGetStr, Mark, withPalette, inlinesMd } = await import(url.href);
const read = text => parse_blocks(text, true).children[0].inlines;
const attr = (span, key) => attrGetStr(span.attrs, key, '');

test('palette roundtrip keeps Unicode, marks, links and each channel', () => {
  for (const [fg, bg] of [['red','yellow'], ['green','pink'], ['blue','blue']]) {
    const src = `同==**同🙂**=={fg=${fg} bg=${bg}}==[说明](a/b)=={bg=${bg}}`;
    const spans = read(src);
    assert.equal(spans.length, 3);
    assert.equal(attr(spans[0], 'fg'), '');
    const marked = spans[1];
    assert.equal(marked.text, '同🙂');
    assert.ok(marked.marks.includes(Mark.Strong));
    assert.equal(attr(marked, 'fg'), fg);
    assert.equal(attr(marked, 'bg'), bg);
    assert.equal(attr(spans[2], 'href'), 'a/b');
    assert.equal(inlinesMd(spans), src);
    assert.deepEqual(read(inlinesMd(spans)), spans);
    for (const [ink, paper] of [[fg,''], ['',bg], ['','']]) {
      const changed = withPalette(marked, ink, paper);
      const again = read(inlinesMd([changed]));
      assert.equal(attr(again[0], 'fg'), ink);
      assert.equal(attr(again[0], 'bg'), paper);
      assert.deepEqual(again, [changed]);
    }
  }
  const [link] = read('[==字=={fg=red}](a)');
  assert.equal(attr(link, 'fg'), 'red');
  assert.equal(attr(link, 'href'), 'a');
  assert.equal(inlinesMd([withPalette(link, '', '')]), '[字](a)');
});

test('unknown, incomplete, plain and code spans stay literal', () => {
  for (const src of ['a == b', '==文字==', '==字=={fg=red', '==字=={fg=plum}',
    '==字=={fg=red fg=red}', '==字=={bg=red;}', '`==字=={fg=red}`']) {
    const spans = read(src);
    assert.ok(spans.every(s => !attr(s, 'fg') && !attr(s, 'bg')));
    assert.equal(inlinesMd(spans), src);
  }
});
