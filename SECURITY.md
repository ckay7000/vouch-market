# Security policy

## Reporting a vulnerability

Report suspected vulnerabilities privately through GitHub's **Report a vulnerability** advisory form on this
repository (Security → Advisories → Report a vulnerability). Include reproduction steps, affected component and
impact. Do not open a public issue for security reports.

## Scope

In scope: the Vouch gateway (`server/`), the browser cryptographic implementation and verification logic
(`src/lib/crypto.js`), and protocol logic (hold invoices, buyer-held release secret, shipment proofs, settlement
gating, cancellation, deadline expiry and bond slashing). Out of scope: FNN node software, CKB Pudge testnet, and
operator-held testnet keys.

## Properties reviewers should verify

- `confirm` settles only with a preimage `R` whose `SHA-256(R)` equals the hold invoice's payment hash `H`; `R` is
  generated and held only in the buyer's browser until the buyer confirms receipt. `_settling` is set before the
  `settle_invoice` await so concurrent confirm, cancel, dispute and expiry paths cannot race a settlement;
  `_cancelling` is set before refunds so a confirm during a refund gets `409 cannot_confirm`; a second concurrent
  confirm gets `409 settle_in_progress`, a repeat confirm gets `200 alreadySettled`.
- The hold invoice is created with the explicit `hash_algorithm: "sha256"`, a caller-supplied payment hash and
  `final_expiry_delta` = delivery window + 10 min (FNN bounds 160 min–14 days; delivery windows are capped to
  14 days minus 10 min), so the TLC outlives the app deadline and a default CkbHash mismatch cannot break
  settlement.
- `ship` is accepted only while the sale is `held` and in `shipped` mode; the shipment proof is an ECDSA P-256
  signature over `vouch-market:shipment-proof:v1|saleId|dataHash|at`, and the buyer browser re-verifies the
  signature, payload binding and `dataHash = SHA-256(stable JSON)` before showing a verified badge.
- Deadline expiry runs on the gateway scheduler: `cancel_invoice(H)` at `Received`, then `get_invoice = Cancelled`
  and `get_payment = Failed / InvoiceCancelled`, with no reverse payment; the bond is paid by a real keysend from
  the seller node and recorded with its payment hash. The pending keysend payment hash is persisted before
  polling and a retry resumes that hash instead of sending a second keysend.
- Deadline expiry runs on the gateway scheduler; the hold invoice is created with `final_expiry_delta` = window
  + 10 min so if the service is offline past the deadline, FNN protocol TLC expiry returns the funds and the
  gateway detects the failed payer payment on restart and still slashes the bond. The pending keysend payment
  hash is persisted before polling and an uncertain keysend is never resent.
- Runtime underscore guards are stripped from persisted state and reset on load, so a crash cannot wedge a sale.
- RPC calls have a 15 s timeout so a hung FNN fetch cannot freeze the scheduler.
- A dispute pauses automatic refund; it can be resolved by the buyer confirming (settlement) or the seller
  refunding (`/refund`), and each side may attach a note and photos (buyer ≤ 2, seller ≤ 1) for the record. There
  is no automated third-party arbiter yet.
- Seller refund (`/refund`) is accepted only while `awaiting_payment`, `held` or `shipped`; it calls
  `cancel_invoice` at `Received`, records `cancelReason: seller_refunded`, and never slashes the bond. Dispute
  responses are accepted once per dispute and require a note and/or photo.
- Photo and evidence uploads accept only base64 JPEG/PNG/WebP data URLs. The gateway decodes the bytes and checks
  the JPEG/PNG/WebP magic header (SVG and arbitrary payloads are rejected), caps decoded size per image, count and
  total bytes, and renders photos only as `<img>` data URLs. Listing photos are omitted from `/api/proof`.
- Offline/PWA: the service worker never caches `/api`; sale pages persist a trimmed last-known snapshot (cover
  photo only) in localStorage, label it offline, and disable accept/pay/confirm/cancel/ship/dispute/refund
  actions while offline.
- Simple guards: rate limiting (400 req/min/IP), body size limit 2 MiB (for compressed photos), terminal-state
  immutability, idempotent confirm on an already settled sale, and rejection of malformed hashes/preimages.

## Known limitations (testnet)

- CKB Pudge testnet only; Fibt has no real-money value; demo notional only (1 Fibt = $100).
- The seller bond is an operator-backed testnet reserve paid via real keysend to the operator-funded demo payer
  node, not yet a trustless CKB cell script. If a buyer pays the raw hold invoice from an external wallet, the
  bond does not follow that wallet.
- FNN keysend has no caller-supplied payment hash: a crash in the tiny window between RPC acceptance and
  persisting the pending hash could theoretically duplicate a bond payment, and an uncertain pending keysend is
  never resent automatically.
- Seller and buyer profiles and role links are unauthenticated demo identities; production requires accounts,
  permissions, platform ties and audit logging. Seller track records and dispute evidence/photos are demo content,
  not verified identity or adjudicated findings.
- The "testnet demo wallet" is an operator-funded Fiber node exposed so any visitor can try the flow; it is not a
  custodial wallet for real funds.
