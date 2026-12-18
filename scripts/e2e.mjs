import crypto from 'node:crypto';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import { verifyShipmentProof } from '../src/lib/crypto.js';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8793';
const EXECUTABLE = process.env.CHROME_PATH || '/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
fs.mkdirSync('shots', { recursive: true });
const browser = await chromium.launch({ executablePath: EXECUTABLE, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
const sellerPage = await ctx.newPage();
const buyerPage = await ctx.newPage();
sellerPage.on('dialog', (d) => d.accept());
buyerPage.on('dialog', (d) => d.accept());
const errors = [];
for (const [name, p] of [['seller', sellerPage], ['buyer', buyerPage]]) {
  p.on('console', (m) => { if (m.type() === 'error') errors.push(`${name}: ${m.text()}`); });
  p.on('pageerror', (e) => errors.push(`${name}: PAGEERROR: ${e.message}`));
}
let fails = 0;
const check = (label, cond, extra = '') => { if (cond) console.log('PASS', label, extra); else { fails++; console.log('FAIL', label, extra); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (hex) => '0x' + crypto.createHash('sha256').update(Buffer.from(hex.replace(/^0x/, ''), 'hex')).digest('hex');
function randSecret() { return '0x' + crypto.randomBytes(32).toString('hex'); }

async function api(path, opts = {}) {
  const r = await fetch(`${BASE}${path}`, { ...opts, headers: { 'content-type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => null);
  if (!r.ok) { const e = new Error(`${path} -> ${r.status} ${JSON.stringify(j)}`); e.status = r.status; e.body = j; throw e; }
  return j;
}
async function getSale(id) { return (await api(`/api/sales/${id}`)).sale; }
async function waitSale(id, pred, timeoutMs = 20000) {
  const start = Date.now(); let last = null;
  while (Date.now() - start < timeoutMs) {
    try {
      last = await getSale(id);
      if (pred(last)) return last;
    } catch (e) { last = last || { error: e.message }; }
    await sleep(450);
  }
  throw new Error(`timeout waiting sale ${id}: status=${last?.status} inv=${last?.invoiceFinalStatus} pay=${last?.payment?.status} bond=${last?.bond?.status} err=${JSON.stringify(last?.errors || last?.error || null)}`);
}
async function waitFor(fn, timeoutMs = 12000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try { if (await fn()) return true; } catch { /* retry */ }
    await sleep(250);
  }
  throw new Error(`timeout waiting for ${label}`);
}
function snap(sale, prefix) { return [...(sale.evidence?.balances || [])].reverse().find((b) => b.label.startsWith(prefix)); }
const PNG_1X1_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const PNG_1X1_BUF = Buffer.from(PNG_1X1_B64, 'base64');
const SVG_PHOTO = 'data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64');

// ---------- 1. Landing + how ----------
await sellerPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await sellerPage.waitForSelector('.hero-mkt');
const homeText = await sellerPage.locator('body').innerText();
check('home renders digital-trade hero + scam stats + platforms', /The money stays locked/.test(homeText) && /SOCIAL COMMERCE/.test(homeText) && /digital trade and commerce/i.test(homeText) && /Facebook Marketplace/.test(homeText) && /WhatsApp/.test(homeText));
check('home hero shows fake-transfer phone mock', /TRANSFER SENT/.test(homeText) && /FAKE/.test(homeText));
await sellerPage.screenshot({ path: 'shots/e2e-00-home.png' });
await sellerPage.goto(`${BASE}/#/how`, { waitUntil: 'networkidle' });
const howText = await sellerPage.locator('#view').innerText();
check('how page renders protocol + lifecycle + FAQ', /How it works/i.test(howText) && /new_invoice/.test(howText) && /settle_invoice/.test(howText) && /final_expiry_delta/.test(howText) && /Is Vouch a marketplace/.test(howText));
await sellerPage.screenshot({ path: 'shots/e2e-00-how.png' });

// ---------- 2. Seller creates a meetup sale via UI ----------
await sellerPage.goto(`${BASE}/#/sell`, { waitUntil: 'networkidle' });
await sellerPage.waitForSelector('#sell-form');
await sellerPage.fill('#title', 'AirPods Pro (2nd gen) — boxed');
await sellerPage.fill('#description', 'Sealed box, bought last month, pickup at Ikeja City Mall.');
await sellerPage.selectOption('#category', 'Electronics');
await sellerPage.fill('#priceUsd', '120');
await sellerPage.selectOption('#mode', 'meetup');
await sellerPage.click('[data-window="demo"]');
await sellerPage.fill('#sellerName', 'Ade Balogun');
await sellerPage.fill('#sellerHandle', 'ade_sneakers');
await sellerPage.fill('#sellerCity', 'Lagos, Nigeria');
await sellerPage.fill('#buyerName', 'Tunde');
await sellerPage.setInputFiles('#photos', { name: 'airpods-demo.jpg', mimeType: 'image/jpeg', buffer: fs.readFileSync('tests/fixtures/listing-photo.jpg') });
await sellerPage.waitForSelector('#photo-previews .photo-preview img', { timeout: 10000 });
const photoPreviewCount = await sellerPage.locator('#photo-previews .photo-preview').count();
check('sell form compresses and previews an uploaded photo', photoPreviewCount === 1 && /Cover/.test(await sellerPage.locator('#photo-previews').innerText()));
const mathText = await sellerPage.locator('#sale-math').innerText();
check('sell form math: $120 → 1.2 Fibt, bond $12 (0.12 Fibt)', /1\.20 Fibt/.test(mathText) && /bond \$12 \(0\.12 Fibt\)/.test(mathText), mathText);
await sellerPage.screenshot({ path: 'shots/e2e-00-sell.png' });
await sellerPage.click('#sell-btn');
await sellerPage.waitForURL(/#\/sale\/sal_[a-f0-9]+\/seller/, { timeout: 15000 });
const id1 = sellerPage.url().match(/sal_[a-f0-9]+/)[0];
let s = await getSale(id1);
check('sale created via UI at $120 = 1.2 Fibt, bond $12 = 0.12 Fibt, meetup', s.priceFibt === 1.2 && s.bond.usd === 12 && s.bond.fibt === 0.12 && s.mode === 'meetup' && s.status === 'awaiting_buyer', JSON.stringify({ fibt: s.priceFibt, bond: s.bond }));
check('sale stores compressed listing photo', Array.isArray(s.photos) && s.photos.length === 1 && /^data:image\/jpeg;base64,/.test(s.photos[0]));
check('sale pins final_expiry_delta (max(160 min, window + 10 min))', s.finalExpiryDeltaMs === 9_600_000, JSON.stringify({ finalExpiryDeltaMs: s.finalExpiryDeltaMs, window: s.deliveryWindowSeconds }));
await sellerPage.waitForSelector('#share-btn', { timeout: 8000 });
const shareWa = await sellerPage.locator('a.share-wa').getAttribute('href');
const qrBeforeLock = await sellerPage.evaluate(() => !!document.getElementById('handover-qr'));
check('seller desk offers Share / WhatsApp link and hides QR until funds are locked', /^https:\/\/wa\.me\/\?text=/.test(shareWa || '') && !qrBeforeLock);
await sellerPage.screenshot({ path: 'shots/e2e-01-seller-awaiting.png' });
const snapCreate = snap(s, 'sale created');

// ---------- 3. Buyer accepts (browser generates R) ----------
await buyerPage.goto(`${BASE}/#/sale/${id1}`, { waitUntil: 'networkidle' });
await buyerPage.waitForSelector('#accept-btn');
await buyerPage.waitForSelector('.sale-photo-main');
const acceptText = await buyerPage.locator('#view').innerText();
const buyerPhotoSrc = await buyerPage.locator('.sale-photo-main').getAttribute('src');
check('buyer page shows protection pitch + accept CTA', /Accept & lock \$120/.test(acceptText) && /SHA-256/.test(acceptText));
check('buyer page renders listing photo + seller track record', /^data:image\/jpeg;base64,/.test(buyerPhotoSrc || '') && /SELLER RECORD/.test(acceptText) && /SELLER TRACK RECORD/.test(acceptText) && s.sellerRecord && s.sellerRecord.totalSales >= 1, JSON.stringify({ photo: (buyerPhotoSrc || '').slice(0, 30), rec: s.sellerRecord }));
await buyerPage.screenshot({ path: 'shots/e2e-02-buyer-accept.png' });
await buyerPage.fill('#buyer-name', 'Tunde');
await buyerPage.click('#accept-btn');
await buyerPage.waitForSelector('#pay-btn', { timeout: 15000 });
s = await waitSale(id1, (x) => x.status === 'awaiting_payment' && !!x.paymentHash);
const R1 = await buyerPage.evaluate((id) => localStorage.getItem(`vouch-market:r:${id}`), id1);
check('buyer browser generated R; only H = SHA-256(R) sent', /^0x[0-9a-f]{64}$/.test(R1 || '') && sha256(R1) === s.paymentHash);
check('real hold invoice issued (Open) via new_invoice', s.invoiceStatus === 'Open' && s.evidence.rpc.some((r) => r.method === 'new_invoice(hold)' && r.params?.hash_algorithm === 'sha256'));
const snapOpen = snap(s, 'buyer accepted');
await buyerPage.screenshot({ path: 'shots/e2e-03-buyer-pay.png' });

// ---------- 4. Buyer pays the hold → funds locked in buyer channel ----------
await buyerPage.click('#pay-btn');
await buyerPage.waitForSelector('#confirm-btn', { timeout: 25000 });
s = await waitSale(id1, (x) => x.status === 'held' && !!x.deadlineAt);
const snapHeld = snap(s, 'held');
check('hold invoice reaches Received; funds locked', s.invoiceStatus === 'Received' && s.heldAt && s.deadlineAt > s.heldAt);
check('funds encumbered in buyer channel; seller spendable balance unchanged', snapHeld && snapOpen && snapHeld.payer.offered_tlc_balance === snapOpen.payer.offered_tlc_balance + 1.2e8 && snapHeld.payee.local_balance === snapOpen.payee.local_balance && snapHeld.payee.received_tlc_balance === snapOpen.payee.received_tlc_balance + 1.2e8, JSON.stringify({ payerOffered: [snapOpen?.payer.offered_tlc_balance, snapHeld?.payer.offered_tlc_balance], payeeLocal: [snapOpen?.payee.local_balance, snapHeld?.payee.local_balance] }));
check('RPC evidence: new_invoice + send_payment + get_invoice', s.evidence.rpc.some((r) => r.method === 'new_invoice(hold)') && s.evidence.rpc.some((r) => r.method === 'send_payment(invoice)') && s.evidence.rpc.some((r) => r.method === 'get_invoice(polled)' && r.result?.status === 'Received'));
await buyerPage.waitForTimeout(500);
await buyerPage.screenshot({ path: 'shots/e2e-04-buyer-held.png', fullPage: true });
await sellerPage.waitForFunction(() => /FUNDS LOCKED/.test(document.getElementById('view')?.innerText || ''), null, { timeout: 12000 });
const sellerHeldText = await sellerPage.locator('#view').innerText();
await waitFor(async () => (await sellerPage.evaluate(() => document.getElementById('handover-qr')?.naturalWidth || 0)) > 0, 8000, 'seller handover QR after funds locked');
const qrDownload = await sellerPage.locator('#qr-download').getAttribute('href');
check('seller desk shows real proof of funds + handover QR (saveable) while held', /FUNDS LOCKED/.test(sellerHeldText) && /1\.2 Fibt is locked in the paying channel/.test(sellerHeldText) && /^data:image\/png;base64,/.test(qrDownload || ''));
await sellerPage.screenshot({ path: 'shots/e2e-05-seller-held.png', fullPage: true });

// ---------- 5. Buyer confirms → settle_invoice → instant payout ----------
await buyerPage.click('#confirm-btn');
await buyerPage.waitForSelector('.paid-card', { timeout: 25000 });
s = await waitSale(id1, (x) => x.status === 'settled' && x.paymentFinalChecked === true && x.payment?.status === 'Success' && x.invoiceFinalStatus === 'Paid');
check('confirm reveals R; settle_invoice → Paid and payment Success', sha256(s.revealedPreimage) === s.paymentHash && s.payment.status === 'Success' && s.invoiceFinalStatus === 'Paid');
const snapSettled = snap(s, 'settled');
check('1.2 Fibt moves buyer channel → seller node on confirmation', snapSettled && snapHeld && snapSettled.payee.local_balance === snapHeld.payee.local_balance + 1.2e8 && snapSettled.payer.local_balance === snapHeld.payer.local_balance - 1.2e8, JSON.stringify({ payee: [snapHeld?.payee.local_balance, snapSettled?.payee.local_balance] }));
await waitFor(async () => (await buyerPage.locator('#receipt-verify .verify-badge.ok').count()) >= 2, 10000, 'receipt verification badges');
check('buyer receipt verifies SHA-256(R)=H and Fiber settlement in-browser', true);
await buyerPage.waitForTimeout(400);
await buyerPage.screenshot({ path: 'shots/e2e-06-buyer-settled.png', fullPage: true });
await sellerPage.waitForFunction(() => /paid instantly to/i.test(document.getElementById('view')?.innerText || ''), null, { timeout: 12000 });
check('seller desk shows instant payout receipt', true);
await sellerPage.screenshot({ path: 'shots/e2e-07-seller-settled.png', fullPage: true });

// ---------- 6. Shipped flow via UI: signed shipment proof + confirm ----------
const shipped = (await api('/api/sales', { method: 'POST', body: {
  title: 'Sony WH-1000XM5 headphones', description: 'Brand new, sealed — shipped with tracking.', category: 'Electronics',
  priceUsd: 200, mode: 'shipped', deliveryWindowSeconds: 180, sellerName: 'Ade Balogun', sellerHandle: 'ade_sneakers', sellerCity: 'Lagos, Nigeria', buyerName: 'Chidi',
} })).sale;
const id2 = shipped.id;
check('shipped sale priced $200 = 2 Fibt, bond $20 = 0.2 Fibt', shipped.priceFibt === 2 && shipped.bond.usd === 20 && shipped.bond.fibt === 0.2);
await buyerPage.goto(`${BASE}/#/sale/${id2}`, { waitUntil: 'networkidle' });
await buyerPage.waitForSelector('#accept-btn');
await buyerPage.click('#accept-btn');
await buyerPage.waitForSelector('#pay-btn', { timeout: 15000 });
await buyerPage.click('#pay-btn');
await buyerPage.waitForSelector('#confirm-btn', { timeout: 25000 });
s = await waitSale(id2, (x) => x.status === 'held');
check('shipped sale funds locked (2 Fibt)', s.priceFibt === 2 && s.invoiceStatus === 'Received');
const R2 = await buyerPage.evaluate((id) => localStorage.getItem(`vouch-market:r:${id}`), id2);

await sellerPage.goto(`${BASE}/#/sale/${id2}/seller`, { waitUntil: 'networkidle' });
await sellerPage.waitForSelector('#ship-btn', { timeout: 15000 });
await sellerPage.fill('#courier', 'DHL Express');
await sellerPage.fill('#tracking', 'JD0146000034891234');
await sellerPage.fill('#ship-note', 'Handed to courier in original box, sealed');
await sellerPage.screenshot({ path: 'shots/e2e-08-seller-ship-form.png', fullPage: true });
await sellerPage.click('#ship-btn');
s = await waitSale(id2, (x) => x.status === 'shipped' && !!x.shipmentProof);
check('seller marks shipped: signed shipment proof published', s.shipmentProof.alg === 'ECDSA-P256-SHA256' && s.shipmentProof.payload.startsWith(`vouch-market:shipment-proof:v1|${id2}|`) && s.shipmentProof.data.tracking === 'JD0146000034891234');
check('shipment proof verifies in Node WebCrypto', await verifyShipmentProof(s.shipmentProof, id2));
await sellerPage.waitForFunction(() => /SHIPPED · WAITING FOR BUYER/.test(document.getElementById('view')?.innerText || ''), null, { timeout: 12000 });
await sellerPage.screenshot({ path: 'shots/e2e-09-seller-shipped.png', fullPage: true });

await buyerPage.waitForSelector('.ship-proof-card', { timeout: 12000 });
await waitFor(async () => (await buyerPage.locator('#ship-verify .verify-badge.ok').count()) >= 2, 10000, 'shipment proof verification badges');
const buyerShippedText = await buyerPage.locator('#view').innerText();
check('buyer page shows tracking + verified signed shipment proof', /JD0146000034891234/.test(buyerShippedText) && /DHL Express/.test(buyerShippedText) && /SIGNED SHIPMENT PROOF/.test(buyerShippedText));
await buyerPage.screenshot({ path: 'shots/e2e-10-buyer-shipped.png', fullPage: true });

// wrong preimage must be rejected and leave funds locked
let wrongErr = null;
try { await api(`/api/sales/${id2}/confirm`, { method: 'POST', body: { R: randSecret() } }); } catch (e) { wrongErr = e; }
s = await getSale(id2);
check('wrong preimage rejected (hash_mismatch), funds stay locked', wrongErr && wrongErr.status === 400 && wrongErr.body?.error === 'hash_mismatch' && s.status === 'shipped' && s.evidence.rpc.some((r) => r.method === 'verify_secret' && r.result?.ok === false));

await buyerPage.click('#confirm-btn');
await buyerPage.waitForSelector('.paid-card', { timeout: 25000 });
s = await waitSale(id2, (x) => x.status === 'settled' && x.paymentFinalChecked === true && x.payment?.status === 'Success');
check('shipped sale settles on buyer confirmation', sha256(R2) === s.paymentHash && s.revealedPreimage === R2 && s.invoiceFinalStatus === 'Paid');
await buyerPage.waitForTimeout(400);
await buyerPage.screenshot({ path: 'shots/e2e-11-buyer-shipped-settled.png', fullPage: true });

// ---------- 7. Ghost delivery: deadline expires → auto refund + real keysend bond ----------
const ghost = (await api('/api/sales', { method: 'POST', body: {
  title: 'Ghost demo — seller never shipped', description: '20-second delivery window test.', category: 'Other',
  priceUsd: 40, mode: 'shipped', deliveryWindowSeconds: 20, sellerName: 'Ghost Seller', sellerHandle: 'ghost_demo', sellerCity: 'Lagos, Nigeria', buyerName: 'Refund Demo Buyer',
} })).sale;
const id3 = ghost.id;
const R3 = randSecret();
await api(`/api/sales/${id3}/accept`, { method: 'POST', body: { paymentHash: sha256(R3) } });
await api(`/api/sales/${id3}/pay-demo`, { method: 'POST' });
let g = await waitSale(id3, (x) => x.status === 'held');
const snapGhostHeld = snap(g, 'held');
g = await waitSale(id3, (x) => x.status === 'failed' && x.bond.status === 'slashed' && x.payment?.status === 'Failed', 60000);
check('ghost delivery: hold cancelled at Received (real expiry)', g.cancelReason === 'ghost_delivery' && g.invoiceFinalStatus === 'Cancelled' && g.payment.failedError === 'InvoiceCancelled' && g.evidence.rpc.some((r) => r.method === 'cancel_invoice' && r.result?.ok === true));
const sl = g.bond.slash;
check('ghost delivery: seller bond slashed via real keysend', sl && sl.status === 'Success' && sl.reason === 'ghost_delivery' && sl.amountUnits === 0.05 && sl.amountUsd === 5 && g.evidence.rpc.some((r) => r.method === 'send_payment(keysend bond)'));
const snapGhostAfter = snap(g, 'bond slashed');
check('ghost delivery: buyer refunded (TLC released) + bond 0.05 Fibt payer/seller delta', snapGhostAfter && snapGhostHeld && snapGhostAfter.payer.offered_tlc_balance === snapGhostHeld.payer.offered_tlc_balance - 0.4e8 && snapGhostAfter.payer.local_balance === snapGhostHeld.payer.local_balance + 0.05e8 && snapGhostAfter.payee.local_balance === snapGhostHeld.payee.local_balance - 0.05e8, JSON.stringify({ payerLocal: [snapGhostHeld?.payer.local_balance, snapGhostAfter?.payer.local_balance], payeeLocal: [snapGhostHeld?.payee.local_balance, snapGhostAfter?.payee.local_balance] }));
check('ghost delivery: timings + single keysend + refund mechanism recorded', g.refundMechanism === 'cancel_invoice' && typeof g.timings?.deadlineToBondSlashedMs === 'number' && g.evidence.rpc.filter((r) => r.method === 'send_payment(keysend bond)').length === 1, JSON.stringify({ mech: g.refundMechanism, timings: g.timings || null }));
await buyerPage.goto(`${BASE}/#/sale/${id3}`, { waitUntil: 'networkidle' });
await buyerPage.waitForSelector('.refund-card');
const refundText = await buyerPage.locator('#view').innerText();
check('buyer page shows ghost refund + bond payout receipt', /BUYER PROTECTION TRIGGERED/.test(refundText) && /Cancelled/.test(refundText) && /\$5/.test(refundText) && /keysend/.test(refundText));
await buyerPage.screenshot({ path: 'shots/e2e-12-buyer-ghost-refund.png', fullPage: true });

// ---------- 8. Buyer cancel before shipment (no slash) ----------
const cancelSale = (await api('/api/sales', { method: 'POST', body: {
  title: 'Buyer changes mind — meetup', category: 'Fashion', priceUsd: 50, mode: 'meetup', deliveryWindowSeconds: 300,
  sellerName: 'Cancel Demo Seller', sellerHandle: 'cancel_demo', buyerName: 'Cancel Demo Buyer',
} })).sale;
const R4 = randSecret();
await api(`/api/sales/${cancelSale.id}/accept`, { method: 'POST', body: { paymentHash: sha256(R4) } });
await api(`/api/sales/${cancelSale.id}/pay-demo`, { method: 'POST' });
await waitSale(cancelSale.id, (x) => x.status === 'held');
await api(`/api/sales/${cancelSale.id}/cancel`, { method: 'POST' });
const c = await waitSale(cancelSale.id, (x) => x.status === 'cancelled');
check('buyer cancel before handover: invoice Cancelled, no bond slash', c.cancelReason === 'buyer_cancelled' && c.invoiceFinalStatus === 'Cancelled' && c.bond.status === 'active' && c.evidence.rpc.some((r) => r.method === 'cancel_invoice(buyer)'));

// ---------- 9. Dispute pauses automatic refund; buyer can still confirm ----------
const disp = (await api('/api/sales', { method: 'POST', body: {
  title: 'Dispute pause demo — meetup', category: 'Collectibles', priceUsd: 40, mode: 'meetup', deliveryWindowSeconds: 20,
  sellerName: 'Dispute Demo Seller', sellerHandle: 'dispute_demo', buyerName: 'Dispute Demo Buyer',
} })).sale;
const R5 = randSecret();
await api(`/api/sales/${disp.id}/accept`, { method: 'POST', body: { paymentHash: sha256(R5) } });
await api(`/api/sales/${disp.id}/pay-demo`, { method: 'POST' });
await waitSale(disp.id, (x) => x.status === 'held');
await api(`/api/sales/${disp.id}/dispute`, { method: 'POST', body: { note: 'Item not as described — reviewing with seller' } });
let d = await waitSale(disp.id, (x) => !!x.disputedAt);
check('dispute opens and pauses auto-refund', d.disputedAt > 0 && d.evidence.rpc.some((r) => r.method === 'dispute_opened'));
await buyerPage.goto(`${BASE}/#/sale/${disp.id}`, { waitUntil: 'networkidle' });
await buyerPage.evaluate(({ id, R }) => localStorage.setItem(`vouch-market:r:${id}`, R), { id: disp.id, R: R5 });
await buyerPage.reload({ waitUntil: 'networkidle' });
await buyerPage.waitForSelector('#confirm-btn');
await sleep(26000); // past the 20s deadline
d = await getSale(disp.id);
check('past deadline, disputed sale is still held (refund paused for review)', d.status === 'held' && !!d.disputedAt && d.bond.status === 'active');
await buyerPage.screenshot({ path: 'shots/e2e-13-buyer-disputed.png', fullPage: true });
await buyerPage.click('#confirm-btn');
d = await waitSale(disp.id, (x) => x.status === 'settled' && x.payment?.status === 'Success');
check('buyer can resolve dispute by confirming → seller paid', d.status === 'settled' && d.revealedPreimage === R5);

// ---------- 10. API invariants ----------
const invSale = (await api('/api/sales', { method: 'POST', body: { title: 'Invariant checks sale', priceUsd: 5, mode: 'meetup', deliveryWindowSeconds: 300, sellerName: 'Invariant Seller' } })).sale;
let badAccept = null;
try { await api(`/api/sales/${invSale.id}/accept`, { method: 'POST', body: { paymentHash: '0x1234' } }); } catch (e) { badAccept = e; }
check('invalid payment hash rejected', badAccept && badAccept.status === 400 && badAccept.body?.error === 'bad_payment_hash');
let payBeforeAccept = null;
try { await api(`/api/sales/${id1}/pay-demo`, { method: 'POST' }); } catch (e) { payBeforeAccept = e; }
check('cannot pay a sale that is not awaiting payment', payBeforeAccept && payBeforeAccept.status === 409);
let confirmBeforeHeld = null;
try { await api(`/api/sales/${invSale.id}/confirm`, { method: 'POST', body: { R: randSecret() } }); } catch (e) { confirmBeforeHeld = e; }
check('cannot confirm before funds are locked', confirmBeforeHeld && confirmBeforeHeld.status === 409);
let badPrice = null;
try { await api('/api/sales', { method: 'POST', body: { title: 'No price', priceUsd: 1, mode: 'meetup', sellerName: 'X' } }); } catch (e) { badPrice = e; }
check('out-of-range price rejected ($5–$1,000)', badPrice && badPrice.status === 400 && badPrice.body?.error === 'bad_price');
let shipAgain = null;
try { await api(`/api/sales/${id1}/ship`, { method: 'POST', body: { courier: 'DHL', tracking: 'X' } }); } catch (e) { shipAgain = e; }
check('cannot ship a settled or meetup sale', shipAgain && shipAgain.status === 409);

// ---------- 10b. final_expiry_delta, fast confirm, timings, concurrent confirm ----------
const longSale = (await api('/api/sales', { method: 'POST', body: { title: 'Long window expiry test', priceUsd: 25, mode: 'shipped', deliveryWindowSeconds: 10800, sellerName: 'Expiry Test Seller' } })).sale;
check('3h window pins final_expiry_delta = 3h + 10 min', longSale.finalExpiryDeltaMs === 11_400_000, `got ${longSale.finalExpiryDeltaMs}`);
await api(`/api/sales/${longSale.id}/accept`, { method: 'POST', body: { paymentHash: sha256(randSecret()) } });
const longAccepted = await getSale(longSale.id);
const newInvRpc = longAccepted.evidence.rpc.find((r) => r.method === 'new_invoice(hold)');
const attrs = newInvRpc?.result?.attrs || [];
const attrDelta = attrs.map((a) => a.final_htlc_minimum_expiry_delta).find(Boolean);
check('new_invoice passes final_expiry_delta and FNN invoice attrs match', newInvRpc?.params?.final_expiry_delta === `0x${(11_400_000).toString(16)}` && attrDelta === `0x${(11_400_000).toString(16)}`, JSON.stringify({ param: newInvRpc?.params?.final_expiry_delta, attr: attrDelta }));
let tooLong = null;
try { await api('/api/sales', { method: 'POST', body: { title: 'Window over FNN cap', priceUsd: 10, mode: 'shipped', deliveryWindowSeconds: 15 * 24 * 3600, sellerName: 'Expiry Test Seller' } }); } catch (e) { tooLong = e; }
check('delivery window above FNN 14-day TLC cap rejected', tooLong && tooLong.status === 400 && tooLong.body?.error === 'bad_window');
await api(`/api/sales/${longSale.id}/cancel`, { method: 'POST' });
const longCancelled = await getSale(longSale.id);
check('unpaid hold invoice cancelled cleanly', longCancelled.status === 'cancelled');

const fast = (await api('/api/sales', { method: 'POST', body: { title: 'Fast confirm timing test', priceUsd: 10, mode: 'meetup', deliveryWindowSeconds: 300, sellerName: 'Timing Seller' } })).sale;
const Rf = randSecret();
await api(`/api/sales/${fast.id}/accept`, { method: 'POST', body: { paymentHash: sha256(Rf) } });
await api(`/api/sales/${fast.id}/pay-demo`, { method: 'POST' });
await waitSale(fast.id, (x) => x.status === 'held');
const tConf = Date.now();
const cf = await api(`/api/sales/${fast.id}/confirm`, { method: 'POST', body: { R: Rf } });
check('confirm responds immediately with settled status + timing', cf.ok && cf.sale?.status === 'settled' && typeof cf.sale?.timings?.settleRpcMs === 'number' && typeof cf.sale?.timings?.confirmHandlerMs === 'number', JSON.stringify({ clientMs: Date.now() - tConf, timings: cf.sale?.timings }));
const fastDone = await waitSale(fast.id, (x) => x.paymentFinalChecked === true, 10000);
check('background finalizer completes with finalizeMs timing', fastDone.payment?.status === 'Success' && fastDone.invoiceFinalStatus === 'Paid' && typeof fastDone.timings?.finalizeMs === 'number', JSON.stringify(fastDone.timings));
const cfAgain = await api(`/api/sales/${fast.id}/confirm`, { method: 'POST', body: { R: Rf } });
check('repeat confirm is idempotent (alreadySettled)', cfAgain.ok && cfAgain.alreadySettled === true);

const conc = (await api('/api/sales', { method: 'POST', body: { title: 'Concurrent confirm test', priceUsd: 10, mode: 'meetup', deliveryWindowSeconds: 300, sellerName: 'Concurrency Seller' } })).sale;
const Rc = randSecret();
await api(`/api/sales/${conc.id}/accept`, { method: 'POST', body: { paymentHash: sha256(Rc) } });
await api(`/api/sales/${conc.id}/pay-demo`, { method: 'POST' });
await waitSale(conc.id, (x) => x.status === 'held');
const concResults = await Promise.allSettled([
  api(`/api/sales/${conc.id}/confirm`, { method: 'POST', body: { R: Rc } }),
  api(`/api/sales/${conc.id}/confirm`, { method: 'POST', body: { R: Rc } }),
]);
const concSale = await waitSale(conc.id, (x) => x.status === 'settled' && x.paymentFinalChecked === true, 10000);
const settleOkCount = concSale.evidence.rpc.filter((r) => r.method === 'settle_invoice' && r.result?.ok === true).length;
check('two concurrent confirms settle exactly once', concResults.some((r) => r.status === 'fulfilled') && settleOkCount === 1, JSON.stringify({ settleOkCount, statuses: concResults.map((r) => (r.status === 'fulfilled' ? 'ok' : r.reason?.status)) }));

// ---------- 10c. Photo validation, seller refund, dispute evidence + response ----------
let badPhoto = null;
try { await api('/api/sales', { method: 'POST', body: { title: 'Bad photo sale', priceUsd: 10, mode: 'meetup', sellerName: 'Photo Test', photos: [SVG_PHOTO] } }); } catch (e) { badPhoto = e; }
let tooManyPhotos = null;
try { await api('/api/sales', { method: 'POST', body: { title: 'Too many photos', priceUsd: 10, mode: 'meetup', sellerName: 'Photo Test', photos: Array(4).fill('data:image/png;base64,' + PNG_1X1_B64) } }); } catch (e) { tooManyPhotos = e; }
check('photo validation rejects SVG payloads and more than 3 photos', badPhoto?.status === 400 && badPhoto.body?.error === 'bad_photos' && tooManyPhotos?.status === 400 && tooManyPhotos.body?.error === 'bad_photos', JSON.stringify({ svg: badPhoto?.body?.message, many: tooManyPhotos?.body?.message }));

const refundSale = (await api('/api/sales', { method: 'POST', body: { title: 'Seller refund demo', priceUsd: 30, mode: 'meetup', deliveryWindowSeconds: 300, sellerName: 'Refund Demo Seller', sellerHandle: 'refund_demo', buyerName: 'Refund Demo Buyer' } })).sale;
const Rr = randSecret();
await api(`/api/sales/${refundSale.id}/accept`, { method: 'POST', body: { paymentHash: sha256(Rr) } });
await api(`/api/sales/${refundSale.id}/pay-demo`, { method: 'POST' });
await waitSale(refundSale.id, (x) => x.status === 'held');
await api(`/api/sales/${refundSale.id}/refund`, { method: 'POST', body: { note: 'Item no longer available' } });
const rf = await waitSale(refundSale.id, (x) => x.status === 'cancelled');
check('seller refund returns the hold with no bond slash', rf.cancelReason === 'seller_refunded' && rf.cancelNote === 'Item no longer available' && rf.invoiceFinalStatus === 'Cancelled' && rf.payment?.status === 'Failed' && rf.payment?.failedError === 'InvoiceCancelled' && rf.bond.status === 'active' && rf.evidence.rpc.some((r) => r.method === 'cancel_invoice(seller)') && !rf.evidence.rpc.some((r) => r.method === 'send_payment(keysend bond)'), JSON.stringify({ status: rf.status, reason: rf.cancelReason, pay: rf.payment?.status, bond: rf.bond.status }));

const disp2 = (await api('/api/sales', { method: 'POST', body: { title: 'Dispute evidence demo', priceUsd: 35, mode: 'shipped', deliveryWindowSeconds: 300, sellerName: 'Evidence Demo Seller', sellerHandle: 'evidence_demo', buyerName: 'Evidence Demo Buyer' } })).sale;
const Rd = randSecret();
await api(`/api/sales/${disp2.id}/accept`, { method: 'POST', body: { paymentHash: sha256(Rd) } });
await api(`/api/sales/${disp2.id}/pay-demo`, { method: 'POST' });
await waitSale(disp2.id, (x) => x.status === 'held');
await api(`/api/sales/${disp2.id}/ship`, { method: 'POST', body: { courier: 'DHL Express', tracking: 'EVIDENCE-TEST-01', note: 'Shipped for dispute test' } });
await waitSale(disp2.id, (x) => x.status === 'shipped');
await api(`/api/sales/${disp2.id}/dispute`, { method: 'POST', body: { note: 'Box arrived damaged', photos: ['data:image/png;base64,' + PNG_1X1_B64] } });
let dd = await waitSale(disp2.id, (x) => !!x.disputedAt);
check('dispute accepts note + evidence photo and logs it', dd.disputeEvidence?.note === 'Box arrived damaged' && dd.disputeEvidence?.photos?.length === 1 && dd.evidence.rpc.some((r) => r.method === 'dispute_opened' && r.params?.photoCount === 1));

await sellerPage.goto(`${BASE}/#/sale/${disp2.id}/seller`, { waitUntil: 'networkidle' });
await sellerPage.waitForSelector('.dispute-panel');
const sellerDispText = await sellerPage.locator('#view').innerText();
check('seller desk shows dispute evidence + response/refund controls', /Box arrived damaged/.test(sellerDispText) && (await sellerPage.locator('#dispute-response-btn').count()) === 1 && (await sellerPage.locator('#refund-btn').count()) === 1);
await sellerPage.screenshot({ path: 'shots/e2e-14b-seller-dispute.png', fullPage: true });
await sellerPage.fill('#dispute-response-note', 'Courier photo shows the box was intact at drop-off.');
await sellerPage.setInputFiles('#dispute-response-photos', { name: 'proof.png', mimeType: 'image/png', buffer: PNG_1X1_BUF });
await sellerPage.waitForSelector('#dispute-response-preview .photo-preview img', { timeout: 10000 });
await sellerPage.click('#dispute-response-btn');
dd = await waitSale(disp2.id, (x) => !!x.disputeResponse, 20000);
check('seller response posts note + photo and renders on the sale', dd.disputeResponse?.note?.includes('intact at drop-off') && dd.disputeResponse?.photos?.length === 1 && dd.evidence.rpc.some((r) => r.method === 'dispute_response' && r.params?.photoCount === 1));
await sellerPage.waitForSelector('.dispute-entry.seller-resp');
check('seller sees response panel on the sale', /Courier photo shows/.test(await sellerPage.locator('#view').innerText()));
await sellerPage.fill('#refund-note', 'Refund agreed — courier damage claim');
await sellerPage.click('#refund-btn');
const dref = await waitSale(disp2.id, (x) => x.status === 'cancelled', 20000);
check('seller refund resolves dispute from shipped state, no bond slash', dref.cancelReason === 'seller_refunded' && dref.cancelNote === 'Refund agreed — courier damage claim' && dref.bond.status === 'active' && dref.invoiceFinalStatus === 'Cancelled' && dref.payment?.status === 'Failed' && dref.evidence.rpc.some((r) => r.method === 'cancel_invoice(seller)'), JSON.stringify({ status: dref.status, reason: dref.cancelReason, pay: dref.payment?.status, bond: dref.bond.status }));
await buyerPage.goto(`${BASE}/#/sale/${disp2.id}`, { waitUntil: 'networkidle' });
await buyerPage.waitForSelector('.slash-card');
const buyerRefundText = await buyerPage.locator('#view').innerText();
check('buyer page shows seller refund message + note', /Seller refunded your hold/.test(buyerRefundText) && /Refund agreed/.test(buyerRefundText));
await buyerPage.screenshot({ path: 'shots/e2e-15-buyer-seller-refund.png', fullPage: true });

// ---------- 11. Proof page ----------
await sellerPage.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await sellerPage.waitForSelector('.hero-mkt');
await sellerPage.waitForSelector('.order-card-photo');
check('home sale cards render cover photos / category artwork', (await sellerPage.locator('.order-card-photo').count()) > 0);
await sellerPage.goto(`${BASE}/#/proof`, { waitUntil: 'networkidle' });
await sellerPage.waitForSelector('.proof-card');
const proofText = await sellerPage.locator('#view').innerText();
check('proof page renders truth matrix + raw evidence + measurements', /REAL ON PUDGE TODAY/.test(proofText) && /ghost_delivery/.test(proofText) && /SIGNED SHIPMENT PROOF/.test(proofText) && /BOND SLASHED/.test(proofText) && /MEASURED ON PUDGE/.test(proofText));
const cards = await sellerPage.locator('.proof-card').count();
check('proof cards rendered for all sales', cards >= 5, `cards=${cards}`);
await sellerPage.waitForTimeout(500);
await sellerPage.screenshot({ path: 'shots/e2e-14-proof.png', fullPage: true });
const proof = await api('/api/proof');
check('proof stats: settled, ghost refunds, bond slashes, disputed', proof.stats.settled >= 3 && proof.stats.ghostRefunds >= 1 && proof.stats.bondSlashes >= 1 && proof.stats.disputed >= 1, JSON.stringify(proof.stats));
check('proof exposes protocol bounds and measured timings', proof.protocol?.finalExpiryMinMs === 9_600_000 && proof.protocol?.finalExpiryMaxMs === 1_209_600_000 && proof.timings?.settleRpcMs?.n >= 4 && proof.timings?.deadlineToBondSlashedMs?.n >= 1 && proof.timings?.confirmHandlerMs?.n >= 4, JSON.stringify({ settleN: proof.timings?.settleRpcMs?.n, ghostN: proof.timings?.deadlineToBondSlashedMs?.n, confirmN: proof.timings?.confirmHandlerMs?.n }));
fs.mkdirSync('shots', { recursive: true });
fs.writeFileSync(process.env.EVIDENCE_PATH || 'shots/e2e-evidence.json', JSON.stringify({ capturedAt: new Date().toISOString(), network: proof.network, channel: proof.channel, stats: proof.stats, sales: proof.sales.slice(0, 12) }, null, 1));

check('no console/page errors', errors.length === 0, errors.slice(0, 4).join(' | '));
console.log(fails === 0 ? 'ALL VOUCH MARKET E2E CHECKS PASSED' : `${fails} CHECK(S) FAILED`);
await browser.close();
process.exit(fails === 0 ? 0 : 1);
