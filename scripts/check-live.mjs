// Detect channels that aren't actually live: looping VOD "slates", finished
// recordings, and stale feeds. A stream can return perfectly healthy bytes and
// still be a 10-minute clip on repeat — check-streams.mjs cannot see that.
//
// Signals (strongest first):
//   #EXT-X-ENDLIST        -> finite asset, never present on a live stream
//   PROGRAM-DATE-TIME age -> live is seconds behind wall clock, not hours
//   MEDIA-SEQUENCE frozen -> window never advances between polls
//
// Usage: node scripts/check-live.mjs [nameRegex] [--fix]
//   --fix  marks offenders `live: false` in data/channels.json

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CATALOG = path.join(ROOT, 'data', 'channels.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36';
const FILTER = process.argv[2] && !process.argv[2].startsWith('--') ? new RegExp(process.argv[2], 'i') : null;
const FIX = process.argv.includes('--fix');
const POLL_GAP_MS = 70000; // must exceed the longest realistic segment duration
const STALE_HOURS = 6;

const RECHECK = process.argv.includes('--recheck');
// --cc=NG,ZA restricts the scan to those countries.
const ccArg = process.argv.find((a) => a.startsWith('--cc='));
const CCS = ccArg ? new Set(ccArg.slice(5).toUpperCase().split(',')) : null;

const catalog = JSON.parse(fs.readFileSync(CATALOG, 'utf8'));
const targets = catalog.channels.filter(
  (c) => (RECHECK ? c.live === false : c.ok !== false)
    && (!FILTER || FILTER.test(c.name))
    && (!CCS || CCS.has(c.country))
);
console.log(
  `Checking ${targets.length} ${RECHECK ? 'previously-flagged ' : ''}channels for looping/stale content...\n`
);

async function fetchPlaylist(url, ua, ref) {
  const headers = { 'User-Agent': ua || UA, Accept: '*/*' };
  if (ref) headers.Referer = ref;
  const res = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  let text = await res.text();
  if (!text.includes('#EXTM3U')) throw new Error('not HLS');
  // Follow one level of master -> variant.
  if (text.includes('#EXT-X-STREAM-INF')) {
    const first = text.split(/\r?\n/).find((l) => l.trim() && !l.startsWith('#'));
    if (!first) throw new Error('empty master');
    const vres = await fetch(new URL(first, res.url).href, { headers, signal: AbortSignal.timeout(15000) });
    if (!vres.ok) throw new Error(`variant HTTP ${vres.status}`);
    text = await vres.text();
  }
  return text;
}

function parse(text) {
  return {
    endlist: text.includes('#EXT-X-ENDLIST'),
    seq: +(text.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/) || [])[1] || 0,
    pdt: (text.match(/#EXT-X-PROGRAM-DATE-TIME:([^\s]+)/) || [])[1] || null,
    count: text.split(/\r?\n/).filter((l) => l.trim() && !l.startsWith('#')).length,
  };
}

// Pass 1 — one cheap fetch per channel. ENDLIST and a stale PROGRAM-DATE-TIME
// settle most channels outright; a fresh timestamp proves liveness.
async function firstLook(ch) {
  try {
    const p = parse(await fetchPlaylist(ch.url, ch.ua, ch.ref));
    const reasons = [];
    if (p.endlist) reasons.push('EXT-X-ENDLIST (finite asset)');
    let ageH = null;
    // Only trust the timestamp when it carries an explicit timezone. A naive
    // local-time PROGRAM-DATE-TIME parses against *our* clock and would make
    // healthy feeds from other timezones look hours stale.
    if (p.pdt && /(Z|[+-]\d{2}:?\d{2})$/.test(p.pdt)) {
      const t = new Date(p.pdt);
      if (!Number.isNaN(+t)) {
        ageH = (Date.now() - t) / 3600000;
        if (ageH > STALE_HOURS) reasons.push(`content ${ageH.toFixed(1)}h stale`);
      }
    }
    if (reasons.length) return { ch, live: false, reasons, ageH };
    if (ageH !== null) return { ch, live: true, reasons: [], ageH };
    return { ch, live: undefined, seq: p.seq, reasons: [] }; // needs pass 2
  } catch (e) {
    return { ch, live: null, reasons: [`unreachable: ${e.message}`] };
  }
}

async function runPool(items, worker, concurrency, label) {
  const out = new Array(items.length);
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await worker(items[i]);
      if (++done % 50 === 0) process.stdout.write(`  ${label}: ${done}/${items.length}\r`);
    }
  }));
  return out;
}

const CONCURRENCY = 60;
const results = await runPool(targets, firstLook, CONCURRENCY, 'pass 1');

// Pass 2 — channels with no timestamp to judge by. One shared wait, then
// re-poll to see whether the segment window actually advanced.
const pending = results.filter((r) => r.live === undefined);
if (pending.length) {
  console.log(`\npass 1 done. ${pending.length} channels lack PROGRAM-DATE-TIME — re-polling after ${POLL_GAP_MS / 1000}s...`);
  await new Promise((r) => setTimeout(r, POLL_GAP_MS));
  await runPool(pending, async (r) => {
    try {
      const p = parse(await fetchPlaylist(r.ch.url, r.ch.ua, r.ch.ref));
      if (p.seq === r.seq) { r.live = false; r.reasons = [`window frozen ${POLL_GAP_MS / 1000}s`]; }
      else r.live = true;
    } catch { r.live = null; r.reasons = ['unreachable on re-poll']; }
    return r;
  }, CONCURRENCY, 'pass 2');
}
console.log('');

const loops = results.filter((r) => r.live === false);
const live = results.filter((r) => r.live === true);
const unknown = results.filter((r) => r.live === null);

console.log(`\nGenuinely live : ${live.length}`);
console.log(`Looping/stale  : ${loops.length}`);
console.log(`Unreachable    : ${unknown.length}\n`);
for (const r of loops) console.log(`  LOOP  ${r.ch.country.padEnd(3)} ${r.ch.name.padEnd(32)} ${r.reasons.join(', ')}`);

if (FIX) {
  const bad = new Set(loops.map((r) => r.ch.id));
  const good = new Set(live.map((r) => r.ch.id));
  let flagged = 0, cleared = 0;
  for (const c of catalog.channels) {
    if (bad.has(c.id)) { if (c.live !== false) flagged++; c.live = false; }
    else if (good.has(c.id) && c.live === false) { delete c.live; cleared++; }
  }
  fs.writeFileSync(CATALOG, JSON.stringify(catalog));
  console.log(`\nCatalog updated: ${flagged} newly flagged, ${cleared} cleared (verified live).`);
}
