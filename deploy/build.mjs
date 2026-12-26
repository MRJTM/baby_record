import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { webFiles, webSource } from './web-files.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'public');
await mkdir(output, { recursive: true });
for (const file of webFiles) {
  await copyFile(join(root,webSource(file)),join(output,file));
}
