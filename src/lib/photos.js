/** Browser-side photo compression for listings and dispute evidence. */

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('Could not read that file'));
    r.readAsDataURL(file);
  });
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not decode that image'));
    img.src = src;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => {
    if (canvas.toBlob) canvas.toBlob((b) => resolve(b), type, quality);
    else resolve(null);
  });
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result || ''));
    r.onerror = () => reject(new Error('Could not read compressed image'));
    r.readAsDataURL(blob);
  });
}

/**
 * Resize + re-encode a photo as a JPEG data URL under `maxBytes`, so the gateway
 * and localStorage stay small. Throws a user-readable Error on failure.
 */
export async function preparePhoto(file, { maxDim = 1100, maxBytes = 180 * 1024, quality = 0.82 } = {}) {
  if (!file) throw new Error('No photo selected');
  const nameOk = /\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name || '');
  const typeOk = /^image\/(jpeg|png|webp|gif|bmp)$/i.test(file.type || '');
  if (!nameOk && !typeOk) throw new Error('Choose a JPEG, PNG or WebP image');
  if (file.size > 15 * 1024 * 1024) throw new Error('Photo is too large (max 15 MB)');
  const src = await fileToDataUrl(file);
  let img;
  try { img = await loadImage(src); } catch { throw new Error('Could not read that image file — try JPEG or PNG'); }
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!iw || !ih) throw new Error('That image has no dimensions');
  let scale = Math.min(1, maxDim / Math.max(iw, ih));
  let q = quality;
  let blob = null;
  for (let attempt = 0; attempt < 9; attempt++) {
    const w = Math.max(1, Math.round(iw * scale));
    const h = Math.max(1, Math.round(ih * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser cannot process photos');
    ctx.fillStyle = '#f6f2e8';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    blob = await canvasToBlob(canvas, 'image/jpeg', q);
    if (blob && blob.size <= maxBytes) break;
    if (q > 0.55) q -= 0.1;
    else scale *= 0.82;
  }
  if (!blob || blob.size > maxBytes) throw new Error('Photo is too detailed to compress — try a smaller image');
  return blobToDataUrl(blob);
}

export async function preparePhotos(files, { existing = 0, max = 3, ...opts } = {}) {
  const room = Math.max(0, max - existing);
  const list = [...(files || [])].slice(0, room);
  const out = [];
  for (const file of list) {
    try { out.push(await preparePhoto(file, opts)); }
    catch (err) { out.push({ error: err.message || 'Could not read photo' }); }
  }
  return out;
}

/* ---------- default category artwork (used when a seller adds no photo) ---------- */

const ART = {
  Electronics: { a: '#071b17', b: '#1f5b4f', accent: '#c9f06b', icon: 'device' },
  Fashion: { a: '#26101f', b: '#962fbf', accent: '#feda75', icon: 'shirt' },
  Furniture: { a: '#221910', b: '#8a5a22', accent: '#f5d08a', icon: 'sofa' },
  Tickets: { a: '#101528', b: '#4f5bd5', accent: '#feda75', icon: 'ticket' },
  Collectibles: { a: '#24170f', b: '#b56a1f', accent: '#ffe3a6', icon: 'star' },
  Other: { a: '#101814', b: '#1f5b4f', accent: '#e7dcc6', icon: 'tag' },
};

function iconSvg(kind, accent) {
  switch (kind) {
    case 'device': return `<g fill="none" stroke="${accent}" stroke-width="14" stroke-linecap="round" stroke-linejoin="round">
      <rect x="-70" y="-112" width="140" height="224" rx="28" fill="${accent}" fill-opacity="0.14"/>
      <path d="M-26 -76h52"/>
      <circle cx="0" cy="82" r="9" fill="${accent}" fill-opacity="0.75"/>
      <path d="M94 -48a94 94 0 0 1 0 96M134 -78a138 138 0 0 1 0 156" stroke-width="12" stroke-opacity="0.65"/>
    </g>`;
    case 'shirt': return `<g fill="none" stroke="${accent}" stroke-width="14" stroke-linecap="round" stroke-linejoin="round">
      <path d="M-78 -104 0 -68 78 -104 156 -52 112 12 70 -10 70 114 -70 114 -70 -10 -112 12 -156 -52Z" fill="${accent}" fill-opacity="0.12"/>
    </g>`;
    case 'sofa': return `<g fill="none" stroke="${accent}" stroke-width="14" stroke-linecap="round" stroke-linejoin="round">
      <rect x="-158" y="-52" width="316" height="112" rx="34" fill="${accent}" fill-opacity="0.12"/>
      <path d="M-132 -52V-82a28 28 0 0 1 28-28h208a28 28 0 0 1 28 28v30M-118 60v38M118 60v38"/>
      <path d="M-158 -12h316" stroke-opacity="0.65"/>
    </g>`;
    case 'ticket': return `<g fill="none" stroke="${accent}" stroke-width="14" stroke-linecap="round" stroke-linejoin="round">
      <path d="M-172 -78h344v62a38 38 0 0 0 0 76v62h-344v-62a38 38 0 0 0 0-76Z" fill="${accent}" fill-opacity="0.12"/>
      <path d="M38 -58v162" stroke-dasharray="16 18"/>
      <path d="M-118 -34h96M-118 8h96M-118 50h68"/>
    </g>`;
    case 'star': return `<g fill="none" stroke="${accent}" stroke-width="14" stroke-linejoin="round">
      <rect x="-164" y="-104" width="328" height="208" rx="30" fill="${accent}" fill-opacity="0.12"/>
      <path d="m0 -62 19 39 43 6-31 30 7 43L0 35l-38 21 7-43-31-30 43-6Z" fill="${accent}" fill-opacity="0.45"/>
    </g>`;
    default: return `<g fill="none" stroke="${accent}" stroke-width="14" stroke-linejoin="round">
      <path d="M-150 -20 0 -110 150 -20 118 106 -118 106Z" fill="${accent}" fill-opacity="0.12"/>
      <circle cx="62" cy="-34" r="20" fill="${accent}" fill-opacity="0.6"/>
      <path d="M-72 24h120M-72 60h78"/>
    </g>`;
  }
}

export function categoryArt(category) {
  const cat = Object.prototype.hasOwnProperty.call(ART, category) ? category : 'Other';
  const { a, b, accent, icon } = ART[cat];
  const label = cat === 'Other' ? 'PROTECTED SALE' : cat.toUpperCase();
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 750" role="img" aria-label="${cat} category illustration">
    <defs>
      <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/>
      </linearGradient>
      <radialGradient id="r" cx="72%" cy="30%" r="70%">
        <stop offset="0" stop-color="${accent}" stop-opacity="0.26"/><stop offset="0.6" stop-color="${accent}" stop-opacity="0.04"/><stop offset="1" stop-color="${a}" stop-opacity="0"/>
      </radialGradient>
      <pattern id="p" width="64" height="64" patternUnits="userSpaceOnUse">
        <path d="M64 0H0v64" fill="none" stroke="#ffffff" stroke-opacity="0.055" stroke-width="1"/>
      </pattern>
    </defs>
    <rect width="1200" height="750" fill="url(#g)"/>
    <rect width="1200" height="750" fill="url(#r)"/>
    <rect width="1200" height="750" fill="url(#p)"/>
    <circle cx="990" cy="150" r="260" fill="${accent}" fill-opacity="0.08"/>
    <circle cx="1040" cy="600" r="190" fill="#ffffff" fill-opacity="0.035"/>
    <g transform="translate(600 338)">${iconSvg(icon, accent)}</g>
    <text x="74" y="660" fill="#f6f2e8" font-family="Georgia, 'Times New Roman', serif" font-size="52" letter-spacing="1">${label}</text>
    <text x="76" y="704" fill="${accent}" font-family="Arial, Helvetica, sans-serif" font-size="20" font-weight="700" letter-spacing="5">VOUCH · PROTECTED SALE</text>
  </svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

export function coverPhoto(sale) {
  if (Array.isArray(sale?.photos) && typeof sale.photos[0] === 'string') return sale.photos[0];
  if (typeof sale?.coverPhoto === 'string') return sale.coverPhoto;
  return categoryArt(sale?.category || 'Other');
}
