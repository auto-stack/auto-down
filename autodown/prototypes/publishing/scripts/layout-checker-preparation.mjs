// Preparation and acceptance share the same content identity. Reading this
// module or checking a receipt never calls Cargo, rustc or the checker.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const checkerSource = fileURLToPath(new URL('../layout-checker/', import.meta.url));
export const receiptPath = (bin) => bin + '.prepared.json';
export const sha256File = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');
const platform = `${process.platform}/${process.arch}`;
const receiptVersion = 2;
// ACE embeds grammar and standard-library files from outside the Cargo path
// packages. Cargo also reads workspace manifests for dependency inheritance;
// its consumer lockfile alone does not identify those source inputs.
const aceSourceTrees = ['experimental/ace/grammars', 'stdlib/ace'];
const aceWorkspaceManifests = ['Cargo.toml', 'experimental/ace/Cargo.toml'];

function treeDigest(root) {
  const hash = createHash('sha256');
  function visit(dir, prefix = '') {
    const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
    for (const entry of entries) {
      const relative = prefix + entry.name;
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== 'target' && entry.name !== '.git') visit(file, relative + '/');
      } else if (entry.isFile()) {
        hash.update(JSON.stringify([relative, sha256File(file)]) + '\n');
      } else {
        throw new Error(`unsupported input in checker source tree: ${file}`);
      }
    }
  }
  visit(root);
  return hash.digest('hex');
}

export function checkerInputs(aceCheckout, packages) {
  if (!path.isAbsolute(aceCheckout) || !Array.isArray(packages) || !packages.length) {
    throw new Error('invalid AutoLang source roots');
  }
  return {
    checker: treeDigest(checkerSource),
    ace: packages.map((relative) => {
      if (typeof relative !== 'string' || !relative || path.isAbsolute(relative) ||
          relative.split(/[\\/]/u).includes('..')) throw new Error('invalid AutoLang package path');
      return [relative, treeDigest(path.join(aceCheckout, relative))];
    }),
    aceEmbedded: aceSourceTrees.map((relative) => [relative, treeDigest(path.join(aceCheckout, relative))]),
    aceWorkspace: aceWorkspaceManifests.map((relative) => [relative, sha256File(path.join(aceCheckout, relative))]),
  };
}

export function makeReceipt(bin, { aceCheckout, packages, inputs, cargo, rustc, host, features }) {
  const buildDir = path.resolve(path.dirname(bin), '../..');
  return {
    version: receiptVersion, platform, profile: 'dev', cargo, rustc, host, features, aceCheckout, packages, inputs,
    manifest: sha256File(path.join(buildDir, 'Cargo.toml')),
    lock: sha256File(path.join(buildDir, 'Cargo.lock')),
    binary: sha256File(bin),
  };
}

export function assertPreparedChecker(bin) {
  try {
    const receipt = JSON.parse(readFileSync(receiptPath(bin), 'utf8'));
    const { aceCheckout, packages, cargo, rustc, host, features } = receipt;
    if (receipt.version !== receiptVersion || receipt.platform !== platform || receipt.profile !== 'dev' ||
        !cargo || !rustc || !host || !Array.isArray(features)) throw new Error('invalid build identity');
    const actual = makeReceipt(bin, { aceCheckout, packages, cargo, rustc, host, features,
      inputs: checkerInputs(aceCheckout, packages) });
    if (JSON.stringify(receipt.inputs) !== JSON.stringify(actual.inputs)) throw new Error('checker or AutoLang source identity changed');
    if (receipt.manifest !== actual.manifest || receipt.lock !== actual.lock) throw new Error('Cargo inputs changed');
    if (receipt.binary !== actual.binary) throw new Error('checker executable identity changed');
  } catch (cause) {
    throw new Error(`layout checker missing or stale; run node scripts/prepare-layout-checker.mjs (${cause.message})`, { cause });
  }
}
