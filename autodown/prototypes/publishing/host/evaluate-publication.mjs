import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { encodeDocWire, encodeRequest } from './wire.mjs';
import { encodeStylesWire } from './style-wire.mjs';
import { validatePublication } from './emit-typst.mjs';

export function publicationInputs(doc, opts, styles) {
  return {
    wire: encodeDocWire(doc, { version: opts.docWireVersion ?? 2 }),
    request: encodeRequest({
      template: opts.template, view: opts.view, font_size: opts.fontSize, columns: opts.columns,
      paper: opts.paper, margin: opts.margin, header_text: opts.headerText ?? '',
    }),
    stylesWire: styles ? encodeStylesWire(styles) : 'STYLEWIRE 1\nend\n',
  };
}

function checkerPath() {
  const configured = process.env.PLAN086_LAYOUT_CHECKER;
  if (!configured) throw Object.assign(new Error('Set PLAN086_LAYOUT_CHECKER to the prepared ACE layout checker executable'), { code: 'E_LAYOUT_CHECKER' });
  return path.resolve(configured);
}

async function checkerDigest(bin) {
  try {
    return createHash('sha256').update(await readFile(bin)).digest('hex');
  } catch (cause) {
    throw Object.assign(new Error('Cannot read the prepared ACE layout checker', { cause }), { code: 'E_LAYOUT_CHECKER', details: { bin } });
  }
}

export async function layoutCheckerFingerprint() {
  return checkerDigest(checkerPath());
}

async function evaluateLayout({ file, source, checker }, signal) {
  const bin = checkerPath();
  const fingerprint = await checkerDigest(bin);
  if (checker !== undefined && checker !== fingerprint) {
    throw Object.assign(new Error('ACE layout checker changed before compilation; resubmit the revision'), { code: 'E_LAYOUT_CHECKER' });
  }
  signal?.throwIfAborted();
  if (typeof source !== 'string' || Buffer.byteLength(source) > 64 * 1024) {
    throw Object.assign(new Error('Layout source exceeds the 64 KiB byte budget'), {
      code: 'E_LAYOUT_CALLBACK_UNSUPPORTED', details: { range: { file, start: 0, end: 0 }, reason: 'source byte budget', supported: 'single checked layout module up to 64 KiB' },
    });
  }
  const result = await new Promise((resolve) => {
    const child = execFile(bin, [file], { signal, windowsHide: true, encoding: 'utf8', timeout: 5000, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout, stderr) => resolve({ error, stdout, stderr }));
    child.stdin?.on('error', () => {}); // Failed/aborted child is reported by execFile.
    child.stdin?.end(source);
  });
  signal?.throwIfAborted();
  if (result.error || await checkerDigest(bin) !== fingerprint) {
    throw Object.assign(new Error('ACE layout checker failed or changed during compilation'), {
      code: 'E_LAYOUT_CHECKER', details: { file, exit: result.error?.code ?? null, stderr: result.stderr.slice(-2000) },
    });
  }
  let envelope;
  try { envelope = JSON.parse(result.stdout); } catch (cause) {
    throw Object.assign(new Error('ACE layout checker returned invalid JSON', { cause }), { code: 'E_LAYOUT_CHECKER' });
  }
  if (envelope?.ok !== true || !envelope.layout) {
    throw Object.assign(new Error(envelope?.error?.message ?? 'ACE layout checker returned no program'), {
      code: envelope?.error?.code ?? 'E_LAYOUT_CHECKER', details: envelope?.error?.details ?? { file },
    });
  }
  return { layout: envelope.layout, layoutChecker: fingerprint };
}

export async function evaluatePublication(entry, cwd, inputs, engine = 'legacy', { signal, onRaw, sourceOrigins = false, layout } = {}) {
  const bin = process.env.PLAN082_AUTO || 'auto';
  const started = performance.now();
  const result = await new Promise((resolve) => {
    const child = execFile(bin, [entry], {
      cwd, signal, windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
      env: {
        ...process.env,
        AUTO_ACE_CANDIDATE: engine === 'ace' ? '1' : '0',
        ...(engine === 'ace' && {
          AUTO_ACE_SCRIPT_SYS: '1',
          // The engine default wall budget is 2 s; the templates take ~1.5 s in a release build, so the budget must scale with the document.
          AUTO_ACE_WALL_MS: process.env.AUTODOWN_ACE_WALL_MS ?? '30000',
        }),
        PLAN083_WIRE: inputs.wire,
        PLAN083_REQUEST: inputs.request,
        PLAN083_STYLES: inputs.stylesWire,
        PLAN085_SOURCE_ORIGINS: sourceOrigins ? '1' : '0',
      },
    }, (error, stdout, stderr) => resolve({ error, stdout, stderr }));
    // All script inputs travel via environment variables. The ACE lane reads to EOF.
    child.stdin?.end();
  });
  signal?.throwIfAborted();
  if (result.error) {
    const code = typeof result.error.code === 'number' ? result.error.code : -1;
    const detail = (result.stderr || result.stdout || result.error.message).trim().slice(-2000);
    throw Object.assign(new Error(`Auto execution failed (exit ${code}): ${detail}`), {
      code: 'E_AUTO_RUN', details: { entry: path.relative(cwd, entry), exit: code },
    });
  }
  const auto = { code: 0, command: `${bin} ${entry}`, stdout: result.stdout, ms: performance.now() - started };
  const raw = result.stdout.split('\n').map((line) => line.trim())
    .find((line) => line.startsWith('{') && line.endsWith('}'));
  if (!raw) throw Object.assign(new Error('Auto run printed no JSON envelope to stdout'), { code: 'E_IR_MISSING' });
  onRaw?.(raw + '\n');
  let envelope;
  try {
    envelope = JSON.parse(raw);
  } catch (error) {
    throw Object.assign(new Error(`Auto produced invalid JSON: ${error.message}`), {
      code: 'E_IR_PARSE', details: { raw: raw.slice(0, 400) },
    });
  }
  if (envelope.ok !== true) {
    throw Object.assign(new Error(envelope.error?.message ?? 'Auto reported a template error'), {
      code: envelope.error?.code ?? 'E_TEMPLATE', details: { from: 'auto templates/main.at' },
    });
  }
  if (Object.hasOwn(envelope.publication ?? {}, 'layout')) {
    throw Object.assign(new Error('Layout IR must come from the checked Auto layout compiler'), { code: 'E_LAYOUT_CHECKER' });
  }
  const publication = validatePublication(envelope.publication);
  if (!layout) return { auto, publication, layoutChecker: null };
  const compiled = await evaluateLayout(layout, signal);
  return { auto, publication: validatePublication({ ...publication, layout: compiled.layout }), layoutChecker: compiled.layoutChecker };
}
