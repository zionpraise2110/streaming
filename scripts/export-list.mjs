// Export a channel list for one country as markdown + CSV.
// Usage: node scripts/export-list.mjs [country=US]
// Writes data/<cc>-channels.md and data/<cc>-channels.csv

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CC = (process.argv[2] || 'US').toUpperCase();

const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'channels.json'), 'utf8'));
const chans = cat.channels.filter((c) => c.country === CC);
if (!chans.length) {
  console.error(`No channels for country code ${CC}`);
  process.exit(1);
}
const catName = new Map(cat.categories.map((c) => [c.id, c.name]));
const live = chans.filter((c) => c.ok === true);
const dead = chans.filter((c) => c.ok !== true);

// ---- CSV ----
const esc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
const rows = [['name', 'status', 'quality', 'categories', 'network', 'stream_url', 'website']];
for (const c of [...live, ...dead]) {
  rows.push([
    c.name,
    c.ok === true ? 'live' : 'offline',
    c.quality || '',
    c.categories.map((x) => catName.get(x) || x).join('; '),
    c.network || '',
    c.url,
    c.website || '',
  ]);
}
const csvPath = path.join(ROOT, 'data', `${CC.toLowerCase()}-channels.csv`);
fs.writeFileSync(csvPath, rows.map((r) => r.map(esc).join(',')).join('\n'));

// ---- Markdown grouped by primary category, live first ----
const groups = new Map();
for (const c of chans) {
  const g = c.categories[0] ? catName.get(c.categories[0]) || c.categories[0] : 'Uncategorized';
  if (!groups.has(g)) groups.set(g, []);
  groups.get(g).push(c);
}
const countryName = cat.countries.find((c) => c.code === CC)?.name || CC;
let md = `# ${countryName} Channels — Stream Links\n\n`;
md += `Generated ${new Date().toISOString().slice(0, 10)} from data/channels.json (iptv-org public streams).\n\n`;
md += `**${chans.length} channels — ${live.length} verified live, ${dead.length} offline at last health check.**\n\n`;
md += `Status: 🟢 live · 🔴 offline (streams churn — re-run scripts/check-streams.mjs to refresh)\n\n`;
for (const [g, list] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
  list.sort((a, b) => (b.ok === true) - (a.ok === true) || a.name.localeCompare(b.name));
  md += `## ${g} (${list.length})\n\n`;
  for (const c of list) {
    md += `- ${c.ok === true ? '🟢' : '🔴'} **${c.name}**${c.quality ? ` (${c.quality})` : ''} — [stream](${c.url})${c.website ? ` · [site](${c.website})` : ''}\n`;
  }
  md += '\n';
}
const mdPath = path.join(ROOT, 'data', `${CC.toLowerCase()}-channels.md`);
fs.writeFileSync(mdPath, md);

console.log(`${countryName}: ${chans.length} channels | ${live.length} live | ${dead.length} offline`);
console.log(`Wrote ${csvPath}`);
console.log(`Wrote ${mdPath}`);
console.log('Top categories:', [...groups.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 8).map(([g, c]) => `${g}:${c.length}`).join('  '));
