import { api } from '../lib/api.js';
import { esc, toast } from '../lib/ui.js';
import { preparePhoto } from '../lib/photos.js';

export function renderSell(root) {
  root.innerHTML = `
  <section class="wrap section sell-wrap">
    <div class="sell-grid">
      <div class="sell-copy">
        <a class="back-link" href="#/">← Home</a>
        <div class="eyebrow">FOR SELLERS</div>
        <h1>Create a protected sale.</h1>
        <p class="sell-lede">Send one link in Instagram, TikTok, WhatsApp or Marketplace chat. The buyer’s money locks in the paying channel before you meet or ship — you see real proof of funds, not a screenshot — and you get paid the moment they confirm the item is in their hands.</p>
        <div class="sell-points">
          <div><span class="pt-num">01</span><div><b>Real proof before handover</b><p>The buyer pays a Fiber hold invoice. Your page shows <code>Received</code> from the node; your spendable balance stays unchanged until release.</p></div></div>
          <div><span class="pt-num">02</span><div><b>Paid instantly on confirmation</b><p>Meetup: buyer scans your handover QR and confirms. Shipped: you add courier + tracking, they confirm on delivery.</p></div></div>
          <div><span class="pt-num">03</span><div><b>Bond backs your promise</b><p>You put 10% (min $5) at stake. If you never deliver by the deadline, the hold is cancelled at <code>Received</code> and your bond is paid to the buyer via keysend.</p></div></div>
        </div>
        <div class="side-mini-card muted-card">
          <div class="side-mini-title">Testnet demo</div>
          <p>Fibt has no real-money value; demo rate 1 Fibt = $100. Buyer pays from a clearly labelled testnet demo wallet or their own Fiber wallet. Your bond is an operator-backed testnet reserve paid via real keysend to the operator-funded demo payer node.</p>
        </div>
      </div>

      <div class="card create-order-card sell-form-card">
        <div class="card-eyebrow">PROTECTED SALE · 1 MINUTE</div>
        <h2>What are you selling?</h2>
        <form id="sell-form" class="form">
          <label for="title">Item title</label>
          <input id="title" maxlength="120" required placeholder="e.g. AirPods Pro (2nd gen) — boxed" />
          <label for="description">Description <span class="optional">(optional)</span></label>
          <textarea id="description" rows="2" maxlength="600" placeholder="Condition, what’s included, pickup area or shipping note"></textarea>
          <label for="photos">Photos <span class="optional">(up to 3 — optional)</span></label>
          <div class="photo-upload">
            <input id="photos" type="file" accept="image/jpeg,image/png,image/webp" multiple />
            <span class="photo-hint">First photo becomes the cover. Resized and compressed in your browser before upload (max 3).</span>
          </div>
          <div id="photo-previews" class="photo-previews" aria-live="polite"></div>
          <div class="three-col">
            <div><label for="category">Category</label><select id="category"><option>Electronics</option><option>Fashion</option><option>Furniture</option><option>Tickets</option><option>Collectibles</option><option>Other</option></select></div>
            <div><label for="priceUsd">Price (USD)</label><input id="priceUsd" type="number" min="5" max="1000" step="5" value="120" required /></div>
            <div><label for="mode">Delivery</label><select id="mode"><option value="meetup">Meet in person</option><option value="shipped">Ship it</option></select></div>
          </div>
          <p class="form-fine" id="sale-math">$120 = 1.2 Fibt testnet · seller bond $12 (0.12 Fibt) · meetup</p>
          <div class="mode-toggle" id="mode-toggle">
            <button type="button" class="mode-opt active" data-mode="meetup"><b>Meet in person</b><small>Buyer scans your handover QR at the meet</small></button>
            <button type="button" class="mode-opt" data-mode="shipped"><b>Ship it</b><small>Add courier + tracking; buyer confirms on delivery</small></button>
          </div>
          <label for="deliveryWindowSeconds">Delivery window (seconds)</label>
          <input id="deliveryWindowSeconds" type="number" min="10" max="1209000" step="1" value="86400" required />
          <p class="form-fine">Max ~14 days. The hold invoice's final expiry is set to your window + 10 minutes (FNN bounds 160 min–14 days) as a protocol backstop.</p>
          <div class="preset-row">
            <button type="button" class="link-btn" data-window="standard">Standard · hand over within 24h</button>
            <button type="button" class="link-btn" data-window="demo">Testnet demo · 2 minutes</button>
            <button type="button" class="link-btn" data-window="ghost">Ghost refund demo · 20 seconds</button>
          </div>
          <div class="three-col">
            <div><label for="sellerName">Your name</label><input id="sellerName" value="Ade Balogun" maxlength="80" required /></div>
            <div><label for="sellerHandle">Handle <span class="optional">(optional)</span></label><input id="sellerHandle" value="ade_sneakers" maxlength="40" /></div>
            <div><label for="sellerCity">City</label><input id="sellerCity" value="Lagos, Nigeria" maxlength="60" /></div>
          </div>
          <label for="buyerName">Buyer’s name <span class="optional">(optional — they can also add it when accepting)</span></label>
          <input id="buyerName" maxlength="80" placeholder="e.g. Tunde" />
          <button type="submit" class="btn btn-dark btn-lg btn-full" id="sell-btn"><span>Create protected sale &amp; get link / QR →</span></button>
          <p class="form-fine">No payment is taken from you. The buyer pays into the hold; the 10% seller bond backs on-time handover or shipment. Testnet demo only.</p>
        </form>
        <div id="sell-error" class="inline-error hidden"></div>
      </div>
    </div>
  </section>`;

  const priceEl = document.getElementById('priceUsd');
  const modeEl = document.getElementById('mode');
  const winEl = document.getElementById('deliveryWindowSeconds');
  const mathEl = document.getElementById('sale-math');
  let photoData = [];
  const photosInput = document.getElementById('photos');
  const previewsEl = document.getElementById('photo-previews');
  const MAX_PHOTOS = 3;
  function renderPhotoPreviews() {
    if (!previewsEl) return;
    previewsEl.innerHTML = photoData.map((src, i) => `
      <figure class="photo-preview">
        <img src="${esc(src)}" alt="Selected listing photo ${i + 1}" />
        ${i === 0 ? '<figcaption>Cover</figcaption>' : ''}
        <button type="button" class="photo-remove" data-remove-photo="${i}" aria-label="Remove photo ${i + 1}">×</button>
      </figure>`).join('');
  }
  photosInput?.addEventListener('change', async () => {
    const files = [...(photosInput.files || [])];
    photosInput.value = '';
    if (!files.length) return;
    const room = MAX_PHOTOS - photoData.length;
    if (files.length > room) toast(`Up to ${MAX_PHOTOS} photos — extra files were skipped`, true);
    for (const file of files.slice(0, Math.max(0, room))) {
      try {
        const data = await preparePhoto(file);
        if (photoData.length < MAX_PHOTOS) photoData.push(data);
      } catch (err) {
        toast(err?.message || 'Could not read that photo', true);
      }
    }
    renderPhotoPreviews();
  });
  previewsEl?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-photo]');
    if (!btn) return;
    photoData.splice(Number(btn.dataset.removePhoto), 1);
    renderPhotoPreviews();
  });
  function updateMath() {
    const usd = Number(priceEl.value) || 0;
    const fibt = Math.round(usd * 100) / 100 / 100;
    const bondUsd = Math.max(5, Math.round(usd * 0.1));
    const mode = modeEl.value;
    mathEl.textContent = `$${usd.toLocaleString()} = ${fibt.toFixed(2)} Fibt testnet · seller bond $${bondUsd} (${(bondUsd / 100).toFixed(2)} Fibt) · ${mode === 'meetup' ? 'meet in person' : 'shipped'}`;
  }
  priceEl.addEventListener('input', updateMath);
  modeEl.addEventListener('change', () => {
    document.querySelectorAll('.mode-opt').forEach((b) => b.classList.toggle('active', b.dataset.mode === modeEl.value));
    updateMath();
  });
  // keep the select in sync with the two big mode cards
  document.querySelectorAll('.mode-opt').forEach((b) => b.addEventListener('click', () => {
    modeEl.value = b.dataset.mode;
    document.querySelectorAll('.mode-opt').forEach((x) => x.classList.toggle('active', x === b));
    updateMath();
  }));
  root.querySelectorAll('[data-window]').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.window;
    if (k === 'standard') winEl.value = modeEl.value === 'shipped' ? 432000 : 86400;
    if (k === 'demo') winEl.value = 120;
    if (k === 'ghost') winEl.value = 20;
    toast(k === 'ghost' ? 'Ghost demo: 20-second window — buyer pays, then let it expire without shipping' : k === 'demo' ? 'Demo window set to 2 minutes' : 'Standard window set');
  }));
  document.getElementById('mode-toggle').addEventListener('click', (e) => {
    const btn = e.target.closest('.mode-opt');
    if (!btn) return;
    modeEl.value = btn.dataset.mode;
    document.querySelectorAll('.mode-opt').forEach((x) => x.classList.toggle('active', x === btn));
    updateMath();
  });
  updateMath();

  const form = document.getElementById('sell-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = document.getElementById('sell-error');
    errEl.classList.add('hidden');
    const btn = document.getElementById('sell-btn');
    btn.disabled = true;
    btn.querySelector('span').textContent = 'Pinning sale terms…';
    try {
      const res = await api('/api/sales', {
        method: 'POST',
        body: {
          title: document.getElementById('title').value.trim(),
          description: document.getElementById('description').value.trim(),
          category: document.getElementById('category').value,
          priceUsd: Number(priceEl.value),
          mode: modeEl.value,
          deliveryWindowSeconds: Number(winEl.value),
          sellerName: document.getElementById('sellerName').value.trim(),
          sellerHandle: document.getElementById('sellerHandle').value.trim(),
          sellerCity: document.getElementById('sellerCity').value.trim(),
          buyerName: document.getElementById('buyerName').value.trim() || null,
          photos: photoData,
        },
      });
      toast('Protected sale created');
      location.hash = `#/sale/${res.sale.id}/seller`;
    } catch (err) {
      errEl.textContent = err.message;
      errEl.classList.remove('hidden');
      btn.disabled = false;
      btn.querySelector('span').textContent = 'Create protected sale & get link / QR →';
    }
  });
}
