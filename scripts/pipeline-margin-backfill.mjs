#!/usr/bin/env node
/**
 * pipeline-margin-backfill.mjs — MARGINAALI-BACKFILL (variant 1: 0 HINNAMUUTUST).
 *
 * MIKS: tellimuste-vaade (B.6) + marginaali-analüüs vajab iga toote marginaali. Enamikul
 *   toodetel pole veel price_history.margin rida (ainult reprice-cycle kirjutab margini; baseline-
 *   backfill kirjutas margini-ta read). See skript arvutab marginaali PRAEGUSE hinna juures
 *   (müügihinda EI muuda) värske feedi kulu vastu ja jäädvustab price_history'sse.
 *
 *   margin = 1 − cost_net / retail_net_current
 *     retail_net_current = praegune_gross / (1 + sell_vat_rate)   (hind on KM-sisene)
 *     cost_net           = computeRetail(feed MAP) → sama SSoT mis reprice
 *
 * HIND EI MUUTU: skript EI kirjuta KUNAGI price.amount — ainult price_history rida
 *   (amount = praegune hind muutumatuna, source='margin-backfill', margin=arvutatud).
 *
 * SIHT: tooted, millel pole veel marginaali (prev_margin IS NULL). Idempotentne.
 * UNDO:  DELETE FROM price_history WHERE source='margin-backfill';
 *
 * Kasutus:
 *   node scripts/pipeline-margin-backfill.mjs [--dry|--execute] [--feed <xlsx>]
 *   Vaikimisi = --dry (raport, EI kirjuta). Ilma --feed = konteineri värske /data/vevor-571.xlsx.
 *   DB-write → stack-lukk (HARD RULE #9). DRY EI lukusta. LLM-i EI kasuta (kulu-väravat pole).
 */
import XLSX from "xlsx";
import { execSync } from "node:child_process";
import { computeRetail, loadPricingRules } from "./lib/pricing-engine.mjs";
import { parsePrice } from "./lib/cost-engine.mjs";
import { resolveFeedXlsx } from "./lib/feed-source.mjs";
import { acquireStackLock } from "./lib/stack-lock.mjs";

const argv = process.argv;
const argVal = (n, d) => { const i = argv.indexOf(n); return i > 0 ? argv[i + 1] : d; };
const EXECUTE = argv.includes("--execute");
const DRY = !EXECUTE;

const SELL_VAT = loadPricingRules().sell_vat_rate || 0.24;

const feedRes = resolveFeedXlsx({ explicitPath: argVal("--feed", null) });
const FEED = feedRes.path;

if (EXECUTE) {
  try { acquireStackLock({ holder: "pipeline-margin-backfill", waitMs: Number(process.env.XL_DBWRITE_WAIT_MS) || 60_000 }); }
  catch (e) { console.error(`🔒 stack-lukk (deploy käib?): ${e.message}`); process.exit(1); }
}

const getDB = () => execSync("docker ps --format '{{.Names}}' | grep '^db-k33g' | head -1", { encoding: "utf8" }).trim();
const q = (sql, tuplesOnly = true) => execSync(
  `docker exec -i ${getDB()} psql -U xlmarket -d xlmarket ${tuplesOnly ? "-tA" : "-A"} -v ON_ERROR_STOP=1 -f -`,
  { input: sql, encoding: "utf8", maxBuffer: 1 << 30 });

console.log(`=== MARGIN-BACKFILL (${DRY ? "DRY-RUN" : "EXECUTE"}) — feed ${FEED.split("/").pop()} `
  + `(allikas=${feedRes.source}, ${feedRes.ageDays.toFixed(1)}p vana) | sell_vat ${(SELL_VAT * 100).toFixed(0)}% | status: published+draft ===`);

// --- FEED → cost_net per SKU (sama SSoT mis reprice) -------------------------
const wb = XLSX.readFile(FEED);
const raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
const feedCost = new Map();
for (const r of raw) {
  const sku = String(r["SKU"] || "").trim(); if (!sku) continue;
  const price = parsePrice(r["MAP (Minimum Advertised Price)"] || r["after coupon price"]); if (!price) continue;
  const weight = parseFloat(r["Product weight(KG)"]) || 0;
  const res = computeRetail({ priceRaw: price, supplierId: "vevor", weight });
  if (res && res.cost_net > 0) feedCost.set(sku, res.cost_net);
}
console.log(`Feed SKU (cost_net'iga): ${feedCost.size}`);

// --- DB: praegused hinnad + kas marginaal juba olemas ------------------------
const rows = q(`SELECT jsonb_build_object('variant_id',pv.id,'product_id',p.id,
    'sku',p.metadata->>'vevor_sku','cents',pr.amount,'status',p.status,
    'prev_margin',(SELECT h.margin FROM price_history h WHERE h.variant_id=pv.id AND h.margin IS NOT NULL
                   ORDER BY h.changed_at DESC LIMIT 1))::text
  FROM product p
  JOIN product_variant pv ON pv.product_id=p.id
  JOIN product_variant_price_set pvps ON pvps.variant_id=pv.id
  JOIN price pr ON pr.price_set_id=pvps.price_set_id AND pr.currency_code='eur'
  WHERE p.deleted_at IS NULL AND p.status IN ('published','draft') AND p.metadata->>'vevor_sku' IS NOT NULL`)
  .trim().split("\n").filter(l => l.startsWith("{")).map(l => JSON.parse(l));

const targets = [];       // backfill-siht: marginaal puudub + cost olemas
let haveMargin = 0, noFeed = 0, noPrice = 0, negative = 0;
const dist = { "<0": 0, "0-10": 0, "10-20": 0, "20-30": 0, "30-40": 0, ">=40": 0 };

for (const row of rows) {
  const gross = Number(row.cents);
  const cost = feedCost.get(row.sku);
  if (!gross) { noPrice++; continue; }
  if (cost == null) { noFeed++; continue; }
  const retailNet = (gross / 100) / (1 + SELL_VAT);
  const margin = 1 - cost / retailNet;        // 0.130 = 13%
  if (row.prev_margin != null) { haveMargin++; continue; }
  const rec = { ...row, gross, cost, margin };
  targets.push(rec);
  const p = margin * 100;
  if (p < 0) { negative++; dist["<0"]++; }
  else if (p < 10) dist["0-10"]++;
  else if (p < 20) dist["10-20"]++;
  else if (p < 30) dist["20-30"]++;
  else if (p < 40) dist["30-40"]++;
  else dist[">=40"]++;
}

const marginsSorted = targets.map(t => t.margin).sort((a, b) => a - b);
const median = marginsSorted.length ? marginsSorted[Math.floor(marginsSorted.length / 2)] : 0;
const avg = marginsSorted.length ? marginsSorted.reduce((s, m) => s + m, 0) / marginsSorted.length : 0;

console.log(`\nKokku published+draft VEVOR-toodet:  ${rows.length}`);
console.log(`Marginaal JUBA olemas (skip):        ${haveMargin}`);
console.log(`Feedist puudu (cost_net puudub):     ${noFeed}`);
console.log(`Hinnata (gross=0):                   ${noPrice}`);
console.log(`BACKFILL-SIHT (marginaal puudub):    ${targets.length}`);
console.log(`\nMARGINAALI JAOTUS (siht-tooted):`);
for (const [k, v] of Object.entries(dist)) console.log(`   ${k.padEnd(8)} ${v}`);
console.log(`   min ${(marginsSorted[0] * 100 || 0).toFixed(1)}%  mediaan ${(median * 100).toFixed(1)}%  keskm ${(avg * 100).toFixed(1)}%  max ${((marginsSorted.at(-1) || 0) * 100).toFixed(1)}%`);
if (negative) console.log(`\n⚠️  NEGATIIVNE MARGINAAL (hind alla kulu): ${negative} toodet — vaata üle (ei blokeeri backfilli, salvestab tõese negatiivse).`);

// 5 näidist (segu: odav/keskmine/kallis)
console.log(`\n── 5 NÄIDIST (hind EI muutu, ainult marginaal jäädvustatakse) ──`);
const sample = [...targets].sort((a, b) => a.gross - b.gross);
const picks = sample.length ? [0, 0.25, 0.5, 0.75, 1].map(f => sample[Math.min(sample.length - 1, Math.round(f * (sample.length - 1)))]) : [];
for (const u of picks)
  console.log(`   ${String(u.sku).padEnd(24)} hind €${(u.gross / 100).toFixed(2).padStart(9)} (muutumatu) | kulu €${u.cost.toFixed(2).padStart(8)} | marginaal ${(u.margin * 100).toFixed(1)}% [${u.status}]`);

console.log(`\nHINNAMUUTUSI: 0 (skript EI kirjuta KUNAGI price.amount — ainult price_history.margin).`);

if (DRY) {
  console.log(`\n[DRY-RUN] EI kirjutatud. ${targets.length} marginaali valmis backfilliks.`);
  process.exit(0);
}

// ============================ EXECUTE ========================================
q(`ALTER TABLE price_history ADD COLUMN IF NOT EXISTS margin numeric;`, false);
let written = 0;
const CH = 400;
for (let i = 0; i < targets.length; i += CH) {
  const batch = targets.slice(i, i + CH);
  const sql = ["BEGIN;"];
  for (const t of batch)
    sql.push(`INSERT INTO price_history(variant_id,product_id,currency_code,amount,changed_at,source,margin)
      VALUES ('${t.variant_id}','${t.product_id}','eur',${t.gross},now(),'margin-backfill',${t.margin});`);
  sql.push("COMMIT;");
  q(sql.join("\n"), false);
  written += batch.length;
}
console.log(`\n✅ MARGIN-BACKFILL: ${written} marginaali price_history'sse (source='margin-backfill', hind muutumatu).`);
console.log(`UNDO: docker exec -i $(docker ps --format '{{.Names}}'|grep '^db-k33g'|head -1) psql -U xlmarket -d xlmarket -c "DELETE FROM price_history WHERE source='margin-backfill';"`);
