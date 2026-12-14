// spend-guard.test.mjs — puhta kulu-kaitse otsuse (costCapReached) testid.
// Jooksuta: node --test scripts/lib/spend-guard.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { costCapReached } from "./spend-guard.mjs";

test("kaitse väljas kui maxUsd null/0/negatiivne/NaN", () => {
  assert.equal(costCapReached(100, 999, null), false, "null → väljas");
  assert.equal(costCapReached(100, 999, 0), false, "0 → väljas");
  assert.equal(costCapReached(100, 999, -5), false, "negatiivne → väljas");
  assert.equal(costCapReached(100, 999, NaN), false, "NaN → väljas");
});

test("delta alla ülempiiri → false", () => {
  assert.equal(costCapReached(100, 120, 230), false); // delta 20 < 230
  assert.equal(costCapReached(0, 229.99, 230), false);
});

test("delta täpselt ülempiiril → true (>=)", () => {
  assert.equal(costCapReached(100, 330, 230), true); // delta 230 == 230
  assert.equal(costCapReached(0, 230, 230), true);
});

test("delta üle ülempiiri → true", () => {
  assert.equal(costCapReached(96.64, 96.64 + 231, 230), true);
  assert.equal(costCapReached(0, 500, 230), true);
});

test("negatiivne delta (kuu-vahetus state nulldub) ei vallanda", () => {
  assert.equal(costCapReached(300, 5, 230), false); // current < start → delta negatiivne
});

test("stringid (env/arg tulevad stringina) käsitletakse numbrina", () => {
  assert.equal(costCapReached("100", "330", "230"), true);
  assert.equal(costCapReached("100", "120", "230"), false);
});

test("algus=undefined koheldakse 0-na (snapshot puudus)", () => {
  assert.equal(costCapReached(undefined, 230, 230), true);
  assert.equal(costCapReached(undefined, 229, 230), false);
});
