import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '../public');

async function walk(dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walk(full)));
    } else {
      files.push(full);
    }
  }
  return files;
}

const files = (await walk(PUBLIC_DIR)).sort();
let totalRaw = 0;
let totalGzip = 0;
const externalRefs = [];

console.log('File                          Raw (B)   Gzip (B)');
console.log('------------------------------------------------');

for (const file of files) {
  const rel = path.relative(PUBLIC_DIR, file).replace(/\\/g, '/');
  const buf = await fs.readFile(file);
  const gz = zlib.gzipSync(buf, { level: 9 });
  const isSocialImage = rel === 'og-preview.png';
  if (!isSocialImage) {
    totalRaw += buf.length;
    totalGzip += gz.length;
  }
  console.log(`${rel.padEnd(28)} ${String(buf.length).padStart(8)} ${String(gz.length).padStart(10)}${isSocialImage ? '  (social preview, not loaded by app)' : ''}`);

  if (/\.(png|jpg|jpeg|webp|ico)$/i.test(rel)) continue;

  // Check for external asset requests (CDN scripts/styles/fonts/imports)
  const text = buf.toString('utf-8');
  const assetUrlRegex = /(?:src|href)=["'](https?:\/\/[^"']+)["']|@import\s+["'](https?:\/\/[^"']+)["']|url\(\s*["']?(https?:\/\/[^"')]+)["']?\s*\)/gi;
  for (const match of text.matchAll(assetUrlRegex)) {
    const url = match[1] || match[2] || match[3];
    // Allow plain outbound <a> links to GitHub and enzoku.com, disallow external stylesheets/scripts/fonts/images
    const isOutboundLink = /<a\b[^>]*href=["']https:\/\/(?:github\.com\/StanleyDE\/Hotspot|enzoku\.com)["']/i.test(
      text.slice(Math.max(0, match.index - 40), match.index + match[0].length + 40)
    );
    if (!isOutboundLink) {
      externalRefs.push({ rel, url });
    }
  }
}

console.log('------------------------------------------------');
console.log(
  `${'TOTAL'.padEnd(28)} ${String(totalRaw).padStart(8)} ${String(totalGzip).padStart(10)}  (${(totalRaw / 1024).toFixed(1)} KB raw / ${(totalGzip / 1024).toFixed(1)} KB gzip)`
);

if (externalRefs.length > 0) {
  console.error('\nExternal asset references found:');
  for (const ref of externalRefs) {
    console.error(`  ${ref.rel}: ${ref.url}`);
  }
  process.exit(1);
} else {
  console.log('\nExternal CDN/asset references: 0');
}
