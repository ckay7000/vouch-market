# Vouch protocol

## Roles and secrets

| Party | Holds | Never sees before the protocol calls for it |
|---|---|---|
| Buyer browser | `R` (32 random bytes), `H = SHA-256(R)` | — |
| Gateway | `H`, invoice details, shipment data, signatures, timing metrics | `R` until the buyer confirms (then it becomes the public preimage) |
| Seller desk | Sale terms, handover QR link, signed shipment proof | `H` only after acceptance; `R` until confirmation |
| Payee FNN node (seller/issuer) | Hold invoice keyed by `H` | `R` until the buyer reveals it |
| Payer FNN node (operator-funded demo wallet) | Payment record, channel capacity; receives bond keysends | — |
| Fiber / CKB Pudge | Channel balances, held TLC, settlement, TLC final expiry | — |

**Roles and demo payer.** In this demo the payer node is an operator-funded Fiber node so any visitor can try the flow.
“Paying channel” below means that node’s channel for demo payments. The seller bond keysend is sent to that same
demo payer node; if a buyer pays the raw hold invoice from an external wallet, the bond does not follow that
wallet (only the buyer’s TLC capacity returns on expiry).

## 1. Sale terms

The seller creates a sale with title, description, category, optional photos (up to 3 browser-compressed JPEG/PNG/
WebP data URLs, validated by decoded bytes and magic header), price (`$5–$1,000`, converted at the demo notional
`1 Fibt = $100`), delivery mode (`meetup` or `shipped`), delivery window (10 seconds to 14 days minus 10 minutes)
and a bond of 10% of the price (minimum $5), pinned at creation. The sale also pins
`finalExpiryDeltaMs = max(9,600,000, min(1,209,600,000, window*1000 + 600,000))` milliseconds: the hold TLC must
outlive the app deadline, and FNN v0.10.1 bounds `final_expiry_delta` to 160 minutes–14 days. The sale page also
shows a `sellerRecord` aggregate (completed settled sales, settled volume, disputes, bond slashes) computed from
existing gateway sales with the same seller handle; it is demo/testnet reputation, not KYB.

No invoice exists yet; status is `awaiting_buyer`.

## 2. Acceptance

The buyer opens the sale link. Their browser generates:

```
R = 32 random bytes from crypto.getRandomValues          // kept in localStorage, never sent now
H = SHA-256(R)                                           // sent to the gateway
```

The gateway calls the payee node:

```json
{"method":"new_invoice","params":[{
  "amount":"0x…","currency":"Fibt",
  "description":"Vouch · AirPods Pro (2nd gen) — boxed · sal_…",
  "expiry":"0x127500","final_expiry_delta":"0x…","payment_hash":"0x…","hash_algorithm":"sha256"
}]}
```

FNN defaults to `CkbHash`; the explicit `hash_algorithm: "sha256"` is required so a raw SHA-256 preimage
settles. `final_expiry_delta` is a hex quantity of milliseconds computed above and is echoed by FNN in the invoice
attribute `final_htlc_minimum_expiry_delta`. Without it FNN would default the hold TLC to 160 minutes while the
app allows longer windows, so the TLC could expire before the delivery deadline. The invoice stays `Open` until
paid. The buyer may also add their name.

## 3. Paying the hold

The buyer pays the invoice from the labelled **testnet demo wallet** (`send_payment({ invoice })` from the
operator-funded payer node) or from any Fiber wallet using the raw invoice shown on the page.

`get_invoice(H)` transitions `Open → Received`. Channel snapshots then show:

- payer `offered_tlc_balance` increased by the price,
- payee `received_tlc_balance` increased by the price,
- both `local_balance` values unchanged.

The funds are encumbered as a held TLC in the paying channel (the operator-funded demo payer node for demo payments). The seller desk displays
`get_invoice = Received` as real proof of funds and starts the delivery deadline:
`deadlineAt = heldAt + deliveryWindowSeconds`.

## 4a. Meetup: handover QR

The seller desk shows a handover QR encoding `<origin>/#/sale/<id>?handover=1`. At the meet the buyer scans it,
inspects the item, and taps **“I have the item — release payment”**. Confirming reveals `R` (section 5).

## 4b. Shipped: signed shipment proof

While the sale is `held` in `shipped` mode, the seller submits `courier`, `tracking` and an optional `note`. The
gateway builds:

```
data      = { courier, tracking, note, shippedAt: ISO-8601 }
dataHash  = SHA-256(stableStringify(data))
payload   = vouch-market:shipment-proof:v1|<saleId>|<dataHash>|<at>
signature = ECDSA-P256-SHA256(payload)          // IEEE P1363, base64
```

The sale moves to `shipped` and publishes `shipmentProof` including `publicKeySpkiB64`. The buyer browser verifies
the signature, the payload fields, the sale binding and the recomputed `dataHash`; only then does it render the
“ECDSA shipment-proof signature” and “data hash matches” badges.

## 5. Confirmation and settlement

The buyer taps confirm (after a recap dialog). The gateway checks `SHA-256(hexToBytes(R)) === paymentHash`; a
mismatch returns `400 hash_mismatch`, logs `verify_secret { ok: false }`, and leaves the invoice `Received`.
`_settling` is set before the settle RPC so concurrent confirm/cancel/dispute/expiry paths cannot race. On match:

```json
{"method":"settle_invoice","params":[{"payment_hash":"0x…","payment_preimage":"0x…"}]}
```

1. FNN settles. The gateway records `timings.settleRpcMs`, persists `status = settled`, `settledAt`,
   `revealedPreimage = R`, `invoiceStatus = Paid`, and sends the HTTP response immediately
   (`settling: !paymentFinalChecked`). Measured handler time before the response is ~1.7 ms; a second concurrent
   confirm gets `409 settle_in_progress` and a repeat gets `200 alreadySettled`.
2. `finalizeSettlement` runs in the background: waits for `get_invoice → Paid` and payer `get_payment → Success`
   (50–250 ms adaptive polling, 6 s timeout), stores preimage/fee/statuses, logs both RPC calls, waits for a
   channel snapshot reflecting the transfer, and only then sets `paymentFinalChecked = true`
   (`timings.finalizeMs`, median ~60 ms).
3. If the finalizer fails or the process restarts, reconcile repeats the settled-but-not-final check and pushes
   the settle snapshot before marking `paymentFinalChecked`.
4. The buyer receipt verifies `SHA-256(R) = H` and Fiber payment `Success` in the browser; until finalization it
   shows a neutral “Confirmed · finalizing” state.

## 6. Deadline expiry and bond slash (gateway + protocol backstop)

The gateway scheduler reconciles every second. If `now > deadlineAt` on a `held` sale that is not disputed:

1. `cancel_invoice({ payment_hash })` on the payee node.
2. Wait for `get_invoice → Cancelled`; poll payer `get_payment` until `Failed`
   (`failed_error: "InvoiceCancelled"`). No reverse payment is made — the held TLC capacity returns to the payer.
3. Log the RPC evidence, snapshot balances once the released TLC is reflected, mark the sale `failed` with
   `cancelReason = 'ghost_delivery'` and `refundMechanism = 'cancel_invoice'`.
4. `slashBond`: persist the attempt, keysend from the payee node to the payer node:

   ```json
   {"method":"send_payment","params":[{
     "target_pubkey":"03…","amount":"0x…","keysend":true
   }]}
   ```

   Persist `bond.pendingPaymentHash` before polling; wait for `get_payment → Success` (50–250 ms adaptive
   polling), wait for a balance snapshot reflecting the transfer, then record `bond.slash` with reason, amount,
   USD, payment hash, fee, pubkeys and timestamp. A retry first checks the pending hash and never resends a keysend
   whose outcome is unknown; a definitively `Failed` payment clears it.

**Protocol backstop.** If the service is offline past the invoice’s `final_expiry_delta`, FNN expires the hold TLC
and the payer’s payment becomes `Failed` while `get_invoice` can still read `Received`. On restart reconcile
cross-checks `payer.get_payment`; past the deadline it runs `ghostRefund` with `timings.tlcExpired = true`,
`refundMechanism = 'tlc_expiry'` (no cancel needed) and still slashes the bond.

## 7. Buyer cancel, seller refund and dispute

- **Buyer cancel** (`awaiting_payment` or `held` only): `cancel_invoice` at `Received`, payment `Failed`, status
  `cancelled` (`cancelReason = buyer_cancelled`), no bond slash. Refused once shipped or settled, or while
  settling/refunding (the seller may already have shipped).
- **Seller refund** (`awaiting_payment`, `held` or `shipped`): the seller can cancel the hold and return the
  buyer’s funds (`cancelReason = seller_refunded`, optional `cancelNote`). No reverse payment and no bond slash.
  Allowed while a dispute is open, which is one of the two concrete dispute resolutions.
- **Dispute** (`held` or `shipped`, once): the buyer stores `disputedAt`, `disputeNote` (≤ 600 chars) and
  `disputeEvidence { note, photos, at, by }` with up to 2 validated photos (≤ 220 KB each; ≤ 400 KB total),
  pausing the deadline scheduler. Funds stay locked. The seller may submit one `disputeResponse { note, photos, at,
  by }` (note and/or 1 photo) via `POST /dispute-response`. The sale ends through the normal paths: the buyer
  confirms to release payment, or the seller refunds via `POST /refund`. There is no automated third-party arbiter
  in this build; a dispute neither side resolves stays paused until one side acts.

## Invariants enforced by the gateway and browser

- `photos` on create: at most 3 data URLs; decoded bytes ≤ 300 KB each and ≤ 800 KB total; declared MIME must
  match the JPEG/PNG/WebP magic header; SVG and arbitrary payloads are rejected with `400 bad_photos`.
- `accept` only on `awaiting_buyer`, with a valid `0x`-prefixed 32-byte SHA-256 hash; the invoice always carries
  `final_expiry_delta` = window + 10 min (160 min–14 d).
- `pay-demo` only on `awaiting_payment`, subject to the daily demo cap; `_paying` blocks concurrent pay/reconcile
  transitions and expiry never flips state without node confirmation.
- `ship` only while `held`, in `shipped` mode, with courier and tracking present.
- `confirm` only while `held` or `shipped`; `SHA-256(R)` must equal `H`; `_settling` fences concurrent actions and
  `_cancelling` rejects confirms while a refund is in flight; idempotent once settled; exactly one `settle_invoice`
  even under two concurrent confirms.
- `cancel` (buyer) refused on `shipped`, `settled`, `failed`, `cancelled`, or while settling/refunding.
- `refund` (seller) only while `awaiting_payment`, `held` or `shipped`; cancels the hold, never slashes the bond.
- `dispute` only while `held` or `shipped`, only once, not while settling/refunding; evidence capped at 2 photos
  (≤ 220 KB each; ≤ 400 KB total). `dispute-response` only once while disputed, requires a note and/or 1 photo.
- The gateway cannot settle without `R`; the seller node is the invoice issuer and also never learns `R` before
  the buyer reveals it.
- Runtime `_`-prefixed guards are never persisted; RPC calls time out at 15 s.
- Every RPC call, balance snapshot and stage timing is logged on the sale and returned by `/api/proof`.
- A pending bond keysend hash is never resent while its outcome is unknown.

## Trust model and limitations

- **Buyer-held secret.** Neither the gateway nor the seller can settle unilaterally; the buyer reveals `R` only
  after inspecting the item or receiving delivery.
- **Buyer risk after shipment.** If the buyer never confirms after receiving a shipped item, the sale stays
  `shipped`; there is no automatic release yet. A production design needs a buyer deposit, carrier attestation,
  or an attestor.
- **Seller protection.** Once the seller ships, the buyer can still open a dispute (pausing expiry) or confirm;
  the seller cannot force settlement without `R`, but can respond to a dispute with evidence and refund the buyer
  while funds are held or shipped. A seller-side handover receipt/claim flow and automated arbitration remain
  roadmap items; a dispute neither side resolves keeps funds locked.
- **Dispute evidence is self-supplied.** Buyer and seller notes/photos are stored on the sale for the parties and
  proof console; the gateway does not verify their contents or adjudicate them.
- **Seller record is derived, not verified.** `sellerRecord` aggregates demo sales by seller handle/name in
  gateway state; it is not an identity or KYB claim.
- **Shipment proof is seller-entered.** It binds what the seller claimed (courier, tracking, note, time) under
  the gateway’s signing key; it is not yet checked against a carrier API.
- **Bond backing and recipient.** The bond is an operator-backed testnet reserve on the seller node (real keysend
  transfer to the operator-funded demo payer node), not yet a trustless CKB cell script. External-wallet payers
  do not receive the bond keysend.
- **Service offline.** If Vouch is offline past `final_expiry_delta`, FNN protocol TLC expiry returns the funds;
  the bond is paid once the service returns. FNN keysend has no caller payment hash, so a crash between RPC
  acceptance and persisting the pending hash leaves a tiny theoretical duplicate-payment window; uncertain
  keysends are not resent.
- **Offline QR.** Once the app shell and sale page have been visited, the seller desk (and QR) and buyer page keep
  rendering last-known state offline with actions disabled; settlement needs connectivity, and a first-time
  offline scan cannot work.
- **Identity.** Seller/buyer profiles and role links are unauthenticated demo identities.
- Testnet only: Fibt has no real-money value; demo notional 1 Fibt = $100.
