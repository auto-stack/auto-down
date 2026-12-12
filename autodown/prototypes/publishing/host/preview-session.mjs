import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { parseSourceText } from './doc-parse.mjs';
import { emitTypst, buildStyleInspect } from './emit-typst.mjs';
import { evaluatePublication, layoutCheckerFingerprint, publicationEntry, publicationInputs } from './evaluate-publication.mjs';
import { layoutNonconvergence, readDeferredEvidence, typstDiagnostics } from './layout-diagnostics.mjs';

const templates = fileURLToPath(new URL('../templates/', import.meta.url));
const runFile = promisify(execFile);
const layoutProgram = fileURLToPath(new URL('preview-layout.py', import.meta.url));
export const templateNames = ['academic', 'office_book', 'press_book', 'news', 'lecture'];

const digest = (data) => createHash('sha256').update(data).digest('hex');
const keyOf = (data) => digest(JSON.stringify(data));
const elapsed = (start) => Math.round((performance.now() - start) * 100) / 100;
const errorWith = (code, message) => Object.assign(new Error(message), { code });

const windows = process.platform === 'win32';

async function killWorker(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (windows) {
    // A Windows venv's python.exe is a redirector with a real interpreter
    // child. Killing only the redirector would leave that native worker alive.
    const taskkill = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'taskkill.exe');
    try {
      await runFile(taskkill, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 3000 });
    } catch {
      child.kill('SIGKILL');
    }
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); }
    catch (error) { if (error.code !== 'ESRCH') child.kill('SIGKILL'); }
  }
}

class LayoutWorker {
  constructor(root, python, program, timeoutMs) {
    this.root = root;
    this.python = python;
    this.program = program;
    this.timeoutMs = timeoutMs;
    this.waiting = [];
    this.id = 0;
    this.exited = Promise.resolve(0);
  }

  launch() {
    const child = spawn(this.python, ['-u', this.program, this.root], {
      windowsHide: true, detached: !windows, stdio: 'pipe',
    });
    this.child = child;
    child.stdin.on('error', () => {});
    let stderr = '';
    child.stderr.setEncoding('utf8').on('data', (text) => { stderr = (stderr + text).slice(-4000); });
    this.exited = new Promise((resolve) => child.once('close', (code, signal) => {
      this.child = null;
      resolve(code);
      if (!this.stopping && this.active) {
        this.finish(this.active, undefined, errorWith('E_PREVIEW_WORKER',
          stderr.trim() || `Layout worker closed (${code ?? signal})`));
      }
      this.pump();
    }));
    child.once('error', (error) => { void this.stop(errorWith('E_PREVIEW_WORKER', error.message)); });
    createInterface({ input: child.stdout }).on('line', (line) => {
      if (this.child !== child || this.stopping || !this.active) return;
      let reply;
      try { reply = JSON.parse(line); } catch { /* invalid reply below */ }
      if (reply?.id !== this.active.id) {
        void this.stop(errorWith('E_PREVIEW_WORKER', 'Invalid layout worker reply'));
      } else {
        this.finish(this.active, reply.result,
          reply.error && Object.assign(new Error(reply.error.message), reply.error));
      }
    });
    return child;
  }

  stop(error) {
    if (this.stopping) return this.stopping;
    if (!this.child) return this.exited;
    const child = this.child;
    const exited = this.exited;
    const request = this.active;
    clearTimeout(request?.timer);
    this.stopping = killWorker(child).then(async () => {
      await exited;
      if (request) this.finish(request, undefined, error);
    }).finally(() => {
      this.stopping = null;
      this.pump();
    });
    return this.stopping;
  }

  send(op, payload = {}, revision = payload.revision) {
    if (this.closed) return Promise.reject(errorWith('E_PREVIEW_CLOSED', 'Preview session is closed'));
    // The session itself keeps only one compile and the newest draft; limit
    // concurrent image consumers too, with a separate slot for that compile.
    if (op === 'page' && this.waiting.length >= 8) {
      return Promise.reject(errorWith('E_PREVIEW_BUSY', 'Too many requests to the layout worker'));
    }
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      const request = { id, op, payload, resolve, reject };
      request.timer = setTimeout(() => {
        const active = this.active === request;
        const error = Object.assign(errorWith('E_LAYOUT_TIMEOUT', `Preview ${op} exceeded ${this.timeoutMs} ms`), {
          details: { revision, operation: op, timeoutMs: this.timeoutMs, pid: active ? this.child?.pid : null },
        });
        if (active) {
          // Do not let cleanup/recovery race the still-running native code.
          void this.stop(error);
        } else {
          const index = this.waiting.indexOf(request);
          if (index !== -1) {
            this.waiting.splice(index, 1);
            reject(error);
          }
        }
      }, this.timeoutMs);
      if (op === 'layout') this.waiting.unshift(request);
      else this.waiting.push(request);
      this.pump();
    });
  }

  pump() {
    if (this.closed || this.stopping || this.active || !this.waiting.length) return;
    const request = this.active = this.waiting.shift();
    try {
      const child = this.child ?? this.launch();
      child.stdin.write(JSON.stringify({ id: request.id, op: request.op, ...request.payload }) + '\n', (error) => {
        if (error && this.child === child && this.active === request) {
          void this.stop(errorWith('E_PREVIEW_WORKER', error.message));
        }
      });
    } catch (error) {
      if (this.child) void this.stop(errorWith('E_PREVIEW_WORKER', error.message));
      else this.finish(request, undefined, errorWith('E_PREVIEW_WORKER', error.message));
    }
  }

  finish(request, value, error) {
    this.active = null;
    clearTimeout(request.timer);
    if (error) request.reject(error);
    else request.resolve(value);
    this.pump();
  }

  async close() {
    this.closed = true;
    const error = errorWith('E_PREVIEW_CLOSED', 'Preview session is closed');
    for (const request of this.waiting.splice(0)) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    if (!this.child) {
      await this.stopping;
      return;
    }
    const timer = setTimeout(() => { void this.stop(error); }, 300);
    try {
      this.child.stdin.end();
      await this.exited;
      await this.stopping;
    } finally {
      clearTimeout(timer);
    }
  }
}

// The comparison is repeated after every await that can outlive a submission.
// A backend may ignore cancellation and still complete out of order.
export class RevisionQueue {
  constructor(run, release, { debounce = 140, serial = false } = {}) {
    this.run = run;
    this.release = release;
    this.debounce = debounce;
    this.serial = serial;
    this.revision = 0;
    this.current = { revision: 0, status: 'idle', diagnostics: [] };
    this.active = new Set();
  }

  submit(input) {
    if (this.closed) throw errorWith('E_PREVIEW_CLOSED', 'Preview session is closed');
    this.abort?.abort();
    clearTimeout(this.timer);
    this.ready = null;
    const revision = ++this.revision;
    this.current = { revision, status: 'pending', diagnostics: [] };
    this.timer = setTimeout(() => {
      this.ready = { revision, input };
      this.startReady();
    }, this.debounce);
    return revision;
  }

  startReady() {
    if (this.closed || !this.ready || this.serial && this.active.size) return;
    const { revision, input } = this.ready;
    this.ready = null;
    this.abort = new AbortController();
    const running = this.execute(revision, input, this.abort.signal);
    this.active.add(running);
    void running.finally(() => {
      this.active.delete(running);
      this.startReady();
    });
  }

  async execute(revision, input, signal) {
    const isCurrent = () => !this.closed && revision === this.revision;
    this.current = { revision, status: 'running', diagnostics: [] };
    try {
      const value = await this.run(input, revision, signal);
      if (!isCurrent()) {
        if (value.artifact !== this.good?.artifact) await this.release(value.artifact);
        return;
      }
      const old = this.good;
      this.good = { ...value, revision };
      this.current = { revision, status: value.diagnostics.length ? 'warning' : 'success', diagnostics: value.diagnostics };
      if (old && old.artifact !== value.artifact) {
        try { await this.release(old.artifact); }
        catch (error) {
          // The new artifact is already accepted. A cleanup failure on the
          // previous revision must not invalidate or relabel its result.
          if (isCurrent()) this.current = { revision, status: 'warning', diagnostics: [
            ...value.diagnostics,
            { code: 'W_PREVIEW_CLEANUP', message: 'Cannot release the previous preview artifact',
              details: { revision: old.revision, cause: error.message } },
          ] };
        }
      }
    } catch (error) {
      if (isCurrent()) this.current = { revision, status: 'error', diagnostics: [
        { code: error.code || 'E_PREVIEW', message: error.message, details: error.details,
          ...(error.cleanupError && { cleanupError: error.cleanupError }) },
      ] };
    }
  }

  async close() {
    this.closed = true;
    clearTimeout(this.timer);
    this.ready = null;
    this.abort?.abort();
    await Promise.allSettled(this.active);
    if (this.good) await this.release(this.good.artifact);
    this.good = null;
  }
}

class LastValue {
  async get(key, load) {
    if (this.key === key) return { hit: true, value: this.value };
    const value = await load();
    this.key = key;
    this.value = value;
    return { hit: false, value };
  }
}

async function readTemplates(root) {
  const dir = await readdir(root, { withFileTypes: true });
  const files = dir.filter((item) => item.isFile() && item.name.endsWith('.at')).map((item) => item.name).sort();
  return Object.fromEntries(await Promise.all(files.map(async (name) => [name, await readFile(path.join(root, name), 'utf8')])));
}

async function fontInputs(extra) {
  const system = process.platform === 'win32'
    ? [path.join(process.env.WINDIR ?? 'C:/Windows', 'Fonts'), path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'Microsoft/Windows/Fonts')]
    : process.platform === 'darwin'
      ? ['/System/Library/Fonts', '/Library/Fonts', path.join(os.homedir(), 'Library/Fonts')]
      : ['/usr/share/fonts', '/usr/local/share/fonts', path.join(os.homedir(), '.local/share/fonts'), path.join(os.homedir(), '.fonts')];
  const explicit = [...new Set(extra.map((item) => path.resolve(item)))];
  const entries = [];
  const snapshots = [];
  async function collect(root, slot) {
    const custom = slot !== undefined;
    let files;
    try {
      const info = await lstat(root);
      files = info.isDirectory() ? await readdir(root, { recursive: true, withFileTypes: true }) : null;
    } catch (error) {
      if (error.code === 'ENOENT') {
        if (custom) entries.push({ path: root, missing: true });
        return;
      }
      throw error;
    }
    const names = files?.filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)) ?? [root];
    for (const file of names.filter((name) => /\.(?:ttf|ttc|otf|otc)$/i.test(name)).sort()) {
      if (custom) {
        const bytes = await readFile(file);
        entries.push({ path: file, sha256: digest(bytes) });
        snapshots.push({ slot, file, bytes });
      } else {
        const info = await stat(file);
        entries.push({ path: file, bytes: info.size, mtime: info.mtimeMs });
      }
    }
  }
  for (const dir of system) await collect(dir);
  for (const [slot, dir] of explicit.entries()) await collect(dir, slot);
  return { snapshots, entries, key: keyOf(entries), customKey: keyOf(entries.filter((item) => item.sha256)) };
}

async function imageInputs(pub, sourcePath) {
  const sourceDir = await realpath(path.dirname(sourcePath));
  const names = new Set(pub.content.filter((b) => b.kind === 'figure').map((b) => b.src));
  const assets = [];
  for (const name of names) {
    const pieces = name.split('/');
    if (pieces.some((piece) => !piece || piece === '.' || piece === '..' || /[\\:\u0000]/.test(piece))) {
      throw errorWith('E_RESOURCE_PATH', 'Image must be a relative path within the source directory: ' + name);
    }
    try {
      const filename = await realpath(path.join(sourceDir, ...pieces));
      const relative = path.relative(sourceDir, filename);
      if (relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) {
        throw errorWith('E_RESOURCE_PATH', 'Image is outside the source directory: ' + name);
      }
      const data = await readFile(filename);
      assets.push({ name, data, sha256: digest(data) });
    } catch (error) {
      if (error.code === 'ENOENT') throw errorWith('E_RESOURCE_MISSING', 'Image not found: ' + name);
      throw error;
    }
  }
  return assets;
}

function templateOrigin(file, text, needle) {
  const quoted = JSON.stringify(needle);
  let start = text.indexOf(quoted);
  const exact = start >= 0 && text.indexOf(quoted, start + quoted.length) === -1;
  if (exact) start = text.lastIndexOf('\n', start) + 1;
  else start = 0;
  const nextLine = exact ? text.indexOf('\n', start) : -1;
  const end = nextLine < 0 ? text.length : nextLine;
  return {
    kind: 'template', file, precision: exact ? 'line' : 'file', line: text.slice(0, start).split('\n').length,
    start: { utf16: start, utf8: Buffer.byteLength(text.slice(0, start)) },
    end: { utf16: end, utf8: Buffer.byteLength(text.slice(0, end)) },
  };
}

function makeMap(publication, doc, sourcePath, files, templateRoot, anchors, positions, pages) {
  const blocks = new Map(publication.content.map((b) => [b.occ, b]));
  const presentation = new Map(publication.presentation.map((p) => [p.occurrence_id, p]));
  const byKey = new Map(anchors.map((anchor) => [anchor.key, anchor]));
  const placements = new Map();
  return positions.map(({ key, at }) => {
    const count = placements.get(key) ?? 0;
    placements.set(key, count + 1);
    const anchor = byKey.get(key);
    const block = blocks.get(anchor?.occurrence);
    const page = pages[at.page - 1];
    const point = (value) => typeof value === 'string' && /^-?(?:\d+\.?\d*|\.\d+)pt$/.test(value) ? Number.parseFloat(value) : NaN;
    const x = point(at.x);
    const y = point(at.y);
    if (!block || !page || !Number.isFinite(x) || !Number.isFinite(y)) {
      throw errorWith('E_SOURCE_MAP', 'Invalid Typst position for anchor ' + key);
    }
    const range = doc.origins[block.source_index];
    if ((block.origin === 'source' || block.origin === 'template-reuse') &&
        (!range || doc.blocks[block.source_index].id !== block.id)) {
      throw errorWith('E_SOURCE_MAP', 'Publication did not preserve the input index for ' + block.occ);
    }
    const entry = presentation.get(block.occ);
    const module = publication.template + '.at';
    const origin = block.origin === 'template' || !range
      ? templateOrigin(path.join(templateRoot, module), files[module], block.id)
      : { kind: 'source', file: sourcePath, precision: 'block', ...range };
    return {
      key: count ? key + '-' + count : key, node: block.id, occurrence: block.occ, origin, typst: anchor.typst, page: at.page, x, y,
      ...(entry?.rule && { renderRule: templateOrigin(path.join(templateRoot, 'render.at'), files['render.at'], entry.rule) }),
    };
  });
}

export class PreviewSession {
  static async open(options) {
    const workerTimeoutMs = options.workerTimeoutMs ?? Number(process.env.PLAN086_PREVIEW_WORKER_TIMEOUT_MS ?? 30_000);
    if (!Number.isSafeInteger(workerTimeoutMs) || workerTimeoutMs < 1 || workerTimeoutMs > 2_147_483_647) {
      throw errorWith('E_LAYOUT_BUDGET', 'Preview worker timeout must be a positive integer in milliseconds');
    }
    const root = await mkdtemp(path.join(options.scratch ?? os.tmpdir(), 'autodown-preview-'));
    try { return new PreviewSession(root, { ...options, workerTimeoutMs }); }
    catch (error) {
      await rm(root, { recursive: true, force: true });
      throw error;
    }
  }

  constructor(root, options) {
    this.root = root;
    this.sourcePath = path.resolve(options.source);
    this.layoutPath = options.layout === undefined ? null : path.resolve(options.layout);
    this.templateRoot = options.templates ?? templates;
    this.fontPaths = options.fontPaths ?? [];
    this.autoEngine = options.autoEngine ?? 'legacy';
    this.styles = options.styles;
    this.parser = new LastValue();
    this.auto = new LastValue();
    this.autoTool = new LastValue();
    this.fontSnapshots = new Map();
    this.emitter = new LastValue();
    this.worker = new LayoutWorker(root, options.python ?? process.env.PLAN085_PYTHON ?? 'python',
      options.workerProgram ?? layoutProgram, options.workerTimeoutMs);
    this.queue = new RevisionQueue((input, revision, signal) => this.compile(input, revision, signal),
      (revision) => this.release(revision), { ...options, serial: true });
  }

  artifactPath(revision, file) {
    return path.join(this.root, 'revisions', String(revision), ...(file ? [file] : []));
  }

  async release(revision) {
    await rm(this.artifactPath(revision), { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  }

  async readLayout(source) {
    if (!this.layoutPath) return null;
    try { return { file: this.layoutPath, source: source ?? await readFile(this.layoutPath, 'utf8') }; }
    catch (error) {
      throw Object.assign(errorWith('E_LAYOUT_SOURCE', `Cannot read layout source: ${this.layoutPath}`), {
        details: { file: this.layoutPath, cause: String(error.message) },
      });
    }
  }

  async initial() {
    return {
      source: await readFile(this.sourcePath, 'utf8'),
      filename: path.basename(this.sourcePath),
      templates: (await readTemplates(this.templateRoot)),
      templateNames,
      fontPaths: this.fontPaths,
      engine: this.autoEngine,
      ...(this.layoutPath && { layout: await this.readLayout() }),
    };
  }

  submit(input) {
    if (typeof input?.source !== 'string' || !templateNames.includes(input?.template) ||
        input.templateText !== undefined && typeof input.templateText !== 'string') {
      throw errorWith('E_PREVIEW_INPUT', 'Expected source text and a supported template');
    }
    if (input.layoutText !== undefined && (!this.layoutPath || typeof input.layoutText !== 'string')) {
      throw errorWith('E_PREVIEW_INPUT', 'Expected layout text for the configured layout file');
    }
    const allowed = ['fontSize', 'columns', 'paper', 'margin', 'headerText', 'colorMode'];
    if (input.params?.colorMode && !['color', 'mono'].includes(input.params.colorMode)) {
      throw errorWith('E_PREVIEW_INPUT', 'Unknown colorMode');
    }
    const params = {};
    for (const field of allowed) {
      const value = input.params?.[field];
      if (typeof value === 'string' && value !== '') {
        if (/[\r\n\0]/.test(value)) throw errorWith('E_PREVIEW_INPUT', 'Parameter must be on one line: ' + field);
        params[field] = value;
      }
    }
    const filename = input.filename ?? path.basename(this.sourcePath);
    if (typeof filename !== 'string' || !filename.endsWith('.ad') || /[\\/:*\u0000-\u001f]/.test(filename)) {
      throw errorWith('E_PREVIEW_INPUT', 'Expected an AutoDown filename');
    }
    this.input = { source: input.source, filename, template: input.template, templateText: input.templateText,
      layoutText: input.layoutText, params };
    return this.queue.submit(this.input);
  }

  async compile(input, revision, signal) {
    const timings = {};
    const total = performance.now();
    let start = total;
    signal.throwIfAborted();
    const sourcePath = path.join(path.dirname(this.sourcePath), input.filename);
    const sourceHash = digest(input.source);
    const parsed = await this.parser.get(keyOf([sourcePath, sourceHash]), () =>
      parseSourceText(sourcePath, input.source, { locate: true }));
    timings.parse = { ms: elapsed(start), hit: parsed.hit };
    start = performance.now();

    const files = await readTemplates(this.templateRoot);
    if (input.templateText !== undefined) files[input.template + '.at'] = input.templateText;
    const templateHash = keyOf(files);
    const styles = this.styles ? JSON.parse(await readFile(this.styles, 'utf8')) : null;
    const inputs = publicationInputs(parsed.value, { ...input.params, template: input.template }, styles);
    const layoutInput = await this.readLayout(input.layoutText);
    const layoutIdentity = layoutInput ? {
      file: layoutInput.file,
      sourceHash: digest(layoutInput.source),
      checker: await layoutCheckerFingerprint(),
    } : null;
    const autoBin = process.env.PLAN082_AUTO || 'auto';
    const tool = await this.autoTool.get(autoBin, async () => {
      try {
        const { stdout } = await runFile(autoBin, ['--version'], {
          windowsHide: true, signal, timeout: 10_000, killSignal: 'SIGKILL',
        });
        return stdout.trim();
      } catch (error) {
        throw errorWith('E_AUTO_PREPARE', 'Cannot start Auto: ' + error.message);
      }
    });
    const entry = publicationEntry(path.join(this.root, 'templates'), this.autoEngine);
    const useStdin = this.autoEngine === 'ace';
    const autoKey = keyOf([path.basename(entry), templateHash, inputs, this.autoEngine, tool.value, ...(layoutIdentity ? [layoutIdentity] : [])]);
    timings.inputs = { ms: elapsed(start) };
    start = performance.now();
    signal.throwIfAborted();
    const evaluated = await this.auto.get(autoKey, async () => {
      const directory = path.join(this.root, 'templates');
      await rm(directory, { recursive: true, force: true });
      await mkdir(directory, { recursive: true });
      await Promise.all(Object.entries(files).map(([name, body]) => writeFile(path.join(directory, name), body)));
      return evaluatePublication(entry, directory, inputs, this.autoEngine, {
        signal, stdin: useStdin, sourceOrigins: true, ...(layoutInput && { layout: { ...layoutInput, checker: layoutIdentity.checker } }),
      });
    });
    timings.auto = { ms: elapsed(start), hit: evaluated.hit };
    const { publication, layoutChecker } = evaluated.value;
    if (layoutIdentity && layoutChecker !== layoutIdentity.checker) {
      throw errorWith('E_LAYOUT_CHECKER', 'Layout checker identity changed during evaluation');
    }

    start = performance.now();
    const [fonts, assets] = await Promise.all([fontInputs(this.fontPaths), imageInputs(publication, sourcePath)]);
    const images = assets.map(({ name, sha256, data }) => ({ name, sha256, bytes: data.length }));
    timings.resources = { ms: elapsed(start) };
    const manifest = { sourceHash, templateHash, autoEngine: this.autoEngine, autoVersion: tool.value, template: input.template,
      params: input.params, styles: digest(inputs.stylesWire), images, fonts: fonts.entries,
      requestedFonts: [...new Set([...publication.page.font_family, ...publication.computed.flatMap((item) => item.text.font ?? [])])],
      ...(layoutIdentity && { layout: layoutIdentity }) };

    start = performance.now();
    const colorMode = input.params.colorMode ?? 'color';
    const typst = await this.emitter.get(keyOf([publication, layoutIdentity, colorMode]),
      () => emitTypst(publication, { preview: true, colorMode }));
    timings.emit = { ms: elapsed(start), hit: typst.hit };
    const emitted = typst.value;
    const layoutKey = keyOf([emitted.typ, fonts.key, images, ...(layoutIdentity ? [layoutIdentity] : [])]);
    signal.throwIfAborted();
    start = performance.now();
    const prior = this.queue.good;
    const reuse = prior?.layoutKey === layoutKey;
    const artifact = reuse ? prior.artifact : revision;
    let layout = prior?.layout;
    try {
      if (!reuse) {
        const imageRoot = path.join(this.root, 'images');
        await rm(imageRoot, { recursive: true, force: true });
        for (const { name, data } of assets) {
          const location = path.join(imageRoot, name);
          await mkdir(path.dirname(location), { recursive: true });
          await writeFile(location, data);
        }
        await writeFile(path.join(this.root, 'publication.typ'), emitted.typ);
        const fontPaths = await this.snapshotFonts(fonts);
        signal.throwIfAborted();
        layout = await this.worker.send('layout', {
          revision, fontPaths, fontKey: fonts.key, requestedFonts: manifest.requestedFonts, hasDeferred: Boolean(emitted.hasDeferred),
        });
      }
      signal.throwIfAborted();
      const { warnings, nonconvergence } = typstDiagnostics(layout.warnings);
      if (nonconvergence) throw layoutNonconvergence({ revision, warnings });
      const layoutEvidence = emitted.hasDeferred ? readDeferredEvidence(layout.deferred) : undefined;
      timings.layout = { ms: elapsed(start), hit: reuse, ...(reuse ? {} : layout.timings) };
      const origins = makeMap(publication, parsed.value, sourcePath, files, this.templateRoot,
        emitted.previewAnchors, layout.positions, layout.pages);
      const diagnostics = [
        ...parsed.value.diagnostics,
        ...emitted.backendDiags,
        ...warnings.map((details) => ({ code: 'W_TYPST', message: details.message, details })),
        ...layout.missingFonts.map((font) => ({ code: 'W_FONT_MISSING', message: 'Requested font is unavailable: ' + font })),
      ];
      timings.total = elapsed(total);
      Object.assign(manifest, { fontsUsed: layout.fonts, config: emitted.config, tool: layout.tool });
      return {
        artifact, layout, layoutKey, diagnostics,
        snapshot: {
          source: input.source, filename: input.filename, template: input.template, templateText: files[input.template + '.at'],
          ...(layoutInput && { layoutFile: layoutInput.file, layoutText: layoutInput.source }),
        },
        data: {
          pages: layout.pages, origins, manifest, manifestHash: keyOf(manifest), pdfHash: layout.sha256,
          styles: buildStyleInspect(publication, emitted.backendDiags), timings,
          ...(layoutEvidence !== undefined && { layoutEvidence }),
        },
      };
    } catch (error) {
      if (!reuse) await this.release(artifact).catch((failure) => { error.cleanupError = failure.message; });
      throw error;
    }
  }

  async snapshotFonts(fonts) {
    if (this.fontSnapshots.has(fonts.customKey)) return this.fontSnapshots.get(fonts.customKey);
    const directories = new Map();
    for (const [index, { slot, file, bytes }] of fonts.snapshots.entries()) {
      const directory = path.join(this.root, 'fonts', fonts.customKey, String(slot));
      if (!directories.has(slot)) {
        await mkdir(directory, { recursive: true });
        directories.set(slot, directory);
      }
      await writeFile(path.join(directory, index + '-' + path.basename(file)), bytes);
    }
    const snapshot = [...directories.values()];
    this.fontSnapshots.set(fonts.customKey, snapshot);
    return snapshot;
  }

  state() {
    const { current, good } = this.queue;
    return { ...current, display: good ? { revision: good.revision, ...good.data } : null };
  }

  display(revision) {
    const good = this.queue.good;
    if (good?.revision !== revision) throw errorWith('E_PREVIEW_STALE', 'The requested preview is no longer displayed');
    return good;
  }

  async page(revision, number, etag) {
    const good = this.display(revision);
    if (!Number.isInteger(number) || number < 1 || number > good.data.pages.length) {
      throw errorWith('E_PREVIEW_PAGE', 'Page does not exist');
    }
    const { sha256 } = await this.worker.send('page', { revision: good.artifact, number }, revision).catch((error) => {
      this.display(revision);
      throw error;
    });
    this.display(revision);
    const tag = '"' + sha256 + '"';
    const png = tag === etag ? null : await readFile(this.artifactPath(good.artifact, `page-${number}.png`));
    this.display(revision);
    return { tag, png };
  }

  async export(revision) {
    const good = this.display(revision);
    const exportable = () => this.queue.current.revision === revision &&
      ['success', 'warning'].includes(this.queue.current.status);
    if (!exportable()) {
      throw errorWith('E_EXPORT_REVISION', 'Export requires the current revision to finish successfully');
    }
    const pdf = await readFile(this.artifactPath(good.artifact, 'publication.pdf'));
    if (!exportable()) throw errorWith('E_EXPORT_REVISION', 'The current revision changed');
    return { pdf, manifestHash: good.data.manifestHash, hash: good.data.pdfHash };
  }

  async close() {
    await Promise.all([this.queue.close(), this.worker.close()]);
    await rm(this.root, { recursive: true, force: true });
  }
}
