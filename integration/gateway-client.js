// Merchant-side client for the crypto payment gateway. Zero dependencies (Node
// built-ins only) so it drops into any backend. Copy this file into your app.
//
//   import { createClient, verifyWebhook } from "./gateway-client.js";
//   const gateway = createClient({ baseUrl: "https://pay.example.com", apiKey: process.env.GATEWAY_API_KEY });
//   const invoice = await gateway.createInvoice({ amount: "49.99", currency: "USD", merchant_ref: orderId });
//   // redirect the customer to invoice.checkout_url
//
// Then verify each webhook before trusting it (see example-merchant.js).
import { createHmac, timingSafeEqual } from "node:crypto";

export function createClient({ baseUrl, apiKey }) {
  if (!baseUrl || !apiKey) throw new Error("createClient needs { baseUrl, apiKey }");
  const root = baseUrl.replace(/\/$/, "");

  async function request(path, options) {
    const res = await fetch(`${root}${path}`, options);
    const text = await res.text();
    if (!res.ok) throw new Error(`Gateway ${res.status}: ${text}`);
    return text ? JSON.parse(text) : null;
  }

  return {
    // Create an invoice. Returns the gateway's public invoice incl. checkout_url.
    createInvoice(body) {
      return request("/api/invoices", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify(body),
      });
    },
    // Fetch current invoice state (authed) — e.g. to reconcile an order.
    getInvoice(id) {
      return request(`/api/invoices/${id}`, { headers: { Authorization: `Bearer ${apiKey}` } });
    },
  };
}

// Verify a webhook delivery. Pass the RAW request body (a string/Buffer — do NOT
// re-serialize parsed JSON, the bytes must match what was signed), the
// X-Gateway-Signature header, and your WEBHOOK_SECRET. Constant-time compare.
export function verifyWebhook(rawBody, signature, secret) {
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(String(signature ?? ""), "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
