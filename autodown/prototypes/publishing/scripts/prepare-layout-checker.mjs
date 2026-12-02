#!/usr/bin/env node
// Explicit preparation only. Publication, preview and the acceptance cases
// require the resulting executable; they never run Cargo.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const [aceCheckout, output] = process.argv.slice(2);
if (!aceCheckout || !output || process.argv.length !== 4) {
  throw new Error('Usage: node scripts/prepare-layout-checker.mjs <auto-lang checkout> <dedicated output directory>');
}
const sources = fileURLToPath(new URL('../layout-checker/', import.meta.url));
const aceCore = realpathSync(path.join(aceCheckout, 'experimental/ace/crates/core'));
const slash = (name) => name.replaceAll('\\', '/');
mkdirSync(output, { recursive: true });
const destination = realpathSync(output);
const manifest = path.join(destination, 'Cargo.toml');
const original = readFileSync(path.join(sources, 'Cargo.toml'), 'utf8');
writeFileSync(manifest, original.replace(/ace-core = \{ path = "[^"]+" \}/, () =>
  'ace-core = { path = ' + JSON.stringify(slash(aceCore)) + ' }') +
  '\n[[bin]]\nname = "autodown-layout-checker"\npath = ' + JSON.stringify(slash(path.join(sources, 'src/main.rs'))) + '\n');
const result = spawnSync('cargo', ['build', '--offline', '--manifest-path', manifest, '--target-dir', path.join(destination, 'target'), '-j', '2'], { stdio: 'inherit' });
if (result.status !== 0) throw result.error ?? new Error(`ACE layout checker build failed (exit ${result.status})`);
console.log('PLAN086_LAYOUT_CHECKER=' + path.join(destination, 'target', 'debug', 'autodown-layout-checker' + (process.platform === 'win32' ? '.exe' : '')));
