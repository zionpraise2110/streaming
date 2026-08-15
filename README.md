# 📡 StreamPulse

A free live-TV streaming platform: **10,000+ publicly available channels from 177 countries**, including 1,700+ US, ~190 UK and ~170 Canadian channels — with a Netflix-style browsing UI, instant search, favorites, and resilient HLS playback.

Channel data comes from the open-source [iptv-org](https://github.com/iptv-org/iptv) index of **publicly available, free-to-air streams**. No streams are hosted or re-broadcast by this app.

## Run it

```bash
node server.mjs          # then open http://localhost:8787
```

Requires Node 18+ (uses built-in `fetch`). No npm install needed — zero dependencies.

## Refresh the channel catalog

Free streams come and go daily. Rebuild the catalog anytime:

```bash
node scripts/update-channels.mjs
```

This downloads the latest iptv-org datasets, joins channels + streams + logos, filters out NSFW/closed channels, picks the best-quality stream per channel, and writes `data/channels.json`.

## Add channels by hand

`data/extra-channels.json` holds curated channels that get merged into the catalog on every rebuild. Use it for verified streams the iptv-org join misses — most importantly **official FAST feeds whose stream entries carry no channel id**, which the automatic join drops (that's how the CNN channels were added). Each entry may list `alts` as fallback sources.

It also carries channels whose iptv-org stream is dead but that are reachable from another public playlist — the route that revived 51 African channels. iptv-org indexes **2,676 African channels but has streams for only ~340**, so cross-referencing other playlists is the main way to grow that region.

## Exporting lists

```bash
node scripts/export-list.mjs NG live       # one country, live only
node scripts/export-list.mjs AFRICA live   # a whole region, grouped by country
```

## Health-check the streams

```bash
node scripts/check-streams.mjs          # probes all ~10k streams, takes a few minutes
node scripts/check-streams.mjs 20 CNN   # probe only channels matching a regex
```

Stamps every channel with `ok: true/false`. Streams that advertise **only HEVC** variants are marked unavailable — hls.js cannot demux HEVC inside MPEG-TS, so those channels can never play in a browser no matter how healthy the stream is.

## Catch fake-live channels

```bash
node scripts/check-live.mjs           # scan everything
node scripts/check-live.mjs CNN       # scan channels matching a regex
node scripts/check-live.mjs . --fix   # mark offenders live:false in the catalog
```

A stream can return perfectly healthy bytes and still be a **looping recording** — health checks cannot see the difference. Broadcasters serve these "slates" to unauthenticated or out-of-region viewers, and they look live until you notice the same footage every time you tune in. This script reads the playlist itself and flags three tells: `#EXT-X-ENDLIST` (a finite asset — never present on a live stream), a `PROGRAM-DATE-TIME` hours or days behind the wall clock, and a segment window that never advances between polls. Channels marked `live: false` are hidden from the app entirely.

Run it after `check-streams.mjs`. Both flags survive catalog rebuilds. The UI then shows **live** badges on verified channels, dims dead ones, sorts live-first, and gains a "Hide offline channels" toggle (on by default; favorites are never hidden). Run it after every catalog refresh — `update-channels.mjs` resets the flags.

## How playback works

1. The player first tries the stream URL **directly** with [hls.js](https://github.com/video-dev/hls.js).
2. If that fails (missing CORS headers, required User-Agent/Referrer — very common with free streams), it automatically retries through the server's **compatibility proxy** (`/proxy`), which fetches upstream with the right headers and rewrites HLS playlists so segments and encryption keys also flow through it.
3. Streams that declare required headers, or live on hosts known to omit CORS (Pluto, Turner/WarnerMedia CDNs), skip straight to the proxy instead of burning ~10s on an attempt that cannot succeed.
4. Every source is tried in turn — a channel's primary URL plus its `alts`, each direct then proxied — before the player gives up.

Two proxy details matter for AES-encrypted streams (Pluto, CNN, and many others):

- **Playlists are detected by content, not content-type.** CDNs routinely serve the raw 16-byte HLS encryption key as `application/vnd.apple.mpegurl`; rewriting one as text corrupts it and every segment fails to decrypt.
- **Upstream `Content-Length` is dropped when the body was gzipped.** `fetch()` transparently decompresses, so the upstream length describes the compressed bytes and no longer matches what gets forwarded — copying it makes Node kill the connection mid-response.

Even so, expect some dead channels at any given time — broadcasters move URLs and geo-block regions. That's the nature of free IPTV; refreshing the catalog fixes most of it.

## Features

- 🏠 Home with curated rows: US / UK / Canada, News, Sports, Movies, Kids, Music
- 🔎 Instant search across 10k+ channels (`/` to focus)
- 🌍 Browse by 177 countries (US/UK/CA pinned) and 30+ categories
- ❤️ Favorites and 🕘 recently-watched, persisted locally
- 🎲 "Surprise me" random channel
- Infinite-scroll grid, lazy-loaded logos, dark theme, responsive layout

## Legal note

This app plays streams that broadcasters themselves publish freely on the internet (free-to-air, FAST and public channels), as indexed by iptv-org. Premium US cable networks (ESPN, HBO, TNT…) are **not** included — there is no legal free source for them; offering those requires licensing deals with the networks or a distributor.

## Roadmap ideas

- EPG (programme guide) via iptv-org's `guides.json`
- Health-checker script that pings streams and prunes dead ones
- User accounts + cloud-synced favorites
- Chromecast / AirPlay support
