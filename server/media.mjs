/**
 * Photo validation for listing and dispute evidence uploads.
 *
 * Photos arrive as base64 data URLs, compressed in the browser before upload.
 * The gateway never trusts the declared MIME type: it decodes the bytes and
 * checks the JPEG / PNG / WebP magic header so an arbitrary file (or SVG) cannot
 * be stored as an image.
 */
export const MAX_PHOTOS = 3;
export const MAX_PHOTO_BYTES = 300 * 1024;
export const MAX_PHOTOS_TOTAL_BYTES = 800 * 1024;

function sniffImage(bytes) {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8
    && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
    && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) return 'image/png';
  if (bytes.length >= 12
    && bytes.subarray(0, 4).toString('ascii') === 'RIFF'
    && bytes.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

export function validatePhotoDataUrl(value, { maxBytes = MAX_PHOTO_BYTES } = {}) {
  if (typeof value !== 'string') return { ok: false, error: 'photo must be a data URL string' };
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value);
  if (!m) return { ok: false, error: 'photo must be a JPEG, PNG or WebP data URL' };
  const base64 = m[2];
  if (base64.length > Math.ceil(maxBytes / 3) * 4 + 4) return { ok: false, error: `photo is too large (max ${Math.round(maxBytes / 1024)} KB)` };
  let bytes;
  try { bytes = Buffer.from(base64, 'base64'); } catch { return { ok: false, error: 'photo is not valid base64' }; }
  if (!bytes.length) return { ok: false, error: 'photo is empty' };
  if (bytes.length > maxBytes) return { ok: false, error: `photo is too large (max ${Math.round(maxBytes / 1024)} KB)` };
  const sniffed = sniffImage(bytes);
  if (!sniffed) return { ok: false, error: 'photo content is not a valid JPEG, PNG or WebP image' };
  if (sniffed !== m[1]) return { ok: false, error: 'photo type does not match its data URL' };
  return { ok: true, bytes: bytes.length, mime: sniffed };
}

export function validatePhotos(value, {
  max = MAX_PHOTOS,
  maxBytes = MAX_PHOTO_BYTES,
  maxTotalBytes = MAX_PHOTOS_TOTAL_BYTES,
} = {}) {
  if (value == null) return { ok: true, photos: [], totalBytes: 0 };
  if (!Array.isArray(value)) return { ok: false, error: 'photos must be an array' };
  if (value.length > max) return { ok: false, error: `up to ${max} photos allowed` };
  let totalBytes = 0;
  const photos = [];
  for (const item of value) {
    const checked = validatePhotoDataUrl(item, { maxBytes });
    if (!checked.ok) return checked;
    totalBytes += checked.bytes;
    if (totalBytes > maxTotalBytes) return { ok: false, error: `photos total too large (max ${Math.round(maxTotalBytes / 1024)} KB)` };
    photos.push(item);
  }
  return { ok: true, photos, totalBytes };
}
