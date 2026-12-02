import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { access, copyFile, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseSourceText } from '../host/doc-parse.mjs';
import { PreviewSession, RevisionQueue } from '../host/preview-session.mjs';
import { startPreview } from '../host/preview.mjs';

const prototype = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseSource = '---\ntitle: Preview fixture\nlang: en\n---\n# 开始 😀 ^intro\n\nVisible body.';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');

async function waitFor(read, until, timeout = 9000) {
  const started = performance.now();
  for (;;) {
    const value = await read();
    if (until(value)) return value;
    assert.ok(performance.now() - started < timeout, 'Timed out: ' + String(JSON.stringify(value)).slice(0, 900));
    await setTimeout(18);
  }
}

async function withFixture(run) {
  const scratch = await mkdtemp(path.join(process.env.PLAN085_SCRATCH ?? os.tmpdir(), 'preview-case-'));
  const source = path.join(scratch, 'fixture.ad');
  try {
    await writeFile(source, baseSource);
    await run({ scratch, source, debounce: 0 });
  } finally {
    await rm(scratch, { force: true, recursive: true });
  }
}

async function withSession(run, additions = {}) {
  await withFixture(async (options) => {
    const session = await PreviewSession.open({ ...options, ...additions });
    try { await run(session, options); }
    finally { await session.close(); }
    await assert.rejects(access(session.root), { code: 'ENOENT' });
  });
}

async function settled(session, revision) {
  return waitFor(() => session.state(), (s) => s.revision === revision &&
    ['success', 'warning', 'error'].includes(s.status));
}

async function changed(session, input) {
  const revision = session.submit(input);
  const state = await settled(session, revision);
  assert.notEqual(state.status, 'error', JSON.stringify(state.diagnostics));
  assert.equal(state.display.revision, revision);
  return state.display;
}

test('V-01 debounces drafts and discards a late success and late error', async () => {
  const waiting = new Map();
  const released = [];
  const run = (input) => new Promise((resolve, reject) => waiting.set(input, { resolve, reject }));
  const queue = new RevisionQueue(run, (artifact) => released.push(artifact), { debounce: 3 });
  const value = (artifact) => ({ artifact, diagnostics: [] });
  try {
    queue.submit('coalesced');
    queue.submit('old-success');
    await waitFor(() => waiting.has('old-success'), Boolean);
    assert.equal(waiting.has('coalesced'), false);
    queue.submit('old-error');
    await waitFor(() => waiting.has('old-error'), Boolean);
    const latest = queue.submit('current');
    await waitFor(() => waiting.has('current'), Boolean);
    waiting.get('current').resolve(value('current'));
    await waitFor(() => queue.good?.revision, (r) => r === latest);
    waiting.get('old-success').resolve(value('old'));
    waiting.get('old-error').reject(new Error('late syntax diagnostic'));
    await waitFor(() => queue.active.size, (size) => size === 0);
    assert.equal(queue.good.artifact, 'current');
    assert.equal(queue.current.status, 'success');
    assert.deepEqual(released, ['old']);
  } finally {
    for (const item of waiting.values()) item.reject(new Error('test cleanup'));
    await queue.close();
  }
  assert.deepEqual(released, ['old', 'current']);
});

test('V-02 raw UTF-8 and editor UTF-16 address the same CRLF block', async () => {
  const paragraph = '# 中文 😀 ^same';
  const table = '| H |\r\n| - |\r\n| D |\r\n{cols:[40]}';
  const source = ['---\r\ntitle: 字 😀\r\n---', paragraph, 'Same paragraph ^same', table].join('\r\n\r\n');
  const doc = await parseSourceText('test.ad', source, { locate: true });
  assert.deepEqual(doc.blocks.slice(0, 2).map((block) => block.id), ['same', 'same']);
  const expected = [paragraph, 'Same paragraph ^same', table];
  const ranges = doc.origins;
  assert.deepEqual(ranges.map(({ start, end }) => source.slice(start.utf16, end.utf16)), expected);
  assert.deepEqual(ranges.map(({ start, end }) => Buffer.from(source).subarray(start.utf8, end.utf8).toString()), expected);
  assert.ok(ranges[0].start.utf8 > ranges[0].start.utf16);
});

test('V-03 real body edit changes rendered content and export bytes with revision', async () => {
  await withSession(async (session) => {
    const first = await changed(session, { source: baseSource, template: 'academic' });
    const text = baseSource.replace('Visible body.', 'Edited body with a new sentence.');
    const second = await changed(session, { source: text, template: 'academic' });
    assert.ok(second.pages.some((p) => p.text.includes('Edited body with a new sentence.')));
    assert.equal(first.pages.length, second.pages.length);
    assert.notEqual(first.pdfHash, second.pdfHash);
    const pdf = await session.export(second.revision);
    assert.equal(pdf.hash, digest(pdf.pdf));
    assert.equal(pdf.manifestHash, second.manifestHash);
    await assert.rejects(session.page(first.revision, 1), { code: 'E_PREVIEW_STALE' });
    const page = await session.page(second.revision, 1);
    assert.equal(page.png.subarray(1, 4).toString(), 'PNG');
    assert.equal((await session.page(second.revision, 1, page.tag)).png, null);
  });
});

test('V-04 real template edit moves the preface from its own source', async () => {
  await withSession(async (session) => {
    const module = await readFile(path.join(prototype, 'templates/office_book.at'), 'utf8');
    const first = await changed(session, { source: baseSource, template: 'office_book' });
    const templateText = module.replace('"前言"', '"序章证明"');
    const next = await changed(session, { source: baseSource, template: 'office_book', templateText });
    const preface = next.origins.find((x) => x.occurrence === 'tpl-preface');
    assert.equal(preface.origin.kind, 'template');
    assert.ok(templateText.slice(preface.origin.start.utf16, preface.origin.end.utf16).includes('"序章证明"'));
    assert.ok(next.pages[preface.page - 1].text.includes('序章证明'));
    assert.equal(first.pages.length, next.pages.length);
    assert.equal(next.timings.parse.hit, true);
    assert.equal(next.timings.auto.hit, false);
  });
});

test('V-05 real paper size parameter changes PDF geometry without reparsing', async () => {
  await withSession(async (session) => {
    const first = await changed(session, { source: baseSource, template: 'academic' });
    const second = await changed(session, { source: baseSource, template: 'academic', params: { paper: 'a5' } });
    assert.ok(second.pages[0].width < first.pages[0].width);
    assert.equal(second.manifest.config.paper, 'a5');
    assert.equal(second.timings.parse.hit, true);
    assert.equal(second.timings.layout.hit, false);
  });
});

test('V-06 current parse and Typst failures retain prior pages and forbid export', async () => {
  await withSession(async (session) => {
    const input = { source: baseSource, template: 'academic' };
    const good = await changed(session, input);
    const syntax = session.submit({ ...input, source: '---\nmissing closing delimiter' });
    const failed = await settled(session, syntax);
    assert.equal(failed.diagnostics[0].code, 'E_FRONTMATTER');
    assert.equal(failed.display.revision, good.revision);
    await assert.rejects(session.export(good.revision), { code: 'E_EXPORT_REVISION' });
    const invalid = session.submit({ ...input, source: baseSource + '\n\n%{\nunknownplanpreview(x)\n}%\n' });
    const broken = await settled(session, invalid);
    assert.equal(broken.diagnostics[0].code, 'E_TYPST_COMPILE');
    assert.equal(broken.display.revision, good.revision);
    await assert.rejects(session.export(invalid), { code: 'E_PREVIEW_STALE' });
    const repaired = await changed(session, input);
    assert.equal(repaired.timings.layout.hit, true);
    assert.equal(repaired.pdfHash, good.pdfHash);
  });
});

test('V-07 image change invalidates layout while parse and Auto stay warm', async () => {
  await withSession(async (session, { scratch }) => {
    const asset = path.join(scratch, 'fixture.svg');
    const svg = (fill) => '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="30"><rect fill="' + fill + '" width="80" height="30"/></svg>';
    await writeFile(asset, svg('red'));
    const input = { source: baseSource + '\n\n![Test image](fixture.svg) ^picture', template: 'news' };
    const first = await changed(session, input);
    const figurePage = (display) => display.origins.find((o) => o.node === 'picture').page;
    const before = await session.page(first.revision, figurePage(first));
    await writeFile(asset, svg('blue'));
    const second = await changed(session, input);
    assert.equal(second.timings.parse.hit, true);
    assert.equal(second.timings.auto.hit, true);
    assert.equal(second.timings.layout.hit, false);
    assert.notEqual(first.manifest.images[0].sha256, second.manifest.images[0].sha256);
    const after = await session.page(second.revision, figurePage(second), before.tag);
    assert.notEqual(after.tag, before.tag);
    assert.ok(after.png);
  });
});

test('V-08 changing font bytes rebuilds Font World independently of Auto', async () => {
  const fonts = fontFixtures();
  await withFixture(async (options) => {
    const folder = path.join(options.scratch, 'fonts');
    const file = path.join(folder, 'local.ttf');
    await mkdir(folder);
    await copyFile(fonts[0], file);
    const session = await PreviewSession.open({ ...options, fontPaths: [folder] });
    try {
      const input = { source: baseSource, template: 'academic' };
      const first = await changed(session, input);
      await copyFile(fonts[1], file);
      const second = await changed(session, input);
      const fontHash = (display) => display.manifest.fonts.find((entry) => entry.path === file).sha256;
      assert.notEqual(fontHash(first), fontHash(second));
      assert.equal(second.timings.parse.hit, true);
      assert.equal(second.timings.auto.hit, true);
      assert.equal(second.timings.layout.hit, false);
      assert.ok(second.timings.layout.fonts > 0);
    } finally { await session.close(); }
  });
});

test('V-09 HTTP sequence, exact export, and close/reopen scope', async () => {
  await withFixture(async (options) => {
    const server = await startPreview(options);
    const post = (route, data) => fetch(server.url + route, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
    });
    try {
      const initial = await (await post('session')).json();
      const id = initial.id + '/';
      const input = { source: initial.source, template: 'academic', sequence: 3 };
      assert.ok((await post(id + 'edit', input)).ok);
      assert.equal((await post(id + 'edit', { ...input, sequence: 2 })).status, 409);
      const state = await waitFor(async () => (await fetch(server.url + id + 'state')).json(), (s) => !!s.display);
      const response = await fetch(server.url + id + 'export?revision=1');
      assert.equal(response.headers.get('x-publication-revision'), '1');
      assert.equal(response.headers.get('x-manifest-sha256'), state.display.manifestHash);
      assert.equal(digest(Buffer.from(await response.arrayBuffer())), state.display.pdfHash);
      assert.ok((await post(id + 'close')).ok);
      assert.equal((await fetch(server.url + id + 'state')).status, 404);
      assert.ok(!(await readdir(options.scratch)).some((name) => name.startsWith('autodown-preview-')));
      const reopened = await (await post('session')).json();
      assert.notEqual(reopened.id, initial.id);
      const newState = await (await fetch(server.url + reopened.id + '/state')).json();
      assert.equal(newState.status, 'idle');
    } finally { await server.close(); }
  });
});

test('V-10 lecture reuse preserves NodeId and distinguishes page occurrences', async () => {
  await withFixture(async (options) => {
    const sourcePath = path.join(prototype, 'samples/paper.ad');
    const full = await PreviewSession.open({ source: sourcePath, scratch: options.scratch, debounce: 0 });
    try {
      const source = await readFile(sourcePath, 'utf8');
      const display = await changed(full, { source, template: 'lecture' });
      const reused = display.origins.find((entry) => entry.occurrence.endsWith('#2'));
      assert.ok(reused);
      const first = display.origins.find((entry) => entry.occurrence === reused.node);
      assert.deepEqual(first.origin, reused.origin);
      assert.notEqual(first.key, reused.key);
      assert.ok(display.pages.length > 1);
      assert.ok(Math.abs(display.pages[0].width / display.pages[0].height - 16 / 9) < 0.0001);
    } finally { await full.close(); }
  });
});

test('V-11 closing during a revision reaps its renderer and rejects new drafts', async () => {
  await withFixture(async (options) => {
    const session = await PreviewSession.open(options);
    session.submit({ source: baseSource, template: 'academic' });
    await waitFor(() => session.state(), (s) => s.status === 'running');
    await session.close();
    const exit = await session.worker.exited;
    assert.equal(exit, 0);
    await assert.rejects(access(session.root), { code: 'ENOENT' });
    assert.throws(() => session.submit({ source: baseSource, template: 'academic' }), { code: 'E_PREVIEW_CLOSED' });
  });
});

function fontFixtures() {
  const fonts = process.platform === 'win32'
    ? ['arial.ttf', 'calibri.ttf'].map((file) => path.join(process.env.WINDIR, 'Fonts', file))
    : (process.env.PLAN085_TEST_FONTS ?? '').split(path.delimiter).filter(Boolean);
  assert.equal(fonts.length, 2, 'Provide two distinct test fonts in PLAN085_TEST_FONTS');
  return fonts;
}

test('V-12 font bytes passed to Typst stay bound while the source file changes', async () => {
  const [firstFont, secondFont] = fontFixtures();
  await withFixture(async (options) => {
    const directory = path.join(options.scratch, 'fonts');
    const file = path.join(directory, 'local.ttf');
    await mkdir(directory);
    await copyFile(firstFont, file);
    const before = digest(await readFile(file));
    const after = digest(await readFile(secondFont));
    assert.notEqual(before, after);

    const session = await PreviewSession.open({ ...options, fontPaths: [directory] });
    const send = session.worker.send.bind(session.worker);
    const admitted = [];
    session.worker.send = async (op, args) => {
      if (op === 'layout') {
        await copyFile(secondFont, file);
        const [font] = await readdir(args.fontPaths[0]);
        admitted.push(digest(await readFile(path.join(args.fontPaths[0], font))));
      }
      return send(op, args);
    };
    try {
      const input = { source: baseSource, template: 'academic' };
      const first = await changed(session, input);
      const second = await changed(session, input);
      const reported = [first, second].map((result) => result.manifest.fonts.find((row) => row.path === file).sha256);
      assert.deepEqual(admitted, [before, after]);
      assert.deepEqual(reported, admitted);
    } finally { await session.close(); }
  });
});

test('V-13 repeat of identical authored IDs retains the authored slot through slides projection', async () => {
  await withSession(async (session, { scratch }) => {
    await copyFile(path.join(prototype, 'samples/assets/fusion.svg'), path.join(scratch, 'figure.svg'));
    const slide = '$callout(type: "slide", title: "Frame") {\n- Two inputs\n}';
    const image = '![same image](figure.svg) Same caption ^same';
    // The first figure is deliberately outside the selected view.
    const draft = [image, slide, image, image].join('\n\n');
    const display = await changed(session, { source: draft, template: 'lecture' });
    const occurrences = display.origins.filter((row) => row.node === 'same');
    assert.deepEqual(occurrences.map((row) => row.occurrence), ['same', 'same#2', 'same#3', 'same#4']);
    assert.deepEqual(occurrences.map((row) => row.origin.line), [7, 9, 7, 9]);
    assert.notEqual(occurrences[0].page, occurrences[2].page);
  });
});
