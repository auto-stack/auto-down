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
import { evaluatePublication, publicationInputs } from './evaluate-publication.mjs';

const templates = fileURLToPath(new URL('../templates/', import.meta.url));
const runFile = promisify(execFile);
const layoutProgram = fileURLToPath(new URL('preview-layout.py', import.meta.url));
export const templateNames = ['academic', 'office_book', 'press_book', 'news', 'lecture'];

const digest = (data) => createHash('sha256').update(data).digest('hex');
const keyOf = (data) => digest(JSON.stringify(data));
const elapsed = (start) => Math.round((performance.now() - start) * 100) / 100;
const errorWith = (code, message) => Object.assign(new Error(message), { code });

class LayoutWorker {
  constructor(root, python) {
    this.child = spawn(python, ['-u', layoutProgram, root], { windowsHide: true, stdio: 'pipe' });
    this.child.stdin.on('error', () => {});
    let stderr = '';
    this.child.stderr.setEncoding('utf8').on('data', (text) => { stderr = (stderr + text).slice(-4000); });
    this.pending = new Map();
    this.id = 0;
    this.exited = new Promise((resolve) => this.child.once('close', resolve));
    const stop = (error) => {
      this.error = errorWith('E_PREVIEW_WORKER', error.message);
      for (const { reject } of this.pending.values()) reject(this.error);
      this.pending.clear();
    };
    this.child.once('error', stop);
    this.child.once('close', (code) => stop(new Error(stderr.trim() || 'Layout worker closed (' + code + ')')));
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      let reply;
      try { reply = JSON.parse(line); }
      catch (error) { stop(error); this.child.kill(); return; }
      const pending = this.pending.get(reply.id);
      if (!pending) return;
      this.pending.delete(reply.id);
      if (reply.error) pending.reject(Object.assign(new Error(reply.error.message), reply.error));
      else pending.resolve(reply.result);
    });
  }

  send(op, payload = {}) {
    if (this.error) return Promise.reject(this.error);
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.stdin.write(JSON.stringify({ id, op, ...payload }) + '\n', (error) => {
        if (error && this.pending.delete(id)) reject(error);
      });
    });
  }

  async close() {
    const timer = setTimeout(() => this.child.kill(), 3000);
    try {
      await this.send('close').catch(() => {});
      this.child.stdin.end();
      await this.exited;
    } finally {
      clearTimeout(timer);
    }
  }
}

// The comparison is repeated after every await that can outlive a submission.
// A backend may ignore cancellation and still complete out of order.
export class RevisionQueue {
  constructor(run, release, { debounce = 140 } = {}) {
    this.run = run;
    this.release = release;
    this.debounce = debounce;
    this.revision = 0;
    this.current = { revision: 0, status: 'idle', diagnostics: [] };
    this.active = new Set();
  }

  submit(input) {
    if (this.closed) throw errorWith('E_PREVIEW_CLOSED', 'Preview session is closed');
    this.abort?.abort();
    clearTimeout(this.timer);
    const revision = ++this.revision;
    this.current = { revision, status: 'pending', diagnostics: [] };
    this.timer = setTimeout(() => {
      if (this.closed) return;
      this.abort = new AbortController();
      const running = this.execute(revision, input, this.abort.signal);
      this.active.add(running);
      void running.finally(() => this.active.delete(running));
    }, this.debounce);
    return revision;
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
      if (old && old.artifact !== value.artifact) await this.release(old.artifact);
    } catch (error) {
      if (isCurrent()) this.current = { revision, status: 'error', diagnostics: [
        { code: error.code || 'E_PREVIEW', message: error.message, details: error.details },
      ] };
    }
  }

  async close() {
    this.closed = true;
    clearTimeout(this.timer);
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
    const root = await mkdtemp(path.join(options.scratch ?? os.tmpdir(), 'autodown-preview-'));
    return new PreviewSession(root, options);
  }

  constructor(root, options) {
    this.root = root;
    this.sourcePath = path.resolve(options.source);
    this.templateRoot = options.templates ?? templates;
    this.fontPaths = options.fontPaths ?? [];
    this.autoEngine = options.autoEngine ?? 'legacy';
    this.styles = options.styles;
    this.parser = new LastValue();
    this.auto = new LastValue();
    this.autoTool = new LastValue();
    this.fontSnapshots = new Map();
    this.emitter = new LastValue();
    this.worker = new LayoutWorker(root, options.python ?? process.env.PLAN085_PYTHON ?? 'python');
    this.tail = Promise.resolve();
    this.queue = new RevisionQueue(async (input, revision, signal) => {
      const operation = this.tail.then(() => this.compile(input, revision, signal));
      this.tail = operation.catch(() => {});
      return operation;
    }, (artifact) => this.worker.send('release', { revision: artifact }).catch(() => {}), options);
  }

  async initial() {
    return {
      source: await readFile(this.sourcePath, 'utf8'),
      filename: path.basename(this.sourcePath),
      templates: (await readTemplates(this.templateRoot)),
      templateNames,
      fontPaths: this.fontPaths,
      engine: this.autoEngine,
    };
  }

  submit(input) {
    if (typeof input?.source !== 'string' || !templateNames.includes(input?.template) ||
        input.templateText !== undefined && typeof input.templateText !== 'string') {
      throw errorWith('E_PREVIEW_INPUT', 'Expected source text and a supported template');
    }
    const allowed = ['fontSize', 'columns', 'paper', 'margin', 'headerText'];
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
    this.input = { source: input.source, filename, template: input.template, templateText: input.templateText, params };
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
    const autoBin = process.env.PLAN082_AUTO || 'auto';
    const tool = await this.autoTool.get(autoBin, async () => {
      try {
        const { stdout } = await runFile(autoBin, ['--version'], { windowsHide: true });
        return stdout.trim();
      } catch (error) {
        throw errorWith('E_AUTO_PREPARE', 'Cannot start Auto: ' + error.message);
      }
    });
    const autoKey = keyOf([templateHash, inputs, this.autoEngine, tool.value]);
    timings.inputs = { ms: elapsed(start) };
    start = performance.now();
    signal.throwIfAborted();
    const evaluated = await this.auto.get(autoKey, async () => {
      const directory = path.join(this.root, 'templates');
      await rm(directory, { recursive: true, force: true });
      await mkdir(directory, { recursive: true });
      await Promise.all(Object.entries(files).map(([name, body]) => writeFile(path.join(directory, name), body)));
      return evaluatePublication(path.join(directory, 'main.at'), directory, inputs, this.autoEngine, { signal, sourceOrigins: true });
    });
    timings.auto = { ms: elapsed(start), hit: evaluated.hit };
    const { publication } = evaluated.value;

    start = performance.now();
    const [fonts, assets] = await Promise.all([fontInputs(this.fontPaths), imageInputs(publication, sourcePath)]);
    const images = assets.map(({ name, sha256, data }) => ({ name, sha256, bytes: data.length }));
    timings.resources = { ms: elapsed(start) };
    const manifest = { sourceHash, templateHash, autoEngine: this.autoEngine, autoVersion: tool.value, template: input.template,
      params: input.params, styles: digest(inputs.stylesWire), images, fonts: fonts.entries,
      requestedFonts: [...new Set([...publication.page.font_family, ...publication.computed.flatMap((item) => item.text.font ?? [])])] };

    start = performance.now();
    const typst = await this.emitter.get(keyOf(publication), () => emitTypst(publication, { preview: true }));
    timings.emit = { ms: elapsed(start), hit: typst.hit };
    const emitted = typst.value;
    const layoutKey = keyOf([emitted.typ, fonts.key, images]);
    signal.throwIfAborted();
    start = performance.now();
    const prior = this.queue.good;
    const reuse = prior?.layoutKey === layoutKey;
    const artifact = reuse ? prior.artifact : revision;
    let layout = prior?.layout;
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
        revision, fontPaths, fontKey: fonts.key, requestedFonts: manifest.requestedFonts,
      });
    }

    try {
      signal.throwIfAborted();
      timings.layout = { ms: elapsed(start), hit: reuse, ...(reuse ? {} : layout.timings) };
      const origins = makeMap(publication, parsed.value, sourcePath, files, this.templateRoot,
        emitted.previewAnchors, layout.positions, layout.pages);
      const diagnostics = [
        ...parsed.value.diagnostics,
        ...emitted.backendDiags,
        ...layout.warnings.map((message) => ({ code: 'W_TYPST', message })),
        ...layout.missingFonts.map((font) => ({ code: 'W_FONT_MISSING', message: 'Requested font is unavailable: ' + font })),
      ];
      timings.total = elapsed(total);
      Object.assign(manifest, { fontsUsed: layout.fonts, config: emitted.config, tool: layout.tool });
      return {
        artifact, layout, layoutKey, diagnostics,
        snapshot: { source: input.source, filename: input.filename, template: input.template, templateText: files[input.template + '.at'] },
        data: {
          pages: layout.pages, origins, manifest, manifestHash: keyOf(manifest), pdfHash: layout.sha256,
          styles: buildStyleInspect(publication, emitted.backendDiags), timings,
        },
      };
    } catch (error) {
      if (!reuse) await this.worker.send('release', { revision }).catch(() => {});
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
    const { sha256 } = await this.worker.send('page', { revision: good.artifact, number });
    this.display(revision);
    const tag = '"' + sha256 + '"';
    const png = tag === etag ? null : await readFile(path.join(this.root, good.artifact + '-' + number + '.png'));
    this.display(revision);
    return { tag, png };
  }

  async export(revision) {
    const good = this.display(revision);
    if (this.queue.current.revision !== revision) {
      throw errorWith('E_EXPORT_REVISION', 'Export requires the current revision to finish successfully');
    }
    const pdf = await readFile(path.join(this.root, good.artifact + '.pdf'));
    if (this.queue.current.revision !== revision) throw errorWith('E_EXPORT_REVISION', 'The current revision changed');
    return { pdf, manifestHash: good.data.manifestHash, hash: good.data.pdfHash };
  }

  async close() {
    await Promise.all([this.queue.close(), this.worker.close()]);
    await rm(this.root, { recursive: true, force: true });
  }
}
