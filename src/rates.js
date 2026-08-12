import { config } from "./config.js";

// Tiny CoinGecko spot-price helper with a 60s cache, used when a merchant
// creates an invoice in USD. Swap this module out for your preferred oracle.
const CACHE_MS = 60_000;
let cache = { at: 0, usd: null };

export async function nativeUsdPrice() {
  if (Date.now() - cache.at < CACHE_MS && cache.usd) return cache.usd;
  const url = `https://api.coingecko.com/api/v3/simple/price?ids=${config.coingeckoNativeId}&vs_currencies=usd`;
  const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`Price feed responded ${res.status}`);
  const data = await res.json();
  const usd = data?.[config.coingeckoNativeId]?.usd;
  if (!usd) throw new Error("Price feed returned no USD price");
  cache = { at: Date.now(), usd };
  return usd;
}
