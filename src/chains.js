// Chain presets so provisioning a new client is one line — set CHAIN=base in
// .env instead of hand-assembling RPC/chain-id/symbol/token config. Any explicit
// env var still overrides the preset (see config.js).
//
// ⚠️  VERIFY TOKEN ADDRESSES before taking real funds. A wrong contract address
// means customers pay a token you can't collect. These are the canonical native
// USDC/USDT contracts at time of writing, but confirm against the issuer
// (e.g. Circle) for your chain before mainnet.
export const CHAIN_PRESETS = {
  ethereum: {
    chainId: 1,
    chainName: "Ethereum",
    nativeSymbol: "ETH",
    coingeckoNativeId: "ethereum",
    rpcUrl: "https://eth.llamarpc.com",
    tokens:
      "USDC:0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48:6,USDT:0xdAC17F958D2ee523a2206206994597C13D831ec7:6",
  },
  base: {
    chainId: 8453,
    chainName: "Base",
    nativeSymbol: "ETH",
    coingeckoNativeId: "ethereum",
    rpcUrl: "https://mainnet.base.org",
    tokens: "USDC:0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913:6",
  },
  arbitrum: {
    chainId: 42161,
    chainName: "Arbitrum One",
    nativeSymbol: "ETH",
    coingeckoNativeId: "ethereum",
    rpcUrl: "https://arb1.arbitrum.io/rpc",
    tokens: "USDC:0xaf88d065e77c8cC2239327C5EDb3A432268e5831:6",
  },
  optimism: {
    chainId: 10,
    chainName: "Optimism",
    nativeSymbol: "ETH",
    coingeckoNativeId: "ethereum",
    rpcUrl: "https://mainnet.optimism.io",
    tokens: "USDC:0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85:6",
  },
  polygon: {
    chainId: 137,
    chainName: "Polygon",
    nativeSymbol: "POL",
    coingeckoNativeId: "matic-network",
    rpcUrl: "https://polygon-rpc.com",
    tokens:
      "USDC:0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359:6,USDT:0xc2132D05D31c914a87C6611C10748AEb04B58e8F:6",
  },
  sepolia: {
    chainId: 11155111,
    chainName: "Sepolia",
    nativeSymbol: "ETH",
    coingeckoNativeId: "ethereum",
    rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    tokens: "USDC:0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238:6",
  },
};
