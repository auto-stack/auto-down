// PLAN-082 — Typst CLI 定位 / 版本 / 编译 / 查询（固定版本由 scripts/fetch-typst.mjs 准备）
//
// 查找顺序：$PLAN082_TYPST → <prototype>/tools/typst-<pinned>/typst.exe → PATH 中的 typst → typst.exe
// 找不到时返回 E_TYPST_NOT_FOUND（含准备命令），不把“只生成 .typ”当成 PDF 闭环成功。

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

export const PINNED_TYPST_VERSION = '0.15.1';

export function prototypeRoot(hostDir) {
  return path.resolve(hostDir, '..');
}

export function locateTypst(protoRoot) {
  const candidates = [];
  if (process.env.PLAN082_TYPST) candidates.push(process.env.PLAN082_TYPST);
  const bin = process.platform === 'win32' ? 'typst.exe' : 'typst';
  candidates.push(path.join(protoRoot, 'tools', `typst-${PINNED_TYPST_VERSION}`, bin));
  candidates.push(bin);
  for (const candidate of candidates) {
    if (candidate === bin || existsSync(candidate)) return candidate;
  }
  return null;
}

function runTypst(bin, args, { timeoutMs = Number(process.env.PLAN086_TYPST_TIMEOUT_MS ?? 30_000) } = {}) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    throw Object.assign(new Error('Typst timeout must be a positive integer in milliseconds'), {
      code: 'E_LAYOUT_BUDGET',
    });
  }
  const started = Date.now();
  const result = spawnSync(bin, args, {
    encoding: 'utf8', windowsHide: true,
    maxBuffer: 32 * 1024 * 1024,
    timeout: timeoutMs, killSignal: 'SIGKILL',
  });
  return {
    code: result.status ?? -1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    ms: Date.now() - started,
    error: result.error ? String(result.error.message ?? result.error) : null,
    errorCode: result.error?.code ?? null,
    timedOut: result.error?.code === 'ETIMEDOUT',
    signal: result.signal,
    timeoutMs,
  };
}

export function typstVersion(bin, options) {
  const result = runTypst(bin, ['--version'], options);
  if (result.code !== 0) {
    throw Object.assign(new Error(`typst --version failed: ${result.stderr || result.error}`), {
      code: result.timedOut ? 'E_LAYOUT_TIMEOUT' : 'E_TYPST_NOT_FOUND', details: result,
    });
  }
  return result.stdout.trim();
}

function addFonts(args, fontPaths, ignoreSystemFonts) {
  for (const fontPath of fontPaths ?? []) args.push('--font-path', fontPath);
  if (ignoreSystemFonts) args.push('--ignore-system-fonts');
}

export function typstCompile(bin, { input, output, root, fontPaths, ignoreSystemFonts, timeoutMs }) {
  const args = ['compile', '--root', root];
  addFonts(args, fontPaths, ignoreSystemFonts);
  args.push(input, output);
  return runTypst(bin, args, { timeoutMs });
}

export function typstQuery(bin, { input, selector, root, field, fontPaths, ignoreSystemFonts, timeoutMs }) {
  const args = ['query', '--root', root, '--format', 'json'];
  addFonts(args, fontPaths, ignoreSystemFonts);
  if (field) args.push('--field', field);
  args.push(input, selector);
  return runTypst(bin, args, { timeoutMs });
}

// PLAN-084：可用字体清单（资源清单/缺字诊断用）。失败返回 null（不阻塞出版）。
export function typstFonts(bin, fontPaths, options) {
  const args = ['fonts'];
  addFonts(args, fontPaths);
  const result = runTypst(bin, args, options);
  if (result.code !== 0) return null;
  return result.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
}
