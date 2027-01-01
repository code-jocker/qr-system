import { readdirSync, statSync, readFileSync } from 'node:fs';
import { join, extname, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const targets = ['apps/api', 'apps/web', 'apps/print-agent', 'packages/shared', 'scripts'];
const skip = new Set(['node_modules', 'dist', '.vite', 'uploads']);
let checked = 0;
let failed = 0;

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    if (skip.has(entry)) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full);
    else if (['.js', '.mjs'].includes(extname(full))) {
      const res = spawnSync(process.execPath, ['--check', full], { encoding: 'utf8' });
      checked += 1;
      if (res.status !== 0) {
        failed += 1;
        console.error(`FAIL ${full}\n${res.stderr}`);
      }
    }
  }
}

for (const target of targets) {
  try {
    walk(resolve(root, target));
  } catch {
    // folder optional
  }
}

console.log(`Syntax checked ${checked} files, ${failed} failed`);
process.exit(failed ? 1 : 0);
