# Integration kit

Everything needed to plug the gateway into a store, and to stand up a fresh
deployment. Two audiences:

- **Developers wiring the gateway into an application** — read [Integrating](#integrating).
- **Whoever operates the deployment** — read [Standing up a deployment](#standing-up-a-deployment).

---

## Integrating

The merchant's backend touches the gateway in exactly two places.

### 1. Create an invoice, redirect to checkout

```js
import { createClient } from "./gateway-client.js";

const gateway = createClient({
  baseUrl: process.env.GATEWAY_URL,        // e.g. https://pay.yourstore.com
  apiKey: process.env.GATEWAY_API_KEY,     // the gateway's API_KEY (server-side only!)
});

const invoice = await gateway.createInvoice({
  amount: "49.99",
  currency: "USD",                          // "USD" settles in your stablecoin 1:1
  description: "Pro plan",
  merchant_ref: order.id,                   // your order id, echoed back in webhooks
});
// send the customer to invoice.checkout_url
```

The API key never goes to the browser — invoices are always created from your
server.

### 2. Verify the webhook, fulfil the order

The gateway POSTs a signed JSON body on every status change. **Verify the
signature against the raw bytes** before trusting it:

```js
import { verifyWebhook } from "./gateway-client.js";

app.post("/webhook", express.raw({ type: "*/*" }), (req, res) => {
  if (!verifyWebhook(req.body, req.headers["x-gateway-signature"], process.env.WEBHOOK_SECRET)) {
    return res.status(401).end();
  }
  const { event, invoice } = JSON.parse(req.body.toString("utf8"));
  if (event === "invoice.paid") fulfil(invoice.merchant_ref);  // ship / unlock / receipt
  res.json({ ok: true });
});
```

Events: `invoice.confirming`, `invoice.paid`, `invoice.expired`. Always fulfil
on `invoice.paid`. Treat webhooks as idempotent — the same event may arrive more
than once.

### Optional: embedded checkout (no redirect)

To keep customers on the merchant's own page, open the checkout in a modal
instead of redirecting. Add one script tag and call `open()` with the
`checkout_url` your server returned:

```html
<script src="https://pay.example.com/embed.js"></script>
<script>
  // after POSTing to your /buy route and getting back { checkout_url }:
  CryptoGatewayCheckout.open({
    checkoutUrl,
    onPaid:    () => location.assign("/thank-you"),
    onExpired: () => alert("Invoice expired — try again"),
  });
</script>
```

The checkout runs in a sandboxed iframe and posts status updates to your page;
the widget only trusts messages from the gateway's origin.

### Run the example end to end

`example-merchant.js` is a complete, runnable version of the above.

```bash
# terminal 1 — the gateway
WEBHOOK_URL=http://localhost:4000/webhook npm start

# terminal 2 — the merchant store
GATEWAY_URL=http://localhost:3000 \
GATEWAY_API_KEY=<gateway API_KEY> \
WEBHOOK_SECRET=<gateway WEBHOOK_SECRET> \
node integration/example-merchant.js
```

Open http://localhost:4000, click **Pay with crypto**, pay the testnet invoice,
and watch the merchant log verify the `invoice.paid` webhook.

---

## Standing up a deployment

One instance per merchant, each with its **own** seed. Never point several
merchants at one deployment — that pools other people's funds under a single
key, which is both a security problem and, in most jurisdictions, money
transmission. Checklist (~1 hour):

1. **Deploy the code** — ideally on infrastructure the merchant owns. Keep it
   behind HTTPS. See [DEPLOY.md](../DEPLOY.md).
2. **Generate keys:** `npm run setup`. This writes `.env` with a fresh seed,
   API key, webhook secret, and the watch-only `XPUB`.
3. **Key ceremony (this is the important one):** the *merchant* records the
   recovery phrase offline. Then **delete the `MNEMONIC` line from `.env`**,
   leaving only `XPUB`. The server now runs watch-only: it derives the same
   addresses but physically cannot sign, so no one operating the server — not
   even you — can move the money. If you are setting this up on someone else's
   behalf, keep no copy of the seed.
4. **Pick the chain:** set `CHAIN=base` (or `arbitrum`, `polygon`, `ethereum`,
   `optimism`, `sepolia`). Set a **paid** `RPC_URL` for production. Confirm the
   preset's stablecoin address against the issuer before taking real funds.
5. **Stablecoin settlement:** set `USD_SETTLEMENT_SYMBOL=USDC` so USD invoices
   settle 1:1 with no FX risk.
6. **Webhooks:** set `WEBHOOK_URL` to the store's endpoint; the developer needs
   the `WEBHOOK_SECRET`, `gateway-client.js`, and the snippets above.
7. **Harden:** `DEMO_STORE=false`, `DEV_ROUTES=false`, set `TRUST_PROXY=1` if
   behind a reverse proxy, choose `CONFIRMATIONS` for the chain.
8. **Monitor:** point an uptime check at `GET /healthz` (200 healthy / 503
   stalled). Invoices are visible at `/dashboard.html` — an operator page that
   authenticates with the API key, so serve it over HTTPS and treat access to it
   as access to the merchant's order history.
9. **Sweeping:** funds accumulate on per-invoice addresses. Move them with
   `npm run sweep` (see the main README) — run it on a secure machine that has
   the seed, never on the server.

> If you run this **for someone else** as a service, the watch-only architecture
> is what keeps you a software integrator rather than a custodian — but it is not
> a legal opinion. Get one before your first paying client.
