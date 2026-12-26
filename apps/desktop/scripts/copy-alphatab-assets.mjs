import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const srcDist = path.join(root, 'node_modules', '@coderline', 'alphatab', 'dist');
const dstDir = path.join(root, 'public', 'alphatab');

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDir(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

if (!fs.existsSync(srcDist)) {
  console.error('[copy-alphatab-assets] @coderline/alphatab dist folder not found:', srcDist);
  process.exit(1);
}

fs.mkdirSync(dstDir, { recursive: true });
copyDir(path.join(srcDist, 'font'), path.join(dstDir, 'font'));
copyDir(path.join(srcDist, 'soundfont'), path.join(dstDir, 'soundfont'));

for (const file of ['alphaTab.min.mjs', 'alphaTab.worker.min.mjs', 'alphaTab.worklet.min.mjs']) {
  const from = path.join(srcDist, file);
  if (fs.existsSync(from)) {
    fs.copyFileSync(from, path.join(dstDir, file));
  }
}

console.log('[copy-alphatab-assets] Copied alphaTab fonts, soundfont, and workers to public/alphatab/');
