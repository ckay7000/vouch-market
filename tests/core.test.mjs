import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  unitsToShannonsHex, hexToShannons, hexToInt, invoiceStatus, sha256Hex, newSecretHex,
  computeFinalExpiryDeltaMs, MAX_DELIVERY_WINDOW_SECONDS, MIN_TLC_EXPIRY_DELTA_MS, MAX_PAYMENT_TLC_EXPIRY_LIMIT_MS, FINAL_EXPIRY_MARGIN_MS,
} from '../server/fiber.mjs';
import {
  loadOrCreateSigningKey, shipmentPayload, signPayload, verifyPayload, stableStringify,
} from '../server/signing.mjs';
import { verifyShipmentProof, sha256Hex as browserSha256Hex, newSecret, toHex, fromHex } from '../src/lib/crypto.js';
import { validatePhotoDataUrl, validatePhotos, MAX_PHOTOS, MAX_PHOTO_BYTES, MAX_PHOTOS_TOTAL_BYTES } from '../server/media.mjs';

const PNG_1X1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';
const JPEG_TINY = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]).toString('base64');
const WEBP_TINY = 'data:image/webp;base64,' + Buffer.from('RIFF\x1a\x00\x00\x00WEBPVP8 ', 'binary').toString('base64');

test('amount and invoice status helpers', () => {
  assert.equal(unitsToShannonsHex(1), '0x5f5e100');
  assert.equal(unitsToShannonsHex(1.2), '0x7270e00'); // $120 at $100/Fibt
  assert.equal(unitsToShannonsHex(0.05), '0x4c4b40');
  assert.equal(hexToShannons('0x7270e00'), 120000000n);
  assert.equal(hexToInt('0xff'), 255);
  assert.equal(invoiceStatus({ status: 'Received' }), 'Received');
  assert.equal(invoiceStatus({ invoice: { status: 'Paid' } }), 'Paid');
  assert.equal(invoiceStatus(null), 'Unknown');
  assert.throws(() => unitsToShannonsHex(0));
  assert.throws(() => unitsToShannonsHex(-1));
});

test('final_expiry_delta is pinned to window + margin within FNN bounds', () => {
  // FNN v0.10.1 bounds: 160 minutes minimum, 14 days maximum.
  assert.equal(MIN_TLC_EXPIRY_DELTA_MS, 9_600_000);
  assert.equal(MAX_PAYMENT_TLC_EXPIRY_LIMIT_MS, 1_209_600_000);
  assert.equal(FINAL_EXPIRY_MARGIN_MS, 600_000);
  // Short windows fall back to the FNN minimum (160 min), which is still past deadline + margin.
  assert.equal(computeFinalExpiryDeltaMs(10), 9_600_000);
  assert.equal(computeFinalExpiryDeltaMs(120), 9_600_000);
  assert.equal(computeFinalExpiryDeltaMs(9000), 9_600_000); // 150 min + 10 min = 160 min
  // Longer windows get window + 10 min so the TLC outlives the app deadline.
  assert.equal(computeFinalExpiryDeltaMs(10800), 11_400_000); // 3h + 10 min
  assert.equal(computeFinalExpiryDeltaMs(24 * 3600), 86_400_000 + 600_000);
  assert.equal(computeFinalExpiryDeltaMs(48 * 3600), 172_800_000 + 600_000);
  // The window cap leaves room for the margin under the 14-day protocol maximum.
  assert.equal(MAX_DELIVERY_WINDOW_SECONDS, 1_209_000);
  assert.equal(computeFinalExpiryDeltaMs(MAX_DELIVERY_WINDOW_SECONDS), MAX_PAYMENT_TLC_EXPIRY_LIMIT_MS);
  assert.equal(computeFinalExpiryDeltaMs(30 * 24 * 3600), MAX_PAYMENT_TLC_EXPIRY_LIMIT_MS);
  assert.ok(computeFinalExpiryDeltaMs(MAX_DELIVERY_WINDOW_SECONDS) >= MAX_DELIVERY_WINDOW_SECONDS * 1000 + FINAL_EXPIRY_MARGIN_MS);
});

test('sha256Hex and newSecretHex produce 32-byte hex values', () => {
  const a = newSecretHex();
  const b = newSecretHex();
  assert.match(a, /^0x[0-9a-f]{64}$/);
  assert.notEqual(a, b);
  assert.equal(sha256Hex(Buffer.from('vouch', 'utf8')), sha256Hex(Buffer.from('vouch', 'utf8')));
  assert.notEqual(sha256Hex(Buffer.from('vouch', 'utf8')), sha256Hex(Buffer.from('vouch!', 'utf8')));
});

test('browser secret helpers round-trip and match server sha256', async () => {
  const R = newSecret();
  assert.match(R, /^0x[0-9a-f]{64}$/);
  assert.deepEqual(fromHex(toHex(fromHex(R))), fromHex(R));
  assert.equal(await browserSha256Hex(R), sha256Hex(Buffer.from(R.slice(2), 'hex')));
  assert.throws(() => fromHex('0xzz'));
});

test('stableStringify is order independent and change sensitive', () => {
  const a = { tracking: 'JD1', courier: 'DHL', note: 'sealed', shippedAt: '2026-12-18T00:00:00.000Z' };
  const b = { shippedAt: '2026-12-18T00:00:00.000Z', note: 'sealed', courier: 'DHL', tracking: 'JD1' };
  assert.equal(stableStringify(a), stableStringify(b));
  assert.equal(sha256Hex(stableStringify(a)), sha256Hex(stableStringify(b)));
  assert.notEqual(stableStringify(a), stableStringify({ ...a, tracking: 'JD2' }));
});

test('ECDSA signing keys persist, sign and reject tampering', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-key-'));
  const key = loadOrCreateSigningKey(path.join(tmp, 'key.json'));
  const at = '2026-12-18T00:00:00.000Z';
  const data = { courier: 'DHL Express', tracking: 'JD0146000034891234', note: 'sealed', shippedAt: at };
  const dataHash = sha256Hex(stableStringify(data));
  const payload = shipmentPayload({ saleId: 'sal_abc123', dataHash, at });
  assert.equal(payload, `vouch-market:shipment-proof:v1|sal_abc123|${dataHash}|${at}`);
  const sig = signPayload(key.privateKey, payload);
  assert.equal(verifyPayload(key.publicKeySpkiB64, payload, sig), true);
  assert.equal(verifyPayload(key.publicKeySpkiB64, payload + '|x', sig), false);
  assert.equal(verifyPayload(key.publicKeySpkiB64, payload, Buffer.alloc(64).toString('base64')), false);
  const reloaded = loadOrCreateSigningKey(path.join(tmp, 'key.json'));
  assert.equal(reloaded.publicKeySpkiB64, key.publicKeySpkiB64);
  assert.equal(verifyPayload(reloaded.publicKeySpkiB64, payload, sig), true);
});

test('photo validation accepts real JPEG/PNG/WebP data URLs and rejects mismatches', () => {
  assert.equal(validatePhotoDataUrl(PNG_1X1).ok, true);
  assert.equal(validatePhotoDataUrl(PNG_1X1).mime, 'image/png');
  assert.equal(validatePhotoDataUrl(JPEG_TINY).ok, true);
  assert.equal(validatePhotoDataUrl(JPEG_TINY).mime, 'image/jpeg');
  assert.equal(validatePhotoDataUrl(WEBP_TINY).ok, true);
  assert.equal(validatePhotoDataUrl(WEBP_TINY).mime, 'image/webp');
  // SVG is rejected (scriptable / not a raster photo).
  assert.equal(validatePhotoDataUrl('data:image/svg+xml;base64,' + Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString('base64')).ok, false);
  // Declared type must match the actual bytes.
  assert.equal(validatePhotoDataUrl(JPEG_TINY.replace('image/jpeg', 'image/png')).ok, false);
  // Random bytes behind an image MIME are rejected.
  assert.equal(validatePhotoDataUrl('data:image/png;base64,' + Buffer.from('not an image at all').toString('base64')).ok, false);
  // Non-data-URLs and empty input are rejected.
  assert.equal(validatePhotoDataUrl('https://example.com/a.jpg').ok, false);
  assert.equal(validatePhotoDataUrl('data:image/png;base64,').ok, false);
  assert.equal(validatePhotoDataUrl(null).ok, false);
  // Oversized photos are rejected on decoded bytes, not just the base64 string.
  const big = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(MAX_PHOTO_BYTES)]).toString('base64');
  assert.equal(validatePhotoDataUrl(big).ok, false);
});

test('photo list validation enforces max count and total size', () => {
  const ok = validatePhotos([PNG_1X1, JPEG_TINY]);
  assert.equal(ok.ok, true);
  assert.equal(ok.photos.length, 2);
  assert.equal(validatePhotos(null).photos.length, 0);
  assert.equal(validatePhotos(undefined).ok, true);
  assert.equal(validatePhotos('not-an-array').ok, false);
  const tooMany = validatePhotos(Array.from({ length: MAX_PHOTOS + 1 }, () => PNG_1X1));
  assert.equal(tooMany.ok, false);
  assert.match(tooMany.error, /up to 3/);
  // Three small photos fit; a custom total cap rejects them.
  assert.equal(validatePhotos(Array.from({ length: MAX_PHOTOS }, () => PNG_1X1)).ok, true);
  const smallTotal = validatePhotos([PNG_1X1, PNG_1X1], { maxTotalBytes: 10 });
  assert.equal(smallTotal.ok, false);
  assert.match(smallTotal.error, /total too large/);
  assert.equal(MAX_PHOTOS_TOTAL_BYTES > MAX_PHOTO_BYTES, true);
  const badOne = validatePhotos([PNG_1X1, 'data:image/png;base64,AAAA']);
  assert.equal(badOne.ok, false);
});

test('server signing <-> browser WebCrypto: shipment proof verifies, tampering fails', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vm-key-'));
  const key = loadOrCreateSigningKey(path.join(tmp, 'key.json'));
  const saleId = 'sal_deadbeef01';
  const at = '2026-12-18T00:00:01.000Z';
  const data = { courier: 'DHL Express', tracking: 'JD0146000034891234', note: 'handed to courier', shippedAt: at };
  const dataHash = sha256Hex(stableStringify(data));
  const payload = shipmentPayload({ saleId, dataHash, at });
  const proof = {
    alg: key.alg, payload, signature: signPayload(key.privateKey, payload), publicKeySpkiB64: key.publicKeySpkiB64,
    dataHash, data, at,
  };
  assert.equal(await verifyShipmentProof(proof, saleId), true);
  // wrong sale binding
  assert.equal(await verifyShipmentProof(proof, 'sal_other'), false);
  // tampered tracking number, same signature
  assert.equal(await verifyShipmentProof({ ...proof, data: { ...data, tracking: 'JD0999999999999999' } }, saleId), false);
  // tampered payload
  assert.equal(await verifyShipmentProof({ ...proof, payload: payload.replace('shipment-proof', 'settlement-proof') }, saleId), false);
  // tampered signature
  assert.equal(await verifyShipmentProof({ ...proof, signature: Buffer.alloc(64).toString('base64') }, saleId), false);
  // missing proof
  assert.equal(await verifyShipmentProof(null, saleId), false);
});
