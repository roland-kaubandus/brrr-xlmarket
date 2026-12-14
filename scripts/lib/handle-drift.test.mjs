// handle-drift.test.mjs — node --test
// Käivita: node --test scripts/lib/handle-drift.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { computeHandleDrift } from "./handle-drift.mjs";
import { buildProductHandleRedirectSQL } from "./slug-redirect.mjs";

const S = (obj) => new Map(Object.entries(obj));
const SET = (arr) => new Set(arr);

test("muutumatu handle → 0 triivi", () => {
  const r = computeHandleDrift({
    prev: S({ p1: "a-aa", p2: "b-bb" }),
    curr: S({ p1: "a-aa", p2: "b-bb" }),
    liveHandles: SET(["a-aa", "b-bb"]),
    redirects: new Map(),
  });
  assert.equal(r.drifts.length, 0);
});

test("handle muutus, vana surnud → vajab redirecti", () => {
  const r = computeHandleDrift({
    prev: S({ p1: "vana-aa" }),
    curr: S({ p1: "uus-aa" }),
    liveHandles: SET(["uus-aa"]),
    redirects: new Map(),
  });
  assert.deepEqual(r.drifts, [{ id: "p1", from: "vana-aa", to: "uus-aa" }]);
});

test("handle muutus, AGA vana endiselt elus (teine toode) → EI redirecti (jagatud handle)", () => {
  const r = computeHandleDrift({
    prev: S({ p1: "jagatud-aa" }),
    curr: S({ p1: "uus-aa", p2: "jagatud-aa" }), // p2 kasutab nüüd vana handle'it
    liveHandles: SET(["uus-aa", "jagatud-aa"]),
    redirects: new Map(),
  });
  assert.equal(r.drifts.length, 0);
  assert.deepEqual(r.skippedLiveReuse, [{ id: "p1", from: "jagatud-aa", to: "uus-aa" }]);
});

test("redirect juba olemas õigele sihile → idempotentne vahele", () => {
  const r = computeHandleDrift({
    prev: S({ p1: "vana-aa" }),
    curr: S({ p1: "uus-aa" }),
    liveHandles: SET(["uus-aa"]),
    redirects: S({ "vana-aa": "uus-aa" }),
  });
  assert.equal(r.drifts.length, 0);
});

test("redirect olemas, aga osutab VANALE sihile → paranda (emitib)", () => {
  const r = computeHandleDrift({
    prev: S({ p1: "vana-aa" }),
    curr: S({ p1: "uus2-aa" }),
    liveHandles: SET(["uus2-aa"]),
    redirects: S({ "vana-aa": "uus1-aa" }), // vananenud siht
  });
  assert.deepEqual(r.drifts, [{ id: "p1", from: "vana-aa", to: "uus2-aa" }]);
});

test("uus toode (polnud eile) → pole handle-muutus, 0 triivi", () => {
  const r = computeHandleDrift({
    prev: S({ p1: "a-aa" }),
    curr: S({ p1: "a-aa", p2: "uus-toode-bb" }),
    liveHandles: SET(["a-aa", "uus-toode-bb"]),
    redirects: new Map(),
  });
  assert.equal(r.drifts.length, 0);
});

test("kustutatud toode (kadus curr-ist) → ignoreeri (ei iter curr'i)", () => {
  const r = computeHandleDrift({
    prev: S({ p1: "a-aa", p2: "b-bb" }),
    curr: S({ p1: "a-aa" }), // p2 kustutatud
    liveHandles: SET(["a-aa"]),
    redirects: new Map(),
  });
  assert.equal(r.drifts.length, 0);
});

// ── buildProductHandleRedirectSQL (SSoT literaal-twin) ──
test("SQL-builder: 3 lauset, õige tabel", () => {
  const sql = buildProductHandleRedirectSQL({ fromHandle: "vana-x", toHandle: "uus-x", reason: "reslug" });
  assert.match(sql, /INSERT INTO product_handle_redirect/);
  assert.match(sql, /ON CONFLICT \(from_handle\) DO UPDATE/);
  assert.match(sql, /UPDATE product_handle_redirect SET to_handle/);
  assert.match(sql, /DELETE FROM product_handle_redirect WHERE from_handle = to_handle/);
  assert.equal(sql.split(";").filter((s) => s.trim()).length, 3);
});

test("SQL-builder: self → tühi string (no-op)", () => {
  assert.equal(buildProductHandleRedirectSQL({ fromHandle: "x", toHandle: "x" }), "");
});

test("SQL-builder: escapib ühekordse jutumärgi", () => {
  const sql = buildProductHandleRedirectSQL({ fromHandle: "o'hara", toHandle: "uus", reason: "reslug" });
  assert.match(sql, /'o''hara'/);
});
