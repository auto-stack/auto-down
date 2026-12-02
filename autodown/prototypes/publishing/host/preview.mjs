#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PreviewSession } from './preview-session.mjs';

const staticFiles = new Map([
  ['', ['index.html', 'text/html; charset=utf-8']],
  ['preview.css', ['preview.css', 'text/css; charset=utf-8']],
  ['preview.js', ['preview.js', 'text/javascript; charset=utf-8']],
]);

function json(response, data, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify(data));
}

async function requestBody(request) {
  const parts = [];
  let bytes = 0;
  for await (const part of request) {
    bytes += part.length;
    if (bytes > 4 * 1024 * 1024) throw Object.assign(new Error('Request is larger than 4 MiB'), { code: 'E_PREVIEW_INPUT' });
    parts.push(part);
  }
  try { return JSON.parse(Buffer.concat(parts).toString('utf8')); }
  catch { throw Object.assign(new Error('Request must contain JSON'), { code: 'E_PREVIEW_INPUT' }); }
}

export async function startPreview(options) {
  const token = randomBytes(24).toString('hex');
  const prefix = '/' + token + '/';
  const sessions = new Map();
  let host;
  let closing = false;
  let opening = 0;
  const closeSession = async (id) => {
    const entry = sessions.get(id);
    if (!entry) return;
    sessions.delete(id);
    await entry.preview.close();
  };
  const lease = setInterval(() => {
    for (const [id, entry] of sessions) {
      if (Date.now() - entry.seen > 5 * 60 * 1000) void closeSession(id).catch(console.error);
    }
  }, 30_000).unref();

  const server = createServer(async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'");
    let url;
    try { url = new URL(request.url, 'http://127.0.0.1'); }
    catch { return json(response, { error: 'Invalid request URL' }, 400); }
    if (closing || !host || request.headers.host !== host || !url.pathname.startsWith(prefix) ||
        request.headers.origin && request.headers.origin !== 'http://' + host) {
      return json(response, { error: 'Not found' }, 404);
    }
    const route = url.pathname.slice(prefix.length);
    const method = request.method;
    try {
      if (method === 'GET' && staticFiles.has(route)) {
        const [file, type] = staticFiles.get(route);
        response.writeHead(200, { 'Content-Type': type }).end(await readFile(new URL('../preview/' + file, import.meta.url)));
        return;
      }
      if (method === 'POST' && route === 'session') {
        if (sessions.size + opening >= 4) return json(response, { error: 'Close an existing preview tab before reopening' }, 409);
        opening++;
        let preview;
        try {
          preview = await PreviewSession.open(options);
          const initial = await preview.initial();
          if (closing) throw new Error('Preview server is closing');
          const id = randomBytes(12).toString('hex');
          sessions.set(id, { preview, seen: Date.now(), sequence: 0 });
          return json(response, { id, ...initial });
        } catch (error) {
          await preview?.close();
          throw error;
        } finally {
          opening--;
        }
      }
      const [id, action, number, extra] = route.split('/');
      const entry = sessions.get(id);
      if (!entry || extra) return json(response, { error: 'Preview session is closed' }, 404);
      entry.seen = Date.now();
      const { preview } = entry;
      const revision = Number(url.searchParams.get('revision'));
      if (method === 'GET' && action === 'state') {
        const state = preview.state();
        if (state.display?.revision === Number(url.searchParams.get('display'))) state.display = undefined;
        return json(response, { ...state, sequence: entry.sequence });
      }
      if (method === 'POST' && action === 'edit') {
        const input = await requestBody(request);
        if (!Number.isSafeInteger(input.sequence) || input.sequence <= entry.sequence) {
          return json(response, { error: 'Edit is older than the active input' }, 409);
        }
        const revision = preview.submit(input);
        entry.sequence = input.sequence;
        return json(response, { revision });
      }
      if (method === 'POST' && action === 'close') {
        await closeSession(id);
        return json(response, { closed: true });
      }
      if (method === 'GET' && action === 'page') {
        const result = await preview.page(revision, Number(number), request.headers['if-none-match']);
        return response.writeHead(result.png ? 200 : 304, { 'Content-Type': 'image/png', ETag: result.tag }).end(result.png ?? undefined);
      }
      if (method === 'GET' && action === 'snapshot') return json(response, preview.display(revision).snapshot);
      if (method === 'GET' && action === 'export') {
        const result = await preview.export(revision);
        return response.writeHead(200, {
          'Content-Type': 'application/pdf',
          'Content-Disposition': 'attachment; filename="publication-r' + revision + '.pdf"',
          'X-Publication-Revision': String(revision), 'X-Manifest-SHA256': result.manifestHash,
          'X-PDF-SHA256': result.hash,
        }).end(result.pdf);
      }
      return json(response, { error: 'Not found' }, 404);
    } catch (error) {
      const code = error.code ?? 'E_PREVIEW';
      const status = code === 'E_PREVIEW_INPUT' ? 400 : /^E_(PREVIEW_STALE|EXPORT_REVISION)$/.test(code) ? 409 : 500;
      if (!response.headersSent) json(response, { code, error: error.message }, status);
      else response.destroy(error);
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', resolve);
  });
  host = '127.0.0.1:' + server.address().port;
  return {
    url: 'http://' + host + prefix,
    async close() {
      closing = true;
      clearInterval(lease);
      await Promise.all([
        new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve())),
        ...[...sessions.keys()].map(closeSession),
      ]);
    },
  };
}

async function main() {
  const { values } = parseArgs({ options: {
    source: { type: 'string' }, layout: { type: 'string' }, 'font-path': { type: 'string', multiple: true }, 'doc-styles': { type: 'string' },
    templates: { type: 'string' }, python: { type: 'string' }, 'auto-engine': { type: 'string', default: 'legacy' },
  } });
  if (!values.source || !['legacy', 'ace'].includes(values['auto-engine'])) {
    throw new Error('Usage: node host/preview.mjs --source path/to/document.ad [--layout path/to/layout.at] [--font-path path] [--auto-engine legacy|ace]');
  }
  const server = await startPreview({
    source: values.source, layout: values.layout, fontPaths: values['font-path'], styles: values['doc-styles'],
    templates: values.templates && path.resolve(values.templates), python: values.python, autoEngine: values['auto-engine'],
    scratch: process.env.PLAN085_SCRATCH,
  });
  console.log('AutoDown preview: ' + server.url);
  process.once('SIGINT', () => { void server.close().catch(console.error); });
  process.once('SIGTERM', () => { void server.close().catch(console.error); });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(error.message); process.exitCode = 1; });
}
