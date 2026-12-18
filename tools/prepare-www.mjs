// Copies the app's web files into www/ for the Android (Capacitor) build.
// Run by GitHub Actions; you can also run it yourself with:  npm run www
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'www');
const include = ['index.html', 'manifest.json', 'service-worker.js', 'css', 'js', 'data', 'assets'];

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
let files = 0;
for (const item of include) {
  const src = path.join(root, item);
  if (!fs.existsSync(src)) throw new Error(`Missing ${item}`);
  fs.cpSync(src, path.join(out, item), { recursive: true, filter: (p) => !p.endsWith('.json~') });
}
(function count(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) e.isDirectory() ? count(path.join(d, e.name)) : files++; })(out);
console.log(`www/ ready (${files} files)`);
