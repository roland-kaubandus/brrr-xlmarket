#!/usr/bin/env node
/**
 * dims-judge-validate.mjs — OPUS-VALIM kohtuniku (Haiku) otsustest (Tarmo samm c).
 *
 * ENNE backfill-kirjutust: võtab N (vaikimisi 30) JUHUSLIKKU kohtuniku-otsust verdicts-failist,
 * esitab Opusele (claude-opus-4-8) SÕLTUMATULT sama allika + kandidaadid, Opus otsustab ise.
 * Võrdleb: AGREE / JUDGE_WRONG (vale mõõt valitud → KRIITILINE) / JUDGE_OVERCONSERVATIVE (peitis, kuid lahendatav → OK fail-closed).
 * Lävi: JUDGE_WRONG == 0 → backfill lubatud. Muidu STATUS=FAIL.
 */
import fs from "node:fs";
import { callMessages } from "./lib/llm-client.mjs";
import { currentSpend } from "./lib/spend-guard.mjs";
import { judgeDimsUser, reconcileDimsDet } from "./lib/dims-reconcile.mjs";

const args = process.argv.slice(2);
const val = (f, d) => { const i = args.indexOf(f); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const VERDICTS = val("--verdicts", "");
const N = parseInt(val("--n", "30"), 10);
const SEED = parseInt(val("--seed", "42"), 10);
const API_KEY = process.env.ANTHROPIC_API_KEY;
if (!VERDICTS) { console.error("🔴 --verdicts <fail> kohustuslik"); process.exit(2); }

// deterministlik pseudo-random valim (seemnega → korratav)
function sample(arr, n, seed) {
  let s = seed; const rnd = () => { s = (s * 1103515245 + 12345) & 0x7fffffff; return s / 0x7fffffff; };
  const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a.slice(0, n);
}

const VAL_SYS = `Sa oled SÕLTUMATU mõõtmete-kohtunik (teine arvamus). Antakse toote toore allikas + kandidaat-mõõtmed, mis lahknevad. Otsusta ISE, milline on toote TEGELIK VÄLISMÕÕT, VÕI kas seda ei saa kindlalt määrata. EI karbi/pakend (~1.1-1.3× suurem), EI katvuse-pindala, EI üksiku osa mõõt. Spetsid on ankur.
Seejärel antakse ESIMESE kohtuniku otsus. Hinda:
- AGREE: esimese otsus on õige (sama tulemus, või mõlemad põhjendatult ebakindlad).
- JUDGE_WRONG: esimene valis VALE mõõdu (kuvaks kliendile vale) — KRIITILINE.
- JUDGE_OVERCONSERVATIVE: esimene märkis ebakindlaks, kuid allikast SAAB kindlalt määrata (peidab lahendatava — ohutu, aga liiga ettevaatlik).
Tagasta AINULT tööriista-kutse.`;
const VAL_TOOL = {
  name: "emit_validation",
  input_schema: {
    type: "object",
    properties: {
      verdict: { type: "string", enum: ["AGREE", "JUDGE_WRONG", "JUDGE_OVERCONSERVATIVE"] },
      opus_pick: { type: "string", description: "Sinu enda otsus lühidalt (nt '765x360x1133 mm' või 'ebakindel')." },
      note: { type: "string", description: "Lühi-põhjendus." },
    },
    required: ["verdict", "opus_pick", "note"],
  },
};

(async () => {
  const vdata = JSON.parse(fs.readFileSync(VERDICTS, "utf8"));
  const judged = vdata.results.filter((r) => r.judged && (r.action === "replace" || r.action === "null"));
  if (!judged.length) { console.log("STATUS=OK pole kohtuniku-otsuseid valideerida"); return; }
  const picks = sample(judged, Math.min(N, judged.length), SEED);
  console.log(`🧪 Opus-valim: ${picks.length}/${judged.length} kohtuniku-otsust · DB-vaba (verdicts-failist)`);

  // vaja allikat → loen DB-st värskelt (ainult valimi ID-d)
  const { execSync } = await import("node:child_process");
  const DB = execSync("docker ps --format '{{.Names}}' | grep '^db-k33g' | head -1").toString().trim();
  const sqlStr = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const sql = `SELECT replace(encode(convert_to(json_build_object('id',id,'title',left(coalesce(title,''),400),'dimensions',metadata->'dimensions','specs',metadata->'specs','description',left(coalesce(description,''),6000),'sanitized',left(coalesce(metadata->>'sanitized_description',''),2500))::text,'UTF8'),'base64'),chr(10),'') FROM product WHERE id IN (${picks.map((p) => sqlStr(p.id)).join(",")});`;
  const src = new Map();
  for (const l of execSync(`docker exec -i ${DB} psql -U xlmarket -d xlmarket -tA -v ON_ERROR_STOP=1`, { input: sql, maxBuffer: 1 << 30 }).toString().split("\n").filter((x) => x.trim()))
    { try { const o = JSON.parse(Buffer.from(l.trim(), "base64").toString("utf8")); src.set(o.id, o); } catch {} }

  const rows = [];
  for (const r of picks) {
    const p = src.get(r.id); if (!p) continue;
    const judgeDecision = r.action === "null" ? "EBAKINDEL (peidab mõõdu)" : `VALIS ${r.dims.high}x${r.dims.wide}x${r.dims.long} ${r.dims.unit} (K×L×P)`;
    const det = reconcileDimsDet(p); // taastab samad kandidaadid Opuse ette
    const user = `${judgeDimsUser(p, det)}

── ESIMESE KOHTUNIKU OTSUS: ${judgeDecision}
   põhjendus: ${r.reason || r.verdict?.why || ""}

Otsusta ise, siis hinda esimese otsus (AGREE / JUDGE_WRONG / JUDGE_OVERCONSERVATIVE).`;
    const { json } = await callMessages({ apiKey: API_KEY, task: "dims:validate", body: { model: "claude-opus-4-8", max_tokens: 500, system: VAL_SYS, tools: [VAL_TOOL], tool_choice: { type: "tool", name: VAL_TOOL.name }, messages: [{ role: "user", content: user }] } });
    const out = (json.content || []).find((x) => x.type === "tool_use")?.input || { verdict: "JUDGE_WRONG", note: "parse-fail" };
    rows.push({ id: r.id, action: r.action, judge: judgeDecision, ...out });
  }

  const counts = {};
  for (const x of rows) counts[x.verdict] = (counts[x.verdict] || 0) + 1;
  console.log("\n=== OPUS-VALIM TULEMUS ===");
  for (const x of rows) console.log(`  [${x.verdict.padEnd(22)}] ${x.id}\n     kohtunik: ${x.judge}\n     opus: ${x.opus_pick} — ${x.note}`);
  console.log(`\ncounts: ${JSON.stringify(counts)} · spend=$${currentSpend().total_usd.toFixed(3)}`);
  const wrong = counts.JUDGE_WRONG || 0;
  console.log(wrong === 0 ? `STATUS=OK JUDGE_WRONG=0 → backfill lubatud (overconservative=${counts.JUDGE_OVERCONSERVATIVE || 0})` : `STATUS=FAIL JUDGE_WRONG=${wrong} → ÄRA kirjuta, paranda kohtunik`);
  process.exit(wrong === 0 ? 0 : 1);
})();
