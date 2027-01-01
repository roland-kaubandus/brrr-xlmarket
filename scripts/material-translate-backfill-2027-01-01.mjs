// scripts/material-translate-backfill-2027-01-01.mjs
// Materjalide pooliktõlge (Tarmo 2027-01-01). Spec materjal/värv/tüüp-väljade inglise terminid → eesti.
//   DETERMINISTLIK (glossary, $0): scripts/lib/translate-materials.mjs (AINULT status:locked) — 99%+ väljadest.
//   ÜLEJÄÄK (LLM, Haiku, cost-cap): fields, kus jääk PÄRAST deterministlikku (source-garble, ~paar).
// Sihtväljad: metadata.specs.<key>, kus key ~ MATERIAL_KEY_RE (lib/material-field-keys.mjs). String VÕI {d:...}.
// Undo: xl_material_translate_undo (snapshot enne kirjutust). Re-skänn lõpus (jääk → 0, lib/material-residue.mjs).
// HARD #5: backfill + öine hook (SAMA translateMaterial). HARD #9: stack-lukk (ei --dry). HARD #15: LLM cost-cap.
//
// Käsk:  node scripts/material-translate-backfill-2027-01-01.mjs --dry                 (kogu korpus)
//        node scripts/material-translate-backfill-2027-01-01.mjs --execute             (determin. + LLM-jääk)
//        node scripts/material-translate-backfill-2027-01-01.mjs --execute --no-llm    (ainult determin.)
//        node scripts/material-translate-backfill-2027-01-01.mjs --skus <fail> --execute --no-llm   (DELTA = öine hook)
//        ... --cost-cap <usd>   (LLM-jooksu $-lagi, vaikimisi 0.50)
//
// HARD #5: öine hook kutsub --skus <delta> --no-llm (deterministlik turvavõrk, $0). LLM-jääk = AINULT
//   ühekordne backfill (source-garble käsi; nightly delta jääk → HOIATUS Telegram, inimene vaatab — HARD #6 erand).

import { execSync } from "node:child_process";
import fs from "node:fs";
import { translateMaterial } from "./lib/translate-materials.mjs";
import { MATERIAL_KEY_RE } from "./lib/material-field-keys.mjs";
import { hasResidue, residueHits } from "./lib/material-residue.mjs";
import { acquireStackLock } from "./lib/stack-lock.mjs";

const DRY = !process.argv.includes("--execute");
const NO_LLM = process.argv.includes("--no-llm");
// --all-spec: rakenda glossary KÕIGILE spec-väljadele (mitte ainult material-key). Glossary on
//   materjali-spetsiifiline (ei puuduta grammatikat) → ohutu lühikestel spec-väärtustel. Müügipunkte EI puuduta.
const ALL_SPEC = process.argv.includes("--all-spec");
const KEY_OK = (k) => ALL_SPEC ? true : MATERIAL_KEY_RE.test(k);
const TS = "2027-01-01";
const BATCH = `material-${TS}`;
const capIdx = process.argv.indexOf("--cost-cap");
const COST_CAP = capIdx >= 0 ? parseFloat(process.argv[capIdx + 1]) : 0.50;

const skusIdx = process.argv.indexOf("--skus");
const SKUS_FILE = skusIdx >= 0 ? process.argv[skusIdx + 1] : null;
const DELTA_SKUS = SKUS_FILE
  ? fs.readFileSync(SKUS_FILE, "utf8").split("\n").map(s => s.trim()).filter(Boolean)
  : null;

const getDB = () => execSync("docker ps --format '{{.Names}}' | grep '^db-k33g' | grep -v worker | head -1", { encoding: "utf8" }).trim();
let DB = getDB();
const psql = (sql) => execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -q -v ON_ERROR_STOP=1 -f -`, { input: sql, encoding: "utf8", maxBuffer: 1 << 30 });
const psqlAt = (sql) => execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -At -f -`, { input: sql, encoding: "utf8", maxBuffer: 1 << 30 });
const sq = (s) => `$S$${String(s).replace(/\$S\$/g, "")}$S$`; // dollar-quote kaitse

// Kandidaadid: kõik tooted specs-iga (delta: selle öö SKU-d). Väljad filtreeritakse JS-is (MATERIAL_KEY_RE).
function readCandidates() {
  let deltaFilter = "";
  if (DELTA_SKUS) {
    if (!DELTA_SKUS.length) return [];
    deltaFilter = `  AND p.metadata->>'vevor_sku' IN (${DELTA_SKUS.map(sq).join(",")})\n`;
  }
  const raw = psqlAt(`
SELECT jsonb_build_object('id',p.id,'sku',p.metadata->>'vevor_sku','specs',p.metadata->'specs')::text
FROM product p
WHERE p.deleted_at IS NULL AND p.metadata->'specs' IS NOT NULL
${deltaFilter};`);
  const rows = [];
  for (const line of raw.trim().split("\n")) { if (line && line.startsWith("{")) { try { rows.push(JSON.parse(line)); } catch { /* */ } } }
  return rows;
}

// Üks "muudatus" = üks spec-väli (string või .d). path = ['specs',key] või ['specs',key,'d'].
function collectChanges(rows) {
  const changes = [];
  for (const r of rows) {
    const specs = r.specs; if (!specs || typeof specs !== "object") continue;
    for (const [k, v] of Object.entries(specs)) {
      if (!KEY_OK(k)) continue;
      const isObj = v && typeof v === "object" && typeof v.d === "string";
      const val = typeof v === "string" ? v : (isObj ? v.d : null);
      if (!val) continue;
      const { result, changed } = translateMaterial(val);
      // SISULINE muudatus = glossary asendas termini, MITTE ainult tühiku-trim.
      // translateMaterial normaliseerib alati tühikud; kui ainus erinevus on tühik → EI ole sisuline.
      const normOld = val.replace(/[ \t]{2,}/g, " ").trim();
      const substantive = changed && result !== normOld;
      if (!substantive && !hasResidue(val)) continue; // puhas/ainult-tühik + jääk puudub → vahele
      const path = isObj ? ["specs", k, "d"] : ["specs", k];
      changes.push({ id: r.id, sku: r.sku, key: k, path, old: val, det: result, final: result, method: substantive ? "det" : "none", residual: hasResidue(result) });
    }
  }
  return changes.filter(c => c.method !== "none" || c.residual); // hoia ainult muudetud VÕI jääk-väljad
}

// Re-skänn: mitu material-välja on PÄRISdetektoris jääk-EN-iga (lib/material-residue.mjs). DELTA-scope.
function countResidue() {
  const rows = readCandidates();
  let n = 0; const ex = [];
  for (const r of rows) {
    const specs = r.specs; if (!specs || typeof specs !== "object") continue;
    for (const [k, v] of Object.entries(specs)) {
      if (!KEY_OK(k)) continue;
      const val = typeof v === "string" ? v : (v && typeof v.d === "string" ? v.d : null);
      if (val && hasResidue(val)) { n++; if (ex.length < 10) ex.push(`[${k}] ${val} (${residueHits(val).join(",")})`); }
    }
  }
  return { n, ex };
}

function writeChanges(changes) {
  const CH = 200;
  for (let i = 0; i < changes.length; i += CH) {
    const chunk = changes.slice(i, i + CH);
    const sql = ["BEGIN;"];
    for (const c of chunk) {
      const pathArr = `ARRAY[${c.path.map(sq).join(",")}]`;
      sql.push(`UPDATE product SET metadata=jsonb_set(metadata,${pathArr},to_jsonb(${sq(c.final)}::text)),updated_at=now() WHERE id=${sq(c.id)};`);
    }
    sql.push("COMMIT;");
    psql(sql.join("\n"));
  }
}

// ── LLM-jääk (Haiku): tõlgi source-garble väljad, cost-cap. Tagastab {done, spent, stopped}. ──
async function llmResidue(residuals) {
  const { callMessages } = await import("./lib/llm-client.mjs");
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) { console.log("  LLM-jääk: ANTHROPIC_API_KEY puudub → SKIP (determin. jääk jääb)."); return { done: 0, spent: 0, stopped: "no_key" }; }
  const MODEL = "claude-haiku-4-5";
  const SYS = [
    "Oled eesti e-poe materjali-toimetaja. Sisend = toote materjali/värvi spec-väli, milles on veel ingliskeelseid sõnu.",
    "Tõlgi KÕIK ingliskeelsed sõnad korrektseks eesti keeleks — MITTE ÜHTEGI ingliskeelset sõna ei tohi tulemusse jääda.",
    "Kui mõne sõna täpne tähendus on ebaselge (nt 'split', 'webbing', 'heat transfer print'), anna loomulik eestikeelne vaste konteksti järgi",
    "(nt tekstiilikontekstis split→lõhikuga, webbing→punutud pael, heat transfer print→kuumsiirdetrükk) VÕI jäta ebaoluline sõna hoopis välja.",
    "SÄILITA: koodid (600D, Q235, N42, PP, PE, PU, PVC, ABS, TPU, SPCC, HIPS jne), loansõnad (Oxford, Corten), numbrid ja ühikud.",
    "Ära lisa selgitusi. Tagasta AINULT puhas eestikeelne väärtus (üks rida).",
  ].join(" ");
  let spent = 0, done = 0;
  for (const c of residuals) {
    const estNext = 0.002; // Haiku ~ <1k in + <0.2k out ≈ $0.001-0.002
    if (spent + estNext > COST_CAP) { console.log(`  ⚠️ cost-cap $${COST_CAP} → LLM-jääk peatatud (${done} tehtud, ${residuals.length - done} jääb).`); return { done, spent, stopped: "cap" }; }
    try {
      const { text, usage } = await callMessages({
        apiKey, task: "material-translate",
        // Haiku 4.5 EI toeta adaptive thinking → ehita keha ise (ilma thinking/output_config).
        body: {
          model: MODEL, max_tokens: 300,
          system: [{ type: "text", text: SYS, cache_control: { type: "ephemeral" } }],
          messages: [{ role: "user", content: [{ type: "text", text: c.old }] }],
        },
      });
      spent += (usage?.input_tokens || 0) / 1e6 * 1.0 + (usage?.output_tokens || 0) / 1e6 * 5.0;
      const cand = (text || "").trim().split("\n")[0].trim();
      if (cand && !hasResidue(cand)) { c.final = cand; c.method = "llm"; c.residual = false; done++; }
      else { console.log(`  ⚠️ LLM jääk alles: "${c.old}" → "${cand}" — jätan determin. tulemuse.`); }
    } catch (e) {
      console.log(`  ⚠️ LLM-viga (${c.sku} ${c.key}): ${e.message.slice(0, 120)} — jätan determin.`);
      if (e.degrade) return { done, spent, stopped: e.degrade };
    }
  }
  return { done, spent, stopped: null };
}

(async () => {
  console.log(`Material-backfill ${TS}${DRY ? " [DRY]" : " [EXECUTE]"}${NO_LLM ? " [NO-LLM]" : ""}${DELTA_SKUS ? ` [DELTA ${DELTA_SKUS.length} SKU]` : " [KOGU KORPUS]"} | cost-cap $${COST_CAP} | DB=${DB}`);
  console.log(`Glossary locked-vorme: ${(await import("./lib/translate-materials.mjs"))._glossarySize()}`);
  const rows = readCandidates();
  console.log(`Kandidaat-tooteid (specs-iga): ${rows.length}`);

  const changes = collectChanges(rows);
  const det = changes.filter(c => c.method === "det");
  const residuals = changes.filter(c => c.residual);
  console.log(`Deterministlik muudab: ${det.length} välja`);
  console.log(`Jääk (PÄRAST determin., LLM-kandidaat): ${residuals.length} välja`);
  console.log(`\n--- determin. näited (kuni 20) ---`);
  for (const c of det.slice(0, 20)) console.log(`  [${c.key}] "${c.old}" → "${c.det}"`);
  if (residuals.length) { console.log(`\n--- jääk näited ---`); for (const c of residuals.slice(0, 20)) console.log(`  [${c.key}] "${c.old}"`); }

  if (DRY) {
    const before = countResidue();
    console.log(`\n[DRY] jääk-EN material-välju praegu DB-s: ${before.n}. EXECUTE: --execute`);
    process.exit(0);
  }

  const lock = acquireStackLock({ holder: "material-backfill", waitMs: 60000 });
  if (!lock) { console.error("stack-lukk hõivatud (deploy käib?) — katkesta."); process.exit(1); }

  const before = countResidue();

  // LLM-jääk ENNE kirjutust (et undo + write oleks üks komplekt). Ainult kui --execute + !NO_LLM.
  let llm = { done: 0, spent: 0, stopped: "skip" };
  if (!NO_LLM && residuals.length) { console.log(`\nLLM-jääk (Haiku, cost-cap $${COST_CAP})...`); llm = await llmResidue(residuals); console.log(`  LLM tõlkis: ${llm.done}/${residuals.length}, kulu ~$${llm.spent.toFixed(4)}${llm.stopped ? ` (stopp: ${llm.stopped})` : ""}`); }

  const toWrite = changes.filter(c => c.final !== c.old);
  if (!toWrite.length) { console.log("Midagi kirjutada pole."); process.exit(0); }

  // undo-snapshot
  psql(`CREATE TABLE IF NOT EXISTS xl_material_translate_undo(product_id text, field_key text, old_value text, new_value text, method text, batch text, created_at timestamptz DEFAULT now());`);
  for (let i = 0; i < toWrite.length; i += 200) {
    const chunk = toWrite.slice(i, i + 200);
    const sql = ["BEGIN;"];
    for (const c of chunk) sql.push(`INSERT INTO xl_material_translate_undo(product_id,field_key,old_value,new_value,method,batch) VALUES (${sq(c.id)},${sq(c.key)},${sq(c.old)},${sq(c.final)},${sq(c.method)},${sq(BATCH)});`);
    sql.push("COMMIT;"); psql(sql.join("\n"));
  }
  console.log(`Undo-snapshot: ${toWrite.length} rida → xl_material_translate_undo (batch ${BATCH})`);

  writeChanges(toWrite);
  console.log(`Kirjutatud: ${toWrite.length} välja (det ${toWrite.filter(c=>c.method==="det").length}, llm ${toWrite.filter(c=>c.method==="llm").length})`);

  DB = getDB();
  const after = countResidue();
  console.log(`\n>>> jääk-EN material-välju: ${before.n} → ${after.n}  (siht 0)`);
  if (after.n) { console.log(`jääk näited:`); for (const e of after.ex) console.log(`  ${e}`); }
  fs.writeFileSync(`/tmp/claude-0/material-result-${TS}.json`, JSON.stringify({ candidates: rows.length, det: det.length, residuals: residuals.length, llmDone: llm.done, llmSpent: llm.spent, written: toWrite.length, residueBefore: before.n, residueAfter: after.n }, null, 1));
  console.log(after.n === 0 ? `✅ VALMIS — jääk 0` : `⚠️ VALMIS aga jääk ${after.n} alles`);
  process.exit(0);
})();
