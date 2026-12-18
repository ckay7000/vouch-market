import QRCode from 'qrcode';
import { api } from '../lib/api.js';
import {
  esc, shortHash, fmtTime, fmtClock, copyButton, bindCopyButtons,
  loadLocal, saveLocal, removeLocal, toast, shannons,
} from '../lib/ui.js';
import { newSecret, sha256Hex, verifyShipmentProof } from '../lib/crypto.js';
import { preparePhoto, categoryArt } from '../lib/photos.js';
import { STATUS_PILL, statusLabel } from './home.js';

const QR_ORIGIN = (import.meta.env.VITE_PUBLIC_ORIGIN || '').replace(/\/$/, '');
const saleCacheKey = (id) => `vouch-market:sale:v1:${id}`;

// ---------- last-known sale cache (offline display only; gateway is source of truth) ----------
function saveSaleCache(sale) {
  try {
    const trimmed = { ...sale, photos: (sale.photos || []).slice(0, 1), evidence: { rpc: [], balances: [] } };
    localStorage.setItem(saleCacheKey(sale.id), JSON.stringify({ v: 1, savedAt: Date.now(), sale: trimmed }));
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('vouch-market:sale:v1:')) keys.push(k);
    }
    if (keys.length > 8) {
      keys.map((k) => { try { return [k, JSON.parse(localStorage.getItem(k))?.savedAt || 0]; } catch { return [k, 0]; } })
        .sort((a, b) => a[1] - b[1]).slice(0, keys.length - 8).forEach(([k]) => localStorage.removeItem(k));
    }
  } catch { /* quota / private mode: cache is best-effort */ }
}
function loadSaleCache(id) {
  try {
    const raw = localStorage.getItem(saleCacheKey(id));
    if (!raw) return null;
    const j = JSON.parse(raw);
    return j?.sale ? j : null;
  } catch { return null; }
}

async function copyTextFallback(text, okMsg) {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); toast(okMsg); return; }
  } catch { /* fall through */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    if (ok) { toast(okMsg); return; }
  } catch { /* fall through */ }
  toast('Copy failed — long-press the link box to copy', true);
}

function badge(ok, label) {
  return `<span class="verify-badge ${ok ? 'ok' : 'bad'}"><i>${ok ? '✓' : '✕'}</i>${esc(label)}</span>`;
}

function salePhotoGallery(sale) {
  const photos = Array.isArray(sale.photos) ? sale.photos.filter((p) => typeof p === 'string' && p) : [];
  if (!photos.length) {
    return `<div class="sale-media"><img class="sale-photo-main sale-photo-art" src="${esc(categoryArt(sale.category))}" alt="${esc(sale.category || 'Protected sale')} category illustration" /></div>`;
  }
  return `<div class="sale-media">
    <img id="sale-photo-main" class="sale-photo-main" src="${esc(photos[0])}" alt="${esc(sale.title)} — listing photo" />
    ${photos.length > 1 ? `<div class="sale-photo-thumbs">${photos.map((p, i) => `<button type="button" class="sale-photo-thumb${i === 0 ? ' active' : ''}" data-photo-index="${i}" aria-label="Show photo ${i + 1}"><img src="${esc(p)}" alt="Photo ${i + 1} of ${esc(sale.title)}" /></button>`).join('')}</div>` : ''}
  </div>`;
}

function sellerRecordCard(sale) {
  const r = sale.sellerRecord || {};
  const completed = r.completed || 0;
  const settledUsd = Number(r.settledVolumeUsd || 0);
  const since = r.memberSince ? new Date(r.memberSince).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '—';
  return `
  <div class="side-mini-card seller-record-card">
    <div class="side-mini-title">SELLER TRACK RECORD · TESTNET</div>
    <div class="seller-record-grid">
      <div><b>${completed}</b><span>completed</span></div>
      <div><b>$${settledUsd.toLocaleString()}</b><span>settled</span></div>
      <div><b>${r.disputes || 0}</b><span>disputes</span></div>
      <div><b>${r.bondSlashes || 0}</b><span>slashed</span></div>
    </div>
    <p>${completed === 0 ? 'No completed sales on this gateway yet — the bond is at stake on this sale.' : `Selling on Vouch since ${esc(since)}. Current bond: $${sale.bond.usd} at stake.`}</p>
    <small>Demo record from settled, refunded and disputed sales on this gateway; not production KYB.</small>
  </div>`;
}

function sellerRecordInline(sale) {
  const r = sale.sellerRecord;
  if (!r) return '';
  return `<div class="seller-record-inline"><span>SELLER RECORD · TESTNET</span><b>${r.completed || 0} completed</b> · $${Number(r.settledVolumeUsd || 0).toLocaleString()} settled · ${r.disputes || 0} dispute${r.disputes === 1 ? '' : 's'}</div>`;
}

function disputePhotos(photos) {
  if (!Array.isArray(photos) || !photos.length) return '';
  return `<div class="dispute-photos">${photos.map((p, i) => `<a href="${esc(p)}" target="_blank" rel="noopener" aria-label="Open evidence photo ${i + 1}"><img src="${esc(p)}" alt="Evidence photo ${i + 1}" /></a>`).join('')}</div>`;
}

function disputePanel(sale, role) {
  if (!sale.disputedAt) return '';
  const ev = sale.disputeEvidence || { note: sale.disputeNote || '', photos: [], at: sale.disputedAt, by: sale.buyer?.name || 'Buyer' };
  const resp = sale.disputeResponse;
  return `
  <div class="dispute-panel">
    <div class="card-eyebrow">DISPUTE OPEN · AUTO-REFUND PAUSED</div>
    <div class="dispute-entry">
      <b>Buyer report${ev.by ? ` · ${esc(ev.by)}` : ''} <span class="muted small">${esc(fmtTime(ev.at || sale.disputedAt))}</span></b>
      <p>${esc(ev.note || 'No note added.')}</p>
      ${disputePhotos(ev.photos)}
    </div>
    ${resp ? `<div class="dispute-entry seller-resp">
      <b>Seller response${resp.by ? ` · ${esc(resp.by)}` : ''} <span class="muted small">${esc(fmtTime(resp.at))}</span></b>
      <p>${esc(resp.note || 'No note added.')}</p>
      ${disputePhotos(resp.photos)}
    </div>` : ''}
    ${role === 'seller' && !resp ? `<div class="dispute-respond">
      <label for="dispute-response-note">Your response</label>
      <textarea id="dispute-response-note" rows="2" maxlength="600" placeholder="Explain what happened, add handover or tracking details"></textarea>
      <label for="dispute-response-photos">Photo <span class="optional">(optional)</span></label>
      <input id="dispute-response-photos" type="file" accept="image/jpeg,image/png,image/webp" />
      <div id="dispute-response-preview" class="photo-previews"></div>
      <button type="button" class="btn btn-outline btn-sm" id="dispute-response-btn"><span>Send response</span></button>
    </div>` : ''}
    <p class="form-fine">${role === 'seller'
      ? 'Answer the report with details and, if a refund is right, use the refund control. The buyer can still confirm receipt to release payment at any time.'
      : 'The seller can respond and refund, or you can confirm receipt to release payment. There is no automated third-party arbiter yet.'}</p>
  </div>`;
}

function refundControl(sale) {
  if (!sale.computed?.canRefund) return '';
  const awaiting = sale.status === 'awaiting_payment';
  return `
  <details class="refund-details"${sale.disputedAt ? ' open' : ''}>
    <summary>${sale.disputedAt ? 'Resolve by refunding the buyer' : (awaiting ? 'Cancel this sale' : 'Changed your mind? Refund the buyer')}</summary>
    <label for="refund-note">Note for the buyer <span class="optional">(optional, shown on the sale)</span></label>
    <input id="refund-note" maxlength="240" placeholder="${sale.disputedAt ? 'e.g. Agreed refund — item was not as described' : 'e.g. Item no longer available'}" />
    <button type="button" class="btn btn-outline btn-sm btn-full" id="refund-btn"><span>${awaiting ? 'Cancel sale' : `Refund the buyer — return ${sale.priceFibt} Fibt`}</span></button>
    <p class="form-fine">${awaiting ? 'Cancels the unpaid hold invoice and ends the sale. No bond is slashed.' : 'Cancels the hold at <code>Received</code> and returns the buyer’s funds. No reverse payment, no bond slash. This cannot be undone.'}</p>
  </details>`;
}

function shareMessage(sale, buyerUrl) {
  return `I’ve set up a protected payment for “${sale.title}” ($${sale.priceUsd.toLocaleString()}). Your money stays locked until you have the item — if I don’t deliver by the deadline, the hold cancels and my $${sale.bond.usd} bond pays you. Open: ${buyerUrl}`;
}

function bondCard(sale) {
  const slash = sale.bond.slash;
  return `
  <div class="card bond-card ${sale.bond.status === 'slashed' ? 'bond-slashed' : ''}">
    <div class="card-eyebrow">SELLER BOND</div>
    <div class="bond-amount">$${sale.bond.usd} <span>${sale.bond.fibt} Fibt at stake</span></div>
    <p class="action-copy">${sale.bond.status === 'slashed'
      ? `Slashed via a real keysend from the seller node to the demo payer node (${slash?.amountUnits} Fibt).`
      : 'Backs on-time handover or shipment. Paid to the paying node automatically if the seller misses the delivery deadline.'}</p>
    ${slash ? `<div class="slash-proof"><span>Paid</span><b>$${slash.amountUsd}</b><code class="mono">${esc(shortHash(slash.paymentHash, 14, 8))}</code><small>${esc(slash.reason)} · keysend ${esc(slash.status)}</small></div>`
      : `<div class="bond-status"><i class="ms-dot held"></i>Active — no slash</div>`}
  </div>`;
}

function evidenceBlock(sale) {
  const rpc = sale.evidence?.rpc || [];
  const snaps = sale.evidence?.balances || [];
  return `
  <details class="evidence">
    <summary><span>Protocol evidence</span><span class="evidence-meta">${rpc.length} RPC / gateway records · ${snaps.length} balance snapshots</span></summary>
    <div class="evidence-inner">
      <h4>Channel balance snapshots (Pudge testnet · Fibt · 1 Fibt = 100,000,000 shannons)</h4>
      ${snaps.map((b) => `
        <div class="snap-row">
          <div class="snap-label">${esc(b.label)} <span class="snap-time">${esc(fmtTime(b.at))}</span></div>
          <div class="snap-vals">
            <div><b>Seller node</b> local ${shannons(b.payee?.local_balance)} · received TLC ${shannons(b.payee?.received_tlc_balance)} · remote ${shannons(b.payee?.remote_balance)}</div>
            <div><b>Demo payer node</b> local ${shannons(b.payer?.local_balance)} · offered TLC ${shannons(b.payer?.offered_tlc_balance)} · remote ${shannons(b.payer?.remote_balance)}</div>
          </div>
        </div>`).join('') || '<p class="muted">No snapshots cached (offline view).</p>'}
      <h4>RPC &amp; gateway records</h4>
      <div class="rpc-list">
        ${rpc.map((r) => `
          <div class="rpc-row">
            <div class="rpc-head"><span class="rpc-node">${esc(r.node)}</span><code class="mono">${esc(r.method)}</code><span class="rpc-time">${esc(fmtTime(r.at))}</span></div>
            <pre class="rpc-json">${esc(JSON.stringify({ params: r.params, result: r.result }, null, 1))}</pre>
          </div>`).join('') || '<p class="muted">No RPC records cached (offline view).</p>'}
      </div>
      ${sale.errors?.length ? `<h4>Gateway notes</h4><pre class="rpc-json">${esc(JSON.stringify(sale.errors, null, 1))}</pre>` : ''}
    </div>
  </details>`;
}

function shipmentProofCard(sale) {
  const p = sale.shipmentProof;
  if (!p) return '';
  return `
  <div class="ship-proof-card">
    <div class="card-eyebrow">SIGNED SHIPMENT PROOF</div>
    <div class="ship-proof-grid">
      <div><span>Courier</span><b>${esc(p.data?.courier)}</b></div>
      <div><span>Tracking / waybill</span><b class="mono">${esc(p.data?.tracking)}</b></div>
      <div><span>Note</span><b>${esc(p.data?.note || '—')}</b></div>
      <div><span>Marked shipped</span><b>${esc(fmtTime(p.data?.shippedAt || p.at))}</b></div>
    </div>
    <div class="verify-row" id="ship-verify"><span class="verify-pending">Verifying signed shipment proof…</span></div>
  </div>`;
}

function receiptCard(sale, role) {
  const finalized = sale.paymentFinalChecked === true && sale.payment?.status === 'Success' && sale.invoiceFinalStatus === 'Paid';
  const fibLine = finalized
    ? 'Success · invoice Paid'
    : (sale.payment?.status && sale.payment.status !== 'Success'
      ? `${sale.payment.status}${sale.invoiceFinalStatus ? ` · invoice ${sale.invoiceFinalStatus}` : ''}`
      : 'Finalizing settlement…');
  return `
  <div class="paid-card ${finalized ? '' : 'pending-card'}">
    <div class="paid-badge ${finalized ? '' : 'pending'}">${finalized ? '✓ PAID' : '✓ CONFIRMED · FINALIZING'}</div>
    <h3>${role === 'seller' ? `$${sale.priceUsd.toLocaleString()} paid instantly to you.` : `$${sale.priceUsd.toLocaleString()} paid instantly to ${esc(sale.seller.name)}.`}</h3>
    <p>${finalized
      ? `The buyer confirmed receipt, revealed their secret, and <code>settle_invoice</code> moved ${sale.priceFibt} Fibt to the seller. No chargeback, no payout hold.`
      : `The buyer revealed their secret and <code>settle_invoice</code> succeeded. Fiber status verification and the balance snapshot are finishing in the background — this page updates automatically.`}</p>
    <div class="paid-grid">
      <div><span>Amount</span><b>$${sale.priceUsd.toLocaleString()} · ${sale.priceFibt} Fibt</b></div>
      <div><span>Payment hash</span><code class="mono">${esc(shortHash(sale.paymentHash, 16, 8))}</code></div>
      <div><span>Fiber result</span><b>${esc(fibLine)}</b></div>
      <div><span>Settled</span><b>${esc(fmtTime(sale.settledAt))}</b></div>
    </div>
    <div class="verify-row" id="receipt-verify"><span class="verify-pending">Verifying secret &amp; Fiber settlement…</span></div>
  </div>`;
}

function refundCard(sale) {
  const slashed = sale.bond.status === 'slashed';
  return `
  <div class="refund-card">
    <div class="card-eyebrow">BUYER PROTECTION TRIGGERED · GHOST DELIVERY</div>
    <h3>${sale.refundMechanism === 'tlc_expiry'
      ? 'The protocol hold expired and the funds returned to the payer. The bond was still slashed.'
      : 'The deadline passed with no handover or shipment. The hold cancelled itself.'}</h3>
    <div class="ghost-grid">
      <div><span>Invoice status</span><b>${esc(sale.invoiceFinalStatus || 'Cancelled')}</b><small>${sale.refundMechanism === 'tlc_expiry' ? 'FNN final_expiry_delta backstop' : 'cancel_invoice(H) at Received'}</small></div>
      <div><span>Payer payment</span><b>${esc(sale.payment?.status || 'Failed')} · ${esc(sale.payment?.failedError || 'InvoiceCancelled')}</b><small>get_payment result</small></div>
      <div><span>Payer refunded</span><b>$${sale.priceUsd.toLocaleString()} · ${sale.priceFibt} Fibt</b><small>${sale.refundMechanism === 'tlc_expiry' ? 'returned by protocol TLC expiry' : 'no reverse payment; capacity restored'}</small></div>
      <div><span>Seller bond ${slashed ? 'paid' : 'pending'}</span><b>$${sale.bond.usd} · ${sale.bond.fibt} Fibt</b><small>${sale.bond.slash ? `keysend ${shortHash(sale.bond.slash.paymentHash, 10, 6)} · gateway` : 'real keysend from seller node'}</small></div>
    </div>
  </div>`;
}

function summaryCard(sale) {
  const modeLabel = sale.mode === 'meetup' ? 'Meet in person' : 'Shipped';
  return `
  <div class="sale-head-card">
    <div class="sale-head-top">
      <div>
        <div class="eyebrow" style="margin-bottom:8px">PROTECTED SALE · ${sale.mode === 'shipped' ? 'SHIPPED' : 'MEETUP'} · ${esc(sale.category)}</div>
        <h1>${esc(sale.title)}</h1>
        ${sale.description ? `<p class="order-goods">${esc(sale.description)}</p>` : ''}
      </div>
      <div class="order-head-right">
        <span class="pill ${STATUS_PILL[sale.status] || 'pill-muted'}">${esc(statusLabel(sale))}</span>
        <div class="order-id mono">${esc(sale.id)}</div>
      </div>
    </div>
    ${salePhotoGallery(sale)}
    <div class="party-strip">
      <div class="party"><span class="party-role">SELLER</span><b>${esc(sale.seller.name)}</b><small>@${esc(sale.seller.handle)} · ${esc(sale.seller.city)}</small></div>
      <div class="party-arrow">${sale.mode === 'meetup' ? 'handover QR →' : 'signed shipment →'}</div>
      <div class="party"><span class="party-role">BUYER</span><b>${esc(sale.buyer?.name || 'Waiting for buyer')}</b><small>${sale.mode === 'meetup' ? 'confirms in person at handover' : 'confirms on delivery'}</small></div>
      <div class="party money-party"><span class="party-role">PRICE</span><b>$${sale.priceUsd.toLocaleString()}</b><small>${sale.priceFibt} Fibt testnet · ${modeLabel}</small></div>
    </div>
    <div class="order-terms-row">
      <span><b>$${sale.bond.usd}</b> seller bond at stake</span>
      <span><b>${sale.mode === 'meetup' ? 'Handover QR' : (sale.shipmentProof ? 'Signed shipment proof' : 'Signed proof at shipping')}</b></span>
      <span>Deadline <b>${sale.deadlineAt ? esc(fmtTime(sale.deadlineAt)) : (sale.deliveryWindowSeconds >= 3600 ? `${Math.round(sale.deliveryWindowSeconds / 3600)}h after payment` : `${sale.deliveryWindowSeconds}s after payment`)}</b></span>
      <span>Hold TLC expires <b>${sale.finalExpiryDeltaMs ? `${Math.round(sale.finalExpiryDeltaMs / 60000)} min after payment` : '—'}</b></span>
      ${sale.disputedAt && ['held', 'shipped'].includes(sale.status) ? '<span><b class="text-slash">DISPUTE OPEN — payout &amp; auto-refund paused</b></span>' : ''}
    </div>
  </div>`;
}

function shareBlock(sale, buyerUrl) {
  const msg = shareMessage(sale, buyerUrl);
  return `
    <div class="share-grid">
      <div class="link-box mono" id="share-link-box">${esc(buyerUrl)}</div>
      <button class="btn btn-dark btn-lg btn-full" id="share-btn"><span>Share link</span></button>
      <div class="two-col">
        <a class="btn btn-outline btn-full share-wa" href="https://wa.me/?text=${encodeURIComponent(msg)}" target="_blank" rel="noopener">Send on WhatsApp</a>
        <button class="btn btn-outline btn-full" id="copy-link-btn">Copy link</button>
      </div>
      <button class="btn btn-outline btn-sm btn-full" id="copy-wa-btn">Copy WhatsApp / DM message</button>
    </div>`;
}

function buyerActions(sale) {
  const c = sale.computed || {};
  if (sale.status === 'awaiting_buyer') {
    return `
    <div class="card action-card highlight-card">
      <div class="card-eyebrow">PROTECTED BY VOUCH</div>
      <h2 class="action-title">Accept &amp; lock $${sale.priceUsd.toLocaleString()} safely.</h2>
      ${sellerRecordInline(sale)}
      <p class="action-copy">Your browser generates a secret <code>R</code> and sends only <code>H = SHA-256(R)</code> to issue a real Fiber hold invoice. If <b>${esc(sale.seller.name)}</b> never hands over or ships by the deadline, the hold is cancelled automatically at the deadline and their <b>${sale.bond.usd} bond</b> is paid to the demo payer node.</p>
      <label for="buyer-name">Your name <span class="optional">(shown to the seller, optional)</span></label>
      <input id="buyer-name" maxlength="80" value="${esc(sale.buyer?.name || '')}" placeholder="e.g. Tunde" />
      <button class="btn btn-dark btn-lg btn-full" id="accept-btn"><span>Accept &amp; lock $${sale.priceUsd.toLocaleString()} →</span></button>
      <p class="form-fine">Your secret stays in this browser until you confirm the item is in your hands. You can back it up right after accepting.</p>
    </div>`;
  }
  if (sale.status === 'awaiting_payment') {
    const localR = loadLocal(`vouch-market:r:${sale.id}`);
    return `
    <div class="card action-card">
      <div class="card-eyebrow">FUND THE PROTECTED PAYMENT</div>
      <div class="amount-big">${sale.priceFibt} <span>Fibt · $${sale.priceUsd.toLocaleString()}</span></div>
      <p class="action-copy">Pay the hold invoice. Your money is <b>locked in the paying channel, not sent</b> — ${esc(sale.seller.name)} can only receive it when you confirm the item is in your hands.</p>
      <button class="btn btn-dark btn-lg btn-full" id="pay-btn"><span>Pay ${sale.priceFibt} Fibt from testnet demo wallet</span></button>
      <p class="disclosure"><b>Testnet demo wallet:</b> real Fiber payment on CKB Pudge from an operator-funded node, clearly labelled. Fibt has no real-money value (demo rate 1 Fibt = $100). The seller bond keysend is sent to this demo payer node, so if you pay the raw invoice from an external wallet the bond does not follow that wallet.</p>
      <details class="invoice-details"><summary>Pay from your own Fiber wallet</summary><div class="invoice-hash mono">${esc(sale.invoiceAddress || '')}</div><button class="btn btn-outline btn-sm" id="copy-invoice-btn">Copy invoice</button></details>
      ${localR ? `<div class="secret-line"><span>Your secret R — back it up now</span><code class="mono secret-full">${esc(localR)}</code><div>${copyButton(localR, 'Copy R')}</div><small>Stored only in this browser. Clearing site data loses it; without R you cannot release the payment until the deadline refund.</small></div>` : ''}
      ${c.canCancel ? '<button class="link-btn danger" id="cancel-btn">Cancel this sale</button>' : ''}
    </div>`;
  }
  if (sale.status === 'held' || sale.status === 'shipped') {
    const localR = loadLocal(`vouch-market:r:${sale.id}`);
    const canShipWait = sale.status === 'held' && sale.mode === 'shipped';
    return `
    <div class="card action-card highlight-card">
      <div class="card-eyebrow">${sale.status === 'shipped' ? 'SHIPPED · CONFIRM ON DELIVERY' : 'FUNDS LOCKED · YOUR MOVE'}</div>
      <h2 class="action-title">${sale.status === 'shipped' ? 'Confirm when the item is in your hands.' : (sale.mode === 'meetup' ? 'Inspect the item, then confirm handover.' : 'Waiting for the seller to ship.')}</h2>
      <p class="action-copy">${sale.status === 'shipped'
        ? `The seller marked this shipped. When it arrives, confirm receipt — your reveal settles <b>${sale.priceFibt} Fibt</b> to ${esc(sale.seller.name)} instantly.`
        : (sale.mode === 'meetup'
          ? `Your ${sale.priceFibt} Fibt is locked in the paying channel; the seller sees proof of funds but cannot take it. At the meet, inspect the item, then confirm to release payment.`
          : `Your ${sale.priceFibt} Fibt is locked in the paying channel. The seller must ship before the deadline; tracking and a signed shipment proof will appear here.`)}</p>
      ${canShipWait && !sale.disputedAt ? `<div class="held-box"><div class="countdown" data-countdown-to="${sale.deadlineAt}">—</div><div><b>Seller must ship before the window closes.</b><p>If they never ship, the hold is cancelled automatically and their $${sale.bond.usd} bond pays the demo payer node.</p></div></div>` : ''}
      ${disputePanel(sale, 'buyer')}
      ${localR
        ? `<div class="secret-line"><span>Your secret R <small>(stored in this browser only — keep a backup)</small></span><code class="mono secret-full">${esc(localR)}</code><div>${copyButton(localR, 'Copy R')}</div></div>`
        : `<label for="manual-r">Paste your secret R <span class="optional">(this browser doesn’t have it)</span></label><input id="manual-r" class="mono-input" placeholder="0x… 64 hex chars" autocomplete="off" />`}
      <button class="btn btn-dark btn-lg btn-full" id="confirm-btn"><span>I have the item — release ${sale.priceFibt} Fibt</span></button>
      <p class="form-fine">You will be asked to confirm the item and amount before release. Your secret is revealed only when you confirm.</p>
      ${c.canCancel ? '<button class="link-btn danger" id="cancel-btn">Cancel before shipment &amp; refund my hold</button>' : ''}
      ${c.canDispute ? `<details class="dispute-details"><summary>Something’s wrong? Open a dispute</summary><label for="dispute-note">What happened?</label><textarea id="dispute-note" rows="2" maxlength="600" placeholder="e.g. Item not as described; seller missed the meet"></textarea><label for="dispute-photos">Photo evidence <span class="optional">(optional, up to 2)</span></label><input id="dispute-photos" type="file" accept="image/jpeg,image/png,image/webp" multiple /><div id="dispute-preview" class="photo-previews"></div><button class="btn btn-outline btn-sm" id="dispute-btn"><span>Open dispute &amp; pause auto-refund</span></button><p class="form-fine">A dispute pauses the deadline so both sides can add evidence. The seller can respond and refund; you can still confirm receipt to release payment.</p></details>` : ''}
    </div>`;
  }
  if (sale.status === 'settled') return receiptCard(sale, 'buyer') + `<div class="card action-card success-card"><div class="card-eyebrow">THANK YOU</div><p class="action-copy">Payment released. Keep the hash and preimage as your receipt, or head back to the <a href="#/">home page</a>.</p></div>`;
  if (sale.status === 'failed') return refundCard(sale);
  if (sale.status === 'cancelled') {
    const title = sale.cancelReason === 'seller_refunded'
      ? 'Seller refunded your hold — funds returned.'
      : sale.cancelReason === 'buyer_cancelled' ? 'Sale cancelled — your hold was returned.' : 'Invoice expired — nothing was paid.';
    const copy = sale.cancelReason === 'seller_refunded'
      ? 'The seller cancelled the hold at Received. No bond slash was taken and no reverse payment was made; your locking capacity is free again.'
      : sale.cancelReason === 'buyer_cancelled' ? 'No bond slash was taken. Nothing moved.' : 'The unpaid hold invoice expired before payment.';
    return `<div class="card action-card slash-card"><div class="card-eyebrow">CANCELLED</div><h3>${title}</h3><p class="action-copy">${copy}${sale.cancelNote ? ` Seller note: “${esc(sale.cancelNote)}”` : ''}</p></div>`;
  }
  return '';
}

function qrCardHtml(sale) {
  return `
    <div class="qr-card">
      <div class="card-eyebrow">HANDOVER QR · BUYER SCANS TO CONFIRM</div>
      <img id="handover-qr" alt="Handover QR code for this protected sale" class="qr-img" />
      <div class="qr-actions">
        <a class="btn btn-outline btn-sm" id="qr-download" download="vouch-handover-${esc(sale.id)}.png" href="#">Save QR PNG</a>
        <button type="button" class="btn btn-outline btn-sm" id="qr-copy-url-btn">Copy QR link</button>
      </div>
      <div class="qr-url mono small" id="qr-url">—</div>
      <p class="form-fine">Tap the QR to enlarge. The QR is generated in your browser and keeps working if you lose signal at the meet. The buyer confirms on their page — which needs connectivity to settle.</p>
    </div>`;
}

function sellerActions(sale, buyerUrl) {
  if (sale.status === 'awaiting_buyer') {
    return `
    <div class="card action-card">
      <div class="card-eyebrow">SHARE YOUR PROTECTED LINK</div>
      <h2 class="action-title">Drop this in the chat. That’s it.</h2>
      <p class="action-copy">The buyer opens the link, locks their money in a real Fiber hold, and you see proof of funds before you meet or ship. Nothing for you to install.</p>
      ${shareBlock(sale, buyerUrl)}
      <p class="form-fine">The handover QR appears here as soon as the buyer’s funds are locked. Demo: open the <a href="#/sale/${esc(sale.id)}">buyer view</a> in another tab or your phone to run both sides.</p>
    </div>`;
  }
  if (sale.status === 'awaiting_payment') {
    return `
    <div class="card action-card">
      <div class="card-eyebrow">HOLD INVOICE ISSUED · WAITING FOR PAYMENT</div>
      <h2 class="action-title">The buyer accepted. Waiting for their hold to be funded.</h2>
      <p class="action-copy">Once the payment reaches <code>Received</code>, your page will show <b>Funds locked</b> with real proof of funds and the handover QR. ${sale.mode === 'shipped' ? 'Then you can ship and add tracking.' : 'Then show the handover QR at the meet.'}</p>
      <div class="secret-line"><span>Payment hash H</span><code class="mono">${esc(shortHash(sale.paymentHash, 18, 8))}</code><small>invoice status: ${esc(sale.invoiceStatus || 'Open')}</small></div>
      ${shareBlock(sale, buyerUrl)}
      <a class="btn btn-outline btn-sm btn-full" href="#/sale/${esc(sale.id)}">Open buyer view (demo payer)</a>
      ${refundControl(sale)}
    </div>`;
  }
  if (sale.status === 'held') {
    const meetup = sale.mode === 'meetup';
    return `
    <div class="card action-card highlight-card">
      <div class="card-eyebrow">FUNDS LOCKED · REAL PROOF OF FUNDS</div>
      <h2 class="action-title">${sale.priceFibt} Fibt is locked in the paying channel.</h2>
      <p class="action-copy">This is a Fiber node state (<code>get_invoice = Received</code>), not a screenshot. Your spendable balance doesn’t change until the buyer confirms and you settle. ${meetup ? 'Show the QR at handover.' : 'Ship the item and add the tracking details below.'}</p>
      ${sale.disputedAt ? disputePanel(sale, 'seller') : `<div class="held-box"><div class="countdown" data-countdown-to="${sale.deadlineAt}">—</div><div><b>Delivery deadline.</b><p>${meetup ? 'Hand the item over before this closes.' : 'Mark shipped before this closes.'} No delivery by the deadline → automatic refund + your $${sale.bond.usd} bond pays the demo payer node. The hold TLC itself expires at protocol level ${Math.round((sale.finalExpiryDeltaMs || 0) / 60000)} min after payment as a last-resort backstop.</p></div></div>`}
      ${meetup ? qrCardHtml(sale) : `
        <div class="ship-form-card">
          <div class="card-eyebrow">MARK AS SHIPPED · SIGNED PROOF</div>
          <div class="two-col">
            <div><label for="courier">Courier</label><input id="courier" placeholder="e.g. DHL Express" maxlength="60" /></div>
            <div><label for="tracking">Tracking / waybill</label><input id="tracking" placeholder="e.g. JD0146000034891234" maxlength="80" /></div>
          </div>
          <label for="ship-note">Note for the buyer <span class="optional">(optional)</span></label>
          <input id="ship-note" placeholder="e.g. Handed to courier in original box, sealed" maxlength="300" />
          <button type="button" class="link-btn" id="fill-ship-demo">Fill demo sample values</button>
          <button class="btn btn-dark btn-lg btn-full" id="ship-btn"><span>Mark shipped &amp; sign shipment proof</span></button>
          <p class="form-fine">Publishes an ECDSA-signed shipment proof bound to this sale, courier, tracking and note. The buyer sees it on their page. Only enter real shipment details — the proof is signed and public.</p>
        </div>`}
      ${meetup ? shareBlock(sale, buyerUrl) : ''}
      ${refundControl(sale)}
    </div>`;
  }
  if (sale.status === 'shipped') {
    return `
    <div class="card action-card">
      <div class="card-eyebrow">SHIPPED · WAITING FOR BUYER CONFIRMATION</div>
      <h2 class="action-title">Item on the way. You get paid when the buyer confirms.</h2>
      ${shipmentProofCard(sale)}
      ${sale.disputedAt ? disputePanel(sale, 'seller') : '<p class="action-copy">The buyer has your signed shipment proof and tracking. On delivery they confirm and your payout settles instantly.</p>'}
      <a class="btn btn-outline btn-sm btn-full" href="#/sale/${esc(sale.id)}">Open buyer view</a>
      ${refundControl(sale)}
    </div>`;
  }
  if (sale.status === 'settled') return receiptCard(sale, 'seller') + `<div class="card action-card success-card"><div class="card-eyebrow">PAID OUT</div><p class="action-copy">${sale.priceFibt} Fibt settled to your node instantly on confirmation. No chargeback, no payout hold.</p></div>`;
  if (sale.status === 'failed') return refundCard(sale);
  if (sale.status === 'cancelled') {
    const title = sale.cancelReason === 'seller_refunded' ? 'You refunded the buyer — funds returned.' : sale.cancelReason === 'buyer_cancelled' ? 'The buyer cancelled before handover.' : 'The sale was cancelled.';
    const copy = sale.cancelReason === 'seller_refunded' ? 'The hold was cancelled at Received and the buyer’s capacity restored. No bond was slashed.' : 'No payment was taken from the buyer and no bond was slashed.';
    return `<div class="card action-card"><div class="card-eyebrow">CANCELLED</div><h3>${title}</h3><p class="action-copy">${copy}${sale.cancelNote ? ` Your note: “${esc(sale.cancelNote)}”` : ''}</p></div>`;
  }
  return '';
}

function pageHtml(sale, role) {
  const isSeller = role === 'seller';
  const handoverParam = location.hash.includes('handover=1');
  const buyerUrl = `${QR_ORIGIN || location.origin}/#/sale/${sale.id}`;
  const deskBar = `
  <div class="expert-desk-bar ${isSeller ? '' : 'buyer-desk-bar'}">
    <div><span class="desk-kicker">${isSeller ? 'SELLER DESK · DEMO' : 'BUYER VIEW · DEMO'}</span><b>${isSeller ? `${esc(sale.seller.name)} · @${esc(sale.seller.handle)}` : `${esc(sale.buyer?.name || 'Buyer')} · confirmation page`}</b></div>
    <div class="desk-right"><span class="pill ${STATUS_PILL[sale.status] || 'pill-muted'}">${esc(statusLabel(sale))}</span><a class="btn btn-outline btn-sm" href="${isSeller ? `#/sale/${esc(sale.id)}` : `#/sale/${esc(sale.id)}/seller`}">${isSeller ? 'Buyer view' : 'Seller desk'}</a></div>
  </div>`;
  const showHandoverBanner = !isSeller && handoverParam && ['held', 'shipped'].includes(sale.status) && sale.mode === 'meetup';
  return `
  <div id="offline-banner" class="offline-banner hidden" role="status" aria-live="polite"></div>
  <section class="wrap section order-wrap sale-wrap">
    ${deskBar}
    <div class="top-line">
      <a class="back-link" href="${isSeller ? '#/sell' : '#/'}">← ${isSeller ? 'New sale' : 'Home'}</a>
      <div class="top-actions">
        <button class="copy-btn" data-copy="${esc(buyerUrl)}">Copy sale link</button>
      </div>
    </div>
    ${showHandoverBanner ? `<div class="handover-banner"><span>▦</span><div><b>Scanned from the seller’s handover QR</b><small>Inspect the item, then confirm below to release your locked payment.</small></div></div>` : ''}
    ${summaryCard(sale)}
    <div class="order-grid">
      <div class="order-main">
        ${isSeller ? sellerActions(sale, buyerUrl) : buyerActions(sale)}
        ${sale.shipmentProof && !(isSeller && sale.status === 'shipped') ? shipmentProofCard(sale) : ''}
        ${evidenceBlock(sale)}
      </div>
      <aside class="order-side">
        ${sellerRecordCard(sale)}
        ${bondCard(sale)}
        <div class="side-mini-card">
          <div class="side-mini-title">How the protection works</div>
          <p>The buyer’s money sits in a Fiber hold invoice inside the paying channel. Only the buyer’s secret can release it, after they confirm the item is in their hands. No delivery by the deadline → the hold is cancelled and the seller’s bond pays the demo payer node.</p>
          <a href="#/how">How it works →</a>
        </div>
        <div class="side-mini-card muted-card">
          <div class="side-mini-title">Testnet proof</div>
          <p>Real FNN v0.10.1 on CKB Pudge · Fibt has no real-money value (1 Fibt = $100 demo). Seller bond is an operator-backed testnet reserve paid by real keysend to the operator-funded demo payer node. <a href="#/proof">Raw RPC proof →</a></p>
        </div>
      </aside>
    </div>
  </section>`;
}

function notFoundHtml(err) {
  return `<section class="wrap section"><div class="error-box"><h2>Sale not found</h2><p>${esc(err?.message || 'This sale link does not exist on this gateway.')}</p><a class="btn btn-dark" href="#/">Back to home</a></div></section>`;
}
function offlineErrorHtml(err) {
  return `<section class="wrap section"><div class="error-box"><h2>You’re offline or the gateway is unreachable</h2><p>This sale page needs a connection the first time you open it. If you already loaded it once, the last known state is saved on this device and will appear automatically when you reconnect.</p><p class="muted small">${esc(err?.message || '')}</p><button class="btn btn-dark" id="retry-load-btn">Retry now</button> <a class="btn btn-outline" href="#/">Back to home</a></div></section>`;
}

export async function renderSale(root, id, role) {
  let destroyed = false;
  let sale = null;
  let renderKey = '';
  let offline = false;
  let staleSince = null;
  let pollTimer = null;
  let tickTimer = null;
  let disputePhotos = [];
  let responsePhotos = [];

  const keyFor = (s) => JSON.stringify({
    status: s.status, heldAt: s.heldAt, shippedAt: s.shippedAt, settledAt: s.settledAt, failedAt: s.failedAt,
    cancelledAt: s.cancelledAt, disputedAt: s.disputedAt, disputeResp: s.disputeResponse?.at || null,
    pay: s.payment?.status, final: s.paymentFinalChecked,
    invFinal: s.invoiceFinalStatus, bond: s.bond?.status, bondNode: s.bond?.slash?.node || null,
    ship: s.shipmentProof?.signature || null, refund: s.refundMechanism || null,
  });

  async function fetchSale() {
    try { return { ok: true, sale: (await api(`/api/sales/${encodeURIComponent(id)}`)).sale }; }
    catch (err) { return { ok: false, error: err }; }
  }

  function setOfflineUI() {
    const el = document.getElementById('offline-banner');
    if (!el) return;
    if (offline) {
      el.classList.remove('hidden');
      el.innerHTML = `<b>Offline — showing last known state${staleSince ? ` from ${esc(fmtTime(staleSince))}` : ''}.</b> Payment actions are paused until you reconnect; your secret R stays on this device.`;
    } else {
      el.classList.add('hidden');
      el.innerHTML = '';
    }
  }

  async function verifyAsync() {
    if (!sale || destroyed) return;
    const seq = renderKey;
    if (sale.shipmentProof) {
      const el = document.getElementById('ship-verify');
      if (el) {
        const ok = await verifyShipmentProof(sale.shipmentProof, sale.id);
        if (destroyed || seq !== renderKey || !document.getElementById('ship-verify')) return;
        el.innerHTML = `${badge(ok, 'ECDSA shipment-proof signature')}${badge(ok, 'data hash matches')}${ok ? '<span class="verify-note">Signed by the Vouch gateway identity; courier, tracking and note are tamper-evident.</span>' : '<span class="verify-note bad">Shipment proof failed verification.</span>'}`;
      }
    }
    if (sale.status === 'settled' && sale.revealedPreimage) {
      const preOk = (await sha256Hex(sale.revealedPreimage)) === sale.paymentHash.toLowerCase();
      const el = document.getElementById('receipt-verify');
      if (el) {
        if (destroyed || seq !== renderKey) return;
        if (!sale.paymentFinalChecked) {
          el.innerHTML = `${badge(preOk, 'SHA-256(R) = payment hash')}<span class="verify-pending">Fiber payment finalizing…</span>`;
        } else {
          const fibOk = sale.payment?.status === 'Success' && sale.invoiceFinalStatus === 'Paid';
          el.innerHTML = `${badge(preOk, 'SHA-256(R) = payment hash')}${badge(fibOk, 'Fiber payment Success')}`;
        }
      }
    }
  }

  async function makeQr() {
    const img = document.getElementById('handover-qr');
    if (!img || !sale) return;
    try {
      const url = `${QR_ORIGIN || location.origin}/#/sale/${sale.id}?handover=1`;
      const dataUrl = await QRCode.toDataURL(url, { width: 320, margin: 1, color: { dark: '#14161c', light: '#fffdf7' } });
      if (destroyed || !document.getElementById('handover-qr')) return;
      img.src = dataUrl;
      const dl = document.getElementById('qr-download');
      if (dl) { dl.href = dataUrl; dl.download = `vouch-handover-${sale.id}.png`; }
      const urlEl = document.getElementById('qr-url');
      if (urlEl) urlEl.textContent = url;
      img.onclick = () => img.closest('.qr-card')?.classList.toggle('zoom-open');
    } catch { /* ignore */ }
  }

  function tickDynamics() {
    if (!sale || destroyed) return;
    const now = Date.now();
    root.querySelectorAll('[data-countdown-to]').forEach((el) => {
      const to = Number(el.dataset.countdownTo);
      el.textContent = fmtClock(to - now);
      el.classList.toggle('urgent', to - now < 15000);
    });
  }

  function btnBusy(id, busy, label) {
    const btn = document.getElementById(id);
    if (!btn) return;
    btn.disabled = busy;
    const span = btn.querySelector('span');
    if (span && label) span.textContent = label;
  }

  function attachPhotoPicker(inputId, previewId, store, max) {
    const input = document.getElementById(inputId);
    const preview = document.getElementById(previewId);
    if (!input || !preview) return;
    const render = () => {
      preview.innerHTML = store.map((src, i) => `
        <figure class="photo-preview">
          <img src="${esc(src)}" alt="Attached evidence photo ${i + 1}" />
          <button type="button" class="photo-remove" data-picker-remove="${i}" aria-label="Remove photo ${i + 1}">×</button>
        </figure>`).join('');
    };
    input.addEventListener('change', async () => {
      const files = [...(input.files || [])];
      input.value = '';
      if (!files.length) return;
      const room = Math.max(0, max - store.length);
      if (files.length > room) toast(`Up to ${max} photo${max === 1 ? '' : 's'} — extra files skipped`, true);
      for (const file of files.slice(0, room)) {
        try { store.push(await preparePhoto(file, { maxDim: 1000, maxBytes: 150 * 1024 })); }
        catch (err) { toast(err?.message || 'Could not read that photo', true); }
      }
      render();
    });
    preview.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-picker-remove]');
      if (!btn) return;
      store.splice(Number(btn.dataset.pickerRemove), 1);
      render();
    });
  }

  function bindHandlers() {
    bindCopyButtons(root);
    const on = (id, ev, fn) => { const el = document.getElementById(id); if (el) el.addEventListener(ev, fn); };
    const buyerUrl = `${QR_ORIGIN || location.origin}/#/sale/${sale.id}`;
    const msg = shareMessage(sale, buyerUrl);
    const offlineGuard = (what) => {
      if (!offline && navigator.onLine !== false) return false;
      toast(`You’re offline — reconnect to ${what}. Your secret R stays on this device.`, true);
      return true;
    };
    root.querySelectorAll('.sale-photo-thumb').forEach((btn) => btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.photoIndex);
      const main = document.getElementById('sale-photo-main');
      const src = Array.isArray(sale.photos) ? sale.photos[idx] : null;
      if (main && src) {
        main.src = src;
        root.querySelectorAll('.sale-photo-thumb').forEach((b) => b.classList.toggle('active', b === btn));
      }
    }));
    attachPhotoPicker('dispute-photos', 'dispute-preview', disputePhotos, 2);
    attachPhotoPicker('dispute-response-photos', 'dispute-response-preview', responsePhotos, 1);
    on('copy-link-btn', 'click', () => copyTextFallback(buyerUrl, 'Buyer link copied'));
    on('copy-wa-btn', 'click', () => copyTextFallback(msg, 'WhatsApp / DM message copied'));
    on('share-btn', 'click', async () => {
      if (navigator.share) {
        try { await navigator.share({ title: `Protected sale: ${sale.title}`, text: msg, url: buyerUrl }); return; }
        catch (err) { if (err?.name === 'AbortError') return; }
      }
      copyTextFallback(msg, 'Share message copied — paste it in your chat');
    });
    on('copy-invoice-btn', 'click', () => copyTextFallback(sale.invoiceAddress || '', 'Hold invoice copied'));
    on('qr-copy-url-btn', 'click', () => { const u = document.getElementById('qr-url')?.textContent || `${QR_ORIGIN || location.origin}/#/sale/${sale.id}?handover=1`; copyTextFallback(u, 'Handover link copied'); });
    on('fill-ship-demo', 'click', () => {
      const c = document.getElementById('courier'); const t = document.getElementById('tracking'); const n = document.getElementById('ship-note');
      if (c) c.value = 'DHL Express'; if (t) t.value = 'JD0146000034891234'; if (n) n.value = 'Handed to courier in original box, sealed';
      toast('Demo values filled — review before signing');
    });
    on('retry-load-btn', 'click', () => refresh(true));

    on('accept-btn', 'click', async () => {
      if (offlineGuard('accept')) return;
      btnBusy('accept-btn', true, 'Generating secret & hold invoice…');
      try {
        // Reuse an existing local R so a retry after a timeout never overwrites the secret
        let R = loadLocal(`vouch-market:r:${sale.id}`);
        if (!/^0x[0-9a-f]{64}$/.test(R || '')) { R = newSecret(); saveLocal(`vouch-market:r:${sale.id}`, R); }
        const H = await sha256Hex(R);
        await api(`/api/sales/${sale.id}/accept`, { method: 'POST', body: { paymentHash: H, buyerName: document.getElementById('buyer-name')?.value?.trim() || null } });
        toast('Accepted — back up your secret R and pay the hold');
        await refresh(true);
      } catch (err) {
        if (err?.status === 409 && err?.data?.error === 'already_accepted') { toast('The buyer already accepted this sale'); await refresh(true); return; }
        toast(err.message, true);
        btnBusy('accept-btn', false, `Accept & lock $${sale.priceUsd.toLocaleString()} →`);
      }
    });

    on('pay-btn', 'click', async () => {
      if (offlineGuard('pay')) return;
      btnBusy('pay-btn', true, 'Sending real Fiber payment…');
      try {
        await api(`/api/sales/${sale.id}/pay-demo`, { method: 'POST' });
        toast('Payment received — funds are locked');
        await refresh(true);
      } catch (err) {
        toast(err.message, true);
        btnBusy('pay-btn', false, `Pay ${sale.priceFibt} Fibt from testnet demo wallet`);
      }
    });

    on('confirm-btn', 'click', async () => {
      if (offlineGuard('release payment')) return;
      const R = (loadLocal(`vouch-market:r:${sale.id}`) || document.getElementById('manual-r')?.value || '').trim().toLowerCase();
      if (!/^0x[0-9a-f]{64}$/.test(R)) { toast('Enter a valid 32-byte hex secret R', true); return; }
      const ok = window.confirm(`Release ${sale.priceFibt} Fibt ($${sale.priceUsd.toLocaleString()}) to ${sale.seller.name}?\n\nOnly confirm after you have inspected the item and it matches the listing. This cannot be undone.`);
      if (!ok) return;
      btnBusy('confirm-btn', true, 'Verifying and settling on Fiber…');
      try {
        const res = await api(`/api/sales/${sale.id}/confirm`, { method: 'POST', body: { R } });
        removeLocal(`vouch-market:r:${sale.id}`);
        if (res?.sale) { sale = res.sale; saveSaleCache(sale); renderKey = keyFor(sale); renderShell(); }
        else await refresh(true);
        toast('Confirmed — payment released');
        await waitForFinalization();
      } catch (err) {
        toast(err?.message || 'Confirm failed — check your connection and try again. Your secret R is still saved.', true);
        btnBusy('confirm-btn', false, `I have the item — release ${sale.priceFibt} Fibt`);
      }
    });

    on('cancel-btn', 'click', async () => {
      if (offlineGuard('cancel')) return;
      if (!window.confirm('Cancel this sale and return the held funds? The hold invoice is cancelled on Fiber.')) return;
      try {
        await api(`/api/sales/${sale.id}/cancel`, { method: 'POST' });
        toast('Sale cancelled — funds returned');
        await refresh(true);
      } catch (err) { toast(err.message, true); }
    });

    on('ship-btn', 'click', async () => {
      if (offlineGuard('mark shipped')) return;
      const courier = document.getElementById('courier')?.value?.trim();
      const tracking = document.getElementById('tracking')?.value?.trim();
      if (!courier || !tracking) { toast('Courier and tracking reference are required', true); return; }
      if (!window.confirm(`Sign and publish shipment proof?\n\n${courier} · ${tracking}\n\nThis is public and tamper-evident — enter real shipment details.`)) return;
      btnBusy('ship-btn', true, 'Signing shipment proof…');
      try {
        await api(`/api/sales/${sale.id}/ship`, { method: 'POST', body: { courier, tracking, note: document.getElementById('ship-note')?.value?.trim() || '' } });
        toast('Marked shipped — signed proof published');
        await refresh(true);
      } catch (err) {
        toast(err.message, true);
        btnBusy('ship-btn', false, 'Mark shipped & sign shipment proof');
      }
    });

    on('dispute-btn', 'click', async () => {
      if (offlineGuard('open a dispute')) return;
      const note = document.getElementById('dispute-note')?.value?.trim() || '';
      if (!note && !disputePhotos.length) { toast('Add a note or a photo describing the problem', true); return; }
      if (!window.confirm('Open a dispute? Automatic refund is paused for review until it is resolved. You can still confirm receipt later.')) return;
      try {
        await api(`/api/sales/${sale.id}/dispute`, { method: 'POST', body: { note, photos: disputePhotos } });
        disputePhotos = [];
        toast('Dispute opened — automatic refund paused');
        await refresh(true);
      } catch (err) { toast(err.message, true); }
    });

    on('dispute-response-btn', 'click', async () => {
      if (offlineGuard('send a dispute response')) return;
      const note = document.getElementById('dispute-response-note')?.value?.trim() || '';
      if (!note && !responsePhotos.length) { toast('Add a note or a photo for your response', true); return; }
      btnBusy('dispute-response-btn', true, 'Sending response…');
      try {
        await api(`/api/sales/${sale.id}/dispute-response`, { method: 'POST', body: { note, photos: responsePhotos } });
        responsePhotos = [];
        toast('Response sent to the buyer');
        await refresh(true);
      } catch (err) {
        toast(err.message, true);
        btnBusy('dispute-response-btn', false, 'Send response');
      }
    });

    on('refund-btn', 'click', async () => {
      if (offlineGuard('refund the buyer')) return;
      const note = document.getElementById('refund-note')?.value?.trim() || '';
      const prompt = sale.status === 'awaiting_payment'
        ? 'Cancel this sale? The unpaid hold invoice will be cancelled and the link will stop working.'
        : `Refund ${sale.priceFibt} Fibt ($${sale.priceUsd.toLocaleString()}) to the buyer?\n\nThe hold is cancelled at Received, their funds return with no reverse payment, and no bond is slashed. This ends the sale.`;
      if (!window.confirm(prompt)) return;
      btnBusy('refund-btn', true, 'Returning funds…');
      try {
        const res = await api(`/api/sales/${sale.id}/refund`, { method: 'POST', body: { note } });
        if (res?.sale) { sale = res.sale; saveSaleCache(sale); renderKey = keyFor(sale); renderShell(); }
        toast(sale.status === 'cancelled' ? 'Refunded — funds returned to the buyer' : 'Sale updated');
        await refresh(true);
      } catch (err) {
        toast(err.message, true);
        btnBusy('refund-btn', false, 'Refund the buyer');
      }
    });
  }

  function renderShell() {
    disputePhotos = [];
    responsePhotos = [];
    root.innerHTML = pageHtml(sale, role);
    bindHandlers();
    tickDynamics();
    setOfflineUI();
    verifyAsync();
    makeQr();
  }

  async function refresh(force = false) {
    const r = await fetchSale();
    if (destroyed) return;
    if (r.ok) {
      const wasStale = offline;
      sale = r.sale;
      offline = false;
      staleSince = null;
      saveSaleCache(sale);
      const key = keyFor(sale);
      if (force || key !== renderKey || wasStale || !root.querySelector('.sale-wrap')) {
        renderKey = key;
        renderShell();
      } else {
        tickDynamics();
        setOfflineUI();
      }
      return;
    }
    const err = r.error;
    if (err?.status === 404) { root.innerHTML = notFoundHtml(err); return; }
    if (sale) {
      if (!offline) staleSince = Date.now();
      offline = true;
      setOfflineUI();
      return;
    }
    offline = true; staleSince = Date.now();
    root.innerHTML = offlineErrorHtml(err);
    document.getElementById('retry-load-btn')?.addEventListener('click', () => refresh(true));
  }

  async function waitForFinalization(maxMs = 5000) {
    const start = Date.now();
    while (!destroyed && Date.now() - start < maxMs) {
      if (sale?.paymentFinalChecked) return;
      await new Promise((r) => setTimeout(r, 250));
      const r = await fetchSale();
      if (destroyed) return;
      if (r.ok) {
        sale = r.sale; offline = false; saveSaleCache(sale);
        renderKey = keyFor(sale); renderShell();
        if (sale.paymentFinalChecked || (sale.payment?.status && sale.payment.status !== 'Success')) return;
      }
    }
  }

  // 1) Render last-known state immediately if we have it, then revalidate.
  const cached = loadSaleCache(id);
  if (cached?.sale) {
    sale = cached.sale; offline = true; staleSince = cached.savedAt; renderKey = keyFor(sale); renderShell();
  } else {
    root.innerHTML = `<div class="loading-block"><span class="spinner"></span>Loading protected sale…</div>`;
  }
  await refresh(true);

  const onOnline = () => { if (!destroyed) refresh(true); };
  const onOffline = () => { if (sale) { if (!offline) staleSince = Date.now(); offline = true; setOfflineUI(); } };
  const onVisible = () => { if (!destroyed && !document.hidden && offline) refresh(true); };
  window.addEventListener('online', onOnline);
  window.addEventListener('offline', onOffline);
  document.addEventListener('visibilitychange', onVisible);

  pollTimer = setInterval(() => { if (!destroyed && !document.hidden) refresh(false); }, 1500);
  tickTimer = setInterval(() => tickDynamics(), 500);

  return () => {
    destroyed = true;
    clearInterval(pollTimer);
    clearInterval(tickTimer);
    window.removeEventListener('online', onOnline);
    window.removeEventListener('offline', onOffline);
    document.removeEventListener('visibilitychange', onVisible);
  };
}
