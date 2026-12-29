import { cpSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const rootDir = resolve(__dirname, '..');
const sourceDir = resolve(rootDir, 'node_modules/kuromoji/dict');
const targetDir = resolve(rootDir, 'public/dict');

if (!existsSync(sourceDir)) {
  console.warn('[copy-kuromoji-dict] node_modules/kuromoji/dict not found yet, skipping.');
  process.exit(0);
}

mkdirSync(targetDir, { recursive: true });
const files = readdirSync(sourceDir).filter((f) => f.endsWith('.dat.gz'));
let copied = 0;

for (const file of files) {
  const src = resolve(sourceDir, file);
  const dst = resolve(targetDir, file);
  if (!existsSync(dst)) {
    cpSync(src, dst);
    copied++;
  }
}

console.log(`[copy-kuromoji-dict] Ready (${files.length} dict files in public/dict, ${copied} copied).`);
