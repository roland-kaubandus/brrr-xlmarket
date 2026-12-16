#!/usr/bin/env node
/**
 * dims-reconcile.mjs — MÕÕTMETE ALLIKA-KONFLIKTI LAHENDAJA (HARD RULE #5 SSoT).
 *
 * JUURPÕHJUS (raport reports/dim-source-conflict-audit-2026-12-15.md):
 *   metadata.dimensions = VEVOR feed STRUKTUURSED veerud (High/Wide/Long/goods_size_unit),
 *   loetud sõnasõnalt impordis. Toore kirjelduse "Size: A x B x C mm" rida on ERALDI feed-andmepunkt.
 *   Need kaks LAHKNEVAD süsteemselt (ainult 0.5% EXACT). metadata.dimensions kuvatakse PDP
 *   spetsitabelis "Mõõdud (K×L×P)" (ET+EN, LIVE) → vale mõõt juba kliendi ees.
 *
 * REEGEL (Tarmo 2026-12-15, variant 1 + fail-closed):
 *   1. Determinist lahendab enamiku: md≈raw (EXACT/NEAR) → keep; labeldatud Size + sanity → Size võidab.
 *   2. Kahtlased (suur magnituudi-vahe, md-ebatervilik, sildita vastuolu) → LLM-kohtunik (Haiku, täis-allikas).
 *   3. 🔒 KOHTUNIK KA EBAKINDEL → dims=null (spetsitabeli rida PEIDETUD) + signaal erandite nimekirja.
 *      VALE MÕÕT KUNAGI EI KUVATA. (fail-closed — kahtlus → mitte-kuvamine, mitte vale-kuvamine.)
 *
 * ÜKS TRANSFORM, KAKS KUTSUJAT (HARD RULE #5):
 *   • scripts/dims-backfill.mjs            (kogu korpus, ühekordne + undo)
 *   • scripts/pipeline-dims-reconcile.mjs  (öine import-hook, DELTA äsja-puudutatud SKU-del)
 *   → determinist + kohtunik-prompt elavad SIIN; klient + DB-kirjutus kutsujas.
 *
 * SANITY: telg >5mm, aspekt <30, mitte m-skaala katvus (max telg ≤6000mm) — rib/leht/katvus välja.
 */

import { extractDimsFromRaw } from "./en-master-clean.mjs";

export const M_DIMS_JUDGE = "claude-haiku-4-5"; // Tarmo cap $35; Opus-valim 30 enne backfilli

// ─────────────────────────── ühik → mm ───────────────────────────
const U_MM = { mm: 1, cm: 10, m: 1000, inch: 25.4, in: 25.4, '"': 25.4 };
export function toMm(v, u) {
  const f = U_MM[String(u || "cm").toLowerCase()];
  return v * (f == null ? 10 : f);
}

// ─────────────────────────── kolmik-parse ───────────────────────────
// extractDimsFromRaw väljastab "label: A x B x C unit" (unit normitud mm/cm/m/inch, silt-esimene, metric-eelis).
const TRIP_RE = /(?:([A-Za-z][\w \/-]{0,22}):\s*)?(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(mm|cm|m|inch)\b/i;
export function parseTripStr(s) {
  const m = TRIP_RE.exec(String(s || ""));
  if (!m) return null;
  const vals = [+m[2], +m[3], +m[4]];
  if (!vals.every((v) => v > 0)) return null;
  const unit = m[5].toLowerCase();
  const mm = vals.map((v) => toMm(v, unit)).slice().sort((a, b) => a - b);
  return { label: (m[1] || "").trim(), labeled: !!m[1], vals, unit, mm };
}

// ─────────────────────────── sanity ───────────────────────────
export function sane(mm) {
  if (!Array.isArray(mm) || mm.length !== 3) return false;
  const [a, , c] = mm; // sorteeritud kasvavalt
  return a > 5 && c <= 6000 && c / a <= 30;
}

// ─────────────────────────── võrdlused ───────────────────────────
export function near(x, y, tol = 0.1) {
  return x.every((v, i) => Math.abs(v - y[i]) / Math.max(v, y[i]) <= tol);
}

// Pakendi/komponendi-silt EI ole autoriteetne toote-VÄLISMÕÕT (Tarmo 2026-12-16 item 4):
// "Package/Box/Carton/Component" lähedal → mõõt kuulub pakendile/osale, mitte tootele.
// Selline labeldatud Size EI vallanda auto-replace'i (jääb kohtuniku otsustada).
export const PKG_LABEL = /\b(box|carton|pack|packing|package|packaging|parcel|crate|shipping|case|pouch|bag|poly\s*bed|bed\s*size|component)\b/i;
export function maxRatio(x, y) {
  return Math.max(...x.map((v, i) => (v >= y[i] ? v / y[i] : y[i] / v)));
}
const gdist = (x, y) => Math.max(...x.map((v, i) => Math.abs(Math.log(v / y[i]))));

// metadata.dimensions → {mm sorted, orig, sane}
export function mdToMm(d) {
  if (!d || typeof d !== "object") return null;
  const hi = +d.high, wi = +d.wide, lo = +d.long;
  const u = typeof d.unit === "string" && d.unit.trim() ? d.unit.trim() : "cm";
  if (!(hi > 0 && wi > 0 && lo > 0)) return null;
  const mm = [toMm(hi, u), toMm(wi, u), toMm(lo, u)].sort((a, b) => a - b);
  return { mm, orig: { high: hi, wide: wi, long: lo, unit: u }, sane: sane(mm) };
}

// raw-kolmik (source-order vals [A,B,C]) → {high,wide,long,unit}.
// VEVOR konventsioon "Size: L x W x H" → vals[0]=long, vals[1]=wide, vals[2]=high
// (kinnitus: record-stand specs.dimensions_height=765 = vals[2]).
export function tripToDimObj(c) {
  return { high: c.vals[2], wide: c.vals[1], long: c.vals[0], unit: c.unit };
}

function pickBestLabeled(arr, md) {
  if (!md) return arr[0];
  return arr.slice().sort((a, b) => gdist(a.mm, md.mm) - gdist(b.mm, md.mm))[0];
}

// ─────────────────────────── DETERMINIST ───────────────────────────
// Tagastab { action, source, reason, dims?, mdMm, cands }
//   action: 'keep'   — muutmist pole vaja (md≈raw või md ainus+tervik)
//           'replace'— autoriteetne Size-reast (dims = uus {high,wide,long,unit})
//           'judge'  — kahtlane, vajab LLM-kohtunikku
//           'null'   — determinist: pole ühtegi tervet mõõtu → peida + signaal
export function reconcileDimsDet(p) {
  const md = mdToMm(p.dimensions);
  const rawStrs = extractDimsFromRaw([p.description || "", p.sanitized || ""].join("\n"));
  const cands = rawStrs.map(parseTripStr).filter(Boolean);
  const sanes = cands.filter((c) => sane(c.mm));
  const labeledSane = sanes.filter((c) => c.labeled);
  const base = { mdMm: md ? md.mm : null, cands };

  // 1. md nõustub mõne terve NON-pakend raw-iga → keep (tootemõõt kinnitatud sõltumatult).
  if (md && md.sane && sanes.some((c) => near(md.mm, c.mm) && !PKG_LABEL.test(c.label || "")))
    return { action: "keep", source: "agree", reason: "md≈raw", ...base };
  // 1b. md nõustub AINULT pakend/komponent-reaga (pole NON-pakend vastet) → veerg ISE võib olla
  //     pakendimõõt (VEVOR struktuurveerg == "Package Size") → kohtunik otsustab (fail-closed).
  if (md && md.sane && sanes.some((c) => near(md.mm, c.mm) && PKG_LABEL.test(c.label || "")))
    return { action: "judge", source: "md_eq_pkg", reason: "md≈pakendi-rida — veerg võib olla pakend", ...base };

  // 2. labeldatud terve Size olemas → Size võidab (sanity läbitud).
  //    AGA pakendi/komponendi-silt (PKG_LABEL) EI ole autoriteetne toote-välismõõt:
  //    selline kandidaat jääb `sanes`-i (step 3 gap-check → judge), kuid EI vallanda auto-replace'i.
  const labeledProduct = labeledSane.filter((c) => !PKG_LABEL.test(c.label));
  if (labeledProduct.length) {
    const best = pickBestLabeled(labeledProduct, md);
    if (!md) return { action: "replace", source: "size_line", dims: tripToDimObj(best), reason: "size,no-md", ...base };
    const mr = maxRatio(md.mm, best.mm);
    if (mr <= 3) return { action: "replace", source: "size_line", dims: tripToDimObj(best), reason: `size-wins mr=${mr.toFixed(1)}`, ...base };
    return { action: "judge", source: "size_vs_md", reason: `big-gap mr=${mr.toFixed(1)}`, ...base };
  }
  // 2b. AINULT pakend/komponent-labeldatud terve Size (puhast toote-silti pole):
  //     pole md-d ankruks → ei usalda pakendi-rida tootemõõduna → kohtunik otsustab (fail-closed).
  //     (md olemas → kukub step 3-e: md võidab või gap→judge.)
  if (labeledSane.length && !md) {
    return { action: "judge", source: "pkg_label_only", reason: "ainult pakend/komponent-silt, pole md", ...base };
  }

  // 3. labeldatud terve Size puudub
  if (md && md.sane) {
    const disagree = sanes.find((c) => maxRatio(md.mm, c.mm) > 3);
    if (disagree) return { action: "judge", source: "md_vs_unlabeled", reason: "md vs sildita raw gap", ...base };
    return { action: "keep", source: "md_only", reason: "md tervik, pole paremat raw", ...base };
  }
  if (md && !md.sane) {
    if (sanes.length) return { action: "judge", source: "md_insane", reason: "md ebatervik, raw kandidaadid", ...base };
    return { action: "null", source: "md_insane", reason: "md ebatervik, pole tervet raw", ...base };
  }
  // md puudub üldse
  if (sanes.length) return { action: "replace", source: "raw_only", dims: tripToDimObj(sanes[0]), reason: "pole md, terve raw", ...base };
  return { action: "keep", source: "none", reason: "pole midagi lahendada", ...base };
}

// ─────────────────────────── LLM-KOHTUNIK (prompt SIIN, klient kutsujas) ───────────────────────────
export const JUDGE_DIMS_SYS = `Sa oled range mõõtmete-faktikontrollija e-poele. Antakse toote TOORE allikas (tarnija title + kirjeldus + spetsid) ja mitu KANDIDAAT-mõõtmete-komplekti (ühed veergudest, teised kirjelduse "Size:" reast). Need LAHKNEVAD. Sinu ülesanne: tuvasta, milline komplekt on TOOTE TEGELIK VÄLISMÕÕT (kõrgus × laius × pikkus), või kas seda EI SAA allikast usaldusväärselt määrata.

REEGLID:
- Vali komplekt, mis vastab TOOTE enda välismõõdule. EI karbi/pakendi mõõt (carton/package, tavaliselt ~1.1–1.3× suurem). EI katvuse/pindala mõõt (nt varjualuse kattepind "6 m x 3 m"). EI üksiku riba/lehe paksus.
- Kasuta spetside (specs) kõrgus/laius/pikkus väärtusi ankruna, kui olemas.
- Kui üks komplekt on selgelt toote välismõõt → tagasta see (vals + unit allikast, ära teisenda).
- 🔒 KUI EI SAA KINDLALT OTSUSTADA (mõlemad usutavad aga vastuolulised, või allikas ei kinnita kumbagi, või mõlemad tunduvad vigased) → uncertain=true. ÄRA ARVA. Parem peita mõõt kui kuvada vale.

Tagasta AINULT tööriista-kutse.`;

export const JUDGE_DIMS_TOOL = {
  name: "emit_dims_verdict",
  description: "Tuvasta toote tegelik välismõõt kandidaatidest, või märgi ebakindlaks.",
  input_schema: {
    type: "object",
    properties: {
      uncertain: { type: "boolean", description: "true kui mõõtu EI SAA allikast kindlalt määrata (→ peida + signaal). Siis high/wide/long/unit jäta tühjaks." },
      high: { type: "number", description: "Toote kõrgus (allika number, ära teisenda). Ainult kui uncertain=false." },
      wide: { type: "number", description: "Toote laius. Ainult kui uncertain=false." },
      long: { type: "number", description: "Toote pikkus/sügavus. Ainult kui uncertain=false." },
      unit: { type: "string", enum: ["mm", "cm", "m", "inch"], description: "Ühik allikast. Ainult kui uncertain=false." },
      why: { type: "string", description: "Lühi-põhjendus: miks see komplekt (või miks ebakindel)." },
    },
    required: ["uncertain", "why"],
  },
};

export function judgeDimsUser(p, det) {
  const candLines = [];
  if (det.mdMm) candLines.push(`  • VEERUD (metadata.dimensions): ${JSON.stringify(p.dimensions)}`);
  for (const c of det.cands) candLines.push(`  • KIRJELDUSEST${c.labeled ? ` (silt "${c.label}")` : " (sildita)"}: ${c.vals.join(" x ")} ${c.unit}`);
  const specs = (() => {
    const s = p.specs;
    if (!s || typeof s !== "object") return "  (pole)";
    const dimKeys = Object.entries(s).filter(([k]) => /dimension|length|width|height|size|depth|pikkus|laius|kõrgus/i.test(k));
    return (dimKeys.length ? dimKeys : Object.entries(s).slice(0, 12))
      .map(([k, v]) => `  • ${k}: ${v && typeof v === "object" ? (v.d != null ? v.d : JSON.stringify(v)) : v}`).join("\n") || "  (pole)";
  })();
  return `TOORE TITLE: ${p.title || ""}

SPETSID (ankur, võib olla eestikeelsete siltidega):
${specs}

KIRJELDUS (toore, väljavõte):
${String(p.description || "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").slice(0, 1500)}

KANDIDAAT-MÕÕTMED (lahknevad — vali toote tegelik välismõõt VÕI märgi ebakindlaks):
${candLines.join("\n") || "  (pole)"}

Milline kandidaat on toote TEGELIK välismõõt? Kui ei saa kindlalt → uncertain=true.`;
}

// kohtuniku tööriista-väljund → {action:'replace',dims} | {action:'null'}  (fail-closed)
export function applyDimsVerdict(v) {
  if (!v || v.uncertain || !(v.high > 0 && v.wide > 0 && v.long > 0) || !v.unit) {
    return { action: "null", source: "judge_uncertain", reason: v && v.why ? v.why : "kohtunik ebakindel" };
  }
  return { action: "replace", source: "judge", dims: { high: v.high, wide: v.wide, long: v.long, unit: v.unit }, reason: v.why || "kohtunik valis" };
}

// ─────────────────────────── ORKESTREERIMINE (det + kohtunik) — SSoT kahele kutsujale ───────────────────────────
// callJudge: async (p, det) => kohtuniku tööriista-sisend {uncertain,high,wide,long,unit,why} (VÕI null → fail-closed null).
//   backfill süstib cache'iva/spend-jälgiva kutsuja; öine hook süstib otse-kutsuja. Determinist on SAMA mõlemal.
export async function reconcileDimsFull(p, callJudge) {
  const det = reconcileDimsDet(p);
  if (det.action !== "judge") return { action: det.action, dims: det.dims || null, source: det.source, reason: det.reason, judged: false };
  let verdict = null;
  try { verdict = await callJudge(p, det); }
  catch (e) { return { action: "null", source: "judge_error", reason: `kohtunik-viga: ${e.message}`, judged: true, det_source: det.source }; } // fail-closed
  const applied = applyDimsVerdict(verdict);
  return { ...applied, dims: applied.dims || null, judged: true, det_source: det.source, verdict };
}

// kohtuniku-kutse keha (SSoT) — klient (callMessages) süstitakse kutsujast.
export function dimsJudgeBody(p, det) {
  return {
    model: M_DIMS_JUDGE,
    max_tokens: 400,
    system: JUDGE_DIMS_SYS,
    tools: [JUDGE_DIMS_TOOL],
    tool_choice: { type: "tool", name: JUDGE_DIMS_TOOL.name },
    messages: [{ role: "user", content: judgeDimsUser(p, det) }],
  };
}
export function toolInputOf(message) {
  const b = (message?.content || []).find((x) => x.type === "tool_use");
  return b ? b.input : null;
}
