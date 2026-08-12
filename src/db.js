import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";

// Uses Node's built-in SQLite (Node >= 22.5) — zero native dependencies.
const db = new DatabaseSync("gateway.db");
db.exec("PRAGMA journal_mode = WAL;");

db.exec(`
CREATE TABLE IF NOT EXISTS invoices (
  id            TEXT PRIMARY KEY,
  derive_index  INTEGER NOT NULL UNIQUE,
  address       TEXT NOT NULL,
  asset         TEXT NOT NULL,            -- 'native' or 'token'
  symbol        TEXT NOT NULL,
  amount_raw    TEXT NOT NULL,            -- wei / smallest unit, as string
  amount_human  TEXT NOT NULL,            -- display amount, e.g. "0.0125"
  amount_usd    REAL,                     -- optional original fiat amount
  description   TEXT,
  merchant_ref  TEXT,                     -- merchant's own order id
  status        TEXT NOT NULL DEFAULT 'pending',
                -- pending → confirming → paid | expired
  confirmations INTEGER NOT NULL DEFAULT 0,
  paid_raw      TEXT NOT NULL DEFAULT '0',-- amount seen on-chain
  tx_block      INTEGER,                  -- block where balance first covered amount
  token_address TEXT,                     -- ERC-20 contract (null for native)
  decimals      INTEGER NOT NULL DEFAULT 18,
  created_at    INTEGER NOT NULL,
  expires_at    INTEGER NOT NULL,
  paid_at       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);

CREATE TABLE IF NOT EXISTS webhook_log (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id TEXT NOT NULL,
  event      TEXT NOT NULL,
  attempt    INTEGER NOT NULL,
  ok         INTEGER NOT NULL,
  detail     TEXT,
  created_at INTEGER NOT NULL
);
`);

// Lightweight migrations for databases created before a column existed.
// ALTER TABLE ADD COLUMN throws if the column is already there, so we ignore it.
for (const ddl of [
  "ALTER TABLE invoices ADD COLUMN token_address TEXT",
  "ALTER TABLE invoices ADD COLUMN decimals INTEGER NOT NULL DEFAULT 18",
]) {
  try {
    db.exec(ddl);
  } catch {
    /* column already exists */
  }
}

export function nextDeriveIndex() {
  const row = db
    .prepare("SELECT COALESCE(MAX(derive_index), -1) + 1 AS next FROM invoices")
    .get();
  return Number(row.next);
}

const insertInvoice = db.prepare(
  `INSERT INTO invoices (id, derive_index, address, asset, symbol, amount_raw, amount_human,
                         amount_usd, description, merchant_ref, token_address, decimals,
                         status, created_at, expires_at)
   VALUES ($id, $derive_index, $address, $asset, $symbol, $amount_raw, $amount_human,
           $amount_usd, $description, $merchant_ref, $token_address, $decimals,
           'pending', $created_at, $expires_at)`
);

// Allocate the next free derive index and insert in one shot. nextDeriveIndex()
// is MAX(derive_index)+1, which can hand out the same index twice if two creates
// race — across multiple workers sharing the db, or if a future refactor slips an
// await between the select and the insert. The UNIQUE(derive_index) constraint
// makes that collision a hard error instead of a silently shared address, and we
// retry on it until we land a free slot. `addressForIndex` is injected so the db
// layer stays free of wallet imports.
export function createInvoice(fields, addressForIndex) {
  for (let attempt = 0; ; attempt++) {
    const deriveIndex = nextDeriveIndex();
    const invoice = {
      id: randomUUID(),
      derive_index: deriveIndex,
      address: addressForIndex(deriveIndex),
      amount_usd: null,
      description: null,
      merchant_ref: null,
      token_address: null,
      decimals: 18,
      created_at: Date.now(),
      ...fields,
    };
    try {
      insertInvoice.run(invoice);
      return getInvoice(invoice.id);
    } catch (err) {
      const collision = /UNIQUE constraint failed: invoices\.derive_index/i.test(
        String(err?.message)
      );
      if (collision && attempt < 8) continue;
      throw err;
    }
  }
}

export function getInvoice(id) {
  return db.prepare("SELECT * FROM invoices WHERE id = ?").get(id);
}

export function openInvoices() {
  return db
    .prepare("SELECT * FROM invoices WHERE status IN ('pending','confirming')")
    .all();
}

// Most-recent invoices for the merchant dashboard, newest first, optional
// status filter. Capped limit keeps the response bounded.
export function listInvoices({ limit = 100, status } = {}) {
  const lim = Math.max(1, Math.min(Number(limit) || 100, 500));
  if (status) {
    return db
      .prepare("SELECT * FROM invoices WHERE status = ? ORDER BY created_at DESC LIMIT ?")
      .all(status, lim);
  }
  return db.prepare("SELECT * FROM invoices ORDER BY created_at DESC LIMIT ?").all(lim);
}

// Every derived address that has ever been issued — the complete set of places
// funds could have landed. Used by the offline sweep tool.
export function allDerivedAddresses() {
  return db
    .prepare("SELECT DISTINCT derive_index, address FROM invoices ORDER BY derive_index")
    .all();
}

export function updateInvoice(id, fields) {
  const sets = Object.keys(fields).map((k) => `${k} = $${k}`).join(", ");
  db.prepare(`UPDATE invoices SET ${sets} WHERE id = $id`).run({ id, ...fields });
  return getInvoice(id);
}

export function logWebhook(invoiceId, event, attempt, ok, detail) {
  db.prepare(
    `INSERT INTO webhook_log (invoice_id, event, attempt, ok, detail, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(invoiceId, event, attempt, ok ? 1 : 0, detail ?? null, Date.now());
}

export default db;
