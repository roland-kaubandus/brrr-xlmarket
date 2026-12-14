#!/usr/bin/env node
// check-handle-drift.mjs — P11 TURVAVÕRK (HARD RULE #6: masin ise + väravad + Telegram + undo).
//
// Võrdleb tänast product.handle-seisu eilse snapshot'iga. Iga handle-MUUTUS (sama
// product_id, eri handle), mille vana handle on surnud (ükski elus toode ei kasuta)
// JA millel puudub redirect → lisab turvavõrk-redirecti product_handle_redirect'i
// (SAMA SSoT-loogika: buildProductHandleRedirectSQL slug-redirect.mjs-ist) + Telegram.
//
// MIKS: recordProductHandleRedirect() on PEAMINE tee (split-spu kutsub). See skript
// püüab AINULT triivi, mis tekkis helperit MÖÖDA minnes (uus skript/admin/käsitsi-SQL).
//
// Käsud:
//   node scripts/check-handle-drift.mjs                 # DRY (read-only, ei lukusta, ei kirjuta)
//   node scripts/check-handle-drift.mjs --execute       # kirjutab puuduvad redirectid (võtab stack-luku)
//   node scripts/check-handle-drift.mjs --execute --assume-locked   # kutsuja (pipeline) hoiab juba lukku
//   node scripts/check-handle-drift.mjs --execute --notify          # Telegram kui triiv leitud
//   ... --db <konteiner>                                 # vaikimisi: docker ps grep '^db-k33g'
//   ... --snapshot <fail>                                # vaikimisi: /opt/eumotors-tasks/reports/handle-drift-snapshot.json
//
// DRY EI lukusta ega kirjuta (HARD RULE #9). --execute kirjutab → stack-lukk (v.a --assume-locked).

import { execFileSync, execSync } from "node:child_process";
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { computeHandleDrift } from "./lib/handle-drift.mjs";
import { buildProductHandleRedirectSQL } from "./lib/slug-redirect.mjs";

const __dir = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const has = (f) => argv.includes(f);
const val = (f, d) => { const i = argv.indexOf(f); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };

const EXECUTE = has("--execute");
const ASSUME_LOCKED = has("--assume-locked");
const NOTIFY = has("--notify");
const SNAPSHOT = val("--snapshot", "/opt/eumotors-tasks/reports/handle-drift-snapshot.json");

const DB = val("--db", (() => {
  try { return execSync(`docker ps --format '{{.Names}}' | grep '^db-k33g' | head -1`, { encoding: "utf8" }).trim(); }
  catch { return ""; }
})());
if (!DB) { console.error("🛑 db-k33g konteinerit ei leitud (docker ps) — anna --db <nimi>"); process.exit(2); }

// ── DB read: json_agg → eraldaja-turvaline (handle'id = slugid, aga defensiivne) ──
function psqlJson(sql) {
  const out = execFileSync("docker", ["exec", "-i", DB, "psql", "-U", "xlmarket", "-d", "xlmarket", "-tA", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  const t = out.trim();
  return t ? JSON.parse(t) : [];
}
function psqlWrite(sqlText) {
  execFileSync("docker", ["exec", "-i", DB, "psql", "-U", "xlmarket", "-d", "xlmarket", "-v", "ON_ERROR_STOP=1", "--single-transaction", "-f", "-"],
    { input: sqlText, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
}
function telegram(msg) {
  if (!NOTIFY) return;
  try { execFileSync("bash", [`${__dir}/lib/notify-telegram.sh`, msg], { encoding: "utf8" }); }
  catch (e) { console.error("  ⚠️ Telegram ebaõnnestus:", e.message?.slice(0, 120)); }
}

// ── 1. Loe tänane seis ──
const curRows = psqlJson(`SELECT coalesce(json_agg(json_build_array(id, handle)),'[]') FROM product WHERE deleted_at IS NULL`);
const curr = new Map(curRows.map(([id, h]) => [id, h]));
const liveHandles = new Set(curr.values());
let redirects = new Map();
try {
  const rr = psqlJson(`SELECT coalesce(json_agg(json_build_array(from_handle, to_handle)),'[]') FROM product_handle_redirect`);
  redirects = new Map(rr.map(([f, t]) => [f, t]));
} catch (e) {
  // 42P01 = tabel puudub (migratsioon 013 pole veel rakendatud)
  console.error("  ⚠️ product_handle_redirect puudub (migratsioon 013?) — jätkan tühja redirect-kaardiga");
}
console.log(`handle-drift: elus tooteid ${curr.size} · redirecte ${redirects.size} · DB=${DB}`);

// ── 2. Bootstrap, kui snapshot puudub ──
if (!existsSync(SNAPSHOT)) {
  writeSnapshot();
  console.log(`📸 snapshot INITSIALISEERITUD (${SNAPSHOT}) — esimene jooks, võrdlust pole. Triiv-kontroll algab järgmisel jooksul.`);
  process.exit(0);
}

// ── 3. Loe eilne snapshot + arvuta triiv ──
let prev;
try {
  const snap = JSON.parse(readFileSync(SNAPSHOT, "utf8"));
  prev = new Map(Object.entries(snap.handles || {}));
} catch (e) {
  console.error(`  ⚠️ snapshot ${SNAPSHOT} vigane (${e.message?.slice(0, 80)}) — kirjutan üle + skip võrdlus`);
  writeSnapshot();
  process.exit(0);
}

const { drifts, skippedLiveReuse } = computeHandleDrift({ prev, curr, liveHandles, redirects });

console.log(`  triiv: ${drifts.length} vajab redirecti · ${skippedLiveReuse.length} jagatud-handle (URL kehtib, skip)`);
for (const d of drifts.slice(0, 20)) console.log(`    ⚠️ ${d.id}: ${d.from} → ${d.to}`);
if (drifts.length > 20) console.log(`    … +${drifts.length - 20}`);

if (drifts.length === 0) {
  writeSnapshot(); // triivi pole → värskenda snapshot tänasele
  console.log("✅ handle-drift: 0 katmata triivi.");
  process.exit(0);
}

// ── 4. Triiv leitud — DRY peatub siin ──
if (!EXECUTE) {
  console.log(`\n[DRY] ${drifts.length} redirecti EI kirjutatud (anna --execute). Snapshot EI uuendatud (et järgmine DRY näeks sama).`);
  // DRY ei uuenda snapshot'i → triiv jääb nähtavaks kuni --execute.
  process.exit(0);
}

// ── 5. EXECUTE: stack-lukk + kirjuta ──
// acquireStackLock tagastab release-FUNKTSIOONI ja THROW'ib (ELOCKBUSY) kui hõivatud.
// Pipeline'i all pärandub XL_STACK_LOCK_HELD=1 → acquire = re-entrant no-op (väldib bash↔node ummikut).
// --assume-locked = eksplitsiitne vahelejätt (kutsuja garanteerib luku muul moel).
let release = () => {};
if (!ASSUME_LOCKED) {
  const { acquireStackLock } = await import("./lib/stack-lock.mjs");
  try {
    release = acquireStackLock({ holder: "check-handle-drift", waitMs: 60_000 });
  } catch (e) {
    console.error(`🛑 stack-lukk hõivatud (deploy käib?) — handle-drift keeldub (triiv jääb järgmiseks jooksuks): ${e.message?.slice(0, 120)}`);
    process.exit(1);
  }
}
try {
  const sql = "BEGIN;\n" +
    drifts.map((d) => buildProductHandleRedirectSQL({ fromHandle: d.from, toHandle: d.to, reason: "drift-safety-net" })).join("\n") +
    "\nCOMMIT;\n";
  psqlWrite(sql);
  console.log(`✅ ${drifts.length} turvavõrk-redirecti lisatud (reason=drift-safety-net).`);
  writeSnapshot();
  const sample = drifts.slice(0, 5).map((d) => `${d.from}→${d.to}`).join(", ");
  telegram(`⚠️ XLM handle-drift TURVAVÕRK: ${drifts.length} toodet muutsid handle'it ILMA redirect-helperita → ${drifts.length} 301-redirecti lisatud automaatselt (reason=drift-safety-net).\nNäited: ${sample}${drifts.length > 5 ? " …" : ""}\nUNDO: DELETE FROM product_handle_redirect WHERE reason='drift-safety-net' AND created_at > now()-interval '1 day';\nKONTROLLI: mis skript muutis handle'it helperit möödudes? → lisa recordProductHandleRedirect().`);
} finally {
  release();
}

function writeSnapshot() {
  const dir = dirname(SNAPSHOT);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const payload = { generatedAt: new Date().toISOString(), count: curr.size, handles: Object.fromEntries(curr) };
  const tmp = SNAPSHOT + ".tmp";
  writeFileSync(tmp, JSON.stringify(payload));
  renameSync(tmp, SNAPSHOT); // atomaarne
}
