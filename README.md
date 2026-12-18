# Vouch

**Protected payments for digital trade and commerce on social platforms.**

**The money stays locked until it’s in your hands. Seller’s bond backs the promise.** One link holds a buyer’s
money in a real **CKB Fiber** hold invoice — not sent to the seller — until they confirm the item is in their
hands; then the seller is paid instantly. If the seller never hands it over or ships it, the hold cancels itself
and the seller’s bond pays the buyer.

- **Live app:** https://vouch-market-rho.vercel.app
- **Sell something protected:** https://vouch-market-rho.vercel.app/#/sell
- **Demo film (2:39):** https://vouch-market-rho.vercel.app/vouch-market-demo.mp4
- **Live proof:** https://vouch-market-rho.vercel.app/#/proof
- **How it works:** https://vouch-market-rho.vercel.app/#/how
- **Source:** https://github.com/ckay7000/vouch-market (MIT)

> **Testnet demo:** the live app runs on CKB Pudge testnet with Fibt, which has no real-money value (1 Fibt =
> $100 demo rate). Details in [Testnet scope](#testnet-scope).

![Vouch home page — a protected sale in an Instagram DM beside a live Fiber hold with funds locked](docs/screenshots/home.jpg)

---

## The problem

**Commerce is digitising faster than trust is. The deal moved into Facebook Marketplace, Instagram, TikTok Shop
and WhatsApp; the payment didn’t follow.**

A phone listed on Facebook Marketplace. Sneakers from a TikTok live sale. A camera posted to an Instagram story.
Someone replies “still available?” and the deal moves to WhatsApp — a stranger in another city or country, found
through an algorithm, paid by bank transfer. For a generation of resellers and traders, this is the whole
storefront — and no platform checkout covers it.

Payment is still binary: **send first or ship first.**

- **Buyers** send money to a stranger who blocks them, disappears or ships a brick. Off-platform transfers are
  final; there is no cash-on-delivery across cities.
- **Sellers** get sent an edited “payment sent” screenshot, a reversed transfer, or a card chargeback after the
  buyer walked away with the item.
- **The safety nets weren’t built for this.** Platform checkout stops at the platform. Cards and PayPal reverse
  after handover, pay out days later and put the loss on the seller. Custodial escrow asks both sides to trust a
  company with the cash.

The market and the fraud are growing together. US social commerce is expected to pass **$100B in 2026**; global
second-hand apparel is heading from **$257B in 2025 to $393B by 2030**. Social-media-origin scam losses reached
**$2.1B in 2025** — 8× the 2020 level; shopping scams were the most reported, with **$794M on Facebook, $425M on
WhatsApp and $234M on Instagram**. Purchase scams made up **71%** of UK authorised-push-payment cases (175,809
cases, £118.1M lost), usually starting on a marketplace or social app and ending in an off-platform transfer.
Global e-commerce fraud losses were **$56.1B in 2025**, forecast to reach **$131B by 2030**.

The missing layer is not another marketplace. It is **conditional money** inside the chats people already use:
locked for the seller, releasable only by the buyer, returned automatically if the seller does not deliver.

<sub>Sources: FTC Consumer Sentinel (2025 data); UK Finance Annual Fraud Report 2026; eMarketer; ThredUp / GlobalData 2026 Resale Report; Juniper Research 2025–2030.</sub>

---

## The solution

**One link that holds the buyer’s money until the item is in their hands.**

Vouch is not a new marketplace: nothing to list, no audience to move, no platform cut. The deal stays where it
started — Instagram, TikTok, Facebook Marketplace, WhatsApp, Telegram, OLX or a local meetup — and the seller
drops in one protected link that makes the payment safe for both sides.

### How it works

1. **Seller creates a protected sale.** Add up to three photos, name the item and price, choose **meetup or
   shipped**, set a delivery window, and put up a 10% bond (min $5) backing their side. They get a link and a
   ready-to-send message.
2. **Buyer accepts and the money locks.** Their browser makes a secret release key (`R`) and sends only its hash
   (`H`), never `R` itself. They pay a real Fiber **hold invoice**: the money is held in the paying channel and
   the seller sees **FUNDS LOCKED · RECEIVED** from the live node — proof of funds no screenshot can fake. The
   buyer also sees the seller’s settled-sales record and bond before paying.
3. **Item changes hands.** **Meetup:** the seller shows a handover QR; the buyer inspects, then scans and
   confirms. **Shipped:** the seller enters courier and tracking, and Vouch signs a tamper-evident proof the
   buyer’s browser verifies.
4. **Buyer confirms; seller is paid instantly.** Revealing `R` releases the payment in milliseconds. The sale is
   final — no payout hold, no chargeback after handover.
5. **No delivery? The money returns itself.** If nothing is handed over or marked shipped by the deadline, the
   hold cancels automatically — no reverse payment, no support ticket — and the seller’s bond pays the buyer.
   Buyers can cancel before handover or shipment, or open a dispute with a note and photos to pause the deadline;
   the seller can respond with evidence and refund at any time while funds are held or shipped.

### Why this can only work on Fiber

Bank transfers are final before the item moves. Cards and PayPal reverse after handover and settle days later.
Payment links move money once. Custodial escrow asks both sides to trust a company with the cash. **None of them
combines the three things this deal needs: the seller sees real locked funds before handing over, the buyer
alone releases them, and the money returns automatically and for free if the deal falls through.** Fiber’s hold
invoice does.

- **The lock is a node state, not a database flag.** Funds sit locked in the paying channel; the seller’s node
  reads `Received` while both spendable balances stay unchanged. Proof of funds comes from the payment network,
  not a screenshot.
- **The buyer’s secret is the receipt.** `R` lives only in the buyer’s browser until confirmation; only
  `settle_invoice(H, R)` moves the money. No custodian holds the cash and no server holds the release key.
- **A refund is a cancel, not a clawback.** `cancel_invoice` at `Received` returns the funds with no reverse
  payment and no days-long wait. Even if Vouch is offline, `final_expiry_delta` returns the funds by protocol
  expiry.
- **Settlement is instant and final.** Value moves inside the channel in milliseconds (`settle_invoice` ~1.7 ms
  median on testnet), with no chargeback, no payout delay and no gas per sale — which makes $10–$1,000 sales
  workable.
- **Ghosting costs the seller real money.** At the deadline the hold cancels and an automatic Fiber payment
  (keysend) moves the seller’s bond to the buyer — enforced by the rail, not a support ticket.

### How we came up with the idea

We started with the payment rail, not with a marketplace. Fiber’s hold invoice has an unusual property: the buyer
locks money in their own channel, the seller cannot take it without a secret only the buyer holds, and a missed
deadline returns the money without a reverse payment. It is a trust mechanism that does not need a custodian.

The place it matters most is where people already trade. Commerce moved into Facebook Marketplace, Instagram,
TikTok Shop, WhatsApp and classifieds, but payment stayed binary: send first and hope, or ship first and hope. A
buyer who sends a bank transfer has no recourse; a seller who ships against a screenshot has no proof of funds.
The missing piece is conditional money inside the chat people already use.

Vouch fits the hold-invoice mechanism to that ordinary sale: two people, one item, one link — a real lock, the
buyer’s secret, an automatic refund and a seller bond, without the ceremony an ordinary buyer or seller should
never need.

**Built for:** sellers and traders on Facebook Marketplace, Instagram, TikTok Shop and WhatsApp — sneakers,
phones, cameras, tickets, clothing, furniture, collectibles — plus buyers, local meetup sellers and cross-city
shippers.

| Seller desk: funds locked + handover QR | Buyer receipt: paid + verified shipment proof |
|---|---|
| ![Seller desk](docs/screenshots/seller-desk.jpg) | ![Buyer receipt](docs/screenshots/buyer-settled-proof.jpg) |

---

## Technical details

```
Browser ── HTTPS/JSON ──▶ Vouch gateway ── JSON-RPC ──▶ FNN payee + payer ⇄ Fiber channel
```

- **Browser** (Vite, vanilla JS, WebCrypto): compresses listing photos, generates `R`, computes `H = SHA-256(R)`,
  renders the handover QR, verifies the ECDSA shipment proof and settlement receipt.
- **Gateway** (`server/gateway.mjs`, Node 22): sale state machine, hold invoice lifecycle, photo validation,
  FNN JSON-RPC, ECDSA P-256 signing, one-second deadline scheduler, seller refunds and disputes, evidence and
  timings, proof API, static hosting.
- **Fiber**: two FNN v0.10.1 nodes on CKB Pudge testnet joined by a `ChannelReady` channel. The payee node issues
  hold invoices and pays bond keysends; the operator-funded payer node pays holds and receives bond keysends in
  the demo. State and signing key are stored as JSON outside the repo.

| Stage | What happens | Fiber mechanism |
|---|---|---|
| Accept | Buyer sends only hash `H`; payee issues the hold invoice. | `new_invoice` with `hash_algorithm: "sha256"` and `final_expiry_delta` |
| Lock | Buyer pays; funds are held in the paying channel while the seller’s balance is unchanged. | `get_invoice → Received` (held TLC) |
| Handover / ship | Meetup: QR opens the buyer confirm page. Shipped: courier + tracking signed into a proof. | ECDSA P-256 shipment proof, verified in browser |
| Release | Buyer reveals `R`; gateway checks `SHA-256(R) = H` and settles. Statuses finalize in the background. | `settle_invoice(H, R) → Paid / Success` |
| Ghost | Deadline passes while funds are held: the hold cancels; the seller bond is keysent to the buyer. | `cancel_invoice(H)` + keysend `send_payment` |
| Backstop | Offline past final expiry? The protocol returns the held TLC; the gateway reconciles on restart. | `final_expiry_delta` = window + 10 min (FNN 160 min–14 d) |

Buyer cancel runs `cancel_invoice` before handover or shipment with no bond slash; a seller can also refund while
awaiting payment, held or shipped (including to resolve a dispute). A dispute pauses automatic refund; both sides
can attach notes and photos, the seller can respond, and either the buyer confirms or the seller refunds. Listing
photos are browser-compressed (up to 3), validated by decoded bytes on the gateway, and stored on the sale.
Once loaded, the seller desk, handover QR and buyer page stay readable through a signal drop; payment actions
need connectivity. Every RPC call, balance snapshot and stage timing is published on the proof API.

### Testnet scope

Live demo: **CKB Pudge testnet**, **FNN v0.10.1**, **Fibt** (1 Fibt = $100 demo rate; no real-money value).

- **Real:** hold invoices, `Received` holds, settlement, cancellation and seller refunds, keysend bond payouts,
  ECDSA shipment proofs, browser photo compression/secret generation, `final_expiry_delta` backstop.
- **Labelled testnet aids:** operator-funded demo wallet; bond keysends go to that demo payer node (not an
  external wallet); demo profiles and unauthenticated role links; seller track record computed from demo sales;
  operator-backed bond reserve, not a trustless CKB bond cell; seller-entered shipment fields, not
  carrier-verified.
- **Not built yet:** mainnet stablecoin/fiat rails and licensing, KYC/AML, platform partnerships, a third-party
  dispute arbiter and insurance, auto-release when a buyer never confirms, carrier tracking and mobile apps.

Full detail: [`docs/TESTNET-STATUS.md`](docs/TESTNET-STATUS.md). The proof console publishes the same matrix
with every sale’s raw RPC logs and balance snapshots.

### Run it locally

Node.js 22+; live Fiber flows need two connected FNN v0.10.1 nodes on CKB Pudge testnet (see
[`docs/OPERATIONS.md`](docs/OPERATIONS.md)). Configuration is in `.env.example` and
[`docs/DEVELOPERS.md`](docs/DEVELOPERS.md). Both test suites run against a running gateway and the two nodes.

```bash
npm install
npm test               # 9 unit tests
npm run build
npm run gateway        # app + API on http://127.0.0.1:8793
npm run e2e            # 64 browser + live-Fiber checks
npm run e2e:offline    # 14 offline + mobile checks
```

Recorded verification: **9/9** unit, **64/64** browser/live-Fiber and **14/14** offline/mobile checks pass;
measured on testnet: `settle_invoice` 1.7 ms median, confirm response 1.8 ms, deadline → bond slashed ~638 ms.
Evidence: [`docs/VERIFICATION.md`](docs/VERIFICATION.md) and
[`docs/evidence/live-proof-evidence.json`](docs/evidence/live-proof-evidence.json).

### Developer guide & docs

- [`docs/DEVELOPERS.md`](docs/DEVELOPERS.md) — setup, configuration, API reference, repo layout, tests.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — state machine, scheduler, cryptography, failure handling.
- [`docs/PROTOCOL.md`](docs/PROTOCOL.md) — exact FNN calls, invariants and trust model.
- [`docs/VERIFICATION.md`](docs/VERIFICATION.md) — recorded live runs and evidence.
- [`docs/TESTNET-STATUS.md`](docs/TESTNET-STATUS.md) — real vs testnet aids vs not built.
- [`docs/OPERATIONS.md`](docs/OPERATIONS.md) — deployment, health checks, tunnel rotation, recovery.
- [`SECURITY.md`](SECURITY.md) · [`CONTRIBUTING.md`](CONTRIBUTING.md) — reporting, review properties, PR checklist.

## License

MIT — see [`LICENSE`](LICENSE).
