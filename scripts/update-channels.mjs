// StreamPulse data pipeline.
// Downloads the iptv-org public API datasets, joins channels + streams + logos,
// and writes a compact catalog to data/channels.json.
//
// Usage:
//   node scripts/update-channels.mjs            # download fresh data
//   node scripts/update-channels.mjs <dir>      # use pre-downloaded *.json from <dir>

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'data', 'channels.json');
const API = 'https://iptv-org.github.io/api';
const FILES = ['channels', 'streams', 'countries', 'categories', 'logos'];

async function load(name, srcDir) {
  if (srcDir) {
    return JSON.parse(fs.readFileSync(path.join(srcDir, `${name}.json`), 'utf8'));
  }
  const res = await fetch(`${API}/${name}.json`);
  if (!res.ok) throw new Error(`Failed to fetch ${name}.json: ${res.status}`);
  return res.json();
}

const QUALITY_RANK = (q) => {
  if (!q) return 0;
  const m = /^(\d+)/.exec(q);
  return m ? parseInt(m[1], 10) : 0;
};

const srcDir = process.argv[2] || null;
console.log(srcDir ? `Reading datasets from ${srcDir}` : `Downloading datasets from ${API} ...`);

const [channels, streams, countries, categories, logos] = await Promise.all(
  FILES.map((f) => load(f, srcDir))
);

const channelById = new Map(channels.map((c) => [c.id, c]));

// Best logo per channel: prefer in_use, then larger.
const logoByChannel = new Map();
for (const l of logos) {
  if (!l.channel || !l.url) continue;
  const prev = logoByChannel.get(l.channel);
  const score = (l.in_use ? 1e6 : 0) + (l.width || 0);
  if (!prev || score > prev.score) logoByChannel.set(l.channel, { url: l.url, score });
}

// Rank streams per channel. Prefer 1080p-and-below (free 4K feeds are almost
// always HEVC, which hls.js can't demux in browsers), then unknown quality,
// then >1080p last. Among ties prefer streams without custom-header needs.
// Keep up to 3 per channel so the player can fall through dead/unplayable ones.
function streamScore(s) {
  const h = QUALITY_RANK(s.quality);
  const tier = h > 0 && h <= 1080 ? 2 : h === 0 ? 1 : 0;
  const inTier = tier === 2 ? h : tier === 0 ? 5000 - h : 0;
  const noHeaders = s.user_agent || s.referrer ? 0 : 1;
  return tier * 1e6 + inTier * 10 + noHeaders;
}

const streamsByChannel = new Map();
let orphanStreams = 0;
for (const s of streams) {
  if (!s.channel || !s.url) { orphanStreams++; continue; }
  if (!streamsByChannel.has(s.channel)) streamsByChannel.set(s.channel, []);
  streamsByChannel.get(s.channel).push(s);
}
const streamByChannel = new Map();
for (const [id, list] of streamsByChannel) {
  list.sort((a, b) => streamScore(b) - streamScore(a));
  const seen = new Set();
  const picked = [];
  for (const s of list) {
    if (seen.has(s.url)) continue;
    seen.add(s.url);
    picked.push({
      url: s.url,
      quality: s.quality || null,
      user_agent: s.user_agent || null,
      referrer: s.referrer || null,
    });
    if (picked.length === 3) break;
  }
  streamByChannel.set(id, picked);
}

// Carry over flags from previous check-streams / check-live runs when possible:
// `ok` = the stream responds, `live` = it isn't a looping recording.
let prevOk = new Map();
let prevLive = new Map();
try {
  const prev = JSON.parse(fs.readFileSync(OUT, 'utf8'));
  if (prev.healthChecked) prevOk = new Map(prev.channels.filter((c) => 'ok' in c).map((c) => [c.id, c.ok]));
  prevLive = new Map(prev.channels.filter((c) => 'live' in c).map((c) => [c.id, c.live]));
} catch { /* first run */ }

const out = [];
for (const [id, picked] of streamByChannel) {
  const ch = channelById.get(id);
  if (!ch || ch.is_nsfw || ch.closed || !picked.length) continue;
  const [primary, ...alts] = picked;
  const entry = {
    id,
    name: ch.name,
    country: ch.country || 'INT',
    categories: ch.categories || [],
    network: ch.network || null,
    website: ch.website || null,
    logo: logoByChannel.get(id)?.url || null,
    url: primary.url,
    quality: primary.quality,
    ua: primary.user_agent,
    ref: primary.referrer,
  };
  if (alts.length) {
    entry.alts = alts.map((a) => ({ url: a.url, quality: a.quality, ua: a.user_agent, ref: a.referrer }));
  }
  if (prevOk.has(id)) entry.ok = prevOk.get(id);
  if (prevLive.has(id)) entry.live = prevLive.get(id);
  out.push(entry);
}
// Merge hand-curated channels (data/extra-channels.json). These cover verified
// streams the iptv-org join misses — notably official FAST feeds whose stream
// entries carry no channel id and are dropped above. Curated entries win.
let extraCount = 0;
try {
  const extraPath = path.join(ROOT, 'data', 'extra-channels.json');
  const extra = JSON.parse(fs.readFileSync(extraPath, 'utf8'));
  const byId = new Map(out.map((c, i) => [c.id, i]));
  for (const e of extra.channels || []) {
    if (!e.id || !e.url) continue;
    const entry = {
      id: e.id,
      name: e.name,
      country: e.country || 'INT',
      categories: e.categories || [],
      network: e.network || null,
      website: e.website || null,
      logo: e.logo || logoByChannel.get(e.id)?.url || null,
      url: e.url,
      quality: e.quality || null,
      ua: e.ua || null,
      ref: e.ref || null,
      curated: true,
    };
    if (e.alts?.length) entry.alts = e.alts;
    if (prevOk.has(e.id)) entry.ok = prevOk.get(e.id);
    if (prevLive.has(e.id)) entry.live = prevLive.get(e.id);
    if (byId.has(e.id)) out[byId.get(e.id)] = entry;
    else out.push(entry);
    extraCount++;
  }
} catch (err) {
  if (err.code !== 'ENOENT') console.warn('extra-channels.json:', err.message);
}

out.sort((a, b) => a.name.localeCompare(b.name));

const usedCountries = new Set(out.map((c) => c.country));
const countryList = countries
  .filter((c) => usedCountries.has(c.code))
  .map((c) => ({ code: c.code, name: c.name, flag: c.flag }));
if (usedCountries.has('INT')) countryList.push({ code: 'INT', name: 'International', flag: '🌍' });

const catList = categories.map((c) => ({ id: c.id, name: c.name }));

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(
  OUT,
  JSON.stringify({
    generated: new Date().toISOString(),
    source: 'https://github.com/iptv-org/iptv (publicly available streams)',
    ...(prevOk.size ? { healthChecked: new Date().toISOString() } : {}),
    countries: countryList,
    categories: catList,
    channels: out,
  })
);

const byCountry = {};
for (const c of out) byCountry[c.country] = (byCountry[c.country] || 0) + 1;
const top = Object.entries(byCountry).sort((a, b) => b[1] - a[1]).slice(0, 15);
console.log(`\nWrote ${out.length} playable channels across ${usedCountries.size} countries -> ${OUT}`);
if (extraCount) console.log(`(merged ${extraCount} curated channels from data/extra-channels.json)`);
console.log(`US: ${byCountry.US || 0}  UK: ${byCountry.UK || 0}  Canada: ${byCountry.CA || 0}`);
console.log('Top countries:', top.map(([k, v]) => `${k}:${v}`).join('  '));
console.log(`(skipped ${orphanStreams} streams with no channel metadata)`);
