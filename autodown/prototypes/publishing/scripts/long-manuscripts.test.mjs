// PLAN-090 V-01: host stdin transport, legacy entry, failure/cancel and budget boundary checks.
// Prerequisite (explicit build stage): a debug AutoMan `auto` built against the PLAN-090
// AutoLang budget host; pass its path via PLAN082_AUTO (or AUTOPUB_ACE_AUTO).
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseSourceText } from '../host/doc-parse.mjs';
import {
  evaluatePublication,
  PUBLICATION_ACE_MAX_STEPS,
  PUBLICATION_ACE_MAX_SLOT_BYTES,
  publicationEntry,
  publicationInputs,
  publicationTransport,
} from '../host/evaluate-publication.mjs';

const PROTO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEMPLATES = path.join(PROTO_ROOT, 'templates');
const AUTO_BIN = process.env.PLAN082_AUTO || process.env.AUTOPUB_ACE_AUTO || 'auto';

function sha256Text(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function sha256Bytes(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function blockText(block) {
  if (typeof block.text === 'string') return block.text;
  if (Array.isArray(block.segments)) return block.segments.map((s) => s.text ?? '').join('');
  if (Array.isArray(block.items)) return block.items.join('');
  return '';
}

function cleanChildEnv(extra = {}) {
  const env = { ...process.env };
  for (const name of Object.keys(env)) {
    if (/^(PLAN083_|PLAN085_SOURCE_ORIGINS|AUTO_ACE_)/i.test(name)) delete env[name];
  }
  return Object.assign(env, { AUTO_ACE_CANDIDATE: '1', AUTO_ACE_SCRIPT_SYS: '1', AUTO_ACE_WALL_MS: '30000' }, extra);
}

function runWithInput(bin, args, options, input) {
  return new Promise((resolve) => {
    const child = execFile(bin, args, { windowsHide: true, ...options }, (error, stdout, stderr) => {
      resolve({ error, stdout, stderr });
    });
    child.stdin?.on('error', () => {});
    child.stdin?.end(input, 'utf8');
  });
}

async function fixtureInputs() {
  const text = [
    '---',
    'title: 长稿入口验证稿',
    'lang: zh',
    '---',
    '# 第一章 起点标记Alpha',
    '',
    '首段正文 START-7f3a 完整传递：中英混合与 emoji 🚀，以及伪预算文本 AUTO_ACE_PROJECT_MAX_STEPS=1。',
    '',
    '中间段落 MIDDLE-9c2b 保持空白与标点 ；，。一致。',
    '',
    '末段正文 END-4d8e 收尾符号 Ω🙂。',
    '',
  ].join('\n');
  const doc = await parseSourceText('long-fixture.ad', text, { locate: true });
  return publicationInputs(doc, { template: 'academic' });
}

function assertFixturePublication(publication) {
  assert.equal(publication.schema_version !== undefined, true);
  assert.equal(publication.template, 'academic');
  const paragraphs = publication.content.filter((b) => b.kind === 'paragraph').map(blockText);
  const headings = publication.content.filter((b) => b.kind === 'heading').map(blockText);
  assert.ok(headings.some((h) => h.includes('起点标记Alpha')), `missing heading in ${JSON.stringify(headings)}`);
  assert.ok(
    paragraphs.includes('首段正文 START-7f3a 完整传递：中英混合与 emoji 🚀，以及伪预算文本 AUTO_ACE_PROJECT_MAX_STEPS=1。'),
    `first paragraph mismatch: ${JSON.stringify(paragraphs)}`,
  );
  assert.ok(
    paragraphs.includes('中间段落 MIDDLE-9c2b 保持空白与标点 ；，。一致。'),
    `middle paragraph mismatch: ${JSON.stringify(paragraphs)}`,
  );
  assert.ok(
    paragraphs.includes('末段正文 END-4d8e 收尾符号 Ω🙂。'),
    `last paragraph mismatch: ${JSON.stringify(paragraphs)}`,
  );
}

function withTempEnv(patch, fn) {
  const saved = new Map(Object.keys(patch).map((k) => [k, process.env[k]]));
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [k, v] of saved) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
}

test('V-01a entry selection, transport budget isolation and environment limits', () => {
  const inputs = { wire: 'wire-body', request: 'req', stylesWire: 'STYLEWIRE 1\nend\n' };
  assert.equal(path.basename(publicationEntry(TEMPLATES, 'ace')), 'ace_entry.at');
  assert.equal(path.basename(publicationEntry(TEMPLATES, 'legacy')), 'main.at');

  const priorBudget = process.env.AUTO_ACE_PROJECT_MAX_STEPS;
  const priorSlot = process.env.AUTO_ACE_PROJECT_MAX_SLOT_BYTES;
  return withTempEnv({ AUTO_ACE_PROJECT_MAX_STEPS: '999', AUTO_ACE_PROJECT_MAX_SLOT_BYTES: '777', PLAN083_WIRE: 'stale-ambient-wire' }, () => {
    const piped = publicationTransport({ ...inputs, maxSteps: 123 }, 'ace', { stdin: true });
    assert.equal(piped.input, inputs.wire);
    assert.equal(piped.env.PLAN083_WIRE, undefined);
    assert.equal(piped.env.AUTO_ACE_PROJECT_MAX_STEPS, String(PUBLICATION_ACE_MAX_STEPS));
    assert.equal(piped.env.AUTO_ACE_PROJECT_MAX_SLOT_BYTES, String(PUBLICATION_ACE_MAX_SLOT_BYTES));
    assert.ok(PUBLICATION_ACE_MAX_SLOT_BYTES >= 40 * 1024 * 1024 && PUBLICATION_ACE_MAX_SLOT_BYTES <= 268435456);
    assert.ok(PUBLICATION_ACE_MAX_STEPS > 50_000_000 && PUBLICATION_ACE_MAX_STEPS <= 1_000_000_000);
    assert.equal(process.env.AUTO_ACE_PROJECT_MAX_STEPS, '999', 'host process env must not be mutated');
    assert.equal(process.env.AUTO_ACE_PROJECT_MAX_SLOT_BYTES, '777');
    assert.equal(process.env.PLAN083_WIRE, 'stale-ambient-wire');

    const custom = publicationTransport(inputs, 'ace', { stdin: false });
    assert.equal(custom.input, undefined);
    assert.equal(custom.env.PLAN083_WIRE, inputs.wire);
    assert.equal(custom.env.AUTO_ACE_PROJECT_MAX_STEPS, undefined, 'non-piped child must not inherit budget');
    assert.equal(custom.env.AUTO_ACE_PROJECT_MAX_SLOT_BYTES, undefined, 'non-piped child must not inherit slot budget');

    const legacy = publicationTransport(inputs, 'legacy');
    assert.equal(legacy.input, undefined);
    assert.equal(legacy.env.PLAN083_WIRE, inputs.wire);
    assert.equal(legacy.env.AUTO_ACE_CANDIDATE, '0');
    assert.equal(legacy.env.AUTO_ACE_PROJECT_MAX_STEPS, undefined);
    assert.equal(legacy.env.AUTO_ACE_PROJECT_MAX_SLOT_BYTES, undefined);
  }).then(() => {
    assert.equal(process.env.AUTO_ACE_PROJECT_MAX_STEPS, priorBudget, 'ambient env restored after transport checks');
    assert.equal(process.env.AUTO_ACE_PROJECT_MAX_SLOT_BYTES, priorSlot, 'ambient slot env restored');
    const maxEnvChars = 32_768;
    assert.throws(() => publicationTransport({ ...inputs, wire: 'a'.repeat(maxEnvChars) }, 'legacy'), { code: 'E_AUTO_INPUT' });
    assert.throws(() => publicationTransport({ ...inputs, wire: 'a'.repeat(maxEnvChars) }, 'ace', { stdin: false }), { code: 'E_AUTO_INPUT' });
    const boundary = publicationTransport({ ...inputs, wire: 'a'.repeat(maxEnvChars - 1) }, 'legacy');
    assert.equal(boundary.env.PLAN083_WIRE.length, 32_767);
    assert.throws(() => publicationTransport({ ...inputs, request: 'r'.repeat(maxEnvChars) }, 'ace', { stdin: true }), { code: 'E_AUTO_INPUT' });
    assert.throws(() => publicationTransport({ ...inputs, stylesWire: 's\0t' }, 'ace', { stdin: true }), { code: 'E_AUTO_INPUT' });
    assert.throws(() => publicationTransport({ ...inputs, wire: '' }, 'ace', { stdin: true }), { code: 'E_AUTO_INPUT' });
  });
});

test('V-01b real AutoMan stdin carries >32,768-unit UTF-8 input byte-exactly', async (t) => {
  if (!existsSync(AUTO_BIN)) throw Object.assign(new Error(`Prepared auto binary missing: ${AUTO_BIN}`), { code: 'E_PREP_AUTO' });
  const dir = mkdtempSync(path.join(os.tmpdir(), 'p090-stdin-probe-'));
  try {
    const probe = path.join(dir, 'stdin_probe.at');
    writeFileSync(probe, 'use env: get\npub fn main(wire str) {\n    print("BEGIN\\n" + wire + "\\nEND")\n}\n', 'utf8');
    const chunk = '甲乙🙂\r\nline-two\tend';
    const payload = chunk.repeat(5_000); // 90,000 UTF-16 units, well past 32,768
    assert.ok(payload.length > 32_768);
    t.diagnostic(`auto=${AUTO_BIN} sha256=${sha256Bytes(readFileSync(AUTO_BIN))} payloadUtf16=${payload.length} payloadUtf8=${Buffer.byteLength(payload)}`);
    const r = await runWithInput(AUTO_BIN, [probe], {
      cwd: dir,
      env: cleanChildEnv(),
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      timeout: 20_000,
    }, payload);
    assert.ifError(r.error);
    const start = r.stdout.indexOf('BEGIN\n');
    const end = r.stdout.lastIndexOf('\nEND');
    assert.ok(start === 0 && end > start, `unexpected probe output framing: len=${r.stdout.length}`);
    const received = r.stdout.slice('BEGIN\n'.length, end);
    assert.equal(received.length, payload.length);
    assert.equal(sha256Text(received), sha256Text(payload));
    assert.ok(Buffer.from(received, 'utf8').equals(Buffer.from(payload, 'utf8')));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test('V-01c evaluatePublication host pipes multi-MB wire to stdin byte-exactly', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'p090-host-pipe-'));
  try {
    const fakeChild = path.join(dir, 'fake-child.mjs');
    const receiptFile = path.join(dir, 'receipt.json');
    writeFileSync(fakeChild, [
      "import { createHash } from 'node:crypto';",
      "import { writeFileSync } from 'node:fs';",
      'const chunks = [];',
      "for await (const c of process.stdin) chunks.push(c);",
      'const buf = Buffer.concat(chunks);',
      "writeFileSync(process.env.STDIN_RECEIPT_FILE, JSON.stringify({ bytes: buf.length, sha256: createHash('sha256').update(buf).digest('hex') }));",
      'process.exit(7);',
    ].join('\n'), 'utf8');
    const bigWire = ('doc-line\t内容🙂\r\n' + 'x'.repeat(1024)).repeat(4_000); // > 4 MB UTF-8
    const inputs = { wire: bigWire, request: 'req', stylesWire: 'STYLEWIRE 1\nend\n' };
    await withTempEnv({ PLAN082_AUTO: process.execPath, STDIN_RECEIPT_FILE: receiptFile }, async () => {
      await assert.rejects(
        evaluatePublication(fakeChild, os.tmpdir(), inputs, 'ace', { stdin: true, onRaw: () => { throw new Error('unexpected onRaw'); } }),
        (err) => err.code === 'E_AUTO_RUN' && err.details?.exit === 7,
      );
    });
    const receipt = JSON.parse(readFileSync(receiptFile, 'utf8'));
    assert.equal(receipt.bytes, Buffer.byteLength(bigWire, 'utf8'));
    assert.equal(receipt.sha256, sha256Text(bigWire));
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test('V-01d bundled ace_entry.at via evaluatePublication delivers complete publication fields', async (t) => {
  const inputs = await fixtureInputs();
  const r = await evaluatePublication(publicationEntry(TEMPLATES, 'ace'), PROTO_ROOT, inputs, 'ace', { stdin: true });
  assert.equal(r.auto.code, 0);
  assert.equal(r.layoutChecker, null);
  assertFixturePublication(r.publication);
  t.diagnostic(`autoMs=${Math.round(r.auto.ms)} entry=${r.auto.command}`);
});

test('V-01e legacy main.at no-argument env entry retained on shared renderer', async (t) => {
  const inputs = await fixtureInputs();
  const r = await evaluatePublication(publicationEntry(TEMPLATES, 'legacy'), PROTO_ROOT, inputs, 'ace', { stdin: false });
  assert.equal(r.auto.code, 0);
  assertFixturePublication(r.publication);
  t.diagnostic(`autoMs=${Math.round(r.auto.ms)} entry=${r.auto.command}`);

  await assert.rejects(
    evaluatePublication(publicationEntry(TEMPLATES, 'legacy'), PROTO_ROOT, inputs, 'legacy', { stdin: false }),
    (err) => err.code === 'E_AUTO_RUN' && typeof err.details?.exit === 'number' && err.details.exit !== 0,
  );
});

test('V-01f non-piped ace_entry.at fails observably instead of reading env wire', async () => {
  const inputs = await fixtureInputs();
  await assert.rejects(
    evaluatePublication(publicationEntry(TEMPLATES, 'ace'), PROTO_ROOT, inputs, 'ace', { stdin: false }),
    (err) => ['E_AUTO_RUN', 'E_IR_MISSING', 'E_IR_PARSE', 'E_TEMPLATE'].includes(err.code),
  );
});

test('V-01g failure, broken pipe and error envelope paths never commit raw output', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'p090-fail-'));
  try {
    const fakeChild = path.join(dir, 'fail-child.mjs');
    writeFileSync(fakeChild, [
      "const mode = process.env.FAKE_CHILD_MODE;",
      "if (mode === 'early-exit') {",
      "  process.stdin.destroy();",
      "  process.stderr.write('child-failed-before-read');",
      "  setTimeout(() => process.exit(7), 20);",
      "} else if (mode === 'bad-json') {",
      "  for await (const _ of process.stdin) {}",
      "  process.stdout.write('NO_JSON_HERE\\n');",
      "} else if (mode === 'template-error') {",
      "  for await (const _ of process.stdin) {}",
      "  process.stdout.write(JSON.stringify({ ok: false, error: { code: 'E_TEMPLATE_FAKE', message: 'synthetic template failure' } }) + '\\n');",
      "}",
    ].join('\n'), 'utf8');
    const inputs = { wire: 'x'.repeat(4 * 1024 * 1024), request: 'req', stylesWire: 's' };
    await withTempEnv({ PLAN082_AUTO: process.execPath, FAKE_CHILD_MODE: 'early-exit' }, async () => {
      let rawCalls = 0;
      await assert.rejects(
        evaluatePublication(fakeChild, os.tmpdir(), inputs, 'ace', { stdin: true, onRaw: () => { rawCalls += 1; } }),
        (err) => err.code === 'E_AUTO_RUN' && err.details?.exit === 7 && err.message.includes('child-failed-before-read'),
      );
      assert.equal(rawCalls, 0);
    });
    await withTempEnv({ PLAN082_AUTO: process.execPath, FAKE_CHILD_MODE: 'bad-json' }, async () => {
      let rawCalls = 0;
      await assert.rejects(
        evaluatePublication(fakeChild, os.tmpdir(), inputs, 'ace', { stdin: true, onRaw: () => { rawCalls += 1; } }),
        (err) => err.code === 'E_IR_MISSING',
      );
      assert.equal(rawCalls, 0);
    });
    await withTempEnv({ PLAN082_AUTO: process.execPath, FAKE_CHILD_MODE: 'template-error' }, async () => {
      await assert.rejects(
        evaluatePublication(fakeChild, os.tmpdir(), inputs, 'ace', { stdin: true }),
        (err) => err.code === 'E_TEMPLATE_FAKE' && err.message === 'synthetic template failure' && err.details?.from === path.relative(os.tmpdir(), fakeChild),
      );
    });
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test('V-01h pre-aborted and live cancellation terminate child and suppress commit', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'p090-cancel-'));
  try {
    const fakeChild = path.join(dir, 'hang-child.mjs');
    const marker = path.join(dir, 'spawned.txt');
    const pidFile = path.join(dir, 'pid.txt');
    writeFileSync(fakeChild, [
      "import { writeFileSync } from 'node:fs';",
      "writeFileSync(process.env.FAKE_MARKER_FILE, 'started');",
      "writeFileSync(process.env.FAKE_PID_FILE, String(process.pid));",
      'process.stdin.resume();',
      'setInterval(() => {}, 1000);',
    ].join('\n'), 'utf8');
    const inputs = { wire: 'small-wire', request: 'req', stylesWire: 's' };

    await withTempEnv({ PLAN082_AUTO: process.execPath, FAKE_MARKER_FILE: marker, FAKE_PID_FILE: pidFile }, async () => {
      const pre = new AbortController();
      pre.abort();
      let rawCalls = 0;
      await assert.rejects(
        evaluatePublication(fakeChild, os.tmpdir(), inputs, 'ace', { signal: pre.signal, stdin: true, onRaw: () => { rawCalls += 1; } }),
        (err) => err.name === 'AbortError',
      );
      assert.equal(rawCalls, 0);
      assert.equal(existsSync(marker), false, 'pre-aborted call must not spawn child');

      const live = new AbortController();
      const timer = setTimeout(() => live.abort(), 300);
      try {
        await assert.rejects(
          evaluatePublication(fakeChild, os.tmpdir(), inputs, 'ace', { signal: live.signal, stdin: true, onRaw: () => { rawCalls += 1; } }),
          (err) => err.name === 'AbortError',
        );
      } finally {
        clearTimeout(timer);
      }
      assert.equal(rawCalls, 0);
      assert.equal(existsSync(marker), true, 'live child did start before cancellation');
      const pid = Number(readFileSync(pidFile, 'utf8'));
      assert.ok(Number.isInteger(pid) && pid > 0);
      const deadline = Date.now() + 4000;
      let alive = true;
      while (Date.now() < deadline) {
        try { process.kill(pid, 0); } catch (err) { if (err.code === 'ESRCH') { alive = false; break; } }
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.equal(alive, false, `cancelled child pid ${pid} must be terminated`);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});

test('V-01i real AutoMan empty stdin to single-str entry fails without publication output', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'p090-empty-'));
  try {
    const env = cleanChildEnv();
    env.PLAN083_REQUEST = 'TEMPLATE 2 academic';
    env.PLAN083_STYLES = 'STYLEWIRE 1\nend\n';
    env.PLAN085_SOURCE_ORIGINS = '0';
    delete env.PLAN083_WIRE;
    const r = await runWithInput(AUTO_BIN, [publicationEntry(TEMPLATES, 'ace')], {
      cwd: TEMPLATES,
      env,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      timeout: 20_000,
    }, '');
    t.diagnostic(`empty-stdin exit=${r.error?.code ?? 0} stdoutLen=${(r.stdout ?? '').length}`);
    assert.ok(r.error, 'empty stdin must produce non-zero child failure');
    assert.equal(/"ok"\s*:\s*true/.test(r.stdout ?? ''), false, 'empty stdin must not emit a successful publication');
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});
