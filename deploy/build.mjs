import { copyFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { webFiles, runtimeFiles, webSource } from './web-files.mjs';
const root = fileURLToPath(new URL('../', import.meta.url));
const output = join(root, 'public');
await mkdir(join(output,'speech/prebuilt'), { recursive: true });
for (const file of [...webFiles, ...runtimeFiles.keys()]) {
  await copyFile(join(root,webSource(file)),join(output,file));
}
