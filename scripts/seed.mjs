/**
 * Seeds the live gateway with a curated set of showcase sales so the home
 * page and proof console display real completed, ghost-refunded and cancelled
 * flows. Run against a gateway with a fresh state file.
 *
 *   BASE_URL=http://127.0.0.1:8793 node scripts/seed.mjs
 */
import crypto from 'node:crypto';
import fs from 'node:fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8793';
const DEMO_PHOTO = 'data:image/jpeg;base64,' + fs.readFileSync(new URL('../tests/fixtures/listing-photo.jpg', import.meta.url)).toString('base64');
const sha256 = (hex) => '0x' + crypto.createHash('sha256').update(Buffer.from(hex.replace(/^0x/, ''), 'hex')).digest('hex');
const randSecret = () => '0x' + crypto.randomBytes(32).toString('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(path, opts = {}) {
  const r = await fetch(`${BASE}${path}`, { ...opts, headers: { 'content-type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${path} -> ${r.status} ${JSON.stringify(j)}`);
  return j;
}
const getSale = async (id) => (await api(`/api/sales/${id}`)).sale;
async function waitSale(id, pred, timeoutMs = 30000) {
  const start = Date.now(); let last = null;
  while (Date.now() - start < timeoutMs) {
    last = await getSale(id);
    if (pred(last)) return last;
    await sleep(400);
  }
  throw new Error(`timeout waiting ${id}: ${last?.status} inv=${last?.invoiceFinalStatus} bond=${last?.bond?.status}`);
}

async function createSale(body) {
  return (await api('/api/sales', { method: 'POST', body })).sale;
}
async function acceptAndPay(id, buyerName) {
  const R = randSecret();
  await api(`/api/sales/${id}/accept`, { method: 'POST', body: { paymentHash: sha256(R), buyerName } });
  await api(`/api/sales/${id}/pay-demo`, { method: 'POST' });
  return R;
}

const results = [];
async function log(label, sale) { results.push({ label, id: sale.id, status: sale.status, usd: sale.priceUsd, bond: sale.bond.status }); console.log(`✓ ${label} · ${sale.id} · $${sale.priceUsd} · ${sale.status}${sale.bond.status === 'slashed' ? ' · bond slashed' : ''}`); }

// 1. Meetup — settled
{
  const s = await createSale({
    title: 'AirPods Pro (2nd gen) — boxed, sealed', description: 'Bought last month, sealed box. Pickup at Ikeja City Mall or Yaba.', category: 'Electronics',
    photos: [DEMO_PHOTO], priceUsd: 120, mode: 'meetup', deliveryWindowSeconds: 7200,
    sellerName: 'Ade Balogun', sellerHandle: 'ade_sneakers', sellerCity: 'Lagos, Nigeria', buyerName: 'Tunde',
  });
  const R = await acceptAndPay(s.id, 'Tunde');
  await waitSale(s.id, (x) => x.status === 'held');
  await api(`/api/sales/${s.id}/confirm`, { method: 'POST', body: { R } });
  const done = await waitSale(s.id, (x) => x.status === 'settled' && x.paymentFinalChecked);
  await log('meetup settled', done);
}

// 2. Shipped — settled with signed DHL shipment proof
{
  const s = await createSale({
    title: 'Sony WH-1000XM5 headphones', description: 'Brand new, sealed — DHL Express with tracking.', category: 'Electronics',
    priceUsd: 200, mode: 'shipped', deliveryWindowSeconds: 172800,
    sellerName: 'Ade Balogun', sellerHandle: 'ade_sneakers', sellerCity: 'Lagos, Nigeria', buyerName: 'Chidi',
  });
  const R = await acceptAndPay(s.id, 'Chidi');
  await waitSale(s.id, (x) => x.status === 'held');
  await api(`/api/sales/${s.id}/ship`, { method: 'POST', body: { courier: 'DHL Express', tracking: 'JD0146000034891234', note: 'Handed to courier in original box, sealed' } });
  await waitSale(s.id, (x) => x.status === 'shipped');
  await api(`/api/sales/${s.id}/confirm`, { method: 'POST', body: { R } });
  const done = await waitSale(s.id, (x) => x.status === 'settled' && x.paymentFinalChecked);
  await log('shipped settled', done);
}

// 3. Higher-value meetup — settled
{
  const s = await createSale({
    title: 'iPhone 13 128GB — Midnight', description: 'Unlocked, 91% battery health, minor scuff on frame. Meet at Computer Village.', category: 'Electronics',
    priceUsd: 450, mode: 'meetup', deliveryWindowSeconds: 14400,
    sellerName: 'Ngozi Okafor', sellerHandle: 'ngozi_phones', sellerCity: 'Lagos, Nigeria', buyerName: 'Femi',
  });
  const R = await acceptAndPay(s.id, 'Femi');
  await waitSale(s.id, (x) => x.status === 'held');
  await api(`/api/sales/${s.id}/confirm`, { method: 'POST', body: { R } });
  const done = await waitSale(s.id, (x) => x.status === 'settled' && x.paymentFinalChecked);
  await log('high-value meetup settled', done);
}

// 4. Shipped fashion — settled with GIG Logistics proof
{
  const s = await createSale({
    title: 'Nike Air Force 1 ’07 — UK 9', description: 'Worn twice, original box and receipt included.', category: 'Fashion',
    priceUsd: 85, mode: 'shipped', deliveryWindowSeconds: 172800,
    sellerName: 'Kelechi Umeh', sellerHandle: 'kelechi_kicks', sellerCity: 'Abuja, Nigeria', buyerName: 'Sade',
  });
  const R = await acceptAndPay(s.id, 'Sade');
  await waitSale(s.id, (x) => x.status === 'held');
  await api(`/api/sales/${s.id}/ship`, { method: 'POST', body: { courier: 'GIG Logistics', tracking: 'GIG-88421973-NG', note: 'Dropped at GIG Logistics Wuse 2, Abuja' } });
  await waitSale(s.id, (x) => x.status === 'shipped');
  await api(`/api/sales/${s.id}/confirm`, { method: 'POST', body: { R } });
  const done = await waitSale(s.id, (x) => x.status === 'settled' && x.paymentFinalChecked);
  await log('shipped fashion settled', done);
}

// 5. Buyer cancels before handover — no bond slash
{
  const s = await createSale({
    title: 'Buyer cancelled before meetup — demo', description: 'Buyer changed their mind before the handover; hold cancelled, no slash.', category: 'Other',
    priceUsd: 90, mode: 'meetup', deliveryWindowSeconds: 900,
    sellerName: 'Vouch testnet demo seller', sellerHandle: 'vouch_demo', sellerCity: 'Lagos, Nigeria', buyerName: 'Vouch testnet demo buyer',
  });
  await acceptAndPay(s.id, 'Vouch testnet demo buyer');
  await waitSale(s.id, (x) => x.status === 'held');
  await api(`/api/sales/${s.id}/cancel`, { method: 'POST' });
  const done = await waitSale(s.id, (x) => x.status === 'cancelled');
  await log('buyer cancelled', done);
}

// 6. Ghost delivery — 20s deadline missed → auto-refund + real keysend bond
{
  const s = await createSale({
    title: 'Ghost delivery demo — 20s window, never shipped', description: 'Seller never marks shipped before the 20-second deadline. Hold cancels itself and the bond pays the buyer.', category: 'Other',
    priceUsd: 60, mode: 'shipped', deliveryWindowSeconds: 20,
    sellerName: 'Vouch testnet demo seller', sellerHandle: 'vouch_demo', sellerCity: 'Lagos, Nigeria', buyerName: 'Vouch testnet demo buyer',
  });
  await acceptAndPay(s.id, 'Vouch testnet demo buyer');
  await waitSale(s.id, (x) => x.status === 'held');
  console.log('  … waiting 20s for the ghost deadline to expire');
  const done = await waitSale(s.id, (x) => x.status === 'failed' && x.bond.status === 'slashed' && x.payment?.status === 'Failed', 60000);
  await log('ghost refunded + bond slashed', done);
}

const proof = await api('/api/proof');
console.log('\nProof stats:', JSON.stringify(proof.stats));
console.log('Seeded sales:', results.map((r) => `${r.id}:${r.status}${r.bond === 'slashed' ? '/slashed' : ''}`).join(' '));
