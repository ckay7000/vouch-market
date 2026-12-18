# Developer guide

Reference for running Vouch locally, calling the API and finding your way around the codebase. For the product
story start with the [README](../README.md); for the protocol and component design see
[PROTOCOL.md](PROTOCOL.md) and [ARCHITECTURE.md](ARCHITECTURE.md).

## Requirements

- Node.js 22+
- For live Fiber flows: two FNN v0.10.1 nodes on CKB Pudge testnet joined by a `ChannelReady` channel (see
  [OPERATIONS.md](OPERATIONS.md)). The payee node is the seller/invoice issuer; the operator-funded payer node is
  the labelled testnet demo wallet and bond recipient.

## Run locally

```bash
npm install
npm test                 # 9 unit tests
npm run build
npm run gateway          # serves the app and API on http://127.0.0.1:8793
npm run dev              # Vite dev server on :5292, proxying /api to :8793
npm run e2e              # 64 browser + live-Fiber checks (needs a running gateway and FNN nodes)
npm run e2e:offline      # 14 offline + mobile checks (needs a scratch gateway on :8794)
```

Both suites run against a running gateway and the two FNN nodes. For a non-destructive run, start a scratch
gateway on another port and point the suites at it:

```bash
mkdir -p /root/vouch-market-data/e2e-dir
PORT=8794 VOUCH_DATA_PATH=/root/vouch-market-data/e2e-dir/state.json node server/gateway.mjs &
BASE_URL=http://127.0.0.1:8794 npm run e2e
BASE_URL=http://127.0.0.1:8794 npm run e2e:offline
```

- **Seed the showcase:** `BASE_URL=http://127.0.0.1:8793 node scripts/seed.mjs` against a fresh state file.
- **Refresh screenshots and evidence:** `node scripts/screenshots.mjs`.
- **Demo film recording:** `scripts/record-video.mjs` drives the live site; the finished film lives in
  `public/vouch-market-demo.mp4`.
- **Deploy and recover:** [OPERATIONS.md](OPERATIONS.md) covers topology, tunnel rotation, backups and liquidity.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8793` | Gateway listen port |
| `VOUCH_PAYEE_RPC` | `http://127.0.0.1:8237` | Seller/payee FNN node RPC |
| `VOUCH_PAYER_RPC` | `http://127.0.0.1:8227` | Demo payer FNN node RPC |
| `VOUCH_DATA_PATH` | `/root/vouch-market-data/state.json` | Persisted JSON state |
| `VOUCH_SIGNING_KEY` | `/root/vouch-market-data/signing-key.json` | Gateway ECDSA P-256 key (created on first start) |
| `VOUCH_CURRENCY` | `Fibt` | Fiber invoice currency |
| `VOUCH_SHANNONS_PER_UNIT` | `100000000` | Shannons per Fibt |
| `VOUCH_NOTIONAL_USD_PER_FIBT` | `100` | Demo notional (`1 Fibt = $100`) |
| `VOUCH_SCHEDULER_MS` | `1000` | Reconciliation and deadline-expiry interval |
| `VOUCH_DEMO_DAILY_MAX_UNITS` | `100` | Daily cap for the labelled testnet demo wallet |
| `VOUCH_PAY_EXPIRY_SECONDS` | `604800` | Hold invoice payment expiry (7 days) |
| `VOUCH_PEER_N1_TO_N2` / `VOUCH_PEER_N2_TO_N1` | `/ip4/127.0.0.1/tcp/8238` / `:8228` | Multiaddrs used to reconnect peers |
| `VITE_API_URL` | unset | Gateway origin for split deployments (Vercel frontend + tunnel gateway) |
| `VITE_PUBLIC_ORIGIN` | unset | Public origin encoded into handover QR links (defaults to the current page origin) |

Copy [`.env.example`](../.env.example) to get started.

## API reference

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/health` | Gateway, node, channel and signing-key status |
| `POST` | `/api/sales` | Create a protected sale: `title`, `priceUsd` ($5–$1,000), `mode` (`meetup` or `shipped`), `deliveryWindowSeconds` (10 s–14 d minus 10 min), `sellerName`, optional `description`, `category`, `sellerHandle`, `sellerCity`, `buyerName`, `photos` (array of up to 3 JPEG/PNG/WebP base64 data URLs, each ≤ 300 KB decoded, total ≤ 800 KB; request body ≤ 2 MiB) |
| `GET` | `/api/sales` | Recent sales and stats (summaries include `coverPhoto`, not full photo lists) |
| `GET` | `/api/sales/:id` | Full sale state, photos, evidence, timings, `sellerRecord` and computed permissions |
| `POST` | `/api/sales/:id/accept` | Buyer sends `paymentHash` (`H`) and optional `buyerName`; the hold invoice is issued with `final_expiry_delta` |
| `POST` | `/api/sales/:id/pay-demo` | Labelled testnet demo wallet pays the hold invoice via `send_payment` |
| `POST` | `/api/sales/:id/ship` | Shipped-mode seller submits `courier`, `tracking`, `note` → signed shipment proof |
| `POST` | `/api/sales/:id/confirm` | Buyer reveals `R`; `settle_invoice` runs, the response returns immediately, and statuses plus the balance snapshot finalize in the background |
| `POST` | `/api/sales/:id/cancel` | Buyer cancels before handover or shipment → `cancel_invoice`, no bond slash |
| `POST` | `/api/sales/:id/refund` | Seller refunds while `awaiting_payment`, `held` or `shipped` (`note` optional) → `cancel_invoice`, `cancelReason: seller_refunded`, no bond slash |
| `POST` | `/api/sales/:id/dispute` | Buyer pauses auto-refund for review: `note` and optional `photos` (up to 2, ≤ 220 KB each) while funds stay locked |
| `POST` | `/api/sales/:id/dispute-response` | Seller responds once while a dispute is open: `note` and/or 1 photo |
| `GET` | `/api/proof` | Network, protocol bounds, measured timings, channel, signing key, stats, scope matrix and all sales with evidence (listing photos omitted) |

Sale statuses: `awaiting_buyer → awaiting_payment → held → shipped → settled` (meetup sales settle from `held`
without `shipped`), with terminal `cancelled` (`buyer_cancelled`, `seller_refunded`, `invoice_expired`) and `failed`
(`ghost_delivery`, refunded and bond slashed). `GET /api/sales/:id` also returns `canAccept`, `canPay`, `canShip`,
`canConfirm`, `canCancel`, `canDispute`, `canRefund` (seller), `canRespondDispute` (seller) and `canSettle`, plus
a `sellerRecord` aggregate computed from sales with the same seller handle. See
[ARCHITECTURE.md](ARCHITECTURE.md) for endpoint behaviour, state transitions and failure handling; security
properties are in [SECURITY.md](../SECURITY.md).

## Repository layout

```
server/
  gateway.mjs          API, sale state machine, scheduler, evidence, proof API, static hosting
  fiber.mjs            FNN JSON-RPC client (hold invoices, settle, cancel, keysend, payment/channel polling)
  signing.mjs          Gateway ECDSA P-256 identity and canonical shipment-proof payloads
  media.mjs            Photo validation (count/size caps + JPEG/PNG/WebP magic-byte checks)
src/
  main.js, style.css   hash router and design system
  market.css           marketplace view styles
  lib/                 api.js · crypto.js · ui.js · photos.js (browser compression + category artwork)
  views/               home · sell · sale (buyer + seller desk) · proof · how · notfound
public/
  sw.js                service worker (app shell + last-known state; never caches /api)
  vouch-market-demo.mp4 / poster / og.jpg / favicon.svg
tests/
  core.test.mjs        9 unit tests
  fixtures/            demo listing photo used by e2e
scripts/
  e2e.mjs              64 browser + live-Fiber checks (writes shots/e2e-evidence.json; set EVIDENCE_PATH to override)
  offline-test.mjs     14 offline + mobile checks
  seed.mjs             seeds the showcase sales
  screenshots.mjs      refreshes docs/screenshots and docs/evidence
  record-video.mjs     records the demo film on the live site
docs/
  ARCHITECTURE.md · PROTOCOL.md · VERIFICATION.md · TESTNET-STATUS.md · OPERATIONS.md
  evidence/ · screenshots/
```

## Testing

- **Unit (`npm test`, 9 tests):** amount/shannon conversion, invoice status parsing, `final_expiry_delta` bounds
  (160 min minimum, 14 d maximum, window + 10 min, 1,209,000 s window cap), secret/hash helpers and browser↔server
  SHA-256 agreement, order-independent `stableStringify`, ECDSA key persistence and tamper rejection,
  server-signed shipment-proof verification in browser WebCrypto, and photo data-URL validation (magic bytes,
  MIME mismatch, SVG rejection, count/size/total caps).
- **End-to-end (`npm run e2e`, 64 checks):** Chromium against a live gateway and live FNN nodes — meetup and
  shipped flows, photo upload/preview/compression/display, seller track record, handover QR, browser-generated
  `R`, `Received` balance deltas, fast settlement and background finalization, ghost expiry and keysend bond,
  buyer cancel, seller refund, dispute pause plus photo evidence and seller response/refund from `shipped`,
  `final_expiry_delta` enforcement, concurrent confirm and invariants, proof console, zero console errors.
- **Offline and mobile (`npm run e2e:offline`, 14 checks):** service worker control, offline seller QR and buyer
  page, blocked release while offline, reconnect, 390px overflow across main routes, mobile nav and tap targets.

Full results, timings and recorded evidence are in [VERIFICATION.md](VERIFICATION.md) and
[`evidence/live-proof-evidence.json`](evidence/live-proof-evidence.json).
