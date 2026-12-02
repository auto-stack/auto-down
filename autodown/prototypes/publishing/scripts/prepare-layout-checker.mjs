#!/usr/bin/env node
// Explicit preparation only. Publication, preview and the acceptance cases
// require the resulting executable; they never run Cargo.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { checkerInputs, checkerSource, makeReceipt, receiptPath } from './layout-checker-preparation.mjs';

function checked(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 16 * 1024 * 1024 });
  if (result.status !== 0) throw result.error ?? new Error(`${command} ${args[0]} failed (exit ${result.status})`);
  return result.stdout.trim();
}

const [aceCheckout, output] = process.argv.slice(2);
if (!aceCheckout || !output || process.argv.length !== 4) {
  throw new Error('Usage: node scripts/prepare-layout-checker.mjs <auto-lang checkout> <dedicated output directory>');
}
const ace = realpathSync(aceCheckout);
const aceCore = realpathSync(path.join(ace, 'experimental/ace/crates/core'));
const slash = (name) => name.replaceAll('\\', '/');
mkdirSync(output, { recursive: true });
const destination = realpathSync(output);
const manifest = path.join(destination, 'Cargo.toml');
const target = path.join(destination, 'target');
const name = 'autodown-layout-checker';
const bin = path.join(target, 'debug', name + (process.platform === 'win32' ? '.exe' : ''));
const receipt = receiptPath(bin);
rmSync(receipt, { force: true });
const original = readFileSync(path.join(checkerSource, 'Cargo.toml'), 'utf8');
writeFileSync(manifest, original.replace(/ace-core = \{ path = "[^"]+" \}/, () =>
  'ace-core = { path = ' + JSON.stringify(slash(aceCore)) + ' }') +
  '\n[[bin]]\nname = "autodown-layout-checker"\npath = ' + JSON.stringify(slash(path.join(checkerSource, 'src/main.rs'))) + '\n');

const cargo = checked('cargo', ['--version']);
const rustc = checked('rustc', ['-vV']);
const host = /^host: (.+)$/mu.exec(rustc)?.[1]?.trim();
if (!host) throw new Error('Cannot determine the host Rust target');
const shared = ['--offline', '--manifest-path', manifest];
const graph = JSON.parse(checked('cargo', ['metadata', ...shared, '--format-version', '1', '--filter-platform', host]));
const resolved = new Set(graph.resolve.nodes.map(({ id }) => id));
const packages = graph.packages.filter(({ id, source }) => id !== graph.resolve.root && source === null && resolved.has(id))
  .map(({ manifest_path }) => slash(path.relative(ace, realpathSync(path.dirname(manifest_path))))).sort();
const inputs = checkerInputs(ace, packages);
const outputLines = checked('cargo', ['build', ...shared, '--locked', '--profile', 'dev', '--bin', name,
  '--target-dir', target, '-j', '2', '--message-format=json-render-diagnostics']);
const built = outputLines.split('\n').filter(Boolean).map((line) => JSON.parse(line)).find((message) =>
  message.reason === 'compiler-artifact' && message.package_id === graph.resolve.root && message.executable);
if (!built || realpathSync(built.executable) !== realpathSync(bin)) throw new Error('Expected a native debug layout checker');
if (JSON.stringify(checkerInputs(ace, packages)) !== JSON.stringify(inputs)) {
  throw new Error('Checker source changed during preparation; retry with stable inputs');
}
const identity = makeReceipt(bin, { aceCheckout: ace, packages, inputs, cargo, rustc, host, features: built.features });
const temporary = `${receipt}.${process.pid}.tmp`;
try {
  writeFileSync(temporary, JSON.stringify(identity, null, 2) + '\n', { flag: 'wx' });
  renameSync(temporary, receipt);
} finally {
  rmSync(temporary, { force: true });
}
console.log('PLAN086_LAYOUT_CHECKER=' + bin);
console.log('PLAN086_LAYOUT_CHECKER_PREPARATION=' + receipt);
