// A minimal but complete example of integrating the gateway into a merchant
// backend. This is the template an agency copies per client and adapts to their
// stack. Run it alongside the gateway:
//
//   GATEWAY_URL=http://localhost:3000 \
//   GATEWAY_API_KEY=<the gateway's API_KEY> \
//   WEBHOOK_SECRET=<the gateway's WEBHOOK_SECRET> \
//   node integration/example-merchant.js
//
// Then point the gateway's WEBHOOK_URL at http://localhost:4000/webhook.
//
// Flow: customer clicks Buy → we create an invoice → redirect to checkout →
// gateway confirms payment on-chain → gateway POSTs us a signed webhook → we
// verify it and mark the order paid.
import express from "express";
import { createClient, verifyWebhook } from "./gateway-client.js";

const PORT = Number(process.env.MERCHANT_PORT || 4000);
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || "change-me-too";
const gateway = createClient({
  baseUrl: process.env.GATEWAY_URL || "http://localhost:3000",
  apiKey: process.env.GATEWAY_API_KEY || "",
});

// Stand-in for your real orders table.
const orders = new Map();

const app = express();

// Storefront: one product, one Buy button.
app.get("/", (_req, res) => {
  res.type("html").send(`
    <h1>Demo Store</h1>
    <p>Pro plan — $49.99</p>
    <form method="POST" action="/buy"><button>Pay with crypto</button></form>
  `);
});

// Create the order + invoice, then send the customer to the hosted checkout.
app.post("/buy", express.urlencoded({ extended: false }), async (req, res) => {
  try {
    const orderId = `order_${Date.now()}`;
    orders.set(orderId, { status: "awaiting_payment", amount: "49.99" });
    const invoice = await gateway.createInvoice({
      amount: "49.99",
      currency: "USD",
      description: "Pro plan",
      merchant_ref: orderId,
    });
    console.log(`[merchant] created ${orderId} → invoice ${invoice.id}`);
    res.redirect(invoice.checkout_url);
  } catch (err) {
    console.error("[merchant] createInvoice failed:", err.message);
    res.status(502).send("Could not start checkout. Try again.");
  }
});

// Webhook receiver. express.raw gives us the exact bytes the gateway signed.
app.post("/webhook", express.raw({ type: "*/*" }), (req, res) => {
  const signature = req.headers["x-gateway-signature"];
  const raw = req.body; // Buffer
  if (!verifyWebhook(raw, signature, WEBHOOK_SECRET)) {
    console.warn("[merchant] REJECTED webhook with bad signature");
    return res.status(401).json({ error: "bad signature" });
  }

  const { event, invoice } = JSON.parse(raw.toString("utf8"));
  const orderId = invoice.merchant_ref;
  const order = orders.get(orderId);
  console.log(`[merchant] verified ${event} for ${orderId}`);

  if (order) {
    if (event === "invoice.paid") {
      order.status = "paid"; // fulfil here: ship goods, unlock access, send receipt
      console.log(`[merchant] ${orderId} PAID — fulfilling order`);
    } else if (event === "invoice.expired") {
      order.status = "expired";
    }
  }
  res.json({ ok: true });
});

app.listen(PORT, () => console.log(`Example merchant on http://localhost:${PORT}`));
