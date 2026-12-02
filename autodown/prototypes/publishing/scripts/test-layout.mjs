#!/usr/bin/env node
// Run exactly one independently bounded acceptance case against prepared tools.
import { execFile, spawn } from 'node:child_process';
import { mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { computeStamp, pkgRoot } from '../../../packages/engine/scripts/dist-stamp-lib.mjs';
import { CASES, PROTOTYPE } from './layout-086-cases.mjs';
import { assertPreparedChecker } from './layout-checker-preparation.mjs';

const entered = 0; // performance.now() is relative to Node process start
const HARD_MS = 10_000;
const WORK_MS = 8_500; // reserve 1.5s for reaping children and removing scratch
const exec = promisify(execFile);
const WORKER = fileURLToPath(new URL('./layout-086-cases.mjs', import.meta.url));
const required = ['PLAN086_LAYOUT_CHECKER', 'PLAN082_TYPST', 'PLAN085_PYTHON', 'PLAN086_SCRATCH'];
const repo = fileURLToPath(new URL('../../../../', import.meta.url));

async function preparedEnv() {
  // Preview launches a detached native worker on POSIX. A kill of only the case
  // process group cannot reap it, so do not advertise this Windows runner there.
  if (process.platform !== 'win32') throw new Error('the bounded acceptance runner requires Windows taskkill /T');
  const paths = {};
  for (const key of required) {
    const value = process.env[key];
    if (!value || !path.isAbsolute(value)) throw new Error(`${key} must name an explicit absolute path`);
    const canonical = await realpath(value).catch(() => null);
    const expected = key === 'PLAN086_SCRATCH' ? 'isDirectory' : 'isFile';
    if (!canonical || !(await stat(canonical))[expected]()) throw new Error(`${key} is not prepared: ${value}`);
    paths[key] = canonical;
  }
  const relative = path.relative(await realpath(repo), paths.PLAN086_SCRATCH);
  if (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) {
    throw new Error('PLAN086_SCRATCH must be outside the worktree');
  }
  const stamp = await readFile(path.join(pkgRoot, 'dist', '.dist-stamp'), 'utf8').catch(() => '');
  if (!stamp || stamp.trim() !== await computeStamp()) {
    throw new Error('engine parser missing or stale; prepare it with pnpm --filter @autodown/engine build');
  }
  assertPreparedChecker(paths.PLAN086_LAYOUT_CHECKER);
  return paths;
}

function runCase(name, scratch, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [WORKER, name, scratch], {
      cwd: PROTOTYPE, env, stdio: 'inherit', windowsHide: true,
    });
    let timedOut = false;
    let reap = Promise.resolve();
    let reapError;
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid === undefined) return;
      const taskkill = path.join(process.env.SystemRoot ?? 'C:/Windows', 'System32', 'taskkill.exe');
      reap = exec(taskkill, ['/pid', String(child.pid), '/T', '/F'], {
        windowsHide: true, timeout: 750, killSignal: 'SIGKILL',
      }).catch((error) => {
        reapError = error;
        child.kill('SIGKILL');
      });
    }, Math.max(1, WORK_MS - (performance.now() - entered)));
    child.once('error', (error) => { clearTimeout(timer); reject(error); });
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      void reap.then(() => {
        if (timedOut) reject(new Error(`case exceeded ${WORK_MS} ms work budget; ` +
          (reapError ? 'could not verify process-tree termination: ' + reapError.message : 'terminated its process tree')));
        else if (code === 0) resolve();
        else reject(new Error(`case worker failed (exit ${code}, signal ${signal})`));
      });
    });
  });
}

async function main() {
  const [name, ...extra] = process.argv.slice(2);
  if (name === '--list' && extra.length === 0) {
    for (const [id, { description }] of Object.entries(CASES)) console.log(`${id}  ${description}`);
    return;
  }
  if (!Object.hasOwn(CASES, name) || extra.length) {
    process.exitCode = 2;
    console.error('Usage: node scripts/test-layout.mjs <one case ID>  (use --list to see case IDs)');
    return;
  }

  let scratch;
  let setupMs = null;
  let caseMs = null;
  let cleanupMs = null;
  let failure;
  try {
    let paths;
    try { paths = await preparedEnv(); }
    catch (error) { throw new Error(`E_PLAN086_PREPARE: ${error.message}`); }
    scratch = await mkdtemp(path.join(paths.PLAN086_SCRATCH, `layout-${name}-`));
    setupMs = performance.now() - entered;
    const started = performance.now();
    try { await runCase(name, scratch, { ...process.env, ...paths }); }
    finally { caseMs = performance.now() - started; }
  } catch (error) {
    failure = error;
  } finally {
    const started = performance.now();
    try { if (scratch) await rm(scratch, { recursive: true, force: true, maxRetries: 2, retryDelay: 50 }); }
    catch (error) { failure ??= error; }
    cleanupMs = performance.now() - started;
  }
  const totalMs = performance.now() - entered;
  if (totalMs > HARD_MS) failure ??= new Error(`wall time exceeded ${HARD_MS} ms`);
  if (failure) {
    process.exitCode = 1;
    console.error(`${name}: ${failure.message}`);
  }
  const ms = (value) => value === null ? null : Number(value.toFixed(3));
  console.log(JSON.stringify({ case: name, ok: !failure, setupMs: ms(setupMs), caseMs: ms(caseMs),
    cleanupMs: ms(cleanupMs), totalMs: ms(totalMs) }));
}

await main();
