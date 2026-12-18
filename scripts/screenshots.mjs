import fs from 'node:fs';
import { chromium } from 'playwright-core';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8793';
const EXECUTABLE = process.env.CHROME_PATH || '/root/.cache/ms-playwright/chromium-1255/chrome-linux64/chrome';
fs.mkdirSync('shots', { recursive: true });
const browser = await chromium.launch({ executablePath: EXECUTABLE, args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));

const proof = await (await fetch(`${BASE}/api/proof`)).json();
const sales = proof.sales || [];
const shippedSettled = sales.find((s) => s.status === 'settled' && s.shipmentProof);
const meetupSettled = sales.find((s) => s.status === 'settled' && s.mode === 'meetup');
const ghost = sales.find((s) => s.status === 'failed');

await page.goto(`${BASE}/`, { waitUntil: 'networkidle' });
await page.waitForSelector('.hero-mkt');
await page.waitForTimeout(400);
await page.screenshot({ path: 'shots/final-home.png', fullPage: true });

await page.goto(`${BASE}/#/how`, { waitUntil: 'networkidle' });
await page.waitForTimeout(300);
await page.screenshot({ path: 'shots/final-how.png', fullPage: true });

await page.goto(`${BASE}/#/proof`, { waitUntil: 'networkidle' });
await page.waitForSelector('.proof-card');
await page.waitForFunction(() => [...document.querySelectorAll('.hash-check')].every((el) => /SHA-256/.test(el.textContent)), null, { timeout: 8000 });
await page.waitForTimeout(300);
await page.screenshot({ path: 'shots/final-proof.png', fullPage: true });

if (shippedSettled) {
  await page.goto(`${BASE}/#/sale/${shippedSettled.id}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.paid-card');
  await page.waitForTimeout(500);
  await page.screenshot({ path: 'shots/final-sale-shipped-settled.png', fullPage: true });
}
if (meetupSettled) {
  await page.goto(`${BASE}/#/sale/${meetupSettled.id}/seller`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.paid-card');
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'shots/final-sale-seller-settled.png', fullPage: true });
}
if (ghost) {
  await page.goto(`${BASE}/#/sale/${ghost.id}`, { waitUntil: 'networkidle' });
  await page.waitForSelector('.refund-card');
  await page.waitForTimeout(400);
  await page.screenshot({ path: 'shots/final-sale-ghost.png', fullPage: true });
}

// capture proof evidence from the seeded live gateway
fs.mkdirSync('docs/evidence', { recursive: true });
fs.writeFileSync('docs/evidence/live-proof-evidence.json', JSON.stringify({
  capturedAt: new Date().toISOString(),
  network: proof.network,
  nodes: proof.nodes,
  channel: proof.channel,
  gateway: proof.gateway,
  protocol: proof.protocol,
  timings: proof.timings,
  stats: proof.stats,
  truth: proof.truth,
  sales: proof.sales,
}, null, 1));
console.log('screenshots + evidence written; console errors:', errors.length, errors.slice(0, 3).join(' | '));
await browser.close();
