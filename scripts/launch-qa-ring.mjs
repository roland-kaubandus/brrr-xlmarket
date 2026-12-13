#!/usr/bin/env node
/**
 * launch-qa-ring.mjs — LAUNCH-QA kliendi-teekonna täisring (READ-ONLY, finding-only).
 *
 * Käib läbi kogu kliendi teekonna MÕLEMAS keeles (et, en): avaleht → kategooriad → L1 → L2 → L3
 * → otsing → tootelehe (PDP). Iga sammu kohta kogub:
 *   - HTTP-staatus · TTFB (responseStart) · FCP · LCP · DOMContentLoaded · load
 *   - konsooli-vead (error) · ebaõnnestunud päringud (4xx/5xx) · katkised pildid (naturalWidth=0)
 *   - võtme-elemendi olemasolu (teekonna-spetsiifiline: tootevõre / H1 / otsingu-tulemused)
 *
 * EI muuda midagi (ainult GET brauseriga) → EI võta stack-lukku. Self-signed → ignoreHTTPSErrors.
 * Interaktiivne korv→kassa→Montonio ring = staging-smoke S5–S16 (eraldi, ära korda siin).
 *
 * KASUTUS: node scripts/launch-qa-ring.mjs [--out reports/launch-qa-ring-<stamp>.json]
 */
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(ROOT, "storefront/"));
const { chromium } = require("playwright");

const args = process.argv.slice(2);
const argv = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const BASE = process.env.QA_SMOKE_URL || "https://staging.xlmarket.ee";
const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const OUT = argv("--out", path.join(ROOT, `reports/launch-qa-ring-${stamp}.json`));

// Teekonna-sammud (reaalsed staging-handle'id). key-element = mida oodata lehel.
const L1 = "v4-tooriistad-ja-tarvikud";
const L2 = "v4-tooriistad-ja-tarvikud-kasitooriistad";
const L3 = "v4-tooriistad-ja-tarvikud-kasitooriistad-kruustangid";
const PDP = "vevor-commercial-meat-tenderizer-heavy-duty-stainless-steel-meat-tende-sdrnj5ycyzlqqtaf7v0";
const SEARCH = "kruustangid";

function steps(loc) {
  return [
    { name: "avaleht", url: `${BASE}/${loc}`, expect: "a[href*='/kategooriad/']" },
    { name: "kategooriad", url: `${BASE}/${loc}/kategooriad`, expect: "a[href*='/kategooriad/']" },
    { name: "L1", url: `${BASE}/${loc}/kategooriad/${L1}`, expect: "a[href*='/kategooriad/']" },
    { name: "L2", url: `${BASE}/${loc}/kategooriad/${L2}`, expect: "a[href*='/kategooriad/']" },
    { name: "L3", url: `${BASE}/${loc}/kategooriad/${L3}`, expect: "a[href*='/toode/']" },
    { name: "otsing", url: `${BASE}/${loc}/otsing?q=${encodeURIComponent(SEARCH)}`, expect: "a[href*='/toode/']" },
    { name: "PDP", url: `${BASE}/${loc}/toode/${PDP}`, expect: "h1" },
  ];
}

async function measure(ctx, step, loc) {
  const page = await ctx.newPage();
  const consoleErrors = [];
  const failedReq = [];
  page.on("console", (m) => { if (m.type() === "error") consoleErrors.push(m.text().slice(0, 160)); });
  page.on("response", (r) => { const s = r.status(); if (s >= 400) failedReq.push(`${s} ${r.url().replace(BASE, "").slice(0, 100)}`); });
  const rec = { loc, step: step.name, url: step.url.replace(BASE, "") };
  // LCP observer ENNE navigatsiooni (buffered → püüab suurima paint'i)
  await page.addInitScript(() => {
    window.__lcp = 0;
    try {
      new PerformanceObserver((list) => { const e = list.getEntries(); window.__lcp = e[e.length - 1].startTime; })
        .observe({ type: "largest-contentful-paint", buffered: true });
    } catch {}
  });
  try {
    const resp = await page.goto(step.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    rec.status = resp ? resp.status() : 0;
    await page.waitForLoadState("networkidle", { timeout: 8000 }).catch(() => {});
    await page.waitForTimeout(400); // lase LCP-observeril settida
    // perf-mõõdikud
    const perf = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] || {};
      const fcp = performance.getEntriesByName("first-contentful-paint")[0];
      const lcp = window.__lcp || 0;
      return {
        ttfb: Math.round(nav.responseStart || 0),
        fcp: fcp ? Math.round(fcp.startTime) : 0,
        lcp: Math.round(lcp),
        dcl: Math.round(nav.domContentLoadedEventEnd || 0),
        load: Math.round(nav.loadEventEnd || 0),
      };
    });
    Object.assign(rec, perf);
    // võtme-element
    rec.keyEl = await page.locator(step.expect).count().catch(() => 0);
    // katkised pildid
    rec.brokenImgs = await page.evaluate(() => {
      let n = 0;
      document.querySelectorAll("img").forEach((img) => { if (img.complete && img.naturalWidth === 0 && img.src) n++; });
      return n;
    });
    rec.consoleErrors = [...new Set(consoleErrors)].slice(0, 6);
    rec.failedReq = [...new Set(failedReq)].slice(0, 6);
  } catch (e) {
    rec.status = rec.status || 0;
    rec.error = (e.message || "").slice(0, 120);
  }
  await page.close().catch(() => {});
  return rec;
}

const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const results = [];
for (const loc of ["et", "en"]) {
  const ctx = await browser.newContext({ ignoreHTTPSErrors: true, userAgent: "xlm-launch-qa-ring", viewport: { width: 1440, height: 900 } });
  for (const s of steps(loc)) { const r = await measure(ctx, s, loc); results.push(r); console.error(`[${loc}] ${s.name}: ${r.status} ttfb=${r.ttfb}ms lcp=${r.lcp}ms key=${r.keyEl} imgX=${r.brokenImgs} err=${(r.consoleErrors||[]).length} 4xx=${(r.failedReq||[]).length}`); }
  await ctx.close();
}
await browser.close();

writeFileSync(OUT, JSON.stringify(results, null, 2));

// --- leiud ---
const findings = [];
for (const r of results) {
  if (r.status !== 200) findings.push(`${r.loc} ${r.step}: HTTP ${r.status}${r.error ? " (" + r.error + ")" : ""}`);
  else if (!r.keyEl) findings.push(`${r.loc} ${r.step}: võtme-element puudub (${r.url})`);
  if ((r.brokenImgs || 0) > 0) findings.push(`${r.loc} ${r.step}: ${r.brokenImgs} katkist pilti`);
  if ((r.consoleErrors || []).length) findings.push(`${r.loc} ${r.step}: konsooli-viga → ${r.consoleErrors[0]}`);
  if ((r.failedReq || []).length) findings.push(`${r.loc} ${r.step}: 4xx/5xx → ${r.failedReq[0]}`);
  if ((r.lcp || 0) > 2500) findings.push(`${r.loc} ${r.step}: LCP ${r.lcp}ms (>2500 — aeglane)`);
}
console.log("\n=== LAUNCH-QA RING — perf (ms) ===");
console.log("loc  step        status  TTFB   FCP    LCP    DCL    load   key imgX err 4xx");
for (const r of results) {
  console.log(
    `${r.loc.padEnd(4)} ${String(r.step).padEnd(11)} ${String(r.status).padEnd(6)} ${String(r.ttfb||"-").padStart(5)} ${String(r.fcp||"-").padStart(6)} ${String(r.lcp||"-").padStart(6)} ${String(r.dcl||"-").padStart(6)} ${String(r.load||"-").padStart(6)} ${String(r.keyEl??"-").padStart(3)} ${String(r.brokenImgs??"-").padStart(4)} ${String((r.consoleErrors||[]).length).padStart(3)} ${String((r.failedReq||[]).length).padStart(3)}`
  );
}
console.log(`\n=== LEIUD: ${findings.length} ===`);
for (const f of findings) console.log("• " + f);
console.log(`\nNDJSON: ${OUT}`);
console.log(findings.length ? `RING: ${findings.length} leidu` : "RING: 0 leidu — kõik roheline");
