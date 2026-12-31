// scripts/kaal-backfill-2026-12-31.mjs
// Kaalu-vastuolu parandus (Tarmo GO 2026-12-31, hübriid): specs.kaal.v parandus.
//   DETERMINISTLIK: kirjelduse "Net Weight" label → kaal.v (lb→kg), $0.
//   KOHTUNIK (two-tier Haiku→Opus): tooted ILMA Net Weight label'ita + KAHTLANE kaal → tõeline neto.
//   weight_kg (bruto/pakendiga) JÄÄB PUUTUMATA (õige saatmiskaal, hinna+Google-feed SSoT).
// Undo: xl_kaal_undo tabel (snapshot enne kirjutust). Re-skänn lõpus. Kahtlased → eraldi nimekiri.
//   Leaked + kohtunik-ebakindel → kaal NULL (ohutu vaikimisi, HARD #6; väldib vale neto kuvamist).
//
// HARD #5: sama transform (lib/net-weight.mjs) mis öine hook. HARD #9: stack-lukk (ei --dry).
// HARD #15: kohtunik cost-cap (--cost-cap, vaikimisi $5), two-tier (Haiku mass → Opus ebakindel).
//
// Käsk:  node scripts/kaal-backfill-2026-12-31.mjs --dry
//        set -a; . /opt/eumotors-tasks/.env; set +a; node scripts/kaal-backfill-2026-12-31.mjs --execute [--cost-cap 5] [--no-judge]

import { execSync } from "node:child_process";
import fs from "node:fs";
import { parseNetWeightKg, isKaalSuspicious, cleanDirtyKaalValue } from "./lib/net-weight.mjs";
import { callMessages } from "./lib/llm-client.mjs";
import { acquireStackLock } from "./lib/stack-lock.mjs";

const DRY = !process.argv.includes("--execute");
const NO_JUDGE = process.argv.includes("--no-judge");
const capArg = process.argv.indexOf("--cost-cap");
const COST_CAP = capArg >= 0 ? parseFloat(process.argv[capArg + 1]) : 5;
const TS = "2026-12-31";
const HAIKU = "claude-haiku-4-5-20251001";
const OPUS = "claude-opus-4-8";
// hinnad $/1M (in,out)
const PRICE = { [HAIKU]: [1, 5], [OPUS]: [5, 25] };

const getDB = () => execSync("docker ps --format '{{.Names}}' | grep '^db-k33g' | grep -v worker | head -1", { encoding: "utf8" }).trim();
let DB = getDB();
const psql = (sql) => execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -q -v ON_ERROR_STOP=1 -f -`, { input: sql, encoding: "utf8", maxBuffer: 1 << 30 });
const psqlAt = (sql) => execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -At -f -`, { input: sql, encoding: "utf8", maxBuffer: 1 << 30 });

// LEAK = kaal.v võrdub pealkirja KANDEVÕIME/KOORMUS/VÕIMSUS/MAHU numbriga (mitte toote enda kaaluga).
//   Plain "15 KG"/"60 kg" pealkirjas = toote ENDA kaal (õige netokaal) → EI ole lekk; seega kg/lb/weight VÄLJAS.
const LEAK_KW = /(capacity|\bload|loading|haul|\btow|towing|\btonn?e?s?\b|rated|\bholds?\b|\bsupports?\b|watt|\bhp\b|gallon|\bgal\b|\blit(?:er|re)s?\b)/i;
function titleLeak(kaalV, title) {
  const v = typeof kaalV === "number" ? kaalV : parseFloat(String(kaalV ?? "").replace(",", "."));
  if (!Number.isFinite(v) || v <= 0 || !title) return false;
  const re = /(\d+(?:[.,]\d+)?)/g; let m;
  while ((m = re.exec(title))) {
    const num = parseFloat(m[1].replace(",", "."));
    if (!Number.isFinite(num)) continue;
    if (Math.abs(num - v) / Math.max(v, 1) < 0.02) {
      const ctx = title.slice(Math.max(0, m.index - 12), m.index + m[0].length + 12);
      if (LEAK_KW.test(ctx)) return true;
    }
  }
  return false;
}
const r2 = (n) => Math.round(n * 100) / 100;
const kaalObj = (kg) => ({ v: kg, d: `${kg} kg` });

async function readRows() {
  const raw = psqlAt(`
SELECT jsonb_build_object('id',p.id,'sku',p.metadata->>'vevor_sku','title',p.title,
  'desc',left(regexp_replace(p.description,E'[\\n\\r]+',' ','g'),6000),
  'kaal',p.metadata->'specs'->'kaal','wkg',p.metadata->>'weight_kg')::text
FROM product p WHERE p.deleted_at IS NULL AND p.metadata->'specs' ? 'kaal';`);
  const rows = [];
  for (const line of raw.trim().split("\n")) { if (line && line.startsWith("{")) { try { rows.push(JSON.parse(line)); } catch { /* */ } } }
  return rows;
}

function classify(rows) {
  const det = [], detSame = [], judgeSet = [], dirty = [], okNoNw = [];
  let zero = 0, leak = 0;
  for (const r of rows) {
    const kaalRaw = r.kaal && typeof r.kaal === "object" ? r.kaal.v : r.kaal;
    const grossKg = r.wkg != null ? parseFloat(String(r.wkg).replace(",", ".")) : NaN;
    const curV = typeof kaalRaw === "number" ? kaalRaw : parseFloat(String(kaalRaw ?? "").replace(",", "."));
    const isDirty = typeof kaalRaw === "string" && /[a-z]/i.test(kaalRaw);
    if (isDirty) dirty.push(r);
    if (!Number.isFinite(curV) || curV <= 0) zero++;
    const leaked = titleLeak(curV, r.title);
    if (leaked) leak++;
    r._leaked = leaked; r._grossKg = grossKg; r._curV = curV;
    const nw = parseNetWeightKg(r.desc);
    if (nw) {
      if (!Number.isFinite(curV) || Math.abs(curV - nw.kg) / Math.max(nw.kg, 0.1) >= 0.03) det.push({ ...r, newKg: nw.kg });
      else detSame.push(r);
    } else if (isDirty) {
      const cleaned = cleanDirtyKaalValue(kaalRaw);
      if (cleaned != null) det.push({ ...r, newKg: cleaned, dirtyFix: true }); else judgeSet.push(r);
    } else if (isKaalSuspicious(curV, leaked, grossKg)) judgeSet.push(r);
    else okNoNw.push(r);
  }
  return { det, detSame, judgeSet, dirty, okNoNw, zero, leak };
}

function reportClassify(c, label) {
  console.log(`\n--- KLASSIFIKATSIOON ${label} ---`);
  console.log(`zero/puudub: ${c.zero} | title-leak: ${c.leak} | räpane: ${c.dirty.length}`);
  console.log(`DETERMINISTLIK muuta: ${c.det.length} (dirty-fix ${c.det.filter(d => d.dirtyFix).length}) | NW juba õige: ${c.detSame.length}`);
  console.log(`KOHTUNIK: ${c.judgeSet.length} | ei NW, usutav→jäta: ${c.okNoNw.length}`);
}

// batch UPDATE: updates=[{id, kaal(obj|null)}]
function writeKaal(updates) {
  if (!updates.length) return;
  const CH = 400;
  for (let i = 0; i < updates.length; i += CH) {
    const chunk = updates.slice(i, i + CH);
    const sql = ["BEGIN;"];
    for (const u of chunk) {
      const val = u.kaal === null ? "null" : JSON.stringify(u.kaal).replace(/\$/g, "");
      sql.push(`UPDATE product SET metadata=jsonb_set(metadata,'{specs,kaal}',$S$${val}$S$::jsonb),updated_at=now() WHERE id=$S$${u.id}$S$;`);
    }
    sql.push("COMMIT;");
    psql(sql.join("\n"));
  }
}

// ------------- JUDGE -------------
let spend = 0, haikuN = 0, opusN = 0, capHit = false;
function addCost(model, usage) {
  const [pin, pout] = PRICE[model] || [0, 0];
  spend += (usage.input_tokens / 1e6) * pin + (usage.output_tokens / 1e6) * pout;
}
async function judgeOne(model, r) {
  const prompt = `Oled toote-kaalu ekstraktor. Anna toote TEGELIK NETO-kaal (toode ise, ILMA pakendita), kilogrammides.
REEGLID:
- Loe AINULT title + kirjeldus. Võta kaal, mis on tekstis SELGELT öeldud toote enda kaaluna.
- EI tohi võtta: max-koormus/kandevõime (load/capacity), haagisekaal (towing), võimsus (W/HP), mahu arv (L/gal), mõõtmed.
- Kui neto-kaal EI ole selgelt öeldud → kg=null (ÄRA oleta pealkirja numbrist).
- lb/lbs → kg (×0.4536). Kui on antud nii lb kui kg, võta kg.
Väljasta AINULT JSON: {"kg": <arv või null>, "confidence": "high"|"med"|"low", "reason": "<lühi>"}
TOODE:
title: ${r.title}
kirjeldus: ${(r.desc || "").slice(0, 1500)}`;
  const { json } = await callMessages({ apiKey: process.env.ANTHROPIC_API_KEY, task: "kaal-judge", body: { model, max_tokens: 200, messages: [{ role: "user", content: prompt }] } });
  if (model === HAIKU) haikuN++; else opusN++;
  addCost(model, json.usage);
  const txt = json.content?.[0]?.text || "";
  const m = txt.match(/\{[\s\S]*\}/);
  let o = {}; try { o = JSON.parse(m ? m[0] : "{}"); } catch { /* */ }
  const kg = typeof o.kg === "number" && Number.isFinite(o.kg) && o.kg > 0 && o.kg < 2000 ? r2(o.kg) : null;
  return { kg, confidence: o.confidence || "low", reason: String(o.reason || "").slice(0, 120) };
}

(async () => {
  console.log(`Kaal-backfill ${TS}${DRY ? " [DRY]" : " [EXECUTE]"} | DB=${DB} | cost-cap $${COST_CAP}${NO_JUDGE ? " | NO-JUDGE" : ""}`);
  let rows = await readRows();
  console.log(`Tooteid specs.kaal-iga: ${rows.length}`);
  const c = classify(rows);
  reportClassify(c, "ALGUS");
  console.log(`\n--- DETERMINISTLIK näited ---`);
  for (const d of c.det.slice(0, 6)) { const old = d.kaal && typeof d.kaal === "object" ? d.kaal.v : d.kaal; console.log(`  ${d.sku}: ${JSON.stringify(old)} → ${d.newKg} kg [${d.title.slice(0, 48)}]`); }

  if (DRY) { console.log(`\n[DRY] valmis. EXECUTE: --execute`); process.exit(0); }

  if (!process.env.ANTHROPIC_API_KEY && !NO_JUDGE) { console.error("ANTHROPIC_API_KEY puudub (kohtunik vajab). Lae .env või --no-judge."); process.exit(1); }

  // HARD #9 stack-lukk
  const lock = acquireStackLock({ holder: "kaal-backfill", waitMs: 60000 });
  if (!lock) { console.error("stack-lukk hõivatud (deploy käib?) — katkesta."); process.exit(1); }

  try {
    // 0) undo-snapshot tabel
    psql(`CREATE TABLE IF NOT EXISTS xl_kaal_undo(product_id text, old_kaal jsonb, batch text, created_at timestamptz DEFAULT now());`);
    const batchId = `kaal-${TS}`;
    // snapshot kõigile, keda puudutame (det + judgeSet)
    const touchIds = [...c.det.map(d => d.id), ...c.judgeSet.map(d => d.id)];
    for (let i = 0; i < touchIds.length; i += 400) {
      const chunk = touchIds.slice(i, i + 400);
      const sql = ["BEGIN;"];
      for (const id of chunk) sql.push(`INSERT INTO xl_kaal_undo(product_id,old_kaal,batch) SELECT id,metadata->'specs'->'kaal',$S$${batchId}$S$ FROM product WHERE id=$S$${id}$S$;`);
      sql.push("COMMIT;"); psql(sql.join("\n"));
    }
    console.log(`Undo-snapshot: ${touchIds.length} rida → xl_kaal_undo (batch ${batchId})`);

    // 1) DETERMINISTLIK
    writeKaal(c.det.map(d => ({ id: d.id, kaal: kaalObj(d.newKg) })));
    console.log(`DETERMINISTLIK kirjutatud: ${c.det.length}`);

    // 2) KOHTUNIK (two-tier)
    const uncertain = []; const judgeWrites = []; let clearedLeak = 0;
    if (!NO_JUDGE) {
      const CONC = 6; let idx = 0; const set = c.judgeSet;
      await Promise.all(Array.from({ length: CONC }, async () => {
        while (idx < set.length) {
          const k = idx++; const r = set[k];
          if (capHit || spend >= COST_CAP) { capHit = true; uncertain.push({ r, kg: null, confidence: "cap", reason: "cost-cap" }); continue; }
          let res;
          try { res = await judgeOne(HAIKU, r); } catch (e) { uncertain.push({ r, kg: null, confidence: "err", reason: String(e.message).slice(0, 60) }); continue; }
          if (res.kg != null && res.confidence === "high") { judgeWrites.push({ id: r.id, kaal: kaalObj(res.kg), r, res, tier: "haiku" }); continue; }
          // eskaleeri Opus (ebakindel VÕI null)
          if (spend >= COST_CAP) { capHit = true; uncertain.push({ r, kg: res.kg, confidence: res.confidence, reason: "cost-cap enne Opus" }); continue; }
          let ores;
          try { ores = await judgeOne(OPUS, r); } catch (e) { uncertain.push({ r, kg: res.kg, confidence: res.confidence, reason: "opus-err " + String(e.message).slice(0, 40) }); continue; }
          if (ores.kg != null && (ores.confidence === "high" || ores.confidence === "med")) judgeWrites.push({ id: r.id, kaal: kaalObj(ores.kg), r, res: ores, tier: "opus" });
          else uncertain.push({ r, kg: ores.kg, confidence: ores.confidence, reason: ores.reason });
        }
      }));
      writeKaal(judgeWrites.map(w => ({ id: w.id, kaal: w.kaal })));
      // ebakindel + praegu leaked → CLEAR (ohutu vaikimisi, HARD #6): väldi vale neto kuvamist
      const clearList = uncertain.filter(u => u.r._leaked).map(u => ({ id: u.r.id, kaal: null }));
      writeKaal(clearList); clearedLeak = clearList.length;
    }
    console.log(`KOHTUNIK: kirjutatud ${judgeWrites.length} (haiku ${judgeWrites.filter(w => w.tier === "haiku").length} / opus ${judgeWrites.filter(w => w.tier === "opus").length}) | ebakindel ${uncertain.length} (neist leaked→NULL ${clearedLeak}) | Haiku-kutseid ${haikuN} Opus ${opusN} | kulu $${spend.toFixed(3)}${capHit ? " [CAP-HIT]" : ""}`);

    // 3) kahtlaste nimekiri
    const md = [`# Kaalu kahtlased — ${TS}`, ``, `Kohtunik ei suutnud kindlalt tuvastada neto-kaalu. weight_kg (bruto) jääb puutumata; leaked-väärtused tühjendatud (NULL).`, ``, `Kokku: ${uncertain.length} | cost-cap $${COST_CAP}, kulu $${spend.toFixed(3)}${capHit ? " (CAP tabatud)" : ""}`, ``, `| SKU | praegu kaal | wkg (bruto) | leaked→NULL | kindlus | põhjus | title |`, `|---|---|---|---|---|---|---|`];
    for (const u of uncertain) {
      const old = u.r.kaal && typeof u.r.kaal === "object" ? u.r.kaal.v : u.r.kaal;
      md.push(`| ${u.r.sku} | ${JSON.stringify(old)} | ${u.r.wkg} | ${u.r._leaked ? "JAH" : "-"} | ${u.confidence} | ${(u.reason || "").replace(/\|/g, "/")} | ${(u.r.title || "").slice(0, 50).replace(/\|/g, "/")} |`);
    }
    fs.writeFileSync(`reports/kaalu-kahtlased-${TS}.md`, md.join("\n") + "\n");
    console.log(`Kahtlaste nimekiri: reports/kaalu-kahtlased-${TS}.md (${uncertain.length})`);

    // 4) RE-SKÄNN
    DB = getDB();
    rows = await readRows();
    const c2 = classify(rows);
    reportClassify(c2, "PÄRAST");
    console.log(`\n>>> title-leak: ${c.leak} → ${c2.leak}  (siht 0)`);
    console.log(`>>> VALMIS. Muudetud kokku: ${c.det.length + judgeWrites.length + clearedLeak} (det ${c.det.length} + kohtunik ${judgeWrites.length} + leaked-clear ${clearedLeak}) | kahtlasi nimekirjas ${uncertain.length} | kohtuniku-kulu $${spend.toFixed(3)}`);
    fs.writeFileSync(`/tmp/claude-0/kaal-result-${TS}.json`, JSON.stringify({ det: c.det.length, judgeWrites: judgeWrites.length, clearedLeak, uncertain: uncertain.length, leakBefore: c.leak, leakAfter: c2.leak, spend: +spend.toFixed(3), haikuN, opusN, capHit }, null, 1));
  } finally {
    // stack-lukk vabaneb auto (trap llm-client/stack-lock exit-handler'is)
  }
  process.exit(0);
})();
