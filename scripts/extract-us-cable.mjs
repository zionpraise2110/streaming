// Extract the US channels that correspond to recognized US cable-lineup brands.
// Matches data/channels.json (country US) against a curated brand dictionary and
// writes data/us-cable-channels.md + .csv, plus a coverage report of brands
// with no free stream (premium networks, mostly).
//
// Usage: node scripts/extract-us-cable.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// [group, brand, regex] — regexes are matched case-insensitively against the
// channel name. Keep patterns specific; a channel is assigned to the brand
// whose pattern match is longest.
const BRANDS = [
  // ---- News ----
  ['News', 'CNN', /\bCNN\b/],
  ['News', 'HLN', /\bHLN\b/],
  ['News', 'Fox News', /\bFox News\b/],
  ['News', 'Fox Business', /\bFox Business\b/],
  ['News', 'LiveNOW from FOX', /\bLiveNOW\b/],
  ['News', 'Fox Weather', /\bFox Weather\b/],
  ['News', 'MSNBC', /\bMSNBC\b/],
  ['News', 'CNBC', /\bCNBC\b/],
  ['News', 'Bloomberg', /\bBloomberg\b/],
  ['News', 'BBC News / BBC America', /\bBBC (News|America|World News)\b/],
  ['News', 'Newsmax', /\bNewsmax\b/],
  ['News', 'NewsNation', /\bNewsNation\b/],
  ['News', 'One America News', /\bOne America\b|\bOAN\b/],
  ['News', 'C-SPAN', /\bC-?SPAN\s?[123]?\b/],
  ['News', 'Cheddar News', /\bCheddar\b/],
  ['News', 'The Weather Channel', /\bWeather Channel\b/],
  ['News', 'AccuWeather', /\bAccuWeather\b/],
  ['News', 'WeatherNation', /\bWeatherNation\b/],
  ['News', 'Court TV', /\bCourt TV\b/],
  ['News', 'Law&Crime', /\bLaw ?& ?Crime\b/],
  ['News', 'Scripps News', /\bScripps News\b/],
  ['News', 'ABC News Live', /\bABC News\b/],
  ['News', 'CBS News', /\bCBS News\b/],
  ['News', 'NBC News Now', /\bNBC News\b/],
  ['News', 'USA Today', /\bUSA Today\b/],
  ['News', 'Black News Channel', /\bBlack News\b/],
  ['News', 'CNN en Español', /\bCNN en Espa/],
  // ---- Sports ----
  ['Sports', 'ESPN2', /\bESPN\s?2\b/],
  ['Sports', 'ESPNU', /\bESPN\s?U\b/],
  ['Sports', 'ESPNews', /\bESPNews\b/],
  ['Sports', 'ESPN Deportes', /\bESPN Deportes\b/],
  ['Sports', 'ESPN', /\bESPN\b/],
  ['Sports', 'SEC Network', /\bSEC Network\b/],
  ['Sports', 'ACC Network', /\bACC Network\b/],
  ['Sports', 'Big Ten Network', /\bBig Ten\b|\bBTN\b/],
  ['Sports', 'FS1', /\bFS1\b|\bFox Sports 1\b/],
  ['Sports', 'FS2', /\bFS2\b|\bFox Sports 2\b/],
  ['Sports', 'Fox Deportes', /\bFox Deportes\b/],
  ['Sports', 'Fox Soccer Plus', /\bFox Soccer\b/],
  ['Sports', 'CBS Sports Network', /\bCBS Sports Network\b/],
  ['Sports', 'CBS Sports HQ', /\bCBS Sports HQ\b/],
  ['Sports', 'Golf Channel', /\bGolf Channel\b/],
  ['Sports', 'NFL Network', /\bNFL Network\b/],
  ['Sports', 'NFL RedZone', /\bRedZone\b/],
  ['Sports', 'NFL Channel (FAST)', /\bNFL Channel\b/],
  ['Sports', 'NBA TV', /\bNBA TV\b/],
  ['Sports', 'MLB Network', /\bMLB Network\b/],
  ['Sports', 'NHL Network', /\bNHL Network\b/],
  ['Sports', 'Tennis Channel', /\bTennis Channel\b/],
  ['Sports', 'beIN Sports', /\bbeIN\b/],
  ['Sports', 'MAVTV', /\bMAVTV\b/],
  ['Sports', 'Outdoor Channel', /\bOutdoor Channel\b/],
  ['Sports', 'Sportsman Channel', /\bSportsman\b/],
  ['Sports', 'World Fishing Network', /\bWorld Fishing\b/],
  ['Sports', 'Stadium', /^Stadium\b/],
  ['Sports', 'FanDuel TV / TVG', /\bFanDuel\b|\bTVG\b/],
  ['Sports', 'TUDN', /\bTUDN\b/],
  ['Sports', 'Willow (Cricket)', /\bWillow\b/],
  ['Sports', 'PokerGO', /\bPokerGO\b/],
  ['Sports', 'Billiard TV', /\bBilliard TV\b/],
  ['Sports', 'SNY', /\bSNY\b/],
  ['Sports', 'YES Network', /\bYES Network\b/],
  ['Sports', 'NESN', /\bNESN\b/],
  ['Sports', 'Marquee Sports', /\bMarquee\b/],
  ['Sports', 'Monumental Sports', /\bMonumental\b/],
  // ---- Entertainment / General ----
  ['Entertainment', 'A&E', /\bA&E\b/],
  ['Entertainment', 'AMC', /^AMC\b/],
  ['Entertainment', 'Bravo', /^Bravo\b/],
  ['Entertainment', 'Comedy Central', /\bComedy Central\b/],
  ['Entertainment', 'E!', /(^|\s)E!(\s|$)/],
  ['Entertainment', 'Freeform', /\bFreeform\b/],
  ['Entertainment', 'FXX', /\bFXX\b/],
  ['Entertainment', 'FXM', /\bFXM\b/],
  ['Entertainment', 'FX', /(^|\s)FX(\s|$)/],
  ['Entertainment', 'IFC', /\bIFC\b/],
  ['Entertainment', 'Lifetime Movie Network', /\bLMN\b|\bLifetime Movies?\b/],
  ['Entertainment', 'Lifetime', /^Lifetime\b/],
  ['Entertainment', 'OWN', /(^|\s)OWN(\s|$)/],
  ['Entertainment', 'Oxygen', /\bOxygen\b/],
  ['Entertainment', 'Paramount Network', /\bParamount Network\b/],
  ['Entertainment', 'Pop TV', /^Pop( TV)?$/],
  ['Entertainment', 'Syfy', /\bSyfy\b/],
  ['Entertainment', 'TBS', /(^|\s)TBS(\s|$)/],
  ['Entertainment', 'TNT', /(^|\s)TNT(\s|$)/],
  ['Entertainment', 'truTV', /\btruTV\b/],
  ['Entertainment', 'TV Land', /\bTV Land\b/],
  ['Entertainment', 'USA Network', /\bUSA Network\b/],
  ['Entertainment', 'Vice TV', /\bVice( TV)?$/],
  ['Entertainment', 'WE tv', /^WE tv\b/],
  ['Entertainment', 'Hallmark Movies & Mysteries', /\bHallmark Movies\b|\bHallmark Mystery\b/],
  ['Entertainment', 'Hallmark Drama', /\bHallmark Drama\b/],
  ['Entertainment', 'Hallmark Channel', /\bHallmark\b/],
  ['Entertainment', 'Game Show Network', /\bGSN\b|\bGame Show Network\b/],
  ['Entertainment', 'Reelz', /\bReelz\b/],
  ['Entertainment', 'AXS TV', /\bAXS\b/],
  ['Entertainment', 'Fuse', /^Fuse\b/],
  ['Entertainment', 'Revolt', /\bRevolt\b/],
  ['Entertainment', 'BET Her', /\bBET Her\b/],
  ['Entertainment', 'BET', /(^|\s)BET(\s|$)/],
  ['Entertainment', 'gente (People en Español)', /\bgente\b/i],
  // ---- Broadcast diginets carried on cable ----
  ['Diginets', 'ION Television', /^ION( Television| TV)?\b/],
  ['Diginets', 'ION Mystery', /\bION Mystery\b/],
  ['Diginets', 'ION Plus', /\bION Plus\b/],
  ['Diginets', 'Bounce TV', /^Bounce\b/],
  ['Diginets', 'Grit', /^Grit\b/],
  ['Diginets', 'Laff', /^Laff\b/],
  ['Diginets', 'Comet', /^Comet\b/],
  ['Diginets', 'Charge!', /^Charge!?\b/],
  ['Diginets', 'TBD', /^TBD\b/],
  ['Diginets', 'Dabl', /^Dabl\b/],
  ['Diginets', 'Start TV', /^Start TV\b/],
  ['Diginets', 'MeTV', /\bMeTV\b/],
  ['Diginets', 'Antenna TV', /\bAntenna TV\b/],
  ['Diginets', 'Cozi TV', /\bCozi\b/],
  ['Diginets', 'getTV', /\bgetTV\b/],
  ['Diginets', 'Heroes & Icons', /\bHeroes ?& ?Icons\b|\bH&I\b/],
  ['Diginets', 'Movies!', /^Movies!\b/],
  ['Diginets', 'Catchy Comedy / Decades', /\bCatchy\b|\bDecades\b/],
  ['Diginets', 'Retro TV', /^Retro TV\b/],
  ['Diginets', 'This TV', /^This TV\b/],
  ['Diginets', 'Rewind TV', /^Rewind TV\b/],
  ['Diginets', 'Buzzr', /\bBuzzr\b/],
  ['Diginets', 'Grio TV', /\bGrio\b/],
  ['Diginets', 'Circle', /^Circle\b/],
  ['Diginets', 'Outlaw', /^Outlaw\b/],
  ['Diginets', 'Story Television', /^Story Television\b/],
  ['Diginets', 'MyNetworkTV', /\bMyNetworkTV\b/],
  // ---- Movies / Premium ----
  ['Movies', 'TCM', /\bTCM\b|\bTurner Classic\b/],
  ['Movies', 'HBO', /\bHBO\b/],
  ['Movies', 'Cinemax', /\bCinemax\b/],
  ['Movies', 'Showtime', /\bShowtime\b/],
  ['Movies', 'Starz', /\bStarz\b/],
  ['Movies', 'MGM+ / Epix', /\bMGM\+|\bEpix\b/],
  ['Movies', 'The Movie Channel', /\bThe Movie Channel\b|\bTMC\b/],
  ['Movies', 'Sony Movies', /\bSony Movie/],
  ['Movies', 'HDNet Movies', /\bHDNet\b/],
  ['Movies', 'Cinemoi', /\bCinemoi\b/],
  // ---- Kids ----
  ['Kids', 'Cartoon Network', /\bCartoon Network\b/],
  ['Kids', 'Boomerang', /\bBoomerang\b/],
  ['Kids', 'Nick Jr', /\bNick Jr\b/],
  ['Kids', 'Nicktoons', /\bNicktoons\b/],
  ['Kids', 'TeenNick', /\bTeenNick\b/],
  ['Kids', 'Nickelodeon', /\bNickelodeon\b/],
  ['Kids', 'Disney Junior', /\bDisney Junior\b/],
  ['Kids', 'Disney XD', /\bDisney XD\b/],
  ['Kids', 'Disney Channel', /\bDisney Channel\b/],
  ['Kids', 'Universal Kids', /\bUniversal Kids\b/],
  ['Kids', 'PBS Kids', /\bPBS Kids\b/],
  ['Kids', 'BabyFirst', /\bBabyFirst\b/],
  ['Kids', 'Duck TV', /\bDuck TV\b/],
  // ---- Documentary / Lifestyle ----
  ['Lifestyle', 'Discovery en Español', /\bDiscovery en Espa/],
  ['Lifestyle', 'Discovery Familia', /\bDiscovery Familia\b/],
  ['Lifestyle', 'Discovery Life', /\bDiscovery Life\b/],
  ['Lifestyle', 'Discovery Channel', /\bDiscovery\b/],
  ['Lifestyle', 'Animal Planet', /\bAnimal Planet\b/],
  ['Lifestyle', 'Science Channel', /\bScience Channel\b/],
  ['Lifestyle', 'Investigation Discovery', /\bInvestigation Discovery\b|(^|\s)ID(\s|$)/],
  ['Lifestyle', 'American Heroes Channel', /\bAmerican Heroes\b/],
  ['Lifestyle', 'Destination America', /\bDestination America\b/],
  ['Lifestyle', 'TLC', /(^|\s)TLC(\s|$)/],
  ['Lifestyle', 'HGTV', /\bHGTV\b/],
  ['Lifestyle', 'Food Network', /\bFood Network\b/],
  ['Lifestyle', 'Cooking Channel', /\bCooking Channel\b/],
  ['Lifestyle', 'Magnolia Network', /\bMagnolia\b/],
  ['Lifestyle', 'Travel Channel', /\bTravel Channel\b/],
  ['Lifestyle', 'History Channel', /^History\b|\bHistory Channel\b/],
  ['Lifestyle', 'Military History', /\bMilitary History\b/],
  ['Lifestyle', 'FYI', /(^|\s)FYI(\s|$)/],
  ['Lifestyle', 'National Geographic Wild', /\bNat Geo Wild\b|\bNational Geographic Wild\b/],
  ['Lifestyle', 'National Geographic', /\bNat(ional)? Geo(graphic)?\b/],
  ['Lifestyle', 'Smithsonian Channel', /\bSmithsonian\b/],
  ['Lifestyle', 'Crime & Investigation', /\bCrime ?& ?Investigation\b/],
  ['Lifestyle', 'Justice Central', /\bJustice Central\b/],
  ['Lifestyle', 'Curiosity Channel', /\bCuriosity\b/],
  ['Lifestyle', 'Tastemade', /\bTastemade\b/],
  ['Lifestyle', 'DIY Network', /\bDIY Network\b/],
  ['Lifestyle', 'Motor Trend', /\bMotor ?Trend\b/],
  ['Lifestyle', 'BBC Earth', /\bBBC Earth\b/],
  ['Lifestyle', 'Love Nature', /\bLove Nature\b/],
  ['Lifestyle', 'Outside TV', /\bOutside( TV)?\b/],
  ['Lifestyle', 'Ovation', /\bOvation\b/],
  ['Lifestyle', 'UPtv', /\bUP ?tv\b/i],
  ['Lifestyle', 'Aspire TV', /\bAspire\b/],
  ['Lifestyle', 'Cleo TV', /\bCleo TV\b/],
  ['Lifestyle', 'TV One', /\bTV One\b/],
  ['Lifestyle', 'Logo', /^Logo\b/],
  // ---- Music ----
  ['Music', 'MTV2', /\bMTV ?2\b/],
  ['Music', 'MTV Classic', /\bMTV Classic\b/],
  ['Music', 'MTV Live', /\bMTV Live\b/],
  ['Music', 'MTV', /\bMTV\b/],
  ['Music', 'CMT', /\bCMT\b/],
  ['Music', 'VH1', /\bVH-?1\b/],
  ['Music', 'Vevo', /\bVevo\b/],
  ['Music', 'Stingray', /\bStingray\b/],
  // ---- Religious ----
  ['Religious', 'TBN', /(^|\s)TBN(\s|$)/],
  ['Religious', 'Daystar', /\bDaystar\b/],
  ['Religious', 'EWTN', /\bEWTN\b/],
  ['Religious', 'INSP', /\bINSP\b/],
  ['Religious', 'God TV', /\bGod TV\b/],
  ['Religious', 'CTN', /(^|\s)CTN(\s|$)/],
  ['Religious', '3ABN', /\b3ABN\b/],
  ['Religious', 'Hope Channel', /\bHope Channel\b/],
  // ---- Shopping ----
  ['Shopping', 'QVC', /\bQVC\b/],
  ['Shopping', 'HSN', /\bHSN\b/],
  ['Shopping', 'ShopHQ', /\bShopHQ\b/],
  ['Shopping', 'Jewelry Television', /\bJewelry\b/],
  ['Shopping', 'ShopLC', /\bShop ?LC\b/],
  // ---- Spanish-language cable ----
  ['Spanish', 'Galavisión', /\bGalavisi/],
  ['Spanish', 'Universo', /\bUniverso\b/],
  ['Spanish', 'Estrella TV', /\bEstrella\b/],
  ['Spanish', 'Cine Latino', /\bCine ?Latino\b/],
  ['Spanish', 'Pasiones', /\bPasiones\b/],
  ['Spanish', 'WAPA América', /\bWAPA\b/],
  ['Spanish', 'Canela TV', /\bCanela\b/],
];

// Brands whose free streams are official (network-run FAST/OTA/public feeds).
// Heuristic, curated by hand — premium pay-TV brands are deliberately absent.
const BRAND_OFFICIAL = new Set([
  // News — networks that themselves stream free 24/7
  'ABC News Live', 'CBS News', 'NBC News Now', 'Fox Weather', 'LiveNOW from FOX',
  'Newsmax', 'NewsNation', 'Cheddar News', 'AccuWeather', 'WeatherNation',
  'Court TV', 'Law&Crime', 'Scripps News', 'USA Today', 'Bloomberg',
  'BBC News / BBC America',
  // CNN's own free feeds: Pluto TV FAST channels + CNN International on
  // CNN's own CDN. (The US domestic cable feed has no free stream.)
  'CNN',
  // Sports FAST
  'CBS Sports HQ', 'NFL Channel (FAST)', 'Stadium', 'FanDuel TV / TVG', 'Billiard TV',
  // Entertainment FAST
  'AXS TV', 'Fuse', 'Revolt',
  // Kids
  'PBS Kids',
  // Lifestyle FAST
  'Tastemade', 'Motor Trend', 'Love Nature', 'Outside TV', 'Smithsonian Channel',
  // Music FAST
  'Vevo', 'Stingray',
  // Broadcast diginets (free-to-air networks)
  'ION Television', 'ION Plus', 'Bounce TV', 'Grit', 'Laff', 'Comet', 'Charge!',
  'Start TV', 'MeTV', 'Cozi TV', 'Heroes & Icons', 'Retro TV', 'Buzzr', 'Circle',
  // Religious (all free by mission)
  'TBN', 'Daystar', 'EWTN', 'INSP', '3ABN', 'Hope Channel',
  // Shopping (free by design)
  'QVC', 'HSN', 'Jewelry Television', 'ShopLC',
  // Spanish free/FAST
  'Estrella TV', 'Canela TV',
]);
// Individual official FAST channels under otherwise-premium brands.
const NAME_OFFICIAL = [/pluto tv/i, /^stories by amc$/i, /^hallmark movies & more$/i];
// Kept in the report but excluded from the app's US Cable section (noise:
// numbered simulcast/event feeds of a channel already in the lineup).
const NAME_EXCLUDE = [/^ABC News Live \d+$/i];

const isOfficial = (brand, name) =>
  (BRAND_OFFICIAL.has(brand) || NAME_OFFICIAL.some((re) => re.test(name))) &&
  !NAME_EXCLUDE.some((re) => re.test(name));

const cat = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'channels.json'), 'utf8'));
// Exclude channels flagged as looping recordings by scripts/check-live.mjs.
const us = cat.channels.filter((c) => c.country === 'US' && c.live !== false);

// Assign each channel to the brand with the longest pattern match.
const matches = new Map(); // brand -> channels
const brandGroup = new Map();
for (const [group, brand] of BRANDS) brandGroup.set(brand, group);

for (const ch of us) {
  let best = null;
  for (const [, brand, re] of BRANDS) {
    const m = re.exec(ch.name);
    if (m && (!best || m[0].length > best.len)) best = { brand, len: m[0].length };
  }
  if (best) {
    if (!matches.has(best.brand)) matches.set(best.brand, []);
    matches.get(best.brand).push(ch);
  }
}

// ---- Report ----
const foundBrands = [...matches.keys()];
const missingBrands = BRANDS.map(([, b]) => b).filter((b) => !matches.has(b));
const total = [...matches.values()].reduce((n, a) => n + a.length, 0);
const liveTotal = [...matches.values()].flat().filter((c) => c.ok === true).length;

const GROUPS = ['News', 'Sports', 'Entertainment', 'Movies', 'Kids', 'Lifestyle', 'Music', 'Diginets', 'Religious', 'Shopping', 'Spanish'];

let md = `# US Cable-Lineup Channels on StreamPulse\n\n`;
md += `Free, publicly available streams matching recognized US cable-lineup brands.\n`;
md += `Generated ${new Date().toISOString().slice(0, 10)}. Status: 🟢 live · 🔴 offline at last health check.\n\n`;
md += `**${total} channels covering ${foundBrands.length} cable brands (${liveTotal} verified live).**\n\n`;
md += `> **Read before using commercially:** entries branded as FAST feeds (anything with\n`;
md += `> "Pluto TV" in the name, Stories by AMC, Yo! MTV, CBS Sports HQ, ABC News Live…)\n`;
md += `> are official free channels run by the networks themselves. Entries carrying a\n`;
md += `> premium brand name (Starz, Showtime, Disney Channel, NFL Network, ESPNU…) come\n`;
md += `> from the community-maintained iptv-org index and may be unauthorized re-streams\n`;
md += `> or foreign-market feeds — verify rights before putting them in a public product.\n`;
md += `> Brands with no stream at all are listed under "Not available" at the bottom.\n\n`;

const csvRows = [['group', 'brand', 'channel', 'status', 'quality', 'stream_url', 'website']];
for (const group of GROUPS) {
  const brands = BRANDS.filter(([g, b]) => g === group && matches.has(b)).map(([, b]) => b);
  if (!brands.length) continue;
  md += `## ${group}\n\n`;
  for (const brand of brands) {
    const chans = matches.get(brand).sort((a, b) => (b.ok === true) - (a.ok === true) || a.name.localeCompare(b.name));
    md += `### ${brand}\n\n`;
    for (const c of chans) {
      md += `- ${c.ok === true ? '🟢' : '🔴'} **${c.name}**${c.quality ? ` (${c.quality})` : ''} — [stream](${c.url})${c.website ? ` · [site](${c.website})` : ''}\n`;
      csvRows.push([group, brand, c.name, c.ok === true ? 'live' : 'offline', c.quality || '', c.url, c.website || '']);
    }
    md += '\n';
  }
}

md += `## Not available (no legal free stream found)\n\n`;
for (const group of GROUPS) {
  const miss = BRANDS.filter(([g, b]) => g === group && !matches.has(b)).map(([, b]) => b);
  if (miss.length) md += `- **${group}:** ${miss.join(', ')}\n`;
}

fs.writeFileSync(path.join(ROOT, 'data', 'us-cable-channels.md'), md);

// Machine-readable version consumed by the app's "US Cable" section.
const jsonOut = [];
for (const [brand, chans] of matches) {
  for (const c of chans) {
    jsonOut.push({ id: c.id, brand, group: brandGroup.get(brand), official: isOfficial(brand, c.name) });
  }
}
fs.writeFileSync(
  path.join(ROOT, 'data', 'us-cable.json'),
  JSON.stringify({ generated: new Date().toISOString(), channels: jsonOut })
);
const officialCount = jsonOut.filter((c) => c.official).length;
console.log(`us-cable.json: ${jsonOut.length} channels, ${officialCount} flagged official`);
const esc = (s) => `"${String(s ?? '').replace(/"/g, '""')}"`;
fs.writeFileSync(
  path.join(ROOT, 'data', 'us-cable-channels.csv'),
  csvRows.map((r) => r.map(esc).join(',')).join('\n')
);

console.log(`Matched ${total} channels (${liveTotal} live) across ${foundBrands.length}/${BRANDS.length} brands.`);
console.log(`Missing brands (${missingBrands.length}): ${missingBrands.join(', ')}`);
console.log('\nPer-brand counts:');
for (const group of GROUPS) {
  const line = BRANDS.filter(([g, b]) => g === group && matches.has(b))
    .map(([, b]) => `${b}:${matches.get(b).length}`).join('  ');
  if (line) console.log(`  ${group}: ${line}`);
}
