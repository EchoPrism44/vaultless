import {
  JsonRpcProvider,
  Contract,
  isAddress,
  formatEther,
  formatUnits,
} from "ethers";
import { config } from "./config.js";
import { walletForIndex } from "./wallet.js";
import { allDerivedAddresses } from "./db.js";

// ── Offline sweep tool ──────────────────────────────────────────────────────
// Moves native coin and ERC-20 balances off the per-invoice deposit addresses
// into a single destination wallet you control. This is the ONLY place the
// mnemonic is ever used to sign — the gateway server itself never signs, so the
// hot path stays key-safe. Run it by hand when you want to collect funds:
//
//   npm run sweep -- --to 0xYourWallet                 # dry run (no signing)
//   npm run sweep -- --to 0xYourWallet --execute       # actually move funds
//
// Each invoice gets a fresh address, so a USDC payment lands on an address with
// no native coin for gas. To sweep those, point --gas-index at a derived index
// you keep topped up with a little native ("gas tank"); the tool forwards just
// enough gas to each token address before transferring the tokens out.
//
//   npm run sweep -- --to 0xYourWallet --gas-index 0 --execute

const ERC20_ABI = [
  "function balanceOf(address) view returns (uint256)",
  "function transfer(address to, uint256 amount) returns (bool)",
];

const NATIVE_GAS = 21000n; // a plain value transfer
const TOKEN_GAS = 70000n; // generous ceiling for an ERC-20 transfer
const GAS_BUFFER_NUM = 12n; // forward 20% extra gas to cover fee drift
const GAS_BUFFER_DEN = 10n;

function parseArgs(argv) {
  const args = {
    execute: false,
    to: process.env.SWEEP_TO || null,
    gasIndex: process.env.SWEEP_GAS_INDEX ? Number(process.env.SWEEP_GAS_INDEX) : null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--execute") args.execute = true;
    else if (a === "--to") args.to = argv[++i];
    else if (a === "--gas-index") args.gasIndex = Number(argv[++i]);
    else if (a === "--help" || a === "-h") args.help = true;
  }
  return args;
}

const provider = new JsonRpcProvider(config.rpcUrl, config.chainId, { staticNetwork: true });

// Normalize 1559 / legacy fee data into the fields a tx needs plus a per-gas
// price for cost math.
async function feeFields() {
  const fd = await provider.getFeeData();
  if (fd.maxFeePerGas) {
    return {
      perGas: fd.maxFeePerGas,
      tx: {
        maxFeePerGas: fd.maxFeePerGas,
        maxPriorityFeePerGas: fd.maxPriorityFeePerGas ?? fd.maxFeePerGas,
      },
    };
  }
  const price = fd.gasPrice ?? 1n;
  return { perGas: price, tx: { gasPrice: price } };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(
      "Usage: npm run sweep -- --to <address> [--gas-index <n>] [--execute]\n" +
        "  --to <address>     destination wallet for all swept funds\n" +
        "  --gas-index <n>    derived index used as a gas tank for token sweeps\n" +
        "  --execute          actually sign and send (omit for a dry run)"
    );
    return;
  }

  if (!config.mnemonic) {
    console.error(
      "Sweeping requires MNEMONIC. This environment is watch-only (XPUB only) — " +
        "run the sweep in a secure place that has the seed phrase."
    );
    process.exit(1);
  }
  if (args.execute && !isAddress(args.to ?? "")) {
    console.error("--execute requires a valid --to <address>. Aborting.");
    process.exit(1);
  }
  if (args.to && !isAddress(args.to)) {
    console.error(`Invalid --to address: ${args.to}`);
    process.exit(1);
  }

  const mode = args.execute ? "EXECUTE" : "DRY RUN";
  console.log(`\nSweep (${mode}) on ${config.chainName} → ${args.to ?? "(no destination set)"}\n`);

  const { perGas, tx: feeTx } = await feeFields();
  const nativeReserve = NATIVE_GAS * perGas;
  const tokenGasCost = (TOKEN_GAS * perGas * GAS_BUFFER_NUM) / GAS_BUFFER_DEN;

  const candidates = allDerivedAddresses();
  if (!candidates.length) {
    console.log("No issued addresses found in the database — nothing to sweep.");
    return;
  }

  let sweptNative = 0n;
  const tokenTotals = new Map(); // symbol -> bigint swept
  let needGasFunding = false;

  for (const { derive_index, address } of candidates) {
    const lines = [];
    const nativeBal = await provider.getBalance(address);

    // Tokens first, since transferring them spends native gas on this address.
    for (const t of config.tokens) {
      const erc20 = new Contract(t.address, ERC20_ABI, provider);
      const bal = await erc20.balanceOf(address);
      if (bal === 0n) continue;

      const human = formatUnits(bal, t.decimals);
      const haveGas = nativeBal >= tokenGasCost;
      if (!haveGas && args.gasIndex == null) {
        needGasFunding = true;
        lines.push(
          `  ${t.symbol}: ${human} — needs gas; rerun with --gas-index to fund and sweep`
        );
        continue;
      }
      lines.push(`  ${t.symbol}: ${human}${haveGas ? "" : " (will fund gas)"} → ${args.to}`);
      tokenTotals.set(t.symbol, (tokenTotals.get(t.symbol) ?? 0n) + bal);

      if (args.execute) {
        if (!haveGas) await fundGas(args.gasIndex, address, tokenGasCost - nativeBal, feeTx);
        const signer = walletForIndex(derive_index, provider);
        const tokenAsSigner = new Contract(t.address, ERC20_ABI, signer);
        const sent = await tokenAsSigner.transfer(args.to, bal, { gasLimit: TOKEN_GAS, ...feeTx });
        await sent.wait();
        lines[lines.length - 1] += `  [tx ${sent.hash.slice(0, 10)}…]`;
      }
    }

    // Native last: whatever remains above the gas needed to move it.
    const value = nativeBal - nativeReserve;
    if (value > 0n) {
      lines.unshift(`  ${config.nativeSymbol}: ${formatEther(value)} → ${args.to}`);
      sweptNative += value;
      if (args.execute) {
        const signer = walletForIndex(derive_index, provider);
        const sent = await signer.sendTransaction({
          to: args.to,
          value,
          gasLimit: NATIVE_GAS,
          ...feeTx,
        });
        await sent.wait();
        lines[0] += `  [tx ${sent.hash.slice(0, 10)}…]`;
      }
    }

    if (lines.length) console.log(`#${derive_index} ${address}\n${lines.join("\n")}`);
  }

  console.log("\n── Summary ──");
  console.log(`  ${config.nativeSymbol}: ${formatEther(sweptNative)}`);
  for (const t of config.tokens) {
    const total = tokenTotals.get(t.symbol);
    if (total) console.log(`  ${t.symbol}: ${formatUnits(total, t.decimals)}`);
  }
  if (needGasFunding)
    console.log(
      "\n  Some token balances were skipped for lack of gas — pass --gas-index <n>\n" +
        "  pointing at a derived address you keep funded with native coin."
    );
  if (!args.execute) console.log("\n  Dry run only — re-run with --execute to move funds.");
  console.log("");
}

// Forward `amount` native coin from the gas-tank address to `to` so a
// token-only address can afford its own transfer.
async function fundGas(gasIndex, to, amount, feeTx) {
  const gasWallet = walletForIndex(gasIndex, provider);
  const have = await provider.getBalance(gasWallet.address);
  const needed = amount + NATIVE_GAS * (feeTx.maxFeePerGas ?? feeTx.gasPrice);
  if (have < needed) {
    throw new Error(
      `Gas tank #${gasIndex} (${gasWallet.address}) has ${formatEther(have)} ` +
        `but needs ~${formatEther(needed)} to fund this sweep. Top it up.`
    );
  }
  const sent = await gasWallet.sendTransaction({ to, value: amount, gasLimit: NATIVE_GAS, ...feeTx });
  await sent.wait();
}

main().catch((err) => {
  console.error("\nSweep failed:", err.message ?? err);
  process.exit(1);
});
