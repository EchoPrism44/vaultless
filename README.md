# Vaultless

**Self-hosted, non-custodial crypto checkout for EVM L2s.** Take USDC on Base,
Arbitrum, Optimism or Polygon — straight into a wallet you hold the keys to.

BTCPay Server solved this for Bitcoin. This is the equivalent for EVM chains: you
run it, you hold the seed, and no processor sits between you and your money. No
account, no KYC on the operator, no per-transaction cut, no one who can freeze
your funds.

Each invoice gets its own deposit address derived from a single seed phrase; a
chain watcher detects the payment, counts block confirmations, and fires
HMAC-signed webhooks at your backend. Ships with a hosted checkout page, an
embeddable widget, an operator dashboard, and a demo storefront.

```
Browser ──► Demo store ──► POST /api/demo/checkout ─┐
                                                    ▼
Merchant ──► POST /api/invoices (Bearer key) ──► invoice + unique address
                                                    │
Customer ──► /checkout/:id  (QR · address · timer) ◄┘
                                                    │ polls
            Watcher ──► JSON-RPC ──► confirmations ─┤
                                                    ▼
            Webhooks ──► invoice.confirming / invoice.paid / invoice.expired
```

## Quick start

```bash
npm install
npm run setup     # generates .env with a fresh wallet + API key
npm start         # http://localhost:3000
```

Defaults target the **Sepolia testnet** via a public RPC, so you can test a
real end-to-end payment with faucet ETH and zero accounts or API keys.
Open http://localhost:3000, create a payment, and send test ETH to the
address shown — you'll watch the confirmation tiles fill in.

Requires **Node 22.5+** (it uses the built-in `node:sqlite`, so there's no native
database dependency to compile). Four runtime dependencies total.

## Choosing a chain

Set `CHAIN` to a preset and the RPC, chain id, native symbol and canonical
stablecoin addresses are all filled in for you:

```bash
CHAIN=base        # or arbitrum, optimism, polygon, ethereum, sepolia
```

Any explicit env var (`RPC_URL`, `CHAIN_ID`, `CHAIN_NAME`, `NATIVE_SYMBOL`,
`TOKENS`) still overrides the preset. See [`src/chains.js`](src/chains.js) —
and verify the token contract addresses against the issuer before taking real
money.

## Stablecoins and ERC-20s

`TOKENS` is a comma-separated list of `SYMBOL:ADDRESS:DECIMALS`:

```bash
TOKENS=USDC:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913:6
```

Then create invoices with `currency` set to that symbol. The QR encodes an
EIP-681 `transfer` URI so wallets pre-fill the token send. Using a `CHAIN`
preset gives you the chain's canonical USDC (and USDT where it applies) without
setting `TOKENS` at all.

To bill in dollars without carrying price risk, point `USD_SETTLEMENT_SYMBOL` at
a USD-pegged token:

```bash
USD_SETTLEMENT_SYMBOL=USDC
```

`currency: "USD"` invoices then settle **1:1 in USDC** rather than converting to
a volatile native coin — a $49.99 invoice asks for 49.99 USDC. Without it, USD
invoices convert at CoinGecko spot price at creation time.

## Integrating into a store

See [`integration/`](integration/README.md) for a zero-dependency merchant
client (`createInvoice` + signed-webhook verification), a runnable example
store, and a deployment checklist. Three ways in, pick one:

- **Hosted checkout** — create an invoice server-side, redirect to `checkout_url`. No frontend work.
- **Embeddable widget** — [`public/embed.js`](public/embed.js) opens the checkout in a modal on your own page.
- **API + webhook** — one `POST`, one signed callback. Everything else is yours.

## API

All merchant endpoints require `Authorization: Bearer <API_KEY>`.

### Create an invoice

```
POST /api/invoices
{
  "amount": "49.99",
  "currency": "USD",            // "USD", native symbol ("ETH"), or token symbol
  "description": "Pro plan",
  "merchant_ref": "order_8731"  // your own order id, echoed in webhooks
}
```

Returns `201` with the invoice, including `checkout_url` — redirect your
customer there.

### Read an invoice

```
GET /api/invoices               (authed, list — powers the dashboard)
GET /api/invoices/:id           (authed, for your backend)
GET /api/invoices/:id/public    (unauthenticated, polled by checkout page)
GET /api/invoices/:id/qr        (PNG QR of the EIP-681 payment URI)
GET /healthz                    (200 while the watcher is polling, 503 if stalled)
```

### Invoice lifecycle

```
pending ──payment seen──► confirming ──N blocks──► paid
   └──────TTL passes with no payment──────────────► expired
```

Partial payments are tracked (`paid_raw`) and surfaced on the checkout page
with the remaining amount; expiry is suspended once a covering payment is
detected.

## Webhooks

Set `WEBHOOK_URL` and `WEBHOOK_SECRET`. On each status change the gateway
POSTs JSON with headers `X-Gateway-Event` and `X-Gateway-Signature`
(HMAC-SHA256 of the raw body using your secret), retrying up to 5 times with
backoff. Verify against the **raw bytes**, before any JSON parsing:

```js
const crypto = require("crypto");
function verify(rawBody, signature, secret) {
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
}
```

For local testing, point `WEBHOOK_URL` at
`http://localhost:3000/api/dev/webhook-echo` and watch the server log.

## How payment detection works

The watcher polls the RPC and compares the deposit address balance against
the invoice amount. When the balance first covers it, a binary search over
recent blocks pins down the block where it landed, and confirmations are
counted from there — so counts stay correct even if the gateway was offline
when the payment arrived. If that block later disappears in a reorg, the
invoice reverts from `confirming` back to `pending`.

No event subscriptions, no third-party indexer, no webhooks from a
node provider — it works against any plain JSON-RPC endpoint, which is what
makes it genuinely self-hostable.

## Security notes — read before mainnet

- **Run watch-only in production.** `npm run setup` writes both `MNEMONIC` and
  `XPUB` (the public extended key) to `.env`. Back the phrase up offline, then
  delete the `MNEMONIC` line, leaving only `XPUB`: the gateway derives the same
  per-invoice addresses but holds no seed and physically cannot sign. The
  non-custodial guarantee is then architectural rather than a promise — a
  compromised server leaks addresses, not funds.
- The gateway holds **no private keys in hot paths**: it derives addresses
  from the xpub (or mnemonic) but never signs transactions. Funds accumulate on
  the derived addresses. Collect them with the offline sweep tool, which is the
  only place the mnemonic signs (so run it in a secure environment, not on the
  server):

  ```bash
  npm run sweep -- --to 0xYourWallet                      # dry run, no signing
  npm run sweep -- --to 0xYourWallet --gas-index 0 --execute
  ```

  Because each invoice gets a fresh address, stablecoin payments land on
  addresses with no native coin for gas; `--gas-index <n>` points at a derived
  address you keep topped up so the tool can forward gas before transferring
  tokens. You can also sweep manually from any BIP-39 wallet using your phrase
  (path `m/44'/60'/0'/0/{index}`).
- Back up the mnemonic offline. Anyone with it controls received funds.
- Put the gateway behind HTTPS in production and set `DEMO_STORE=false` and
  `DEV_ROUTES=false` to disable the unauthenticated demo and dev endpoints.
- **Monitor each deployment.** `GET /healthz` returns `200` while the chain
  watcher is polling and `503` if it has stalled (RPC down, bad endpoint) —
  point an uptime monitor at it. A stalled watcher silently stops confirming
  payments. Use a reliable paid RPC (`RPC_URL`) in production rather than a
  public node.
- Confirmation thresholds are chain-specific: 3 is fine for testing; pick a
  number appropriate to your chain and order values for mainnet. A deep reorg
  *after* an invoice reaches `paid` is not currently reverted.
- **This is v0.1 and has had no external security review.** It has been tested
  end-to-end on Sepolia, not audited. Read the code before it touches real money.
- Operating a payment service **on behalf of third parties** may make you a
  regulated money transmitter in many jurisdictions. Running it for your own
  business is a different question from running it for someone else's — get
  legal advice before the latter.

## Project layout

```
src/server.js     Express app: API, QR, checkout, demo endpoints
src/watcher.js    chain polling + confirmation tracking + reorg revert
src/wallet.js     HD address derivation (BIP-44), mnemonic or xpub
src/db.js         SQLite schema + queries
src/webhooks.js   signed delivery with retries
src/rates.js      USD spot pricing (CoinGecko, 60s cache)
src/chains.js     chain presets
src/sweep.js      offline fund collection CLI
src/setup.js      one-time .env generator
public/           checkout page, embeddable widget, dashboard, demo store
integration/      merchant client + runnable example store
```

## Tests

```bash
npm test
```

## License

MIT — see [LICENSE](LICENSE).

## Commercial support

Need this set up on your store? I do paid self-hosted installs and ongoing
maintenance — you keep the keys, I do the work.
→ [vaultless4@gmail.com](mailto:vaultless4@gmail.com)
