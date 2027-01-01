#!/usr/bin/env node
/**
 * en-pack-undo.mjs — pööra tagasi EN-paketi backfill-partii (HARD RULE #6: iga auto-tegu = undo).
 *
 * Loeb reports/en-pack-batches/<batch_id>.json (ledger.prev) ja taastab IGA puudutatud node'i:
 *   • taxonomy_node_translation (locale='en'): prev==null → DELETE; muidu UPDATE name=prev.
 *   • taxonomy_node_seo: prev==null → DELETE; muidu UPSERT prev-väärtustega (+ prev source_batch).
 *
 * Stack-lukk (DB-write, HARD RULE #9), transaktsioon. --dry = näita, ära kirjuta.
 *
 * Käsk: node scripts/en-pack-undo.mjs <batch_id> [--dry]
 *       node scripts/en-pack-undo.mjs --file reports/en-pack-batches/<id>.json [--dry]
 */
import fs from "node:fs";
import { execSync } from "node:child_process";
import { acquireStackLock } from "./lib/stack-lock.mjs";

const REPO = "/opt/xlmarket-github";
const argv = process.argv.slice(2);
const DRY = argv.includes("--dry");
const fileArg = argv[argv.indexOf("--file") + 1];
const batchId = argv.find(a => !a.startsWith("--") && a !== fileArg);
const ledgerFile = (argv.includes("--file") && fileArg) ? fileArg : `${REPO}/reports/en-pack-batches/${batchId}.json`;
if (!fs.existsSync(ledgerFile)) { console.error(`🔴 ledger puudub: ${ledgerFile}`); process.exit(1); }
const L = JSON.parse(fs.readFileSync(ledgerFile, "utf8"));
const prev = L.prev || {};
const handles = Object.keys(prev);
console.log(`🧯 EN-UNDO batch=${L.batch_id} · ${handles.length} node'i${DRY ? " [DRY]" : ""}`);
if (!handles.length) { console.log("midagi tagasi pöörata (prev tühi — DRY-jooks?)"); process.exit(0); }

const DB = execSync("docker ps --format '{{.Names}}' | grep -E '^db-k33g' | head -1", { encoding: "utf8" }).trim();
const sq = (s) => `'${String(s ?? "").replace(/'/g, "''")}'`;
const sqN = (s) => s == null ? "NULL" : sq(s);

const stmts = [];
let delTr = 0, updTr = 0, delSeo = 0, restSeo = 0;
for (const h of handles) {
  const p = prev[h];
  const id = p.node_id;
  if (p.tr == null) { stmts.push(`DELETE FROM taxonomy_node_translation WHERE node_id=${sq(id)} AND locale='en';`); delTr++; }
  else { stmts.push(`UPDATE taxonomy_node_translation SET name=${sq(p.tr)}, updated_at=NOW() WHERE node_id=${sq(id)} AND locale='en';`); updTr++; }
  // ROW-PER-LOCALE (HARD #14): p.seo = massiiv ridu [{locale,description,tagline,source_batch,seo_gate_pass}] VÕI null.
  // Taasta = kustuta KÕIK node'i read + sisesta prev-read tagasi. Null = backfill lõi rea → undo DELETE kõik.
  // TAGASIÜHILDUVUS: vana ledger (objekt {description_et,...}) → teisenda ridadeks.
  let seoRows = p.seo;
  if (seoRows && !Array.isArray(seoRows)) {
    const o = seoRows; seoRows = [];
    if (o.description_et != null || o.tagline_et != null) seoRows.push({ locale: "et", description: o.description_et, tagline: o.tagline_et, source_batch: o.source_batch, seo_gate_pass: true });
    if (o.description_en != null || o.tagline_en != null) seoRows.push({ locale: "en", description: o.description_en, tagline: o.tagline_en, source_batch: o.source_batch, seo_gate_pass: true });
  }
  stmts.push(`DELETE FROM taxonomy_node_seo WHERE node_id=${sq(id)};`);
  if (seoRows == null || seoRows.length === 0) { delSeo++; }
  else {
    const vals = seoRows.map(r => `(${sq(id)}, ${sq(r.locale)}, ${sqN(r.description)}, ${sqN(r.tagline)}, ${sqN(r.source_batch)}, ${r.seo_gate_pass == null ? "NULL" : (r.seo_gate_pass ? "true" : "false")})`);
    stmts.push(`INSERT INTO taxonomy_node_seo (node_id, locale, description, tagline, source_batch, seo_gate_pass) VALUES ${vals.join(", ")};`);
    restSeo++;
  }
}
console.log(`  translation: ${delTr} DELETE · ${updTr} taasta | seo: ${delSeo} DELETE · ${restSeo} taasta`);
if (DRY) { console.log("[DRY] ei kirjuta. Esimesed laused:\n" + stmts.slice(0, 4).join("\n")); process.exit(0); }

const release = acquireStackLock({ holder: "en-pack-undo", waitMs: Number(process.env.XL_DBWRITE_WAIT_MS) || 60_000 });
try {
  execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -v ON_ERROR_STOP=1 --single-transaction`,
    { input: stmts.join("\n"), stdio: ["pipe", "inherit", "inherit"] });
  console.log(`✅ UNDO valmis (${stmts.length} lauset). NB: jooksuta genyM + gen-category-tree + deploy, et nav taastuks.`);
} finally { release(); }
