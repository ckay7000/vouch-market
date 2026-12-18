// Browser-side cryptography: the buyer's release secret R is generated and held
// only in the buyer's browser until they confirm the item has arrived.
// Shipment-proof signatures are verified in the browser with WebCrypto.

const enc = new TextEncoder();

export function toHex(bytes) {
  return '0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex) {
  const clean = String(hex).replace(/^0x/, '');
  if (!/^[0-9a-fA-F]*$/.test(clean) || clean.length % 2) throw new Error('Invalid hex');
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export function newSecret() {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return toHex(b);
}

export async function sha256Hex(input) {
  const bytes = typeof input === 'string'
    ? (input.startsWith('0x') ? fromHex(input) : enc.encode(input))
    : input;
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return toHex(new Uint8Array(digest));
}

export function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

export async function verifySignedPayload(publicKeySpkiB64, payload, signatureB64) {
  try {
    const bin = atob(publicKeySpkiB64);
    const spki = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) spki[i] = bin.charCodeAt(i);
    const sigBin = atob(signatureB64);
    const sig = new Uint8Array(sigBin.length);
    for (let i = 0; i < sigBin.length; i++) sig[i] = sigBin.charCodeAt(i);
    const pub = await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
    return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, pub, sig, enc.encode(payload));
  } catch {
    return false;
  }
}

/** Verify a signed shipment-proof statement, including its data hash. */
export async function verifyShipmentProof(proof, saleId) {
  if (!proof) return false;
  const sigOk = await verifySignedPayload(proof.publicKeySpkiB64, proof.payload, proof.signature);
  if (!sigOk) return false;
  const p = String(proof.payload).split('|');
  if (p.length !== 4 || p[0] !== 'vouch-market:shipment-proof:v1') return false;
  if (p[1] !== saleId || p[2] !== proof.dataHash || p[3] !== proof.at) return false;
  try {
    const dataHash = await sha256Hex(stableStringify(proof.data ?? {}));
    return dataHash === proof.dataHash;
  } catch {
    return false;
  }
}
