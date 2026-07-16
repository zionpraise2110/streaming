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

// Best stream per channel: highest resolution; among ties prefer streams that
// don't require custom headers (they play directly in browsers).
const streamByChannel = new Map();
let orphanStreams = 0;
for (const s of streams) {
  if (!s.channel || !s.url) { orphanStreams++; continue; }
  const prev = streamByChannel.get(s.channel);
  const needsHeaders = s.user_agent || s.referrer ? 0 : 1;
  const score = QUALITY_RANK(s.quality) * 10 + needsHeaders;
  if (!prev || score > prev.score) {
    streamByChannel.set(s.channel, {
      score,
      url: s.url,
      quality: s.quality || null,
      user_agent: s.user_agent || null,
      referrer: s.referrer || null,
    });
  }
}

const out = [];
for (const [id, stream] of streamByChannel) {
  const ch = channelById.get(id);
  if (!ch || ch.is_nsfw || ch.closed) continue;
  out.push({
    id,
    name: ch.name,
    country: ch.country || 'INT',
    categories: ch.categories || [],
    network: ch.network || null,
    website: ch.website || null,
    logo: logoByChannel.get(id)?.url || null,
    url: stream.url,
    quality: stream.quality,
    ua: stream.user_agent,
    ref: stream.referrer,
  });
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
    countries: countryList,
    categories: catList,
    channels: out,
  })
);

const byCountry = {};
for (const c of out) byCountry[c.country] = (byCountry[c.country] || 0) + 1;
const top = Object.entries(byCountry).sort((a, b) => b[1] - a[1]).slice(0, 15);
console.log(`\nWrote ${out.length} playable channels across ${usedCountries.size} countries -> ${OUT}`);
console.log(`US: ${byCountry.US || 0}  UK: ${byCountry.UK || 0}  Canada: ${byCountry.CA || 0}`);
console.log('Top countries:', top.map(([k, v]) => `${k}:${v}`).join('  '));
console.log(`(skipped ${orphanStreams} streams with no channel metadata)`);
