/**
 * Records the raw 1920x1080 walkthrough clips for the Vouch Market demo film
 * against a live app (default: the deployed site). Output: video/raw/*.webm,
 * video/stills/*.png and video/meta.json.
 *
 *   BASE_URL=https://vouch-market-rho.vercel.app node scripts/record-video.mjs
 */
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const ROOT = path.resolve(import.meta.dirname, '..');
const BASE = (process.env.BASE_URL || 'https://vouch-market-rho.vercel.app').replace(/\/$/, '');
const TUNNEL_FILE = '/root/vouch-market-data/tunnel-url.txt';
const API = (process.env.API_BASE || (fs.existsSync(TUNNEL_FILE) ? fs.readFileSync(TUNNEL_FILE, 'utf8').trim() : BASE)).replace(/\/$/, '');
const VID = process.env.VIDEO_DIR || '/root/vouch-market/video';
const RAW = path.join(VID, 'raw');
const STILLS = path.join(VID, 'stills');
fs.mkdirSync(RAW, { recursive: true });
fs.mkdirSync(STILLS, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sha256 = (hex) => '0x' + crypto.createHash('sha256').update(Buffer.from(hex.replace(/^0x/, ''), 'hex')).digest('hex');
const randSecret = () => '0x' + crypto.randomBytes(32).toString('hex');
async function api(pathname, opts = {}) {
  const r = await fetch(`${API}${pathname}`, { ...opts, headers: { 'content-type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${pathname} -> ${r.status} ${JSON.stringify(j)}`);
  return j;
}
async function waitSaleRemote(id, pred, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const s = (await api(`/api/sales/${id}`)).sale;
    if (pred(s)) return s;
    await sleep(300);
  }
  throw new Error('timeout waiting sale ' + id);
}

const browser = await chromium.launch({ executablePath: '/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome', args: ['--no-sandbox', '--force-device-scale-factor=1'] });
const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, recordVideo: { dir: RAW, size: { width: 1920, height: 1080 } }, permissions: ['clipboard-read', 'clipboard-write'] });
await ctx.addInitScript(() => {
  const style = document.createElement('style');
  style.textContent = `
    #vc-cursor{position:fixed;left:-100px;top:-100px;width:24px;height:24px;margin:-12px 0 0 -12px;border-radius:50%;background:rgba(255,255,255,.94);border:2.5px solid #14161c;box-shadow:0 2px 10px rgba(0,0,0,.45),0 0 0 4px rgba(201,240,107,.35);pointer-events:none;z-index:2147483647;transition:transform .08s ease}
    #vc-cursor.down{transform:scale(.78);background:#c9f06b}
    #vc-ripple{position:fixed;left:-100px;top:-100px;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;border:2px solid rgba(201,240,107,.95);pointer-events:none;z-index:2147483646;animation:vcRipple .45s ease-out forwards;opacity:0}
    @keyframes vcRipple{0%{transform:scale(1);opacity:.9}100%{transform:scale(3.2);opacity:0}}
  `;
  document.documentElement.appendChild(style);
  let cur = null;
  function ensure() { if (!cur) { cur = document.createElement('div'); cur.id = 'vc-cursor'; document.documentElement.appendChild(cur); } return cur; }
  window.addEventListener('mousemove', (e) => { const c = ensure(); c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; }, true);
  window.addEventListener('mousedown', (e) => {
    const c = ensure(); c.classList.add('down');
    const r = document.createElement('div'); r.id = 'vc-ripple'; r.style.left = e.clientX + 'px'; r.style.top = e.clientY + 'px';
    document.documentElement.appendChild(r); setTimeout(() => r.remove(), 500);
  }, true);
  window.addEventListener('mouseup', () => { if (cur) cur.classList.remove('down'); }, true);
});

async function moveTo(page, x, y, steps = 22) { await page.mouse.move(x, y, { steps }); await sleep(160); }
async function clickSel(page, sel, wait = 650) {
  const loc = page.locator(sel).first();
  await loc.scrollIntoViewIfNeeded();
  await sleep(260);
  const box = await loc.boundingBox();
  if (!box) throw new Error('no box for ' + sel);
  await moveTo(page, box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down(); await sleep(70); await page.mouse.up();
  await sleep(wait);
}
async function typeSel(page, sel, text, delay = 12) {
  const loc = page.locator(sel).first();
  await loc.scrollIntoViewIfNeeded();
  await sleep(200);
  const box = await loc.boundingBox();
  await moveTo(page, box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down(); await sleep(50); await page.mouse.up();
  await sleep(100);
  await page.keyboard.press('Control+A');
  await page.keyboard.type(text, { delay });
  await sleep(240);
}
async function finishPage(page, name) {
  const v = page.video();
  await page.close();
  const p = await v.path();
  const dest = path.join(RAW, `${name}.webm`);
  fs.renameSync(p, dest);
  console.log('recorded', name, fs.statSync(dest).size);
  return dest;
}

const meta = { base: BASE, scenes: {} };

// ---------- Stills: home hero + closing card ----------
{
  const p = await ctx.newPage();
  await p.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('.hero-mkt');
  await p.waitForTimeout(1200);
  await p.screenshot({ path: path.join(STILLS, 'hero.png') });
  await p.close();
}
{
  const p = await ctx.newPage();
  await p.setViewportSize({ width: 1920, height: 1080 });
  await p.setContent(`<!doctype html><html><body style="margin:0;background:#101814;color:#f4efe4;font-family:Georgia,serif;display:flex;align-items:center;justify-content:center;height:100vh">
  <div style="width:1560px;padding:0 40px">
    <div style="font-family:Arial,sans-serif;font-size:20px;letter-spacing:.32em;color:#c9f06b;font-weight:700">VOUCH</div>
    <div style="font-size:94px;line-height:1.04;margin:26px 0 20px;font-weight:500">The money stays locked<br>until it’s in <em style="color:#f0b43a">your hands.</em></div>
    <div style="font-family:Arial,sans-serif;font-size:30px;color:#bfd0c6;max-width:1320px;line-height:1.45">Protected payments for digital trade and commerce on social platforms. One link in Instagram, TikTok Shop, WhatsApp or Marketplace: the buyer’s money is held in a real CKB Fiber hold invoice, released only when they confirm the item is in their hands, refunded automatically if the seller ghosts.</div>
    <div style="display:flex;gap:44px;margin-top:52px;font-family:Arial,sans-serif">
      <div><div style="font-size:18px;color:#8fa39a;letter-spacing:.14em">LIVE APP</div><div style="font-size:34px;color:#f4efe4;margin-top:6px">vouch-market-rho.vercel.app</div></div>
      <div><div style="font-size:18px;color:#8fa39a;letter-spacing:.14em">LIVE PROOF</div><div style="font-size:34px;color:#f4efe4;margin-top:6px">/#/proof</div></div>
      <div><div style="font-size:18px;color:#8fa39a;letter-spacing:.14em">SOURCE</div><div style="font-size:34px;color:#f4efe4;margin-top:6px">github.com/ckay7000/vouch-market</div></div>
    </div>
    <div style="font-family:Arial,sans-serif;font-size:19px;color:#8fa39a;margin-top:50px;line-height:1.5">Testnet demo on CKB Pudge · Fibt has no real-money value (1 Fibt = $100 demo) · testnet demo wallet and demo identities · seller bond paid by real keysend from an operator-backed testnet reserve, not yet a trustless CKB cell script.</div>
  </div></body></html>`);
  await p.waitForTimeout(500);
  await p.screenshot({ path: path.join(STILLS, 'closing.png') });
  await p.close();
}

// ---------- Scene 1: seller creates a protected meetup sale ----------
let meetupId;
{
  const p = await ctx.newPage();
  p.on('dialog', (d) => d.accept());
  await p.goto(`${BASE}/#/sell`, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#sell-form', { timeout: 20000 });
  await p.waitForTimeout(900);
  await typeSel(p, '#title', 'Nintendo Switch OLED — boxed, complete', 9);
  await typeSel(p, '#description', 'Boxed with dock, Joy-Cons and cables. Meet at Yaba or Ikeja City Mall.', 4);
  await p.evaluate(() => document.querySelector('#priceUsd')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await sleep(600);
  await typeSel(p, '#priceUsd', '150', 30);
  await p.selectOption('#mode', 'meetup');
  await p.waitForTimeout(400);
  await p.evaluate(() => document.querySelector('[data-window="demo"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await sleep(500);
  await clickSel(p, '[data-window="demo"]', 500);
  await p.evaluate(() => document.querySelector('#buyerName')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await sleep(500);
  await typeSel(p, '#buyerName', 'Kemi', 40);
  await p.waitForTimeout(400);
  await clickSel(p, '#sell-btn', 1600);
  await p.waitForSelector('#share-btn', { timeout: 20000 });
  await p.waitForTimeout(1200);
  meetupId = p.url().match(/sal_[a-f0-9]+/)[0];
  await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await sleep(900);
  await p.evaluate(() => document.querySelector('.action-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(1300);
  await p.screenshot({ path: path.join(STILLS, 'seller-share.png') });
  await finishPage(p, 's1-seller-create');
  meta.scenes.s1 = { meetupId };
  console.log('meetup sale', meetupId);
}

// ---------- Scene 2: buyer accepts and pays the hold ----------
{
  const p = await ctx.newPage();
  p.on('dialog', (d) => d.accept());
  await p.goto(`${BASE}/#/sale/${meetupId}`, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#accept-btn', { timeout: 20000 });
  await p.waitForTimeout(1200);
  await p.evaluate(() => document.querySelector('.action-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(900);
  await clickSel(p, '#accept-btn', 1800);
  await p.waitForSelector('#pay-btn', { timeout: 20000 });
  await p.waitForTimeout(1400);
  await p.evaluate(() => document.querySelector('.action-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(800);
  await p.screenshot({ path: path.join(STILLS, 'buyer-pay.png') });
  await clickSel(p, '#pay-btn', 600);
  await p.waitForSelector('#confirm-btn', { timeout: 25000 });
  await p.waitForFunction(() => /FUNDS LOCKED/.test(document.getElementById('view')?.innerText || ''), null, { timeout: 15000 }).catch(() => null);
  await p.waitForTimeout(1400);
  await p.evaluate(() => document.querySelector('.action-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(1200);
  await p.screenshot({ path: path.join(STILLS, 'buyer-held.png') });
  await finishPage(p, 's2-buyer-accept-pay');
}

// ---------- Scene 3: seller desk – proof of funds + handover QR ----------
{
  const p = await ctx.newPage();
  p.on('dialog', (d) => d.accept());
  await p.goto(`${BASE}/#/sale/${meetupId}/seller`, { waitUntil: 'domcontentloaded' });
  await p.waitForFunction(() => document.getElementById('handover-qr')?.naturalWidth > 0, null, { timeout: 20000 });
  await p.waitForTimeout(1000);
  await p.evaluate(() => document.querySelector('.action-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(1400);
  await p.evaluate(() => document.querySelector('.qr-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await sleep(1500);
  await p.screenshot({ path: path.join(STILLS, 'seller-qr.png') });
  await clickSel(p, '#handover-qr', 1400);
  await sleep(1400);
  await clickSel(p, '#handover-qr', 1200);
  await p.evaluate(() => window.scrollBy({ top: 260, behavior: 'smooth' }));
  await sleep(1200);
  await finishPage(p, 's3-seller-qr');
}

// ---------- Scene 4: buyer confirms – instant payout + verification ----------
{
  const p = await ctx.newPage();
  p.on('dialog', (d) => d.accept());
  await p.goto(`${BASE}/#/sale/${meetupId}`, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#confirm-btn', { timeout: 20000 });
  await p.waitForTimeout(1100);
  await p.evaluate(() => document.querySelector('.action-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(900);
  await clickSel(p, '#confirm-btn', 800);
  await p.waitForSelector('.paid-card', { timeout: 20000 });
  await p.waitForFunction(() => document.querySelectorAll('#receipt-verify .verify-badge.ok').length >= 2, null, { timeout: 15000 });
  await p.waitForTimeout(1200);
  await p.evaluate(() => document.querySelector('.paid-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(1300);
  await p.screenshot({ path: path.join(STILLS, 'paid.png') });
  await p.evaluate(() => window.scrollBy({ top: 420, behavior: 'smooth' }));
  await sleep(1400);
  await finishPage(p, 's4-buyer-confirm');
}

// ---------- Prepare shipped sale (API) then Scene 5: seller ships + signs proof ----------
let shippedId;
let shippedR;
{
  const s = (await api('/api/sales', { method: 'POST', body: {
    title: 'Canon EOS M50 camera + kit lens', description: 'Excellent condition, boxed with charger and 15–45mm lens. Insured shipping.',
    category: 'Electronics', priceUsd: 280, mode: 'shipped', deliveryWindowSeconds: 172800,
    sellerName: 'Ade Balogun', sellerHandle: 'ade_sneakers', sellerCity: 'Lagos, Nigeria', buyerName: 'Chidi',
  } })).sale;
  shippedId = s.id;
  shippedR = randSecret();
  await api(`/api/sales/${shippedId}/accept`, { method: 'POST', body: { paymentHash: sha256(shippedR), buyerName: 'Chidi' } });
  await api(`/api/sales/${shippedId}/pay-demo`, { method: 'POST' });
  await waitSaleRemote(shippedId, (x) => x.status === 'held');
  meta.scenes.shipped = { shippedId };
}
{
  const p = await ctx.newPage();
  p.on('dialog', (d) => d.accept());
  await p.goto(`${BASE}/#/sale/${shippedId}/seller`, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('#ship-btn', { timeout: 20000 });
  await p.waitForTimeout(1100);
  await p.evaluate(() => document.querySelector('.action-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(900);
  await typeSel(p, '#courier', 'DHL Express', 24);
  await typeSel(p, '#tracking', 'JD0146000034891234', 18);
  await typeSel(p, '#ship-note', 'Handed to courier in original box, sealed', 8);
  await p.waitForTimeout(500);
  await clickSel(p, '#ship-btn', 1000);
  await p.waitForSelector('.ship-proof-card', { timeout: 20000 });
  await p.waitForFunction(() => document.querySelectorAll('#ship-verify .verify-badge.ok').length >= 2, null, { timeout: 15000 });
  await p.waitForTimeout(1300);
  await p.evaluate(() => document.querySelector('.ship-proof-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await sleep(1400);
  await p.screenshot({ path: path.join(STILLS, 'shipped-proof.png') });
  await finishPage(p, 's5-seller-ship');
}

// ---------- Scene 6: buyer verifies proof and confirms delivery ----------
{
  const p = await ctx.newPage();
  p.on('dialog', (d) => d.accept());
  await p.addInitScript(({ id, R }) => localStorage.setItem(`vouch-market:r:${id}`, R), { id: shippedId, R: shippedR });
  await p.goto(`${BASE}/#/sale/${shippedId}`, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('.ship-proof-card', { timeout: 20000 });
  await p.waitForFunction(() => document.querySelectorAll('#ship-verify .verify-badge.ok').length >= 2, null, { timeout: 15000 });
  await p.waitForTimeout(1200);
  await p.evaluate(() => document.querySelector('.action-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(1100);
  await p.evaluate(() => document.querySelector('.ship-proof-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await sleep(1500);
  await p.evaluate(() => document.querySelector('.action-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(1100);
  await clickSel(p, '#confirm-btn', 700);
  await p.waitForSelector('.paid-card', { timeout: 20000 });
  await p.waitForFunction(() => document.querySelectorAll('#receipt-verify .verify-badge.ok').length >= 2, null, { timeout: 15000 });
  await p.waitForTimeout(1200);
  await p.evaluate(() => document.querySelector('.paid-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(1400);
  await finishPage(p, 's6-buyer-shipped-confirm');
}

// ---------- Scene 7: ghost delivery – real 20s expiry, auto refund + keysend bond ----------
let ghostId;
let ghostR;
{
  const s = (await api('/api/sales', { method: 'POST', body: {
    title: 'Ghost delivery demo — 20s window, never shipped', description: 'Seller never ships before the deadline. Hold cancels and the bond is keysent.',
    category: 'Other', priceUsd: 60, mode: 'shipped', deliveryWindowSeconds: 20,
    sellerName: 'Vouch testnet demo seller', sellerHandle: 'vouch_demo', sellerCity: 'Lagos, Nigeria', buyerName: 'Vouch testnet demo buyer',
  } })).sale;
  ghostId = s.id;
  ghostR = randSecret();
  await api(`/api/sales/${ghostId}/accept`, { method: 'POST', body: { paymentHash: sha256(ghostR), buyerName: 'Vouch testnet demo buyer' } });
  await api(`/api/sales/${ghostId}/pay-demo`, { method: 'POST' });
  await waitSaleRemote(ghostId, (x) => x.status === 'held');
  meta.scenes.ghost = { ghostId };
}
{
  const p = await ctx.newPage();
  p.on('dialog', (d) => d.accept());
  await p.addInitScript(({ id, R }) => localStorage.setItem(`vouch-market:r:${id}`, R), { id: ghostId, R: ghostR });
  await p.goto(`${BASE}/#/sale/${ghostId}`, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('.refund-card', { timeout: 60000 });
  await p.waitForTimeout(1400);
  await p.evaluate(() => document.querySelector('.refund-card')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(1500);
  await p.screenshot({ path: path.join(STILLS, 'refund.png') });
  await p.evaluate(() => document.querySelector('.evidence')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(1200);
  await finishPage(p, 's7-ghost-refund');
}

// ---------- Scene 8: live proof console ----------
{
  const p = await ctx.newPage();
  p.on('dialog', (d) => d.accept());
  await p.goto(`${BASE}/#/proof`, { waitUntil: 'domcontentloaded' });
  await p.waitForSelector('.proof-card', { timeout: 25000 });
  await p.waitForTimeout(1600);
  await p.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
  await sleep(1200);
  await p.evaluate(() => document.querySelector('.proof-console')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await sleep(1800);
  await p.screenshot({ path: path.join(STILLS, 'proof-console.png') });
  await p.evaluate(() => document.querySelector('.measured-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  await sleep(2200);
  await p.evaluate(() => document.querySelector('.count-strip')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  await sleep(1200);
  await p.evaluate(() => window.scrollBy({ top: 760, behavior: 'smooth' }));
  await sleep(1600);
  const firstDetails = p.locator('.proof-card .proof-details summary').first();
  const box = await firstDetails.boundingBox();
  if (box) { await moveTo(p, box.x + box.width / 2, box.y + box.height / 2); await p.mouse.down(); await sleep(60); await p.mouse.up(); }
  await p.waitForTimeout(1800);
  await p.evaluate(() => window.scrollBy({ top: 430, behavior: 'smooth' }));
  await sleep(2000);
  await finishPage(p, 's8-proof');
}

meta.meetupId = meetupId;
meta.shippedId = shippedId;
meta.ghostId = ghostId;
fs.writeFileSync(path.join(VID, 'meta.json'), JSON.stringify(meta, null, 1));
await browser.close();
console.log('DONE', JSON.stringify(meta));
