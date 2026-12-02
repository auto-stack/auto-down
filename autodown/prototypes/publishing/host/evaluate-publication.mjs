import { execFile } from 'node:child_process';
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

export async function evaluatePublication(entry, cwd, inputs, engine = 'legacy', { signal, onRaw, sourceOrigins = false } = {}) {
  const bin = process.env.PLAN082_AUTO || 'auto';
  const started = performance.now();
  const result = await new Promise((resolve) => {
    const child = execFile(bin, [entry], {
      cwd, signal, windowsHide: true, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
      env: {
        ...process.env,
        AUTO_ACE_CANDIDATE: engine === 'ace' ? '1' : '0',
        ...(engine === 'ace' && { AUTO_ACE_SCRIPT_SYS: '1' }),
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
  return { auto, publication: validatePublication(envelope.publication) };
}
