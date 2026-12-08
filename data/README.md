# Channel lists

Every list below carries each channel's **live `.m3u8` stream URL**, its quality, categories and the broadcaster's website. Markdown files render in the browser; CSVs open in Excel or Sheets with a `stream_url` column.

Status markers: 🟢 verified live · ⚪ not yet health-checked · 🔴 offline at last check.

Generated from `channels.json`. Regenerate any of them with:

```bash
node scripts/export-list.mjs <COUNTRY|REGION|ALL> [live]
```

## Everything

| List | Channels | Notes |
|---|---|---|
| [all-live-channels.csv](all-live-channels.csv) | 8,065 | Every channel the app shows, 182 countries |
| [all-channels.csv](all-channels.csv) | 10,005 | Including the 2,893 currently offline |
| [all-live-channels.md](all-live-channels.md) · [all-channels.md](all-channels.md) | — | Same data as Markdown. **Over 1 MB, so GitHub won't preview them** — use Raw, or the per-continent lists below |

## By continent

| Region | Live | Markdown | CSV |
|---|---|---|---|
| Americas | 2,946 | [md](americas-live-channels.md) | [csv](americas-live-channels.csv) |
| Europe | 2,398 | [md](europe-live-channels.md) | [csv](europe-live-channels.csv) |
| Asia | 1,523 | [md](asia-live-channels.md) | [csv](asia-live-channels.csv) |
| Africa | 209 | [md](africa-live-channels.md) | [csv](africa-live-channels.csv) |
| Oceania | 35 | [md](oceania-live-channels.md) | [csv](oceania-live-channels.csv) |

## By country

| Country | Live | Live list | Full list |
|---|---|---|---|
| United States | 1,343 | [md](us-live-channels.md) · [csv](us-live-channels.csv) | [md](us-channels.md) |
| United Kingdom | 103 | [md](uk-live-channels.md) · [csv](uk-live-channels.csv) | [md](uk-channels.md) |
| Canada | 97 | [md](ca-live-channels.md) · [csv](ca-live-channels.csv) | [md](ca-channels.md) |
| Nigeria | 34 | [md](ng-live-channels.md) · [csv](ng-live-channels.csv) | [md](ng-channels.md) |

## US cable brands

[us-cable-channels.md](us-cable-channels.md) · [us-cable-channels.csv](us-cable-channels.csv) — the US channels matching recognized cable-lineup brands, grouped by genre, with the official network-run feeds flagged separately from community re-streams. `us-cable.json` is the machine-readable version the app's "US Cable" section reads.

## Source data

- `channels.json` — the catalog the app loads: every channel with stream URLs, `alts` fallbacks, and `ok` / `live` health flags.
- `extra-channels.json` — hand-curated channels merged in on every rebuild, for verified streams the automatic iptv-org join misses.

## A caveat on the counts

"Live" means the stream answered a health probe **from the machine that ran it**. Two things that implies: channels geo-blocked from here (BBC, ITV and many African broadcasters) show as offline even though they work locally, and a stream can pass a server-side probe yet still fail in a browser — for codec or CORS reasons the probe cannot see. Treat the numbers as a good estimate, not a guarantee.
