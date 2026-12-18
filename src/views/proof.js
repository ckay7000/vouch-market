import { api } from '../lib/api.js';
import { esc, shortHash, fmtTime, copyButton, bindCopyButtons, shannons } from '../lib/ui.js';
import { sha256Hex as browserSha256 } from '../lib/crypto.js';
import { STATUS_PILL, statusLabel } from './home.js';

function chanRows(label, c) {
  if (!c) return `<div class="console-row"><span>${esc(label)}</span><b>unavailable</b></div>`;
  return `
    <div class="console-row"><span>${esc(label)} state</span><b>${esc(c.state)} · ${c.enabled ? 'enabled' : 'disabled'}</b></div>
    <div class="console-row"><span>${esc(label)} local balance</span><b>${shannons(c.local_balance)}</b></div>
    <div class="console-row"><span>${esc(label)} remote balance</span><b>${shannons(c.remote_balance)}</b></div>
    <div class="console-row"><span>${esc(label)} offered TLC</span><b>${shannons(c.offered_tlc_balance)}</b></div>
    <div class="console-row"><span>${esc(label)} received TLC</span><b>${shannons(c.received_tlc_balance)}</b></div>`;
}

function saleProofCard(s) {
  const snaps = s.evidence?.balances || [];
  const rpc = s.evidence?.rpc || [];
  const r = s.revealedPreimage;
  return `
  <article class="proof-card">
    <div class="proof-head">
      <div>
        <div class="proof-idline">
          <span class="mono muted small">${esc(s.id)}</span>
          <span class="pill ${STATUS_PILL[s.status] || 'pill-muted'}">${esc(statusLabel(s))}</span>
          <span class="pill pill-muted">${s.mode === 'meetup' ? 'meetup · QR' : 'shipped · signed proof'}</span>
        </div>
        <h3>${esc(s.title)}</h3>
        <p class="proof-brief">${esc(s.seller.name)} @${esc(s.seller.handle)} · ${esc(s.seller.city)} → ${esc(s.buyer?.name || 'buyer')} · ${esc(s.category)}</p>
      </div>
      <div class="proof-price">$${s.priceUsd.toLocaleString()}<small>${s.priceFibt} Fibt · bond $${s.bond.usd} (${s.bond.fibt} Fibt)</small></div>
    </div>
    <div class="proof-grid proof-grid-4">
      <div><span>Payment hash H</span>${s.paymentHash ? `<code class="mono">${esc(shortHash(s.paymentHash, 16, 10))}</code>` : '<b class="muted">—</b>'}</div>
      <div><span>Hold invoice</span><b>${esc(s.invoiceFinalStatus || s.invoiceStatus || '—')}${s.payment?.status ? ` / ${esc(s.payment.status)}${s.payment.failedError ? ` · ${esc(s.payment.failedError)}` : ''}` : ''}</b></div>
      <div><span>Buyer demo wallet</span><b>${s.payment ? (s.payment.demoWallet ? 'testnet demo node' : 'external wallet') : '—'}</b></div>
      <div><span>Delivery window</span><b>${s.deliveryWindowSeconds >= 3600 ? `${Math.round(s.deliveryWindowSeconds / 3600)}h` : `${s.deliveryWindowSeconds}s`}${s.deadlineAt ? ` · ends ${esc(fmtTime(s.deadlineAt))}` : ''}</b></div>
      <div><span>Revealed preimage R</span>${r ? `<code class="mono">${esc(shortHash(r, 16, 8))}</code>` : '<b class="muted">—</b>'}</div>
      <div><span>SHA-256(R) = H</span>${r && s.paymentHash ? `<b class="hash-check" data-preimage="${esc(r)}" data-hash="${esc(s.paymentHash)}">checking…</b>` : '<b class="muted">—</b>'}</div>
      <div><span>Shipped</span><b>${s.shippedAt ? esc(fmtTime(s.shippedAt)) : '—'}</b></div>
      <div><span>Settled / failed</span><b>${s.settledAt ? esc(fmtTime(s.settledAt)) : (s.failedAt ? esc(fmtTime(s.failedAt)) : '—')}</b></div>
    </div>
    ${s.shipmentProof ? `
    <div class="proof-ship">
      <div class="card-eyebrow">SIGNED SHIPMENT PROOF (ECDSA P-256)</div>
      <div class="proof-grid proof-grid-4">
        <div><span>Courier</span><b>${esc(s.shipmentProof.data?.courier)}</b></div>
        <div><span>Tracking / waybill</span><b class="mono">${esc(s.shipmentProof.data?.tracking)}</b></div>
        <div><span>Note</span><b>${esc(s.shipmentProof.data?.note || '—')}</b></div>
        <div><span>Data hash</span><code class="mono">${esc(shortHash(s.shipmentProof.dataHash, 16, 8))}</code></div>
      </div>
      <pre class="rpc-json">${esc(JSON.stringify({ payload: s.shipmentProof.payload, alg: s.shipmentProof.alg, signature: shortHash(s.shipmentProof.signature, 28, 16), publicKeySpkiB64: shortHash(s.shipmentProof.publicKeySpkiB64, 28, 16) }, null, 1))}</pre>
    </div>` : ''}
    ${s.bond.status === 'slashed' && s.bond.slash ? `
    <div class="proof-slash">
      <div class="card-eyebrow">BOND SLASHED · REAL KEYSEND PAYOUT</div>
      <div class="proof-grid proof-grid-4">
        <div><span>Amount</span><b>$${s.bond.slash.amountUsd} · ${s.bond.slash.amountUnits} Fibt</b></div>
        <div><span>Reason</span><b>${esc(s.bond.slash.reason)}</b></div>
        <div><span>Keysend status</span><b>${esc(s.bond.slash.status)}</b></div>
        <div><span>Payout hash</span><code class="mono">${esc(shortHash(s.bond.slash.paymentHash, 16, 8))}</code></div>
      </div>
    </div>` : ''}
    ${s.disputedAt ? `<div class="proof-dispute"><b>Dispute opened ${esc(fmtTime(s.disputedAt))}</b>${s.disputeNote ? ` — ${esc(s.disputeNote)}` : ''}${s.disputeEvidence?.photos?.length ? ` (${s.disputeEvidence.photos.length} evidence photo${s.disputeEvidence.photos.length === 1 ? '' : 's'})` : ''}. ${s.disputeResponse ? `Seller responded ${esc(fmtTime(s.disputeResponse.at))}${s.disputeResponse.note ? `: “${esc(s.disputeResponse.note)}”` : '.'}` : ''} ${s.status === 'settled' ? 'Resolved by buyer confirmation.' : (s.status === 'cancelled' && s.cancelReason === 'seller_refunded') ? 'Resolved by seller refund.' : (s.status === 'held' || s.status === 'shipped') ? 'Automatic refund paused for review.' : `Ended as ${esc(s.status)}.`}</div>` : ''}
    ${s.cancelReason ? `<div class="proof-dispute"><b>${s.cancelReason === 'seller_refunded' ? 'Seller refunded the buyer' : s.cancelReason === 'buyer_cancelled' ? 'Buyer cancelled before handover' : s.cancelReason === 'invoice_expired' ? 'Unpaid invoice expired' : 'Sale failed'}</b>${s.cancelNote ? ` — “${esc(s.cancelNote)}”` : ''}.</div>` : ''}
    <details class="proof-details">
      <summary>Raw RPC &amp; balance snapshots <span class="evidence-meta">${rpc.length} records · ${snaps.length} snapshots</span></summary>
      <div class="proof-details-inner">
        ${snaps.map((b) => `
          <div class="snap-row">
            <div class="snap-label">${esc(b.label)} <span class="snap-time">${esc(fmtTime(b.at))}</span></div>
            <div class="snap-vals">
              <div><b>Seller node</b> local ${shannons(b.payee?.local_balance)} · received TLC ${shannons(b.payee?.received_tlc_balance)} · remote ${shannons(b.payee?.remote_balance)}</div>
              <div><b>Buyer/demo node</b> local ${shannons(b.payer?.local_balance)} · offered TLC ${shannons(b.payer?.offered_tlc_balance)} · remote ${shannons(b.payer?.remote_balance)}</div>
            </div>
          </div>`).join('')}
        ${rpc.map((x) => `
          <div class="rpc-row">
            <div class="rpc-head"><span class="rpc-node">${esc(x.node)}</span><code class="mono">${esc(x.method)}</code><span class="rpc-time">${esc(fmtTime(x.at))}</span></div>
            <pre class="rpc-json">${esc(JSON.stringify({ params: x.params, result: x.result }, null, 1))}</pre>
          </div>`).join('')}
      </div>
    </details>
    <div class="proof-links">
      <a class="proof-open" href="#/sale/${esc(s.id)}">Buyer view →</a>
      <a class="proof-open" href="#/sale/${esc(s.id)}/seller">Seller desk</a>
    </div>
  </article>`;
}

export async function renderProof(root) {
  root.innerHTML = `<div class="loading-block"><span class="spinner"></span>Loading live proof…</div>`;
  let proof;
  try { proof = await api('/api/proof'); }
  catch (err) {
    root.innerHTML = `<section class="wrap section"><div class="error-box"><h2>Proof API unreachable</h2><p>${esc(err.message)}</p></div></section>`;
    return;
  }
  const st = proof.stats || {};
  const ch = proof.channel;
  const proto = proof.protocol || {};
  const t = proof.timings || {};
  const proofSales = proof.sales || [];
  const settledExample = proofSales.find((s) => s.status === 'settled') || null;
  const ghostExample = proofSales.find((s) => s.status === 'failed') || null;
  const fmtMs = (v) => (v == null ? '—' : (v >= 100 ? `${Math.round(v)} ms` : `${Math.round(v * 10) / 10} ms`));
  const measurements = [
    ['settle_invoice RPC', 'settleRpcMs'],
    ['Confirm handler → response', 'confirmHandlerMs'],
    ['Background finalization', 'finalizeMs'],
    ['Deadline → cancel call', 'deadlineToCancelStartMs'],
    ['cancel_invoice → Cancelled', 'cancelToCancelledMs'],
    ['cancel → payer Failed', 'cancelToFailedMs'],
    ['Bond keysend RPC', 'keysendRpcMs'],
    ['Keysend → Success poll', 'bondPollMs'],
    ['Deadline → bond slashed', 'deadlineToBondSlashedMs'],
  ];
  const measHtml = measurements.map(([label, key]) => {
    const row = t[key] || {};
    return `<div><span>${esc(label)}</span><b>${row.median != null ? fmtMs(row.median) : '—'}</b><small>${row.n ? `n=${row.n} · range ${fmtMs(row.min)}–${fmtMs(row.max)}` : 'no samples yet'}</small></div>`;
  }).join('');
  root.innerHTML = `
  <section class="wrap section">
    <!-- proof guide -->
    <div class="page-head">
      <div class="eyebrow">LIVE PROOF · CKB PUDGE TESTNET</div>
      <h1>Every claim, checkable.</h1>
      <p>This page reads the running Vouch gateway. Each protected sale below carries its real Fiber RPC calls, hold invoice states, channel balance snapshots, signed shipment proofs, settlement preimages, cancellation evidence and keysend bond payouts. No mock rail in the product path.</p>
    </div>

    <section class="proof-guide" aria-label="How to read the proof page">
      <div class="eyebrow">30-SECOND GUIDE</div>
      <h2>What this page proves.</h2>
      <div class="proof-guide-grid">
        <div><b>1 · Money is locked, not sent</b><p>After the buyer pays, the seller node reads <code>get_invoice = Received</code>. The buyer’s channel shows a held TLC; the seller’s spendable balance has not moved.</p></div>
        <div><b>2 · Buyer releases, seller gets paid</b><p>When the buyer reveals secret <code>R</code>, the gateway calls <code>settle_invoice(H, R)</code>. Invoice becomes <code>Paid</code>, payment <code>Success</code>, and each settled sale below checks <code>SHA-256(R) = H</code> in your browser.</p></div>
        <div><b>3 · Missed deadline refunds + bond</b><p><code>cancel_invoice(H)</code> cancels at <code>Received</code> with no reverse payment; the seller’s bond follows by real keysend. If Vouch is offline past final expiry, Fiber protocol expiry returns the funds.</p></div>
      </div>
      <div class="proof-guide-actions">
        ${settledExample ? `<a class="btn btn-outline btn-sm" href="#/sale/${esc(settledExample.id)}">See a completed sale →</a>` : ''}
        ${ghostExample ? `<a class="btn btn-outline btn-sm" href="#/sale/${esc(ghostExample.id)}">See a ghost refund + bond →</a>` : ''}
        <form id="verify-sale-form" class="verify-sale-form" autocomplete="off">
          <label for="verify-sale-id">Verify a sale</label>
          <input id="verify-sale-id" placeholder="sal_…" maxlength="40" aria-label="Sale ID" />
          <button class="btn btn-dark btn-sm" type="submit">Open</button>
        </form>
      </div>
      <p class="form-fine" id="verify-sale-hint">Paste any sale ID from the cards below to open its page and receipts.</p>
    </section>

    <div class="proof-console">
      <div class="console-col">
        <div class="console-title">NETWORK</div>
        <div class="console-row"><span>Network</span><b>${esc(proof.network.name)}</b></div>
        <div class="console-row"><span>Currency</span><b>${esc(proof.network.currency)} · testnet CKB</b></div>
        <div class="console-row"><span>Demo notional</span><b>1 Fibt = $${(proof.network.notionalUsdPerFibt || 100).toLocaleString()}</b></div>
        <div class="console-row"><span>FNN version</span><b>${esc(proof.network.fnnVersion || '—')}</b></div>
        <div class="console-row"><span>Hold hash algorithm</span><b>sha256</b></div>
        <div class="console-row"><span>Hold final expiry</span><b>window + ${Math.round((proto.finalExpiryMarginMs || 600000) / 60000)} min · ${Math.round((proto.finalExpiryMinMs || 9600000) / 60000)} min–${Math.round((proto.finalExpiryMaxMs || 1209600000) / 86400000)} d</b></div>
        <div class="console-row"><span>Max delivery window</span><b>${((proto.maxDeliveryWindowSeconds || 1209000) / 86400).toFixed(2)} days (FNN TLC cap)</b></div>
        <div class="console-row"><span>Gateway time</span><b>${esc(fmtTime(proof.at))}</b></div>
        <div class="console-title spacer">GATEWAY SIGNING KEY (ECDSA P-256)</div>
        <div class="console-key mono">${esc(proof.gateway.publicKeySpkiB64)}</div>
        <div class="console-row"><span>Shipment format</span><code class="mono small">${esc(proof.gateway.shipmentPayloadFormat)}</code></div>
      </div>
      <div class="console-col">
        <div class="console-title">CHANNEL · ${esc(shortHash(ch?.payee?.channel_id, 12, 8))}</div>
        ${chanRows('Seller (payee)', ch?.payee)}
        <div class="console-row"><span>Funding outpoint</span><code class="mono small">${esc(shortHash(ch?.payee?.channel_outpoint, 16, 8))}</code></div>
      </div>
      <div class="console-col">
        <div class="console-title">COUNTERPARTY</div>
        ${chanRows('Demo payer', ch?.payer)}
        <div class="console-row"><span>Seller node pubkey</span><code class="mono small">${esc(shortHash(proof.nodes.payee.pubkey, 16, 8))}</code></div>
        <div class="console-row"><span>Demo payer pubkey</span><code class="mono small">${esc(shortHash(proof.nodes.payer.pubkey, 16, 8))}</code></div>
        <div class="console-row"><span>Bond recipient</span><b>demo payer node</b></div>
      </div>
    </div>

    <div class="measured-card">
      <div class="section-head left">
        <div class="eyebrow">MEASURED ON PUDGE</div>
        <h2>Real timings, recorded by the gateway.</h2>
        <p>Every settled, cancelled and ghost-refunded sale records its own stage timings on the sale object. Median and range across the sales currently on this gateway (milliseconds). The confirm response returns immediately after <code>settle_invoice</code>; final status verification and the balance snapshot complete in the background.</p>
      </div>
      <div class="measure-grid">${measHtml}</div>
    </div>

    <div class="count-strip mkt-counts">
      <div><b>${st.held ?? 0}</b><span>funds locked now</span></div>
      <div><b>$${(st.protectedVolumeUsd ?? 0).toLocaleString()}</b><span>protected volume</span></div>
      <div><b>${st.settled ?? 0}</b><span>completed &amp; paid</span></div>
      <div><b>$${(st.settledVolumeUsd ?? 0).toLocaleString()}</b><span>settled to sellers</span></div>
      <div><b>${st.shipped ?? 0}</b><span>shipped · signed proofs</span></div>
      <div><b>${st.ghostRefunds ?? 0}</b><span>ghost refunds (real expiry)</span></div>
      <div><b>${st.bondSlashes ?? 0}</b><span>bond slashes (keysend)</span></div>
      <div><b>$${(st.bondSlashedUsd ?? 0).toLocaleString()}</b><span>paid to buyers</span></div>
    </div>

    <div class="truth-grid">
      <div class="truth-col truth-real">
        <div class="truth-head"><i class="dot"></i>REAL ON PUDGE TODAY</div>
        <ul>${(proof.truth?.real || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
      <div class="truth-col truth-aid">
        <div class="truth-head"><i class="dot"></i>TESTNET DEMO ELEMENTS (LABELLED)</div>
        <ul>${(proof.truth?.labelled_testnet_aids || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
      <div class="truth-col truth-not">
        <div class="truth-head"><i class="dot"></i>NOT YET BUILT</div>
        <ul>${(proof.truth?.not_yet || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
      </div>
    </div>

    <div class="section-head left">
      <div class="eyebrow">SALE PROOFS</div>
      <h2>Raw evidence, newest first.</h2>
      <p>Expand any sale to read every RPC call and channel balance snapshot recorded at each state change. Values are in Fibt (1 Fibt = 100,000,000 shannons; testnet demo notional $100/Fibt).</p>
    </div>
    <div class="proof-list">
      ${(proof.sales || []).length ? proof.sales.map(saleProofCard).join('') : '<div class="empty-card">No sales yet. <a href="#/sell">Create the first protected sale →</a></div>'}
    </div>

    <div class="verify-box">
      <div class="eyebrow">VERIFY IT YOURSELF</div>
      <h2>Four checks anyone can run.</h2>
      <ol class="verify-steps">
        <li><b>Hold &amp; settlement.</b> For each settled sale, hash the published preimage <code>R</code> with SHA-256 and compare to <code>paymentHash</code>; the channel snapshots show the payer’s <code>offered_tlc_balance</code> (held) and both <code>local_balance</code> values moving only after <code>settle_invoice</code> returns Paid/Success.</li>
        <li><b>Shipment proof.</b> Each shipped sale publishes an ECDSA P-256 signature over <code>vouch-market:shipment-proof:v1|saleId|dataHash|at</code>, where <code>dataHash = SHA-256(stable JSON of courier, tracking, note, shippedAt)</code>. The buyer page verifies it in-browser against the gateway public key above.</li>
        <li><b>Deadline expiry.</b> For ghost-delivery sales the RPC log shows <code>get_invoice → Received</code>, then <code>cancel_invoice → Cancelled</code> with the payer payment <code>Failed / InvoiceCancelled</code> — no reverse payment — plus a real keysend <code>Success</code> for the seller bond. The invoice is created with <code>final_expiry_delta</code> = window + 10 min, so protocol TLC expiry is only a last-resort backstop if the service is offline past the deadline.</li>
        <li><b>Buyer-held secret.</b> The hold invoice commits only to <code>H = SHA-256(R)</code>. The gateway and seller node never see <code>R</code> until the buyer confirms; calling confirm with any other value returns <code>hash_mismatch</code> and no settlement.</li>
      </ol>
      <div class="verify-actions">
        <a class="btn btn-dark" href="#/sell">Run a protected sale</a>
        <a class="btn btn-outline" href="#/how">Read the protocol</a>
      </div>
    </div>
  </section>`;
  bindCopyButtons(root);
  void copyButton;
  const verifyForm = document.getElementById('verify-sale-form');
  verifyForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = (document.getElementById('verify-sale-id')?.value || '').trim();
    const m = raw.match(/sal_[a-f0-9]{6,20}/);
    const hint = document.getElementById('verify-sale-hint');
    if (!m) {
      if (hint) hint.textContent = 'Enter a sale ID like sal_… from one of the sale cards below.';
      return;
    }
    location.hash = `#/sale/${m[0]}`;
  });
  // Verify each published preimage against its payment hash in the browser.
  root.querySelectorAll('.hash-check').forEach(async (el) => {
    try {
      const ok = (await browserSha256(el.dataset.preimage)) === el.dataset.hash.toLowerCase();
      el.textContent = ok ? '✓ SHA-256(R) = H' : '✗ mismatch';
      el.classList.add(ok ? 'hash-ok' : 'hash-bad');
    } catch {
      el.textContent = '—';
    }
  });
}
