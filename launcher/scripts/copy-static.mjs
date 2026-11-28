// copy-static.mjs — copies renderer html/assets to dist/ after tsc builds.
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, '..', 'src', 'renderer');
const dest = path.join(here, '..', 'dist', 'renderer');

fs.mkdirSync(dest, { recursive: true });
for (const f of fs.readdirSync(src)) {
  if (f.endsWith('.ts')) continue;
  fs.cpSync(path.join(src, f), path.join(dest, f), { recursive: true });
}
console.log('static renderer files copied');
