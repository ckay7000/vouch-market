/**
 * Fiber rail — real FNN JSON-RPC client (v0.10.1, CKB Pudge testnet).
 * Nothing here simulates payments: every invoice, hold, settle, cancel and
 * bond payout is a real RPC call against a running fnn node.
 */
import crypto from 'node:crypto';

/** FNN v0.10.1 hold-invoice TLC expiry bounds (milliseconds). */
export const MIN_TLC_EXPIRY_DELTA_MS = 9_600_000;              // 160 minutes (FNN default)
export const MAX_PAYMENT_TLC_EXPIRY_LIMIT_MS = 14 * 24 * 3600 * 1000; // 2 weeks
export const FINAL_EXPIRY_MARGIN_MS = 10 * 60 * 1000;          // 10 minutes past the delivery deadline

/**
 * The hold TLC must outlive the app's delivery deadline so the gateway can cancel
 * cleanly and the protocol expiry is only a last-resort backstop.
 */
export function computeFinalExpiryDeltaMs(windowSeconds) {
  const wanted = Math.round(Number(windowSeconds) * 1000) + FINAL_EXPIRY_MARGIN_MS;
  return Math.max(MIN_TLC_EXPIRY_DELTA_MS, Math.min(MAX_PAYMENT_TLC_EXPIRY_LIMIT_MS, wanted));
}

export const MAX_DELIVERY_WINDOW_SECONDS = Math.floor((MAX_PAYMENT_TLC_EXPIRY_LIMIT_MS - FINAL_EXPIRY_MARGIN_MS) / 1000);

export class FiberRpcError extends Error {
  constructor(method, error) {
    super(`Fiber ${method} failed: ${JSON.stringify(error)}`);
    this.name = 'FiberRpcError';
    this.method = method;
    this.rpcError = error;
  }
}

export function unitsToShannonsHex(units, shannonsPerUnit = 100_000_000) {
  const s = Math.round(Number(units) * shannonsPerUnit);
  if (!Number.isFinite(s) || s <= 0) throw new Error('Amount must be positive');
  return `0x${BigInt(s).toString(16)}`;
}

export function hexToShannons(hex) {
  if (hex === undefined || hex === null) return 0n;
  return BigInt(hex);
}

export function hexToInt(hex) {
  if (hex === undefined || hex === null) return 0;
  return Number(BigInt(hex));
}

export function toHexQuantity(n) {
  return `0x${BigInt(Math.floor(n)).toString(16)}`;
}

export function invoiceStatus(result) {
  if (!result) return 'Unknown';
  return result.status ?? result.invoice?.status ?? 'Unknown';
}

export class FiberNode {
  constructor(name, url, { timeoutMs = 15000 } = {}) {
    this.name = name;
    this.url = url;
    this.timeoutMs = timeoutMs;
    this.nextId = 1;
    this.callLog = [];
  }

  async rpc(method, params = {}) {
    const id = this.nextId++;
    const body = JSON.stringify({ id, jsonrpc: '2.0', method, params: [params] });
    let res;
    try {
      res = await fetch(this.url, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      const why = err?.name === 'TimeoutError' ? `RPC timeout after ${this.timeoutMs} ms` : err.message;
      throw new FiberRpcError(method, { message: `node ${this.name} unreachable: ${why}` });
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json.error) throw new FiberRpcError(method, json.error ?? { message: `HTTP ${res.status}` });
    return json.result;
  }

  nodeInfo() {
    return this.rpc('node_info');
  }

  async listChannels() {
    const r = await this.rpc('list_channels');
    return r?.channels ?? [];
  }

  async listPeers() {
    const r = await this.rpc('list_peers');
    return r?.peers ?? [];
  }

  connectPeer({ pubkey, address }) {
    const p = {};
    if (pubkey) p.pubkey = pubkey;
    if (address) p.address = address;
    if (address) p.save = true;
    return this.rpc('connect_peer', p);
  }

  /** Create a real SHA-256 hold invoice: payee cannot settle without the preimage R whose hash is H. */
  async newHoldInvoice({ amountUnits, description, paymentHash, expirySeconds, finalExpiryDeltaMs, currency = 'Fibt', shannonsPerUnit = 100_000_000 }) {
    const params = {
      amount: unitsToShannonsHex(amountUnits, shannonsPerUnit),
      currency,
      description,
      expiry: toHexQuantity(expirySeconds),
      payment_hash: paymentHash,
      hash_algorithm: 'sha256',
    };
    if (finalExpiryDeltaMs != null) {
      const ms = Math.round(Number(finalExpiryDeltaMs));
      if (!Number.isFinite(ms) || ms < MIN_TLC_EXPIRY_DELTA_MS || ms > MAX_PAYMENT_TLC_EXPIRY_LIMIT_MS) {
        throw new FiberRpcError('new_invoice', { message: `final_expiry_delta must be between ${MIN_TLC_EXPIRY_DELTA_MS} and ${MAX_PAYMENT_TLC_EXPIRY_LIMIT_MS} ms` });
      }
      params.final_expiry_delta = toHexQuantity(ms);
    }
    const result = await this.rpc('new_invoice', params);
    const data = result?.invoice?.data ?? result?.invoice ?? {};
    const hash = data.payment_hash ?? result?.payment_hash;
    const addr = result?.invoice_address ?? result?.invoice?.invoice_address;
    if (!hash || !addr) throw new FiberRpcError('new_invoice', { message: 'response missing payment_hash or invoice_address' });
    return {
      invoiceAddress: addr,
      paymentHash: hash,
      invoice: result.invoice ?? null,
      raw: result,
    };
  }

  getInvoice(paymentHash) {
    return this.rpc('get_invoice', { payment_hash: paymentHash });
  }

  settleInvoice(paymentHash, paymentPreimage) {
    return this.rpc('settle_invoice', { payment_hash: paymentHash, payment_preimage: paymentPreimage });
  }

  cancelInvoice(paymentHash) {
    return this.rpc('cancel_invoice', { payment_hash: paymentHash });
  }

  sendPayment({ invoice }) {
    return this.rpc('send_payment', { invoice });
  }

  keysend({ targetPubkey, amountUnits, shannonsPerUnit = 100_000_000 }) {
    return this.rpc('send_payment', {
      target_pubkey: targetPubkey,
      amount: unitsToShannonsHex(amountUnits, shannonsPerUnit),
      keysend: true,
    });
  }

  getPayment(paymentHash) {
    return this.rpc('get_payment', { payment_hash: paymentHash });
  }

  /**
   * Poll until a wanted status appears. Adaptive interval: 50 ms for the first
   * second (local RPC propagation is fast), backing off to 250 ms on long waits.
   */
  async waitPaymentStatus(paymentHash, wanted, timeoutMs = 10000, intervalMs = 50) {
    const start = Date.now();
    let last = null;
    let wait = Math.max(10, Number(intervalMs) || 50);
    while (Date.now() - start < timeoutMs) {
      try {
        last = await this.getPayment(paymentHash);
        const st = last?.status;
        if (wanted.includes(st)) return last;
        if (st === 'Failed' && !wanted.includes('Failed')) return last;
      } catch { /* keep polling */ }
      const remain = timeoutMs - (Date.now() - start);
      if (remain <= 0) break;
      await new Promise((r) => setTimeout(r, Math.min(wait, remain)));
      wait = Math.min(250, Math.round(wait * 1.5) + 10);
    }
    return last;
  }

  async waitInvoiceStatus(paymentHash, wanted, timeoutMs = 10000, intervalMs = 50) {
    const start = Date.now();
    let last = null;
    let wait = Math.max(10, Number(intervalMs) || 50);
    while (Date.now() - start < timeoutMs) {
      try {
        last = await this.getInvoice(paymentHash);
        if (wanted.includes(invoiceStatus(last))) return last;
      } catch { /* keep polling */ }
      const remain = timeoutMs - (Date.now() - start);
      if (remain <= 0) break;
      await new Promise((r) => setTimeout(r, Math.min(wait, remain)));
      wait = Math.min(250, Math.round(wait * 1.5) + 10);
    }
    return last;
  }
}

export function newSecretHex(bytes = 32) {
  return `0x${crypto.randomBytes(bytes).toString('hex')}`;
}

export function sha256Hex(data) {
  const buf = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
  return `0x${crypto.createHash('sha256').update(buf).digest('hex')}`;
}

export function channelSummary(channel) {
  if (!channel) return null;
  return {
    channel_id: channel.channel_id,
    channel_outpoint: channel.channel_outpoint ?? null,
    state: channel.state?.state_name ?? channel.state_name ?? 'Unknown',
    is_public: channel.is_public ?? null,
    enabled: channel.enabled ?? null,
    local_balance: hexToInt(channel.local_balance),
    remote_balance: hexToInt(channel.remote_balance),
    offered_tlc_balance: hexToInt(channel.offered_tlc_balance),
    received_tlc_balance: hexToInt(channel.received_tlc_balance),
    pending_tlcs: channel.pending_tlcs?.length ?? 0,
  };
}
