const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const clientRoot = path.join(__dirname, '..', '..', 'client');

test('PWA manifest, icons and offline service worker are present', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(clientRoot, 'public', 'manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.start_url, '/');
  assert.ok(manifest.icons.some((icon) => icon.sizes === '192x192'));
  assert.ok(manifest.icons.some((icon) => icon.sizes === '512x512' && icon.purpose === 'maskable'));
  for (const icon of manifest.icons) {
    const iconPath = path.join(clientRoot, 'public', icon.src);
    assert.ok(fs.existsSync(iconPath), `Missing icon ${icon.src}`);
    assert.equal(fs.readFileSync(iconPath).subarray(1, 4).toString(), 'PNG');
  }
  const html = fs.readFileSync(path.join(clientRoot, 'index.html'), 'utf8');
  assert.match(html, /rel="manifest"/);
  assert.match(html, /apple-touch-icon/);
  const serviceWorker = fs.readFileSync(path.join(clientRoot, 'public', 'sw.js'), 'utf8');
  assert.match(serviceWorker, /caches\.open/);
  assert.match(serviceWorker, /request\.mode === 'navigate'/);
  assert.match(serviceWorker, /\/api\//);
  const entry = fs.readFileSync(path.join(clientRoot, 'src', 'main.jsx'), 'utf8');
  assert.match(entry, /serviceWorker\.register/);
});
