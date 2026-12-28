#!/usr/bin/env node
// pipeline-reprice.mjs — feed-cron HINNA-samm [5]. HIND = ainus SSoT-erand (Tarmo 2026-07-24):
//   ostuhind muutub → jaehind muutub kaasa (computeRetail: kulu + astmed). EI puutu
//   kategooriaid/tõlkeid/specs/staatust. Ainus kirjutus = price.amount + price_history rida.
//
// STAATUS (2026-11-21, HARD RULE #5): hinnastab nii status='published' KUI 'draft' VEVOR-tooteid.
//   Põhjus: [3] import-new-drafts kirjutab AJUTISE platshoidja (flat MAP×1.15); autoriteetne
//   astmeline computeRetail oli varem ainult published'il → degrade-ööl jäi draft platshoidjale.
//   Nüüd kirjutatakse platshoidja SAMAL ÖÖL üle (draft'id ka updates-is) ENNE publitseerimist →
//   ÜKS autoriteetne valem (computeRetail), platshoidjat EI jäädvustata Omnibus-baseline'ina (vt loop).
//
// + OMNIBUS: iga muutus → price_history (30p madalaim tuletatav).
// + MARGINAALI-ALARM (DELTA): alarm kui uus marginaal langeb >= margin_alert_drop_pp
//   protsendipunkti vs EELMINE (price_history) marginaal — ka kui hind tõusis kaasa.
//   (Absoluutne läve annaks 5107 vale-alarmi — pooled juba 13% põhjal.)
//
// DB: docker exec db-k33g psql (host-run; hostil pole pg-porti). LLM-i EI kasuta.
// Kasutus:
//   node scripts/pipeline-reprice.mjs [--dry|--execute] [--feed <xlsx>] [--skus <fail>]
//   Vaikimisi = --dry (mõju-raport + alarmid, EI kirjuta). --skus = piira ainult loetletud SKU-dega
//   (üks SKU/rida; nt 12 uue draft'i sihitud backfill). Ilma --skus = kogu feed (öine [5]).
import XLSX from "xlsx";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { computeRetail, loadPricingRules } from "./lib/pricing-engine.mjs";
import { parsePrice } from "./lib/cost-engine.mjs";
import { resolveFeedXlsx } from "./lib/feed-source.mjs";

const argv = process.argv;
const argVal = (n, d) => { const i = argv.indexOf(n); return i > 0 ? argv[i + 1] : d; };
const EXECUTE = argv.includes("--execute");
const DRY = !EXECUTE;
// --skus <fail>: piira reprice ainult loetletud SKU-dega (sihitud backfill). Ilma = kogu feed.
const SKUS_FILE = argVal("--skus", null);
const SKU_FILTER = SKUS_FILE
  ? [...new Set(readFileSync(SKUS_FILE, "utf8").split("\n").map(s => s.trim()).filter(Boolean))]
  : null;
if (SKU_FILTER) {
  const bad = SKU_FILTER.filter(s => !/^[A-Za-z0-9._-]+$/.test(s));   // injektsiooni-värav (ainult SKU-tähed)
  if (bad.length) { console.error(`--skus: lubamatud SKU-d (${bad.length}): ${bad.slice(0, 5).join(", ")}`); process.exit(1); }
  if (!SKU_FILTER.length) { console.error("--skus: fail tühi"); process.exit(1); }
}
// HARD RULE #9: DB-write → stack-lukk (re-entrant: orkestraatori all no-op; standalone --execute kaitseb). DRY EI lukusta (Fix 3).
import { acquireStackLock } from "./lib/stack-lock.mjs";
if (EXECUTE) {
  try { acquireStackLock({ holder: "pipeline-reprice", waitMs: Number(process.env.XL_DBWRITE_WAIT_MS) || 60_000 }); }
  catch (e) { console.error(`🔒 stack-lukk (deploy käib?): ${e.message}`); process.exit(1); }
}
// VÄRSKE-FEEDI lahendaja + vananemis-värav: vaikimisi konteineri värske /data/vevor-571.xlsx;
// valitud fail > 2p vana → KUKUB LÄBI (loud), MITTE vaikne aegumine. Test-feed: FEED_ALLOW_STALE=1.
const _feedRes = resolveFeedXlsx({ explicitPath: argVal("--feed", null) });
const FEED = _feedRes.path;
const DROP_PP = (loadPricingRules().margin_alert_drop_pp ?? 5);   // config, mitte hardcode
const SLACK = process.env.SLACK_WEBHOOK_URL;

const getDB = () => execSync("docker ps --format '{{.Names}}' | grep '^db-k33g' | head -1", { encoding: "utf8" }).trim();
const q = (sql, tuplesOnly = true) => execSync(
  `docker exec -i ${getDB()} psql -U xlmarket -d xlmarket ${tuplesOnly ? "-tA" : "-A"} -v ON_ERROR_STOP=1 -f -`,
  { input: sql, encoding: "utf8", maxBuffer: 1 << 30 });
const marginOf = (markup) => markup ? (1 - 1 / markup) : 0;      // 1.15 → 0.130

// --- Moodul 4: efektiivne PRO-allahindlus (xl_setting > yaml) -----------------
// xl_setting key='pro_discount:vevor' VÕIDAB suppliers.yaml discount_value (admin-muudetav,
// ajalooga). Puudub/vigane (väljaspool 0..<1) → null → computeCost langeb yaml-ile tagasi.
// SSoT valideerimine (0..<1 + fallback) elab computeCost'is — siin ainult lugemine.
let PRO_DISCOUNT_OVERRIDE = null;
try {
  const v = q(`SELECT value_text FROM xl_setting WHERE key='pro_discount:vevor'`).trim();
  const n = Number(v);
  if (v && Number.isFinite(n) && n >= 0 && n < 1) PRO_DISCOUNT_OVERRIDE = n;
  console.log(`PRO-allahindlus (VEVOR): ${PRO_DISCOUNT_OVERRIDE != null ? (PRO_DISCOUNT_OVERRIDE * 100).toFixed(2) + "% (xl_setting)" : "yaml-default"}`);
} catch (e) {
  console.log(`PRO-allahindlus (VEVOR): yaml-default (xl_setting lugemata: ${String(e.message).split("\n")[0]})`);
}

// --- FEED → uus sent + markup per SKU ----------------------------------------
console.log(`=== REPRICE (${DRY ? "DRY-RUN" : "EXECUTE"}) — feed ${FEED.split("/").pop()} (allikas=${_feedRes.source}, ${_feedRes.ageDays.toFixed(1)}p vana) | alarm-läve ${DROP_PP}pp${SKU_FILTER ? ` | --skus ${SKU_FILTER.length}` : ""} | status: published+draft ===`);
const wb = XLSX.readFile(FEED);
const raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
const feedNew = new Map();
for (const r of raw) {
  const sku = String(r["SKU"] || "").trim(); if (!sku) continue;
  const price = parsePrice(r["MAP (Minimum Advertised Price)"] || r["after coupon price"]); if (!price) continue;
  const weight = parseFloat(r["Product weight(KG)"]) || 0;
  const res = computeRetail({ priceRaw: price, supplierId: "vevor", weight, discountOverride: PRO_DISCOUNT_OVERRIDE });
  if (res) feedNew.set(sku, { cents: res.amount_cents, markup: res.markup, margin: marginOf(res.markup) });
}
console.log(`Feed SKU (hinnaga): ${feedNew.size}`);

// --- DB: praegused eur-hinnad + eelmine marginaal (price_history) -------------
const rows = q(`SELECT jsonb_build_object('price_id',pr.id,'variant_id',pv.id,'product_id',p.id,
    'sku',p.metadata->>'vevor_sku','cents',pr.amount,'status',p.status,
    'prev_margin',(SELECT h.margin FROM price_history h WHERE h.variant_id=pv.id AND h.margin IS NOT NULL
                   ORDER BY h.changed_at DESC LIMIT 1),
    'has_hist',(SELECT count(*)>0 FROM price_history h WHERE h.variant_id=pv.id))::text
  FROM product p
  JOIN product_variant pv ON pv.product_id=p.id
  JOIN product_variant_price_set pvps ON pvps.variant_id=pv.id
  JOIN price pr ON pr.price_set_id=pvps.price_set_id AND pr.currency_code='eur'
  WHERE p.deleted_at IS NULL AND p.status IN ('published','draft') AND p.metadata->>'vevor_sku' IS NOT NULL
  ${SKU_FILTER ? `AND p.metadata->>'vevor_sku' IN (${SKU_FILTER.map(s => `'${s}'`).join(",")})` : ""}`)
  .trim().split("\n").filter(l => l.startsWith("{")).map(l => JSON.parse(l));

const updates = [], alarms = [], backfill = [];
let noFeed = 0, same = 0;
for (const row of rows) {
  const f = feedNew.get(row.sku);
  const old = Number(row.cents);
  let updated = false;
  if (f && old) {
    const pct = (f.cents - old) / old * 100;
    if (Math.abs(pct) < 0.5) { same++; }                        // hind ei liigu
    else {
      const u = { ...row, old, neu: f.cents, markup: f.markup, margin: f.margin, pct };
      updates.push(u);
      updated = true;
      // DELTA-alarm: eelmine marginaal olemas JA langus >= läve
      const prev = row.prev_margin == null ? null : Number(row.prev_margin);
      if (prev != null && (prev - f.margin) * 100 >= DROP_PP)
        alarms.push({ sku: row.sku, prev, neu: f.margin, dropPp: ((prev - f.margin) * 100).toFixed(1), oldE: old, newE: f.cents });
    }
  } else if (!f) { noFeed++; }                                  // churn feedist → EI puutu
  // BASELINE-BACKFILL: ainult kui puudub ajalugu JA toodet EI uuendata sel jooksul.
  // 🛑 OMNIBUS-KAITSE: värske draft kannab importeri PLATSHOIDJA-hinda (feed MAP×1.15);
  // reprice asendab autoriteetse computeRetail'iga → see toode ON `updates`-is. Platshoidja-
  // hinda EI TOHI baseline'ina jäädvustada — seda ei pakutud KUNAGI avalikult (draft, Meilis
  // puudu) → Omnibus näitaks võltssoodustust. Uuendatava toote reprice-cycle rida ON ta baseline.
  if (!row.has_hist && !updated) backfill.push(row);
}

const up = updates.filter(u => u.pct > 0).length;
console.log(`Olemasolevaid eur-hinnaga:  ${rows.length}`);
console.log(`Feedist puudu (churn):      ${noFeed}`);
console.log(`Sama (<0.5%):               ${same}`);
const upDraft = updates.filter(u => u.status === "draft").length;
console.log(`UUENDATAKSE:                ${updates.length}  (kallineb ${up} / odavneb ${updates.length - up}) | draft ${upDraft} / published ${updates.length - upDraft}`);
console.log(`Ilma price_history baseline'ita (backfill vaja): ${backfill.length}`);
console.log(`\n🔔 MARGINAALI-ALARM (langus >=${DROP_PP}pp vs eelmine): ${alarms.length}`);
for (const a of alarms.slice(0, 10))
  console.log(`   ${a.sku.padEnd(24)} marginaal ${(a.prev * 100).toFixed(1)}% → ${(a.neu * 100).toFixed(1)}% (−${a.dropPp}pp) | €${(a.oldE / 100).toFixed(2)}→€${(a.newE / 100).toFixed(2)}`);

// --skus (sihitud backfill): näita iga SKU vana→uus (audit; dry JA execute)
if (SKU_FILTER) {
  console.log(`\n── per-SKU vana→uus (${updates.length}) ──`);
  for (const u of [...updates].sort((a, b) => a.neu - b.neu))
    console.log(`   ${u.sku.padEnd(24)} €${(u.old / 100).toFixed(2).padStart(8)} → €${(u.neu / 100).toFixed(2).padStart(8)}  (${u.pct > 0 ? "+" : ""}${u.pct.toFixed(1)}% | markup ${u.markup} | marginaal ${(u.margin * 100).toFixed(1)}%) [${u.status}]`);
}

if (DRY) { console.log(`\n[DRY-RUN] EI kirjutatud. ${updates.length} hinda + ${backfill.length} baseline valmis.`); process.exit(0); }

// ============================ EXECUTE ========================================
q(`ALTER TABLE price_history ADD COLUMN IF NOT EXISTS margin numeric;`, false);

// (1) BASELINE-BACKFILL: ajaloota toodete praegune hind ajalukku (Omnibus 30p-min terviklikkus).
// EI sisalda sel jooksul uuendatavaid tooteid (nt värsked draftid) — need saavad reprice-cycle
// rea, mis ON nende baseline; platshoidja-hinda ei jäädvustata (vt loop-kommentaar ülal).
if (backfill.length) {
  const sql = ["BEGIN;"];
  for (const b of backfill)
    sql.push(`INSERT INTO price_history(variant_id,product_id,currency_code,amount,changed_at,source)
      VALUES ('${b.variant_id}','${b.product_id}','eur',${Number(b.cents)},now(),'baseline-backfill');`);
  sql.push("COMMIT;");
  q(sql.join("\n"), false);
  console.log(`\n✓ Baseline-backfill: ${backfill.length} toodet price_history'sse.`);
}

// (2) HINNA-UUENDUS + price_history rida (uus marginaal). Ainus price.amount kirjutus.
if (updates.length) {
  const CH = 400;
  for (let i = 0; i < updates.length; i += CH) {
    const batch = updates.slice(i, i + CH);
    const sql = ["BEGIN;"];
    for (const u of batch) {
      sql.push(`UPDATE price SET amount=${u.neu},updated_at=now() WHERE id='${u.price_id}';`);
      sql.push(`INSERT INTO price_history(variant_id,product_id,currency_code,amount,changed_at,source,margin)
        VALUES ('${u.variant_id}','${u.product_id}','eur',${u.neu},now(),'reprice-cycle',${u.margin});`);
    }
    sql.push("COMMIT;");
    q(sql.join("\n"), false);
  }
  console.log(`✅ UUENDATUD: ${updates.length} hinda + price_history read.`);
}

// (3) Marginaali-alarm Slack'i
if (alarms.length && SLACK) {
  const txt = [`🔔 XLM reprice: ${alarms.length} toodet marginaal langes >=${DROP_PP}pp`];
  for (const a of alarms.slice(0, 12)) txt.push(`• ${a.sku}: ${(a.prev * 100).toFixed(1)}%→${(a.neu * 100).toFixed(1)}% (−${a.dropPp}pp)`);
  await fetch(SLACK, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: txt.join("\n") }) });
  console.log("✓ Marginaali-alarm Slack'i saadetud.");
}
console.log(`\nVALMIS. HIND = ainus muudetud väli. Kategooriad/tõlked/specs/status PUUTUMATA.`);
