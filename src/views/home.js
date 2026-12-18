import { api } from '../lib/api.js';
import { esc } from '../lib/ui.js';
import { categoryArt } from '../lib/photos.js';

export const STATUS_PILL = {
  awaiting_buyer: 'pill-muted',
  awaiting_payment: 'pill-muted',
  held: 'pill-warn',
  shipped: 'pill-info',
  settled: 'pill-good',
  cancelled: 'pill-muted',
  failed: 'pill-slash',
};

export function statusLabel(sale) {
  switch (sale.status) {
    case 'awaiting_buyer': return 'Waiting for buyer';
    case 'awaiting_payment': return 'Awaiting payment';
    case 'held': return sale.disputedAt ? 'Disputed · payout paused' : 'Funds locked';
    case 'shipped': return 'Shipped · awaiting confirmation';
    case 'settled': return 'Paid · completed';
    case 'cancelled': return 'Cancelled';
    case 'failed': return 'Refunded · bond paid';
    default: return sale.status;
  }
}

export async function renderHome(root) {
  root.innerHTML = `<div class="loading-block"><span class="spinner"></span>Loading Vouch…</div>`;
  let proof = null;
  let sales = [];
  try {
    const [pr, sr] = await Promise.all([api('/api/proof'), api('/api/sales')]);
    proof = pr;
    sales = sr.sales || [];
  } catch (err) {
    root.innerHTML = `<section class="wrap section"><div class="error-box"><h2>Gateway unreachable</h2><p>${esc(err.message)}</p><p>Start the gateway with <code>npm run gateway</code> and reload.</p></div></section>`;
    return;
  }
  const st = proof.stats || {};
  const live = sales.filter((s) => ['held', 'shipped', 'settled', 'failed'].includes(s.status));
  const featured = live.find((s) => s.status === 'settled' && s.mode === 'meetup') || live.find((s) => s.status === 'settled') || live[0] || null;
  const settledSorted = sales.filter((s) => s.status === 'settled').sort((a, b) => b.priceUsd - a.priceUsd);
  const otherLive = sales.filter((s) => !['settled', 'cancelled'].includes(s.status));
  const show = [...settledSorted, ...otherLive].slice(0, 3);

  root.innerHTML = `
  <section class="hero-mkt">
    <div class="hero-mkt-inner">
      <div class="hero-copy">
        <div class="eyebrow light-eyebrow"><span class="eyebrow-line"></span>PROTECTED PAYMENTS FOR DIGITAL TRADE &amp; COMMERCE ON SOCIAL PLATFORMS</div>
        <h1>The money stays<br>locked until it’s<br>in <em>your hands.</em></h1>
        <p class="hero-bond-line"><b>Seller’s bond backs the promise.</b> No handover or shipment by the deadline? The hold cancels itself and their 10% bond pays you.</p>
        <p class="hero-lede light">Vouch is protected payment for digital trade and commerce on social platforms. The buyer’s money is held in a Fiber hold invoice in the paying channel before you meet or ship, released only when you confirm the item is in your hands. Fake transfer alert? Impossible.</p>
        <div class="hero-ctas">
          <a class="btn btn-gold btn-lg" href="#/sell">Sell something protected <span aria-hidden="true">→</span></a>
          ${featured ? `<a class="btn btn-outline-light btn-lg" href="#/sale/${esc(featured.id)}">See a live protected sale</a>` : ''}
          <a class="btn btn-outline-light btn-lg" href="#/proof">Live proof</a>
        </div>
        <ul class="hero-proof-list light">
          <li><i class="tick light"></i>Real hold invoices on <b>CKB Pudge</b></li>
          <li><i class="tick light"></i>Buyer-held release key · 10% seller bond</li>
          <li><i class="tick light"></i>Meetups or shipped — one flow</li>
          <li><i class="tick light"></i>Offline QR · protocol expiry backstop</li>
          <li><i class="tick light"></i>No fake alerts · no chargebacks</li>
        </ul>
      </div>

      <div class="hero-visual">
        <div class="phone-mock">
          <div class="phone-bar"><span class="ig-dot"></span><div><b>@ade_sneakers</b><small>Instagram DM · local resale</small></div><span class="phone-time">now</span></div>
          <div class="wa-bubble in">
            Still available? I’ll send <b>4.5 Fibt</b> for the AirPods now.
            <div class="fake-shot">
              <div class="fake-shot-head"><span>TRANSFER SENT</span><span class="stamp">FAKE</span></div>
              <div class="fake-shot-lines"><i></i><i></i><i></i></div>
              <small>edited screenshot · no money moved · no recourse</small>
            </div>
          </div>
          <div class="wa-bubble out">
            Send it through my <b>Vouch link</b> — it’s locked until I hand them over.
            <div class="wa-link">
              <div><b>vouch-market-rho.vercel.app</b><small>Protected sale · AirPods Pro · handover</small></div>
              <span>Open</span>
            </div>
            <div class="wa-meta">10:42 ✓✓</div>
          </div>
        </div>
        <div class="live-lock-card">
          <div class="lock-head"><span class="live-dot"></span><span>FIBER HOLD · <b>RECEIVED</b></span><span class="lock-tag">STATE FROM NODE, NOT A SCREENSHOT</span></div>
          <div class="lock-amount">$450 <small>4.5 Fibt locked in the buyer’s channel</small></div>
          <div class="lock-rows">
            <div><span>Buyer channel</span><b>4.5 Fibt encumbered (held TLC)</b></div>
            <div><span>You get paid</span><b>instantly when they confirm handover</b></div>
            <div><span>If you never hand over</span><b>auto-refund + seller bond pays them</b></div>
          </div>
          <div class="lock-foot">No fake transfer alert can produce <b>Received</b>.</div>
        </div>
        <div class="fake-alert-card"><span class="x">✕</span><div><b>“Payment sent” screenshot</b><small>editable in any app · no funds moved · no recourse</small></div></div>
      </div>
    </div>
  </section>

  <section class="strip">
    <div class="wrap strip-inner">
      <div class="strip-item"><strong>$${(st.protectedVolumeUsd || 0).toLocaleString()}</strong><span>protected volume in live testnet sales</span></div>
      <div class="strip-item"><strong>${st.settled || 0}</strong><span>sales paid out on buyer confirmation</span></div>
      <div class="strip-item"><strong>${st.ghostRefunds || 0}</strong><span>ghost deliveries auto-refunded</span></div>
      <div class="strip-item"><strong>${st.bondSlashes || 0}</strong><span>seller bonds paid via keysend</span></div>
    </div>
  </section>

  <section class="wrap section">
    <div class="section-head">
      <div class="eyebrow">THE SCAM TAX ON SOCIAL COMMERCE</div>
      <h2>Social trade moved into the chat.<br>Trust didn’t.</h2>
      <p>Facebook Marketplace, TikTok Shop, Instagram, WhatsApp, OLX and Craigslist put millions of strangers in direct deals every day. Social commerce is forecast to pass <b>$100B in the US alone in 2026</b>, and the global secondhand market is heading toward <b>$393B by 2030</b> — yet the payment is still binary: send first or ship first. Buyers lose money to ghost sellers; sellers lose goods to fake alerts, reversed transfers and chargebacks.</p>
    </div>
    <div class="stat-grid">
      <div class="stat-card"><b>$2.1B</b><span>reported lost to social-media-origin scams in a year — 8× the 2020 level (FTC)</span></div>
      <div class="stat-card"><b>71%</b><span>of UK authorised-push-payment scam cases are purchase scams — 175,809 cases and £118.1M lost in a year (UK Finance, 2025 data)</span></div>
      <div class="stat-card"><b>$56.1B</b><span>global e-commerce fraud losses in 2025, forecast toward $131B by 2030 (Juniper Research)</span></div>
      <div class="stat-card"><b>17.1%</b><span>of fraud-coded chargebacks are won by merchants — most disputes go uncontested (Visa Acceptance / Verifi / MRC, 2025)</span></div>
      <div class="stat-card"><b>$87B → $100B+</b><span>US social commerce sales in 2025 → 2026 forecast; global social commerce $586B in 2026 → $929B by 2030 (eMarketer; Statista)</span></div>
      <div class="stat-card"><b>$257B → $393B</b><span>global secondhand apparel 2025 → 2030; US online resale $29.7B → $48.3B (ThredUp / GlobalData 2026 Resale Report)</span></div>
    </div>
    <p class="source-note">Sources: FTC Consumer Sentinel social-media scam data (2025); UK Finance Annual Fraud Report 2026 (2025 data); Juniper Research eCommerce Fraud Prevention Market 2025–2030; Visa Acceptance Solutions / Verifi / Merchant Risk Council 2025 Global eCommerce Payments &amp; Fraud Report; eMarketer US social commerce forecast; Statista Digital Market Insights; ThredUp / GlobalData 2026 Resale Report. Testnet demo below; no real funds move.</p>
  </section>

  <section class="section section-dark">
    <div class="wrap">
      <div class="section-head light">
        <div class="eyebrow">ONE PRIMITIVE · BOTH SIDES PROTECTED</div>
        <h2>Escrow that doesn’t feel like escrow.</h2>
        <p>No new marketplace. No moving your listings. The deal stays in Instagram, TikTok, WhatsApp, Marketplace or OLX. Vouch is just one link that makes the payment safe for both sides.</p>
      </div>
      <div class="two-big">
        <article class="big-card big-bad">
          <div class="tag tag-slash">WITHOUT VOUCH</div>
          <h3>The deal is a coin flip.</h3>
          <ul class="plain-list dark">
            <li><b>Seller:</b> “Payment alert” screenshots are edited in seconds. Bank reversals and chargebacks claw money back after the item is gone.</li>
            <li><b>Buyer:</b> money sent by transfer is gone. The seller ghosts, blocks you, or ships a brick.</li>
            <li><b>Platforms:</b> protections only exist inside on-platform checkout — most chat deals are off-platform and have none.</li>
          </ul>
        </article>
        <article class="big-card big-good">
          <div class="tag tag-good">WITH VOUCH</div>
          <h3>Money locks before the handover. Nothing else changes.</h3>
          <ul class="plain-list dark">
            <li><b>Seller sees real proof of funds:</b> the buyer’s money is encumbered in their own Fiber channel — a state read from the node, not a receipt anyone can edit.</li>
            <li><b>Buyer stays in control:</b> the payment can only settle when they reveal their secret after the item is in their hands.</li>
            <li><b>Failure is automatic:</b> no handover or shipment by the deadline → the hold is cancelled at <code>Received</code>, the payer’s capacity is restored with no reverse payment, and the seller’s bond is keysent to the demo payer node. The hold’s final expiry is pinned past the deadline as a last-resort protocol backstop.</li>
          </ul>
        </article>
      </div>
    </div>
  </section>

  <section class="wrap section">
    <div class="section-head">
      <div class="eyebrow">HOW IT WORKS</div>
      <h2>Three steps. About a minute.</h2>
    </div>
    <div class="three-grid">
      <article class="feature-card">
        <div class="card-num">01</div>
        <h3>Seller creates a protected sale</h3>
        <p>Add <b>up to three photos</b>, name the item and price, choose <b>meetup</b> or <b>shipped</b>, and set how long the buyer has. A 10% seller bond goes at stake (minimum $5). Vouch gives you a link and a handover QR to drop in the chat.</p>
        <div class="card-mono">Photos · protected sale · link + QR · one tap to share</div>
      </article>
      <article class="feature-card">
        <div class="card-num">02</div>
        <h3>Buyer’s money locks in their own channel</h3>
        <p>The buyer opens the link, accepts, and pays a real Fiber hold invoice. Their money is encumbered in the paying channel — not sent to you yet. Your seller page shows <b>Funds locked</b> with the live payment hash. The seller’s spendable balance doesn’t move until release.</p>
        <div class="card-mono">new_invoice(payment_hash=H, sha256) → Received · held TLC</div>
      </article>
      <article class="feature-card">
        <div class="card-num">03</div>
        <h3>Buyer confirms → instant payout</h3>
        <p>At handover the buyer scans your QR or taps confirm; for shipped items they confirm after delivery. Their reveal settles the hold and pays you in the same moment. If you never deliver by the deadline, the hold is cancelled at <code>Received</code> and your bond pays the buyer via keysend.</p>
        <div class="card-mono">Reveal R → settle_invoice → Paid / Success</div>
      </article>
    </div>
  </section>

  <section class="wrap section">
    <div class="section-head">
      <div class="eyebrow">MEET IN PERSON · OR SHIP IT</div>
      <h2>One flow for the way people actually trade.</h2>
    </div>
    <div class="two-modes">
      <article class="mode-card">
        <div class="mode-icon qr-icon" aria-hidden="true">▦</div>
        <h3>Meetup with a handover QR</h3>
        <p>Buyer inspects the item in person. They scan the seller’s handover QR, open their confirmation page and tap <b>Item received — release payment</b>. The QR is the handshake; the secret never leaves the buyer’s browser until they confirm.</p>
        <div class="mode-tags"><span>No shipping wait</span><span>Inspection first</span><span>Instant settle</span></div>
      </article>
      <article class="mode-card">
        <div class="mode-icon box-icon" aria-hidden="true">◫</div>
        <h3>Shipped with signed proof</h3>
        <p>Seller adds the courier and tracking reference. Vouch signs a shipment proof bound to the sale, and the buyer sees it on their page. On delivery the buyer confirms and the seller is paid — if the seller never ships by the deadline, the hold refunds automatically and the bond pays the buyer.</p>
        <div class="mode-tags"><span>Signed shipment proof</span><span>Tracking on the order</span><span>Auto-refund if never sent</span></div>
      </article>
    </div>
    <div class="platform-row">
      <span class="platform-label">WORKS WHERE THE DEAL STARTS</span>
      <div class="platform-chips">
        <span><i style="background:#1877f2"></i>Facebook Marketplace</span>
        <span><i class="ig-grad"></i>Instagram</span>
        <span><i style="background:#111"></i>TikTok Shop</span>
        <span><i style="background:#25d366"></i>WhatsApp</span>
        <span><i style="background:#f5a623"></i>OLX</span>
        <span><i style="background:#5c2d91"></i>Craigslist</span>
        <span><i style="background:#229ed9"></i>Telegram</span>
        <span><i style="background:#14161c"></i>X</span>
      </div>
    </div>
  </section>

  <section class="section section-dark">
    <div class="wrap">
      <div class="section-head light">
        <div class="eyebrow">WHY FIBER IS THE RIGHT RAIL</div>
        <h2>Conditional money that lives in the chat you already use.</h2>
        <p>Cards and PayPal were built for merchants who can wait days for payouts and absorb chargebacks. Custodial escrow apps ask both sides to trust a middleman with the money. Fiber gives the buyer’s own channel the hold, the buyer’s own secret the release, and the seller’s node the proof of funds — no custodian, no gas per trade, no new marketplace.</p>
      </div>
      <div class="three-grid">
        <article class="dark-card">
          <div class="tag tag-good">HOLD INVOICE</div>
          <h3>Conditional money, not a promise.</h3>
          <p>The buyer’s funds are encumbered as a held TLC in the paying channel. The seller reads <code>get_invoice = Received</code> straight from a live node — real proof of funds, not an editable screenshot — while both spendable balances stay unchanged.</p>
          <div class="card-mono">new_invoice(payment_hash=H, sha256, final_expiry_delta) → Received</div>
        </article>
        <article class="dark-card">
          <div class="tag tag-good">BUYER-HELD SECRET</div>
          <h3>The buyer’s secret is the receipt.</h3>
          <p>The buyer generates a random secret <code>R</code> in the browser and sends only <code>H = SHA-256(R)</code>. Nobody — not Vouch, not the seller — can settle until the buyer reveals <code>R</code> after inspecting the item or receiving delivery.</p>
          <div class="card-mono">Reveal R → settle_invoice(H, R) → Paid / Success</div>
        </article>
        <article class="dark-card">
          <div class="tag tag-good">INSTANT · FINAL · OPEN</div>
          <h3>Settled in milliseconds. Refunded by code.</h3>
          <p>Settlement happens inside the channel with no chargeback and no payout hold. Miss the deadline and <code>cancel_invoice</code> returns the capacity with no reverse payment, the seller’s bond follows by keysend, and the hold’s final expiry is a protocol-level backstop.</p>
          <div class="card-mono">cancel_invoice → Cancelled → keysend bond</div>
        </article>
      </div>
    </div>
  </section>

  <section class="wrap section">
    <div class="section-head split-head">
      <div>
        <div class="eyebrow">LIVE PROTECTED SALES</div>
        <h2>Real holds, real payouts on Pudge testnet.</h2>
      </div>
      <a class="btn btn-outline" href="#/proof">Open live proof</a>
    </div>
    ${show.length ? `<div class="order-cards">
      ${show.map((s) => `
        <a class="order-card" href="#/sale/${esc(s.id)}">
          <img class="order-card-photo" src="${esc(s.coverPhoto || categoryArt(s.category))}" alt="${esc(s.title)}" loading="lazy" />
          <div class="order-card-top"><span class="mono">${esc(s.mode === 'shipped' ? 'SHIPPED' : 'MEETUP')}</span><span class="pill ${STATUS_PILL[s.status] || 'pill-muted'}">${esc(statusLabel(s))}</span></div>
          <h3>${esc(s.title)}</h3>
          <p class="order-card-parties">${esc(s.seller?.name || 'Seller')} · ${esc(s.seller?.city || '')}</p>
          <div class="order-card-meta"><b>$${s.priceUsd.toLocaleString()}</b><span>${s.priceFibt} Fibt · bond $${s.bond.usd}</span></div>
        </a>`).join('')}
    </div>` : `<div class="empty-card">No sales yet. <a href="#/sell">Create the first protected sale →</a></div>`}
  </section>

  <section class="wrap section">
    <div class="two-col-list">
      <div class="who-card">
        <div class="eyebrow">FOR SELLERS</div>
        <h3>Stop accepting screenshots as payment.</h3>
        <ul class="check-list">
          <li><i class="tick"></i><span><b>Real proof before you meet or ship.</b> Add photos, send one link, and see the buyer’s funds locked in the paying channel from the node.</span></li>
          <li><i class="tick"></i><span><b>Paid instantly on handover.</b> No 2–7 day payout holds, no chargebacks after the buyer leaves with your item.</span></li>
          <li><i class="tick"></i><span><b>No platform cut, no new marketplace.</b> Keep your listings and chats; send one link.</span></li>
          <li><i class="tick"></i><span><b>Fair dispute pause.</b> If the buyer opens a dispute, the deadline pauses for review instead of silently refunding.</span></li>
        </ul>
      </div>
      <div class="who-card">
        <div class="eyebrow">FOR BUYERS</div>
        <h3>Never send money to a stranger again.</h3>
        <ul class="check-list">
          <li><i class="tick"></i><span><b>Your money is not paid until you have the item.</b> It sits locked in the paying channel; releasing it takes your secret.</span></li>
          <li><i class="tick"></i><span><b>No show, no loss.</b> Missed delivery deadline cancels the hold automatically — no refund ticket — and the seller’s bond is keysent to the demo payer node.</span></li>
          <li><i class="tick"></i><span><b>Proof of what was promised.</b> Meetup QR or signed shipment proof, with raw RPC evidence on the proof page.</span></li>
          <li><i class="tick"></i><span><b>No fake escrow.</b> No custodian holds your money; the hold invoice lives in your channel on Fiber.</span></li>
        </ul>
      </div>
    </div>
  </section>

  <section class="wrap section">
    <div class="cta-banner">
      <div>
        <div class="eyebrow">TRY IT LIVE</div>
        <h2>Create a protected sale in under a minute.</h2>
        <p>Run the full flow on testnet: seller link → buyer hold → handover QR or shipped proof → instant payout; or watch a missed deadline auto-refund and pay the bond.</p>
      </div>
      <div class="cta-actions">
        <a class="btn btn-dark btn-lg" href="#/sell">Create a protected sale</a>
        <a class="btn btn-outline btn-lg" href="#/proof">See live proof</a>
      </div>
    </div>
  </section>`;
}
