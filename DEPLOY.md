# Deploying Vaultless

The gateway is a single Node process with a SQLite file. Anywhere that runs
Node 22.5+ and gives you a persistent disk will do.

Whatever you pick, read the [security notes](README.md#security-notes--read-before-mainnet)
first — in particular, run **watch-only** (`XPUB` set, `MNEMONIC` deleted) for
anything holding real money.

## Local

```bash
npm install
npm run setup
npm start          # http://localhost:3000
```

Good for development and for testing a full payment on Sepolia with faucet ETH.

## Docker

A `Dockerfile` is included (`node:22-slim`, production deps only, exposes 3000):

```bash
docker build -t vaultless .
docker run -p 3000:3000 --env-file .env -v vaultless-data:/app vaultless
```

Mount a volume for `gateway.db` — without it, invoices are lost on every
container restart.

## Render

`render.yaml` is a Render Blueprint, so this is mostly clicks:

1. Push the repo to GitHub.
2. **render.com** → New → **Blueprint** → connect the repo.
3. Render reads `render.yaml` and prompts for the secrets it declares
   `sync: false` (`MNEMONIC`, `API_KEY`, `WEBHOOK_SECRET`). Generate them with
   `npm run setup`.
4. Deploy. `healthCheckPath` is already pointed at `/healthz`.

> **Free tier has no persistent disk** — `gateway.db` is wiped on every restart,
> which loses invoice history. Fine for a testnet demo, not for real payments.
> Use a paid plan with a disk, or a VPS.

## VPS

The most control, and the usual choice for real money:

1. Install Node 22.5+, clone the repo, `npm ci --omit=dev`.
2. Create `.env` (`npm run setup`, then move the `MNEMONIC` offline and leave
   `XPUB`).
3. Run under systemd or PM2 so it restarts on boot.
4. Put nginx or Caddy in front for TLS. Set `TRUST_PROXY=1` so rate limiting
   keys on the real client IP rather than the proxy's.
5. Set `BASE_URL` to your public HTTPS origin — checkout links are built from it.
6. Back up `gateway.db`.

## Production checklist

- [ ] `MNEMONIC` removed from `.env`, `XPUB` present (watch-only)
- [ ] Seed phrase backed up offline, tested by restoring it
- [ ] `DEMO_STORE=false` and `DEV_ROUTES=false`
- [ ] `API_KEY` and `WEBHOOK_SECRET` are freshly generated, not the defaults
- [ ] HTTPS terminated in front, `BASE_URL` set to the public origin
- [ ] `TRUST_PROXY=1` if behind a reverse proxy
- [ ] Paid `RPC_URL` rather than a public node
- [ ] Uptime monitor pointed at `/healthz`
- [ ] `CONFIRMATIONS` set appropriately for the chain and order values
- [ ] Token contract addresses verified against the issuer
- [ ] `gateway.db` on persistent storage, and backed up
