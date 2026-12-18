/**
 * Vouch gateway — protected payments for second-hand and social commerce.
 *
 * A seller creates a protected sale. The buyer's browser generates a release
 * secret R and sends only H = SHA-256(R); a real Fiber hold invoice is issued
 * on H. Once the buyer pays, funds are encumbered in the buyer's own channel
 * and the seller sees real proof of funds. The buyer confirms receipt (meetup
 * QR or shipped tracking + confirm) by revealing R → settle_invoice pays the
 * seller instantly. If the seller never ships or hands over by the deadline,
 * cancel_invoice returns the money with no reverse payment and the seller's
 * bond pays the buyer via a real keysend.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  FiberNode, unitsToShannonsHex, invoiceStatus, channelSummary, sha256Hex, hexToInt,
  MIN_TLC_EXPIRY_DELTA_MS, MAX_PAYMENT_TLC_EXPIRY_LIMIT_MS, FINAL_EXPIRY_MARGIN_MS,
  MAX_DELIVERY_WINDOW_SECONDS, computeFinalExpiryDeltaMs,
} from './fiber.mjs';
import {
  loadOrCreateSigningKey, shipmentPayload, signPayload, stableStringify,
} from './signing.mjs';
import { validatePhotos } from './media.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const PORT = Number(process.env.PORT || 8793);
const PAYEE_URL = process.env.VOUCH_PAYEE_RPC || 'http://127.0.0.1:8237';
const PAYER_URL = process.env.VOUCH_PAYER_RPC || 'http://127.0.0.1:8227';
const CURRENCY = process.env.VOUCH_CURRENCY || 'Fibt';
const SHANNONS_PER_UNIT = Number(process.env.VOUCH_SHANNONS_PER_UNIT || 100_000_000);
const DATA_PATH = process.env.VOUCH_DATA_PATH || '/root/vouch-market-data/state.json';
const SIGN_KEY_PATH = process.env.VOUCH_SIGNING_KEY || '/root/vouch-market-data/signing-key.json';
const SCHEDULER_MS = Number(process.env.VOUCH_SCHEDULER_MS || 1000);
const DEMO_DAILY_MAX_UNITS = Number(process.env.VOUCH_DEMO_DAILY_MAX_UNITS || 100);
const PAY_EXPIRY_SECONDS = Number(process.env.VOUCH_PAY_EXPIRY_SECONDS || 7 * 24 * 3600);
const NOTIONAL_USD_PER_FIBT = Number(process.env.VOUCH_NOTIONAL_USD_PER_FIBT || 100);
const PEER_N1_TO_N2 = process.env.VOUCH_PEER_N1_TO_N2 || '/ip4/127.0.0.1/tcp/8238';
const PEER_N2_TO_N1 = process.env.VOUCH_PEER_N2_TO_N1 || '/ip4/127.0.0.1/tcp/8228';
const MAX_BODY_BYTES = 2 * 1024 * 1024; // up to 3 compressed photos + dispute evidence

const payee = new FiberNode('payee', PAYEE_URL);
const payer = new FiberNode('payer', PAYER_URL);
const signing = loadOrCreateSigningKey(SIGN_KEY_PATH);

let payeeInfo = null;
let payerInfo = null;
let schedulerBusy = false;
const locks = new Set();

function round1(n) { return Math.round(n * 10) / 10; }
function ensureTimings(sale) { sale.timings ??= {}; return sale.timings; }

// ---------------- state ----------------

function defaultState() {
  return { version: 1, seq: 0, createdAt: new Date().toISOString(), sales: {}, demoSpend: { day: '', units: 0 } };
}

function sanitizeLoadedState(raw) {
  for (const sale of Object.values(raw?.sales || {})) {
    for (const k of Object.keys(sale)) if (k.startsWith('_')) delete sale[k];
  }
  return raw;
}

function loadState() {
  try {
    const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
    if (raw && raw.sales) return sanitizeLoadedState(raw);
  } catch { /* fresh */ }
  return defaultState();
}

let state = loadState();

function persist() {
  fs.mkdirSync(path.dirname(DATA_PATH), { recursive: true });
  const tmp = `${DATA_PATH}.${process.pid}.tmp`;
  // Runtime-only guards (leading underscore) must never be persisted: a crash
  // while a flag is set would otherwise wedge that sale forever after restart.
  const json = JSON.stringify(state, (k, v) => (k.startsWith('_') ? undefined : v), 1);
  fs.writeFileSync(tmp, json, { mode: 0o600 });
  fs.renameSync(tmp, DATA_PATH);
}

function timingsSummary() {
  const pick = (key) => Object.values(state.sales).map((s) => s.timings?.[key]).filter((v) => typeof v === 'number' && Number.isFinite(v));
  const median = (arr) => {
    if (!arr.length) return null;
    const a = [...arr].sort((x, y) => x - y);
    const m = Math.floor(a.length / 2);
    return a.length % 2 ? a[m] : round1((a[m - 1] + a[m]) / 2);
  };
  const keys = ['settleRpcMs', 'confirmHandlerMs', 'finalizeMs', 'deadlineToCancelStartMs', 'cancelToCancelledMs', 'cancelToFailedMs', 'keysendRpcMs', 'bondPollMs', 'deadlineToBondSlashedMs'];
  const out = {};
  for (const k of keys) {
    const vals = pick(k);
    out[k] = { n: vals.length, median: median(vals), min: vals.length ? Math.min(...vals) : null, max: vals.length ? Math.max(...vals) : null, samples: vals };
  }
  return out;
}

function newSaleId() { return `sal_${crypto.randomBytes(6).toString('hex')}`; }
function usdToFibt(usd) { return Math.round((Number(usd) / NOTIONAL_USD_PER_FIBT) * 1_000_000) / 1_000_000; } // $1 = 0.01 Fibt at $100/Fibt

// ---------------- evidence ----------------

function logRpc(sale, nodeName, method, params, resultSummary) {
  if (!sale) return;
  sale.evidence ??= { rpc: [], balances: [] };
  sale.evidence.rpc.push({ at: new Date().toISOString(), node: nodeName, method, params, result: resultSummary });
  if (sale.evidence.rpc.length > 100) sale.evidence.rpc.splice(0, sale.evidence.rpc.length - 100);
}

function pushSnapshot(sale, snap) {
  sale.evidence ??= { rpc: [], balances: [] };
  sale.evidence.balances.push(snap);
  if (sale.evidence.balances.length > 24) sale.evidence.balances.splice(0, sale.evidence.balances.length - 24);
}

async function balanceSnapshot(label, sale = null) {
  try {
    const [pc, qc] = await Promise.all([payee.listChannels(), payer.listChannels()]);
    const snap = { label, at: new Date().toISOString(), payee: channelSummary(pc[0]), payer: channelSummary(qc[0]) };
    if (sale) pushSnapshot(sale, snap);
    return snap;
  } catch (err) {
    return { label, at: new Date().toISOString(), error: err.message };
  }
}

function lastBalance(sale) {
  const arr = sale?.evidence?.balances || [];
  return arr[arr.length - 1] || null;
}

/** Wait briefly for the channel snapshot to reflect a released hold TLC. */
async function snapshotAfterTlcRelease(label, sale, baseline) {
  const price = Math.round((sale.priceFibt || 0) * SHANNONS_PER_UNIT);
  const base = baseline || lastBalance(sale);
  let snap = null;
  for (let i = 0; i < 16; i++) {
    snap = await balanceSnapshot(label);
    if (!snap.error && snap.payee && snap.payer) {
      if (!base || (snap.payer.offered_tlc_balance <= Math.max(0, base.payer.offered_tlc_balance - price) + 1
        && snap.payee.received_tlc_balance <= Math.max(0, base.payee.received_tlc_balance - price) + 1)) break;
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  return snap;
}

/** Wait briefly for the channel snapshot to reflect a keysend bond transfer. */
async function snapshotAfterBondMove(label, sale, amountUnits, baseline) {
  const delta = Math.round(amountUnits * SHANNONS_PER_UNIT);
  const base = baseline || lastBalance(sale);
  let snap = null;
  for (let i = 0; i < 16; i++) {
    snap = await balanceSnapshot(label);
    if (!snap.error && snap.payee && snap.payer) {
      if (!base || (snap.payee.local_balance <= base.payee.local_balance - delta + 1
        && snap.payer.local_balance >= base.payer.local_balance + delta - 1)) break;
    }
    await new Promise((r) => setTimeout(r, 120));
  }
  return snap;
}

function addError(obj, where, err) {
  obj.errors ??= [];
  obj.errors.push({ at: new Date().toISOString(), where, message: err?.message || String(err) });
  if (obj.errors.length > 20) obj.errors.splice(0, obj.errors.length - 20);
}

async function refreshNodeInfo() {
  try { payeeInfo = await payee.nodeInfo(); } catch { /* keep */ }
  try { payerInfo = await payer.nodeInfo(); } catch { /* keep */ }
  return { payeeInfo, payerInfo };
}

async function ensurePeers() {
  try {
    const [p1, p2] = await Promise.all([payer.listPeers(), payee.listPeers()]);
    if (payeeInfo && !p1.some((p) => p.pubkey === payeeInfo.pubkey)) await payer.connectPeer({ pubkey: payeeInfo.pubkey, address: PEER_N1_TO_N2 }).catch(() => null);
    if (payerInfo && !p2.some((p) => p.pubkey === payerInfo.pubkey)) await payee.connectPeer({ pubkey: payerInfo.pubkey, address: PEER_N2_TO_N1 }).catch(() => null);
  } catch { /* ignore */ }
}

// ---------------- flows ----------------

function validHex32(v) { return typeof v === 'string' && /^0x[0-9a-fA-F]{64}$/.test(v); }
function hexToBytes(hex) { return Buffer.from(String(hex).replace(/^0x/, ''), 'hex'); }

function recordBondSlashed(sale, reason, paymentHash, final, snap) {
  if (snap) pushSnapshot(sale, snap);
  sale.bond.status = 'slashed';
  sale.bond.slash = {
    reason, amountUnits: sale.bond.fibt, amountUsd: sale.bond.usd, paymentHash, status: 'Success',
    feeShannons: final?.fee ? Number(BigInt(final.fee)) : 0,
    fromPubkey: payeeInfo?.pubkey ?? null, toPubkey: payerInfo?.pubkey ?? null,
    at: new Date().toISOString(), node: 'payee (seller node keysend)',
  };
  sale.bond.pendingPaymentHash = null;
  sale.bond.attemptsError = null;
}

async function slashBond(sale, reason) {
  if (!sale || sale.bond.status === 'slashed' || sale._slashing) return;
  sale._slashing = true;
  const timings = ensureTimings(sale);
  const tEntry = performance.now();
  try {
    // Crash-safe keysend: if a keysend was already sent, check it before ever sending another.
    // FNN keysend has no caller-supplied payment hash, so resending after an unknown outcome
    // could double-pay the bond.
    if (sale.bond.pendingPaymentHash) {
      const pending = sale.bond.pendingPaymentHash;
      let existing = null;
      try { existing = await payee.getPayment(pending); } catch { /* unknown */ }
      if (existing?.status === 'Success') {
        logRpc(sale, 'payee', 'get_payment(bond, resumed)', { payment_hash: pending }, { status: 'Success', fee: existing?.fee ?? null });
        const snap = await snapshotAfterBondMove('bond slashed (ghost delivery)', sale, sale.bond.fibt);
        recordBondSlashed(sale, sale.bond.slash?.reason || reason, pending, existing, snap);
        persist();
        return;
      }
      if (existing?.status !== 'Failed') {
        addError(sale, 'slashBond', `pending keysend ${pending} status ${existing?.status ?? 'unknown'} — not resending`);
        return;
      }
      logRpc(sale, 'payee', 'get_payment(bond, pending failed)', { payment_hash: pending }, { status: 'Failed', failed_error: existing?.failed_error ?? null });
      sale.bond.pendingPaymentHash = null;
      persist();
    }
    if (!payerInfo?.pubkey) await refreshNodeInfo();
    if (!payerInfo?.pubkey) { addError(sale, 'slashBond', 'payer pubkey unavailable'); return; }
    sale.bond.attempts = (sale.bond.attempts || 0) + 1;
    const amountUnits = sale.bond.fibt;
    const tSend = performance.now();
    const payment = await payee.keysend({ targetPubkey: payerInfo.pubkey, amountUnits, shannonsPerUnit: SHANNONS_PER_UNIT });
    timings.keysendRpcMs = round1(performance.now() - tSend);
    const paymentHash = payment?.payment_hash;
    logRpc(sale, 'payee', 'send_payment(keysend bond)', {
      target_pubkey: payerInfo.pubkey, amount: unitsToShannonsHex(amountUnits, SHANNONS_PER_UNIT), keysend: true, reason,
    }, { payment_hash: paymentHash ?? null, status: payment?.status ?? null });
    if (!paymentHash) throw new Error('keysend returned no payment_hash');
    // Persist the pending payment hash before polling: a restart/retry resumes this keysend
    // instead of sending a second one.
    sale.bond.pendingPaymentHash = paymentHash;
    persist();
    const tPoll = performance.now();
    const final = await payee.waitPaymentStatus(paymentHash, ['Success'], 10000, 50);
    timings.bondPollMs = round1(performance.now() - tPoll);
    logRpc(sale, 'payee', 'get_payment(bond)', { payment_hash: paymentHash }, {
      status: final?.status ?? 'unknown', fee: final?.fee ?? null, failed_error: final?.failed_error ?? null,
    });
    if (final?.status === 'Success') {
      const snap = await snapshotAfterBondMove('bond slashed (ghost delivery)', sale, amountUnits);
      recordBondSlashed(sale, reason, paymentHash, final, snap);
      timings.slashMs = round1(performance.now() - tEntry);
      persist();
    } else {
      sale.bond.attemptsError = final?.failed_error ?? final?.status ?? 'failed';
      if (final?.status === 'Failed') sale.bond.pendingPaymentHash = null; // definitively failed: a retry is safe
      persist();
    }
  } catch (err) {
    addError(sale, 'slashBond', err);
    try { persist(); } catch { /* ignore */ }
  } finally {
    sale._slashing = false;
  }
}

async function ghostRefund(sale) {
  if (sale._cancelling || sale._settling || sale.status !== 'held') return;
  sale._cancelling = true;
  const timings = ensureTimings(sale);
  try {
    const deadlineAt = sale.deadlineAt || Date.now();
    let inv = null;
    try { inv = await payee.getInvoice(sale.paymentHash); }
    catch (err) { addError(sale, 'ghostRefund', err); return; }
    let st = invoiceStatus(inv);
    if (st === 'Paid') { addError(sale, 'ghostRefund', 'invoice unexpectedly Paid'); return; }
    let payerPay = null;
    try { payerPay = await payer.getPayment(sale.paymentHash); } catch { /* best effort */ }
    const payerFailed = payerPay?.status === 'Failed';
    if (st !== 'Cancelled' && !payerFailed) {
      timings.deadlineToCancelStartMs = Math.max(0, Date.now() - deadlineAt);
      const tCancel = performance.now();
      let cancelRes = null, cancelErr = null;
      try { cancelRes = await payee.cancelInvoice(sale.paymentHash); } catch (err) { cancelErr = err; }
      timings.cancelRpcMs = round1(performance.now() - tCancel);
      if (cancelErr) {
        logRpc(sale, 'payee', 'cancel_invoice', { payment_hash: sale.paymentHash, reason: 'ghost_delivery' }, { ok: false, error: cancelErr.message });
        let inv2 = null;
        try { inv2 = await payee.getInvoice(sale.paymentHash); } catch { /* ignore */ }
        st = invoiceStatus(inv2);
        if (st === 'Paid') { addError(sale, 'ghostRefund', 'invoice unexpectedly Paid'); return; }
        if (st !== 'Cancelled') { addError(sale, 'ghostRefund', cancelErr); return; }
      } else {
        logRpc(sale, 'payee', 'cancel_invoice', { payment_hash: sale.paymentHash, reason: 'ghost_delivery' }, { ok: true, result: cancelRes ?? {} });
        const tWait = performance.now();
        const invWait = await payee.waitInvoiceStatus(sale.paymentHash, ['Cancelled', 'Paid'], 5000, 50);
        st = invoiceStatus(invWait);
        timings.cancelToCancelledMs = round1(performance.now() - tWait);
        if (st === 'Paid') { addError(sale, 'ghostRefund', 'invoice unexpectedly Paid'); return; }
        if (st !== 'Cancelled') { addError(sale, 'ghostRefund', `cancel returned ${st}`); return; }
      }
      logRpc(sale, 'payee', 'get_invoice(after cancel)', { payment_hash: sale.paymentHash }, { status: 'Cancelled' });
    } else if (st !== 'Cancelled' && payerFailed) {
      // Protocol-level backstop: the hold TLC expired (e.g. the service was offline past the
      // invoice's final expiry). Funds are already back with the payer; no cancel needed.
      timings.tlcExpired = true;
      timings.deadlineToCancelMs = Math.max(0, Date.now() - deadlineAt);
      logRpc(sale, 'payer', 'get_payment(hold expired)', { payment_hash: sale.paymentHash }, {
        status: payerPay?.status ?? null, failed_error: payerPay?.failed_error ?? null,
      });
    }
    sale.status = 'failed';
    sale.cancelReason = 'ghost_delivery';
    sale.failedAt = Date.now();
    sale.refundMechanism = timings.tlcExpired ? 'tlc_expiry' : 'cancel_invoice';
    sale.invoiceStatus = st === 'Cancelled' ? 'Cancelled' : (timings.tlcExpired ? 'Expired' : 'Cancelled');
    sale.invoiceFinalStatus = st === 'Cancelled' ? 'Cancelled' : (timings.tlcExpired ? 'Expired' : 'Cancelled');
    persist(); // make the refund visible before the bond payout finishes
    const payerCheck = (async () => {
      try {
        const gp = (payerFailed && payerPay) ? payerPay : await payer.waitPaymentStatus(sale.paymentHash, ['Failed'], 5000, 50);
        logRpc(sale, 'payer', 'get_payment(after cancel)', { payment_hash: sale.paymentHash }, {
          status: gp?.status ?? null, failed_error: gp?.failed_error ?? null,
        });
        sale.payment ??= {};
        sale.payment.status = gp?.status ?? sale.payment.status;
        sale.payment.failedError = gp?.failed_error ?? sale.payment.failedError ?? null;
        timings.cancelToFailedMs = Math.max(0, Date.now() - sale.failedAt);
      } catch (err) { addError(sale, 'ghostRefund(payer)', err); }
    })();
    const snap = await snapshotAfterTlcRelease('cancelled by expiry (ghost delivery)', sale);
    pushSnapshot(sale, snap);
    persist();
    await slashBond(sale, 'ghost_delivery');
    await payerCheck;
    timings.deadlineToBondSlashedMs = Math.max(0, Date.now() - deadlineAt);
    persist();
  } catch (err) {
    addError(sale, 'ghostRefund', err);
  } finally {
    sale._cancelling = false;
    try { persist(); } catch { /* ignore */ }
  }
}

async function reconcileSale(sale) {
  if (sale._settling || sale._paying) return;
  if (locks.has(sale.id)) return;
  locks.add(sale.id);
  try {
    if (sale.status === 'awaiting_payment') {
      let inv;
      try { inv = await payee.getInvoice(sale.paymentHash); }
      catch { return; /* transient node error: never flip state without node confirmation */ }
      if (sale.status !== 'awaiting_payment') return; // pay-demo may have completed concurrently
      const st = invoiceStatus(inv);
      sale.invoiceStatus = st;
      if (st === 'Received') {
        logRpc(sale, 'payee', 'get_invoice(Received)', { payment_hash: sale.paymentHash }, { status: st });
        sale.status = 'held';
        if (!sale.heldAt) sale.heldAt = Date.now();
        sale.deadlineAt = sale.heldAt + sale.deliveryWindowSeconds * 1000;
        await balanceSnapshot('held (Received — funds locked in buyer channel)', sale);
        persist();
      } else if (st === 'Open' && Date.now() > sale.createdAt + PAY_EXPIRY_SECONDS * 1000) {
        try { await payee.cancelInvoice(sale.paymentHash); } catch { return; }
        const inv2 = await payee.waitInvoiceStatus(sale.paymentHash, ['Cancelled', 'Paid', 'Received'], 3000, 50);
        const st2 = invoiceStatus(inv2);
        if (st2 === 'Cancelled') {
          sale.status = 'cancelled'; sale.cancelReason = 'invoice_expired'; sale.cancelledAt = Date.now(); persist();
        } else if (st2 === 'Received') {
          sale.status = 'held';
          sale.heldAt = Date.now();
          sale.deadlineAt = sale.heldAt + sale.deliveryWindowSeconds * 1000;
          await balanceSnapshot('held (Received — funds locked in buyer channel)', sale);
          persist();
        }
      } else if (st === 'Cancelled' || st === 'Expired') {
        sale.status = 'cancelled'; sale.cancelReason = 'invoice_expired'; sale.cancelledAt = Date.now(); persist();
      }
      return;
    }
    if (sale.status === 'held') {
      if (sale._cancelling) return;
      let inv;
      try { inv = await payee.getInvoice(sale.paymentHash); } catch { return; }
      if (sale.status !== 'held' || sale._cancelling || sale._settling) return;
      const st = invoiceStatus(inv);
      const stChanged = sale.invoiceStatus !== st;
      sale.invoiceStatus = st;
      if (st === 'Received') {
        // Cross-check the payer side: if the hold TLC has expired at protocol level the
        // invoice can still read Received while the payer's payment is already Failed.
        let gp = null;
        try { gp = await payer.getPayment(sale.paymentHash); } catch { /* best effort */ }
        if (gp?.status === 'Failed') {
          if (sale.deadlineAt && Date.now() > sale.deadlineAt && !sale.disputedAt) {
            await ghostRefund(sale);
          } else if (sale.deadlineAt && Date.now() > sale.deadlineAt && sale.disputedAt) {
            addError(sale, 'reconcile', 'hold TLC expired while disputed');
            persist();
          } else {
            addError(sale, 'reconcile', `hold TLC expired before deadline (${gp?.failed_error ?? 'Failed'})`);
            persist();
          }
          return;
        }
        if (!sale.disputedAt && sale.deadlineAt && Date.now() > sale.deadlineAt) {
          await ghostRefund(sale);
        } else if (stChanged) {
          persist();
        }
      } else if (st === 'Paid') {
        addError(sale, 'reconcile', 'invoice Paid unexpectedly while held');
        persist();
      } else if (st === 'Cancelled') {
        if (!sale._cancelling) {
          sale.status = 'cancelled'; sale.cancelReason = sale.cancelReason || 'cancelled_on_node'; sale.cancelledAt = sale.cancelledAt || Date.now(); persist();
        }
      } else if (st === 'Open' || st === 'Expired') {
        let gp = null;
        try { gp = await payer.getPayment(sale.paymentHash); } catch { /* best effort */ }
        if (gp?.status === 'Failed' && sale.deadlineAt && Date.now() > sale.deadlineAt && !sale.disputedAt) {
          await ghostRefund(sale);
        } else if (stChanged) {
          persist();
        }
      }
      return;
    }
    if (sale.status === 'shipped') {
      if (!sale.paymentFinalChecked) {
        try {
          const inv = await payee.getInvoice(sale.paymentHash);
          sale.invoiceStatus = invoiceStatus(inv);
        } catch { /* ignore */ }
      }
      return;
    }
    if (sale.status === 'settled' && !sale.paymentFinalChecked) {
      try {
        const [inv, gp] = await Promise.all([payee.getInvoice(sale.paymentHash), payer.getPayment(sale.paymentHash)]);
        const st = invoiceStatus(inv);
        const pst = gp?.status ?? sale.payment?.status ?? null;
        const changed = sale.invoiceFinalStatus !== st || sale.payment?.status !== pst || sale.payment?.preimage !== (gp?.payment_preimage ?? null);
        sale.invoiceFinalStatus = st;
        sale.payment ??= {};
        sale.payment.status = pst;
        sale.payment.preimage = gp?.payment_preimage ?? null;
        sale.payment.feeShannons = gp?.fee ? Number(BigInt(gp.fee)) : 0;
        if (pst === 'Success' && st === 'Paid') {
          logRpc(sale, 'payee', 'get_invoice(settled)', { payment_hash: sale.paymentHash }, { status: st });
          logRpc(sale, 'payer', 'get_payment(settled)', { payment_hash: sale.paymentHash }, { status: pst, preimage: sale.payment.preimage });
          const snap = await balanceSnapshot('settled (Paid — seller paid on buyer confirmation)');
          pushSnapshot(sale, snap);
          sale.paymentFinalChecked = true;
          ensureTimings(sale).paymentFinalAt = Date.now();
          persist();
        } else if (changed) {
          persist();
        }
      } catch { /* ignore */ }
    }
  } finally {
    locks.delete(sale.id);
  }
}

async function reconcileAll() {
  if (schedulerBusy) return;
  schedulerBusy = true;
  try {
    for (const sale of Object.values(state.sales)) {
      if (['cancelled'].includes(sale.status)) continue;
      if (sale.status === 'settled' && sale.paymentFinalChecked) continue;
      if (sale.status === 'failed' && sale.bond.status === 'slashed') continue;
      await reconcileSale(sale);
      if (sale.status === 'failed' && sale.bond.status !== 'slashed' && !sale._slashing && (sale.bond.attempts || 0) < 3 && Date.now() > (sale.failedAt || 0) + 800) {
        await slashBond(sale, 'ghost_delivery');
      }
    }
  } finally {
    schedulerBusy = false;
  }
}

// ---------------- views & stats ----------------

function saleStatusLabel(sale) {
  switch (sale.status) {
    case 'awaiting_buyer': return 'Waiting for buyer';
    case 'awaiting_payment': return 'Awaiting payment';
    case 'held': return sale.disputedAt ? 'Funds locked · disputed' : 'Funds locked';
    case 'shipped': return 'Shipped · awaiting confirmation';
    case 'settled': return 'Paid · completed';
    case 'cancelled': return 'Cancelled';
    case 'failed': return sale.bond?.status === 'slashed' ? 'Refunded · bond paid' : 'Refunded · bond pending';
    default: return sale.status;
  }
}

function sellerKey(sale) {
  const handle = String(sale.seller?.handle || '').trim().toLowerCase();
  if (handle && handle !== 'seller') return `h:${handle}`;
  return `n:${String(sale.seller?.name || '').trim().toLowerCase()}`;
}

function sellerRecordFor(sale) {
  const key = sellerKey(sale);
  const mine = Object.values(state.sales).filter((s) => sellerKey(s) === key);
  const settled = mine.filter((s) => s.status === 'settled');
  const failed = mine.filter((s) => s.status === 'failed');
  return {
    totalSales: mine.length,
    completed: settled.length,
    settledVolumeUsd: settled.reduce((n, s) => n + s.priceUsd, 0),
    ghostRefunds: failed.length,
    cancelled: mine.filter((s) => s.status === 'cancelled').length,
    disputes: mine.filter((s) => !!s.disputedAt).length,
    bondSlashes: mine.filter((s) => s.bond?.status === 'slashed').length,
    memberSince: Math.min(...mine.map((s) => s.createdAt || Date.now())),
  };
}

function publicSale(sale) {
  const out = {};
  for (const [k, v] of Object.entries(sale)) {
    if (k.startsWith('_')) continue;
    out[k] = v;
  }
  const now = Date.now();
  out.statusLabel = saleStatusLabel(sale);
  out.notional = { usdPerFibt: NOTIONAL_USD_PER_FIBT, currency: CURRENCY };
  out.timings = sale.timings ?? null;
  out.finalExpiryDeltaMs = sale.finalExpiryDeltaMs ?? computeFinalExpiryDeltaMs(sale.deliveryWindowSeconds);
  out.deadlineRemainingMs = sale.status === 'held' && sale.deadlineAt ? Math.max(0, sale.deadlineAt - now) : null;
  out.sellerRecord = sellerRecordFor(sale);
  out.links = {
    buyer: `#/sale/${sale.id}`,
    seller: `#/sale/${sale.id}/seller`,
    handoverQr: `#/sale/${sale.id}?handover=1`,
  };
  out.computed = {
    canAccept: sale.status === 'awaiting_buyer',
    canPay: sale.status === 'awaiting_payment',
    canShip: sale.status === 'held' && sale.mode === 'shipped',
    canConfirm: sale.status === 'held' || sale.status === 'shipped',
    canCancel: sale.status === 'awaiting_payment' || sale.status === 'held',
    canDispute: (sale.status === 'held' || sale.status === 'shipped') && !sale.disputedAt,
    canRefund: ['awaiting_payment', 'held', 'shipped'].includes(sale.status),
    canRespondDispute: !!sale.disputedAt && ['held', 'shipped'].includes(sale.status) && !sale.disputeResponse,
    canSettle: sale.status === 'awaiting_payment' || sale.status === 'held',
    bondSlashed: sale.bond.status === 'slashed',
  };
  return out;
}

function summarizeSale(s) {
  const p = publicSale(s);
  return {
    id: p.id, seq: p.seq, title: p.title, priceUsd: p.priceUsd, priceFibt: p.priceFibt,
    mode: p.mode, category: p.category, seller: p.seller, buyer: p.buyer,
    status: p.status, statusLabel: p.statusLabel, createdAt: p.createdAt, heldAt: p.heldAt,
    shippedAt: p.shippedAt, settledAt: p.settledAt, cancelledAt: p.cancelledAt, failedAt: p.failedAt,
    cancelReason: p.cancelReason, paymentHash: p.paymentHash, payment: p.payment,
    revealedPreimage: p.revealedPreimage, bond: { units: p.bond.fibt, usd: p.bond.usd, status: p.bond.status, slash: p.bond.slash },
    shipmentProof: p.shipmentProof, disputedAt: p.disputedAt, sellerRecord: p.sellerRecord,
    coverPhoto: (p.photos && p.photos[0]) || null, photoCount: (p.photos && p.photos.length) || 0,
  };
}

function stats() {
  const sales = Object.values(state.sales);
  const settled = sales.filter((s) => s.status === 'settled');
  const failed = sales.filter((s) => s.status === 'failed');
  return {
    total: sales.length,
    settled: settled.length,
    settledVolumeUsd: settled.reduce((n, s) => n + s.priceUsd, 0),
    protectedVolumeUsd: sales.filter((s) => !['awaiting_buyer', 'awaiting_payment', 'cancelled'].includes(s.status)).reduce((n, s) => n + s.priceUsd, 0),
    held: sales.filter((s) => s.status === 'held').length,
    shipped: sales.filter((s) => s.status === 'shipped').length,
    ghostRefunds: failed.length,
    ghostRefundVolumeUsd: failed.reduce((n, s) => n + s.priceUsd, 0),
    cancelled: sales.filter((s) => s.status === 'cancelled').length,
    bondSlashes: sales.filter((s) => s.bond.status === 'slashed').length,
    bondSlashedUsd: sales.filter((s) => s.bond.status === 'slashed').reduce((n, s) => n + s.bond.usd, 0),
    disputed: sales.filter((s) => s.disputedAt).length,
    sellerRefunds: sales.filter((s) => s.cancelReason === 'seller_refunded').length,
  };
}

// ---------------- HTTP ----------------

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.mp4': 'video/mp4',
};

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type',
    'access-control-allow-methods': 'GET,POST,OPTIONS', 'cache-control': 'no-store', ...headers,
  });
  res.end(Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > MAX_BODY_BYTES) { reject(new Error('body too large')); req.destroy(); return; } chunks.push(c); });
    req.on('end', () => { if (!chunks.length) return resolve({}); try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new Error('invalid JSON body')); } });
    req.on('error', reject);
  });
}

const rate = new Map();
function rateOk(ip) {
  const now = Date.now(); const e = rate.get(ip) || { t: now, n: 0 };
  if (now - e.t > 60_000) { e.t = now; e.n = 0; }
  e.n++; rate.set(ip, e); if (rate.size > 5000) rate.clear();
  return e.n <= 400;
}

async function finalizeSettlement(sale) {
  const t0 = performance.now();
  const timings = ensureTimings(sale);
  try {
    try {
      const [inv, gp] = await Promise.all([
        payee.waitInvoiceStatus(sale.paymentHash, ['Paid'], 6000, 50),
        payer.waitPaymentStatus(sale.paymentHash, ['Success'], 6000, 50),
      ]);
      sale.invoiceFinalStatus = invoiceStatus(inv);
      sale.payment ??= {};
      sale.payment.status = gp?.status ?? null;
      sale.payment.preimage = gp?.payment_preimage ?? null;
      sale.payment.feeShannons = gp?.fee ? Number(BigInt(gp.fee)) : 0;
      logRpc(sale, 'payee', 'get_invoice(settled)', { payment_hash: sale.paymentHash }, { status: sale.invoiceFinalStatus });
      logRpc(sale, 'payer', 'get_payment(settled)', { payment_hash: sale.paymentHash }, { status: sale.payment.status, preimage: sale.payment.preimage });
    } catch (err) {
      addError(sale, 'finalizeSettlement', err);
    }
    const snap = await balanceSnapshot('settled (Paid — seller paid on buyer confirmation)');
    pushSnapshot(sale, snap);
    if (sale.payment?.status === 'Success' && sale.invoiceFinalStatus === 'Paid') {
      sale.paymentFinalChecked = true;
      timings.paymentFinalAt = Date.now();
    }
  } catch (err) {
    addError(sale, 'finalizeSettlement', err);
  } finally {
    timings.finalizeMs = round1(performance.now() - t0);
    sale._settling = false;
    try { persist(); } catch (err) { addError(sale, 'persist', err); }
  }
}

/** Cancel the hold and return the buyer's funds. Used by buyer cancel and seller refund; never slashes the bond. */
async function refundSale(sale, { by = 'buyer', reason = 'buyer_cancelled', note = '' } = {}) {
  if (sale._settling) return { error: 409, code: 'cannot_refund', message: 'Settlement is in progress for this sale.' };
  if (sale._cancelling) return { error: 409, code: 'cannot_refund', message: 'This sale is already being refunded.' };
  const allowed = by === 'seller' ? ['awaiting_payment', 'held', 'shipped'] : ['awaiting_payment', 'held'];
  if (!allowed.includes(sale.status)) {
    return {
      error: 409,
      code: by === 'seller' ? 'cannot_refund' : 'cannot_cancel',
      message: by === 'seller'
        ? `A ${sale.status} sale cannot be refunded.`
        : `A ${sale.status} sale cannot be cancelled (shipped or settled sales require buyer confirmation or a seller refund).`,
    };
  }
  sale._cancelling = true;
  const timings = ensureTimings(sale);
  const t0 = performance.now();
  try {
    const wasLocked = sale.status === 'held' || sale.status === 'shipped';
    if (wasLocked) {
      const tCancel = performance.now();
      await payee.cancelInvoice(sale.paymentHash);
      timings.cancelRpcMs = round1(performance.now() - tCancel);
      const inv = await payee.waitInvoiceStatus(sale.paymentHash, ['Cancelled', 'Paid'], 5000, 50);
      if (invoiceStatus(inv) !== 'Cancelled') return { error: 409, code: 'cancel_failed', message: `Invoice status is ${invoiceStatus(inv)}.` };
      logRpc(sale, 'payee', `cancel_invoice(${by})`, { payment_hash: sale.paymentHash, reason: note || reason }, { ok: true, status: 'Cancelled' });
    } else if (sale.invoiceAddress) {
      await payee.cancelInvoice(sale.paymentHash).catch(() => null);
      logRpc(sale, 'payee', 'cancel_invoice(unpaid)', { payment_hash: sale.paymentHash }, { ok: true, status: 'Cancelled' });
    }
    sale.status = 'cancelled';
    sale.cancelReason = reason;
    sale.cancelNote = note || null;
    sale.cancelledAt = Date.now();
    sale.invoiceStatus = 'Cancelled';
    sale.invoiceFinalStatus = 'Cancelled';
    sale.refundMechanism = 'cancel_invoice';
    persist(); // make the return visible before payer polling + snapshot
    if (wasLocked) {
      try {
        const gp = await payer.waitPaymentStatus(sale.paymentHash, ['Failed'], 6000, 50);
        sale.payment ??= {};
        sale.payment.status = gp?.status ?? sale.payment.status;
        sale.payment.failedError = gp?.failed_error ?? null;
        logRpc(sale, 'payer', 'get_payment(after cancel)', { payment_hash: sale.paymentHash }, { status: gp?.status ?? null, failed_error: gp?.failed_error ?? null });
      } catch { /* best effort */ }
    }
    await balanceSnapshot(`${by === 'seller' ? 'refunded by seller — funds returned, no bond slash' : 'cancelled by buyer — funds returned, no bond slash'}`, sale);
    timings.cancelHandlerMs = round1(performance.now() - t0);
    persist();
    return { ok: true };
  } catch (err) {
    return { error: 502, code: 'fiber_cancel_failed', message: err.message };
  } finally {
    sale._cancelling = false;
  }
}

async function handleApi(req, res, url) {
  const httpReq = req;
  const method = req.method;
  const pathname = url.pathname.replace(/\/+$/, '') || '/api';
  if (method === 'OPTIONS') return send(res, 204, {});
  if (!rateOk(req.socket.remoteAddress || 'unknown')) return send(res, 429, { error: 'rate_limited' });

  if (method === 'GET' && pathname === '/api/health') {
    await refreshNodeInfo().catch(() => null);
    let channel = null;
    try { channel = await balanceSnapshot('health'); } catch { /* ignore */ }
    return send(res, 200, {
      ok: true, name: 'Vouch gateway', rail: 'FiberRpcRail', network: 'CKB Pudge testnet',
      fnnVersion: payeeInfo?.version ?? null, currency: CURRENCY, shannonsPerUnit: SHANNONS_PER_UNIT,
      notionalUsdPerFibt: NOTIONAL_USD_PER_FIBT,
      payeePubkey: payeeInfo?.pubkey ?? null, payerPubkey: payerInfo?.pubkey ?? null,
      channel, signingPublicKeySpkiB64: signing.publicKeySpkiB64, time: new Date().toISOString(),
    });
  }

  if (method === 'POST' && pathname === '/api/sales') {
    const body = await readBody(httpReq);
    const title = String(body.title || '').trim().slice(0, 120);
    const description = String(body.description || '').trim().slice(0, 600);
    if (title.length < 3) return send(res, 400, { error: 'title_required', message: 'Give the item a title (at least 3 characters).' });
    const priceUsd = Math.round(Number(body.priceUsd));
    if (!Number.isFinite(priceUsd) || priceUsd < 5 || priceUsd > 1000) return send(res, 400, { error: 'bad_price', message: 'Price must be between $5 and $1,000 on this testnet demo.' });
    const mode = body.mode === 'shipped' ? 'shipped' : body.mode === 'meetup' ? 'meetup' : null;
    if (!mode) return send(res, 400, { error: 'bad_mode', message: 'Choose meetup or shipped.' });
    const windowDefault = mode === 'meetup' ? 24 * 3600 : 5 * 24 * 3600;
    const deliveryWindowSeconds = Math.round(Number(body.deliveryWindowSeconds ?? windowDefault));
    if (!(deliveryWindowSeconds >= 10 && deliveryWindowSeconds <= MAX_DELIVERY_WINDOW_SECONDS)) return send(res, 400, { error: 'bad_window', message: 'Delivery window must be 10 seconds up to 14 days minus 10 minutes (FNN caps a hold TLC at 14 days).' });
    const finalExpiryDeltaMs = computeFinalExpiryDeltaMs(deliveryWindowSeconds);
    const sellerName = String(body.sellerName || '').trim().slice(0, 80);
    if (!sellerName) return send(res, 400, { error: 'seller_required', message: 'Seller name is required.' });
    const sellerHandle = String(body.sellerHandle || '').trim().replace(/^@/, '').slice(0, 40) || 'seller';
    const sellerCity = String(body.sellerCity || '').trim().slice(0, 60) || 'Lagos, Nigeria';
    const category = String(body.category || 'Other').trim().slice(0, 40) || 'Other';
    const buyerName = String(body.buyerName || '').trim().slice(0, 80) || null;
    const photoCheck = validatePhotos(body.photos);
    if (!photoCheck.ok) return send(res, 400, { error: 'bad_photos', message: `Photos: ${photoCheck.error}.` });
    const photos = photoCheck.photos;
    const priceFibt = usdToFibt(priceUsd);
    const bondUsd = Math.max(5, Math.round(priceUsd * 0.1));
    const bondFibt = usdToFibt(bondUsd);
    const sellerInitials = sellerName.split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
    const palette = ['#1f5b4f', '#7a3b1d', '#394f8a', '#5b1f47', '#3d4f1f', '#8a3b2d'];
    const id = newSaleId();
    if (state.sales[id]) return send(res, 500, { error: 'id_collision' });
    const seq = ++state.seq;
    const sale = {
      id, seq, title, description, category, mode, photos,
      priceUsd, priceFibt, bond: { usd: bondUsd, fibt: bondFibt, status: 'active', slash: null, attempts: 0 },
      seller: { name: sellerName, handle: sellerHandle, city: sellerCity, initials: sellerInitials, color: palette[seq % palette.length] },
      buyer: buyerName ? { name: buyerName } : null,
      status: 'awaiting_buyer',
      createdAt: Date.now(),
      paymentHash: null, invoiceAddress: null, invoiceStatus: null, invoiceFinalStatus: null,
      deliveryWindowSeconds, finalExpiryDeltaMs, deadlineAt: null, heldAt: null, shippedAt: null, settledAt: null,
      cancelledAt: null, failedAt: null, cancelReason: null,
      payment: { demoWallet: false, paymentHash: null, status: null },
      shipment: null, shipmentProof: null,
      revealedPreimage: null, paymentFinalChecked: false,
      disputedAt: null, disputeNote: null, disputeEvidence: null, disputeResponse: null,
      evidence: { rpc: [], balances: [] }, errors: [],
    };
    state.sales[id] = sale;
    logRpc(sale, 'gateway', 'sale_created', {
      saleId: id, title, priceUsd, priceFibt, mode, deliveryWindowSeconds, finalExpiryDeltaMs, bondUsd, bondFibt, photoCount: photos.length,
    }, { status: 'awaiting_buyer' });
    await balanceSnapshot('sale created (waiting for buyer)', sale);
    persist();
    return send(res, 201, { sale: publicSale(sale) });
  }

  if (method === 'GET' && pathname === '/api/sales') {
    const list = Object.values(state.sales).sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map(summarizeSale);
    return send(res, 200, { sales: list, stats: stats() });
  }

  let m = pathname.match(/^\/api\/sales\/(sal_[a-f0-9]+)(?:\/(.*))?$/);
  if (m) {
    const sale = state.sales[m[1]];
    if (!sale) return send(res, 404, { error: 'sale_not_found' });
    const rest = m[2] || '';

    if (method === 'GET' && !rest) {
      await reconcileSale(sale);
      return send(res, 200, { sale: publicSale(sale) });
    }

    if (method === 'POST' && rest === 'accept') {
      if (sale.status !== 'awaiting_buyer') return send(res, 409, { error: 'already_accepted', message: 'This sale was already accepted.', sale: publicSale(sale) });
      const body = await readBody(httpReq);
      if (!validHex32(body.paymentHash)) return send(res, 400, { error: 'bad_payment_hash', message: 'paymentHash must be a 0x-prefixed SHA-256 hash generated in your browser.' });
      try {
        const finalExpiryDeltaMs = sale.finalExpiryDeltaMs ?? computeFinalExpiryDeltaMs(sale.deliveryWindowSeconds);
        const inv = await payee.newHoldInvoice({
          amountUnits: sale.priceFibt,
          description: `Vouch · ${sale.title.slice(0, 48)} · ${sale.id}`,
          paymentHash: body.paymentHash.toLowerCase(),
          expirySeconds: PAY_EXPIRY_SECONDS,
          finalExpiryDeltaMs,
          currency: CURRENCY,
          shannonsPerUnit: SHANNONS_PER_UNIT,
        });
        sale.paymentHash = inv.paymentHash.toLowerCase();
        sale.invoiceAddress = inv.invoiceAddress;
        sale.invoiceStatus = 'Open';
        sale.status = 'awaiting_payment';
        sale.finalExpiryDeltaMs = finalExpiryDeltaMs;
        const buyerLabel = String(body.buyerName || '').trim().slice(0, 80);
        if (buyerLabel) sale.buyer = { name: buyerLabel };
        logRpc(sale, 'payee', 'new_invoice(hold)', {
          amount: unitsToShannonsHex(sale.priceFibt, SHANNONS_PER_UNIT), currency: CURRENCY,
          description: `Vouch · ${sale.title.slice(0, 48)} · ${sale.id}`,
          expiry: `0x${Math.floor(PAY_EXPIRY_SECONDS).toString(16)}`,
          final_expiry_delta: `0x${Math.floor(finalExpiryDeltaMs).toString(16)}`,
          payment_hash: sale.paymentHash, hash_algorithm: 'sha256',
        }, { payment_hash: sale.paymentHash, invoice_address_prefix: sale.invoiceAddress.slice(0, 36) + '…', attrs: inv.invoice?.data?.attrs ?? null });
        await balanceSnapshot('buyer accepted — hold invoice Open', sale);
        persist();
        return send(res, 200, { ok: true, sale: publicSale(sale) });
      } catch (err) {
        return send(res, 502, { error: 'fiber_new_invoice_failed', message: err.message, sale: publicSale(sale) });
      }
    }

    if (method === 'POST' && rest === 'pay-demo') {
      if (sale.status !== 'awaiting_payment') return send(res, 409, { error: 'not_payable', message: `Sale is ${sale.status}.`, sale: publicSale(sale) });
      if (sale._paying) return send(res, 409, { error: 'pay_in_progress', message: 'A payment for this sale is already in progress.', sale: publicSale(sale) });
      const today = new Date().toISOString().slice(0, 10);
      if (state.demoSpend.day !== today) state.demoSpend = { day: today, units: 0 };
      if (state.demoSpend.units + sale.priceFibt > DEMO_DAILY_MAX_UNITS) {
        return send(res, 429, { error: 'demo_limit_reached', message: 'Testnet demo wallet daily cap reached. Pay the hold invoice from your own Fiber wallet.', sale: publicSale(sale) });
      }
      sale._paying = true;
      const timings = ensureTimings(sale);
      try {
        const t0 = performance.now();
        const payment = await payer.sendPayment({ invoice: sale.invoiceAddress });
        const paymentHash = payment?.payment_hash ?? sale.paymentHash;
        logRpc(sale, 'payer', 'send_payment(invoice)', { invoice_prefix: sale.invoiceAddress.slice(0, 36) + '…' }, { payment_hash: paymentHash, status: payment?.status ?? null });
        sale.payment = { demoWallet: true, paymentHash, status: payment?.status ?? null, startedAt: new Date().toISOString(), label: 'testnet demo wallet (operator-funded node)' };
        const inv = await payee.waitInvoiceStatus(sale.paymentHash, ['Received', 'Paid'], 10000, 50);
        const st = invoiceStatus(inv);
        sale.invoiceStatus = st;
        logRpc(sale, 'payee', 'get_invoice(polled)', { payment_hash: sale.paymentHash }, { status: st });
        if (st === 'Received') {
          if (sale.status === 'awaiting_payment') {
            sale.status = 'held';
            sale.heldAt = sale.heldAt || Date.now();
            sale.deadlineAt = sale.heldAt + sale.deliveryWindowSeconds * 1000;
            timings.payDemoMs = round1(performance.now() - t0);
            await balanceSnapshot('held (Received — funds locked in buyer channel)', sale);
            state.demoSpend.units += sale.priceFibt;
            persist();
          }
          return send(res, 200, { ok: true, payment: { paymentHash, status: payment?.status ?? null, invoiceStatus: st }, sale: publicSale(sale) });
        }
        persist();
        return send(res, 502, { error: 'invoice_not_received', message: `Invoice status is ${st}`, sale: publicSale(sale) });
      } catch (err) {
        return send(res, 502, { error: 'fiber_pay_failed', message: err.message, sale: publicSale(sale) });
      } finally {
        sale._paying = false;
      }
    }

    if (method === 'POST' && rest === 'ship') {
      await reconcileSale(sale);
      if (sale.status !== 'held') return send(res, 409, { error: 'not_held', message: 'Mark shipped only after funds are locked (status held).', sale: publicSale(sale) });
      if (sale.mode !== 'shipped') return send(res, 409, { error: 'not_shipped_mode', message: 'This sale is a meetup sale; use the handover QR instead.', sale: publicSale(sale) });
      const body = await readBody(httpReq);
      const courier = String(body.courier || '').trim().slice(0, 60);
      const tracking = String(body.tracking || '').trim().slice(0, 80);
      const note = String(body.note || '').trim().slice(0, 300);
      if (!courier || !tracking) return send(res, 400, { error: 'shipment_required', message: 'Courier and tracking/waybill reference are required.' });
      const at = new Date().toISOString();
      const data = { courier, tracking, note, shippedAt: at };
      const dataHash = sha256Hex(stableStringify(data));
      const payload = shipmentPayload({ saleId: sale.id, dataHash, at });
      const signature = signPayload(signing.privateKey, payload);
      sale.shipment = data;
      sale.shipmentProof = { alg: signing.alg, payload, signature, publicKeySpkiB64: signing.publicKeySpkiB64, dataHash, data, at };
      sale.shippedAt = Date.now();
      sale.status = 'shipped';
      logRpc(sale, 'gateway', 'sign_shipment_proof', { saleId: sale.id, courier, tracking, dataHash, at }, { signature_prefix: signature.slice(0, 24) + '…', alg: signing.alg });
      persist();
      return send(res, 200, { ok: true, sale: publicSale(sale) });
    }

    if (method === 'POST' && rest === 'confirm') {
      if (sale.status === 'settled' && sale.revealedPreimage) return send(res, 200, { ok: true, alreadySettled: true, sale: publicSale(sale) });
      if (sale.status === 'settled' && !sale.revealedPreimage) {
        // Crash recovery: settled was persisted but the preimage was not. Accept a valid R.
        const body = await readBody(httpReq);
        const R = String(body.R || '').toLowerCase();
        if (!validHex32(R) || sha256Hex(hexToBytes(R)) !== sale.paymentHash.toLowerCase()) {
          return send(res, 400, { error: 'bad_preimage', message: 'R does not match the payment hash for this settled sale.' });
        }
        sale.revealedPreimage = R;
        sale.settledAt ||= Date.now();
        persist();
        return send(res, 200, { ok: true, sale: publicSale(sale) });
      }
      if (!['held', 'shipped'].includes(sale.status)) return send(res, 409, { error: 'not_confirmable', message: `Sale is ${sale.status}; funds must be locked before confirming receipt.`, sale: publicSale(sale) });
      if (sale._cancelling) return send(res, 409, { error: 'cannot_confirm', message: 'A refund is in progress for this sale.', sale: publicSale(sale) });
      if (sale._settling) return send(res, 409, { error: 'settle_in_progress', message: 'Settlement is already in progress for this sale.', sale: publicSale(sale) });
      const body = await readBody(httpReq);
      const R = String(body.R || '').toLowerCase();
      if (!validHex32(R)) return send(res, 400, { error: 'bad_preimage', message: 'R must be a 0x-prefixed 32-byte hex secret.' });
      const computed = sha256Hex(hexToBytes(R));
      if (computed !== sale.paymentHash.toLowerCase()) {
        logRpc(sale, 'gateway', 'verify_secret', { computed, expected: sale.paymentHash }, { ok: false, error: 'hash_mismatch' });
        return send(res, 400, { error: 'hash_mismatch', message: 'sha256(R) does not match the payment hash H.' });
      }
      const t0 = performance.now();
      const timings = ensureTimings(sale);
      sale._settling = true; // fence concurrent confirm / cancel / ghost expiry before any await
      try {
        const s0 = performance.now();
        let settleResult;
        try {
          settleResult = await payee.settleInvoice(sale.paymentHash, R);
          timings.settleRpcMs = round1(performance.now() - s0);
        } catch (err) {
          timings.settleRpcMs = round1(performance.now() - s0);
          sale._settling = false;
          logRpc(sale, 'payee', 'settle_invoice', { payment_hash: sale.paymentHash, payment_preimage: R }, { ok: false, error: err.message });
          return send(res, 502, { error: 'fiber_settle_failed', message: err.message, sale: publicSale(sale) });
        }
        logRpc(sale, 'payee', 'settle_invoice', { payment_hash: sale.paymentHash, payment_preimage: R }, { ok: true, result: settleResult ?? {} });
        sale.status = 'settled';
        sale.settledAt = Date.now();
        sale.revealedPreimage = R;
        sale.invoiceStatus = 'Paid';
        timings.confirmHandlerMs = round1(performance.now() - t0);
        persist(); // persist settled + preimage, then respond; status finalization runs in the background
        send(res, 200, { ok: true, settling: !sale.paymentFinalChecked, sale: publicSale(sale) });
        finalizeSettlement(sale).catch((err) => {
          addError(sale, 'finalizeSettlement', err);
          sale._settling = false;
          try { persist(); } catch { /* ignore */ }
        });
        return;
      } catch (err) {
        sale._settling = false;
        throw err;
      }
    }

    if (method === 'POST' && rest === 'cancel') {
      await reconcileSale(sale);
      const r = await refundSale(sale, { by: 'buyer', reason: 'buyer_cancelled' });
      if (r.error) return send(res, r.error, { error: r.code, message: r.message, sale: publicSale(sale) });
      return send(res, 200, { ok: true, sale: publicSale(sale) });
    }

    if (method === 'POST' && rest === 'refund') {
      await reconcileSale(sale);
      const body = await readBody(httpReq);
      const note = String(body.note || '').trim().slice(0, 300);
      const r = await refundSale(sale, { by: 'seller', reason: 'seller_refunded', note });
      if (r.error) return send(res, r.error, { error: r.code, message: r.message, sale: publicSale(sale) });
      return send(res, 200, { ok: true, sale: publicSale(sale) });
    }

    if (method === 'POST' && rest === 'dispute') {
      await reconcileSale(sale);
      if (sale._settling || sale._cancelling) return send(res, 409, { error: 'not_disputable', message: 'Settlement or a refund is in progress for this sale.', sale: publicSale(sale) });
      if (!['held', 'shipped'].includes(sale.status)) return send(res, 409, { error: 'not_disputable', message: 'A dispute can be opened only while funds are locked or shipped.', sale: publicSale(sale) });
      if (sale.disputedAt) return send(res, 409, { error: 'already_disputed', message: 'A dispute is already open on this sale.', sale: publicSale(sale) });
      const body = await readBody(httpReq);
      const note = String(body.note || '').trim().slice(0, 600);
      const photoCheck = validatePhotos(body.photos, { max: 2, maxBytes: 220 * 1024, maxTotalBytes: 400 * 1024 });
      if (!photoCheck.ok) return send(res, 400, { error: 'bad_photos', message: `Dispute photos: ${photoCheck.error}.`, sale: publicSale(sale) });
      const at = new Date().toISOString();
      sale.disputedAt = Date.now();
      sale.disputeNote = note;
      sale.disputeEvidence = { note, photos: photoCheck.photos, at, by: sale.buyer?.name || 'Buyer' };
      logRpc(sale, 'gateway', 'dispute_opened', { saleId: sale.id, note, photoCount: photoCheck.photos.length }, { autoRefundPaused: true });
      await balanceSnapshot('dispute opened — expiry paused', sale);
      persist();
      return send(res, 200, { ok: true, sale: publicSale(sale) });
    }

    if (method === 'POST' && rest === 'dispute-response') {
      await reconcileSale(sale);
      if (sale._settling || sale._cancelling) return send(res, 409, { error: 'cannot_respond', message: 'Settlement or a refund is in progress for this sale.', sale: publicSale(sale) });
      if (!sale.disputedAt) return send(res, 409, { error: 'no_dispute', message: 'There is no open dispute to respond to.', sale: publicSale(sale) });
      if (!['held', 'shipped'].includes(sale.status)) return send(res, 409, { error: 'cannot_respond', message: `A ${sale.status} sale cannot be responded to.`, sale: publicSale(sale) });
      if (sale.disputeResponse) return send(res, 409, { error: 'already_responded', message: 'The seller already responded to this dispute.', sale: publicSale(sale) });
      const body = await readBody(httpReq);
      const note = String(body.note || '').trim().slice(0, 600);
      const photoCheck = validatePhotos(body.photos, { max: 1, maxBytes: 220 * 1024, maxTotalBytes: 220 * 1024 });
      if (!photoCheck.ok) return send(res, 400, { error: 'bad_photos', message: `Dispute response photos: ${photoCheck.error}.`, sale: publicSale(sale) });
      if (!note && !photoCheck.photos.length) return send(res, 400, { error: 'response_required', message: 'Add a note or a photo for your response.', sale: publicSale(sale) });
      const at = new Date().toISOString();
      sale.disputeResponse = { note, photos: photoCheck.photos, at, by: sale.seller?.name || 'Seller' };
      logRpc(sale, 'gateway', 'dispute_response', { saleId: sale.id, note, photoCount: photoCheck.photos.length }, { by: 'seller' });
      persist();
      return send(res, 200, { ok: true, sale: publicSale(sale) });
    }

    return send(res, 404, { error: 'unknown_action' });
  }

  if (method === 'GET' && pathname === '/api/proof') {
    await refreshNodeInfo().catch(() => null);
    let channel = null;
    try {
      const [pc, qc] = await Promise.all([payee.listChannels(), payer.listChannels()]);
      channel = { at: new Date().toISOString(), payee: channelSummary(pc[0]), payer: channelSummary(qc[0]) };
    } catch { /* ignore */ }
    const sales = Object.values(state.sales).sort((a, b) => b.createdAt - a.createdAt).slice(0, 50).map((s) => {
      const p = publicSale(s);
      delete p.photos; // listing photos are served on the sale page; keep the proof payload lean
      return p;
    });
    return send(res, 200, {
      at: new Date().toISOString(),
      network: { name: 'CKB Pudge testnet', currency: CURRENCY, fnnVersion: payeeInfo?.version ?? null, shannonsPerUnit: SHANNONS_PER_UNIT, notionalUsdPerFibt: NOTIONAL_USD_PER_FIBT },
      nodes: {
        payee: { role: 'seller-side invoice issuer (operator-run node in this demo)', pubkey: payeeInfo?.pubkey ?? null, rpc: PAYEE_URL },
        payer: { role: 'testnet demo wallet + bond recipient (operator-funded payer node)', pubkey: payerInfo?.pubkey ?? null, rpc: PAYER_URL },
      },
      channel,
      gateway: {
        name: 'Vouch gateway', signingAlg: signing.alg, publicKeySpkiB64: signing.publicKeySpkiB64,
        shipmentPayloadFormat: 'vouch-market:shipment-proof:v1|saleId|dataHash|at',
      },
      protocol: {
        holdHashAlgorithm: 'sha256',
        finalExpiryMinMs: MIN_TLC_EXPIRY_DELTA_MS,
        finalExpiryMaxMs: MAX_PAYMENT_TLC_EXPIRY_LIMIT_MS,
        finalExpiryMarginMs: FINAL_EXPIRY_MARGIN_MS,
        maxDeliveryWindowSeconds: MAX_DELIVERY_WINDOW_SECONDS,
      },
      timings: timingsSummary(),
      stats: stats(),
      sales,
      truth: {
        real: [
          'Hold invoices created with new_invoice({ payment_hash, hash_algorithm: "sha256", final_expiry_delta }) on a live FNN v0.10.1 node; final_expiry_delta is set to the delivery window plus a 10-minute margin (FNN bounds 160 min to 14 days)',
          'Buyer payments over a live Fiber channel on CKB Pudge testnet; Received encumbers funds in the paying channel as a held TLC while seller spendable balance is unchanged',
          'Settlement only via settle_invoice(payment_hash, preimage) after the buyer reveals R; wrong preimage rejected with Hash mismatch',
          'Missed delivery deadline cancels the held invoice via cancel_invoice at Received (Cancelled / InvoiceCancelled), returning funds with no reverse payment',
          'If the service is offline past the invoice final expiry, FNN protocol TLC expiry returns the funds to the payer as a last-resort backstop; on restart the gateway detects the expired hold from the payer payment status and still slashes the bond',
          'Seller bond is paid via a real keysend from the seller node to the demo payer node, recorded with payment hash and channel balance deltas',
          'Shipment proofs are ECDSA P-256 signed statements bound to sale, courier, tracking, note and timestamp; verified in the buyer browser',
          'Buyer handover QR is generated in the browser and opens the buyer confirmation page; buyer secret R lives only in the buyer browser until confirmation',
        ],
        labelled_testnet_aids: [
          'Fibt is testnet CKB with no real-money value; sale prices use a demo rate of 1 Fibt = $100 test value',
          'The "testnet demo wallet" is an operator-funded Fiber node used so any visitor can try the flow; the raw hold invoice is also shown for payment from any Fiber wallet',
          'The seller bond keysend goes to the operator-funded demo payer node. If you pay the raw hold invoice from an external wallet, the bond does not follow that wallet (only your TLC capacity returns on expiry)',
          'Seller/buyer profiles are demo identities; role links have no production authentication',
          'The seller bond is an operator-backed testnet reserve on the seller node paid via real keysend, not yet a trustless CKB cell script',
          'The handover QR opens the buyer confirmation page; once the app shell and sale page have been visited they render last-known state offline, but settlement and bond payouts require network connectivity',
          'Shipping proof is seller-entered and signed by the gateway, not yet verified against a carrier tracking API',
        ],
        not_yet: [
          'Mainnet USD-stablecoin pricing and licensed fiat on/off-ramp via a PSP',
          'Production KYC/AML, money-transmission/escrow licensing, and platform partnerships (Facebook Marketplace, Instagram, TikTok, WhatsApp, OLX)',
          'Dispute arbitration and insurance: a dispute pauses auto-refund; there is no automated resolver or chargeback network yet',
          'Auto-release if a buyer never confirms after shipment (requires a buyer deposit or attestor design) — currently the buyer must confirm or the seller escalates',
          'A trustless on-chain CKB bond cell with timelocked slash',
          'Exactly-once keysend guarantee: FNN keysend has no caller-supplied payment hash; the gateway persists the pending payment hash and does not resend an uncertain keysend, leaving only a tiny crash window between RPC acceptance and that persist',
          'Carrier tracking API integration and mobile apps',
        ],
      },
    });
  }

  return send(res, 404, { error: 'not_found' });
}

function serveStatic(req, res, url) {
  const dist = path.join(ROOT, 'dist');
  if (!fs.existsSync(dist)) return send(res, 404, { error: 'frontend_not_built', message: 'Run npm run build, or use the Vite dev server.' });
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  const filePath = path.join(dist, path.normalize(pathname).replace(/^(\.\.[/\\])+/, ''));
  if (!filePath.startsWith(dist)) return send(res, 403, { error: 'forbidden' });
  let target = filePath;
  if (!fs.existsSync(target) || fs.statSync(target).isDirectory()) target = path.join(dist, 'index.html');
  try {
    const data = fs.readFileSync(target);
    const ext = path.extname(target);
    res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': ext === '.html' ? 'no-store' : 'public, max-age=3600' });
    res.end(data);
  } catch { send(res, 404, { error: 'not_found' }); }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  try {
    if (url.pathname.startsWith('/api')) { await handleApi(req, res, url); return; }
    if (req.method === 'GET' || req.method === 'HEAD') { serveStatic(req, res, url); return; }
    send(res, 405, { error: 'method_not_allowed' });
  } catch (err) {
    console.error('[vouch] error', err);
    send(res, 500, { error: 'internal_error', message: err?.message || String(err) });
  }
});

async function boot() {
  try { await refreshNodeInfo(); await ensurePeers(); } catch (err) { console.error('[vouch] boot failed:', err.message); }
  server.listen(PORT, '0.0.0.0', () => console.log(`[vouch] gateway on http://0.0.0.0:${PORT} · payee ${PAYEE_URL} · payer ${PAYER_URL} · data ${DATA_PATH}`));
  setInterval(() => reconcileAll().catch((e) => console.error('[vouch] reconcile error', e.message)), SCHEDULER_MS);
  setInterval(() => ensurePeers().catch(() => null), 60_000);
}
boot();
