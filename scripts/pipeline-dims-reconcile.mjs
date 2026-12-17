#!/usr/bin/env node
/**
 * pipeline-dims-reconcile.mjs — ÖINE HOOK: mõõtmete reconcile DELTA peal (HARD RULE #5 hook-kutsuja).
 *
 * SAMA SSoT-transform kui backfill (scripts/lib/dims-reconcile.mjs · reconcileDimsFull: det + Haiku-kohtunik,
 * fail-closed). Backfill = kogu korpus üks kord; hook = selle öö DELTA (äsja-koduga tooted, /tmp/classify-skus.txt).
 * Üks transform, kaks kutsujat → ei lahkne.
 *
 * VOOG (iga delta-toode):
 *   reconcileDimsFull(p, callJudge) → det lahendab enamiku; ambivalentne → Haiku; kohtunik ebakindel/viga → dims=null.
 *   NO-OP: uus == vana → skip (keep). NULL: peida spetsitabeli rida (vale mõõtu EI kuvata).
 *
 * FAIL-LOUD (HARD RULE #5):
 *   • üksik toode kukub (det/judge throw) → skip + count, EI peata (rc=0, review-signaal Telegrami).
 *   • usage-limit (krediit maas) → rc=3 (DEGRADE): EI kirjuta, defer järgmine öö (wrapper: reindeks JÄTKUB).
 *   • süsteemne (DB maas / kõik kukub) → rc=1 + Telegram punane.
 * STACK-LUKK (HARD RULE #9): --execute võtab luku enne DB-write'i. DRY/read-only EI lukusta.
 */
import fs from "node:fs";
import { execSync } from "node:child_process";
import { callMessages } from "./lib/llm-client.mjs";
import { recordSpend, sendTelegram, currentSpend, costCapReached, isUsageLimitError } from "./lib/spend-guard.mjs";
import { acquireStackLock } from "./lib/stack-lock.mjs";
import { reconcileDimsDet, reconcileDimsFull, dimsJudgeBody, toolInputOf } from "./lib/dims-reconcile.mjs";

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const EXECUTE = has("--execute");
const SKUS = val("--skus", "/tmp/classify-skus.txt");
const MAX_USD = parseFloat(val("--max-usd", "10"));
const OUT = val("--out", "/opt/eumotors-tasks/reports/dims-reconcile");
const BATCH_ID = val("--batch", `dimshook-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "").replace(/(\d{8})(\d{4})/, "$1T$2")}`);
const API_KEY = process.env.ANTHROPIC_API_KEY;
const TASK = "dims:reconcile";

fs.mkdirSync(OUT, { recursive: true });
const DB = execSync("docker ps --format '{{.Names}}' | grep '^db-k33g' | head -1").toString().trim();
if (!DB) { console.error("🔴 db-k33g konteiner puudub"); process.exit(1); }

function loadSkus() {
  if (!fs.existsSync(SKUS)) return [];
  return fs.readFileSync(SKUS, "utf8").split("\n").map((s) => s.trim()).filter(Boolean);
}
function b64rows(sql) {
  const out = execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -tA -v ON_ERROR_STOP=1`, { input: sql, maxBuffer: 1 << 30 }).toString();
  return out.split("\n").filter((l) => l.trim()).map((l) => { try { return JSON.parse(Buffer.from(l.trim(), "base64").toString("utf8")); } catch { return null; } }).filter(Boolean);
}
const sqlStr = (s) => `'${String(s).replace(/'/g, "''")}'`;
const CORPUS_SQL = (where) => `SELECT replace(encode(convert_to(json_build_object(
  'id', id, 'title', left(coalesce(title,''),400),
  'dimensions', metadata->'dimensions', 'specs', metadata->'specs',
  'description', left(coalesce(description,''),6000),
  'sanitized', left(coalesce(metadata->>'sanitized_description',''),2500)
)::text,'UTF8'),'base64'),chr(10),'')
FROM product WHERE status='published' AND deleted_at IS NULL AND ${where};`;
const dimsEqual = (a, b) => a && b && +a.high === +b.high && +a.wide === +b.wide && +a.long === +b.long && String(a.unit) === String(b.unit);

const SPEND0 = currentSpend().total_usd;
const runSpend = () => currentSpend().total_usd - SPEND0;
let capped = false;
async function callJudge(p, det, model) {
  if (capped) throw new Error("spend-cap");
  const { json } = await callMessages({ apiKey: API_KEY, task: TASK, body: dimsJudgeBody(p, det, model) });
  if (costCapReached(SPEND0, currentSpend().total_usd, MAX_USD)) capped = true;
  return toolInputOf(json);
}

(async () => {
  const ids = loadSkus();
  if (!ids.length) { console.log("  dims-reconcile: delta-SKU loend tühi → vahele"); console.log("STATUS=OK dims-hook writes=0 (empty delta)"); return; }

  // delta read DB-st (ainult published + dimensions olemas)
  const rows = [];
  for (let i = 0; i < ids.length; i += 2000) {
    const chunk = ids.slice(i, i + 2000);
    for (const p of b64rows(CORPUS_SQL(`id IN (${chunk.map(sqlStr).join(",")}) AND metadata ? 'dimensions'`))) rows.push(p);
  }
  console.log(`🔎 dims-reconcile hook · delta=${ids.length} · dimensiooniga=${rows.length} · ${EXECUTE ? "EXECUTE" : "DRY"} · DB=${DB}`);

  const updates = []; // {id, newDims|null}
  const undo = [];
  const tally = {};
  let skipItem = 0, judged = 0, nullNoVerdict = 0, creditHit = false;

  for (const p of rows) {
    let r;
    try {
      const det = reconcileDimsDet(p);
      if (det.action === "judge") judged++;
      r = await reconcileDimsFull(p, callJudge);
    } catch (e) {
      if (isUsageLimitError(e)) { creditHit = true; break; }
      skipItem++; tally.skip = (tally.skip || 0) + 1;
      console.warn(`  ⚠️ skip ${p.id}: ${e.message}`);
      continue;
    }
    const old = p.dimensions && p.dimensions.high > 0 ? { high: +p.dimensions.high, wide: +p.dimensions.wide, long: +p.dimensions.long, unit: p.dimensions.unit || "cm" } : null;
    let action = r.action, dims = r.dims || null;
    if (action === "replace" && dimsEqual(dims, old)) action = "keep"; // no-op
    if (r.source === "judge_uncertain" || r.source === "judge_error") nullNoVerdict++;
    tally[action] = (tally[action] || 0) + 1;
    if (action === "keep") continue;
    if (action === "null") { if (old == null) continue; updates.push({ id: p.id, newDims: null }); undo.push({ id: p.id, old }); }
    else if (action === "replace") { updates.push({ id: p.id, newDims: dims }); undo.push({ id: p.id, old }); }
  }

  console.log(`  tally: ${JSON.stringify(tally)} · judge-calls=${judged} · skip=${skipItem} · null(ebakindel/viga)=${nullNoVerdict} · spend=$${runSpend().toFixed(3)}`);

  if (!EXECUTE) {
    console.log(`STATUS=OK dims-hook DRY writes=${updates.length} (replace+null)`);
    if (creditHit) { console.log("CREDIT_PENDING=" + (rows.length)); process.exit(3); }
    return;
  }

  if (!updates.length) {
    console.log("✓ pole midagi kirjutada (kõik keep/no-op)");
    if (skipItem > 0) { try { sendTelegram(`ℹ️ XLM dims-reconcile hook: ${skipItem} toodet skipiti (review) — mõõte ei õnnestunud lahendada, raw jääb`); } catch {} }
    console.log("STATUS=OK dims-hook writes=0");
    if (creditHit) process.exit(3);
    return;
  }

  const release = await acquireStackLock({ holder: "dims-reconcile-hook", waitMs: 60000 });
  try {
    const undoFile = `${OUT}/${BATCH_ID}-undo.json`;
    fs.writeFileSync(undoFile, JSON.stringify({ batch: BATCH_ID, ts: new Date().toISOString(), db: DB, undo }, null, 0));
    const stmts = ["BEGIN;"];
    for (const u of updates) {
      const jv = u.newDims ? JSON.stringify(u.newDims) : "null";
      stmts.push(`UPDATE product SET metadata = jsonb_set(coalesce(metadata,'{}'::jsonb), '{dimensions}', ${sqlStr(jv)}::jsonb), updated_at = now() WHERE id = ${sqlStr(u.id)};`);
    }
    stmts.push(`UPDATE product SET metadata = jsonb_set(metadata, '{dimensions_reconcile}', ${sqlStr(JSON.stringify({ batch: BATCH_ID, ts: new Date().toISOString() }))}::jsonb) WHERE id IN (${updates.map((u) => sqlStr(u.id)).join(",")});`);
    stmts.push("COMMIT;");
    execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -v ON_ERROR_STOP=1`, { input: stmts.join("\n"), maxBuffer: 1 << 30, stdio: ["pipe", "inherit", "inherit"] });
  } finally { release(); }

  const nReplace = updates.filter((u) => u.newDims).length, nNull = updates.filter((u) => !u.newDims).length;
  const msg = `✅ dims-reconcile hook: ${updates.length} kirjutust (replace=${nReplace} peidetud=${nNull}) · skip=${skipItem} · batch=${BATCH_ID}`;
  console.log(msg);
  try { sendTelegram(msg); } catch {}
  console.log(`STATUS=OK dims-hook writes=${updates.length} replace=${nReplace} null=${nNull} skip=${skipItem}`);
  if (creditHit) { console.log("CREDIT_PENDING=degrade (osaline — jääk järgmine öö)"); process.exit(3); }
})().catch((e) => {
  const m = `🔴 dims-reconcile hook FAIL (süsteemne): ${e.message}`;
  console.error(m);
  if (isUsageLimitError(e)) { console.log("CREDIT_PENDING=degrade"); process.exit(3); }
  try { sendTelegram(m); } catch {}
  process.exit(1);
});
