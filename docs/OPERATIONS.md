# Operations

## Live topology

| Component | Location | Notes |
|---|---|---|
| Frontend | Vercel project `vouch-market` → https://vouch-market-rho.vercel.app | Built with `VITE_API_URL` = gateway tunnel origin |
| Gateway | VPS port `8793` (`/root/vouch-market-data/start-gateway.sh`) | Serves `/api` and `dist/`; one-second deadline scheduler |
| Public ingress | Cloudflare quick tunnel → `http://127.0.0.1:8793` | URL in `/root/vouch-market-data/tunnel-url.txt` |
| Seller FNN | `/root/fiber-test/node2` — RPC `:8237`, P2P `:8238` | Payee / invoice issuer |
| Demo payer FNN | `/root/fiber-test/node1` — RPC `:8227`, P2P `:8228` | Payer / labelled testnet demo wallet + bond recipient |
| Channel | `0x430f748e477bc5ce3f00d634ada15201007d37ebfdfd8ef942253543e6eef12f` | Public `ChannelReady` on Pudge testnet |

Runtime paths (outside the repository):

- `/root/vouch-market-data/state.json` — sales, evidence, timings (mode `0600`)
- `/root/vouch-market-data/signing-key.json` — gateway ECDSA P-256 key (mode `0600`, created on first start)
- `/root/vouch-market-data/gateway.log`, `cloudflared.log`, `tunnel-url.txt`
- `/root/vouch-market-data/start-gateway.sh` — launcher with environment variables
- `/root/vouch-market/.env.production` — local-only `VITE_API_URL` for builds (gitignored)

## Start and health checks

```bash
# FNN nodes (if not running)
cd /root/fiber-test/node1 && nohup ./fnn -c config.yml -d >> node.log 2>&1 &
cd /root/fiber-test/node2 && nohup ./fnn -c config.yml -d >> node.log 2>&1 &

# Gateway
nohup /root/vouch-market-data/start-gateway.sh > /root/vouch-market-data/gateway.log 2>&1 &
echo $! > /root/vouch-market-data/gateway.pid

# Tunnel
nohup cloudflared tunnel --no-autoupdate --url http://127.0.0.1:8793 \
  > /root/vouch-market-data/cloudflared.log 2>&1 &
grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' /root/vouch-market-data/cloudflared.log | head -1 \
  > /root/vouch-market-data/tunnel-url.txt
```

Health checks:

```bash
curl -s http://127.0.0.1:8793/api/health | jq '{ok, network, fnnVersion, channel: .channel.payee.state}'
curl -s "$(cat /root/vouch-market-data/tunnel-url.txt)/api/proof" | jq '{stats, timings: .timings.settleRpcMs}'
curl -s -o /dev/null -w '%{http_code}\n' https://vouch-market-rho.vercel.app/
```

Only one gateway process may write to `state.json`. If the gateway is restarted, the scheduler reconciles held
sales via persisted payment hashes; sales whose hold TLC expired at protocol level while the service was offline
are detected from the failed payer payment and settled to `failed / ghost_delivery` with the bond keysent.

## Tunnel URL rotation

Cloudflare quick tunnels get a new hostname on restart. If that happens:

1. Update `/root/vouch-market-data/tunnel-url.txt`.
2. Update `/root/vouch-market/.env.production` (`VITE_API_URL=<new-url>`), rebuild and redeploy:
   `cd /root/vouch-market && npm run build && vercel --prod --yes --token "$VERCEL_TOKEN"`.
3. The Vercel project alias `vouch-market-rho.vercel.app` follows the latest production deployment; confirm with
   `vercel alias ls --token "$VERCEL_TOKEN" | grep vouch-market`.
4. Update the hard-coded links in `index.html` (`og:url`, `og:image`, twitter tags), `src/views/home.js` (phone
   mock URL) and `README.md` if the Vercel alias ever changes.

## Deploying

```bash
cd /root/vouch-market
npm test && npm run build
vercel --prod --yes --token "$VERCEL_TOKEN"
```

Vercel deployment protection (SSO) must be off for public visitor access:

```bash
curl -s -X PATCH "https://api.vercel.com/v9/projects/vouch-market?teamId=<vercel-team-id>" \
  -H "Authorization: Bearer $VERCEL_TOKEN" -H 'content-type: application/json' \
  -d '{"ssoProtection":null}'
```

## State, backups and manual cleanup

- Back up `state.json` and `signing-key.json`. Keep the signing key — rotating it invalidates verification of
  older shipment proofs.
- To reseed the showcase: stop the gateway, archive `state.json`, start with a fresh state file, then run
  `BASE_URL=http://127.0.0.1:8793 node scripts/seed.mjs` (takes ~40 seconds because of the 20-second ghost sale).
- FNN has no `list_invoices`. If state is lost while a hold is `Received`, cancel the orphan invoice directly on
  the payee node to free the payer's capacity:

```bash
curl -s -X POST -H 'Content-Type: application/json' \
  -d '{"id":1,"jsonrpc":"2.0","method":"cancel_invoice","params":[{"payment_hash":"0x…"}]}' \
  http://127.0.0.1:8237
```

## Channel liquidity

- The proof console shows both nodes' local/remote balances and offered/received TLC balances.
- The payer node needs outbound liquidity to pay holds; the payee node needs outbound liquidity above the sum of
  active bonds to pay keysend penalties.
- If peers drop, `send_payment` fails with `max outbound liquidity 0`; the gateway reconnects peers via
  `connect_peer` at boot and every 60 s. Manual reconnect:

```bash
curl -s -X POST -H 'Content-Type: application/json' \
  -d '{"id":1,"jsonrpc":"2.0","method":"connect_peer","params":[{"pubkey":"<peer pubkey>","address":"/ip4/127.0.0.1/tcp/8238"}]}' \
  http://127.0.0.1:8227
```

## Verification and evidence

```bash
cd /root/vouch-market
npm test                         # 9 unit tests
node scripts/offline-test.mjs    # 14 checks: service worker/offline QR + 390px overflow (needs scratch :8794)
node scripts/screenshots.mjs     # refreshes docs/screenshots + docs/evidence/live-proof-evidence.json
```

For a non-destructive e2e run against the production showcase state, start a scratch gateway on another port
with its own directory and run `BASE_URL=http://127.0.0.1:8794 npm run e2e`:

```bash
mkdir -p /root/vouch-market-data/e2e-dir
PORT=8794 VOUCH_DATA_PATH=/root/vouch-market-data/e2e-dir/state.json node server/gateway.mjs &
BASE_URL=http://127.0.0.1:8794 npm run e2e
BASE_URL=http://127.0.0.1:8794 npm run e2e:offline
```

## Logs

- Gateway: `/root/vouch-market-data/gateway.log`
- FNN: `/root/fiber-test/node1/node.log`, `/root/fiber-test/node2/node.log`
- Tunnel: `/root/vouch-market-data/cloudflared.log`
- Per-sale RPC evidence and timings: `state.json`, `/#/proof` and `/api/proof`.
