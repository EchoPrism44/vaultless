import { Wallet, Mnemonic, HDNodeWallet } from "ethers";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

// Generates a fresh receiving mnemonic and API key, then writes .env from
// .env.example with those values filled in. Refuses to overwrite an existing
// .env so you can't accidentally rotate a live wallet.

if (existsSync(".env")) {
  console.error(".env already exists — delete it first if you really want a new wallet.");
  process.exit(1);
}

const mnemonic = Wallet.createRandom().mnemonic.phrase;
// Public extended key of the account node — lets the server run watch-only.
const xpub = HDNodeWallet.fromMnemonic(Mnemonic.fromPhrase(mnemonic), "m/44'/60'/0'/0")
  .neuter()
  .extendedKey;
const apiKey = randomBytes(24).toString("hex");
const webhookSecret = randomBytes(24).toString("hex");

let env = readFileSync(".env.example", "utf8");
env = env.replace(/^MNEMONIC=.*$/m, `MNEMONIC="${mnemonic}"`);
env = env.replace(/^XPUB=.*$/m, `XPUB=${xpub}`);
env = env.replace(/^API_KEY=.*$/m, `API_KEY=${apiKey}`);
env = env.replace(/^WEBHOOK_SECRET=.*$/m, `WEBHOOK_SECRET=${webhookSecret}`);
writeFileSync(".env", env);

console.log("Wrote .env with a fresh wallet and credentials.\n");
console.log("  API key:        " + apiKey);
console.log("  Webhook secret: " + webhookSecret);
console.log("\n  Recovery phrase (back this up somewhere safe, it controls received funds):\n");
console.log("    " + mnemonic + "\n");
console.log("Defaults target the Sepolia testnet. Start the gateway with: npm start\n");
console.log("── Hardening for production (recommended) ─────────────────────────────");
console.log("  Back up the recovery phrase offline, then DELETE the MNEMONIC line from");
console.log("  .env, leaving only XPUB. The gateway then runs watch-only and never holds");
console.log("  the seed. You'll need the phrase again only to run `npm run sweep`.");
