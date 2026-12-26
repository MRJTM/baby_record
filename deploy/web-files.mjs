// Exhaustive allowlist shared by the local server and hosted build.
export const webFiles = [
  'index.html', 'app.js', 'library.js', 'growth-chart.js', 'who-growth.js', 'styles.css', 'sw.js', 'manifest.webmanifest',
  'icon-180.png', 'icon-192.png', 'icon-512.png', 'baby-portraits.webp',
  'speech/input.js', 'speech/worker.js', 'speech/capture.js',
  'speech/zh-20250401.bin', 'speech/tokens.txt', 'speech/NOTICE.txt',
];
export const runtimeFiles = new Map([
  ['speech/LICENSE.txt', 'LICENSE'],
  ['speech/index.js', 'dist/index.js'],
  ['speech/asr-B3QtWJoU.js', 'dist/asr-B3QtWJoU.js'],
  ['speech/tokens-wFJ0vjND.js', 'dist/tokens-wFJ0vjND.js'],
  ['speech/prebuilt/asr.wasm', 'dist/prebuilt/asr.wasm'],
]);
export function webSource(file) {
  if (webFiles.includes(file)) return 'front/web/' + file;
  if (runtimeFiles.has(file)) return 'backend/node_modules/@sherpaw/asr/' + runtimeFiles.get(file);
  return null;
}
