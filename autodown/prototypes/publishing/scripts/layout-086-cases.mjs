import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

export const PROTOTYPE = fileURLToPath(new URL('../', import.meta.url));
const fixture = (file) => path.join(PROTOTYPE, 'samples', 'layout-086', file);
const read = (file) => readFile(file, 'utf8');
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex');
const json = async (file) => JSON.parse(await read(file));
const compact = (text) => text.replace(/\s+/gu, ' ').trim();
const body = (rows) => rows.filter((row) => row.kind === 'body');
const footers = (rows) => rows.filter((row) => row.kind === 'footer');
const pageWith = (pages, phrase) => {
  const matches = pages.filter((page) => compact(page.text).includes(phrase));
  assert.equal(matches.length, 1, `expected one page containing ${JSON.stringify(phrase)}`);
  return matches[0].number;
};
const print = (evidence) => console.log(JSON.stringify({ evidence }));

function run(file, args, input) {
  return new Promise((resolve, reject) => {
    const child = execFile(file, args, { cwd: PROTOTYPE, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error && typeof error.code !== 'number') reject(error);
        else resolve({ code: error?.code ?? 0, stdout, stderr });
      });
    child.stdin?.on('error', reject);
    child.stdin?.end(input);
  });
}

async function cli(scratch, tag, source, layout, args = [], expected = null) {
  const out = path.join(scratch, tag);
  const { code, stderr } = await run(process.execPath, [path.join('host', 'publish.mjs'),
    '--source', fixture(source), '--layout', fixture(layout), '--template', 'academic', '--out', out, ...args]);
  const pdfPath = path.join(out, 'publication.pdf');
  if (expected) {
    assert.equal(code, 1, stderr);
    const response = JSON.parse(stderr.trim());
    assert.equal(response.ok, false);
    assert.equal(response.error.code, expected, stderr);
    await assert.rejects(access(pdfPath), { code: 'ENOENT' });
    return response.error;
  }
  assert.equal(code, 0, stderr);
  const report = await json(path.join(out, 'run-report.json'));
  assert.equal(report.ok, true);
  assert.ok(Array.isArray(report.layout_evidence) && report.layout_evidence.length > 0);
  const publication = await json(path.join(out, 'publication.json'));
  assert.equal(publication.layout.version, 1);
  const pages = await inspect(pdfPath);
  return { report, publication, pages };
}

async function inspect(pdf) {
  const { code, stdout, stderr } = await run(process.env.PLAN085_PYTHON, [
    '-B', fileURLToPath(new URL('layout-086-pdf.py', import.meta.url)), pdf,
  ]);
  assert.equal(code, 0, stderr);
  const pages = JSON.parse(stdout);
  assert.ok(pages.length > 0);
  for (const page of pages) {
    assert.ok(page.raster.minimum < 128 && page.raster.maximum === 255, `rendered page ${page.number} is blank`);
    assert.match(page.raster.sha256, /^[0-9a-f]{64}$/);
  }
  return pages;
}

async function preflight() {
  try {
    const { loadEngineParser } = await import('../host/doc-parse.mjs');
    await loadEngineParser();
    const [version, python, auto] = await Promise.all([
      run(process.env.PLAN082_TYPST, ['--version']),
      run(process.env.PLAN085_PYTHON, ['-B', '-c', 'import pypdfium2, PIL, typst; print(typst.__version__)']),
      run(process.env.PLAN082_AUTO || 'auto', ['--version']),
    ]);
    assert.equal(version.code, 0, version.stderr);
    assert.match(version.stdout.trim(), /^typst 0\.15\.1(?:\s|$)/);
    assert.equal(python.code, 0, python.stderr);
    assert.equal(python.stdout.trim(), '0.15.2');
    assert.equal(auto.code, 0, auto.stderr);
    assert.ok(auto.stdout.trim(), 'Auto version is missing');
  } catch (cause) {
    throw new Error(`E_PLAN086_PREPARE: use the prepared engine parser, Typst, Python, and Auto VM (${cause.message})`, { cause });
  }
}

const oneColumn = ['--columns', '1', '--paper', 'a5'];

async function responsive(scratch) {
  const { report, publication, pages } = await cli(scratch, 'responsive', 'contexts.ad', 'responsive.at', oneColumn);
  assert.deepEqual(publication.layout.placements.map(({ target, width }) => [target, width]),
    [['p-narrow', 110], ['p-wide', 210]]);
  assert.deepEqual(publication.layout.placements.map(({ callback }) => publication.layout.callbacks[callback][0]), ['let', 'let']);
  assert.ok(pages.length > 1);
  assert.ok(Math.abs(pages[0].width - 419.53) < 1, 'expected actual A5 width in PDF points');
  const rows = body(report.layout_evidence);
  const early = pageWith(pages, 'Narrow attachment.');
  const late = pageWith(pages, 'Wide attachment.');
  assert.ok(late > early);
  const expected = [
    ['p-narrow', 'p-narrow', 110, `NARROW 110 AT ${early}`],
    ['p-wide', 'p-wide', 210, `WIDE 210 AT ${late}`],
  ];
  assert.deepEqual(rows.map(({ target, occurrence, width, text }) => [target, occurrence, width, text]), expected);
  assert.equal(pageWith(pages, expected[0][3]), early);
  assert.equal(pageWith(pages, expected[1][3]), late);
  print({ rows, pages: pages.map(({ number, width, raster }) => ({ number, width, bitmap: raster.sha256 })) });
}

async function measure(scratch) {
  const { report, pages } = await cli(scratch, 'measure', 'measure.ad', 'measure.at',
    ['--columns', '1', '--font-size', '10pt', '--doc-styles', fixture('measure-styles.json')]);
  const rows = body(report.layout_evidence);
  assert.equal(rows.length, 6);
  const heights = [0, 2, 4].map((index) => {
    const marker = rows[index];
    const text = rows[index + 1];
    const match = /^MEASUREMENT (\d+)$/.exec(marker.text);
    assert.ok(match, marker.text);
    assert.equal(text.occurrence, marker.occurrence);
    assert.equal(text.width, marker.width);
    assert.match(text.text, /^BOXBEGIN .+ BOXEND$/);
    assert.ok(pages.some((p) => compact(p.text).includes(marker.text)));
    return Number(match[1]);
  });
  assert.deepEqual(rows.filter((_, i) => i % 2 === 0).map(({ target, width }) => [target, width]),
    [['p-measure-narrow', 110], ['p-measure-wide', 210], ['p-measure-large', 210]]);
  assert.equal(rows[1].text, rows[3].text);
  assert.equal(rows[3].text, rows[5].text);
  assert.ok(heights[0] > heights[1], `narrower same-font content should measure taller: ${heights}`);
  assert.ok(heights[2] > heights[1], `larger same-width content should measure taller: ${heights}`);
  const glyphs = pages.flatMap((page) => page.samples);
  assert.equal(glyphs.length, 3);
  assert.ok(glyphs[0].height > glyphs[1].height && glyphs[2].height > glyphs[1].height);
  for (const [index, targetWidth, expectedFont] of [[0, 110, 10], [1, 210, 10], [2, 210, 18]]) {
    const sample = glyphs[index];
    assert.ok(Math.abs(sample.size - expectedFont) < 0.25, JSON.stringify(sample));
    assert.ok(sample.width > 0 && sample.width <= targetWidth + 1, JSON.stringify(sample));
    // Visible glyph bounds omit the enclosing line box's ascender/descender slack.
    assert.ok(Math.abs(sample.height - heights[index]) <= sample.size + 2,
      `native height ${heights[index]} differs from PDF glyph extent ${sample.height} at ${sample.size}pt`);
  }
  print({ heights, glyphs });
}

function directory(rows, pages, { order = [1, 2] } = {}) {
  // The academic template also prints the heading names in its outline.
  // The uniquely anchored, immediately following body paragraphs identify
  // the real heading pages independently of both the outline and layout query.
  const renderedHeading = (heading, next) => {
    const number = pageWith(pages, next);
    const text = compact(pages[number - 1].text);
    assert.ok(text.includes(`${heading} ${next}`), `expected ${heading} immediately before ${next} on page ${number}`);
    return number;
  };
  const alpha = renderedHeading('Alpha Boundary', 'Narrow attachment.');
  const beta = renderedHeading('Beta Boundary', 'Wide attachment.');
  const expected = `ALPHA PAGE ${alpha} BETA PAGE ${beta} ALPHA ORDER ${order[0]} BETA ORDER ${order[1]}`;
  const rowsBody = body(rows);
  assert.deepEqual(rowsBody.map((row) => row.target).sort(), ['p-directory', 'p-wide']);
  for (const row of rowsBody) assert.equal(row.text, expected);
  assert.equal(pages.map(({ text }) => compact(text)).join(' ').split(expected).length - 1, 2);
  return { alpha, beta, order };
}

function folios(rows, pages, phrase = (page, total) => `LAYOUT FOLIO ${page} OF ${total}`) {
  const expected = pages.map(({ number }) => ({ kind: 'footer', page: number, total: pages.length,
    text: phrase(number, pages.length) }));
  assert.deepEqual(footers(rows), expected);
  for (const row of expected) assert.equal(pageWith(pages, row.text), row.page);
}

async function headings(scratch) {
  const { report, pages } = await cli(scratch, 'headings', 'contexts.ad', 'headings.at', oneColumn);
  const rows = report.layout_evidence;
  const positions = directory(rows, pages);
  assert.ok(positions.alpha < positions.beta);
  assert.ok(pageWith(pages, 'Deferred directory follows.') < pageWith(pages, 'Wide attachment.'));
  folios(rows, pages);
  print({ positions, pageCount: pages.length, rows });
}

async function withSession(scratch, source, layout, fn, options = {}) {
  const { PreviewSession } = await import('../host/preview-session.mjs');
  const session = await PreviewSession.open({ scratch, source, layout, debounce: 0,
    python: process.env.PLAN085_PYTHON, ...options });
  try { return await fn(session); }
  finally {
    await session.close();
    await assert.rejects(access(session.root), { code: 'ENOENT' });
  }
}

async function settled(session, revision) {
  for (;;) {
    const state = session.state();
    if (state.revision === revision && ['warning', 'success', 'error'].includes(state.status)) return state;
    assert.ok(state.revision <= revision, `revision ${revision} was superseded`);
    await setTimeout(15);
  }
}

async function changed(session, input) {
  const revision = session.submit(input);
  const state = await settled(session, revision);
  assert.ok(['success', 'warning'].includes(state.status), JSON.stringify(state.diagnostics));
  assert.equal(state.display.revision, revision);
  return state.display;
}

function previewInput(source, props = {}) {
  return { source, template: 'academic', params: { columns: '1', paper: 'a5' }, ...props };
}

async function assertLayoutIdentity(display, file, source) {
  const expected = { file, sourceHash: sha(source), checker: sha(await readFile(process.env.PLAN086_LAYOUT_CHECKER)) };
  assert.deepEqual(display.manifest.layout, expected);
}

async function reorder(scratch) {
  const file = fixture('contexts.ad');
  const layout = fixture('headings.at');
  const original = await read(file);
  const alpha = original.indexOf('# Alpha Boundary');
  const beta = original.indexOf('# Beta Boundary');
  assert.ok(alpha > 0 && beta > alpha);
  const reordered = original.slice(0, alpha) + original.slice(beta).trimEnd() + '\n\n' + original.slice(alpha, beta).trimEnd() + '\n';
  await withSession(scratch, file, layout, async (session) => {
    const first = await changed(session, previewInput(original));
    const before = directory(first.layoutEvidence, first.pages);
    assert.ok(before.alpha < before.beta);
    const second = await changed(session, previewInput(reordered));
    const after = directory(second.layoutEvidence, second.pages, { order: [2, 1] });
    assert.ok(after.beta <= after.alpha);
    assert.notEqual(first.pdfHash, second.pdfHash);
    assert.notEqual(first.manifestHash, second.manifestHash);
    const again = await changed(session, previewInput(reordered));
    assert.deepEqual(again.layoutEvidence, second.layoutEvidence);
    assert.equal(again.pdfHash, second.pdfHash);
    assert.equal(again.manifestHash, second.manifestHash);
    await assertLayoutIdentity(again, layout, await read(layout));
    print({ before, after, revision: again.revision, pdf: again.pdfHash });
  });
}

async function checkerRejection(name, token, expectedReason) {
  const file = fixture(name);
  const source = await readFile(file);
  const { code, stdout, stderr } = await run(process.env.PLAN086_LAYOUT_CHECKER, [file], source);
  assert.equal(code, 0, stderr);
  const { ok, error } = JSON.parse(stdout);
  assert.equal(ok, false);
  assert.equal(error.code, 'E_LAYOUT_CALLBACK_UNSUPPORTED');
  const { range, reason } = error.details;
  assert.equal(range.file, file);
  assert.equal(range.start, source.indexOf(token, source.indexOf('\n') + 1));
  assert.ok(source.subarray(range.start, range.end).toString().startsWith(token));
  assert.match(reason, expectedReason);
  return { range, reason };
}

async function reject(scratch) {
  const unsupported = await cli(scratch, 'unsupported', 'contexts.ad', 'unsupported-call.at', [], 'E_LAYOUT_CALLBACK_UNSUPPORTED');
  const { range, reason, supported } = unsupported.details;
  const source = await readFile(fixture('unsupported-call.at'));
  const call = 'ordinary(ctx.width)';
  assert.equal(range.file, fixture('unsupported-call.at'));
  assert.equal(range.start, source.indexOf(call));
  assert.equal(range.end, range.start + Buffer.byteLength(call));
  assert.equal(source.subarray(range.start, range.end).toString(), call);
  assert.match(reason, /ordinary calls/);
  assert.match(supported, /LayoutContext/);
  const checked = await cli(scratch, 'type-error', 'contexts.ad', 'type-error.at', [], 'E_LAYOUT_CHECK');
  const error = checked.details.diagnostics.find(({ code }) => code === 'source.type-mismatch');
  assert.ok(error, JSON.stringify(checked));
  const typeSource = await readFile(fixture('type-error.at'));
  assert.ok(typeSource.subarray(error.range.start, error.range.end).toString().includes('ctx.width'));
  const capture = await checkerRejection('mutable-capture.at', 'limit', /mutable placement local or capture/);
  print({ unsupported: { range, reason }, checked: error, capture });
}

async function oscillation(scratch) {
  const error = await cli(scratch, 'oscillation', 'oscillating.ad', 'oscillating.at',
    [...oneColumn, '--font-size', '11pt'], 'E_LAYOUT_NONCONVERGENCE');
  const { stderr } = error.details;
  assert.match(stderr, /^warning: document did not converge within five attempts$/m);
  assert.match(stderr, /^warning: value of the page counter did not converge$/m);
  const passes = [...stderr.matchAll(/- run \d+: (\d+)/g)].map((match) => Number(match[1]));
  assert.ok(passes.slice(1).includes(2) && passes.slice(1).some((page) => page > 2), stderr);
  const expansion = await checkerRejection('over-budget.at', 'expensive', /layout text expansion budget exceeded/);
  print({ diagnostic: error.code, passes, warnings: stderr.match(/^warning: .+$/gm), expansion });
}

async function timeout(scratch) {
  const file = fixture('measure.ad');
  const layout = fixture('measure.at');
  const source = await read(file);
  const original = await read(layout);
  await withSession(scratch, file, layout, async (session) => {
    const params = { columns: '1' };
    const first = await changed(session, previewInput(source, { params }));
    const previousProcess = session.worker.child;
    const previousExit = session.worker.exited;
    assert.ok(previousProcess?.pid);
    const nextText = original.replace('MEASUREMENT ', 'RECOVERED ');
    const nextInput = previewInput(source, { params, layoutText: nextText });
    const bad = session.submit(nextInput);
    assert.equal(bad, 2, 'the shim blocks only revision 2');
    const failed = await settled(session, bad);
    assert.equal(failed.status, 'error');
    assert.equal(failed.diagnostics[0].code, 'E_LAYOUT_TIMEOUT', JSON.stringify(failed.diagnostics));
    assert.deepEqual(failed.diagnostics[0].details, { revision: bad, operation: 'layout', timeoutMs: 1600, pid: previousProcess.pid });
    await previousExit;
    assert.ok(previousProcess.exitCode !== null || previousProcess.signalCode !== null, 'timed-out child was not reaped');
    assert.equal(session.worker.child, null);
    assert.equal(failed.display.revision, first.revision);
    assert.equal(failed.display.pdfHash, first.pdfHash);
    await assert.rejects(session.export(bad), { code: 'E_PREVIEW_STALE' });
    await assert.rejects(session.export(first.revision), { code: 'E_EXPORT_REVISION' });
    const priorPdf = await readFile(session.artifactPath(first.revision, 'publication.pdf'));
    assert.equal(sha(priorPdf), first.pdfHash);
    await assert.rejects(access(session.artifactPath(bad)), { code: 'ENOENT' });
    const recovered = await changed(session, nextInput);
    assert.notEqual(session.worker.child.pid, previousProcess.pid);
    assert.notEqual(recovered.pdfHash, first.pdfHash);
    assert.ok(recovered.pages.some(({ text }) => text.includes('RECOVERED')));
    assert.ok(recovered.layoutEvidence.some(({ text }) => text.startsWith('RECOVERED ')));
    await assertLayoutIdentity(recovered, layout, nextText);
    const output = await session.export(recovered.revision);
    assert.equal(sha(output.pdf), recovered.pdfHash);
    assert.equal(output.manifestHash, recovered.manifestHash);
    print({ first: first.revision, failed: bad, recovered: recovered.revision, oldPid: previousProcess.pid,
      newPid: session.worker.child.pid, diagnostic: failed.diagnostics[0] });
  }, { workerTimeoutMs: 1600, workerProgram: fixture('timeout-worker.py') });
}

async function exportAndInspect(scratch, session, display, name) {
  const actual = await session.export(display.revision);
  assert.equal(actual.manifestHash, display.manifestHash);
  assert.equal(actual.hash, display.pdfHash);
  assert.equal(sha(actual.pdf), display.pdfHash);
  const file = path.join(scratch, `${name}.pdf`);
  await writeFile(file, actual.pdf);
  const pages = await inspect(file);
  assert.deepEqual(pages.map(({ number, width, height, text }) => ({ number, width, height, text: compact(text) })),
    display.pages.map(({ number, width, height, text }) => ({ number, width, height, text: compact(text) })));
  const first = await session.page(display.revision, 1);
  assert.equal(first.png.subarray(1, 4).toString(), 'PNG');
  assert.equal(first.tag, `"${sha(first.png)}"`);
  return pages;
}

async function integration(scratch) {
  const file = path.join(PROTOTYPE, 'samples', 'paper.ad');
  const layout = fixture('migrate-paper.at');
  const source = await read(file);
  const params = { paper: 'a5' };
  await withSession(scratch, file, layout, async (session) => {
    const display = await changed(session, previewInput(source, { params }));
    const pages = await exportAndInspect(scratch, session, display, 'migrated');
    assert.ok(pages.length > 1);
    assert.ok(display.origins.some((item) => item.node === 'sec-method'));
    folios(display.layoutEvidence, pages, (page, total) => `PUBLISHING FOLIO ${page} OF ${total} METHOD 3`);
    await assertLayoutIdentity(display, layout, await read(layout));
    print({ revision: display.revision, pdf: display.pdfHash, manifest: display.manifestHash,
      pages: pages.length, rows: display.layoutEvidence });
  });
}

async function legacy(scratch) {
  const file = path.join(PROTOTYPE, 'samples', 'paper.ad');
  const source = await read(file);
  await withSession(scratch, file, undefined, async (session) => {
    const display = await changed(session, previewInput(source));
    const pages = await exportAndInspect(scratch, session, display, 'legacy');
    assert.ok(pages.length > 1);
    const related = display.origins.find((item) => item.node === 'sec-related');
    assert.ok(related, 'the legacy source map must still identify the real related-work heading');
    assert.match(compact(pages[related.page - 1].text), /Related Work/);
    assert.equal(display.layoutEvidence, undefined);
    assert.equal(display.manifest.layout, undefined);
    assert.ok(display.origins.some((item) => item.node === 'sec-intro'));
    print({ revision: display.revision, pdf: display.pdfHash, manifest: display.manifestHash, pages: pages.length });
  });
}

export const CASES = {
  'AC-01': { description: 'checked closure lowers and renders different widths/positions', run: responsive },
  'AC-02': { description: 'measure contrasts actual layout widths and occurrence font sizes against PDF glyphs', run: measure },
  'AC-03': { description: 'two directory placements and every page footer agree with independent PDF pages', run: headings },
  'AC-04': { description: 'ordered real headings swap on reorder and do not accumulate on replay', run: reorder },
  'AC-05': { description: 'checked ordinary call gets exact UTF-8 capability span; real type failure is distinct', run: reject },
  'AC-06': { description: 'ordinary Auto creates a native page-query oscillation; no PDF is published', run: oscillation },
  'AC-06-timeout': { description: 'native worker timeout reaps the process, retains preview, and recovers safely', run: timeout },
  'AC-07': { description: 'unchanged PLAN-084 paper gains Auto layout and exports the displayed revision', run: integration },
  'AC-07-legacy': { description: 'unchanged PLAN-084 legacy preview exports the displayed revision without layout', run: legacy },
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [name, scratch] = process.argv.slice(2);
  await preflight();
  await CASES[name].run(scratch);
}
