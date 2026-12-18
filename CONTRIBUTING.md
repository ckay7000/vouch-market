# Contributing

## Development setup

Requirements: Node.js 22+, npm, and for end-to-end tests two connected FNN v0.10.1 nodes on CKB Pudge testnet with
a `ChannelReady` channel (see `docs/OPERATIONS.md`). Full setup, configuration, API reference and repository
layout: [`docs/DEVELOPERS.md`](docs/DEVELOPERS.md).

```bash
npm install
npm test              # unit tests (9)
npm run build
npm run gateway       # serves the app and API on :8793
npm run e2e           # 64 browser + live-Fiber checks
npm run e2e:offline   # 14 checks: offline PWA/QR + 390px mobile overflow
```

For UI work run `npm run dev` (Vite on :5292 proxies `/api` to :8793).

## Guidelines

- Keep the protocol explicit and reviewable; avoid runtime dependencies in the gateway and frontend without good
  reason.
- Never send the buyer's secret `R` before confirmation, or let the gateway/seller settle without it; never
  resend a keysend whose outcome is unknown. Changes touching these paths must add or update tests in `tests/`,
  `scripts/e2e.mjs` and `scripts/offline-test.mjs` as applicable.
- Every hold invoice must carry `final_expiry_delta` (window + 10 min, 160 min–14 d) so the TLC outlives the
  delivery deadline; keep the delivery-window cap in sync with FNN’s 14-day bound.
- Keep `docs/TESTNET-STATUS.md`, the proof console and the README accurate when behaviour changes.
- Do not commit state files, signing keys, `.env.production`, tunnel URLs or QA screenshots.

## Pull request checklist

- [ ] `npm test` passes
- [ ] `npm run build` succeeds
- [ ] `npm run e2e` passes against a local gateway/nodes (or explain why not run)
- [ ] No secrets or private state committed
- [ ] Docs updated for behaviour, API or configuration changes
