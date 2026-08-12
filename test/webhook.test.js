// Webhook verification is the merchant's only proof that a "paid" callback came
// from their gateway and not from someone who guessed an invoice id. A forged
// webhook that verifies means free orders.
import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { verifyWebhook } from "../integration/gateway-client.js";

const SECRET = "test-webhook-secret";
const body = Buffer.from(
  JSON.stringify({ event: "invoice.paid", invoice: { merchant_ref: "order_1" } })
);
const sign = (b, secret = SECRET) =>
  createHmac("sha256", secret).update(b).digest("hex");

test("accepts a genuine signature", () => {
  assert.equal(verifyWebhook(body, sign(body), SECRET), true);
});

test("rejects a tampered body", () => {
  const signature = sign(body);
  const tampered = Buffer.from(
    JSON.stringify({ event: "invoice.paid", invoice: { merchant_ref: "order_999" } })
  );
  assert.equal(verifyWebhook(tampered, signature, SECRET), false);
});

test("rejects a signature made with a different secret", () => {
  assert.equal(verifyWebhook(body, sign(body, "wrong-secret"), SECRET), false);
});

test("rejects missing, empty and malformed signatures without throwing", () => {
  // timingSafeEqual throws on length mismatch, so the guard has to catch these.
  for (const bad of [undefined, null, "", "deadbeef", sign(body) + "00"]) {
    assert.equal(verifyWebhook(body, bad, SECRET), false, `accepted: ${bad}`);
  }
});

test("verifies raw bytes, not re-serialized JSON", () => {
  // Key sequencing / whitespace changes when you JSON.parse then re-stringify,
  // which silently breaks the HMAC. This is the most common integration bug.
  const raw = Buffer.from('{"event":"invoice.paid",  "n":1}');
  const signature = sign(raw);
  const reserialized = Buffer.from(JSON.stringify(JSON.parse(raw.toString())));
  assert.equal(verifyWebhook(raw, signature, SECRET), true);
  assert.equal(verifyWebhook(reserialized, signature, SECRET), false);
});
