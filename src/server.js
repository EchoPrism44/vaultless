import express from "express";
import QRCode from "qrcode";
import { parseUnits, formatUnits } from "ethers";
import { createHash, timingSafeEqual } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config, assertConfig } from "./config.js";
import { createInvoice, getInvoice, listInvoices } from "./db.js";
import { addressForIndex } from "./wallet.js";
import { nativeUsdPrice } from "./rates.js";
import { publicView } from "./serialize.js";
import { startWatcher, getHealth } from "./watcher.js";
import { sign } from "./webhooks.js";
import { rateLimit } from "./ratelimit.js";

assertConfig();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
// Honour X-Forwarded-For so rate limiting keys on the real client IP when the
// gateway runs behind a reverse proxy (nginx, Caddy, a load balancer).
app.set("trust proxy", config.trustProxy);
app.use(express.json());
app.use(express.static(path.join(__dirname, "..", "public")));

// Rate limiters. The checkout page polls /public every 5s and loads /qr once,
// so the public limiter stays generous; creation is authed but still capped to
// blunt runaway clients, and the public demo checkout is the tightest.
const createLimiter = rateLimit({ windowMs: 60_000, max: 30 });
const publicLimiter = rateLimit({ windowMs: 60_000, max: 120 });
const demoLimiter = rateLimit({ windowMs: 60_000, max: 10 });

// ── Auth middleware for merchant endpoints ─────────────────────────────────
// Constant-time comparison so a wrong key can't be recovered byte-by-byte from
// response timing. Hashing both sides first sidesteps timingSafeEqual's
// equal-length requirement without leaking the key's length.
function safeEqual(a, b) {
  const ha = createHash("sha256").update(String(a)).digest();
  const hb = createHash("sha256").update(String(b)).digest();
  return timingSafeEqual(ha, hb);
}

function requireApiKey(req, res, next) {
  const header = req.headers.authorization || "";
  if (config.apiKey && safeEqual(header, `Bearer ${config.apiKey}`)) return next();
  res.status(401).json({ error: "Missing or invalid API key" });
}

// ── Health check (for uptime monitoring of each deployment) ────────────────
// 200 when the chain watcher is polling, 503 when it's stalled. Unauthenticated
// so an external monitor can ping it; exposes no secrets.
app.get("/healthz", (req, res) => {
  const health = getHealth();
  res.status(health.healthy ? 200 : 503).json(health);
});

// ── Invoice creation ───────────────────────────────────────────────────────
// Body: { amount: "0.05", currency: "ETH" | "USD" | <token symbol>,
//         description?, merchant_ref? }
async function buildInvoice(body) {
  const { amount, currency, description, merchant_ref } = body ?? {};
  if (!amount || !currency) {
    const err = new Error("`amount` and `currency` are required");
    err.status = 400;
    throw err;
  }

  let asset, symbol, decimals, amountHuman, amountUsd = null, tokenAddress = null;
  const cur = String(currency).toUpperCase();

  if (cur === "USD") {
    amountUsd = Number(amount);
    if (!Number.isFinite(amountUsd) || amountUsd <= 0) {
      const err = new Error("USD amount must be a positive number");
      err.status = 400;
      throw err;
    }
    if (config.usdSettlementToken) {
      // Settle in a USD-pegged stablecoin 1:1 — merchant carries no FX risk.
      const t = config.usdSettlementToken;
      asset = "token";
      symbol = t.symbol;
      decimals = t.decimals;
      tokenAddress = t.address;
      amountHuman = amountUsd.toFixed(2);
    } else {
      // No stablecoin configured: fall back to native coin at CoinGecko spot.
      const price = await nativeUsdPrice();
      asset = "native";
      symbol = config.nativeSymbol;
      decimals = 18;
      amountHuman = (amountUsd / price).toFixed(8);
    }
  } else if (cur === config.nativeSymbol.toUpperCase()) {
    asset = "native";
    symbol = config.nativeSymbol;
    decimals = 18;
    amountHuman = String(amount);
  } else if (config.tokenBySymbol.has(cur)) {
    const t = config.tokenBySymbol.get(cur);
    asset = "token";
    symbol = t.symbol;
    decimals = t.decimals;
    tokenAddress = t.address;
    amountHuman = String(amount);
  } else {
    const err = new Error(`Unsupported currency '${currency}'`);
    err.status = 400;
    throw err;
  }

  let amountRaw;
  try {
    amountRaw = parseUnits(amountHuman, decimals);
  } catch {
    const err = new Error(`Invalid amount '${amount}' for ${symbol}`);
    err.status = 400;
    throw err;
  }
  if (amountRaw <= 0n) {
    const err = new Error("Amount must be positive");
    err.status = 400;
    throw err;
  }
  // Normalize display amount (strips trailing zeros consistently).
  amountHuman = formatUnits(amountRaw, decimals);

  return createInvoice(
    {
      asset,
      symbol,
      amount_raw: amountRaw.toString(),
      amount_human: amountHuman,
      amount_usd: amountUsd,
      token_address: tokenAddress,
      decimals,
      description: description ?? null,
      merchant_ref: merchant_ref ?? null,
      expires_at: Date.now() + config.invoiceTtlMinutes * 60_000,
    },
    addressForIndex
  );
}

app.post("/api/invoices", createLimiter, requireApiKey, async (req, res) => {
  try {
    const invoice = await buildInvoice(req.body);
    res.status(201).json(publicView(invoice));
  } catch (err) {
    res.status(err.status ?? 500).json({ error: err.message });
  }
});

// List invoices for the merchant dashboard (authed). ?status=&limit= optional.
app.get("/api/invoices", requireApiKey, (req, res) => {
  const rows = listInvoices({ limit: req.query.limit, status: req.query.status });
  res.json(rows.map(publicView));
});

app.get("/api/invoices/:id", requireApiKey, (req, res) => {
  const invoice = getInvoice(req.params.id);
  if (!invoice) return res.status(404).json({ error: "Invoice not found" });
  res.json(publicView(invoice));
});

// Customer-facing status endpoint polled by the checkout page (no auth —
// invoice ids are unguessable UUIDs and the view contains no secrets).
app.get("/api/invoices/:id/public", publicLimiter, (req, res) => {
  const invoice = getInvoice(req.params.id);
  if (!invoice) return res.status(404).json({ error: "Invoice not found" });
  res.json(publicView(invoice));
});

// ── Payment QR (EIP-681 URI) ───────────────────────────────────────────────
function paymentUri(invoice) {
  if (invoice.asset === "token" && invoice.token_address) {
    return (
      `ethereum:${invoice.token_address}@${config.chainId}/transfer` +
      `?address=${invoice.address}&uint256=${invoice.amount_raw}`
    );
  }
  return `ethereum:${invoice.address}@${config.chainId}?value=${invoice.amount_raw}`;
}

app.get("/api/invoices/:id/qr", publicLimiter, async (req, res) => {
  const invoice = getInvoice(req.params.id);
  if (!invoice) return res.status(404).json({ error: "Invoice not found" });
  const png = await QRCode.toBuffer(paymentUri(invoice), {
    width: 480,
    margin: 1,
    color: { dark: "#16233A", light: "#FFFFFF" },
  });
  res.type("png").send(png);
});

// ── Hosted checkout page ───────────────────────────────────────────────────
app.get("/checkout/:id", (req, res) => {
  res.sendFile(path.join(__dirname, "..", "public", "checkout.html"));
});

// ── Demo storefront support ────────────────────────────────────────────────
// Creates an invoice server-side so the API key never reaches the browser.
// This is an UNAUTHENTICATED, side-effecting endpoint, so it's both
// rate-limited and gated behind DEMO_STORE — turn it off in production
// (DEMO_STORE=false) unless you actually ship the bundled demo store.
if (config.demoStore) {
  app.post("/api/demo/checkout", demoLimiter, async (req, res) => {
    try {
      const invoice = await buildInvoice(req.body);
      res.status(201).json({ checkout_url: publicView(invoice).checkout_url });
    } catch (err) {
      res.status(err.status ?? 500).json({ error: err.message });
    }
  });
}

// ── Local webhook echo for testing ────────────────────────────────────────
// Point WEBHOOK_URL at http://localhost:PORT/api/dev/webhook-echo to see
// deliveries and signature verification in the server log. Gated behind
// DEV_ROUTES so it never exists in a production deployment.
if (config.devRoutes) {
  app.post("/api/dev/webhook-echo", express.text({ type: "*/*" }), (req, res) => {
    const raw = typeof req.body === "string" ? req.body : JSON.stringify(req.body);
    const expected = sign(raw);
    const got = req.headers["x-gateway-signature"];
    console.log(
      `[webhook-echo] event=${req.headers["x-gateway-event"]} ` +
        `signature=${got === expected ? "valid" : "INVALID"}\n${raw}`
    );
    res.json({ ok: true });
  });
}

app.listen(config.port, () => {
  console.log(`Gateway listening on ${config.baseUrl}`);
  console.log(`Demo store:  ${config.baseUrl}/`);
  startWatcher();
});
