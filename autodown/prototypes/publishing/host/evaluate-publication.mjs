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

export function publicationEntry(directory, engine) {
  return path.join(directory, engine === 'ace' ? 'ace_entry.at' : 'main.at');
}

// Finite host-owned step budget for the bundled ACE stdin entry. The template
// and manuscript cannot set it; AutoLang caps accepted budgets at 1,000,000,000
// and falls back to its default floor for invalid values.
export const PUBLICATION_ACE_MAX_STEPS = 800_000_000;
export const PUBLICATION_ACE_MAX_SLOT_BYTES = 67_108_864; // 64 MiB finite cap; AutoLang hard cap is 256 MiB
export const PUBLICATION_ACE_WALL_MS = 240_000;

// Only the bundled ACE entry opts into the stdin contract. Custom entries
// and the original no-argument entry retain the environment contract.
export function publicationTransport(inputs, engine, { sourceOrigins = false, stdin = false } = {}) {
  const ace = engine === 'ace';
  const piped = ace && stdin;
  const env = { ...process.env };
  // Environment names on Windows are case-insensitive. Do not leave a
  // previous invocation's body or opt-in budget in a child process.
  for (const name of Object.keys(env)) {
    if (/^(PLAN083_(WIRE|REQUEST|STYLES)|PLAN085_SOURCE_ORIGINS|AUTO_ACE_PROJECT_MAX_(STEPS|SLOT_BYTES))$/i.test(name)) {
      delete env[name];
    }
  }
  env.AUTO_ACE_CANDIDATE = ace ? '1' : '0';
  if (ace) {
    env.AUTO_ACE_SCRIPT_SYS = '1';
    env.AUTO_ACE_WALL_MS = String(process.env.AUTODOWN_ACE_WALL_MS ?? PUBLICATION_ACE_WALL_MS);
  }
  if (piped) {
    env.AUTO_ACE_PROJECT_MAX_STEPS = String(PUBLICATION_ACE_MAX_STEPS);
    env.AUTO_ACE_PROJECT_MAX_SLOT_BYTES = String(PUBLICATION_ACE_MAX_SLOT_BYTES);
  } else env.PLAN083_WIRE = inputs.wire;
  env.PLAN083_REQUEST = inputs.request;
  env.PLAN083_STYLES = inputs.stylesWire;
  env.PLAN085_SOURCE_ORIGINS = sourceOrigins ? '1' : '0';
  for (const name of ['PLAN083_WIRE', 'PLAN083_REQUEST', 'PLAN083_STYLES']) {
    const value = env[name];
    if (value !== undefined && (value.includes('\0') || value.length >= 32768)) {
      throw Object.assign(new Error(name + ' cannot be passed intact via environment for this entry'),
        { code: 'E_AUTO_INPUT', details: { name, length: value.length } });
    }
  }
  if (piped && !inputs.wire) {
    throw Object.assign(new Error('ACE stdin publication input is empty'),
      { code: 'E_AUTO_INPUT', details: { name: 'stdin', length: 0 } });
  }
  return { env, input: piped ? inputs.wire : undefined };
}

export async function evaluatePublication(entry, cwd, inputs, engine = 'legacy', { signal, onRaw, sourceOrigins = false, layout, stdin = false } = {}) {
  const bin = process.env.PLAN082_AUTO || 'auto';
  signal?.throwIfAborted();
  const { env, input } = publicationTransport(inputs, engine, { sourceOrigins, stdin });
  const started = performance.now();
  let inputError;
  const result = await new Promise((resolve) => {
    const child = execFile(bin, [entry], {
      cwd, signal, windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
      env,
    }, (error, stdout, stderr) => resolve({ error, stdout, stderr }));
    // A failed or cancelled child can close its pipe before the write
    // completes. Preserve the child's own diagnostic when it is available.
    child.stdin?.on('error', error => { inputError = error; });
    child.stdin?.end(input, 'utf8');
  });
  signal?.throwIfAborted();
  if (result.error) {
    const code = typeof result.error.code === 'number' ? result.error.code : -1;
    const detail = (result.stderr || result.stdout || result.error.message).trim().slice(-2000);
    throw Object.assign(new Error(`Auto execution failed (exit ${code}): ${detail}`), {
      code: 'E_AUTO_RUN', details: { entry: path.relative(cwd, entry), exit: code },
    });
  }
  if (inputError) throw Object.assign(new Error('Cannot send the complete publication input'),
    { code: 'E_AUTO_INPUT', cause: inputError });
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
      code: envelope.error?.code ?? 'E_TEMPLATE', details: { from: path.relative(cwd, entry) },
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
