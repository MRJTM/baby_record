// Exhaustive allowlist shared by the local server and hosted build.
export const webFiles = [
  'index.html', 'app.js', 'toolbox.js', 'daily.js', 'daily-view.js', 'library.js', 'growth-chart.js', 'who-growth.js', 'styles.css', 'sw.js', 'manifest.webmanifest',
  'icon-180.png', 'icon-192.png', 'icon-512.png', 'baby-portraits.webp',
  'sound-lull.mp3','sound-brook.mp3','sound-dryer.mp3',
  'sound-white.mp3','sound-soft.mp3','sound-shush.mp3','sound-womb.mp3','sound-rain.mp3','sound-sea.mp3',
];
export function webSource(file) {
  if (webFiles.includes(file)) return 'front/web/' + file;
  return null;
}
