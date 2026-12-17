#!/usr/bin/env node
/*
 * intra-qa-referents.mjs — SÕLTUMATU referents intra-qa "kesk"-kindlusega misfitidele.
 *
 * MIKS (Tarmo 2026-12-17, P4 GO #2): Opus (intra-qa-judge) flag'is 79 kesk-kindlusega misfitti.
 * Kesk = ebakindel → HARD RULE #6: eskaleeru TEISELE mudelile (sõltumatu referents), MITTE inimese
 * järjekorda. Siin = PIME A/B: Sonnet-5 näeb toodet + mõlemat kandidaat-L3 (praegune + Opuse-
 * soovitatud) NEUTRAALSES järjekorras näidistega, EI näe Opuse otsust/põhjendust/kindlust.
 *   - Sonnet valib soovitatud_l3 → NÕUS (liiguta).
 *   - Sonnet valib praeguse / kumbki → ERI ARVAMUS (jäta + erandite nimekiri).
 *
 * KASUTUS: set -a; . /opt/eumotors-tasks/.env; set +a
 *   node scripts/intra-qa-referents.mjs [--cost-cap 5] [--estimate]
 * EI muuda DB-d (ainult SELECT + LLM). Väljund: reports/intra-referents-2026-12-17.json
 * (migreerimist teeb eraldi samm, nagu 20 kõrge puhul — link-move + reindex + smoke + undo).
 */
import { execSync } from "node:child_process";
import fs from "node:fs";
import { callMessages } from "./lib/llm-client.mjs";
import { currentSpend, costCapReached } from "./lib/spend-guard.mjs";

const args = process.argv.slice(2);
const ESTIMATE = args.includes("--estimate");
const COST_CAP = args.includes("--cost-cap") ? +args[args.indexOf("--cost-cap") + 1] : 5;
const MODEL = "claude-sonnet-5";   // SÕLTUMATU — teine mudel kui Opus-judge
const SAMPLE = 6;                  // näidis-toodet per kandidaat-L3 (pime kontekst)
const VERDICTS = "/opt/eumotors-tasks/reports/intra-verdiktid.json";
const OUT = "/opt/xlmarket-github/reports/intra-referents-2026-12-17.json";

let DB = "";
try { DB = execSync("docker ps --format '{{.Names}}' | grep '^db-k33g' | head -1", { encoding: "utf8" }).trim(); } catch {}
if (!DB) { console.error("🔴 db-k33g konteinerit ei leitud."); process.exit(2); }
const q = (sql) => execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -At -F '\t' -f -`, { input: sql, encoding: "utf8" }).trim();

const v = JSON.parse(fs.readFileSync(VERDICTS, "utf8"));
const kesk = v.misfits.filter((m) => m.confidence === "kesk");
console.error(`Kesk-misfite: ${kesk.length}`);

// näidis-tiitlid per L3 (cache) — pime kontekst, mõlemale kandidaadile
const sampleCache = {};
function samples(l3) {
  if (sampleCache[l3]) return sampleCache[l3];
  const rows = q(`SELECT left(p.title,80) FROM product_category_product pcp JOIN product p ON p.id=pcp.product_id
    WHERE pcp.product_category_id='${l3}' ORDER BY p.title LIMIT ${SAMPLE};`).split("\n").filter(Boolean);
  return (sampleCache[l3] = rows);
}
// toote tiitel
function title(pid) {
  return (q(`SELECT left(title,80) FROM product WHERE id='${pid}';`) || "").trim();
}

// grupeeri mainide kaupa
const byMain = {}; kesk.forEach((m) => (byMain[m.main] ||= []).push(m));
const calls = Object.entries(byMain);

if (ESTIMATE) {
  let chars = calls.length * 1200; kesk.forEach(() => chars += 1120);
  const inTok = Math.round(chars / 1.5), outTok = calls.length * 250;
  const cost = (inTok / 1e6) * 3 + (outTok / 1e6) * 15;
  console.error(`KULU-PROGNOOS: input ~${(inTok / 1000).toFixed(0)}k · output ~${(outTok / 1000).toFixed(0)}k · ~$${cost.toFixed(2)} (Sonnet-5)`);
  process.exit(0);
}

const KEY = process.env.ANTHROPIC_API_KEY;
if (!KEY) { console.error("🔴 ANTHROPIC_API_KEY puudub."); process.exit(2); }
const startUsd = currentSpend().total_usd;

// PIME A/B: iga misfit → kandidaadid [current, suggested] SORT'itud id järgi (Opuse valik peidus)
function buildBlocks(misfits) {
  return misfits.map((m, i) => {
    const cands = [m.current_l3, m.suggested_l3].sort(); // neutraalne järjekord
    const t = title(m.product_id);
    const candText = cands.map((c) => {
      const nm = c === m.current_l3 ? m.current_name : m.suggested_name;
      return `  ${c} = "${nm}"\n    näidised: ${samples(c).map((s) => `"${s}"`).join(" · ")}`;
    }).join("\n");
    return `[${i + 1}] toode ${m.product_id}: "${t}"\n  KANDIDAADID (kumba L3-sse kuulub paremini?):\n${candText}`;
  }).join("\n\n");
}

const results = [];
for (let ci = 0; ci < calls.length; ci++) {
  const [main, misfits] = calls[ci];
  const prompt = `Oled tootekategoriseerimise ekspert Eesti e-poes. Main (ülem-kategooria): "${main}".

Allpool on tooteid. IGA toote juures on 2 kandidaat-L3-kategooriat (näidis-toodetega). Otsusta SISU põhjal (tüüp/otstarve, MITTE nimi), kumba L3-sse toode KUULUB paremini. Kui AINULT üks sobib selgelt → vali see. Kui kumbki ei sobi (toode kuulub hoopis mujale) → "kumbki".

${buildBlocks(misfits)}

Vasta AINULT JSON-massiiviga, üks objekt toote kohta järjekorras:
[{"product_id":"...","best_l3":"pcat_... (ühe kandidaadi id) VÕI kumbki","reason":"lühi (≤10 sõna)"}]`;

  const body = { model: MODEL, max_tokens: 2000, thinking: { type: "adaptive" }, output_config: { effort: "low" }, messages: [{ role: "user", content: prompt }] };
  try {
    const { text } = await callMessages({ apiKey: KEY, task: "qa:intra-ref", body, ctx: "intra-qa-referents" });
    const m = (text || "").match(/\[[\s\S]*\]/);
    if (!m) throw new Error("JSON puudub: " + (text || "").slice(0, 120));
    const arr = JSON.parse(m[0]);
    for (const r of arr) {
      const orig = misfits.find((x) => x.product_id === r.product_id);
      if (!orig) continue;
      const agree = r.best_l3 === orig.suggested_l3;
      results.push({
        product_id: orig.product_id, main, title: title(orig.product_id),
        current_l3: orig.current_l3, current_name: orig.current_name,
        suggested_l3: orig.suggested_l3, suggested_name: orig.suggested_name,
        opus_reason: orig.reason,
        sonnet_best: r.best_l3, sonnet_reason: r.reason,
        agree,
      });
    }
    console.error(`  [${ci + 1}/${calls.length}] ${main} → ${arr.length} vastust`);
  } catch (e) { console.error(`  kutse ${ci} (${main}) VIGA: ${e.message}`); }

  // cost-cap kontroll peale iga kutset
  if (costCapReached(startUsd, currentSpend().total_usd, COST_CAP)) {
    console.error(`🛑 COST-CAP $${COST_CAP} saavutatud → peatun (${results.length} tehtud).`); break;
  }
}

const agreed = results.filter((r) => r.agree);
const disagreed = results.filter((r) => !r.agree);
fs.writeFileSync(OUT, JSON.stringify({
  generated: new Date().toISOString(), model: MODEL, referents_of: "intra-verdiktid.json (kesk)",
  total: results.length, agreed: agreed.length, disagreed: disagreed.length, results,
}, null, 1));
const spent = (currentSpend().total_usd - startUsd).toFixed(2);
console.error(`\nVALMIS: ${results.length} hinnatud · NÕUS (liiguta) ${agreed.length} · ERI ARVAMUS (jäta) ${disagreed.length} · kulu ~$${spent}`);
console.error(`→ ${OUT}`);
