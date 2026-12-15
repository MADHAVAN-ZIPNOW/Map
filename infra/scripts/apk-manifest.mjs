#!/usr/bin/env node
/**
 * Write apps/web/public/get/latest.json for a built APK.
 *   node infra/scripts/apk-manifest.mjs <file.apk> <version> <public-apk-url> [--min 1.0.0] [--note "text"]...
 * Example:
 *   node infra/scripts/apk-manifest.mjs build/dhisai-1.0.0.apk 1.0.0 \
 *     https://github.com/MADHAVAN-ZIPNOW/Map/releases/download/v1.0.0/dhisai-1.0.0.apk --note "First release"
 * Host the APK itself as a GitHub Release asset (do not commit it); commit only the updated latest.json.
 */
import { createHash } from 'node:crypto';
import { readFileSync, statSync, writeFileSync } from 'node:fs';

const [file, version, url, ...rest] = process.argv.slice(2);
if (!file || !version || !url || !/^\d+(\.\d+){0,3}$/.test(version) || !/^https:\/\//.test(url)) {
  console.error('usage: apk-manifest.mjs <file.apk> <version like 1.2.3> <https url> [--min X.Y.Z] [--note "text"]...'); process.exit(1);
}
let min = '0.0.0'; const notes = [];
for (let i = 0; i < rest.length; i++) { if (rest[i] === '--min') min = rest[++i]; else if (rest[i] === '--note') notes.push(rest[++i]); }
const buf = readFileSync(file);
const out = new URL('../../apps/web/public/get/latest.json', import.meta.url);
const prev = JSON.parse(readFileSync(out, 'utf8'));
const manifest = {
  app: 'Dhisai', version, versionCode: (prev.versionCode ?? 0) + 1, minSupported: min, apk: url,
  sha256: createHash('sha256').update(buf).digest('hex'), sizeBytes: statSync(file).size,
  released: new Date().toISOString().slice(0, 10), notes,
};
writeFileSync(out, JSON.stringify(manifest, null, 2) + '\n');
console.log('wrote', out.pathname, manifest);
