# Architecture

## Components

1. **Browser application** (Vite, vanilla JS, WebCrypto) — generates the buyer secret `R`, computes
   `H = SHA-256(R)`, generates the handover QR, and verifies the ECDSA-signed shipment proof and settlement
   receipt.
2. **Vouch gateway** (Node 22, ESM, no runtime dependencies) — sale state machine, FNN JSON-RPC calls, ECDSA
   signing identity, one-second scheduler, evidence + timing log, proof API, static hosting.
3. **Fiber nodes** — two FNN v0.10.1 nodes on CKB Pudge testnet joined by a `ChannelReady` channel. Payee
   (seller / issuer) issues hold invoices and pays bond keysends; payer (operator-funded demo wallet node) pays
   holds and receives bond keysends. In production the seller runs their own node; the demo gateway operates both.

```
Browser ── HTTPS/JSON ──▶ Gateway ── JSON-RPC ──▶ Payee FNN (hold invoices, settle, cancel, keysend bond)
   ▲                        │                        ▲
   └──── WebCrypto ─────────┘                        │ Fiber channel (Fibt, Pudge)
                                                     ▼
                                  Payer FNN (pays invoices, receives bond)
```

## Sale model (`state.json`)

```
sale {
  id, seq, title, description, category, mode: meetup|shipped,
  photos: [dataUrl, ...],                     // up to 3 compressed JPEG/PNG/WebP data URLs (validated by decoded bytes)
  priceUsd, priceFibt,                         // priceFibt = priceUsd / notionalUsdPerFibt
  bond { usd, fibt, status: active|slashed, slash, attempts },
  seller { name, handle, city, initials, color },
  buyer { name } | null,
  status: awaiting_buyer|awaiting_payment|held|shipped|settled|cancelled|failed,
  createdAt,
  paymentHash, invoiceAddress, invoiceStatus, invoiceFinalStatus,
  deliveryWindowSeconds, finalExpiryDeltaMs, deadlineAt, heldAt, shippedAt, settledAt, cancelledAt, failedAt, cancelReason, cancelNote,
  refundMechanism: cancel_invoice|tlc_expiry|null,
  payment { demoWallet, paymentHash, status, startedAt, label, preimage, feeShannons, failedError },
  shipment { courier, tracking, note, shippedAt },
  shipmentProof { alg, payload, signature, publicKeySpkiB64, dataHash, data, at },
  revealedPreimage, paymentFinalChecked,
  timings { payDemoMs, settleRpcMs, confirmHandlerMs, finalizeMs, paymentFinalAt, deadlineToCancelStartMs,
            cancelRpcMs, cancelToCancelledMs, cancelToFailedMs, keysendRpcMs, bondPollMs, slashMs,
            deadlineToBondSlashedMs, tlcExpired, cancelHandlerMs },
  bond { ..., pendingPaymentHash },
  disputedAt, disputeNote, disputeEvidence { note, photos[], at, by } | null, disputeResponse { note, photos[], at, by } | null,
  evidence { rpc[], balances[] }, errors[]
}
```

Derived in `publicSale()`:

```
computed {
  canAccept, canPay, canShip, canConfirm, canCancel, canDispute, canRefund, canRespondDispute, canSettle, bondSlashed
}
links { buyer, seller, handoverQr }
statusLabel, notional, deadlineRemainingMs, sellerRecord
```

`sellerRecord` aggregates sales with the same seller handle (or name when no handle): completed settled sales,
`settledVolumeUsd`, `ghostRefunds`, `cancelled`, `disputes`, `bondSlashes`, `memberSince`. It is demo/testnet
reputation derived only from gateway state, not KYB.

Internal `_settling`, `_cancelling`, `_slashing` flags are stripped from public output.

## Gateway behaviour (`server/gateway.mjs`)

### Pricing and terms

- `priceUsd` is an integer 5–1000; `priceFibt = usdToFibt(priceUsd)` at `NOTIONAL_USD_PER_FIBT` (default 100), so
  `$120 = 1.2 Fibt`.
- Seller bond: `max(5, round(priceUsd * 0.1))` USD, converted to Fibt the same way.
- Delivery window: 10 seconds to `MAX_DELIVERY_WINDOW_SECONDS` = 1,209,000 s (14 days minus the 10-minute
  margin; FNN caps `final_expiry_delta` at 14 days). Default 24h meetup, 5 days shipped. Pay expiry for an unpaid
  hold invoice defaults to 7 days.
- `finalExpiryDeltaMs = computeFinalExpiryDeltaMs(window)` = `max(9,600,000 ms, min(1,209,600,000 ms,
  window*1000 + 600,000 ms))` — FNN's 160-minute minimum applies to short windows; longer windows get
  window + 10 min so the hold TLC always outlives the app deadline.
- Demo wallet daily cap: 100 Fibt.

### Creating a sale (`POST /api/sales`)

Validates title (≥ 3 chars), price range, mode, window, seller name, and optional `photos` through
`server/media.mjs`: at most 3 base64 image data URLs, each decoded ≤ 300 KB (total ≤ 800 KB), with the declared
MIME matching a JPEG, PNG or WebP magic header; SVG and arbitrary payloads are rejected. Pins terms, stores
photos, logs `sale_created` (including `photoCount`, never photo bytes), takes a balance snapshot. Status is
`awaiting_buyer`.

### Acceptance (`POST /api/sales/:id/accept`)

Requires `awaiting_buyer` and a valid 32-byte `paymentHash` produced by the buyer browser. Calls the payee node:

```json
{"method":"new_invoice","params":[{
  "amount":"0x…","currency":"Fibt",
  "description":"Vouch · <title> · <saleId>",
  "expiry":"0x…","final_expiry_delta":"0x…","payment_hash":"0x…","hash_algorithm":"sha256"
}]}
```

`final_expiry_delta` is sent as a hex quantity of milliseconds (`computeFinalExpiryDeltaMs`). FNN v0.10.1 echoes
it in the invoice attribute `final_htlc_minimum_expiry_delta`. Stores `invoiceAddress` and `invoiceStatus: Open`,
optional `buyerName`, logs the RPC call (hash only, plus an invoice-address prefix and returned attrs), and takes a
snapshot. Status becomes `awaiting_payment`.

### Demo payment (`POST /api/sales/:id/pay-demo`)

Calls the payer node `send_payment({ invoice })`; polls the payee invoice to `Received` (or `Paid`). On
`Received`, sets `held`, `heldAt`, `deadlineAt = heldAt + deliveryWindowSeconds * 1000`, snapshots balances and
increments the demo spend counter. The raw `invoiceAddress` is also exposed on the page so any Fiber wallet can
pay it instead.

### Shipment (`POST /api/sales/:id/ship`)

Requires `held`, `shipped` mode, non-empty `courier` and `tracking`, optional `note` (≤ 300 chars). Builds:

```
data      = { courier, tracking, note, shippedAt: ISO-8601 }
dataHash  = SHA-256(stableStringify(data))
payload   = vouch-market:shipment-proof:v1|<saleId>|dataHash|<at>
signature = ECDSA-P256-SHA256(payload)            // IEEE P1363, base64
```

Stores `shipment` and `shipmentProof` (including `publicKeySpkiB64`), logs `sign_shipment_proof`, sets status
`shipped`.

### Confirmation and settlement (`POST /api/sales/:id/confirm`)

Allowed while `held` or `shipped`; idempotent on an already-settled sale with a preimage (`200 alreadySettled`).
While `_settling` is set a second confirm gets `409 settle_in_progress`. A settled record without a persisted
preimage (crash recovery) accepts a matching `R` to restore it. Checks
`SHA-256(hexToBytes(R)) === paymentHash`; a mismatch logs `verify_secret { ok: false, error: 'hash_mismatch' }`
and returns `400` without touching the invoice. On match (fast path):

1. Set `_settling = true` **before** awaiting `settle_invoice({ payment_hash, payment_preimage: R })` — this
   fences concurrent confirm, cancel, dispute and expiry paths.
2. Record `timings.settleRpcMs`; log `settle_invoice`.
3. Set `status = settled`, `settledAt`, `revealedPreimage = R`, `invoiceStatus = Paid`, `timings.confirmHandlerMs`,
   persist, then send the `200` response immediately (`settling: !paymentFinalChecked`).
4. `finalizeSettlement(sale)` runs in the background: waits for `get_invoice → Paid` and payer
   `get_payment → Success` (adaptive 50–250 ms polling, 6 s timeout), stores final statuses/preimage/fee, logs
   both RPC calls, takes and pushes a channel snapshot, sets `paymentFinalChecked = true` only when
   `Success + Paid`, records `timings.finalizeMs` / `paymentFinalAt`, clears `_settling` and persists.
5. If the finalizer fails or the process restarts, `reconcileSale` retries the settled-but-not-final check and
   pushes the snapshot before marking `paymentFinalChecked`.

### Deadline expiry and bond slash (`ghostRefund` / `slashBond`)

The scheduler runs every second (`reconcileAll`), with per-sale locks and `_settling` / `_cancelling` / `_paying`
guards.

- On `held` sales, `reconcileSale` reads `get_invoice` and also `payer.get_payment(paymentHash)`:
  - invoice `Received` + payer payment `Failed` → the hold TLC already expired at protocol level (only possible
    if the service was offline past `final_expiry_delta`); past the deadline and not disputed →
    `ghostRefund` with `refundMechanism = 'tlc_expiry'`.
  - invoice `Received` past `deadlineAt`, not disputed → `ghostRefund`.
  - invoice `Cancelled` without an in-flight refund → `cancelled_on_node` (no slash, for
    manual review); unexpected `Paid` → recorded anomaly.
- `ghostRefund`:
  1. Pre-check invoice + payer payment. If the TLC is still active, call `cancel_invoice({ payment_hash })`,
     wait for `Cancelled` (50 ms adaptive polling), record `deadlineToCancelStartMs`, `cancelRpcMs`,
     `cancelToCancelledMs`. If payer payment is already `Failed`/`Expired`, skip the cancel and record
     `timings.tlcExpired = true`.
  2. Set `failed`, `cancelReason = 'ghost_delivery'`, `failedAt`, `refundMechanism`, `invoiceFinalStatus`, and
     persist immediately.
  3. Launch the payer `get_payment → Failed` wait in parallel with the bond payout; write a snapshot waited to
     reflect the released TLC (`snapshotAfterTlcRelease`).
  4. `slashBond(sale, 'ghost_delivery')`: keysend `send_payment({ target_pubkey: payerPubkey, amount:
     shannons(bondFibt), keysend: true })` from the payee node; persist `bond.pendingPaymentHash` **before**
     polling; wait for `get_payment → Success` (50 ms adaptive polling, 10 s), record `keysendRpcMs` and
     `bondPollMs`; wait for a snapshot that reflects the bond transfer (`snapshotAfterBondMove`); atomically
     record `bond.status = 'slashed'` + `bond.slash` (reason, amount, USD, payment hash, fee, pubkeys, timestamp)
     and clear `pendingPaymentHash`.
  5. Write `timings.deadlineToBondSlashedMs`.
- `slashBond` crash safety: `_slashing` is set before any await. If `bond.pendingPaymentHash` exists on entry, it
  is checked once with `get_payment`: `Success` → record the slash from that payment; `Failed` → clear and allow
  a retry; anything else → record an error and **do not resend**.
- Failed sales whose slash did not complete are retried by `reconcileAll` up to three attempts (attempts are
  persisted; the pending hash rule prevents a second keysend).
- No reverse payment is made: cancelling at `Received` releases the held TLC capacity back to the payer.

### Protocol backstop when the service is offline

- Every hold invoice is created with `final_expiry_delta` = delivery window + 10 min (FNN bounds 160 min–14 days;
  delivery windows capped to 14 days minus 10 min), so the TLC outlives the app deadline.
- Normally the gateway scheduler cancels at the deadline within a second. If the service is offline past the
  final expiry, FNN expires the hold TLC and the payer payment becomes `Failed` while `get_invoice` can still read
  `Received`. On restart reconcile cross-checks `payer.get_payment`; past the deadline it runs `ghostRefund`
  with `refundMechanism: 'tlc_expiry'` (no cancel needed) and still slashes the bond.

### Cancel, seller refund and dispute

Shared `refundSale(sale, { by, reason, note })` handles both buyer cancel and seller refund: it sets
`_cancelling` (confirm rejects with `409 cannot_confirm` until it clears), cancels the hold at `Received` (or the
unpaid invoice), waits for `Cancelled`, sets `cancelled`, `cancelReason` (`buyer_cancelled` or `seller_refunded`),
optional `cancelNote`, polls payer payment `Failed`, logs `cancel_invoice(buyer|seller)` + `get_payment`, and
snapshots. No bond slash.

- `POST /cancel` (buyer): allowed on `awaiting_payment` or `held`.
- `POST /refund` (seller): allowed on `awaiting_payment`, `held` or `shipped`; optional `note` (≤ 300 chars).
  Used to refund voluntarily or resolve a dispute; never slashes the bond.
- `POST /dispute` (buyer): allowed on `held` or `shipped` before any existing dispute. Stores `disputedAt`,
  `disputeNote` (≤ 600 chars) and `disputeEvidence { note, photos, at, by }` with up to 2 validated photos
  (≤ 220 KB each, ≤ 400 KB total). Logs `dispute_opened { autoRefundPaused: true, photoCount }`, snapshots. While
  disputed, the scheduler does not expire the sale; the buyer may still confirm to settle.
- `POST /dispute-response` (seller): allowed once on `held` or `shipped` while disputed; requires a note and/or
  one validated photo (≤ 220 KB); stores `disputeResponse { note, photos, at, by }`, logs `dispute_response`.
  Either the buyer confirms (settlement) or the seller refunds (`/refund`). There is no automated third-party
  resolver yet; a dispute that neither side resolves stays paused until one side acts.

### Reconciliation (`reconcileSale`)

- Skips sales with `_settling` or `_paying`; holds a per-sale lock from `locks`.
- `awaiting_payment`: reads `get_invoice`; on error it returns without changing state (a transient node error never
  flips a sale). If still `awaiting_payment` (pay-demo did not finish first), `Received` transitions to `held`
  (idempotent `heldAt`, deadline set, snapshot). `Open` past pay expiry calls `cancel_invoice` and only marks
  `cancelled / invoice_expired` after observing `Cancelled`; `Received` in that window becomes `held` instead.
  `Cancelled`/`Expired` marks `cancelled` with `invoice_expired`.
- `held`: skipped while `_cancelling`; reads `get_invoice` and `payer.get_payment`. If invoice is `Received` and
  payer payment is `Failed` (TLC expired at protocol level), past deadline and not disputed → `ghostRefund`
  (tlc_expiry path); before deadline → recorded anomaly. If `Received` past deadline (not disputed) → `ghostRefund`;
  state changes (Open/Expired) are persisted once. `Paid` while held → anomaly. `Cancelled` without an in-flight
  refund → `cancelled_on_node` (no slash). `Open`/`Expired` with payer payment `Failed` past deadline →
  `ghostRefund`.
- `shipped`: refreshes invoice status only (no auto-release; see the “Not yet built” list).
- `settled` and `!paymentFinalChecked`: fetches invoice + payment; logs RPC evidence and pushes a settle snapshot
  only when it observes `Paid + Success`, then sets `paymentFinalChecked`; partial changes are persisted once, not
  every tick.

### Persistence, evidence, HTTP

- Atomic JSON writes (`tmp` + rename, mode `0600`) to `VOUCH_DATA_PATH`; keys starting with `_` are stripped by a
  JSON replacer so runtime guards never persist, and they are also stripped on load.
- ECDSA key generated on first boot at `VOUCH_SIGNING_KEY` (mode `0600`).
- Evidence: `evidence.rpc` (timestamp, node, method, params, result summary; capped at 100) and
  `evidence.balances` (channel snapshots at created, accepted, held, settled, cancelled, dispute, bond slashed;
  capped at 24). `timings` holds stage durations and is exposed on every public sale; `/api/proof` aggregates
  median/min/max/n per timing. `/api/proof` omits listing `photos` to keep the payload lean; `/api/sales`
  summaries carry only a `coverPhoto`.
- HTTP: `node:http`, CORS `*`, JSON body limit 2 MiB (photos; up to 3 compressed uploads), rate limit 400
  requests/min/IP, static serving of `dist/` with SPA fallback. Peer reconnect at boot and every 60 s.
- FNN RPC calls use `AbortSignal.timeout(15000)` so a hung node cannot wedge the event loop or scheduler forever.

## Cryptography

| Item | Specification |
|---|---|
| Buyer secret `R` | 32 random bytes via WebCrypto `getRandomValues`, hex `0x…`, stored in buyer localStorage only |
| Payment hash `H` | `SHA-256(hexToBytes(R))`, sent to the gateway at acceptance |
| Hold hash algorithm | Explicit `sha256` (FNN defaults to CkbHash) |
| Hold TLC final expiry | `final_expiry_delta` = `max(160 min, min(14 d, window + 10 min))` in ms (hex quantity); FNN bounds 160 min–14 days; delivery windows capped to 14 d − 10 min |
| Shipment data hash | `SHA-256(stableStringify(data))` — object keys sorted recursively |
| Shipment payload | `vouch-market:shipment-proof:v1\|<saleId>\|<dataHash>\|<at>` |
| Signature | ECDSA P-256 / SHA-256, IEEE P1363 64-byte signature (base64); SPKI DER public key (base64) published |
| Browser verification | `verifyShipmentProof` imports the SPKI key, verifies the signature over the payload, checks the 4 payload fields, checks `saleId`/`dataHash`/`at`, and recomputes `dataHash` from the displayed data |
| Settlement check | `SHA-256(R) === paymentHash` in the gateway; re-verified in the buyer browser on the receipt |

## Frontend

- Vanilla JS with hash routing: `/`, `/#/sell`, `/#/sale/:id`, `/#/sale/:id/seller`, `/#/proof`, `/#/how`.
- Sale views poll every 1.5 s (paused while the tab is hidden) and re-render only when the state fingerprint
  changes (so typed form inputs are preserved); countdowns tick every 500 ms. After confirm, the view fast-polls
  every 250 ms for up to 5 s until `paymentFinalChecked`, showing a neutral “Confirmed · finalizing” receipt
  until then (never a premature failure or success badge).
- The seller desk renders a handover QR (`qrcode` library, bundled) only once the sale is `held`; it encodes
  `${VITE_PUBLIC_ORIGIN || location.origin}/#/sale/:id?handover=1`, shows the encoded URL, can be saved as PNG
  (`download` link to the data URL) and enlarged on tap. The buyer page shows the “scanned from the seller’s
  handover QR” banner only while `held`/`shipped`.
- Sharing: native `navigator.share` when available, a `https://wa.me/?text=` deep link, copy-with-fallback
  (`navigator.clipboard` → textarea + `execCommand` → long-press hint).
- Offline: `public/sw.js` precaches the shell and caches same-origin assets cache-first / navigations
  network-first with cached `/index.html` fallback; `/api` is never cached by the SW. Sale views cache a trimmed
  last-known snapshot in `localStorage` (`vouch-market:sale:v1:<id>`, max 8 entries). On a network/5xx poll
  failure the page keeps its DOM (and QR) and shows a sticky offline banner; mutations are blocked with a clear
  toast; `online`/visibility events trigger a refetch that clears the banner. Only a real `404` shows “Sale not
  found”.
- Buyer secret `R` is reused across Accept retries, shown in full with a copy button once accepted, and removed
  only after a successful confirm. Confirm and ship actions require a recap dialog; the ship form starts empty
  with an explicit “Fill demo sample values” helper.
- Listing photos are selected in the sell form, resized/re-encoded to JPEG (≤ 180 KB each, max 1100 px) in the
  browser by `src/lib/photos.js`, previewed/removed before submit, and rendered as a cover/gallery on the sale
  page and summary cards. Sales without photos get a generated category artwork. `src/lib/photos.js` also
  compresses dispute evidence (≤ 150 KB) for the buyer and seller response forms.
- The sale page shows a seller track-record card and an inline record on the accept card (completed settled sales,
  settled volume, disputes, bond slashes from the gateway). Seller desks can refund from `awaiting_payment`,
  `held` or `shipped`; disputes render evidence panels, a one-time seller response form, and both resolution paths.
  Cancelled buyer/seller cards and proof cards show the reason and optional note.
- The API client uses same-origin `/api` on localhost/127.0.0.1 so local builds never hit the deployed gateway;
  deployed builds use `VITE_API_URL` (the tunnel gateway origin).
- Verification runs asynchronously after render and fills dedicated badge rows (`#ship-verify`,
  `#receipt-verify`); the proof page checks every published preimage against its payment hash in-browser and
  shows protocol bounds and measured timings.
- Styling: `src/style.css` (shared design system) + `src/market.css` (marketplace hero, comparison cards,
  platform chips, sell form, sale/proof components, offline banner, measured timings, mobile nav, stacked
  lifecycle cards, 390/360/320px overflow fixes); fonts bundled via `@fontsource`.

## Failure handling

| Failure | Behavior |
|---|---|
| FNN unreachable at accept | `502 fiber_new_invoice_failed`; sale stays `awaiting_buyer` |
| Demo payment fails / invoice not Received | `502` with status; sale remains payable; `_paying` guard blocks concurrent pay/reconcile transitions |
| Ship on non-held / meetup sale | `409 not_held` / `409 not_shipped_mode` |
| Confirm before funds locked | `409 not_confirmable` |
| Concurrent confirm | first request holds `_settling`; second gets `409 settle_in_progress` or `200 alreadySettled`; exactly one `settle_invoice` |
| Confirm during a refund | `409 cannot_confirm` while `_cancelling` is set |
| Wrong preimage | `400 hash_mismatch`, logged; invoice stays `Received` |
| Bad photo / evidence upload | `400 bad_photos` (SVG, wrong magic bytes, MIME mismatch, too large, too many) |
| Buyer cancel after shipped/settled / while settling/refunding | `409 cannot_cancel` |
| Seller refund on settled/failed/cancelled | `409 cannot_refund` |
| Duplicate dispute response / response without dispute | `409 already_responded` / `409 no_dispute` |
| Bond keysend fails or outcome unknown | pending hash persisted before polling; unknown outcome is never resent; definitively failed attempts retry up to 3 |
| Gateway process killed mid-hold | scheduler catches up on restart via persisted payment hashes; if offline past `final_expiry_delta`, FNN TLC expiry returns the funds and reconcile detects the failed payer payment and still slashes the bond |
| Gateway killed mid-ghost/slash | persisted `pendingPaymentHash` lets the retry resume the same keysend instead of sending another |
| Gateway restart | state reloads, underscore guards stripped, scheduler reconciles via persisted hashes, peers reconnected |
| Peer disconnected | `send_payment` fails with `max outbound liquidity 0`; `connect_peer` loop restores the link |
| Signal drop at the meet | PWA shell + cached sale keep last-known state and QR; mutations blocked until reconnect |

## Scaling notes

For production: redundant gateways behind a shared database with scheduler ownership, process supervision
(systemd `Restart=always`) and external alerting, multiple seller nodes with liquidity sized per concurrent
hold exposure, monitoring on held TLC balances and deadlines, carrier tracking webhooks, a
dispute/arbitration workflow, stablecoin/fiat on-ramp with licensing, and a trustless CKB bond cell.
