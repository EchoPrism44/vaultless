import { HDNodeWallet, Mnemonic } from "ethers";
import { config } from "./config.js";

// One root account node, lazily built. Every invoice gets the address at
// m/44'/60'/0'/0/{index}, so payments are isolated per invoice.
//
// Two ways to build the root:
//  • MNEMONIC  — full wallet, can derive addresses AND sign (needed for sweeps).
//  • XPUB      — the *public* extended key of m/44'/60'/0'/0. Derives the exact
//    same addresses but cannot sign. This is watch-only mode: the server holds
//    no seed at all, so the non-custodial guarantee is architectural, not just
//    policy. Run the gateway with XPUB; keep the seed offline for sweeping.
let root = null;

function getRoot() {
  if (!root) {
    if (config.mnemonic) {
      root = HDNodeWallet.fromMnemonic(Mnemonic.fromPhrase(config.mnemonic.trim()), "m/44'/60'/0'/0");
    } else if (config.xpub) {
      // Returns a public-only HDNodeVoidWallet; deriveChild still yields the
      // right addresses because indices below the account node are unhardened.
      root = HDNodeWallet.fromExtendedKey(config.xpub.trim());
    } else {
      throw new Error("No MNEMONIC or XPUB configured — run `npm run setup`.");
    }
  }
  return root;
}

export function addressForIndex(index) {
  return getRoot().deriveChild(index).address;
}

// Returns a signing wallet for a derived index. Only works when the root was
// built from a MNEMONIC; a watch-only (XPUB) deployment can't sign, by design.
export function walletForIndex(index, provider) {
  const node = getRoot().deriveChild(index);
  if (!node.privateKey) {
    throw new Error(
      "Signing requires MNEMONIC — this deployment is watch-only (XPUB only). " +
        "Run the sweep tool in an environment that has the seed phrase."
    );
  }
  return node.connect(provider ?? null);
}
