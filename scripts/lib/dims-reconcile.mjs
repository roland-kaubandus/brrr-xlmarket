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

// ───────── KAHEASTMELINE KOHTUNIK (Tarmo 2026-12-17, HARD RULE #6 + #15) ─────────
// JUURPÕHJUS (2026-12-16): Haiku valis "0 viga"-väravas komplekti üksik-tüki mõõdu
//   (Product Dimensions (Single) 155) pakendi asemel KORDUVALT, isegi eksplitsiitse reegliga —
//   AGA mitte ebakindlusega, vaid KINDLALT VALESTI. Täis-Opus-kohtunik lahendas, aga ~3.4k Opus-kutset
//   iteratsiooni kohta oli kallis (vt kulu-ülevaade, DRY v5/v6 ~$48/jooks).
// OTSUS (Tarmo A): KAHEASTMELINE — Haiku hindab MASSI; Opus AINULT riski/ebakindlad juhtumid:
//   • riski-lipp (dimsRiskFlags: pakendi/üksik/folded/install/konteiner-silt kandidaatides, mitu toote-silti,
//     ≥3 kandidaati, suur md-vahe) → OTSE Opus (Haiku teadaolevalt kindlalt-vale neil).
//   • muidu → Haiku; Haiku uncertain=true → eskaleeru Opus (HARD RULE #6: ebakindel → tugevam mudel).
//   Nii läheb Opusele ~riski-alamhulk (mitte kõik ~3.4k), mass jääb odavale Haikule.
// Täis-Opus-DRY iteratsioonidel = KEELATUD (HARD RULE #15); värava jaoks Opus ainult 30-valimil.
export const M_DIMS_JUDGE_MASS = "claude-haiku-4-5";     // mass — odav esimene silm
export const M_DIMS_JUDGE_ESCALATE = "claude-opus-4-8";  // eskalatsioon — riski/ebakindlad
export const M_DIMS_JUDGE = M_DIMS_JUDGE_ESCALATE;       // tagasiühilduvus (vana import)

// ─────────────────────────── ühik → mm ───────────────────────────
const U_MM = { mm: 1, cm: 10, m: 1000, inch: 25.4, in: 25.4, '"': 25.4 };
export function toMm(v, u) {
  const f = U_MM[String(u || "cm").toLowerCase()];
  return v * (f == null ? 10 : f);
}

// ─────────────────────────── kolmik-parse ───────────────────────────
// extractDimsFromRaw väljastab "label: A x B x C unit" (unit normitud mm/cm/m/inch, silt-esimene, metric-eelis).
// Silt-klass lubab sulud + × → "Product Dimensions (Single)" / "Dimensions (L×W×H)" haaratakse TÄIELIKULT
// (muidu jäi "(Single)" kvalifikaator haaramata → DISALLOW ei vallandunud → komponent-mõõt läks tootena läbi).
const TRIP_RE = /(?:([A-Za-z][\w ()×.\/-]{0,40}):\s*)?(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*[x×]\s*(\d+(?:\.\d+)?)\s*(mm|cm|m|inch)\b/i;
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

// ─────────────────────────── SILDI-ALLOWLIST (Tarmo 2026-12-16, Variant 1) ───────────────────────────
// PÕHIMÕTE: LUBATUD siltide nimekiri, MITTE keelatud. Ainult tõestatud toote-VÄLISMÕÕDU silt
// vallandab auto-replace/keep. Kõik muu (Tank, Folded, Package, Case, komponent, sildita) → judge/null.
// NII ei tule iga kord uus sildi-variant "läbi tagaukse": deny-by-default, uus tundmatu silt → kohtunik.
//
//   DENY-BY-DEFAULT (Tarmo 2026-12-16 täpsustus): silt on toote-autoriteet AINULT kui
//     (a) sisaldab TUGEVAT toote-välismõõdu indikaatorit (Product/Overall/Assembled/Unfolded/…/Install), VÕI
//     (b) on PALJAS size/dimension/measurement (ainult see sõna + telje-müra L×W×H, mitte muud kvalifikaatorit).
//   JA mitte ükski DISALLOW-kvalifikaator (pakend, hoiustamis-olek, üksik-osa, sise-/komponent-mõõt).
//   → Iga TUNDMATU kvalifikaator ("Base Size", "Backrest Size", "Internal Size", "Shower Head Size") → judge/null,
//     MITTE automaatselt tootena läbi. Nii ei tule "iga kord uus sildi-variant läbi tagaukse".
//   Näited: "Product Size"→(a)·"Size"→(b)·"Dimensions (L×W×H)"→(b, telje-müra)·"Package Size"→DISALLOW→false·
//           "Base Size"→(ei a ei b)→false→judge·"Internal Size"→DISALLOW→false·"Unfolded Size"→(a)→true.
export const STRONG_PRODUCT = /\b(product|overall|assembled|unfold(?:ed|able)?|expand(?:ed|able)?|erect(?:ed)?|open(?:ed)?|working|set[\s-]?up|item|external|outer|whole|total)\b/i;
const SIZE_WORD = /\b(sizes?|dimensions?|measure(?:ment)?s?)\b/i;
const NEUTRAL_QUAL = /\b(l|w|h|d|w1|w2|length|width|height|depth|dia|diameter|the|of|in|approx|approximately|max|min)\b/gi;
// install/mount/cutout/clearance/opening = toote jaoks vajalik RUUM/ava, MITTE toote enda välismõõt → deny
export const DISALLOW_LABEL = /\b(box|carton|pack|packing|package|packaging|parcel|crate|shipping|case|pouch|bag|poly\s*bed|bed\s*size|component|part|tank|folded|stor(?:age|ed|ing)|stow(?:ed|age|away)?|collaps(?:e|ed|ible)|transport|inner|interior|internal|single|individual|net|blade|hole|aperture|install(?:ed|ation|ing)?|mount(?:ed|ing)?|cut[\s-]?out|clearance|opening|recess|cavity)\b/i;
export function isProductLabel(label) {
  const s = String(label || "");
  if (DISALLOW_LABEL.test(s)) return false;        // pakend/hoid/komponent/sise → kunagi tootena
  if (STRONG_PRODUCT.test(s)) return true;         // (a) tugev toote-indikaator
  if (!SIZE_WORD.test(s)) return false;            // ei size/dimension/measurement → pole mõõdu-silt
  // (b) PALJAS size/dimension — strip size-sõna + telje-müra; iga ÜLEJÄÄV alpha-sõna = tundmatu kvalifikaator → deny
  const rest = s
    .replace(/\b(sizes?|dimensions?|measure(?:ment)?s?)\b/gi, " ")
    .replace(/\b[lwhd](?:\s*[x×*]\s*[lwhd])+\b/gi, " ")  // "LxWxH" / "L×W×H" telje-notatsioon
    .replace(NEUTRAL_QUAL, " ")
    .replace(/[^A-Za-z]+/g, " ")
    .trim();
  return rest.length === 0;
}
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
  // ALLOWLIST: ainult tõestatud toote-välismõõdu-sildiga terved kandidaadid on autoriteetsed.
  const prodLabeled = sanes.filter((c) => c.labeled && isProductLabel(c.label));
  const base = { mdMm: md ? md.mm : null, cands };

  // ── A. ALLOWLISTITUD toote-mõõdu-rida olemas → see on autoriteet ──────────────────────
  if (prodLabeled.length) {
    const best = pickBestLabeled(prodLabeled, md);
    // Mitu allowlistitud toote-silti, mis OMAVAHEL lahknevad (nt "Unfolded Size" vs "Ball Basket Size",
    // või mitu "Size:" rida eri väärtustega) → tõeline ebaselgus "mis on toote kanooniline välismõõt" →
    // kohtunik (fail-closed). ÄRA auto-vali md-lähimat (see valib tihti vale oleku/komponendi).
    if (prodLabeled.length > 1 && prodLabeled.some((c) => maxRatio(best.mm, c.mm) > 1.3))
      return { action: "judge", source: "multi_product_label", reason: "mitu allowlistitud toote-silti lahknevad omavahel", ...base };
    if (md && md.sane && near(md.mm, best.mm))
      return { action: "keep", source: "agree_product", reason: "md≈allowlistitud toote-rida", ...base };
    if (!md || !md.sane)
      return { action: "replace", source: "size_line", dims: tripToDimObj(best), reason: "allowlistitud toote-rida, md puudub/ebatervik", ...base };
    const mr = maxRatio(md.mm, best.mm);
    if (mr <= 3) return { action: "replace", source: "size_line", dims: tripToDimObj(best), reason: `toote-rida võidab mr=${mr.toFixed(1)}`, ...base };
    return { action: "judge", source: "size_vs_md", reason: `allowlistitud rida vs md suur vahe mr=${mr.toFixed(1)}`, ...base };
  }

  // ── B. Allowlistitud toote-rida PUUDUB → kõik muu on KINNITAMATA ──────────────────────
  //    Deny-by-default: pakend/tank/folded/komponent/sildita raw EI kinnita toote-välismõõtu.
  //    Fail-closed (Tarmo 2026-12-16): kinnitamata → kohtunik loeb täis-allika → ebakindel → null (peida).
  //    VALE MÕÕT KUNAGI EI KUVATA; kahtlus → peida, mitte näita.
  if (md && md.sane) {
    // md pole allowlistitud toote-reaga kinnitatud. KAKS ALAMJUHTU (Tarmo 2026-12-16, variant 1 — ANDMEPÕHINE):
    //
    //   DETERMINISTLIK HÜPOTEESI-TEST (hyp-test, kogu korpus, ±5%, reports/dims-feed-mean-test-2026-12-16.md):
    //     • PRODUCT/Overall tekstisildiga tooted (10 288): feed-veerud klapivad 78.2% → feed = TOOTE välismõõt.
    //     • PACKAGE/Packing tekstisildiga tooted (605): feed klapib 39.8%.
    //     → Tarmo otsusreegel ">70% Product-match → variant 1": feed ON tootemõõt, KUI pole vastu-signaali.
    //
    //   (B1) sanes.length > 0  → md_unconfirmed: on konkureeriv raw-tekstikolmik (sildita/pakend/folded),
    //        mis md-ga lahkneb → TÕELINE kahtlus → kohtunik loeb specs+kirjeldust → fail-closed null.
    //        UNIFORM_BIGGER (feed≈1.2× pakend) satub SIIA (tal ON võrdlev raw) → kohtunik eristab.
    //   (B2) sanes.length === 0 → md_unconfirmed_nocand: 0 tekstikandidaati = PUUDUB kahtlane silt.
    //        78.2% andmel on feed = tootemõõt; vastu-signaali pole → KEEP (variant 1). MITTE null.
    //        [Vana deny-by-default null'is need → projekteeritud 4723 peidetud mõõtu (48× praegusest),
    //         neist ~4262 feed-struktuurset tootemõõtu VALESTI peidetud. Variant 1 null → ~460.]
    if (!sanes.length)
      return { action: "keep", source: "md_unconfirmed_nocand",
        reason: "md sane, 0 tekstikandidaati (pole kahtlast silti) → feed=tootemõõt 78.2% (variant 1)", ...base };
    return { action: "judge", source: "md_unconfirmed",
      reason: "md pole allowlistitud reaga kinnitatud, konkureerivad raw-kandidaadid → kohtunik", ...base };
  }
  if (md && !md.sane) {
    if (sanes.length) return { action: "judge", source: "md_insane", reason: "md ebatervik, raw kandidaadid", ...base };
    return { action: "null", source: "md_insane", reason: "md ebatervik, pole tervet raw", ...base };
  }
  // md puudub üldse
  if (sanes.length) return { action: "judge", source: "raw_unconfirmed_nomd", reason: "pole md, ainult kinnitamata raw (pakend/sildita)", ...base };
  return { action: "keep", source: "none", reason: "pole midagi lahendada", ...base };
}

// ─────────────────────────── LLM-KOHTUNIK (prompt SIIN, klient kutsujas) ───────────────────────────
export const JUDGE_DIMS_SYS = `Sa oled range mõõtmete-faktikontrollija e-poele. Antakse toote TOORE allikas (tarnija title + kirjeldus + spetsid) ja mitu KANDIDAAT-mõõtmete-komplekti (ühed veergudest, teised kirjelduse "Size:" reast). Need LAHKNEVAD. Sinu ülesanne: tuvasta, milline komplekt on TOOTE TEGELIK VÄLISMÕÕT (kõrgus × laius × pikkus), või kas seda EI SAA allikast usaldusväärselt määrata.

REEGLID:
- Vali komplekt, mis vastab TOOTE enda välismõõdule. EI karbi/pakendi mõõt (carton/package, tavaliselt ~1.1–1.3× suurem). EI katvuse/pindala mõõt (nt varjualuse kattepind "6 m x 3 m"). EI üksiku riba/lehe/komponendi paksus. EI sisemõõt (tank/interior/mahuti).
- 📦 KONTEINERI-SILT EI OLE KUNAGI TOOTE MÕÕT: case, storage case, plastic case, carrying case, box, carton, package, packing, parcel, crate, shipping, pouch, bag. Kui mõõt on sellise sildiga → see on KONTEINER, MITTE toode.
- 📦 HOIUSTAMIS-/KOKKUPANDUD MÕÕT EI OLE TOOTE VÄLISMÕÕT: "Storage Size", "Storage Dimensions", "Stowed", "Collapsed", "Folded" = kokkupandud/hoiustatud olek. Toote välismõõt = KASUTUS-/lahtivoldituna olek (Assembled / Unfolded / Working / Erected / Open). Kui kandidaatides on nii hoiustamis- kui kasutus-mõõt → vali KASUTUS; kui AINULT hoiustamis-mõõt → uncertain=true.
- 🚪 PAIGALDUS-/KINNITUS-/AVA-MÕÕT EI OLE TOOTE VÄLISMÕÕT: "Installation Size", "Install Size", "Mounting Size", "Cutout", "Cut-out", "Opening", "Clearance", "Recess", "Cavity" = toote jaoks vajalik RUUM/ava (nt kapi-ava sisseehitatud tootele), mis on toote enda mõõdust SUUREM. ÄRA vali paigaldus-/ava-mõõtu toote välismõõduna. Kui toote enda mõõt on antud mujal (title, struktuurne spets, "Product Size") → kasuta SEDA; kui AINUS kandidaat on paigaldus-/ava-mõõt → uncertain=true.
- ⚓ STRUKTUURNE SPETS ON ANKUR: kui spetsid annavad kõrgus/laius/pikkus (ja need moodustavad usutava komplekti, mis vastab title-s toodud mõõdule), EELISTA neid. ÄRA kirjuta neid üle kirjelduse "Installation/Storage/Package" reaga, mis neist lahkneb.
- 🔒 KUI AINUS saadaolev mõõt (nii veerud kui kirjeldus) on KONTEINERI-sildiga (nt "Plastic Case Dimensions") ja toote enda välismõõtu allikas EI anna → uncertain=true. ÄRA tagasta konteineri mõõtu toote mõõduna. (Näide: mõõtekell + säilituskarp, ainus mõõt "Plastic Case Dimensions 250×170×65 mm" → toote enda mõõt teadmata → uncertain=true.)
- KOKKUPANDAV/KOKKUKLAPITAV toode: välismõõt = KASUTUS-/LAHTIVOLDITUD/KOKKUPANDUD olek (Unfolded / Working / Assembled / Erected / Open), MITTE kokkuklapitud (Folded) ega transpordi-olek. Komplekt (mitu tükki) → terviku välismõõt, mitte üksiku tüki oma.
- 📦 ÜKSIK-ESE KOMPLEKTIST EI OLE TOOTE VÄLISMÕÕT: silt "(Single)", "per piece", "each", "per unit", "single roll/panel/tile" = KOMPLEKTI ÜHE tüki mõõt, MITTE müüdava toote (komplekti) välismõõt. Kui toode on KOMPLEKT/multipakk (title/kirjeldus: "Set", "Pack of N", "Set Composition", mitu tükki) ja ainsad kandidaadid on (a) üksik-tüki mõõt "(Single)" ja (b) pakendi mõõt → EI KUMBKI ole komplekti enda välismõõt → uncertain=true. ÄRA tagasta üksik-tüki mõõtu toote mõõduna.
- Kasuta spetside (specs) kõrgus/laius/pikkus väärtusi ankruna, kui olemas.
- Kui üks komplekt on selgelt toote välismõõt → tagasta see (vals + unit allikast, ära teisenda).
- 🔢 VERBATIM — ÄRA KUNAGI ARVUTA EGA TULETA: iga väljastatav telje-number PEAB esinema allikas (title/spets/kirjeldus) SÕNA-SÕNALT. EI tohi arvutada lahtivoldituna mõõtu kokkupandud mõõdust (ega vastupidi), EI korrutada paneelide/sektsioonide arvuga, EI liita, EI ümardada enda peast. Kui allikast EI leia kolme kokkukuuluvat telje-numbrit, mis MOODUSTAVAD ühe toote välismõõdu → uncertain=true. (Näide: kokkuklapitav paneel annab AINULT "705×988×60 folded"; lahtivoldituna mõõtu allikas ei esita → EI tohi arvutada 2640×988×55 → uncertain=true.)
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

// ─────────────────────────── RISK-LIPUD (kaheastmeline routing) ───────────────────────────
// Kas see judge-juhtum on Haikule TEADAOLEVALT raske (→ OTSE Opus)? DISALLOW_LABEL katab täpselt
// need petlikud kvalifikaatorid (single/folded/package/install/konteiner/komponent), millel Haiku
// oli KINDLALT VALE (mitte uncertain). Riski-ületamine Opusele = OHUTU (kallim); alahindamine = OHTLIK.
export function dimsRiskFlags(p, det) {
  const reasons = [];
  if (det.source === "multi_product_label") reasons.push("mitu toote-silti lahknevad");
  if (det.source === "size_vs_md") reasons.push("allowlist-rida vs md suur vahe");
  if (det.source === "md_insane") reasons.push("md ebatervik");
  const cands = Array.isArray(det.cands) ? det.cands : [];
  if (cands.some((c) => c.labeled && DISALLOW_LABEL.test(String(c.label || ""))))
    reasons.push("petlik silt kandidaatides (pakend/üksik/folded/install/konteiner)");
  const sanes = cands.filter((c) => sane(c.mm));
  if (sanes.length >= 3) reasons.push(`≥3 tervet kandidaati (${sanes.length})`);
  return { risk: reasons.length > 0, reasons };
}

// ─────────────────────────── ORKESTREERIMINE (det + KAHEASTMELINE kohtunik) — SSoT kahele kutsujale ───────────────────────────
// callJudge: async (p, det, model) => kohtuniku tööriista-sisend {uncertain,high,wide,long,unit,why} (VÕI null → fail-closed null).
//   backfill süstib cache'iva/spend-jälgiva kutsuja; öine hook süstib otse-kutsuja. Determinist + tiering SAMA mõlemal.
//   Kaheastmeline (Tarmo A): riski-lipp → OTSE Opus; muidu Haiku → uncertain → eskaleeru Opus.
export async function reconcileDimsFull(p, callJudge) {
  const det = reconcileDimsDet(p);
  if (det.action !== "judge") return { action: det.action, dims: det.dims || null, source: det.source, reason: det.reason, judged: false };
  const flags = dimsRiskFlags(p, det);
  let verdict = null, tier = null;
  try {
    if (flags.risk) {
      tier = "opus-risk";                                   // Haiku teadaolevalt kindlalt-vale → otse Opus
      verdict = await callJudge(p, det, M_DIMS_JUDGE_ESCALATE);
    } else {
      tier = "haiku";
      verdict = await callJudge(p, det, M_DIMS_JUDGE_MASS);  // mass → odav Haiku
      if (!verdict || verdict.uncertain) {                  // Haiku ebakindel → eskaleeru (HARD RULE #6)
        tier = "opus-escalate";
        verdict = await callJudge(p, det, M_DIMS_JUDGE_ESCALATE);
      }
    }
  } catch (e) {
    return { action: "null", source: "judge_error", reason: `kohtunik-viga: ${e.message}`, judged: true, det_source: det.source, tier, risk: flags.risk }; // fail-closed
  }
  const applied = applyDimsVerdict(verdict);
  return { ...applied, dims: applied.dims || null, judged: true, det_source: det.source, verdict, tier, risk: flags.risk, risk_reasons: flags.reasons };
}

// kohtuniku-kutse keha (SSoT) — klient (callMessages) süstitakse kutsujast. model = tiering'u valitud mudel.
export function dimsJudgeBody(p, det, model = M_DIMS_JUDGE_ESCALATE) {
  return {
    model,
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
