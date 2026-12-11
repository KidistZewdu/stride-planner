import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export function writeOfflineWorker(directory) {
  const root = resolve(directory);
  const assets = readdirSync(join(root, 'assets'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => '/' + relative(root, join(entry.parentPath, entry.name)).replaceAll('\\', '/'))
    .sort();
  assets.push(
    '/index.html',
    '/stride.webmanifest',
    '/stride-icon-192.png',
    '/stride-icon-512.png',
    '/stride-icon-maskable-512.png',
  );
  const worker = readFileSync(new URL('./service-worker.js', import.meta.url), 'utf8');
  const hash = createHash('sha256').update(worker);
  for (const asset of assets) hash.update(asset).update(readFileSync(join(root, asset.slice(1))));
  const cache = 'stride-shell-' + hash.digest('hex').slice(0, 20);
  writeFileSync(join(root, 'stride-worker.js'), worker
    .replace('__STRIDE_ASSETS__', JSON.stringify(assets))
    .replace('__STRIDE_CACHE__', JSON.stringify(cache)));
}