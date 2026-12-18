import '@fontsource/fraunces/400.css';
import '@fontsource/fraunces/500.css';
import '@fontsource/fraunces/600.css';
import '@fontsource/space-grotesk/400.css';
import '@fontsource/space-grotesk/500.css';
import '@fontsource/space-grotesk/600.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import './style.css';
import './market.css';
import { renderHome } from './views/home.js';
import { renderSell } from './views/sell.js';
import { renderSale } from './views/sale.js';
import { renderProof } from './views/proof.js';
import { renderHow } from './views/how.js';
import { renderNotFound } from './views/notfound.js';

const app = document.getElementById('app');
let cleanup = null;

function navHtml(active) {
  return `
  <header class="nav">
    <a class="brand" href="#/" aria-label="Vouch home">
      <svg viewBox="0 0 64 64" width="30" height="30" aria-hidden="true"><rect width="64" height="64" rx="15" fill="#101814"/><path d="M32 9l19 7.5v13.8c0 11.6-7.8 20.6-19 25.3-11.2-4.7-19-13.7-19-25.3V16.5L32 9z" fill="#f4efe4"/><path d="M22 32.8l6.6 6.6L42.5 25" fill="none" stroke="#1f5b4f" stroke-width="4.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="45.5" cy="19.5" r="4.2" fill="#ff5a4d"/></svg>
      <span>Vouch</span>
    </a>
    <nav class="nav-links" aria-label="Primary">
      <a href="#/how" class="${active === 'how' ? 'active' : ''}">How it works</a>
      <a href="#/proof" class="${active === 'proof' ? 'active' : ''}">Live proof</a>
      <a href="#/sell" class="${active === 'sell' ? 'active' : ''}">For sellers</a>
    </nav>
    <div class="nav-right">
      <span class="net-chip"><i class="dot"></i>Pudge testnet · Fibt</span>
      <a class="btn btn-dark btn-sm" href="#/sell">Sell safely</a>
    </div>
  </header>`;
}

function footerHtml() {
  return `
  <footer class="footer">
    <div class="footer-inner">
      <div class="footer-brand">
        <strong>Vouch</strong>
        <span>The money stays locked until it&rsquo;s in your hands.</span>
      </div>
      <div class="footer-links">
        <a href="#/how">How it works</a>
        <a href="#/proof">Live proof</a>
        <a href="#/sell">Sell safely</a>
        <a href="/vouch-market-demo.mp4" target="_blank" rel="noopener">Demo film</a>
      </div>
      <p class="footer-note">Testnet demo on CKB Pudge · Fibt has no real-money value (demo rate 1 Fibt = $100 test value) · seller bond is paid via real keysend from an operator-backed testnet reserve, not yet a trustless CKB cell script · <a href="https://github.com/ckay7000/vouch-market">Source</a></p>
    </div>
  </footer>`;
}

function parseRoute() {
  const raw = (location.hash || '#/').replace(/^#/, '') || '/';
  const path = raw.split('?')[0];
  const parts = path.split('/').filter(Boolean);
  if (!parts.length) return { name: 'home' };
  if (parts[0] === 'sell') return { name: 'sell' };
  if (parts[0] === 'proof') return { name: 'proof' };
  if (parts[0] === 'how') return { name: 'how' };
  if (parts[0] === 'sale' && parts[1]) return { name: 'sale', id: decodeURIComponent(parts[1]), role: parts[2] === 'seller' ? 'seller' : 'buyer' };
  return { name: 'notfound' };
}

async function render() {
  if (cleanup) { try { cleanup(); } catch { /* ignore */ } cleanup = null; }
  const route = parseRoute();
  let active = '';
  if (route.name === 'how') active = 'how';
  if (route.name === 'proof') active = 'proof';
  if (route.name === 'sell' || route.name === 'sale') active = 'sell';
  app.innerHTML = `${navHtml(active)}<main id="view" class="view"></main>${footerHtml()}`;
  const root = document.getElementById('view');
  try {
    switch (route.name) {
      case 'home': await renderHome(root); break;
      case 'sell': await renderSell(root); break;
      case 'sale': cleanup = await renderSale(root, route.id, route.role); break;
      case 'proof': await renderProof(root); break;
      case 'how': await renderHow(root); break;
      default: renderNotFound(root);
    }
  } catch (err) {
    console.error(err);
    root.innerHTML = `<section class="wrap section"><div class="error-box"><h2>Something went wrong</h2><p>${String(err?.message || err)}</p><a class="btn btn-dark" href="#/">Back to home</a></div></section>`;
  }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', render);
render();

// Service worker keeps the app shell available if the signal drops at a meet.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(location.hostname))) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => { /* best effort */ });
  });
}
