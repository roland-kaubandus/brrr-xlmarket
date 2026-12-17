#!/usr/bin/env node
/**
 * dims-backfill.mjs — MÕÕTMETE RECONCILE BACKFILL (HARD RULE #5 backfill-kutsuja).
 *
 * Kasutab scripts/lib/dims-reconcile.mjs SSoT-transformi (det + Haiku-kohtunik, fail-closed).
 * Öine hook (scripts/pipeline-dims-reconcile.mjs) kasutab SAMA reconcileDimsFull → ei lahkne.
 *
 * REŽIIMID:
 *   --dry (vaikimisi): det+kohtunik kogu korpusel → verdicts.json (iga toote lõpp-otsus + vana/uus dims).
 *                      Kohtuniku-kulu jälgitud, cap --max-usd (vaikimisi 35). DB-d EI puudu.
 *   --execute --verdicts <fail>: loeb VALIDEERITUD verdicts, võtab stack-luku, loeb VÄRSKE dims DB-st,
 *                      arvutab det uuesti, kohtuniku-juhtudel kasutab cache'itud verdikti (puudub → skip+signaal),
 *                      kirjutab metadata.dimensions (replace=uus / null=peida), undo-pearaamat, Telegram, fail-loud.
 *
 * NO-OP KAITSE: kui uus dims == vana → kirjutust EI tehta (keep).
 * FAIL-CLOSED: kohtunik ebakindel / viga / cap → dims=null (spetsitabeli rida peidetud), EI vale mõõtu.
 */
import fs from "node:fs";
import { execSync } from "node:child_process";
import { callMessages } from "./lib/llm-client.mjs";
import { recordSpend, sendTelegram, currentSpend, costCapReached, isUsageLimitError } from "./lib/spend-guard.mjs";
import { acquireStackLock } from "./lib/stack-lock.mjs";
import { reconcileDimsDet, reconcileDimsFull, applyDimsVerdict, dimsJudgeBody, toolInputOf } from "./lib/dims-reconcile.mjs";

const args = process.argv.slice(2);
const has = (f) => args.includes(f);
const val = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const EXECUTE = has("--execute");
const DATA = val("--data", "");
const SKUS = val("--skus", "");
const VERDICTS = val("--verdicts", "");
const MAX_USD = parseFloat(val("--max-usd", "35"));
const LIMIT = parseInt(val("--limit", "0"), 10);
const OUT = val("--out", "/opt/eumotors-tasks/reports/dims-reconcile");
const BATCH_ID = val("--batch", `dims-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "").replace(/(\d{8})(\d{4})/, "$1T$2")}`);
const API_KEY = process.env.ANTHROPIC_API_KEY;
const TASK = "dims:reconcile";

fs.mkdirSync(OUT, { recursive: true });
const DB = execSync("docker ps --format '{{.Names}}' | grep '^db-k33g' | head -1").toString().trim();
if (!DB) { console.error("🔴 db-k33g konteiner puudub"); process.exit(2); }

function b64rows(sql) {
  const out = execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -tA -v ON_ERROR_STOP=1`, { input: sql, maxBuffer: 1 << 30 }).toString();
  return out.split("\n").filter((l) => l.trim()).map((l) => { try { return JSON.parse(Buffer.from(l.trim(), "base64").toString("utf8")); } catch { return null; } }).filter(Boolean);
}
const CORPUS_SQL = (where) => `SELECT replace(encode(convert_to(json_build_object(
  'id', id, 'title', left(coalesce(title,''),400),
  'dimensions', metadata->'dimensions', 'specs', metadata->'specs',
  'description', left(coalesce(description,''),6000),
  'sanitized', left(coalesce(metadata->>'sanitized_description',''),2500)
)::text,'UTF8'),'base64'),chr(10),'')
FROM product WHERE status='published' AND deleted_at IS NULL AND ${where};`;

function loadCorpus() {
  if (DATA) return fs.readFileSync(DATA, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(Buffer.from(l.trim(), "base64").toString("utf8")));
  let where = "metadata ? 'dimensions'";
  if (SKUS) {
    const ids = fs.readFileSync(SKUS, "utf8").split("\n").map((s) => s.trim()).filter(Boolean);
    if (!ids.length) return [];
    where = `id IN (${ids.map((x) => `'${x.replace(/'/g, "''")}'`).join(",")})`;
  }
  return b64rows(CORPUS_SQL(where));
}

// ── kohtuniku-kutse (spend-jälgiv, cap JOOKSU-delta peal) ──
const SPEND0 = currentSpend().total_usd;
const runSpend = () => currentSpend().total_usd - SPEND0;
let capped = false;
async function callJudge(p, det, model) {
  if (capped) throw new Error("spend-cap");
  const { json } = await callMessages({ apiKey: API_KEY, task: TASK, body: dimsJudgeBody(p, det, model) });
  if (costCapReached(SPEND0, currentSpend().total_usd, MAX_USD)) capped = true;
  return toolInputOf(json);
}

const sqlStr = (s) => `'${String(s).replace(/'/g, "''")}'`;
const dimsEqual = (a, b) => a && b && +a.high === +b.high && +a.wide === +b.wide && +a.long === +b.long && String(a.unit) === String(b.unit);

async function runDry() {
  let corpus = loadCorpus();
  if (LIMIT) corpus = corpus.slice(0, LIMIT);
  console.log(`🔎 DRY · n=${corpus.length} · cap=$${MAX_USD} · DB=${DB}`);
  const results = [];
  const tally = {};
  let judgeCalls = 0;
  for (let i = 0; i < corpus.length; i++) {
    const p = corpus[i];
    let r;
    if (capped) { const det = reconcileDimsDet(p); r = det.action === "judge" ? { action: "capped", source: "cap", reason: "spend-cap enne kohtunikku", dims: null } : { action: det.action, dims: det.dims || null, source: det.source, reason: det.reason, judged: false }; }
    else { const det = reconcileDimsDet(p); if (det.action === "judge") judgeCalls++; try { r = await reconcileDimsFull(p, callJudge); } catch { r = { action: "capped", source: "cap", reason: "spend-cap", dims: null }; } }
    const old = p.dimensions && p.dimensions.high > 0 ? { high: +p.dimensions.high, wide: +p.dimensions.wide, long: +p.dimensions.long, unit: p.dimensions.unit || "cm" } : null;
    let finalAction = r.action;
    if (r.action === "replace" && dimsEqual(r.dims, old)) finalAction = "keep"; // no-op
    tally[finalAction] = (tally[finalAction] || 0) + 1;
    results.push({ id: p.id, action: finalAction, src: r.source, reason: r.reason, judged: !!r.judged, old, dims: r.dims || null, verdict: r.verdict || null });
    if (i % 2000 === 1999) console.log(`  …${i + 1}/${corpus.length} spend=$${runSpend().toFixed(3)} judge=${judgeCalls}`);
  }
  const vf = `${OUT}/${BATCH_ID}-verdicts.json`;
  fs.writeFileSync(vf, JSON.stringify({ batch: BATCH_ID, ts: new Date().toISOString(), n: corpus.length, tally, run_spend_usd: runSpend(), results }, null, 0));
  console.log("\n=== DRY TALLY ===");
  for (const [k, v] of Object.entries(tally).sort((a, b) => b[1] - a[1])) console.log(`  ${k.padEnd(9)} ${String(v).padStart(6)}`);
  console.log(`judge-calls=${judgeCalls} · spend=$${runSpend().toFixed(3)} · capped=${capped}`);
  console.log(`verdicts → ${vf}`);
  console.log(`STATUS=OK dry verdicts=${vf}`);
}

async function runExecute() {
  if (!VERDICTS) { console.error("🔴 --execute nõuab --verdicts <valideeritud DRY-fail>"); process.exit(2); }
  const vdata = JSON.parse(fs.readFileSync(VERDICTS, "utf8"));
  const byId = new Map(vdata.results.map((r) => [r.id, r]));
  if (vdata.tally.capped) { console.error(`🔴 verdicts sisaldab ${vdata.tally.capped} 'capped' (kohtunik ei jõudnud) → EI kirjuta enne täis-verdikti`); process.exit(2); }

  const release = await acquireStackLock({ holder: "dims-backfill", waitMs: 60000 });
  try {
    // värske dims DB-st (kõik verdicts-ID-d)
    const ids = [...byId.keys()];
    console.log(`✍️  EXECUTE · ${ids.length} kandidaadi värske lugemine DB-st · DB=${DB}`);
    const fresh = new Map();
    for (let i = 0; i < ids.length; i += 2000) {
      const chunk = ids.slice(i, i + 2000);
      for (const p of b64rows(CORPUS_SQL(`id IN (${chunk.map(sqlStr).join(",")})`))) fresh.set(p.id, p);
    }
    const updates = []; // {id, newDims|null}
    const undo = [];
    let skipSignal = 0;
    for (const [id, v] of byId) {
      const p = fresh.get(id);
      if (!p) continue; // kadunud
      const det = reconcileDimsDet(p);
      let action, dims = null;
      if (det.action === "judge") {
        const cv = v.verdict; // cache'itud valideeritud verdikt
        if (!cv) { action = "null"; } // puudub verdikt → fail-closed peida + signaal
        else { const ap = applyDimsVerdict(cv); action = ap.action; dims = ap.dims || null; }
      } else { action = det.action; dims = det.dims || null; }
      const old = p.dimensions && p.dimensions.high > 0 ? { high: +p.dimensions.high, wide: +p.dimensions.wide, long: +p.dimensions.long, unit: p.dimensions.unit || "cm" } : null;
      if (action === "replace" && dimsEqual(dims, old)) continue; // no-op
      if (action === "keep") continue;
      if (action === "null") { if (old == null) continue; updates.push({ id, newDims: null }); undo.push({ id, old }); if (det.action === "judge" && !v.verdict) skipSignal++; }
      else if (action === "replace") { updates.push({ id, newDims: dims }); undo.push({ id, old }); }
    }
    console.log(`  kirjutusi: ${updates.length} (replace+null) · undo: ${undo.length} · skip-signaal(null-ilma-verdiktita): ${skipSignal}`);
    if (!updates.length) { console.log("✓ pole midagi kirjutada"); console.log("STATUS=OK execute writes=0"); return; }

    // undo-pearaamat ENNE kirjutust
    const undoFile = `${OUT}/${BATCH_ID}-undo.json`;
    fs.writeFileSync(undoFile, JSON.stringify({ batch: BATCH_ID, ts: new Date().toISOString(), db: DB, undo }, null, 0));

    // SQL transaktsioon (jsonb_set; null → JSON null → PDP peidab rea)
    const stmts = ["BEGIN;"];
    for (const u of updates) {
      const jv = u.newDims ? JSON.stringify(u.newDims) : "null";
      stmts.push(`UPDATE product SET metadata = jsonb_set(coalesce(metadata,'{}'::jsonb), '{dimensions}', ${sqlStr(jv)}::jsonb), updated_at = now() WHERE id = ${sqlStr(u.id)};`);
    }
    stmts.push(`UPDATE product SET metadata = jsonb_set(metadata, '{dimensions_reconcile}', ${sqlStr(JSON.stringify({ batch: BATCH_ID, ts: new Date().toISOString() }))}::jsonb) WHERE id IN (${updates.map((u) => sqlStr(u.id)).join(",")});`);
    stmts.push("COMMIT;");
    const sqlFile = `${OUT}/${BATCH_ID}.sql`;
    fs.writeFileSync(sqlFile, stmts.join("\n"));
    console.log(`  SQL → ${sqlFile} · rakendan…`);
    execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -v ON_ERROR_STOP=1`, { input: stmts.join("\n"), maxBuffer: 1 << 30, stdio: ["pipe", "inherit", "inherit"] });

    const nReplace = updates.filter((u) => u.newDims).length, nNull = updates.filter((u) => !u.newDims).length;
    const msg = `✅ dims-reconcile backfill: ${updates.length} kirjutust (replace=${nReplace} peidetud=${nNull}) · batch=${BATCH_ID} · undo=${undoFile}`;
    console.log(msg);
    try { sendTelegram(msg); } catch {}
    console.log(`STATUS=OK execute writes=${updates.length} replace=${nReplace} null=${nNull} undo=${undoFile}`);
  } finally { release(); }
}

(async () => {
  try { if (EXECUTE) await runExecute(); else await runDry(); }
  catch (e) {
    const m = `🔴 dims-backfill FAIL (${EXECUTE ? "execute" : "dry"}): ${e.message}`;
    console.error(m);
    if (isUsageLimitError(e)) { try { sendTelegram(m); } catch {} }
    else { try { sendTelegram(m); } catch {} }
    process.exit(1);
  }
})();
