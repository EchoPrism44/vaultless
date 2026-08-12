import { config } from "./config.js";

// The shape exposed to checkout pages and webhooks. Internal columns like
// derive_index stay private.
export function publicView(invoice) {
  return {
    id: invoice.id,
    status: invoice.status,
    address: invoice.address,
    chain: config.chainName,
    chain_id: config.chainId,
    symbol: invoice.symbol,
    asset: invoice.asset,
    decimals: invoice.decimals,
    amount: invoice.amount_human,
    amount_raw: invoice.amount_raw,
    amount_usd: invoice.amount_usd,
    paid_raw: invoice.paid_raw,
    description: invoice.description,
    merchant_ref: invoice.merchant_ref,
    confirmations: invoice.confirmations,
    confirmations_required: config.confirmations,
    created_at: invoice.created_at,
    expires_at: invoice.expires_at,
    paid_at: invoice.paid_at,
    checkout_url: `${config.baseUrl}/checkout/${invoice.id}`,
  };
}
