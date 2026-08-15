// StreamPulse health checker.
// Probes every stream in data/channels.json and stamps each channel with
// ok: true/false so the UI can hide dead channels. Run after update-channels.
//
// Usage: node scripts/check-streams.mjs [concurrency] [nameFilter]
//   concurrency — parallel probes (default 100)
//   nameFilter  — optional regex; probe only channels whose name matches,
//                 leaving every other channel's existing flag untouched

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CATALOG = path.join(ROOT, 'data', 'channels.json');
const CONCURRENCY = parseInt(process.argv[2] || '100', 10);
const TIMEOUT_MS = 10000;
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

const FILTER = process.argv[3] ? new RegExp(process.argv[3], 'i') : null;

const catalog = JSON.parse(fs.readFileSync(CATALOG, 'utf8'));
const channels = FILTER ? catalog.channels.filter((c) => FILTER.test(c.name)) : catalog.channels;
if (FILTER && !channels.length) {
  console.error(`No channels match /${FILTER.source}/`);
  process.exit(1);
}
console.log(
  `Probing ${channels.length}${FILTER ? ` channels matching /${FILTER.source}/` : ''} streams ` +
  `(concurrency ${CONCURRENCY}, timeout ${TIMEOUT_MS / 1000}s)...`
);

// A channel counts as alive if ANY of its sources responds with playable data.
async function probe(ch) {
  const sources = [{ url: ch.url, ua: ch.ua, ref: ch.ref }, ...(ch.alts || [])];
  for (const s of sources) {
    if (await probeOne(s)) return true;
  }
  return false;
}

async function probeOne(ch) {
  if (!/^https?:\/\//i.test(ch.url)) return false; // browsers can't play rtmp/udp anyway
  const headers = { 'User-Agent': ch.ua || DEFAULT_UA, Accept: '*/*' };
  if (ch.ref) headers.Referer = ch.ref;
  try {
    const res = await fetch(ch.url, {
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) { res.body?.cancel().catch(() => {}); return false; }
    // Read just the first chunk — enough to sanity-check a playlist without
    // downloading video data.
    const reader = res.body?.getReader();
    if (!reader) return true;
    const { value } = await reader.read();
    reader.cancel().catch(() => {});
    if (!value || !value.length) return false;
    const head = Buffer.from(value.slice(0, 4096)).toString('utf8');
    // hls.js cannot demux HEVC inside MPEG-TS. If a master playlist offers
    // nothing but HEVC variants, the channel can never play in a browser —
    // treat it as unavailable rather than listing a stream that always fails.
    if (head.includes('#EXT-X-STREAM-INF')) {
      const codecs = [...head.matchAll(/CODECS="([^"]+)"/g)].map((m) => m[1]);
      if (codecs.length && codecs.every((c) => /hev1|hvc1/i.test(c))) return false;
    }
    // If it claims to be HLS, verify it actually is; otherwise (direct
    // MPEG-TS/MP4 streams) any bytes back means alive.
    if (/\.m3u8?(\?|$)/i.test(new URL(res.url || ch.url).pathname)) {
      return head.includes('#EXTM3U');
    }
    return true;
  } catch {
    return false;
  }
}

let done = 0;
let alive = 0;
const queue = channels.slice();
const started = Date.now();

async function worker() {
  while (queue.length) {
    const ch = queue.shift();
    ch.ok = await probe(ch);
    if (ch.ok) alive++;
    done++;
    if (done % 500 === 0) {
      const rate = done / ((Date.now() - started) / 1000);
      const eta = Math.round((channels.length - done) / rate);
      console.log(`  ${done}/${channels.length} checked — ${alive} alive (~${eta}s left)`);
    }
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, worker));

if (!FILTER) catalog.healthChecked = new Date().toISOString();
else catalog.healthChecked = catalog.healthChecked || new Date().toISOString();
fs.writeFileSync(CATALOG, JSON.stringify(catalog));

console.log(`\nDone in ${Math.round((Date.now() - started) / 1000)}s.`);
console.log(`Alive: ${alive}/${channels.length} (${Math.round((alive / channels.length) * 100)}%)`);
if (FILTER) {
  for (const c of channels) console.log(`  ${c.ok ? 'LIVE' : 'DEAD'}  ${c.country.padEnd(3)} ${c.name}`);
} else {
  const byCountry = {};
  for (const c of catalog.channels) if (c.ok) byCountry[c.country] = (byCountry[c.country] || 0) + 1;
  console.log(`Alive by pinned country — US: ${byCountry.US || 0}  UK: ${byCountry.UK || 0}  CA: ${byCountry.CA || 0}`);
}
