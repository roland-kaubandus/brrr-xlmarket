// Kaalu-leke LÕPP-PÜHKIMINE (deterministlik, 0 LLM) — jooksutada PÄRAST kaal-backfill-2026-12-31.
// Siht: specs.kaal.v, mis võrdub pealkirja KANDEVÕIME/VÕIMSUS/MAHU numbriga VÕI on ebausutav (>> bruto),
//   JA kirjelduses puudub "Net Weight" label (ei kinnita) → CLEAR NULL (ohutu vaikimisi, HARD #6).
//   NW-label-kinnitatud VÕI usutav plain-kaal (kang 15kg, alasi 60kg) JÄÄB puutumata.
// Undo: append xl_kaal_undo (batch kaal-sweep-2026-12-31). Re-skänn + kahtlaste nimekirja täiendus.
// HARD #9: stack-lukk. HARD #5: sama parseNetWeightKg moodul mis backfill+hook.
import { execSync } from "node:child_process";
import fs from "node:fs";
import { parseNetWeightKg } from "./lib/net-weight.mjs";
import { acquireStackLock } from "./lib/stack-lock.mjs";

const DRY = !process.argv.includes("--execute");
const TS = "2026-12-31";
const BATCH = "kaal-sweep-2026-12-31";
let DB = execSync(`docker ps --format '{{.Names}}'|grep -E '^db-k33g'|grep -v worker|head -1`, { encoding: "utf8" }).trim();
const psqlAt = (sql) => execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -At -f -`, { encoding: "utf8", maxBuffer: 1 << 30, input: sql });
const psql = (sql) => execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -q -v ON_ERROR_STOP=1 -f -`, { encoding: "utf8", input: sql });

const LEAK_KW = /(capacity|\bload|loading|haul|\btow|towing|\btonn?e?s?\b|rated|\bholds?\b|\bsupports?\b|watt|\bhp\b|gallon|\bgal\b|\blit(?:er|re)s?\b)/i;
function capLeak(v, title) {
  if (!Number.isFinite(v) || v <= 0 || !title) return false;
  const re = /(\d+(?:[.,]\d+)?)/g; let m;
  while ((m = re.exec(title))) {
    const num = parseFloat(m[1].replace(",", "."));
    if (!Number.isFinite(num)) continue;
    if (Math.abs(num - v) / Math.max(v, 1) < 0.02) {
      const ctx = title.slice(Math.max(0, m.index - 14), m.index + m[0].length + 14);
      if (LEAK_KW.test(ctx)) return true;
    }
  }
  return false;
}

function readRows() {
  const raw = psqlAt(`
SELECT jsonb_build_object('id',p.id,'sku',p.metadata->>'vevor_sku','title',p.title,
  'desc',left(regexp_replace(p.description,E'[\\n\\r]+',' ','g'),6000),
  'kaal',p.metadata->'specs'->'kaal','wkg',p.metadata->>'weight_kg')::text
FROM product p WHERE p.deleted_at IS NULL AND p.metadata->'specs' ? 'kaal';`);
  const rows = [];
  for (const line of raw.trim().split("\n")) { if (line && line.startsWith("{")) { try { rows.push(JSON.parse(line)); } catch { /* */ } } }
  return rows;
}

function val(r) {
  const kv = r.kaal && typeof r.kaal === "object" ? r.kaal.v : r.kaal;
  return typeof kv === "number" ? kv : parseFloat(String(kv ?? "").replace(",", "."));
}

const rows = readRows();
const clearSet = [];
for (const r of rows) {
  const v = val(r);
  if (!Number.isFinite(v) || v <= 0) continue;            // juba NULL/puudub
  if (parseNetWeightKg(r.desc)) continue;                  // NW-label kinnitab → EI puutu
  const g = r.wkg != null ? parseFloat(String(r.wkg).replace(",", ".")) : NaN;
  const isCapLeak = capLeak(v, r.title);
  const implausible = (Number.isFinite(g) && g > 0 && v > g * 2 && v - g > 5) || (v > 300 && (!Number.isFinite(g) || g <= 0 || v > g * 2));
  if (isCapLeak || implausible) {
    clearSet.push({ id: r.id, sku: r.sku, old: v, wkg: r.wkg, title: String(r.title || "").slice(0, 55), why: isCapLeak ? "kandevõime/võimsuse-lekk" : "ebausutav (>> bruto)" });
  }
}

console.log(`Kaal-leke-sweep ${TS}${DRY ? " [DRY]" : " [EXECUTE]"} | DB=${DB}`);
console.log(`Tooteid specs.kaal-iga: ${rows.length} | CLEAR→NULL kandidaate: ${clearSet.length}`);
for (const c of clearSet.slice(0, 20)) console.log(`  ${c.sku}: ${c.old} → NULL [${c.why}] | ${c.title}`);
if (clearSet.length > 20) console.log(`  … (+${clearSet.length - 20})`);

if (DRY) { console.log(`\n[DRY] valmis. EXECUTE: --execute`); process.exit(0); }
if (!clearSet.length) { console.log("Midagi pühkida — valmis."); process.exit(0); }

const lock = acquireStackLock({ holder: "kaal-leak-sweep", waitMs: 60000 });
if (!lock) { console.error("stack-lukk hõivatud (deploy käib?) — katkesta."); process.exit(1); }
try {
  // undo-snapshot (append)
  psql(`CREATE TABLE IF NOT EXISTS xl_kaal_undo(product_id text, old_kaal jsonb, batch text, created_at timestamptz DEFAULT now());`);
  const snap = ["BEGIN;"];
  for (const c of clearSet) snap.push(`INSERT INTO xl_kaal_undo(product_id,old_kaal,batch) SELECT id, metadata->'specs'->'kaal', $S$${BATCH}$S$ FROM product WHERE id=$S$${c.id}$S$;`);
  snap.push("COMMIT;"); psql(snap.join("\n"));
  console.log(`Undo-snapshot: ${clearSet.length} rida → xl_kaal_undo (batch ${BATCH})`);
  // CLEAR
  const CH = 400;
  for (let i = 0; i < clearSet.length; i += CH) {
    const sql = ["BEGIN;"];
    for (const c of clearSet.slice(i, i + CH)) sql.push(`UPDATE product SET metadata=jsonb_set(metadata,'{specs,kaal}','null'::jsonb),updated_at=now() WHERE id=$S$${c.id}$S$;`);
    sql.push("COMMIT;"); psql(sql.join("\n"));
  }
  console.log(`CLEAR→NULL kirjutatud: ${clearSet.length}`);

  // täienda kahtlaste nimekirja
  const path = `reports/kaalu-kahtlased-${TS}.md`;
  let add = [`\n## Lõpp-pühkimine (kandevõime/võimsus-lekk + ebausutav → NULL), batch ${BATCH} — ${clearSet.length} toodet\n`, `| SKU | vana kaal | bruto wkg | põhjus | title |`, `|---|---|---|---|---|`];
  for (const c of clearSet) add.push(`| ${c.sku} | ${c.old} | ${c.wkg} | ${c.why} | ${c.title.replace(/\|/g, "/")} |`);
  fs.appendFileSync(path, add.join("\n") + "\n");
  console.log(`Nimekiri täiendatud: ${path}`);

  // re-skänn
  DB = execSync(`docker ps --format '{{.Names}}'|grep -E '^db-k33g'|grep -v worker|head -1`, { encoding: "utf8" }).trim();
  const after = readRows();
  let residual = 0;
  for (const r of after) { const v = val(r); if (parseNetWeightKg(r.desc)) continue; if (capLeak(v, r.title)) residual++; }
  console.log(`\n>>> RE-SKÄNN: kandevõime/võimsuse-lekk (NW-kinnituseta) jäänud = ${residual} (siht 0)`);
  fs.writeFileSync(`/tmp/claude-0/kaal-sweep-result-${TS}.json`, JSON.stringify({ cleared: clearSet.length, residual }, null, 1));
} finally { /* lukk vabaneb auto */ }
process.exit(0);
