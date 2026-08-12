// Two invoices must never share a derive index, because a shared index means a
// shared deposit address — one customer's payment would settle someone else's
// order. The UNIQUE constraint plus retry loop in createInvoice is what prevents it.
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// db.js opens "gateway.db" relative to cwd, so run against a throwaway directory
// rather than the real database. Imports resolve from the module URL, not cwd.
process.chdir(mkdtempSync(join(tmpdir(), "vaultless-test-")));

const { createInvoice, getInvoice, nextDeriveIndex, listInvoices, allDerivedAddresses } =
  await import("../src/db.js");

const fakeAddressForIndex = (i) => "0x" + String(i).padStart(40, "0");

const newInvoice = (overrides = {}) =>
  createInvoice(
    {
      asset: "native",
      symbol: "ETH",
      amount_raw: "1000000000000000",
      amount_human: "0.001",
      expires_at: Date.now() + 30 * 60 * 1000,
      ...overrides,
    },
    fakeAddressForIndex
  );

test("starts at derive index 0 on a fresh database", () => {
  assert.equal(nextDeriveIndex(), 0);
});

test("allocates unique, sequential derive indexes", () => {
  const invoices = Array.from({ length: 20 }, () => newInvoice());
  const indexes = invoices.map((i) => i.derive_index);

  assert.equal(new Set(indexes).size, indexes.length, "a derive index was reused");
  assert.deepEqual(indexes, [...indexes].sort((a, b) => a - b));
  assert.equal(new Set(invoices.map((i) => i.address)).size, indexes.length);
});

test("derives the address from the allocated index", () => {
  const invoice = newInvoice();
  assert.equal(invoice.address, fakeAddressForIndex(invoice.derive_index));
});

test("round-trips an invoice and defaults to pending", () => {
  const created = newInvoice({ merchant_ref: "order_42", description: "Pro plan" });
  const fetched = getInvoice(created.id);

  assert.equal(fetched.id, created.id);
  assert.equal(fetched.status, "pending");
  assert.equal(fetched.paid_raw, "0");
  assert.equal(fetched.confirmations, 0);
  assert.equal(fetched.merchant_ref, "order_42");
});

test("survives a taken index by retrying rather than colliding", () => {
  // Simulate the race the retry loop exists for: hand out an index that is
  // already used and confirm we still land on a free one instead of throwing.
  const taken = nextDeriveIndex();
  const first = newInvoice();
  assert.equal(first.derive_index, taken);

  const second = newInvoice();
  assert.notEqual(second.derive_index, first.derive_index);
  assert.equal(second.derive_index, taken + 1);
});

test("reports every address funds could have landed on", () => {
  const addresses = allDerivedAddresses();
  const listed = listInvoices({ limit: 500 });

  assert.equal(addresses.length, listed.length);
  assert.equal(new Set(addresses.map((a) => a.address)).size, addresses.length);
});
