import { createHmac } from "node:crypto";
import { config } from "./config.js";
import { logWebhook } from "./db.js";

const MAX_ATTEMPTS = 5;
const BACKOFF_MS = [0, 5_000, 30_000, 120_000, 600_000];

export function sign(body) {
  return createHmac("sha256", config.webhookSecret).update(body).digest("hex");
}

// Fire-and-forget delivery with exponential backoff. Payload includes the
// event name and the public view of the invoice. Merchants verify the
// X-Gateway-Signature header: HMAC-SHA256(rawBody, WEBHOOK_SECRET).
export function emit(event, invoicePublic) {
  if (!config.webhookUrl) return;
  const body = JSON.stringify({ event, invoice: invoicePublic, sent_at: Date.now() });
  const signature = sign(body);

  const attempt = async (n) => {
    try {
      const res = await fetch(config.webhookUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Gateway-Event": event,
          "X-Gateway-Signature": signature,
        },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      logWebhook(invoicePublic.id, event, n, res.ok, `HTTP ${res.status}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      logWebhook(invoicePublic.id, event, n, false, String(err.message ?? err));
      if (n < MAX_ATTEMPTS) setTimeout(() => attempt(n + 1), BACKOFF_MS[n]);
    }
  };
  attempt(1);
}
