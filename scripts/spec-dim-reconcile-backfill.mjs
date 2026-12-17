// SPEC↔DIMS ÜHIKU-RECONCILE BACKFILL — olemasolev korpus, ühekordne. DETERMINISTLIK, $0 (EI LLM).
// Parandab spec-väljade kuva-ühiku (.d), mis läheb vastuollu autoriteetse metadata.dimensions.unit'iga,
//   kui .v arvväärtus langeb kokku dims-väärtusega (juur: spec-extract võttis ühiku võtme nimest).
// SSoT transform: scripts/lib/spec-dim-reconcile.mjs (sama moodul = juur-fix extractoris + öine hook).
// OHUTU VAIKIMISI (HARD RULE #6): parandab AINULT tõestatavad (STRONG); kaheldav (WEAK) → signaal, puutumata.
// KAITSE: HARD RULE #9 stack-lukk · 02:45–04:30 embargo · undo-ledger · Telegram fail-loud · item-fail skip+jätka.
// Käsk: node scripts/spec-dim-reconcile-backfill.mjs [--dry|--execute] [--limit N] [--batch-id <id>]
// Undo:  node scripts/spec-dim-reconcile-undo.mjs <batch_id>
import { execSync, execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { reconcileSpecDims } from "./lib/spec-dim-reconcile.mjs";
import { acquireStackLock } from "./lib/stack-lock.mjs";
import { sendTelegram } from "./lib/spend-guard.mjs";

const __dir = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dir, "..");
const argv = process.argv;
const has = (f) => argv.includes(f);
const argVal = (n, d) => { const i = argv.indexOf(n); return i > 0 ? argv[i + 1] : d; };
const EXECUTE = has("--execute");
const DRY = !EXECUTE;
const LIMIT = parseInt(argVal("--limit", "0")) || 0;
const SKUS_FILE = argVal("--skus"); // delta-skoop (öine hook): id VÕI vevor_sku nimekiri; puudub → kogu korpus (backfill)
const BATCH_ID = argVal("--batch-id", `specdim-${new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19)}`);
const LEDGER_DIR = path.join(REPO, "reports", "spec-dim-batches");
// backfill = kuupäeva-fail (autoriteetne täis-WEAK); delta-hook = batch-skoobitud (ei kirjuta backfilli üle)
const WEAK_SIGNAL = path.join(REPO, "reports", SKUS_FILE
  ? `specdim-weak-delta-${BATCH_ID}.json`
  : `specdim-weak-signal-${new Date().toISOString().slice(0, 10)}.json`);

// ── DB (re-resolve + retry; konteiner muutub Coolify-recreate'il) ──
const resolveDB = () => {
  const n = execSync("docker ps --format '{{.Names}}' | grep -E '^db-k33g' | head -1", { encoding: "utf8" }).trim();
  if (!n) { console.error("🔴 db-k33g konteiner ei leitud"); process.exit(2); }
  return n;
};
let DB = resolveDB();
const isStale = (e) => /No such container|is not running|Cannot connect to the Docker daemon/i.test(String(e?.message || e));
function psqlJson(sql) {
  for (let a = 0; a < 2; a++) {
    try {
      const out = execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -At`, { input: sql, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 }).trim();
      return out ? JSON.parse(out) : [];
    } catch (e) { if (a === 0 && isStale(e)) { DB = resolveDB(); continue; } throw e; }
  }
}
function psqlWrite(sqlText) {
  for (let a = 0; a < 2; a++) {
    try {
      execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -v ON_ERROR_STOP=1 --single-transaction`, { input: sqlText, encoding: "utf8", stdio: ["pipe", "inherit", "inherit"] });
      return;
    } catch (e) { if (a === 0 && isStale(e)) { DB = resolveDB(); continue; } throw e; }
  }
}
const sq = (s) => `'${String(s ?? "").replace(/'/g, "''")}'`;

// ── embargo 02:45–04:30 (öine pipeline) ──
function quietMsRemaining() {
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  if (mins >= 165 && mins < 270) { const e = new Date(now); e.setHours(4, 30, 0, 0); return e.getTime() - now.getTime(); }
  return 0;
}
async function waitOutQuiet() {
  let rem = quietMsRemaining();
  if (rem <= 0) return;
  const msg = `🟡 specdim-reconcile DB-vaikuse aknas (02:45–04:30) — kirjutus OOTAB ~${Math.ceil(rem / 60000)} min.`;
  console.log(msg); sendTelegram(msg);
  while (quietMsRemaining() > 0) await new Promise((r) => setTimeout(r, 60_000));
}

function ledgerPath() { return path.join(LEDGER_DIR, `${BATCH_ID}.json`); }
function saveLedger(l) { fs.mkdirSync(LEDGER_DIR, { recursive: true }); fs.writeFileSync(ledgerPath(), JSON.stringify(l, null, 2)); }

async function main() {
  const mode = SKUS_FILE ? "DELTA-hook" : "backfill";
  console.log(`spec-dim-reconcile ${mode} · batch=${BATCH_ID} · ${DRY ? "DRY" : "EXECUTE"}${LIMIT ? ` · limit ${LIMIT}` : ""}`);
  // korpus: specs + dimensions mõlemad olemas. --skus → delta-skoop (id VÕI vevor_sku).
  const limitClause = LIMIT ? `LIMIT ${LIMIT}` : "";
  let deltaCond = "";
  if (SKUS_FILE) {
    const list = fs.readFileSync(SKUS_FILE, "utf8").split("\n").map((s) => s.trim()).filter(Boolean);
    if (!list.length) { console.log("ℹ️ --skus tühi → midagi teha pole."); console.log("STATUS=OK written=0 weak=0"); return; }
    const inList = list.map(sq).join(",");
    deltaCond = `AND (p.id IN (${inList}) OR p.metadata->>'vevor_sku' IN (${inList}))`;
  }
  const rows = psqlJson(`SELECT coalesce(json_agg(obj),'[]') FROM (
    SELECT json_build_object('id',p.id,'specs',p.metadata->'specs','dims',p.metadata->'dimensions') AS obj
    FROM product p
    WHERE p.deleted_at IS NULL AND p.metadata->'specs' IS NOT NULL AND p.metadata->'dimensions' IS NOT NULL ${deltaCond}
    ORDER BY p.id ${limitClause}
  ) s;`);
  console.log(`korpus (specs+dims): ${rows.length} toodet`);

  const toWrite = []; // {id, newSpecs, fixes}
  const weak = [];    // {id, items:[...]}
  let itemFails = 0;
  for (const row of rows) {
    try {
      const r = reconcileSpecDims(row.specs, row.dims);
      if (r.changed) toWrite.push({ id: row.id, newSpecs: r.specs, fixes: r.fixes });
      if (r.weak.length) weak.push({ id: row.id, items: r.weak });
    } catch (e) {
      // item-fail → skip+jätka (HARD RULE #5); EI peata kogu jooksu ühe toote pärast
      itemFails++;
      console.error(`  ⏭️  skip ${row.id}: ${String(e.message || e).slice(0, 80)}`);
    }
  }
  const fixHits = toWrite.reduce((a, t) => a + t.fixes.length, 0);
  const weakHits = weak.reduce((a, w) => a + w.items.length, 0);
  console.log(`PARANDATAKSE: ${toWrite.length} toodet (${fixHits} välja) · WEAK signaal: ${weak.length} toodet (${weakHits} välja) · item-skip ${itemFails}`);

  // Task 3: WEAK alati kirja (DRY ka) — nähtavus, erandite nimekiri
  fs.writeFileSync(WEAK_SIGNAL, JSON.stringify({
    generated_at: new Date().toISOString(), batch_id: BATCH_ID, note: "spec↔dims ühiku-vastuolu WEAK (puutumata, inimene vaatab): üksik-täisarv (juhus võimalik) või vahemik (min–max ebakindel).",
    count_products: weak.length, count_fields: weakHits, products: weak,
  }, null, 2));
  console.log(`📋 WEAK signaal → ${WEAK_SIGNAL}`);

  const ledger = { batch_id: BATCH_ID, created_at: new Date().toISOString(), execute: EXECUTE, transform: "spec-dim-reconcile", prev: {}, done: {}, fixes: {}, weak_signal: path.relative(REPO, WEAK_SIGNAL) };
  for (const t of toWrite) ledger.fixes[t.id] = t.fixes;

  if (DRY) {
    saveLedger(ledger);
    console.log(`ℹ️ DRY — ei kirjuta. Näiteid:`);
    for (const t of toWrite.slice(0, 5)) console.log(`   ${t.id}: ${t.fixes.map((f) => `${f.key} "${f.from}"→"${f.to}" (${f.why})`).join(" · ")}`);
    console.log(`STATUS=DRY toWrite=${toWrite.length} weak=${weak.length}`);
    return;
  }

  if (!toWrite.length) { console.log("✓ 0 parandust — midagi kirjutada pole."); console.log("STATUS=OK written=0"); return; }

  // undo-prev: salvesta praegune specs enne ülekirjutust
  const ids = toWrite.map((t) => t.id);
  const prev = new Map(psqlJson(`SELECT coalesce(json_agg(t),'[]') FROM (
    SELECT id, metadata->'specs' AS specs FROM product
    WHERE id = ANY(string_to_array(${sq(ids.join(","))},',')) ) t;`).map((r) => [r.id, r.specs]));

  const stmts = [];
  for (const t of toWrite) {
    ledger.prev[t.id] = prev.get(t.id) ?? null;
    const j = JSON.stringify(t.newSpecs).replace(/\$/g, "");
    stmts.push(`UPDATE product SET metadata = jsonb_set(COALESCE(metadata,'{}'::jsonb),'{specs}',${sq(j)}::jsonb,true), updated_at = NOW() WHERE id = ${sq(t.id)};`);
  }

  await waitOutQuiet();
  const release = acquireStackLock({ holder: "spec-dim-reconcile-backfill", waitMs: Number(process.env.XL_DBWRITE_WAIT_MS) || 120_000 });
  try {
    psqlWrite(stmts.join("\n"));
    for (const t of toWrite) ledger.done[t.id] = { fixes: t.fixes.length };
    saveLedger(ledger);
    console.log(`  💾 DB kirjutatud: ${stmts.length} toodet (${fixHits} välja)`);
  } catch (e) {
    // süsteemne kirjutus-viga → fail-loud (Telegram) + non-zero exit
    const msg = `🔴 specdim-reconcile KIRJUTUS KUKKUS · batch=${BATCH_ID} · ${String(e.message || e).slice(0, 160)}`;
    console.error(msg); sendTelegram(msg); saveLedger(ledger);
    release(); process.exit(1);
  } finally { try { release(); } catch {} }

  const sum = `✅ specdim-reconcile · batch=${BATCH_ID} · parandatud ${toWrite.length} toodet (${fixHits} välja, .d ühik → dims.unit) · WEAK ${weak.length} puutumata+signaal · item-skip ${itemFails} · undo=scripts/spec-dim-reconcile-undo.mjs ${BATCH_ID}`;
  console.log(sum); sendTelegram(sum);
  console.log(`STATUS=OK written=${toWrite.length} weak=${weak.length}`);
}

main().catch((e) => {
  const msg = `🔴 specdim-reconcile VIGA · batch=${BATCH_ID} · ${String(e.message || e).slice(0, 160)}`;
  console.error(msg); sendTelegram(msg); process.exit(1);
});
