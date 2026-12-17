#!/usr/bin/env node
/**
 * Tagantjärele OPUS-audit (Tarmo 2026-12-16 GO item 1):
 *   30 reconcile-paranduse otsust (194-st) + 20 re-GEN teksti (159-st) täis-sourceCorpus'ega → 0 viga.
 *   Viga → raport + undo-nimekiri (EI tee undot ise; väljastab id-d + juhise).
 *
 * READ-ONLY (DRY): ei kirjuta DB-sse, ei võta stack-lukku.
 * Mudel: claude-opus-4-8 (sõltumatu teine-silm, mitte sama Haiku/Sonnet mis algselt otsustas).
 *
 * Sisend (scratchpad):
 *   audit-corpus.json   — [{id,title,description,sanitized,sanitized_rich,selling_points,specs,dimensions,vptype,title_en_clean,description_en_clean}]
 *   audit-recon.json    — 30 reconcile otsust [{id,action,src,reason,old,dims,verdict,judged}]
 *   audit-regen-ids.json— 20 re-GEN [{id,done,prev}]
 * Väljund: reports/audit-recon-regen-<ts>.md + .json
 */
import fs from "fs";
import { callMessages } from "./lib/llm-client.mjs";
import { sourceCorpus } from "./lib/en-master-clean.mjs";

const SP = "/tmp/claude-0/-opt-xlmarket-github/8966820c-cfb5-4418-ab04-7e331739a85c/scratchpad";
const corpus = JSON.parse(fs.readFileSync(`${SP}/audit-corpus.json`, "utf8"));
const recon = JSON.parse(fs.readFileSync(`${SP}/audit-recon.json`, "utf8"));
const regen = JSON.parse(fs.readFileSync(`${SP}/audit-regen-ids.json`, "utf8"));
const byId = Object.fromEntries(corpus.map((c) => [c.id, c]));
const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) { console.error("ANTHROPIC_API_KEY puudub"); process.exit(1); }
const MODEL = "claude-opus-4-8";

// Allika-korpus tuleb JAGATUD SSoT-st (en-master-clean.mjs sourceCorpus): title + description +
// selling_points + specsLines(specs) + dimsLines(dims) + JSON dims. Nii EI SAA ükski väli (eriti
// selling_points + specs) vaikselt ära jääda — täpselt 28/30 mõõtmisviga, mille item 5 välistab.
// Siia lisanduvad AINULT audit-spetsiifilised lisad, mida sourceCorpus ei kata (VEVOR-tüüp, rich-kirjeldus).
const srcBlock = (c) => {
  const extras = [
    c.vptype ? `VEVOR_TYPE: ${c.vptype}` : "",
    c.sanitized_rich ? `RICH: ${String(c.sanitized_rich).slice(0, 1500)}` : "",
  ].filter(Boolean);
  return [sourceCorpus(c), ...extras].join("\n");
};

// ---------- RECONCILE audit ----------
const RECON_SYS = `Sa oled range mõõtmete-faktikontrollija e-poele. Antakse toote TOORE allikas (title + kirjeldus + spetsid + struktuurveeru-mõõt) ning OTSUS, mis tehti toote salvestatud välismõõtmete kohta. Otsus võis olla: KEEP (jäta senine), REPLACE (asenda uue kolmikuga), NULL (peida, ebakindel).
Sinu ülesanne: määra allikast SÕLTUMATULT toote TEGELIK VÄLISMÕÕT (H×W×L), seejärel hinda, kas tehtud otsus on ÕIGE.
KRIITILINE: metoodika suur risk on PAKENDI/KARBI/KOMPONENDI mõõdu valimine toote enda mõõdu asemel. "Package Size"/"Carton"/"Box"/üksiku osa mõõt EI OLE toote välismõõt. Kui otsus valis pakendi/komponendi mõõdu → WRONG.
Ole konservatiivne: kui allikast EI SAA mõõtu usaldusväärselt määrata, siis NULL on õige otsus (mitte viga).`;
const RECON_SCHEMA = {
  type: "object",
  properties: {
    correct: { type: "boolean", description: "true kui tehtud otsus (keep/replace/null + valitud kolmik) on allikaga kooskõlas ja EI vali pakendi/komponendi mõõtu." },
    true_dims: { type: "string", description: "Mida allikas toote tegeliku välismõõdu kohta ütleb (lühidalt), või 'ebamäärane'." },
    issue: { type: "string", description: "Kui correct=false: TÄPNE viga (nt 'valis Package Size 1100x65x100, tegelik toode 1000x64x29.6'). Kui correct=true: tühi string." },
  },
  required: ["correct", "true_dims", "issue"],
  additionalProperties: false,
};
async function auditRecon(r) {
  const c = byId[r.id];
  if (!c) return { id: r.id, correct: null, issue: "corpus-puudu" };
  const decision = `OTSUS: action=${r.action}${r.judged ? " (kohtunik-otsus)" : " (determinist)"} · src=${r.src} · reason=${r.reason}
SENINE salvestatud mõõt (old): ${JSON.stringify(r.old)}
${r.action === "replace" ? `ASENDATI selleks (dims): ${JSON.stringify(r.dims)}` : r.action === "null" ? "PEIDETI (null)." : "JÄETI senine (keep)."}`;
  const user = `${srcBlock(c)}\n\n===\n${decision}\n\nKas see otsus on ÕIGE? Kontrolli eriti, et EI valitud pakendi/karbi/komponendi mõõtu toote välismõõdu asemel.`;
  const { text } = await callMessages({
    apiKey, task: "audit", model: MODEL, system: RECON_SYS,
    messages: [{ role: "user", content: [{ type: "text", text: user }] }],
    maxTokens: 900, schema: RECON_SCHEMA, cacheSystem: true, ctx: "audit-recon",
  });
  const v = JSON.parse(text);
  return { id: r.id, action: r.action, judged: r.judged, correct: v.correct, true_dims: v.true_dims, issue: v.issue || "" };
}

// ---------- RE-GEN audit ----------
const REGEN_SYS = `Sa oled range sisu-faktikontrollija e-poele. Antakse toote TOORE allikas (title + müügipunktid + spetsid + mõõt + kirjeldus) ja GENEREERITUD puhas EN-sisu: title_en_clean (lühike pealkiri) + description_en_clean (3-5 lauset proosa).
Hinda GENEREERITUD teksti KOLME kriteeriumi järgi:
1. TRUTHFUL: iga väide tuleb allikast. EI väljamõeldud fakte/numbreid/omadusi, mida allikas ei toeta.
2. NO-FORBIDDEN-CLAIM: EI konkreetseid tehnilisi lubadusi/numbreid, mis EI kehti kindlalt (nt kui allikas ei kinnita "waterproof"/"2.7 kg"/"4000 cycles" → ei tohi genereeritus olla).
3. NO-PACKAGE-DIM-LEAK: genereeritud tekstis EI tohi olla pakendi/karbi mõõtu toote mõõduna, ega vananenud/vale mõõtu.
4. CLEAN-EN: puhas inglise proosa, mitte VEVOR-keyword-dump, mitte muu keel.
DEFECT = mis tahes kriteeriumi rikkumine. Ole range AGA õiglane — toote-omane tehniline spets, mida allikas kinnitab, EI ole defekt.`;
const REGEN_SCHEMA = {
  type: "object",
  properties: {
    clean: { type: "boolean", description: "true kui KÕIK 4 kriteeriumi täidetud." },
    defects: { type: "array", items: { type: "string" }, description: "Iga defekt eraldi (tühi kui clean). Nt 'description väidab waterproof, allikas ei kinnita'." },
  },
  required: ["clean", "defects"],
  additionalProperties: false,
};
async function auditRegen(r) {
  const c = byId[r.id];
  if (!c) return { id: r.id, clean: null, defects: ["corpus-puudu"] };
  const gen = `GENEREERITUD title_en_clean: ${c.title_en_clean || "(puudub)"}\nGENEREERITUD description_en_clean: ${c.description_en_clean || "(puudub)"}`;
  const user = `${srcBlock(c)}\n\n===\n${gen}\n\nKas genereeritud tekst on puhas (truthful + no-forbidden-claim + no-package-dim-leak + clean-EN)?`;
  const { text } = await callMessages({
    apiKey, task: "audit", model: MODEL, system: REGEN_SYS,
    messages: [{ role: "user", content: [{ type: "text", text: user }] }],
    maxTokens: 900, schema: REGEN_SCHEMA, cacheSystem: true, ctx: "audit-regen",
  });
  const v = JSON.parse(text);
  return { id: r.id, metrized: !!r.done?.metrized, clean: v.clean, defects: Array.isArray(v.defects) ? v.defects : [] };
}

// ---------- runner (small concurrency) ----------
async function pool(items, fn, conc = 4) {
  const out = []; let i = 0;
  async function worker() { while (i < items.length) { const idx = i++; try { out[idx] = await fn(items[idx]); } catch (e) { out[idx] = { id: items[idx].id, error: String(e.message).slice(0, 120) }; } process.stderr.write("."); } }
  await Promise.all(Array.from({ length: conc }, worker));
  return out;
}

(async () => {
  console.error(`Opus-audit: ${recon.length} reconcile + ${regen.length} re-GEN (mudel ${MODEL})`);
  const reconRes = await pool(recon, auditRecon, 8);
  const regenRes = await pool(regen, auditRegen, 8);
  process.stderr.write("\n");

  const reconBad = reconRes.filter((r) => r.correct === false);
  const reconErr = reconRes.filter((r) => r.error || r.correct == null);
  const regenBad = regenRes.filter((r) => r.clean === false);
  const regenErr = regenRes.filter((r) => r.error || r.clean == null);

  const ts = new Date().toISOString().replace(/[:.]/g, "").slice(0, 15);
  const jsonOut = { ts, model: MODEL, recon: reconRes, regen: regenRes, summary: { recon_n: reconRes.length, recon_wrong: reconBad.length, recon_err: reconErr.length, regen_n: regenRes.length, regen_defect: regenBad.length, regen_err: regenErr.length } };
  fs.writeFileSync(`reports/audit-recon-regen-${ts}.json`, JSON.stringify(jsonOut, null, 1));

  const md = [];
  md.push(`# Tagantjärele Opus-audit — reconcile + re-GEN (${ts})`);
  md.push(`Mudel: **${MODEL}** (sõltumatu teine-silm). Täis-sourceCorpus (title+SP+specs+dims+kirjeldus).`);
  md.push(``);
  md.push(`## Kokkuvõte`);
  md.push(`- RECONCILE: ${reconRes.length} otsust · **VIGU: ${reconBad.length}** · viga/errorit: ${reconErr.length}`);
  md.push(`- RE-GEN: ${regenRes.length} teksti · **DEFEKTE: ${regenBad.length}** · viga/errorit: ${regenErr.length}`);
  md.push(``);
  if (reconBad.length) {
    md.push(`## ❌ RECONCILE VIGAD (undo-kandidaadid)`);
    for (const r of reconBad) md.push(`- \`${r.id}\` (${r.action}${r.judged ? ",judge" : ""}): ${r.issue} | tegelik: ${r.true_dims}`);
    md.push(``);
  }
  if (regenBad.length) {
    md.push(`## ❌ RE-GEN DEFEKTID (undo-kandidaadid)`);
    for (const r of regenBad) md.push(`- \`${r.id}\`${r.metrized ? " (metrized)" : ""}: ${r.defects.join(" · ")}`);
    md.push(``);
  }
  if (reconErr.length || regenErr.length) {
    md.push(`## ⚠️ ERRORID (korpus/API)`);
    for (const r of [...reconErr, ...regenErr]) md.push(`- \`${r.id}\`: ${r.error || "correct/clean null"}`);
    md.push(``);
  }
  md.push(`## Verdikt`);
  md.push(reconBad.length + regenBad.length === 0 ? `✅ **0 viga** — reconcile + re-GEN kinnitatud sõltumatu Opus-auditiga.` : `❌ **${reconBad.length + regenBad.length} viga** — vt undo-kandidaadid ülal.`);
  fs.writeFileSync(`reports/audit-recon-regen-${ts}.md`, md.join("\n"));

  console.log(JSON.stringify(jsonOut.summary));
  console.log(`RAPORT: reports/audit-recon-regen-${ts}.md`);
  if (reconBad.length) console.log("RECON-WRONG:", reconBad.map((r) => r.id).join(","));
  if (regenBad.length) console.log("REGEN-DEFECT:", regenBad.map((r) => r.id).join(","));
})();
