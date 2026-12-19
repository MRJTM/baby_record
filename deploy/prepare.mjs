// Only the files enumerated here may enter the hosted build.
import { copyFile, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../', import.meta.url));
const out = await mkdtemp(join(tmpdir(),'baby-web-'));
for (const folder of ['front/web','backend','deploy','api']) await mkdir(join(out,folder), {recursive:true});
for (const name of ['index.html','app.js','styles.css','icon-180.png','icon-192.png','icon-512.png','sw.js','manifest.webmanifest','baby-portraits.webp']) {
  await copyFile(join(root,'front/web',name),join(out,'front/web',name));
}
for (const name of ['server.js','database.js','agent.js','supabase-ca.crt','package.json','package-lock.json']) {
  await copyFile(join(root,'backend',name),join(out,'backend',name));
}
for (const file of ['package.json','vercel.json','api/handler.js','deploy/build.mjs']) {
  await copyFile(join(root,file),join(out,file));
}
console.log(out);
