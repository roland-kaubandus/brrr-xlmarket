#!/usr/bin/env node
/** dims-reconcile.test.mjs — determinist-tuuma testid (puhas, ilma LLM-ita). */
import assert from "node:assert";
import {
  toMm, parseTripStr, sane, near, maxRatio, mdToMm, tripToDimObj,
  reconcileDimsDet, applyDimsVerdict, reconcileDimsFull,
} from "./dims-reconcile.mjs";

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; }
  catch (e) { fail++; console.error(`✗ ${name}\n  ${e.message}`); }
}

// ── ühik ──
t("toMm units", () => {
  assert.equal(toMm(10, "cm"), 100);
  assert.equal(toMm(1, "m"), 1000);
  assert.equal(toMm(1, "inch"), 25.4);
  assert.equal(toMm(5, "mm"), 5);
  assert.equal(toMm(10, undefined), 100); // default cm
});

// ── parse ──
t("parseTripStr labeled mm", () => {
  const r = parseTripStr("Size: 1133 x 360 x 765 mm");
  assert.equal(r.labeled, true);
  assert.equal(r.label, "Size");
  assert.deepEqual(r.vals, [1133, 360, 765]);
  assert.equal(r.unit, "mm");
  assert.deepEqual(r.mm, [360, 765, 1133]); // sorted
});
t("parseTripStr unlabeled cm + ×", () => {
  const r = parseTripStr("87 × 43.5 × 15.5 cm");
  assert.equal(r.labeled, false);
  assert.deepEqual(r.mm, [155, 435, 870]);
});
t("parseTripStr rejects zero", () => assert.equal(parseTripStr("0 x 10 x 20 cm"), null));

// ── sanity ──
t("sane normal box", () => assert.equal(sane([155, 435, 870]), true));
t("sane rejects strip (<5mm axis)", () => assert.equal(sane([0.56, 16, 1650]), false));
t("sane rejects coverage m-scale (>6000)", () => assert.equal(sane([850, 3040, 6100]), false));
t("sane rejects extreme aspect", () => assert.equal(sane([10, 20, 2000]), false)); // 2000/10=200>30

// ── võrdlused ──
t("near within 10%", () => assert.equal(near([100, 200, 300], [105, 195, 310]), true));
t("near rejects >10%", () => assert.equal(near([100, 200, 300], [100, 200, 400]), false));
t("maxRatio", () => assert.equal(maxRatio([100, 200, 400], [100, 200, 100]).toFixed(1), "4.0"));

// ── mdToMm ──
t("mdToMm sorts + unit", () => {
  const m = mdToMm({ high: 15.5, wide: 43.5, long: 87, unit: "cm" });
  assert.deepEqual(m.mm, [155, 435, 870]);
  assert.equal(m.sane, true);
});
t("mdToMm null on missing axis", () => assert.equal(mdToMm({ high: 10, wide: 0, long: 5, unit: "cm" }), null));

// ── tripToDimObj (L x W x H konventsioon) ──
t("tripToDimObj maps last=high", () => {
  const r = parseTripStr("Size: 1133 x 360 x 765 mm");
  assert.deepEqual(tripToDimObj(r), { high: 765, wide: 360, long: 1133, unit: "mm" });
});

// ── DETERMINIST stsenaariumid ──
t("det: md agrees raw → keep", () => {
  const p = { dimensions: { high: 76.5, wide: 36, long: 113.3, unit: "cm" }, description: "Size: 1133 x 360 x 765 mm" };
  const d = reconcileDimsDet(p);
  assert.equal(d.action, "keep");
  assert.equal(d.source, "agree");
});
t("det: record-stand md≠Size (sorted mr=2.3≤3) → Size wins", () => {
  // md 87×43.5×15.5 cm [155,435,870] vs Size 1133×360×765 mm [360,765,1133]; sorted mr=2.3 → determinist Size võidab
  const p = { dimensions: { high: 15.5, wide: 43.5, long: 87, unit: "cm" }, description: "Product Size: 1133 x 360 x 765 mm / 44.61 x 14.17 x 30.12 inch" };
  const d = reconcileDimsDet(p);
  assert.equal(d.action, "replace");
  assert.equal(d.source, "size_line");
  assert.deepEqual(d.dims, { high: 765, wide: 360, long: 1133, unit: "mm" }); // õige toote-mõõt
});
t("det: md vs Size truly huge gap (coverage) → judge", () => {
  // md 50×30×20 cm [200,300,500] vs labeled "Area: 2000 x 2000 x 1200 mm" sorted mr>3 → judge
  const p = { dimensions: { high: 50, wide: 30, long: 20, unit: "cm" }, description: "Coverage: 2000 x 2000 x 1200 mm" };
  const d = reconcileDimsDet(p);
  assert.equal(d.action, "judge");
  assert.equal(d.source, "size_vs_md");
});
t("det: carton md ~1.2× Size → Size wins (replace)", () => {
  const p = { dimensions: { high: 90, wide: 50, long: 120, unit: "cm" }, description: "Size: 1000 x 420 x 760 mm" };
  const d = reconcileDimsDet(p);
  assert.equal(d.action, "replace");
  assert.equal(d.source, "size_line");
  assert.deepEqual(d.dims, { high: 760, wide: 420, long: 1000, unit: "mm" });
});
t("det: labeled Size, no md → replace", () => {
  const p = { dimensions: null, description: "Size: 500 x 300 x 200 mm" };
  const d = reconcileDimsDet(p);
  assert.equal(d.action, "replace");
  assert.equal(d.source, "size_line");
});
t("det: md sane, no raw → keep md_only", () => {
  const p = { dimensions: { high: 50, wide: 30, long: 20, unit: "cm" }, description: "no size here" };
  const d = reconcileDimsDet(p);
  assert.equal(d.action, "keep");
  assert.equal(d.source, "md_only");
});
t("det: md insane, no sane raw → null (hide)", () => {
  const p = { dimensions: { high: 0.2, wide: 0.1, long: 0.3, unit: "cm" }, description: "no triple" };
  const d = reconcileDimsDet(p);
  assert.equal(d.action, "null");
});
t("det: md insane, sane raw exists → judge", () => {
  const p = { dimensions: { high: 0.2, wide: 0.1, long: 0.3, unit: "cm" }, description: "Size: 500 x 300 x 200 mm" };
  const d = reconcileDimsDet(p);
  assert.equal(d.action, "judge");
});
t("det: no md, no raw → keep none", () => {
  const d = reconcileDimsDet({ dimensions: null, description: "nothing" });
  assert.equal(d.action, "keep");
  assert.equal(d.source, "none");
});
t("det: unlabeled sane raw disagrees md → judge", () => {
  const p = { dimensions: { high: 50, wide: 30, long: 20, unit: "cm" }, description: "5000 x 3000 x 2000 mm" };
  const d = reconcileDimsDet(p);
  assert.equal(d.action, "judge");
  assert.equal(d.source, "md_vs_unlabeled");
});

// ── kohtuniku väljund (fail-closed) ──
t("applyDimsVerdict uncertain → null", () => {
  assert.equal(applyDimsVerdict({ uncertain: true, why: "x" }).action, "null");
});
t("applyDimsVerdict missing axes → null", () => {
  assert.equal(applyDimsVerdict({ uncertain: false, high: 10, why: "x" }).action, "null");
});
t("applyDimsVerdict valid → replace", () => {
  const r = applyDimsVerdict({ uncertain: false, high: 765, wide: 360, long: 1133, unit: "mm", why: "ok" });
  assert.equal(r.action, "replace");
  assert.deepEqual(r.dims, { high: 765, wide: 360, long: 1133, unit: "mm" });
});

// ── reconcileDimsFull orkestreerimine (võlts-kohtunik) ──
await (async () => {
  // det=keep → kohtunikku EI kutsuta
  let called = 0;
  const r1 = await reconcileDimsFull({ dimensions: { high: 50, wide: 30, long: 20, unit: "cm" }, description: "x" }, async () => { called++; return null; });
  t("full: non-judge skips judge", () => { assert.equal(r1.action, "keep"); assert.equal(called, 0); assert.equal(r1.judged, false); });

  // det=judge + kohtunik valib → replace
  const p = { dimensions: { high: 50, wide: 30, long: 20, unit: "cm" }, description: "Coverage: 2000 x 2000 x 1200 mm" };
  const r2 = await reconcileDimsFull(p, async () => ({ uncertain: false, high: 50, wide: 30, long: 20, unit: "cm", why: "md on toode" }));
  t("full: judge picks → replace", () => { assert.equal(r2.action, "replace"); assert.equal(r2.judged, true); });

  // det=judge + kohtunik ebakindel → null (peida)
  const r3 = await reconcileDimsFull(p, async () => ({ uncertain: true, why: "ei tea" }));
  t("full: judge uncertain → null", () => { assert.equal(r3.action, "null"); });

  // det=judge + kohtunik viskab vea → fail-closed null
  const r4 = await reconcileDimsFull(p, async () => { throw new Error("api down"); });
  t("full: judge error → null (fail-closed)", () => { assert.equal(r4.action, "null"); assert.equal(r4.source, "judge_error"); });
})();

console.log(`\ndims-reconcile.test: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
