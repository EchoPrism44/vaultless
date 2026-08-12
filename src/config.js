import "dotenv/config";
import { CHAIN_PRESETS } from "./chains.js";

// CHAIN=<name> selects a preset (chain id, RPC, symbols, stablecoins) so a new
// client deployment is one line. Any explicit env var below still overrides it.
const preset = CHAIN_PRESETS[(process.env.CHAIN || "").trim().toLowerCase()] ?? {};

function int(name, fallback) {
  const v = process.env[name];
  return v ? parseInt(v, 10) : fallback;
}

function bool(name, fallback) {
  const v = process.env[name];
  if (v === undefined) return fallback;
  return !/^(0|false|no|off)$/i.test(v.trim());
}

// Accepted ERC-20s. TOKENS is a comma list of "SYMBOL:ADDRESS:DECIMALS"
// (e.g. "USDC:0x...:6,USDT:0x...:6"); the legacy single TOKEN_* vars still work
// and are merged in. Symbols are unique, case-insensitive; first definition wins.
function parseTokens() {
  const tokens = [];
  const seen = new Set();
  const add = (symbol, address, decimals) => {
    if (!symbol || !address) return;
    const key = symbol.toUpperCase();
    if (seen.has(key)) return;
    seen.add(key);
    tokens.push({ symbol, address, decimals: Number.isFinite(decimals) ? decimals : 18 });
  };
  for (const entry of (process.env.TOKENS || preset.tokens || "").split(",")) {
    const [symbol, address, decimals] = entry.split(":").map((s) => s.trim());
    if (symbol && address) add(symbol, address, parseInt(decimals, 10));
  }
  if (process.env.TOKEN_ADDRESS) {
    add(process.env.TOKEN_SYMBOL || "TOKEN", process.env.TOKEN_ADDRESS, int("TOKEN_DECIMALS", 18));
  }
  return tokens;
}

const tokens = parseTokens();
const tokenBySymbol = new Map(tokens.map((t) => [t.symbol.toUpperCase(), t]));
const usdSettlementSymbol = (process.env.USD_SETTLEMENT_SYMBOL || "").toUpperCase();

export const config = {
  port: int("PORT", 3000),
  baseUrl: process.env.BASE_URL || `http://localhost:${int("PORT", 3000)}`,
  apiKey: process.env.API_KEY || "",
  mnemonic: process.env.MNEMONIC || "",
  // Public extended key of m/44'/60'/0'/0 for watch-only deployments — derives
  // addresses without the seed. Ignored when MNEMONIC is also set.
  xpub: process.env.XPUB || "",
  // Number of proxies to trust for X-Forwarded-For (0 = none). Set to 1 when
  // behind a single reverse proxy so rate limiting keys on the real client IP.
  trustProxy: int("TRUST_PROXY", 0),
  // Unauthenticated demo-store checkout endpoint. Leave on for testnet/demo;
  // set DEMO_STORE=false in production.
  demoStore: bool("DEMO_STORE", true),
  // Local webhook-echo helper. Set DEV_ROUTES=false in production.
  devRoutes: bool("DEV_ROUTES", true),
  rpcUrl: process.env.RPC_URL || preset.rpcUrl || "https://ethereum-sepolia-rpc.publicnode.com",
  chainId: int("CHAIN_ID", preset.chainId ?? 11155111),
  chainName: process.env.CHAIN_NAME || preset.chainName || "Sepolia",
  nativeSymbol: process.env.NATIVE_SYMBOL || preset.nativeSymbol || "ETH",
  confirmations: int("CONFIRMATIONS", 3),
  pollIntervalMs: int("POLL_INTERVAL_MS", 15000),
  invoiceTtlMinutes: int("INVOICE_TTL_MINUTES", 30),
  tokens,
  tokenBySymbol,
  // When set, currency:"USD" invoices settle in this (USD-pegged) stablecoin at
  // 1:1 instead of the volatile native coin — no FX exposure for the merchant.
  usdSettlementToken: usdSettlementSymbol ? tokenBySymbol.get(usdSettlementSymbol) ?? null : null,
  coingeckoNativeId: process.env.COINGECKO_NATIVE_ID || preset.coingeckoNativeId || "ethereum",
  webhookUrl: process.env.WEBHOOK_URL || "",
  webhookSecret: process.env.WEBHOOK_SECRET || "",
};

export function assertConfig() {
  const problems = [];
  if (!config.mnemonic && !config.xpub)
    problems.push("Set MNEMONIC (full wallet) or XPUB (watch-only) — run `npm run setup`.");
  if (!config.apiKey || config.apiKey === "change-me")
    problems.push("API_KEY is not set — generate a random token and put it in .env.");
  if (usdSettlementSymbol && !config.usdSettlementToken)
    problems.push(
      `USD_SETTLEMENT_SYMBOL='${usdSettlementSymbol}' has no matching token — ` +
        `add it to TOKENS (or TOKEN_*) first.`
    );
  if (problems.length) {
    console.error("\nConfiguration problems:\n" + problems.map((p) => "  • " + p).join("\n") + "\n");
    process.exit(1);
  }
}
