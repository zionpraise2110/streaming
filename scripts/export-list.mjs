// Export a channel list for one country, a region, or everything, as md + CSV.
// Usage: node scripts/export-list.mjs [country|AFRICA|ALL=US] [live]
//   live — only channels the app currently shows (not marked offline)
// Writes data/<cc>-channels.md/.csv (or <cc>-live-channels.* with live)

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CC = (process.argv[2] || 'US').toUpperCase();
const LIVE_ONLY = (process.argv[3] || '').toLowerCase() === 'live';

// Multi-country regions, exported as one grouped list.
const REGIONS = {
  AFRICA: ['NG','ZA','KE','GH','EG','MA','DZ','TN','LY','SD','ET','UG','TZ','RW','SN','CI','CM','CD','CG','AO','MZ','ZW','ZM','BW','NA','MW','BI','BJ','BF','ML','NE','TD','TG','GA','GN','GM','SL','LR','MR','SO','DJ','ER','SS','CF','GQ','ST','CV','GW','KM','SC','MU','MG','LS','SZ'],
  EUROPE: ['AD','AL','AT','BA','BE','BG','BY','CH','CY','CZ','DE','DK','EE','ES','FI','FO','FR','GB','UK','GE','GI','GR','HR','HU','IE','IS','IT','LI','LT','LU','LV','MC','MD','ME','MK','MT','NL','NO','PL','PT','RO','RS','RU','SE','SI','SK','SM','UA','VA','XK','JE','GG','IM','AX'],
  ASIA: ['AE','AF','AM','AZ','BD','BH','BN','BT','CN','HK','ID','IL','IN','IQ','IR','JO','JP','KG','KH','KP','KR','KW','KZ','LA','LB','LK','MM','MN','MO','MV','MY','NP','OM','PH','PK','PS','QA','SA','SG','SY','TH','TJ','TM','TR','TW','UZ','VN','YE'],
  AMERICAS: ['AG','AR','AW','BB','BO','BR','BS','BZ','CA','CL','CO','CR','CU','CW','DM','DO','EC','GD','GT','GY','HN','HT','JM','KN','KY','LC','MX','NI','PA','PE','PR','PY','SR','SV','TT','US','UY','VC','VE','VG','VI','BM','GL','SX','BQ','MQ','GP','GF','MF','BL','TC','AI','MS'],
  OCEANIA: ['AU','NZ','FJ','PG','SB','VU','WS','TO','NC','PF','GU','FM','KI','MH','NR','PW','TV','AS','CK','NU','NF','TK','WF'],
};
const ALL = CC === 'ALL';
const REGION = REGIONS[CC] ? new Set(REGIONS[CC]) : null;
// ALL and regions both group by country in the markdown.
const GROUP_BY_COUNTRY = ALL || !!REGION;

const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'channels.json'), 'utf8'));
// `live: false` = responds fine but serves a looping recording (check-live.mjs).
// Never list those as live channels.
let chans = cat.channels.filter(
  (c) => (ALL ? true : REGION ? REGION.has(c.country) : c.country === CC) && c.live !== false
);
if (LIVE_ONLY) chans = chans.filter((c) => c.ok !== false);
if (!chans.length) {
  console.error(`No channels for ${CC}`);
  process.exit(1);
}
const catName = new Map(cat.categories.map((c) => [c.id, c.name]));
const live = chans.filter((c) => c.ok === true);
const dead = chans.filter((c) => c.ok !== true);

// ---- CSV ----
const esc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
const statusOf = (c) => (c.ok === true ? 'live' : 'ok' in c ? 'offline' : 'unchecked');
const rows = [['name', 'status', 'quality', 'categories', 'network', 'stream_url', 'website']];
for (const c of [...live, ...dead]) {
  rows.push([
    c.name,
    statusOf(c),
    c.quality || '',
    c.categories.map((x) => catName.get(x) || x).join('; '),
    c.network || '',
    c.url,
    c.website || '',
  ]);
}
const baseName = `${CC.toLowerCase()}${LIVE_ONLY ? '-live' : ''}-channels`;
const csvPath = path.join(ROOT, 'data', `${baseName}.csv`);
fs.writeFileSync(csvPath, rows.map((r) => r.map(esc).join(',')).join('\n'));

// ---- Markdown: grouped by country for a region, else by category ----
const ccName = new Map(cat.countries.map((c) => [c.code, c.name]));
const ccFlag = new Map(cat.countries.map((c) => [c.code, c.flag]));
const groups = new Map();
for (const c of chans) {
  const g = GROUP_BY_COUNTRY
    ? `${ccFlag.get(c.country) || ''} ${ccName.get(c.country) || c.country}`.trim()
    : c.categories[0] ? catName.get(c.categories[0]) || c.categories[0] : 'Uncategorized';
  if (!groups.has(g)) groups.set(g, []);
  groups.get(g).push(c);
}
const countryName = ALL
  ? 'All Countries'
  : REGION ? CC.charAt(0) + CC.slice(1).toLowerCase() : ccName.get(CC) || CC;
let md = `# ${countryName} ${LIVE_ONLY ? 'Live ' : ''}Channels — Stream Links\n\n`;
md += `Generated ${new Date().toISOString().slice(0, 10)} from data/channels.json (iptv-org public streams).\n\n`;
md += LIVE_ONLY
  ? `**${chans.length} channels currently shown in the app — ${live.length} verified live, ${dead.length} not yet checked.**\n\n`
  : `**${chans.length} channels — ${live.length} verified live, ${dead.length} offline at last health check.**\n\n`;
md += `Status: 🟢 live · ${LIVE_ONLY ? '⚪ not yet health-checked' : '🔴 offline'} (streams churn — re-run scripts/check-streams.mjs to refresh)\n\n`;
for (const [g, list] of [...groups.entries()].sort((a, b) => b[1].length - a[1].length)) {
  list.sort((a, b) => (b.ok === true) - (a.ok === true) || a.name.localeCompare(b.name));
  md += `## ${g} (${list.length})\n\n`;
  for (const c of list) {
    const dot = c.ok === true ? '🟢' : 'ok' in c ? '🔴' : '⚪';
    md += `- ${dot} **${c.name}**${c.quality ? ` (${c.quality})` : ''} — [stream](${c.url})${c.website ? ` · [site](${c.website})` : ''}\n`;
  }
  md += '\n';
}
const mdPath = path.join(ROOT, 'data', `${baseName}.md`);
fs.writeFileSync(mdPath, md);

console.log(`${countryName}: ${chans.length} channels | ${live.length} live | ${dead.length} ${LIVE_ONLY ? 'unchecked' : 'offline'}`);
console.log(`Wrote ${csvPath}`);
console.log(`Wrote ${mdPath}`);
console.log(`Top ${GROUP_BY_COUNTRY ? 'countries' : 'categories'}:`, [...groups.entries()].sort((a, b) => b[1].length - a[1].length).slice(0, 8).map(([g, c]) => `${g}:${c.length}`).join('  '));
