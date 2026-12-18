# Verification record — CKB Pudge testnet

Captured from the running gateway and the two live FNN v0.10.1 nodes on CKB Pudge testnet (Fibt).
Machine-readable evidence with raw RPC calls, balance snapshots, timings and protocol bounds:
[`evidence/live-proof-evidence.json`](evidence/live-proof-evidence.json). The same data is served live at
`GET /api/proof` and rendered at `/#/proof`.

## Network and channel

| Field | Value |
|---|---|
| Network | CKB Pudge testnet |
| Currency | Fibt · demo notional 1 Fibt = $100 (no real-money value) |
| FNN version | 0.10.1 |
| Hold hash algorithm | sha256 (explicit; FNN default is CkbHash) |
| Hold final expiry | `final_expiry_delta` = window + 10 min · FNN bounds 160 min–14 days · max delivery window 13.99 days |
| Channel | `0x430f748e477bc5ce3f00d634ada15201007d37ebfdfd8ef942253543e6eef12f` |
| Funding outpoint | `0xb04f39a843bbc7eb8f9917ce9f0cb669d459cea1ac7e6314c83bc0f4468b28c800000000` |
| Seller node (payee) | `03ffecf86b900d6e2f04a43321d3d993463e0c18bc8d7f5be6ade7d079a4a98d53` |
| Demo payer node (bond recipient) | `0371a8e875ccb1e37fe3f0d038e4bb2480aa199ad5ba03246fca4a0181b9634392` |
| Gateway signing key (ECDSA P-256) | `MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAExN8MDklHmKsM5yKsBcs7aZbF4a3aJlGob9jMSM2ibzi2LrmDYIZ37j1O08ySzlbxL8CvtyYDCE3XMS6Q8psFkg==` |

## Showcase sales on the live gateway

### Settled on buyer confirmation (6 sales · $1,285)

| Sale | Mode · final expiry | Price | Payment hash H | Revealed preimage R | Result |
|---|---|---|---|---|---|
| `sal_7ebca512512d` AirPods Pro (2nd gen) — boxed, sealed | meetup · 160 min | $120 · 1.2 Fibt | `0x7a4f7cbc523b17f1ec8d85ae33f15f188fbdafdefa8f53ee29cf2192009ff741` | `0x0f6ed28e6718fb807bf636242d59468b1d082fa591418343c5db52030c104899` | Paid / Success |
| `sal_c077a2197197` Sony WH-1000XM5 headphones | shipped · 2890 min (48h10m) · DHL Express `JD0146000034891234` | $200 · 2 Fibt | `0xed12f8915bfdcac22dc27fb9f152b006ff8c5dfd1be717338f882ca91f175353` | `0xc46a127513eae6a96385c3c3cd519cb432d5981315865a7bf596f6eb9ede900b` | Paid / Success · signed shipment proof verified |
| `sal_3e37c2c347a2` iPhone 13 128GB — Midnight | meetup · 250 min (4h10m) | $450 · 4.5 Fibt | `0x1665c707d5a470e20fae8b93fd65800d498e528d276d7c8c0ad366ae0b26f158` | `0x0d523fb785e801838aeb751082f93a9ac699b2f3d0a1c56fafa3f2247abc8671` | Paid / Success |
| `sal_5c269ef8423f` Nike Air Force 1 ’07 — UK 9 | shipped · 2890 min · GIG Logistics `GIG-88421973-NG` | $85 · 0.85 Fibt | `0x6137064ec7b90854370745fc8e2ea3c8a1e6754c7e6fc48257a5d39eb762d978` | `0xf0dc3fa6bc1338ebe5ef41655ccaec2fbf2e138d13a3a77771da54151c8ec57a` | Paid / Success · signed shipment proof verified |
| `sal_6cf9c3ac621c` Nintendo Switch OLED — boxed, complete | meetup · 160 min (created in the demo film) | $150 · 1.5 Fibt | `0x3e74a75134c8aa3db96ac28ddada03c5dc8a8b9fe3dafc946a6f5e5109b73f8c` | `0x33bd6bcd7b26486f1f778c943634bd6e493ea983954400d1010ba0c0a563dff7` | Paid / Success |
| `sal_5534d9075e33` Canon EOS M50 camera + kit lens | shipped · 2890 min · DHL Express `JD0146000034891234` (created in the demo film) | $280 · 2.8 Fibt | `0x181c6987719a9c866179dc7b4b77e23d30a4318882e1c83bacc4ebb612384933` | `0x77e69d269888ec8d4dcd5fb1faba3a2ca2256dfc78209d58241c8ac42b3b8310` | Paid / Success · signed shipment proof verified |

One further shipped sale, `sal_7ee9e08e556e` (Canon EOS M50, $280, DHL Express `JD0146000034891234`), remains in `shipped — awaiting confirmation`; its signed shipment proof is published and it was created during the demo-film recording.

Each sale carries channel snapshots showing the hold (`payer.offered_tlc_balance` and
`payee.received_tlc_balance` +price, both `local_balance` unchanged) and settlement (`payee.local_balance`
+price, `payer.local_balance` −price, TLC balances back to baseline). The proof console re-computes
`SHA-256(R) = H` in the browser for every settled sale. The 48h-window sales carry
`final_expiry_delta = 173,400,000 ms` (2890 min), confirmed in the invoice’s
`final_htlc_minimum_expiry_delta` attribute; the 4h-window sale carries 15,000,000 ms (250 min); the short-window
sales carry FNN’s 160-minute minimum.

### Ghost delivery expiry + bond keysend — `sal_c52ffe7338f6` ($60, 20-second window)

- Hold invoice `H = 0x5c9d6825118cd48c494215c474ccb71280e9b498fcbb2f213c2620d608577ebf`: `Received` → deadline
  passed with no shipment → `cancel_invoice` → invoice `Cancelled`, payment `Failed / InvoiceCancelled`
  (`refundMechanism = cancel_invoice`).
- No reverse payment: the held TLC capacity returned to the payer.
- Seller bond **$6 · 0.06 Fibt** slashed via keysend `Success`:
  `0x735b57c35383d78bdcf9454b2c69490785873ab05380a8db8b688ae150e1ca00` (`reason = ghost_delivery`).
- Channel snapshots show payer `offered_tlc_balance` −0.6 Fibt, payer `local_balance` +0.06 Fibt and seller
  `local_balance` −0.06 Fibt.
- Timings recorded on the sale: deadline → cancel call 304 ms (scheduler tick), `cancel_invoice` RPC 2.1 ms,
  cancel → `Cancelled` 2.9 ms, cancel → payer `Failed` 57 ms, bond keysend RPC 15.5 ms, keysend → `Success`
  140.2 ms, **deadline → bond slashed 722 ms**.

### Second ghost delivery — `sal_75a79f14c79b` ($60, 20-second window, created in the demo film)

- Hold invoice `H = 0xc9b4dbc024bd894e1a81cb36be55e187ca528c990f2c26d42f26ff3d5d101b69`: `Received` → deadline
  passed → `cancel_invoice` → `Cancelled`, payer payment `Failed / InvoiceCancelled`, bond **0.06 Fibt** keysent
  `Success` (`0x830375d4978eeb70ae082729e065f9e99eb4c63ffd8f430a23991d825243df4e`).

### Buyer cancel before handover — `sal_e0bff903033d` ($90, meetup)

- Hold invoice `H = 0xfd221f11328baec9d186858397a607aa3af5a7da47b646736b4fa17870f570c8`: `Received` →
  `cancel_invoice(buyer)` → invoice `Cancelled`, payment `Failed / InvoiceCancelled`, bond left `active`.
- Timings: `cancelRpcMs` 1.6 ms, handler 147.5 ms.

### Measured timings on the showcase state

| Stage | n | Median | Range |
|---|---|---|---|
| `settle_invoice` RPC | 6 | 1.7 ms | 1.3–8.9 ms |
| Confirm handler → HTTP response | 6 | 1.8 ms | 1.4–9.0 ms |
| Background finalization (statuses + snapshot + persist) | 6 | 103.9 ms | 59–178.9 ms |
| Deadline → cancel call | 2 | 202.5 ms | 101–304 ms |
| `cancel_invoice` → `Cancelled` observed | 2 | 2.4 ms | 1.9–2.9 ms |
| Cancel → payer `Failed` | 2 | 58.5 ms | 57–60 ms |
| Bond keysend RPC | 2 | 23.6 ms | 15.5–31.7 ms |
| Keysend → `Success` poll | 2 | 141 ms | 140.2–141.7 ms |
| Deadline → bond slashed (gateway path) | 2 | 637.5 ms | 553–722 ms |

Testnet on one VPS channel at demo scale; not a benchmark.

## Automated test results

- `npm test` — **9/9 unit tests passing**: amount/shannon conversion; invoice status parsing;
  `final_expiry_delta` bounds (160 min minimum, 14 d maximum, window + 10 min, 1,209,000 s window cap); secret/hash
  helpers and browser↔server SHA-256 agreement; order-independent `stableStringify`; ECDSA key persistence and
  tamper rejection; server-signed shipment proof verified and tampered variants rejected in browser WebCrypto;
  photo validation accepting real JPEG/PNG/WebP data URLs and rejecting SVG, MIME mismatches, random bytes and
  oversized images; photo-list count/total limits.
- `npm run e2e` — **64/64 checks passing** in Chromium against a scratch live gateway and the two live FNN
  nodes. Highlights:
  - home renders the digital-trade hero, scam stats, platforms, fake-transfer mock and photo/category-art cards;
    how page renders protocol, lifecycle and FAQ;
  - seller creates a $120 meetup sale via the form with an uploaded demo photo (compressed to JPEG, previewed as
    cover); `finalExpiryDeltaMs = 9,600,000`; share/WhatsApp link present; QR hidden before funds are locked;
  - buyer accepts: browser generates `R`, only `H` sent, hold invoice `Open` (`new_invoice`, `sha256`, window +
    margin); pays: `Received`, payer `offered_tlc_balance` +1.2 Fibt, payee `received_tlc_balance` +1.2 Fibt,
    payee `local_balance` unchanged; seller desk shows proof of funds + saveable QR (PNG data URL);
  - buyer confirms via UI (recap dialog accepted): `settle_invoice → Paid`, payment `Success`, 1.2 Fibt moves
    payer → payee, receipt badges verify `SHA-256(R) = H` and Fiber payment `Success`, seller desk shows payout;
  - shipped $200 sale: courier/tracking/note signed; proof verified in Node and browser; wrong preimage rejected
    (`400 hash_mismatch`, funds stay `shipped`); buyer confirms → settled;
  - ghost $40 sale with 20-second window: real expiry cancels hold, bond keysend with balance deltas, timings +
    single keysend recorded; buyer page shows refund receipt;
  - buyer cancel before shipment: `Cancelled`, no bond slash;
  - dispute on a 20-second sale stays `held` past deadline with the bond active; buyer confirms → settled;
  - new: invalid SVG photo and more than 3 photos rejected (`400 bad_photos`); seller refund returns the held
    funds with `cancelReason = seller_refunded`, no bond slash and no keysend; buyer dispute with note + photo
    stores `disputeEvidence`; seller desk shows evidence, response and refund controls; seller response posts
    note + photo; seller refund resolves a disputed `shipped` sale (cancel at `Received`, bond still active);
    buyer sees the seller-refund message and note; home cards render photo/category art;
  - invariants: invalid payment hash, pay before accept, confirm before locked, price range, window above the
    FNN 14-day cap rejected, cannot ship settled/meetup sale;
  - 3-hour-window sale pins `final_expiry_delta = 11,400,000 ms`; the `new_invoice` params and FNN attrs both
    show `0xadf340`; unpaid invoice cancelled cleanly;
  - API confirm returns immediately (`settled`, `settleRpcMs` 1.3 ms, `confirmHandlerMs` 1.3 ms); background
    finalizer completes (`finalizeMs` 60.5 ms, `Paid / Success`); repeat confirm `alreadySettled`; two
    concurrent confirms → one `ok`, one `409`, exactly one `settle_invoice` RPC;
  - proof page renders truth matrix, signed proofs, ghost slash and measurements; `/api/proof` exposes protocol
    bounds and timing aggregates; zero console/page errors.
- `npm run e2e:offline` — **14/14 checks passing**: service worker controlling the page; offline reload keeps
  the seller desk + QR and the buyer page with an “Offline — showing last known state” banner; offline release
  tap is blocked with a toast and the sale stays `held`; reconnecting hides the banner on both pages; zero page
  errors; no horizontal overflow at 390px on `/`, `/#/sell`, `/#/proof`, `/#/how`, a settled sale and a held
  seller desk; mobile header keeps all three primary links visible; primary buttons ≥32px tall spot check (44px
  targets on share/presets via CSS).

The new photo/refund/dispute checks ran against a scratch gateway with fresh state, so the live showcase evidence
above is unchanged. `scripts/e2e.mjs` writes `shots/e2e-evidence.json` by default; set
`EVIDENCE_PATH=docs/evidence/live-proof-evidence.json` to overwrite the live showcase evidence deliberately.

## How to reproduce

See [`OPERATIONS.md`](OPERATIONS.md). With the two FNN nodes and channel running:

```bash
cd /root/vouch-market
npm install && npm test
npm run build
npm run gateway          # :8793
npm run e2e              # scratch gateway expected on :8793 or BASE_URL override
npm run e2e:offline      # scratch :8794 with a few paid sales
node scripts/seed.mjs    # against a fresh live state
node scripts/screenshots.mjs
```
