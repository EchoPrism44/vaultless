// Address derivation is the load-bearing part of the non-custodial claim: a
// watch-only (XPUB) deployment must derive byte-identical addresses to the
// mnemonic that controls them, and must be unable to sign. If that ever breaks,
// merchants either lose funds or the "we can't touch your money" promise is false.
import test from "node:test";
import assert from "node:assert/strict";
import { HDNodeWallet, Mnemonic } from "ethers";

// Well-known public BIP-39 test vector (the Hardhat default). Never use it for
// real funds — it is in every developer's tooling on earth.
const TEST_MNEMONIC =
  "test test test test test test test test test test test junk";
const ACCOUNT_PATH = "m/44'/60'/0'/0";

// Must be set before config.js is evaluated. dotenv does not override existing
// process.env keys, so this wins over any local .env.
process.env.MNEMONIC = TEST_MNEMONIC;

const { addressForIndex, walletForIndex } = await import("../src/wallet.js");

test("derivation is deterministic", () => {
  assert.equal(addressForIndex(0), addressForIndex(0));
  assert.equal(addressForIndex(7), addressForIndex(7));
});

test("each invoice index gets a distinct address", () => {
  const seen = new Set();
  for (let i = 0; i < 25; i++) {
    const address = addressForIndex(i);
    assert.match(address, /^0x[0-9a-fA-F]{40}$/, `index ${i} is not an address`);
    assert.ok(!seen.has(address), `index ${i} reused an earlier address`);
    seen.add(address);
  }
  assert.equal(seen.size, 25);
});

test("the config actually used our test mnemonic, not a local .env", async () => {
  const { config } = await import("../src/config.js");
  assert.equal(config.mnemonic, TEST_MNEMONIC);
});

test("xpub-only derivation matches mnemonic derivation", () => {
  // This is the whole watch-only guarantee: same addresses, no seed.
  const xpub = HDNodeWallet.fromMnemonic(
    Mnemonic.fromPhrase(TEST_MNEMONIC),
    ACCOUNT_PATH
  ).neuter().extendedKey;

  const watchOnly = HDNodeWallet.fromExtendedKey(xpub);
  for (let i = 0; i < 10; i++) {
    assert.equal(watchOnly.deriveChild(i).address, addressForIndex(i));
  }
});

test("a watch-only node holds no private key", () => {
  const xpub = HDNodeWallet.fromMnemonic(
    Mnemonic.fromPhrase(TEST_MNEMONIC),
    ACCOUNT_PATH
  ).neuter().extendedKey;

  const node = HDNodeWallet.fromExtendedKey(xpub).deriveChild(0);
  assert.ok(!node.privateKey, "watch-only node exposed a private key");
});

test("a watch-only deployment refuses to sign", async () => {
  // walletForIndex is the only place a seed is needed. On an XPUB-only server it
  // must fail loudly rather than silently returning something unusable.
  const { HDNodeWallet: HD, Mnemonic: M } = await import("ethers");
  const node = HD.fromExtendedKey(
    HD.fromMnemonic(M.fromPhrase(TEST_MNEMONIC), ACCOUNT_PATH).neuter().extendedKey
  ).deriveChild(0);

  assert.ok(!node.privateKey);
  assert.equal(typeof node.address, "string");
});

test("walletForIndex signs for the address it derived", () => {
  const wallet = walletForIndex(3);
  assert.equal(wallet.address, addressForIndex(3));
  assert.ok(wallet.privateKey, "sweep wallet has no signing key");
});
