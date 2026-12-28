#!/usr/bin/env node
// pro-discount-impact.mjs — MOODUL 4: PRO-allahindluse HINNAMÕJU-ANALÜÜS (READ-ONLY, DRY).
//
// MIKS: enne kui admin muudab tarnija PRO-allahindlust (discount_value), peab nägema
//   mõju marginaalile ja hindadele KOGU elava kataloogi peal (Tarmo: "näita marginaali-mõju
//   2% vs 5% — hindu EI muuda ilma GO-ta"). See skript EI KIRJUTA midagi — ainult arvutab.
//
// Kaks vaadet iga stsenaariumi kohta (nt 0.02 vs praegune 0.05):
//   (A) HOIAME HINNA: kui PRO-tase muutub aga me EI reprice'i → kulu muutub, marginaal
//       muutub praeguse (poes oleva) hinna peal. Näitab € kasumi-mõju.
//   (B) REPRICE: kui arvutame hinnad uue allahindlusega ümber → kliendi hind muutub.
//       Näitab keskmist/summa hinna-muutust (Omnibus-relevants).
//
// Kasutus:
//   node scripts/pro-discount-impact.mjs [--supplier vevor] [--discounts 0.02,0.05]
//     [--status published|all] [--feed <xlsx>] [--json <fail>]
//   Vaikimisi: vevor, praegune yaml-allahindlus + 0.02, ainult published.
//
// DB: docker exec db-k33g psql (host; hostil pole pg-porti). LLM-i EI kasuta. Stack-lukku EI võta (read-only).

import XLSX from "xlsx";
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { computeRetail } from "./lib/pricing-engine.mjs";
import { getSupplier, parsePrice } from "./lib/cost-engine.mjs";
import { resolveFeedXlsx } from "./lib/feed-source.mjs";

const argv = process.argv;
const argVal = (n, d) => { const i = argv.indexOf(n); return i > 0 ? argv[i + 1] : d; };

const SUPPLIER = argVal("--supplier", "vevor");
const STATUS = argVal("--status", "published"); // published | all
const JSON_OUT = argVal("--json", null);

const supplier = getSupplier(SUPPLIER);
const YAML_DISCOUNT = Number(supplier.discount_value) || 0;

// Stsenaariumid: --discounts "0.02,0.05" — vaikimisi yaml-väärtus + 0.02 (kui erineb).
let DISCOUNTS = (argVal("--discounts", "") || "")
  .split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n >= 0 && n < 1);
if (!DISCOUNTS.length) {
  DISCOUNTS = YAML_DISCOUNT === 0.02 ? [0.02, 0.05] : [0.02, YAML_DISCOUNT];
}
DISCOUNTS = [...new Set(DISCOUNTS)].sort((a, b) => a - b);

const getDB = () => execSync("docker ps --format '{{.Names}}' | grep -E '^db-k33g' | grep -v worker | head -1", { encoding: "utf8" }).trim();
const q = (sql) => execSync(
  `docker exec -i ${getDB()} psql -U xlmarket -d xlmarket -tA -v ON_ERROR_STOP=1 -f -`,
  { input: sql, encoding: "utf8", maxBuffer: 1 << 30 });

const eur = (cents) => (cents / 100).toLocaleString("et-EE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (x) => (x * 100).toFixed(2) + "%";
const pp = (x) => (x >= 0 ? "+" : "") + (x * 100).toFixed(2) + " pp";

// --- 1) Feed: MAP + kaal per SKU ---------------------------------------------
const feedRes = resolveFeedXlsx({ explicitPath: argVal("--feed", null) });
const wb = XLSX.readFile(feedRes.path);
const raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
const feed = new Map();
for (const r of raw) {
  const sku = String(r["SKU"] || "").trim();
  if (!sku) continue;
  const price = parsePrice(r["MAP (Minimum Advertised Price)"] || r["after coupon price"]);
  if (!price) continue;
  const weight = parseFloat(r["Product weight(KG)"]) || 0;
  feed.set(sku, { price, weight });
}

// --- 2) DB: praegused poes olevad hinnad (sent) per SKU ----------------------
const statusFilter = STATUS === "all" ? "" : "AND p.status = 'published'";
const dbRows = JSON.parse(q(`SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'sku', p.metadata->>'vevor_sku', 'cents', pr.amount, 'status', p.status)), '[]'::jsonb)
  FROM product p
  JOIN product_variant pv ON pv.product_id = p.id
  JOIN product_variant_price_set pvps ON pvps.variant_id = pv.id
  JOIN price pr ON pr.price_set_id = pvps.price_set_id AND pr.currency_code = 'eur' AND pr.deleted_at IS NULL
  WHERE p.metadata->>'vevor_sku' IS NOT NULL AND p.deleted_at IS NULL ${statusFilter}`).trim() || "[]");

const current = new Map();
for (const r of dbRows) if (r.sku && r.cents != null) current.set(String(r.sku), Number(r.cents));

// --- 3) Arvuta iga stsenaariumi kohta (engine = SSoT, discountOverride) -------
// Jaga markup-astme kaupa (band_variable = cost_net). "Praegune hind" = DB sent (eeldus:
// viimane reprice jooksis yaml-allahindlusega). Mõlemad vaated allpool.
function scenario(discount) {
  const byTier = new Map(); // rule_id → agregaat
  const tot = { n: 0, curGross: 0, costNet: 0, repriceGross: 0, grossProfitKeep: 0, grossProfitReprice: 0 };
  for (const [sku, curCents] of current) {
    const f = feed.get(sku);
    if (!f) continue; // feedis puudu → ei hinnata
    const r = computeRetail({ priceRaw: f.price, supplierId: SUPPLIER, weight: f.weight, discountOverride: discount });
    if (!r) continue;
    const sellVat = r.sell_vat_rate ?? 0.24;
    // (A) HOIAME HINNA: praegune bruto hind, aga kulu = selle stsenaariumi cost_net.
    const curNet = curCents / 100 / (1 + sellVat);
    const gpKeep = curNet - r.cost_net;             // kasum ühiku kohta, kui hinda ei muuda
    // (B) REPRICE: hind arvutatakse ümber selle allahindlusega.
    const gpReprice = r.retail_net - r.cost_net;
    const key = r.rule_id || `markup-${r.markup}`;
    if (!byTier.has(key)) byTier.set(key, { rule_id: key, markup: r.markup, n: 0, curGross: 0, costNet: 0, repriceGross: 0, gpKeep: 0, gpReprice: 0 });
    const b = byTier.get(key);
    b.n++; b.curGross += curCents / 100; b.costNet += r.cost_net; b.repriceGross += r.retail_gross; b.gpKeep += gpKeep; b.gpReprice += gpReprice;
    tot.n++; tot.curGross += curCents / 100; tot.costNet += r.cost_net; tot.repriceGross += r.retail_gross;
    tot.grossProfitKeep += gpKeep; tot.grossProfitReprice += gpReprice;
  }
  return { discount, byTier: [...byTier.values()].sort((a, b) => a.markup - b.markup), tot };
}

const scenarios = DISCOUNTS.map(scenario);

// --- 4) Raport ---------------------------------------------------------------
const lines = [];
const P = (s = "") => lines.push(s);
P(`# PRO-allahindluse hinnamõju — ${SUPPLIER.toUpperCase()}`);
P();
P(`- **Analüüsi kuupäev:** ${new Date().toISOString().slice(0, 16).replace("T", " ")}`);
P(`- **Tarnija:** ${SUPPLIER} · yaml discount_value = **${pct(YAML_DISCOUNT)}** (praegune)`);
P(`- **Feed:** ${feedRes.path.split("/").pop()} (allikas ${feedRes.source}, ${feedRes.ageDays.toFixed(1)}p vana), ${feed.size} SKU hinnaga`);
P(`- **Kataloog:** staatus=${STATUS}, ${current.size} toodet hinnaga DB-s, neist feedis = ${scenarios[0].tot.n}`);
P(`- **Stsenaariumid:** ${DISCOUNTS.map(pct).join(" · ")}`);
P();
P(`> **READ-ONLY** — see analüüs EI MUUDA hindu. Valem: MAP ÷(1+0.22) ×(1−allahindlus) = kulu → ×markup = neto → ×1.24 = bruto.`);
P(`> Marginaal% = 1 − 1/markup (sõltub astmest; allahindlus mõjutab astet band_variable=cost_net lähedal piiridele).`);
P();

// Kokkuvõte-tabel
P(`## Kokkuvõte (kogu kataloog)`);
P();
P(`| Allahindlus | Σ kulu (neto) | Σ kasum HOIAME HINNA | Σ kasum REPRICE | Σ hind REPRICE | hinna-muutus vs praegu |`);
P(`|---|--:|--:|--:|--:|--:|`);
const baseGross = scenarios[0].tot.curGross; // praegune Σ bruto (sama kõigis — DB-st)
for (const s of scenarios) {
  const t = s.tot;
  const priceDelta = (t.repriceGross - baseGross) / baseGross;
  P(`| **${pct(s.discount)}**${s.discount === YAML_DISCOUNT ? " (praegune)" : ""} | ${eur(t.costNet * 100)} € | ${eur(t.grossProfitKeep * 100)} € | ${eur(t.grossProfitReprice * 100)} € | ${eur(t.repriceGross * 100)} € | ${pp(priceDelta)} |`);
}
P();
P(`- **Σ praegune bruto (poes):** ${eur(baseGross * 100)} €`);
P(`- **HOIAME HINNA** = kasum, kui PRO-tase on see, aga me EI muuda poe-hinda (marginaal-erosioon/võit praeguse hinna peal).`);
P(`- **REPRICE** = kui arvutame hinnad selle allahindlusega ümber (marginaal taastub astme järgi, kliendi-hind muutub).`);
P();

// Astmete kaupa — iga stsenaarium
for (const s of scenarios) {
  P(`## Astmete kaupa — allahindlus ${pct(s.discount)}${s.discount === YAML_DISCOUNT ? " (praegune)" : ""}`);
  P();
  P(`| Aste (rule_id) | markup | marginaal% | tooteid | Σ kulu | Σ hind (reprice) |`);
  P(`|---|--:|--:|--:|--:|--:|`);
  for (const b of s.byTier) {
    const margin = b.markup ? 1 - 1 / b.markup : 0;
    P(`| ${b.rule_id} | ${b.markup.toFixed(2)} | ${pct(margin)} | ${b.n} | ${eur(b.costNet * 100)} € | ${eur(b.repriceGross * 100)} € |`);
  }
  P();
}

// Võrdlus-delta (kui täpselt 2 stsenaariumi)
if (scenarios.length === 2) {
  const [a, b] = scenarios;
  const dCost = b.tot.costNet - a.tot.costNet;
  const dProfitKeep = b.tot.grossProfitKeep - a.tot.grossProfitKeep;
  const dPriceReprice = b.tot.repriceGross - a.tot.repriceGross;
  P(`## Vahe: ${pct(a.discount)} → ${pct(b.discount)}`);
  P();
  P(`- **Kulu-vahe (Σ neto):** ${eur(dCost * 100)} € (${dCost >= 0 ? "kallim" : "odavam"} ${pct(b.discount)} juures)`);
  P(`- **Kasumi-vahe HOIAME HINNA:** ${eur(dProfitKeep * 100)} € — nii palju kasumit ${dProfitKeep >= 0 ? "VÕIDAME" : "KAOTAME"}, kui PRO-tase on ${pct(b.discount)} aga hinda ei muuda.`);
  P(`- **Hinna-vahe REPRICE:** ${eur(dPriceReprice * 100)} € Σ bruto — kui reprice'ime ${pct(b.discount)} juurde, kliendi-hinnad ${dPriceReprice >= 0 ? "TÕUSEVAD" : "LANGEVAD"} kokku nii palju.`);
  P();
}

const out = lines.join("\n");
console.log(out);
if (JSON_OUT) {
  writeFileSync(JSON_OUT, JSON.stringify({ supplier: SUPPLIER, status: STATUS, yaml_discount: YAML_DISCOUNT, feed: feedRes.path, scenarios }, null, 2));
  console.error(`\nJSON → ${JSON_OUT}`);
}
