// Deployed builds talk to the gateway through VITE_API_URL; local runs (gateway
// serving dist/ on :8793 or Vite dev server on :5292) always use same-origin
// /api so testing locally can never touch the deployed gateway.
const ENV_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const isLocalHost = typeof location !== 'undefined'
  && /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(location.host);
const BASE = isLocalHost ? '' : ENV_BASE;

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function api(path, options = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers: { 'content-type': 'application/json', ...(options.headers || {}) },
    body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body,
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  if (!res.ok) {
    throw new ApiError(data?.message || data?.error || `Request failed (${res.status})`, res.status, data);
  }
  return data;
}

export function apiBase() { return BASE; }
