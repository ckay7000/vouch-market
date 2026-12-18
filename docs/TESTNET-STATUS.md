# Testnet status and limitations

Vouch Market runs on **CKB Pudge testnet** with testnet **Fibt**. Nothing is on mainnet and no real money moves.
Prices use a demo notional of **1 Fibt = $100 test value**. This document states what is real, what is a labelled
testnet aid, and what is not built yet.

## Real on Pudge testnet

- Two FNN v0.10.1 nodes connected as peers over a public `ChannelReady` channel
  (`0x430f748e477bc5ce3f00d634ada15201007d37ebfdfd8ef942253543e6eef12f`, funding outpoint
  `0xb04f39a843bbc7eb8f9917ce9f0cb669d459cea1ac7e6314c83bc0f4468b28c800000000`).
- **Real SHA-256 hold invoices** via `new_invoice({ payment_hash, hash_algorithm: "sha256", final_expiry_delta })`,
  with `H` generated in the buyer browser from a secret `R` that stays on the buyer’s device until confirmation.
  `final_expiry_delta` = delivery window + 10 min (max 160 min–14 days; delivery windows capped to 14 days minus
  10 min) so the hold TLC always outlives the app deadline.
- **Payments and holds:** `get_invoice → Received`; channel snapshots show payer `offered_tlc_balance` and
  payee `received_tlc_balance` each increased by the price while both `local_balance` values are unchanged.
- **Settlement:** `settle_invoice(H, R)` only after the buyer reveals `R`; invoice `Paid`, payment `Success` with
  preimage, payee `local_balance` +price, payer `local_balance` −price. Wrong preimage rejected (`hash_mismatch`).
  The confirm response returns right after `settle_invoice` (measured handler ~1.7 ms); final status checks and the
  channel snapshot finalize in the background (~60 ms median).
- **Deadline expiry:** real wall-clock deadline with no handover or shipment → `cancel_invoice(H)` at `Received`;
  invoice `Cancelled`, payment `Failed / InvoiceCancelled`, capacity restored with no reverse payment.
- **Protocol backstop:** every hold invoice is created with `final_expiry_delta` = delivery window + 10 min
  (FNN bounds 160 min–14 days; windows capped to 13.99 days). If the service is offline past the final expiry, FNN
  protocol TLC expiry returns the funds; on restart the gateway detects the failed payer payment and still slashes
  the bond.
- **Bond payouts:** real keysend `send_payment({ target_pubkey, amount, keysend: true })` from seller node to the
  operator-funded demo payer node, polled to `Success`, recorded with payment hash and channel balance deltas;
  the pending payment hash is persisted before polling so retries never resend an uncertain keysend.
- **Signed shipment proofs:** ECDSA P-256 signatures over `vouch-market:shipment-proof:v1|saleId|dataHash|at`,
  verified in the buyer browser (signature, payload fields, sale binding, recomputed data hash).
- **Handover QR:** generated in the browser once funds are locked, encodes the buyer confirmation page with a
  `handover=1` marker; the buyer secret never leaves the browser until they confirm. Saveable as PNG.
- **Offline/PWA:** the service worker + local last-known sale cache keep the seller desk (and QR) and buyer page
  rendering through a signal drop with all payment actions disabled; settlement requires connectivity.
- **Listing photos:** up to 3 photos are resized/compressed to JPEG in the seller’s browser, validated on the
  gateway by decoded size and JPEG/PNG/WebP magic bytes (SVG and arbitrary payloads rejected), and shown on the
  sale page and home cards. Sales without photos render generated category artwork.
- **Seller record:** each sale carries a `sellerRecord` aggregate (completed settled sales, settled volume,
  disputes, bond slashes) computed from demo sales with the same seller handle; shown to buyers before payment.
- **Dispute evidence + response:** the buyer can open a dispute with a note and up to 2 photos while funds are
  locked or shipped; the seller can respond once with a note and/or photo. The scheduler stops expiring that sale.
- **Seller refund:** the seller can cancel the hold and return the buyer’s funds while awaiting payment, held or
  shipped (including to resolve a dispute) with `cancelReason = seller_refunded`, no bond slash.
- **Automated verification:** 9 unit tests, 64 Chromium + live-Fiber end-to-end checks and 14 offline/mobile
  checks pass against live gateways and the two live nodes.

## Testnet elements (clearly labelled)

Disclosed in the interface, README and proof console:

- **Fibt testnet token.** No real-money value; demo rate 1 Fibt = $100 test value. Mainnet settlement would use
  USD-stablecoin via a licensed PSP and fiat on/off-ramp — not built.
- **Testnet demo wallet.** The “Pay … from testnet demo wallet” button pays from an operator-funded testnet FNN
  node so any visitor can try the flow. It is labelled; the raw hold invoice is also shown so any Fiber wallet can
  pay instead. **The seller bond keysend is sent to this demo payer node** — if you pay the raw invoice from an
  external wallet, the bond does not follow that wallet (only your TLC capacity returns on expiry).
- **Demo identities.** Seller and buyer profiles are demo personas; role links (`/seller`, buyer view) have no
  production authentication. The seller track record and dispute evidence are demo content, not verified
  identity, KYB or adjudicated findings.
- **Operator-backed bond.** Seller bond payouts are real keysend transfers from the seller node backed by an
  operator-funded testnet reserve — not yet a trustless CKB cell script with hash-locked release and timelock.
- **Shipment proof is seller-entered.** Courier, tracking and note are entered by the seller and signed by the
  gateway; they are not yet validated against a carrier tracking API.
- **Handover QR and offline mode.** Once the app shell and sale page have been visited, the seller desk (and QR)
  and buyer page keep rendering last-known state offline with payment actions disabled; releasing payment needs
  connectivity, and a first-time offline scan without any prior load cannot work. It is not an offline payment
  mechanism.
- **Hosting.** Vercel frontend; gateway + both FNN nodes on one VPS behind a Cloudflare quick tunnel; the tunnel
  origin also serves the built app as a fallback. A host/VPS outage relies on the protocol TLC expiry backstop
  (funds return; the bond is paid once the gateway is back).

## Not yet built

- Mainnet stablecoin pricing, licensed fiat on/off-ramp, money-transmission/escrow licensing.
- Production KYC/AML and sanctions screening; accounts/shops and photo moderation; platform partnerships
  (Facebook Marketplace, Instagram, TikTok Shop, WhatsApp, OLX).
- Dispute arbitration and insurance: a dispute pauses auto-refund; the seller can respond and refund, or the buyer
  can confirm, but there is no third-party resolver or chargeback network yet.
- Auto-release when a buyer never confirms after delivery (requires a buyer deposit or attestor design).
- A trustless CKB bond cell script with hash-locked release and timelock slash.
- Exactly-once keysend guarantee: FNN keysend has no caller-supplied payment hash; the gateway persists the
  pending payment hash and never resends an uncertain keysend, leaving only a tiny crash window between RPC
  acceptance and that persist.
- Carrier tracking API integration, mobile apps, production auth, systemd supervision/external monitoring and
  the handover of the invoice-issuer node to individual sellers.

## What the bond enforces

It enforces on-time shipment (the seller marks shipped with a signed proof) and buyer-confirmed handover. In
meetup mode the seller has no separate “handed over” action — the buyer confirms at the meet. If the buyer neither
confirms nor cancels before the deadline, the hold expires and the bond is slashed; a seller-side handover
receipt or claim flow is roadmap. The bond does not adjudicate item quality — that is the dispute path.
