# Ad Block DNS

A self-hosted, NextDNS-style ad blocker that runs on the **Cloudflare Workers free plan**. It is a DNS-over-HTTPS
resolver with a dashboard: blocklists, allowlist, denylist, per-device analytics and query logs. No Raspberry Pi and
no extra hardware.

**Live:** https://adblock-dns.alexalghisi.workers.dev · Lists: https://alexalghisi.github.io/adblock-dns/

![Dashboard preview](docs/preview.gif)

| Analytics                                | Mobile                                                            |
| ---------------------------------------- | ----------------------------------------------------------------- |
| ![Analytics](docs/desktop-analytics.png) | <img src="docs/mobile-logs.png" width="260" alt="Logs on mobile"> |

## Features

- RFC 8484 DNS-over-HTTPS endpoint (`GET` and `POST`) at `/dns-query/<device-name>`
- Blocklists: HaGeZi Multi PRO / LIGHT, HaGeZi Threat Intelligence, StevenBlack, LG webOS, Samsung, Apple, Xiaomi
  native trackers; updated daily
- Allowlist and denylist with subdomain matching; allowlist always wins
- Analytics per device: total and blocked queries, top blocked / allowed domains, searchable logs
- One-tap iOS / iPadOS / macOS configuration profile (`/apple.mobileconfig?device=iphone`)
- Blocked queries answer `0.0.0.0` / `::` (or `NXDOMAIN`), everything else goes to Cloudflare, Google, Quad9 or
  AdGuard upstream
- Password-protected dashboard, light and dark mode, fully responsive

## How it stays free

| Limit (free plan)          | How it is handled                                                                             |
| -------------------------- | --------------------------------------------------------------------------------------------- |
| 10 ms CPU per request      | Lists are stored pre-sorted; lookups binary-search the raw text, nothing is parsed at runtime |
| KV: 1,000 writes / day     | A list is rewritten only when its published version changes                                   |
| D1: 100,000 writes / day   | Queries are aggregated in memory and flushed as hourly upserts                                |
| Workers: 100,000 req / day | DoH clients cache answers by TTL; a household normally stays well below the limit             |

The sorting is done by the [`Blocklists`](.github/workflows/lists.yml) workflow, which publishes the lists to GitHub
Pages every day; the Worker's cron copies them into KV.

## Supported devices

| Device                                  | Works | How                                                             |
| --------------------------------------- | ----- | --------------------------------------------------------------- |
| iPhone, iPad, Mac                       | Yes   | Download the profile from the Setup tab                         |
| Windows 11                              | Yes   | DNS over HTTPS manual template                                  |
| Chrome, Edge, Brave, Firefox (any OS)   | Yes   | Secure DNS → custom provider                                    |
| Router, smart TV, Android "Private DNS" | No    | They need plain DNS or DNS-over-TLS, which Workers cannot serve |

YouTube video ads come from the same servers as the videos, so no DNS blocker (NextDNS, Pi-hole or this one) can
remove them.

## Deploy

```bash
npm ci
npx wrangler deploy                 # creates the KV namespace and D1 database on first deploy
npx wrangler secret put ADMIN_PASSWORD
```

Then open the Worker URL, sign in, and press **Update now** on the Blocklists tab once.

## Development

```bash
npm run check        # prettier, eslint, tsc, vitest
npm run dev          # local Worker with local KV and D1
npm run build:lists  # build the sorted lists into dist-lists/
```

## License

MIT
