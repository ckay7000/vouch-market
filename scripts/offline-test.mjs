/**
 * Offline/PWA + mobile overflow checks.
 *
 * Verifies:
 *  - after one online visit the service worker serves the app shell offline;
 *  - a loaded seller desk keeps its handover QR through a network drop;
 *  - a loaded buyer page shows last-known state with an offline banner
 *    and refuses to release payment while offline;
 *  - reconnecting restores live state automatically;
 *  - /, /#/sell, /#/proof, /#/how and a sale page do not overflow a 390px phone.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import { chromium } from 'playwright-core';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8794';
const EXECUTABLE = process.env.CHROME_PATH || '/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
const sha256 = (hex) => '0x' + crypto.createHash('sha256').update(Buffer.from(hex.replace(/^0x/, ''), 'hex')).digest('hex');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let fails = 0;
const check = (label, cond, extra = '') => { if (cond) console.log('PASS', label); else { fails++; console.log('FAIL', label, extra); } };

async function api(pathname, opts = {}) {
  const r = await fetch(`${BASE}${pathname}`, { ...opts, headers: { 'content-type': 'application/json' }, body: opts.body ? JSON.stringify(opts.body) : undefined });
  const j = await r.json().catch(() => null);
  if (!r.ok) throw new Error(`${pathname} -> ${r.status} ${JSON.stringify(j)}`);
  return j;
}
const getSale = async (id) => (await api(`/api/sales/${id}`)).sale;
async function waitSale(id, pred, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const s = await getSale(id);
    if (pred(s)) return s;
    await sleep(250);
  }
  throw new Error(`timeout waiting sale ${id}`);
}

fs.mkdirSync('shots', { recursive: true });
const browser = await chromium.launch({ executablePath: EXECUTABLE, args: ['--no-sandbox'] });
let createdId = null;
try {
  // Seed a held meetup sale on the scratch gateway (0.1 Fibt; cancelled at the end).
  const sale = (await api('/api/sales', { method: 'POST', body: {
    title: 'Offline QR test — held meetup', priceUsd: 10, mode: 'meetup', deliveryWindowSeconds: 600,
    sellerName: 'Offline Test Seller', sellerHandle: 'offline_test', sellerCity: 'Lagos, Nigeria', buyerName: 'Offline Buyer',
  } })).sale;
  createdId = sale.id;
  const R = '0x' + crypto.randomBytes(32).toString('hex');
  await api(`/api/sales/${sale.id}/accept`, { method: 'POST', body: { paymentHash: sha256(R), buyerName: 'Offline Buyer' } });
  await api(`/api/sales/${sale.id}/pay-demo`, { method: 'POST' });
  await waitSale(sale.id, (x) => x.status === 'held');

  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const seller = await ctx.newPage();
  const buyer = await ctx.newPage();
  const errors = [];
  for (const p of [seller, buyer]) { p.on('pageerror', (e) => errors.push(e.message)); }

  // ---- online visit + service worker control ----
  await seller.goto(`${BASE}/#/sale/${sale.id}/seller`, { waitUntil: 'domcontentloaded' });
  await seller.waitForFunction(() => document.getElementById('handover-qr')?.naturalWidth > 0, null, { timeout: 15000 });
  await seller.evaluate(async () => { await navigator.serviceWorker.ready; });
  await seller.waitForTimeout(600);
  await seller.reload({ waitUntil: 'domcontentloaded' }); // second load is served through the SW
  await seller.waitForFunction(() => document.getElementById('handover-qr')?.naturalWidth > 0, null, { timeout: 15000 });
  const swControlled = await seller.evaluate(() => !!navigator.serviceWorker.controller);
  check('service worker active and controlling the page', swControlled);

  await buyer.goto(`${BASE}/#/sale/${sale.id}`, { waitUntil: 'domcontentloaded' });
  await buyer.waitForSelector('#confirm-btn', { timeout: 15000 });
  await buyer.reload({ waitUntil: 'domcontentloaded' });
  await buyer.waitForSelector('#confirm-btn', { timeout: 15000 });
  await seller.waitForTimeout(500);

  // ---- go offline: both pages must keep rendering from cache ----
  await ctx.setOffline(true);
  await seller.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await buyer.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
  await seller.waitForSelector('.sale-wrap', { timeout: 12000 });
  await buyer.waitForSelector('.sale-wrap', { timeout: 12000 });
  await seller.waitForTimeout(800);
  const sellerOffline = await seller.evaluate(() => ({
    banner: document.getElementById('offline-banner')?.innerText || '',
    bannerVisible: !document.getElementById('offline-banner')?.classList.contains('hidden'),
    qr: document.getElementById('handover-qr')?.naturalWidth || 0,
    title: document.querySelector('.sale-head-card h1')?.innerText || '',
  }));
  check('offline reload: seller desk keeps last-known sale and QR with offline banner', sellerOffline.bannerVisible && /Offline — showing last known state/.test(sellerOffline.banner) && sellerOffline.qr > 0 && /Offline QR test/.test(sellerOffline.title), JSON.stringify(sellerOffline));
  await seller.screenshot({ path: 'shots/offline-seller-desk.png', fullPage: false });

  const buyerBefore = await buyer.evaluate(() => ({
    banner: document.getElementById('offline-banner')?.innerText || '',
    bannerVisible: !document.getElementById('offline-banner')?.classList.contains('hidden'),
    hasConfirm: !!document.getElementById('confirm-btn'),
  }));
  check('offline reload: buyer page shows last-known state with offline banner', buyerBefore.bannerVisible && /Offline — showing last known state/.test(buyerBefore.banner) && buyerBefore.hasConfirm, JSON.stringify(buyerBefore));
  // Tapping release while offline must not settle; it shows an offline toast.
  await buyer.click('#confirm-btn');
  await buyer.waitForTimeout(400);
  const toastText = await buyer.evaluate(() => document.getElementById('toast')?.innerText || '');
  const stillHeld = (await getSale(sale.id)).status === 'held';
  check('offline release tap is blocked with a clear toast; sale stays held', /offline/i.test(toastText) && stillHeld, JSON.stringify({ toastText, stillHeld }));
  await buyer.screenshot({ path: 'shots/offline-buyer-page.png' });

  // ---- reconnect: live state returns automatically ----
  await ctx.setOffline(false);
  await buyer.evaluate(() => window.dispatchEvent(new Event('online')));
  await seller.evaluate(() => window.dispatchEvent(new Event('online')));
  await seller.waitForFunction(() => document.getElementById('offline-banner')?.classList.contains('hidden'), null, { timeout: 12000 });
  await buyer.waitForFunction(() => document.getElementById('offline-banner')?.classList.contains('hidden'), null, { timeout: 12000 });
  check('reconnect hides offline banner on both pages', true);
  check('no page errors during offline flow', errors.length === 0, errors.slice(0, 3).join(' | '));
  await ctx.close();

  // ---- mobile overflow checks at 390px ----
  const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const mp = await mctx.newPage();
  const store = (await api('/api/sales')).sales || [];
  const shippedSettled = store.find((s) => s.status === 'settled' && s.mode === 'shipped') || store.find((s) => s.status === 'settled') || sale;
  const routes = [
    ['home', '/', null],
    ['sell', '/#/sell', '#sell-form'],
    ['proof', '/#/proof', '.proof-card'],
    ['how', '/#/how', '.protocol-table'],
    ['sale-settled', `/#/sale/${shippedSettled.id}`, '.sale-head-card'],
    ['sale-seller-held', `/#/sale/${sale.id}/seller`, '#handover-qr'],
  ];
  for (const [name, route, sel] of routes) {
    await mp.goto(`${BASE}${route}`, { waitUntil: 'domcontentloaded' });
    if (sel) await mp.waitForSelector(sel, { timeout: 15000 });
    await mp.waitForTimeout(500);
    const dims = await mp.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    check(`mobile 390px no horizontal overflow: ${name}`, dims.sw <= dims.cw + 1, JSON.stringify(dims));
    await mp.screenshot({ path: `shots/mobile-${name}.png`, fullPage: false });
    if (name === 'home' || name === 'proof' || name === 'sell') await mp.screenshot({ path: `shots/mobile-${name}-full.png`, fullPage: true });
  }
  const mobileNav = await mp.evaluate(() => {
    const links = [...document.querySelectorAll('.nav-links a')];
    return links.filter((a) => a.getBoundingClientRect().width > 0 && a.getBoundingClientRect().height > 0).length;
  });
  check('mobile header keeps How it works / Live proof / For sellers links visible', mobileNav >= 3, `visible=${mobileNav}`);
  const touch = await mp.evaluate(() => {
    const small = [];
    document.querySelectorAll('button, a.btn, .link-btn, .copy-btn').forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.height < 32) small.push(`${(el.innerText || el.id || el.className).slice(0, 24)}:${Math.round(r.height)}`);
    });
    return small.slice(0, 10);
  });
  check('primary buttons are at least 32px tall on mobile (spot check)', touch.length === 0, touch.join(', '));
  await mctx.close();

  console.log(fails === 0 ? 'ALL OFFLINE + MOBILE CHECKS PASSED' : `${fails} OFFLINE/MOBILE CHECK(S) FAILED`);
} catch (err) {
  fails++;
  console.error('OFFLINE TEST ERROR:', err.message);
} finally {
  try { if (createdId) await api(`/api/sales/${createdId}/cancel`, { method: 'POST' }); } catch { /* best effort */ }
  await browser.close();
}
process.exit(fails === 0 ? 0 : 1);
