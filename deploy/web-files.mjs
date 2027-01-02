// Exhaustive allowlist shared by the local server and hosted build.
export const webFiles = [
  'index.html', 'app.js', 'daily.js', 'daily-view.js', 'library.js', 'growth-chart.js', 'who-growth.js', 'styles.css', 'sw.js', 'manifest.webmanifest',
  'icon-180.png', 'icon-192.png', 'icon-512.png', 'baby-portraits.webp',
];
export function webSource(file) {
  if (webFiles.includes(file)) return 'front/web/' + file;
  return null;
}
