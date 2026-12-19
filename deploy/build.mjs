import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'public');
await mkdir(output, { recursive: true });
const files = [
  'index.html', 'app.js', 'styles.css', 'sw.js', 'manifest.webmanifest',
  'icon-180.png', 'icon-192.png', 'icon-512.png', 'baby-portraits.webp',
];
for (const file of files) await copyFile(join(root, 'front/web', file), join(output, file));
