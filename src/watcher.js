import { JsonRpcProvider, Contract } from "ethers";
import { config } from "./config.js";
import { openInvoices, updateInvoice } from "./db.js";
import { emit } from "./webhooks.js";
import { publicView } from "./serialize.js";

const ERC20_ABI = ["function balanceOf(address) view returns (uint256)"];

export const provider = new JsonRpcProvider(config.rpcUrl, config.chainId, {
  staticNetwork: true,
});

// One ERC-20 Contract per token address, built lazily and reused across polls.
const tokenContracts = new Map();
function tokenContractFor(address) {
  let contract = tokenContracts.get(address);
  if (!contract) {
    contract = new Contract(address, ERC20_ABI, provider);
    tokenContracts.set(address, contract);
  }
  return contract;
}

async function balanceAt(invoice, blockTag) {
  if (invoice.asset === "token") {
    if (!invoice.token_address) throw new Error("Token invoice is missing token_address");
    return await tokenContractFor(invoice.token_address).balanceOf(invoice.address, { blockTag });
  }
  return await provider.getBalance(invoice.address, blockTag);
}

// Binary-search the recent chain for the first block where the address
// balance covered the invoice amount, so confirmation counts are accurate
// even if the watcher was offline when the payment landed.
async function firstCoveredBlock(invoice, latest, amount) {
  const SPAN = 256;
  let lo = Math.max(0, latest - SPAN);
  let hi = latest;
  try {
    if ((await balanceAt(invoice, lo)) >= amount) return lo; // older than our window
  } catch {
    return latest; // RPC may not serve old state; fall back to "just now"
  }
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if ((await balanceAt(invoice, mid)) >= amount) hi = mid;
    else lo = mid + 1;
  }
  return hi;
}

async function checkInvoice(invoice, latest) {
  const amount = BigInt(invoice.amount_raw);
  const balance = await balanceAt(invoice, latest);
  const covered = balance >= amount;

  // Record partial payments so the checkout page can show them.
  if (balance.toString() !== invoice.paid_raw) {
    invoice = updateInvoice(invoice.id, { paid_raw: balance.toString() });
  }

  if (!covered) {
    // A payment we'd already started confirming has dropped back below the
    // amount — a reorg orphaned the covering tx, or funds moved. Reset so we
    // don't keep counting confirmations against a balance that isn't there.
    if (invoice.status === "confirming" || invoice.tx_block) {
      invoice = updateInvoice(invoice.id, { status: "pending", confirmations: 0, tx_block: null });
    }
    if (Date.now() > invoice.expires_at) {
      const updated = updateInvoice(invoice.id, { status: "expired" });
      emit("invoice.expired", publicView(updated));
    }
    return;
  }

  // Re-validate any pinned block: a reorg can move the covering tx to a
  // different height, which would otherwise make the confirmation count wrong.
  let txBlock = invoice.tx_block;
  if (txBlock) {
    try {
      if ((await balanceAt(invoice, txBlock)) < amount) txBlock = null; // reorged — re-pin
    } catch {
      /* node may not serve old state; keep the existing pin */
    }
  }
  if (!txBlock) txBlock = await firstCoveredBlock(invoice, latest, amount);
  const confirmations = Math.max(0, latest - txBlock + 1);

  if (confirmations >= config.confirmations) {
    const updated = updateInvoice(invoice.id, {
      status: "paid",
      confirmations,
      tx_block: txBlock,
      paid_at: Date.now(),
    });
    emit("invoice.paid", publicView(updated));
  } else {
    const wasPending = invoice.status === "pending";
    const updated = updateInvoice(invoice.id, {
      status: "confirming",
      confirmations,
      tx_block: txBlock,
    });
    if (wasPending) emit("invoice.confirming", publicView(updated));
  }
}

let timer = null;

// Liveness state surfaced by /healthz. A watcher that can't reach the chain
// silently stops confirming payments, so monitoring needs to see this.
const health = { startedAt: Date.now(), lastBlock: null, lastPollAt: 0, lastError: null };

export function getHealth() {
  // Unhealthy if we've never polled successfully or the last good poll is
  // older than a few intervals (RPC down, network partition, bad endpoint).
  const stale = Date.now() - health.lastPollAt > config.pollIntervalMs * 3;
  return {
    healthy: health.lastPollAt > 0 && !stale,
    chain: config.chainName,
    lastBlock: health.lastBlock,
    lastPollAt: health.lastPollAt || null,
    secondsSincePoll: health.lastPollAt ? Math.round((Date.now() - health.lastPollAt) / 1000) : null,
    lastError: health.lastError,
    uptimeSeconds: Math.round((Date.now() - health.startedAt) / 1000),
  };
}

export function startWatcher() {
  const tick = async () => {
    try {
      // Always fetch the head, even with no open invoices — this doubles as a
      // continuous connectivity check feeding /healthz.
      const latest = await provider.getBlockNumber();
      health.lastBlock = latest;
      health.lastPollAt = Date.now();
      health.lastError = null;
      for (const invoice of openInvoices()) {
        try {
          await checkInvoice(invoice, latest);
        } catch (err) {
          console.error(`[watcher] invoice ${invoice.id}: ${err.message}`);
        }
      }
    } catch (err) {
      health.lastError = err.message ?? String(err);
      console.error(`[watcher] ${err.message}`);
    } finally {
      timer = setTimeout(tick, config.pollIntervalMs);
    }
  };
  tick();
  console.log(
    `[watcher] polling ${config.chainName} every ${config.pollIntervalMs / 1000}s, ` +
      `${config.confirmations} confirmations required`
  );
}

export function stopWatcher() {
  if (timer) clearTimeout(timer);
}
