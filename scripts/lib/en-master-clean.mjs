#!/usr/bin/env node
/**
 * en-master-clean.mjs — EN-MASTER PUHASTUSE JAGATUD TRANSFORM (HARD RULE #5 SSoT).
 *
 * MASTER = puhastatud EN (CLAUDE.md "SISU-ARHITEKTUUR"). Toores VEVOR title/description = ALLIKAS.
 * See moodul hoiab KOGU puhastus-loogika (prompt + 6 väravat + meetriline teisendus) ÜHES kohas.
 * Kutsub nii:
 *   • scripts/en-master-backfill.mjs   (Batch API täis-backfill + öise hooki delta --skus; --sample = DRY)
 *   • scripts/en-master-detect/remetric/review/rangefix.mjs (audit/validaator — sourceCorpus SSoT)
 *   • scripts/audit-recon-regen.mjs    (reconcile-audit — sourceCorpus SSoT + audit-lisad)
 * → backfill, hook, DRY ja KÕIK validaatorid EI LAHKNE kunagi (sama transform + sama allika-korpus).
 * SSoT-jõustus: scripts/lib/source-corpus-ssot.test.mjs (kukub, kui mõni skript ehitab allika ise).
 *
 * Stsenaarium A: puhas `title_en_clean` + `description_en_clean` ERALDI väljadena; raw JÄÄB.
 * `selling_points` jäetakse (juba puhas) — kasutatakse allikana.
 *
 * KUUS VÄRAVAT (fail → regen tagasisidega):
 *   1. TÄPSUS       — iga number puhtas tekstis peab esinema allikas.
 *   2. BRÄND        — EI tohi olla VEVOR/BlackTools/KraftDele/GEKO.
 *   3. HTML         — EI tohi olla tage/entity'sid.
 *   4. PIKKUS       — title ≤ 90 tähte, description 40..800 tähte (siht ~700; 800 = patoloogia-lagi,
 *                     MITTE UI/SEO piir — meta-desc kärbib igal pool substring(0,160)).
 *   5. VÄIDE-JÄLGITAVUS — lemma-vihje + Sonnet-kohtunik: iga komponent/funktsioon/komplekti-sisu allikas.
 *   6. ÜHIK         — (number,ühik) peab esinema allikas SAMA ühikuga; LLM EI teisenda; imperiaalne-ainult
 *                     → KOOD lisab meetrilise (addMetric, deterministlik).
 */

export const M_GEN = "claude-sonnet-5";
export const M_JUDGE = "claude-sonnet-5"; // Tarmo GO: Sonnet-kohtunik

// ─────────────────────────── allikas-korpus ───────────────────────────
export function specsLines(specs) {
  if (!specs || typeof specs !== "object") return [];
  const out = [];
  for (const [k, v] of Object.entries(specs)) {
    if (v && typeof v === "object") out.push(`${k}: ${v.d != null ? v.d : JSON.stringify(v)}`);
    else out.push(`${k}: ${v}`);
  }
  return out;
}
// dimensions → kõrvuti "N ühik" read, et unitGate saaks paari panna.
// Shape staging'us ühtlane {high,long,wide,unit}, aga renderdaja käib generiliselt
// läbi ja pärib lähima `unit` välja (tuleviku-kujud + pesastus OK).
export function dimsLines(dims) {
  if (!dims || typeof dims !== "object") return [];
  const out = [];
  const walk = (o, inheritedUnit) => {
    if (!o || typeof o !== "object") return;
    const unit = typeof o.unit === "string" && o.unit.trim() ? o.unit.trim() : inheritedUnit;
    for (const [k, v] of Object.entries(o)) {
      if (k === "unit") continue;
      if (typeof v === "number" && unit) out.push(`${v} ${unit}`);
      else if (v && typeof v === "object") walk(v, unit);
    }
  };
  walk(dims, "");
  return out;
}
export function sourceCorpus(p) {
  const parts = [p.title || "", p.description || ""];
  if (Array.isArray(p.selling_points)) parts.push(...p.selling_points);
  parts.push(...specsLines(p.specs));
  if (p.dimensions && typeof p.dimensions === "object") {
    parts.push(...dimsLines(p.dimensions));       // "28 cm" kõrvuti → unitGate paar
    parts.push(JSON.stringify(p.dimensions));      // toore JSON → accuracyGate numbri-kate
  }
  return parts.join("\n");
}

// ─────────────────────────── number/ühik-ekstrakt ───────────────────────────
const NUM_RE = /\d+(?:[.,]\d+)?/g;
const normNum = (x) => x.replace(",", ".").replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
// ℃/℉ (U+2103/U+2109) + CJK ühiku-ligatuurid (㎡㎥㎝㎜㎞㎏㎎ + ℓ) → kanooniline °/ASCII, et
//   NUMUNIT_RE/normUnit/addMetric neid tunneks (nt "0℃-240℃"; "20㎡" muidu ei loe kõrval-meetriliseks
//   → addMetric topelt-teisendus "20 m² (215ft²)/20㎡"). Täislaius-tilde ～(U+FF5E)→~ (vahemiku-eraldaja).
//   SSoT: üks normaliseerimis-koht, mida kasutavad nii väravad (numSet/srcUnitPairs) kui addMetric.
//   Tarmo 2026-11-21 patch-ring (A tilde · B ligatuur).
export function degNorm(s) {
  return String(s == null ? "" : s)
    .replace(/℃/g, "°C").replace(/℉/g, "°F")
    .replace(/㎡/g, "m²").replace(/㎥/g, "m³")
    .replace(/㎝/g, "cm").replace(/㎜/g, "mm").replace(/㎞/g, "km")
    .replace(/㎏/g, "kg").replace(/㎎/g, "mg")
    .replace(/ℓ/g, "L")
    .replace(/～/g, "~");
}
export function numSet(s) { return new Set((degNorm(s).match(NUM_RE) || []).map(normNum)); }
// ühik-normaliseerimine (variandid → kanooniline). AINULT teadaolevad mõõtühikud loevad ühikuks;
// muu number-järgne sõna (nt "5 balance", "4 seats") on kogus/tekst → EI ole ühik.
const UNIT_MAP = { inch: "in", inches: "in", '"': "in", "″": "in", foot: "ft", feet: "ft", pound: "lbs", pounds: "lbs", lb: "lbs", litre: "l", liter: "l", litres: "l", liters: "l", pcs: "pc", pieces: "pc", piece: "pc", kgs: "kg", grams: "g", gram: "g", meter: "m", meters: "m", metre: "m", metres: "m", watt: "w", watts: "w", volt: "v", volts: "v", amp: "a", amps: "a", ampere: "a", gallon: "gal", gallons: "gal", ounce: "oz", ounces: "oz" };
const KNOWN_UNITS = new Set(["mm", "cm", "m", "km", "kg", "g", "mg", "t", "l", "ml", "w", "kw", "v", "kv", "a", "ma", "ah", "wh", "kwh", "hz", "khz", "ghz", "qt", "ft", "in", "lbs", "oz", "gal", "psi", "bar", "btu", "°c", "°f", "pc", "pa", "kpa", "mpa", "rpm", "db", "nm", "mph", "kmh", "lm", "lux", "k", "nit", "cc", "mah"]);
function normUnit(u) {
  u = (u || "").toLowerCase().replace(/[.,]$/, "");
  const c = UNIT_MAP[u] || u;
  return KNOWN_UNITS.has(c) ? c : ""; // mitte-mõõtühik → tühi (= ühikuta arv)
}
const NUMUNIT_RE = /(\d+(?:[.,]\d+)?)\s*([a-zA-Z%°″"]+)?/g;

export function srcUnitPairs(srcText) {
  const set = new Set(); let m; NUMUNIT_RE.lastIndex = 0;
  const txt = degNorm(srcText);
  while ((m = NUMUNIT_RE.exec(txt))) {
    const unit = normUnit(m[2]); if (!unit) continue;
    set.add(`${normNum(m[1])}|${unit}`);
  }
  return set;
}

// ─────── KOHTUNIKU KITSAS LÕDVENDUS (Tarmo 2026-11-21) ───────
// Mõõt-kompositsioon "A x B x C ühik" EI ole fabrikatsioon, kui KÕIK kolm väärtust on
// allikas SAMA ühikuga (deterministlikud väravad lubavad need niikuinii). Leiutatud
// väärtus → paar puudub srcPairs'ist → EI lülitata välja (jääb fail). Temperatuurivahemik
// nagu "-10°C to 40°C" ei vasta mustrile (pole x-eraldus) → ei lülitata kunagi välja.
const DIM_COMPOSITION_RE = /(-?\d+(?:[.,]\d+)?)\s*[x×*]\s*(-?\d+(?:[.,]\d+)?)\s*[x×*]\s*(-?\d+(?:[.,]\d+)?)\s*([a-zA-Z°″"]+)/;
export function isGroundedDimClaim(claimText, srcPairs) {
  const m = DIM_COMPOSITION_RE.exec(String(claimText || ""));
  if (!m) return false;
  const unit = normUnit(m[4]);
  if (!unit) return false;
  return [m[1], m[2], m[3]].every((n) => srcPairs.has(`${normNum(n)}|${unit}`));
}
// Filtreerib kohtuniku "unsupported" loendist AINULT allika-truud mõõt-kompositsioonid.
export function filterJudgeClaims(unsupported, srcPairs) {
  if (!Array.isArray(unsupported)) return [];
  return unsupported.filter((x) => !isGroundedDimClaim(x && x.claim, srcPairs));
}

const FIELDS = ["title_en_clean", "description_en_clean"];

// ─────────────────────────── VÄRAVAD ───────────────────────────
// VÄRAV 1 — TÄPSUS (number esineb allikas)
export function accuracyGate(clean, srcNums) {
  const off = [];
  for (const f of FIELDS) {
    const v = degNorm(clean[f] || ""); let m; NUMUNIT_RE.lastIndex = 0;
    while ((m = NUMUNIT_RE.exec(v))) {
      const num = normNum(m[1]);
      if (!/^(x|nd|rd|st|th)$/.test((m[2] || "").toLowerCase()) && !srcNums.has(num))
        off.push(`${f}: number «${m[1]}${m[2] ? " " + m[2] : ""}» pole allikas`);
    }
  }
  return { pass: off.length === 0, offenders: off };
}
// VÄRAV 6 — ÜHIK (number+ühik koos allikas; LLM ei teisenda)
export function unitGate(clean, srcPairs, allowExtraPairs) {
  const off = [];
  for (const f of FIELDS) {
    const v = degNorm(clean[f] || ""); let m; NUMUNIT_RE.lastIndex = 0;
    while ((m = NUMUNIT_RE.exec(v))) {
      const unit = normUnit(m[2]);
      if (!unit || /^(x|nd|rd|st|th)$/.test(unit)) continue; // ühikuta arv = kogus/kordaja (täpsus-värav katab)
      const pair = `${normNum(m[1])}|${unit}`;
      if (!srcPairs.has(pair) && !(allowExtraPairs && allowExtraPairs.has(pair)))
        off.push(`${f}: (${m[1]} ${m[2]}) pole allikas SAMA ühikuga — LLM ei tohi teisendada`);
    }
  }
  return { pass: off.length === 0, offenders: off };
}
const BRAND_RE = /\b(vevor|blacktools|kraftdele|geko)\b/i;
export function brandGate(clean) {
  const off = [];
  for (const f of FIELDS) { const mm = String(clean[f] || "").match(BRAND_RE); if (mm) off.push(`${f}: bränd «${mm[0]}»`); }
  return { pass: off.length === 0, offenders: off };
}
export function htmlGate(clean) {
  const off = [];
  for (const f of FIELDS) if (/<[^>]+>|&[a-z]+;|&#\d+;/i.test(String(clean[f] || ""))) off.push(`${f}: HTML/entity`);
  return { pass: off.length === 0, offenders: off };
}
export function lengthGate(clean) {
  const off = [];
  const t = String(clean.title_en_clean || ""), d = String(clean.description_en_clean || "");
  if (t.length < 8) off.push(`title lühike (${t.length})`);
  if (t.length > 90) off.push(`title pikk (${t.length}>90)`);
  if (d.length < 40) off.push(`desc lühike (${d.length})`);
  if (d.length > 800) off.push(`desc pikk (${d.length}>800)`);
  return { pass: off.length === 0, offenders: off };
}

// VÄRAV 5 — lemma-kattuvus (deterministlik vihje kohtunikule)
const STOP = new Set("the a an and or for with your you this these those that of to in on at is are be by it as from into also up out new set each both offers feature features featuring design designed made built using use used ideal perfect easy quick fast simple durable premium strong reliable high low more most while allow allows let lets provide provides ensure ensures making makes keep keeps help helps so such other over under around their its can will which when where what who whom they them than then plus include includes included including comes come".split(/\s+/));
function stem(w) { return w.replace(/(ies)$/, "y").replace(/(es|s)$/, "").replace(/(ing|ed)$/, ""); }
export function lemmaOrphans(clean, srcText) {
  const srcStems = new Set((srcText.toLowerCase().match(/[a-z]{3,}/g) || []).map(stem));
  const orphans = new Set();
  for (const f of FIELDS) {
    for (const w of (String(clean[f] || "").toLowerCase().match(/[a-z]{3,}/g) || [])) {
      if (STOP.has(w)) continue;
      if (!srcStems.has(stem(w))) orphans.add(w);
    }
  }
  return [...orphans];
}

// ─────────────────────────── DETERMINISTLIK meetriline teisendus (KOOD, mitte LLM) ───────────────────────────
// Imperiaalne-ainult mõõt (SULGUDE VÄLINE) → "meetriline (imperiaalne)". Sulgude-sisene jäetakse.
// PIKKUS-ühikud (in/ft/") toetavad ATOMAARSEID mõõtme-GRUPPE: "A x B x C unit" → teisenda KÕIK numbrid või MITTE ÜHTKI
//   (parandus A, Tarmo 2026-11-19: osaline teisendus — nt "5 x 2.13 m (7 ft)" — on KEELATUD).
// Muud ühikud (lbs/gal/oz/°F) = üksikväärtus. Murd-tollid (3/8") jäetakse (ei ühti num-mustriga).
// Lisatud meetriline number on arvutatud → whitelistitakse täpsus/ühik-värava jaoks (addedPairs).
function parenDepthAt(str, idx) { let d = 0; for (let i = 0; i < idx; i++) { if (str[i] === "(") d++; else if (str[i] === ")") d = Math.max(0, d - 1); } return d; }

// ── NUMBRI-PARSE: inglise tuhandete-koma ("17,600"=17600) vs koma-koma (harv, "2,5"=2.5) ──
//   VANA BUG: "17,600 lbs" → Number("17.600")=17.6 → 8 kg. Nüüd: eemalda tuhandete-koma, siis koma→punkt.
function pNum(s) {
  let x = String(s).trim().replace(/,(?=\d{3}(?:\D|$))/g, ""); // 17,600 → 17600
  return Number(x.replace(",", "."));
}
// ── robustne ümardus (pool ÜLES), ujukoma-artefakti-vaba ──
//   VANA BUG: Number((6.35).toFixed(1)) = 6.3 (6.35 salvestub kui 6.3499…) → peaks 6.4 (pool üles).
//   Epsilon (1e-9) korrigeerib IEEE754-müra enne skaleeritud Math.round'i. Normaalväärtusi ei muuda.
function rnd(v, dec) {
  const f = 10 ** dec;
  return Math.round((v + (v < 0 ? -1 : 1) * 1e-9) * f) / f;
}
// ── magnituudi-teadlik ümardus iga meetrilise ühiku jaoks (loetav + täpne) ──
//   VANA BUG: 0.33 lb → 0.15 kg → toFixed(1) = "0.1" (liiga agar). Nüüd väikesed kg/L/m 2 kohta.
function roundMet(v, u) {
  switch (u) {
    case "mm": return v >= 100 ? Math.round(v) : rnd(v, 1);
    case "cm": return v >= 100 ? Math.round(v) : rnd(v, 1);
    case "m": return v >= 10 ? rnd(v, 1) : rnd(v, 2);
    case "kg": return v >= 100 ? Math.round(v) : v >= 10 ? rnd(v, 1) : rnd(v, 2);
    case "g": return Math.round(v);
    case "L": return v >= 10 ? rnd(v, 1) : rnd(v, 2);
    case "mL": return Math.round(v);
    case "°C": return Math.round(v);
    case "m²": return v >= 10 ? rnd(v, 1) : rnd(v, 2);
    case "cm²": return Math.round(v);
    case "m³": return rnd(v, 2);
    case "cm³": return Math.round(v);
    default: return rnd(v, 2);
  }
}
// ── SKALAAR-perekonnad (ümberehitus, Tarmo 2026-11-19): igaühel OMA ühiku-tüüp + reegel. ──
//   Vahemik aatomina ("110-330 lbs" → "50-150 kg (…)"). Mitmetähenduslik "oz" (kaal vs vedelik) → PUUTUMATA
//   (vältis "30 ounces (900 mL)" → fabritseeritud "850 g"). Tundmatu ühik → puutumata. Tonn/T = juba meetriline.
//   Pindala/maht EI teisendata lineaarselt (vana bug: "1500 ft²" → "457 m (…)²"). Temp AINULT °F/℉/Fahrenheit (mitte paljas "F").
const SCALAR = [
  { k: "temp", units: `℉|°\\s?F|degrees?\\s?F(?:ahrenheit)?|Fahrenheit`, to: "°C", conv: (v) => (v - 32) / 1.8 },
  { k: "area_ft", units: `sq(?:uare)?\\.?\\s?(?:ft|feet|foot)|ft\\s?(?:²|\\^?2)|feet\\s?(?:²|\\^?2)`, to: "m²", conv: (v) => v * 0.092903 },
  { k: "area_in", units: `sq(?:uare)?\\.?\\s?(?:in|inch|inches)|in\\s?(?:²|\\^?2)`, to: "cm²", conv: (v) => v * 6.4516 },
  { k: "vol_ft", units: `cu(?:bic)?\\.?\\s?(?:ft|feet|foot)|ft\\s?(?:³|\\^?3)|feet\\s?(?:³|\\^?3)`, to: "m³", conv: (v) => v * 0.0283168 },
  { k: "vol_gal", units: `gallons?|gal\\b`, to: "L", conv: (v) => v * 3.78541 },
  { k: "weight_lb", units: `lbs|lb|pounds?|pound`, to: "kg", conv: (v) => v * 0.453592 },
];
// meetrilised ühikud mida loeme "juba olemas" (kõrval → ära teisenda, väldib topelt-sulgu)
const _MET_ADJ = `mm|cm|m²|cm²|m³|m|kg|g|t|L|mL|ml|°C|°c`;
const _SC_NUM = `\\d+(?:[.,]\\d+)*`;
const _SC_SIGN = `[−-]?`;                       // juhtiv märk (U+2212 või ASCII); vahemiku-kriips eristatakse _digitBefore'ga
const _SC_SEP = `(?:\\s*[-–—~]\\s*|\\s+to\\s+)`; // ~ = vahemiku-eraldaja (täislaius ～ degNorm'itud → ~)
// FAIL-CLOSED VAHEMIKU-PARTNER EES (Tarmo 2026-12-15 #2 — SIDESÕNAST SÕLTUMATU, SSoT mõlemale konverterile):
//   kui teisendatava arvu EES on PALJAS arv + vahemiku-sidesõna (and/through/thru/between/or/& ja ka
//   ~ - – — / to), mida body EI haaranud, siis on see vahemiku TEINE ots ja esimest ei teisendata →
//   MANGLE ("between 48 and 75 inches" → "48 and 191 cm (75 inches)" — 48 loeb 48cm, peaks 122cm).
//   PRINTSIIP: teisenda MÕLEMAD või MITTE KUMBAGI → siin refuse (jäta allikatruu imperiaalseks). Body-
//   haaratud eraldajad (-,–,—,~,to,x,×) EI käivita, sest siis algab match ESIMESEST arvust ja EES pole
//   paljast partnerit. Kehtib EN + ET (metric-et taaskasutab addMetric'i).
//   LOENDI-LAIENDUS (Tarmo 2026-12-17): KOMA-eraldatud sama-ühiku arvu-loend ("12, 18, 24, and 30 inch")
//   haarab DIM_RE-s AINULT viimase ühiku-külgse arvu ("30 inch") → "12, 18, 24, and 76.2 cm (30 inches)"
//   = SEGAÜHIK (ülejäänud jäid imperiaalseks). SAMA fail-closed põhimõte mis vahemikel: loendi varasemad
//   liikmed, mida body ei haaranud, vahetult ees → teisenda KÕIK või MITTE ÜKSKI → siin refuse (jäta kogu
//   loend imperiaalseks). Koma ei lisatud DIM_SEP-i (koma on proosas liiga mitmetähenduslik — "holds 12,
//   box is 30 inch"); backstop-guard on turvalisem. TÄPSUS: loend nõuab ≥2 koma-eraldatud paljast arvu
//   ("12, 18, " / "24, and ") — ÜKSIK "N, " EI käivita, sest see on sageli KOGUS ("Set of 2, 50 inches" →
//   "2" pole pikkus, "50 inches" PEAB teisenema). 2-liikmeline koma-vaid-loend "12, 30 inch" (haruldane;
//   loomulik kirjapilt on "12-30"/"12 and 30", mõlemad juba kaetud) jääb residuaaliks — korpus-skänn tõestab.
const RANGE_PARTNER_BEFORE = /(?:^|[^\d.,])\d+(?:[.,]\d+)?\s*(?:[-–—~/&]|\b(?:and|through|thru|between|or|to)\b)\s*$|\d+(?:[.,]\d+)?\s*,\s*\d+(?:[.,]\d+)?\s*,?\s*(?:\b(?:and|or|through|thru)\b)?\s*$/i;
// VARIANT 3 — PRE-EMISSIOON TAGASIARVUTUS-VÄRAV (Tarmo 2026-12-15): iga addMetric'i LISATAV meetriline
//   väärtus võrreldakse TÄPSE (ümardamata) teisendusega; kui ümardus tõi suhtelise vea > läve (väike-
//   väärtuse ümarduskollaps, nt 0.002"→0.1 mm = +97%), siis teisendust EI emiteerita — allikas jääb
//   imperiaalseks (fail-closed). Püüab KÕIK aritmeetika/ümardus-garble-klassid, mitte ainult tänased.
//   Pikkus: puhas suhteline (0 põrand), et sub-mm kollaps jääks vahele. Skalaar: väike abs-põrand (temp
//   ~1.5°C nulli lähedal; muu 0.03) väldib nulli-lähedaste väärtuste vale-droppimist. SSoT: mõlemad
//   konverterid (convScalar + convertLengths) kutsuvad SAMA väravat.
const _MG_REL = 0.08;
function metricRoundTrips(conv, exact, floor) {
  for (let i = 0; i < conv.length; i++) {
    const tol = Math.max(Math.abs(exact[i]) * _MG_REL, floor);
    if (Math.abs(conv[i] - exact[i]) > tol) return false;
  }
  return true;
}
// convScalar: üksik VÕI vahemik; paren-kaitse; kõrval-meetriline → skip (allikas andis mõlemad); 1 sulg; vahemik aatomina.
//   NEGATIIVNE allikas ("−4°F" = -4): märk HAARATAKSE tervikuna (teisendus -4°F→-20°C õige) ja algne märk ei jää orvuks
//   (vana bug: "4°F"→"-16 °C" + orb "−" → "−-16 °C"; 21 temp-toodet). Vahemiku-kriips ("35-48") EI ole märk.
function convScalar(text, fam, addedPairs) {
  const RE = new RegExp(`(${_SC_SIGN}${_SC_NUM}(?:${_SC_SEP}${_SC_SIGN}${_SC_NUM})?)\\s*(?:${fam.units})(?![a-zA-Z])`, "gi");
  // kõrval-meetriline VÕIB olla vahemik ("50-300 °C", "34 to 48 cm") — luba valikuline vahemiku-ots,
  //   muidu afterMet näeb ainult esimest arvu ("50") ja jätab vahemiku-annotatsiooni tundmata → addMetric
  //   lisab TEISE teisenduse → topelt-sulg ("50-300 °C (122-572°F) (50-300°C)"). Tarmo 2026-11-21 Samm 4-A.
  // kõrval-meetriline arv võib olla NEGATIIVNE ("-0.4°F/-18°C", "-22°F / -5.5°C") → _SC_SIGN mõlemal otsal,
  //   muidu afterMet ei näe "/-18°C" kõrval-°C-d → addMetric lisab teisenduse → fabritseeritud/vastuoluline
  //   duaal ("-18 °C (-0.4°F)/-18°C"). Tarmo 2026-11-21 patch-ring C (kaldkriipsuga °F/°C paar).
  // per-aja-sufiks ("gal/h (0.15-0.35 L/h)"): imperiaal + "/h" + sulg-meetriline. "/h " eraldab imperiaali ja
  //   meetrilist → ilma selleta afterMet ei näe kõrval-L-i → addMetric lisab teise teisenduse → topelt+vastuolu
  //   ("0.15-0.38 L (0.04-0.1 gal)/h (0.15-0.35 L/h)"). Luba valikuline juhtiv "/h|/hr|/min" enne [/,(]. Tarmo 2026-11-21 patch D.
  const afterMet = new RegExp(`^\\s*(?:\\/[a-z]{1,4}\\b\\s*)?[/,(]?\\s*${_SC_SIGN}${_SC_NUM}(?:${_SC_SEP}${_SC_SIGN}${_SC_NUM})?\\s*(?:${_MET_ADJ})\\b`, "i");
  const beforeMet = new RegExp(`${_SC_SIGN}${_SC_NUM}(?:${_SC_SEP}${_SC_SIGN}${_SC_NUM})?\\s*(?:${_MET_ADJ})\\b\\s*[/,(]?\\s*$`, "i");
  const NUMSIGN = new RegExp(`(${_SC_SIGN})(${_SC_NUM})`, "g");
  // SAMA-PEREKONNA naaber: vahemik, kus ühik on MÕLEMAL arvul ("14°F~50°F", "-40°F to 104°F") — RE haarab
  //   ainult esimese otsa (ühik teise arvu küljes lõpetab mustri) → pooleldi-teisendus garbib ("-10 °C (14°F)~50°F").
  //   FAIL-CLOSED: sama perekonna väärtus eraldajaga kõrval → ära teisenda, jäta allikatruu. Allikas annab
  //   sellistel peaaegu alati meetrilise kõrvale (nt "/-10°C~10°C") → kaotust pole. Tarmo 2026-11-21 patch-ring A.
  const sameFamAfter = new RegExp(`^\\s*(?:[~\\-–—/]\\s*|to\\s+)${_SC_SIGN}${_SC_NUM}\\s*(?:${fam.units})`, "i");
  const sameFamBefore = new RegExp(`(?:${fam.units})\\s*(?:[~\\-–—/]|to)\\s*$`, "i");
  return text.replace(RE, (full, body, offset, whole) => {
    if (parenDepthAt(whole, offset) > 0) return full;             // sulgude sees = allika-meetriline annotatsioon
    // FAIL-CLOSED (Tarmo 2026-11-21 #2): kui match ALGAB vahetult arvu/eraldaja-fragmendi järel, on number
    //   OSALISELT haaratud (nt "100~200~300°F" keskmine ots, või tundmatu eraldaja) → teisendust EI lisa,
    //   tekst jääb allikatruuks. Lõpetab erimärkide lappimise: ei teisenda, mida ei suuda TÄIELIKULT parsida.
    const prevCh = whole[offset - 1];
    if (prevCh && /[\d~.]/.test(prevCh)) return full;
    const after = whole.slice(offset + full.length, offset + full.length + 24);
    const before = whole.slice(Math.max(0, offset - 24), offset);
    if (afterMet.test(after) || beforeMet.test(before)) return full; // meetriline kõrval → allikas duaalne, ära korda
    if (sameFamAfter.test(after) || sameFamBefore.test(before)) return full; // ühik-mõlemal-arvul vahemik → fail-closed
    if (RANGE_PARTNER_BEFORE.test(whole.slice(0, offset))) return full; // paljas vahemiku-partner ees → fail-closed (sidesõnast sõltumatu)
    // FAIL-CLOSED SAMA-PEREKOND märgi-kaudu (Tarmo 2026-12-15 Variant 3, MÄRK): kui match ALGAB märgiga
    //   (−/-), aga vahetult EES on SAMA perekonna ühik ("80°F-177°F" → match "-177°F"), siis kriips on
    //   VAHEMIKU-ERALDAJA, mitte märk — see neelati märgiks, nii et sameFamBefore (nõuab saba-eraldajat)
    //   jäi pimedaks ja 177 muutus ekslikult -177-ks (garble "80°F-116 °C (-177°F)"). Jäta allikatruuks.
    if (/^[−-]/.test(body) && new RegExp(`(?:${fam.units})\\s*$`, "i").test(before)) return full;
    // märgi-teadlik arvude-haare: juhtiv "−"/"-" = märk; number ees → kriips on vahemik, mitte märk
    const nums = []; let m2;
    while ((m2 = NUMSIGN.exec(body))) {
      let sign = m2[1];
      if ((sign === "-" || sign === "−") && _digitBefore(body, m2.index)) sign = "";
      nums.push((sign === "−" ? "-" : sign) + m2[2]); // normaliseeri U+2212 → ASCII (pNum jaoks)
    }
    if (!nums.length) return full;
    const exact = nums.map((n) => fam.conv(pNum(n)));
    const conv = exact.map((e) => roundMet(e, fam.to));
    if (!metricRoundTrips(conv, exact, fam.to === "°C" ? 1.5 : 0.03)) return full; // Variant 3: ei round-tripi → ära lisa
    for (let i = 0; i < conv.length; i++) addedPairs.add(`${normNum(String(conv[i]))}|${normUnit(fam.to)}`);
    // separaator = arvude VAHEL (mitte juhtiv märk): otsi esimese arvu JÄREL
    let sep = "";
    if (nums.length > 1) { const sm = body.match(new RegExp(`${_SC_NUM}(${_SC_SEP})`)); sep = sm ? (/to/i.test(sm[1]) ? " to " : sm[1].trim()) : ""; }
    return `${conv.join(sep)} ${fam.to} (${full.trim()})`;
  });
}

// ── PIKKUS-ühikud (toll + jalg) atomaarse grupi-toega ──
const LEN = {
  in: { f: 2.54, u: "cm" }, inch: { f: 2.54, u: "cm" }, inches: { f: 2.54, u: "cm" },
  '"': { f: 2.54, u: "cm" }, "″": { f: 2.54, u: "cm" },
  ft: { f: 0.3048, u: "m" }, foot: { f: 0.3048, u: "m" }, feet: { f: 0.3048, u: "m" },
};
const lenKey = (u) => { u = (u || "").toLowerCase(); return LEN[u] ? u : null; };
const lenRound = (met, unit) => unit === "cm"
  ? (met >= 100 ? Math.round(met) : rnd(met, 1))
  : (met >= 10 ? rnd(met, 1) : rnd(met, 2));
const LEN_UNIT = `inches|inch|feet|foot|ft|in|″|"`; // pikim enne (inches enne in)
// allikas-duaal PIKKUSELE: imperiaal + KOHE meetriline pikkus-annotatsioon ("12\" (320 mm)", "60 x 24 in (152 x 61 cm)",
//   "2 in / 5 cm") → ära lisa teist teisendust (väldib topelt-sulgu). AINULT pikkus-ühikud (mm/cm/m): "12 in, 5 kg"
//   on ERI mõõt (kaal), seda teisenda normaalselt.
const _LEN_GRP = `\\d+(?:[.,]\\d+)?(?:\\s*[x×-]\\s*\\d+(?:[.,]\\d+)?)*`;
const _AFTER_LEN_MET = new RegExp(`^\\s*[/,(]?\\s*${_LEN_GRP}\\s*(?:mm|cm|m)\\b`, "i");
const _BEFORE_LEN_MET = new RegExp(`\\d+(?:[.,]\\d+)?\\s*(?:mm|cm|m)\\b\\s*[/(,]?\\s*$`, "i");
// grupp: num [unit?] (SEP num [unit?])* lõpp-unit ; sabas (?![a-z]) väldib osa-sõna ("12int")
//   Separaator x/× = mõõtmed ("60 x 24 in"); KRIIPS ja sõna "to" = vahemik ("28-32 inch", "34 to 48 inches").
//   MÕLEMAD otsad haaratakse aatomina, et vältida osalist teisendust nagu "28–81.3 cm (32 inch)" või
//   "34.8 to 123 cm (48.4 inches)" (parandus B, Tarmo 2026-11-19: vahemiku üks ots jäi varem teisendamata →
//   ebasidus/vale ühik; vt parandus A sama loogika x-grupile). "to" nõuab ümber tühikut (väldib "into"/"onto").
const DIM_SEP = `(?:\\s*(?:${LEN_UNIT})?\\s*(?:[x×]|[-–—~])\\s*|\\s+to\\s+)`; // ~ = vahemik (tilde)
const DIM_RE = new RegExp(
  `(\\d+(?:[.,]\\d+)?(?:${DIM_SEP}\\d+(?:[.,]\\d+)?)*)\\s*(${LEN_UNIT})(?![a-z])`,
  "gi",
);
function convertLengths(text, addedPairs) {
  return text.replace(DIM_RE, (full, body, endUnit, offset, whole) => {
    if (parenDepthAt(whole, offset) > 0) return full; // juba meetriline ees → jäta
    if (whole[offset - 1] === "/") return full;        // murd-toll (3/8") = keere-nominaal → EI teisenda
    // FAIL-CLOSED (Tarmo 2026-11-21 #2): match algab arvu/tilde-fragmendi järel → osaliselt haaratud → jäta
    if (/[\d~]/.test(whole[offset - 1] || "")) return full;
    // FAIL-CLOSED vahemiku-partner ees (Tarmo 2026-12-15 #2, sidesõnast sõltumatu): paljas arv + sidesõna
    //   ("48 and ", "between 48 and ") vahetult ees → vahemiku teine ots, esimest ei teisenda → refuse.
    if (RANGE_PARTNER_BEFORE.test(whole.slice(0, offset))) return full;
    // PINDALA/MAHT: "ft²"/"ft2"/"ft^3" (ühik järel vahetult ²/³/2/3) → PINDALA/MAHT-konverter, MITTE lineaarne pikkus
    //   (vana bug: "1500 ft²" → "457 m (1500 ft)²"). Tühik enne arvu ("6 ft 2 in" jalg-toll) EI käivita kaitset.
    { const tail0 = whole.slice(offset + full.length); if (/^(?:[²³]|\^?[23])(?![0-9])/.test(tail0)) return full; }
    const key = lenKey(endUnit);
    if (!key) return full;
    const isXGroup = /[x×]/.test(body);                   // mõõtme-grupp = ühemõtteliselt ühik
    const isDashRange = /[-–—~]/.test(body);              // kriips-/tilde-vahemik
    const isToRange = /\s+to\s+/i.test(body);             // sõna-vahemik ("34 to 48")
    const isRange = !isXGroup && (isDashRange || isToRange);
    // bare "in" on ka inglise eessõna ("12 in the box") — ÜKSIKväärtusel JA vahemikul (mitte x-grupis) ära
    // teisenda, kui järgneb sõna. x-grupis ("60 x 24 x 12 in") on "in" kindlalt ühik. Sümbolid/"inch(es)"/"ft" ok.
    const after = whole.slice(offset + full.length);
    // allikas andis juba meetrilise PIKKUSE kõrval ("12\" (320 mm)", "2 in / 5 cm") → ära korda (topelt-sulg)
    if (_AFTER_LEN_MET.test(after) || _BEFORE_LEN_MET.test(whole.slice(0, offset))) return full;
    // "in" vahetult numbri küljes (tühikuta, nt "71in") = kindel ühik, mitte eessõna; tühikuga "in" + sõna → eessõna, jäta
    const inAttached = /\d$/.test(full.slice(0, full.length - endUnit.length));
    if (endUnit.toLowerCase() === "in" && !isXGroup && !inAttached && /^\s+[a-z]/i.test(after)) return full;
    // inline-ühikud grupis peavad olema sama perekond (cm vs m) — muidu ohtlik, jäta teisendamata.
    const inlineUnits = body.match(new RegExp(LEN_UNIT, "gi")) || [];
    for (const iu of inlineUnits) { const k = lenKey(iu); if (!k || LEN[k].u !== LEN[key].u) return full; }
    const fam = LEN[key];
    const nums = body.match(/\d+(?:[.,]\d+)?/g) || [];
    if (!nums.length) return full;
    // SUB-CM parandus (Tarmo 2026-12-15 #1 muster B, ümarduskollaps): toll→cm GRUPP, kus KÕIK teisendatud
    //   väärtused < 1 cm, kaotab 1-koha cm-ümardusel eristuse (0.035"→0.0889 ja 0.045"→0.1143 → MÕLEMAD
    //   "0.1 cm" — kaks eri läbimõõtu kokku varisenud; Opus-audit FAIL prod_01KNXXKFN3JXWE2DX86H3BSDNQ).
    //   Lahendus: väljenda mm-des (0.9 mm vs 1.1 mm — eristus säilib + loetavam väikesele pikkusele).
    //   FAIL-CLOSED: kui mm ümardub 0.0-ks (< 0.05 mm) → ÄRA emiteeri meetrilist (jäta imperiaalne; kadunud/
    //   vale meetriline on halvem kui puuduv). AINULT cm-perekond (toll); m-perekond (jalg) ≥ 0.3 m → ei
    //   kollapseeru. Grupi ühik on ÜKS (kõik mm VÕI kõik cm) → sidus (x-grupp + vahemik jäävad aatomiks).
    const rawMet = nums.map((n) => Number(n.replace(",", ".")) * fam.f); // fam.u ühikus (cm või m)
    let outUnit = fam.u, conv;
    if (fam.u === "cm" && rawMet.every((v) => v < 1)) {
      const mm = rawMet.map((v) => rnd(v * 10, 1));
      if (mm.some((v) => v === 0)) return full;              // fail-closed: alla 0.05 mm → jäta imperiaalseks
      outUnit = "mm"; conv = mm;
    } else {
      conv = rawMet.map((v) => lenRound(v, fam.u));
    }
    // VARIANT 3 tagasiarvutus-värav (Tarmo 2026-12-15): võrdle emiteeritud väärtust TÄPSE teisendusega;
    //   sub-mm/ümardus-kollaps (nt 0.002"→0.1 mm = +97%) → ära emiteeri, jäta allikatruuks (fail-closed).
    const exactOut = outUnit === "mm" ? rawMet.map((v) => v * 10) : rawMet;
    if (!metricRoundTrips(conv, exactOut, 0)) return full;
    for (const cv of conv) addedPairs.add(`${normNum(String(cv))}|${normUnit(outUnit)}`);
    // ühenda ORIGINAAL-struktuuriga: x-grupp → " x ", kriips-vahemik → sama kriipsumärk, "to"-vahemik → " to ".
    // Nii teiseneb vahemik TERVIKUNA ("28-32 inch" → "71.1-81.3 cm (28-32 inch)"), mitte pooleldi.
    let sep = " x ";
    if (isRange && isDashRange) { const m = body.match(/[-–—~]/); sep = m ? m[0] : "-"; }
    else if (isRange && isToRange) { sep = " to "; }
    return `${conv.join(sep)} ${outUnit} (${full.trim()})`;
  });
}

/**
 * dedupeDualUnit — eemalda duaalühiku-dubleerimine, mille addMetric ise tekitab. Allikas annab sageli
 *   "IMPERIAAL/MEETRILINE" (nt "220 lbs/100 kg"); addMetric teisendab imperiaalse poole → "100 kg (220 lbs)"
 *   ja jätab "/100 kg" alles → "100 kg (220 lbs)/100 kg" (väärtus ÕIGE, vormistus korratud). Siin varistame
 *   SAMA arv+ühik mõlemal pool kaldkriipsu kokku. VÄÄRTUS säilib → ohutu. (Tarmo 2026-11-19, 259 toodet.)
 */
// läbimõõt-sümbol (φ/ϕ/Φ/Ø/ø/⌀/∅/⊘) — allikas prefiksib sageli läbimõõdu-mõõdud ("φ0.8 mm"). Korduval
//   dual-unit-poolel ("… / φ0.8 mm") blokeeris see tagasiviite → dup jäi (Opus-audit FAIL spark-screen).
//   SSoT üks koht. (Tarmo 2026-12-15 #1 muster D φ-vorm.)
const _DIA = `[\\u03C6\\u03D5\\u03A6\\u00D8\\u00F8\\u2300\\u2205\\u2298]`;
export function dedupeDualUnit(text) {
  let out = String(text);
  // (?<![\d.,]) = number EI tohi alata keset teist arvu (nt "4.5 kg / 5 kg" ei tohi haarata "5 kg/5 kg")
  // "M u (I)/M u" → "M u (I)"  (imperiaal-pool teisendati ette, meetriline kordus taga; kordusel valikuline φ-prefiks)
  out = out.replace(new RegExp(`(?<![\\d.,])(\\d+(?:[.,]\\d+)?)\\s*([a-zA-Z°"″]+)\\s*\\(([^)]*)\\)\\s*\\/\\s*${_DIA}?\\s*\\1\\s*\\2\\b`, "g"), "$1 $2 ($3)");
  // "M u/M u (I)" → "M u (I)"  (meetriline ees, imperiaal-pool teisendati taha; kordusel valikuline φ-prefiks)
  out = out.replace(new RegExp(`(?<![\\d.,])(\\d+(?:[.,]\\d+)?)\\s*([a-zA-Z°"″]+)\\s*\\/\\s*${_DIA}?\\s*\\1\\s*\\2\\s*\\(([^)]*)\\)`, "g"), "$1 $2 ($3)");
  return out;
}

export function addMetric(text, addedPairs) {
  // Töötab PUHTAL LLM-baasil (arhitektuur: metadata.*_en_base; addMetric = puhas funktsioon baas→clean).
  // 0) normaliseeri ligatuurid/tilde (℃/℉/㎡/㎥/… → kanooniline), et kõrval-värav näeks allika-meetrilist
  //    ("20㎡","/-18°C") ja ei teki topelt-teisendust. 1) pikkus 2) skalaar-perekonnad.
  let out = convertLengths(degNorm(text), addedPairs);
  for (const fam of SCALAR) out = convScalar(out, fam, addedPairs);
  return dedupeDualUnit(out); // duaalühiku-jääk (allikas "220 lbs/100 kg") kokku (SSoT, kõik kutsujad)
}
/** Rakenda meetriline teisendus mõlemale väljale. Tagastab {metrized, addedPairs}. Muudab clean'i kohapeal. */
export function applyMetric(clean) {
  const addedPairs = new Set();
  const t = addMetric(clean.title_en_clean || "", addedPairs);
  const d = addMetric(clean.description_en_clean || "", addedPairs);
  const metrized = t !== clean.title_en_clean || d !== clean.description_en_clean;
  clean.title_en_clean = t; clean.description_en_clean = d;
  return { metrized, addedPairs };
}

// ─────────────────────── PÜSIV VÄRAV (addMetric JÄREL, lõppväljund) — ÜMBEREHITUS 2026-11-19 ───────────────────────
// Tarmo #4: TAGASIARVUTUS-kontroll + KORDUS-tuvastus lõppväljundil (asendab vana ainult-pikkus coherence-värava).
// Jookseb addMetric JÄREL: backfill + öine hook [6.55], fail → EI kirjuta DB + signaal (rule #5).
//
// Annotatsiooni-kuju mida addMetric toodab: "<meetriline(d)> <mühik> (<originaal imperiaal>)".
// 1) TAGASIARVUTUS: arvuta imperiaal → meetriline uuesti, võrdle; kardinaalsus (vahemik 2 vs üksik 1) peab klappima.
// 2) KORDUS: ")(" kõrvuti (topelt-sulg) VÕI sama "(sisu)" kaks korda → ebasidus.
const _MG_NUM = `-?\\d+(?:[.,]\\d+)?`; // -? → negatiivne temp ("-16 °C") haaratakse; vahemiku kriips eristab _nums
const _MG_RANGE = `${_MG_NUM}(?:\\s*(?:[-–—]|x|×)\\s*|\\s+to\\s+)${_MG_NUM}`;
// imperiaal → {meetriline ühik, tegur}; järjekord: pindala/maht ENNE lineaarset (² ja ³ sabaga)
const _IMP2MET = [
  { re: /\bsq(?:uare)?\.?\s?(?:ft|feet|foot)\b|\bft\s?(?:²|\^?2)|feet\s?(?:²|\^?2)/i, u: "m²", f: 0.092903 },
  { re: /\bcu(?:bic)?\.?\s?(?:ft|feet|foot)\b|\bft\s?(?:³|\^?3)|feet\s?(?:³|\^?3)/i, u: "m³", f: 0.0283168 },
  { re: /\bsq(?:uare)?\.?\s?(?:in|inch|inches)\b|\bin\s?(?:²|\^?2)|inches\s?(?:²|\^?2)/i, u: "cm²", f: 6.4516 }, // ruut-toll ENNE lineaarset
  { re: /inch|inches|\bin\b|["″]/i, u: "cm", f: 2.54 },
  { re: /\bft\b|\bfeet\b|\bfoot\b/i, u: "m", f: 0.3048 },
  { re: /lbs|\blb\b|pounds?|pound/i, u: "kg", f: 0.453592 },
  { re: /gallons?|\bgal\b/i, u: "L", f: 3.78541 },
  { re: /℉|°\s?F|fahrenheit/i, u: "°C", f: null }, // temp = eri-valem
];
const _METU = `m²|cm²|m³|cm³|mm|cm|m|kg|g|L|mL|°C`;
// meetriliste ühikute DIMENSIOONI-perekonnad + SI-baasühiku tegur. Värav võrdleb PEREKONDA + baasühikus,
//   MITTE täpset alam-ühikut: allikas annab sageli "1100 mm (43.3\")" — dimensiooniliselt ÕIGE, aga _IMP2MET
//   kanooniline oleks cm. mm≡cm≡m (pikkus), mL≡L≡m³ (maht) jne → ei tohi "ühiku-tüüp ei klapi" valepositiivi anda.
const _MET_FAM = {
  "mm": { fam: "len", base: 0.001 }, "cm": { fam: "len", base: 0.01 }, "m": { fam: "len", base: 1 },
  "cm²": { fam: "area", base: 0.0001 }, "m²": { fam: "area", base: 1 },
  "cm³": { fam: "vol", base: 1e-6 }, "m³": { fam: "vol", base: 1 }, "mL": { fam: "vol", base: 1e-6 }, "L": { fam: "vol", base: 1e-3 },
  "g": { fam: "mass", base: 0.001 }, "kg": { fam: "mass", base: 1 },
  "°C": { fam: "temp", base: 1 },
};
// kriips = VAHEMIK (mitte miinus-märk), kui ees — ühikuid/sümboleid (" ″ ' % ) tähed) ignoreerides — on number.
//   Nii "71-81" ja "7.75\"-8.25\"" on vahemikud, aga "-16 °C" ja "range -4 to" on negatiivsed.
function _digitBefore(str, idx) { return /\d$/.test(str.slice(0, idx).replace(/[\s"″'%)a-z]*$/i, "")); }
// Arvude-parse värava tagasiarvutuseks: MURD-tollid ("1/8\""=0.125, "5/16 in"=0.3125) = ÜKS väärtus (mitte [1,8]);
//   MÄRGI-teadlik (negatiivne temp säilib, vahemiku-kriips mitte). Mõlemad pooled sama _nums → kardinaalsus klapib.
function _nums(s) {
  const str = String(s); const out = [];
  const re = /(-?)(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)|(-?)(\d+(?:[.,]\d+)?)/g; let m;
  while ((m = re.exec(str))) {
    if (m[2] !== undefined) {                                    // murd a/b → üks väärtus
      let sign = m[1]; if (sign === "-" && _digitBefore(str, m.index)) sign = "";
      out.push(pNum(sign + m[2]) / pNum(m[3]));
    } else {                                                     // tavaline arv
      let sign = m[4]; if (sign === "-" && _digitBefore(str, m.index)) sign = "";
      out.push(pNum(sign + m[5]));
    }
  }
  return out;
}
function _annRe() { return new RegExp(`(${_MG_RANGE}|${_MG_NUM})\\s*(${_METU})\\s*\\(([^)]*)\\)`, "gi"); }
export function metricOffenders(text) {
  const t = String(text); const out = [];
  // 1) topelt-sulg kõrvuti: "(…num…) (…num…)" → kordus/kuhjumine
  if (/\([^)]*\d[^)]*\)\s*\([^)]*\d[^)]*\)/.test(t)) {
    const m = t.match(/\([^)]*\d[^)]*\)\s*\([^)]*\d[^)]*\)/); out.push(`topelt-sulg: ${m[0]}`);
  }
  // 2) sama sulu-sisu kaks korda LÄHESTIKKU (≤60 tähte) = teisendus-artefakt; kaugel = legitiimne proosa-kordus
  { const seen = new Map(); for (const m of t.matchAll(/\(([^)]*\d[^)]*)\)/g)) { const k = m[1].replace(/\s+/g, "").toLowerCase(); const prev = seen.get(k); if (prev !== undefined && (m.index - prev) <= 60) { out.push(`korduv sulg: (${m[1]})`); break; } seen.set(k, m.index); } }
  // 3) tagasiarvutus iga annotatsiooni kohta
  let m; const RE = _annRe();
  while ((m = RE.exec(t))) {
    const metNums = _nums(m[1]); const munit = m[2]; const paren = m[3];
    // x-grupp (nt "152 x 61 x 30.5 cm (60 x 24 in)"): convertLengths teisendab aatomina → usalda, ära tagasiarvuta
    if (/[x×]/i.test(m[1]) || /[x×]/i.test(paren)) continue;
    const end = m.index + m[0].length; const tail = t.slice(end, end + 2);
    // PINDALA/MAHT lineaarsena: originaalis või saba-s ²/³, aga meetriline ühik on lineaarne (m/cm) → vale
    if ((/[²³]/.test(paren) || /^\s*[²³]/.test(tail)) && !/[²³]/.test(munit)) {
      out.push(`pindala/maht lineaarsena: "${m[0]}${/^\s*[²³]/.test(tail) ? tail.trim() : ""}"`); continue;
    }
    const fam = _IMP2MET.find((x) => x.re.test(paren));
    if (!fam) continue;                                   // originaal pole tuntud imperiaal → jäta (nt juba-meetriline sulg)
    // PEREKONNA-kontroll (mitte täpne alam-ühik): mm/cm/m kõik "len" → "1100 mm (43.3\")" ei ole viga.
    const gm = _MET_FAM[munit]; const fm = _MET_FAM[fam.u];
    if (!gm || !fm || gm.fam !== fm.fam) { out.push(`ühiku-tüüp ei klapi: "${m[0]}" (ootasin ${fm ? fm.fam : fam.u}-perekonda, sain ${munit})`); continue; }
    const impNums = _nums(paren);
    if (metNums.length !== impNums.length) { out.push(`kardinaalsus: "${m[0]}" (${metNums.length} vs ${impNums.length})`); continue; }
    for (let i = 0; i < metNums.length; i++) {
      const exp = fam.f === null ? (impNums[i] - 32) / 1.8 : impNums[i] * fam.f; // kanoonilises ühikus fam.u
      const got = (metNums[i] * gm.base) / fm.base;                              // got → kanooniline ühik (mm→cm jne)
      const tol = Math.max(Math.abs(exp) * 0.04, munit === "°C" ? 1.1 : 0.06);   // 4% või temp ±1.1°C
      if (Math.abs(got - exp) > tol) { out.push(`vale teisendus: "${m[0]}" (${metNums[i]} ${munit} ≠ ${Number(exp.toFixed(2))} ${fam.u})`); break; }
    }
  }
  return out;
}
/** Värav clean-objektile (mõlemad väljad). Tagastab {pass, offenders}. */
export function metricGate(clean) {
  const off = [
    ...metricOffenders(clean.title_en_clean || "").map((s) => `title: ${s}`),
    ...metricOffenders(clean.description_en_clean || "").map((s) => `desc: ${s}`),
  ];
  return { pass: off.length === 0, offenders: off };
}
// Tagasiühilduvus (vanad kutsujad): endine nimi delegeerib uuele värav-loogikale.
export const rangeCoherenceOffenders = metricOffenders;
export const rangeCoherenceGate = metricGate;

// ─────── VÄRAV — ALLIKA-VASTUOLU (Tarmo 2026-11-21, GO tee A / reegel #5) ───────
// FAIL-1 juht: base-TITLE imperiaal-AINULT ("800 lbs Capacity") → addMetric arvutab meetrilise
//   ("362.9 kg"), KUID allika-spets ütleb SAMA imperiaali jaoks ERINEVA meetrilise ("363,6 kg").
//   Arvutatud ≠ allikas = VASTUOLU (#4), MITTE addMetric'u parandada. FAIL-CLOSED: ära lisa/kirjuta,
//   toode skip + signaal → detsembri base-regen lahendab.
// MIKS eraldi väravast: SRC_GATE (accuracy/unit) jookseb BASE-tekstil (imperiaal-ainult läbib) ja
//   addMetric lisab arvutatud paari addedPairs-valgesse → väärtuse-vastuolu allikaga jääb nähtamatuks.
//   metricGate vaatab AINULT sisemist kooskõla (tagasiarvutus 800 lbs→362.9 kg klapib) → ei märka,
//   et allikas pakub 363.6. See värav täidab täpselt selle lünga. Taaskasutab _IMP2MET/_METU/_MET_FAM/_annRe/_nums/pNum.
const _CONF_IMP = `pounds?|pound|lbs|lb|gallons?|gal|inches|inch|feet|foot|℉|°\\s?F|fahrenheit|ft|in|″|"`;
// Ehita allikast kaart: imperiaal-väärtus → allika pakutav meetriline ({kanooniline baas, allika ühik, allika kümnendkohad}).
//   Otsib imperiaal↔meetriline NAABRUST ("800 lbs/363,6 kg", "363,6 kg (800 lbs)") mõlemat pidi.
function _decimals(s) { const m = /[.,](\d+)/.exec(String(s)); return m ? m[1].length : 0; }
function _srcMetricMap(srcText) {
  const txt = degNorm(srcText);
  const map = new Map();                                       // "famDim:impVal" → {canon, unit, dec}
  const put = (impText, impUnitText, metText, metUnit) => {
    const fam = _IMP2MET.find((x) => x.re.test(impUnitText)); if (!fam) return;
    const mf = _MET_FAM[fam.u]; const gm = _MET_FAM[metUnit];
    if (!mf || !gm || mf.fam !== gm.fam) return;               // peab olema SAMA dimensioon
    const key = `${mf.fam}:${normNum(String(pNum(impText)))}`;
    if (!map.has(key)) map.set(key, { canon: pNum(metText) * gm.base, unit: metUnit, dec: _decimals(metText) }); // esimene võidab
  };
  const SEP = `\\s*[^0-9A-Za-z]{0,3}\\s*`;                      // /, (, koma, tühik — MITTE tähed (ei silla "lbs x 5 m")
  const N = `\\d+(?:[.,]\\d+)?`;
  // USALDUS-kontroll: naabrus-paar on usaldusväärne AINULT lihtsa skalaari jaoks. Jäta vahele:
  //   • KOMPOSIIT-mõõde "A x B / C x D" (positsiooniline, nt "3.35 in x 30 ft/85.1 mm x 9.1 m" → "30 ft/85.1 mm"
  //     on VALE paar, õiged on in↔mm, ft↔m) → "x"/"×" paari ümbruses;
  //   • MURD/mixed-arv ("1/2\"", "2-5/16\"") → imperiaal pole puhas väärtus;
  //   • number vahetult paari ees/järel (osa suuremast arvust/vahemikust).
  const trust = (whole, idx, len) => {
    const before = whole.slice(Math.max(0, idx - 6), idx);
    const after = whole.slice(idx + len, idx + len + 6);
    if (/[x×]/i.test(before) || /[x×]/i.test(after)) return false;      // komposiit-mõõde
    if (/[\/\d]$/.test(before)) return false;                           // murd/mixed/number vahetult ees (1/2", 2-5/16")
    if (/^[\/\d]/.test(after)) return false;                            // number/murd vahetult järel
    return true;
  };
  let m;
  const re1 = new RegExp(`(${N})\\s*(${_CONF_IMP})${SEP}(${N})\\s*(${_METU})`, "gi"); // imperiaal → meetriline
  while ((m = re1.exec(txt))) { if (trust(txt, m.index, m[0].length)) put(m[1], m[2], m[3], m[4]); }
  const re2 = new RegExp(`(${N})\\s*(${_METU})${SEP}(${N})\\s*(${_CONF_IMP})`, "gi"); // meetriline → imperiaal
  while ((m = re2.exec(txt))) { if (trust(txt, m.index, m[0].length)) put(m[3], m[4], m[1], m[2]); }
  return map;
}
export function srcConflictOffenders(text, srcMap) {
  const t = String(text); const out = []; const RE = _annRe(); let m;
  while ((m = RE.exec(t))) {
    if (/[x×]/i.test(m[1]) || /[x×]/i.test(m[3])) continue;     // mõõtme-grupp, mitte üksik teisendus
    const metNums = _nums(m[1]); const munit = m[2]; const paren = m[3];
    if (metNums.length !== 1) continue;                        // ainult üksikväärtus (vahemik → jäta)
    const fam = _IMP2MET.find((x) => x.re.test(paren)); if (!fam) continue;
    const impNums = _nums(paren); if (impNums.length !== 1) continue;
    const mf = _MET_FAM[munit]; if (!mf) continue;
    const key = `${mf.fam}:${normNum(String(impNums[0]))}`;
    const sv = srcMap.get(key);
    if (!sv) continue;                                         // allikas ei paku sellele imperiaalile meetrilist → ok
    // TÕELINE teisendus imperiaalist (ümardamata), allika ÜHIKUS → ümarda allika KÜMNENDTÄPSUSELE.
    //   Kui ühtib allika väärtusega → allikas on lihtsalt sama (või vähem täpne) ⇒ POLE vastuolu (nt "4 m (13 ft)",
    //   true 3.96 → 0 kohta → "4" = allikas "4"). Kui ERINEB allika enda täpsusel → VASTUOLU (dump-cart: true 362.87
    //   → 1 koht → 362.9 ≠ allikas 363.6). See eristab allika-ebatäpsuse (ok) tõelisest konfliktist (fail-closed).
    const sfm = _MET_FAM[sv.unit]; if (!sfm || sfm.fam !== mf.fam) continue;
    const trueFamVal = fam.f === null ? (impNums[0] - 32) / 1.8 : impNums[0] * fam.f;     // fam.u ühikus
    const trueCanon = trueFamVal * _MET_FAM[fam.u].base;
    const trueInSrcUnit = trueCanon / sfm.base;                                            // → allika ühikusse
    const srcVal = sv.canon / sfm.base;
    // (a) kas ALLIKAS erineb TÕELISEST füüsikast allika enda täpsusel? ("4 m" 13 ft jaoks: true 3.96→"4"=allikas ⇒ EI)
    const srcDisagrees = Number(trueInSrcUnit.toFixed(sv.dec)) !== Number(srcVal.toFixed(sv.dec));
    if (!srcDisagrees) continue;                              // allikas = (või vähem täpne kui) füüsika → pole vastuolu
    // SAMA-MÕÕTME piir: tõeline vastuolu = allikas pakub SAMA mõõtme jaoks veidi erinevat meetrilist (ümardus/ümber-
    //   arvutus, nt dump-cart 362.9 vs 363.6 = 0.2%). SUUR lahknevus (≥12%) tähendab, et allika väärtus kuulub HOOPIS
    //   TEISELE mõõtmele (sama imperiaal-number eri dimensioonis valesti paaritatud, nt "52 inch"→132 cm vs allikas
    //   31 cm = 77%) → addMetric'u füüsika-teisendus on ÕIGE, EI ole sama-mõõtme vastuolu → ÄRA skip'i (fail-OPEN).
    if (fam.f === null) {                                     // temp: absoluutne piir (°C-skaala nihe → suhteline ei tööta)
      if (Math.abs(trueInSrcUnit - srcVal) > 2) continue;
    } else {
      if (Math.abs(trueInSrcUnit - srcVal) / Math.max(Math.abs(trueInSrcUnit), 1e-9) > 0.12) continue;
    }
    // (b) kas annotatsioon on ARVUTATUD (lähemal tõelisele teisendusele kui allika väärtusele)? Kui clean-tekst
    //   hoopis KOPEERIB allika väärtust (nt desc "363.6 kg (800 lbs)" = allikas), siis teisendust EI lisatud →
    //   tekst on allikatruu → POLE vastuolu. Vastuolu = addMetric lisas ARVUTATUD meetrilise, mis läheb allikast lahku.
    const annInMunit = metNums[0];
    const trueInMunit = trueCanon / mf.base;
    const srcInMunit = sv.canon / mf.base;
    if (Math.abs(annInMunit - trueInMunit) >= Math.abs(annInMunit - srcInMunit)) continue; // tekst = allika koopia → ok
    out.push(`allika-vastuolu: "${m[0]}" (arvutatud ${Number(trueInSrcUnit.toFixed(sv.dec))} ${sv.unit} ≠ allikas ${Number(srcVal.toFixed(sv.dec))} ${sv.unit})`);
  }
  return out;
}
/** Allika-vastuolu-värav clean-objektile. srcText = sourceCorpus väljund. Tagastab {pass, offenders}. */
export function srcConflictGate(clean, srcText) {
  const srcMap = _srcMetricMap(srcText || "");
  const off = [
    ...srcConflictOffenders(clean.title_en_clean || "", srcMap).map((s) => `title: ${s}`),
    ...srcConflictOffenders(clean.description_en_clean || "", srcMap).map((s) => `desc: ${s}`),
  ];
  return { pass: off.length === 0, offenders: off };
}

// ─────── ÜHIKU-VASTUOLU VÄRAV (Tarmo 2026-12-17 — sama arv, ERI pikkusühik allikas) ───────
// JUURPÕHJUS (Ceramic Baking Dish FAIL, Opus-audit 2026-12-17): allikas sisaldab SAMA arvu ERI
//   pikkusühikuga — specs sügavus "7.9 mm" (spec-extract pani vale ühiku-sildi) vs dims_raw +
//   kirjeldus "7.9 cm". Deterministlik ALLIKA-värav (srcUnitPairs) EI püüa: "7.9 mm" eksisteerib
//   allikas → paar olemas → accuracy/unit OK. AGA mõõt on MITMETÄHENDUSLIK (kumb ühik õige?).
// REEGEL (Tarmo): sama arv ≥2 eri pikkusühikuga allikas = ühiku-vastuolu → seda mõõtu tekstis EI
//   kasutata (LAUSE välja) + signaal. Title-vastuolu VÕI tühjaks-jääv desc → toode SKIP (ei kirjutata).
// SSoT: üks värav, kutsutud (a) backfill write-from-emit'ist ja (b) öisest hookist (cleanGatedInline).
//   Deterministlik, EI vaja LLM-i. Tagastab {title_en_clean, description_en_clean, skip, droppedSentences, conflictNums}.
const _LEN_UNITS = new Set(["mm", "cm", "m", "km", "in", "ft"]);
function _lenUnitHits(text, conflicted) {
  const out = []; const t = degNorm(text || ""); let m; NUMUNIT_RE.lastIndex = 0;
  while ((m = NUMUNIT_RE.exec(t))) {
    const u = normUnit(m[2]); if (!u || !_LEN_UNITS.has(u)) continue;
    const n = normNum(m[1]);
    if (conflicted.has(n)) out.push(`${m[1]} ${u}`);
  }
  return out;
}
export function srcUnitConflictGate(clean, srcText) {
  const title = clean.title_en_clean || "";
  const desc = clean.description_en_clean || "";
  const base = { title_en_clean: title, description_en_clean: desc, skip: false, droppedSentences: [], conflictNums: [] };
  // 1. allikast: arv → Set(pikkusühikud)
  const byNum = new Map();
  const src = degNorm(srcText || ""); let m; NUMUNIT_RE.lastIndex = 0;
  while ((m = NUMUNIT_RE.exec(src))) {
    const u = normUnit(m[2]); if (!u || !_LEN_UNITS.has(u)) continue;
    const n = normNum(m[1]);
    if (!byNum.has(n)) byNum.set(n, new Set());
    byNum.get(n).add(u);
  }
  const conflicted = new Set([...byNum.entries()].filter(([, s]) => s.size >= 2).map(([n]) => n));
  if (!conflicted.size) return base;
  const conflictNums = [...conflicted];
  // 2. title-vastuolu → SKIP (lauset ei saa title'ist eraldada)
  const titleHits = _lenUnitHits(title, conflicted);
  if (titleHits.length) return { ...base, skip: true, droppedSentences: [`title: ${titleHits.join(", ")}`], conflictNums };
  // 3. desc: viska välja laused mis kasutavad konflikti-mõõtu (lause-kaupa, Tarmo "lause välja")
  const sentences = desc.split(/(?<=[.!?])\s+(?=[A-Z"'(\d])/);
  const dropped = [];
  const kept = sentences.filter((s) => {
    const h = _lenUnitHits(s, conflicted);
    if (h.length) { dropped.push(s.trim()); return false; }
    return true;
  });
  if (!dropped.length) return { ...base, conflictNums };                 // konflikti-arv olemas aga clean ei kasuta → ok
  const newDesc = kept.join(" ").replace(/\s{2,}/g, " ").trim();
  if (newDesc.length < 40) return { ...base, skip: true, droppedSentences: dropped, conflictNums }; // tühjaks jääks → skip
  return { title_en_clean: title, description_en_clean: newDesc, skip: false, droppedSentences: dropped, conflictNums };
}

// ─────────────── SEGADIMENSIOONI-KIT VÄRAV (Tarmo 2026-12-15 "Mõlemad fail-closed", HARD RULE #5/#6) ───────────────
// Generaator üldistas ÜHE diameetri üle mitme-osalise kiti, mille osadel on ERI diameetrid (nt 8-osaline
// summutitoru-kit: U-toru φ2/50.8mm, sirge toru φ3/76.2mm → clean väidab kõik "50.8 mm"). Toore allikas
// (rich_description kaasa) ≥2 eri EKSPLITSIITSELT φ-prefiksiga diameetrit, AGA clean väidab TÄPSELT 1 → kollaps.
// FAIL-CLOSED TÄPSUS: ainult φ/⌀/Ø-prefiks loeb diameetriks. W×H-mõõde ("2460 x 2500 mm" võrk), riba-laius
//   (10.2 inch), traat-paksus (0.8 mm) EI ole φ-diameeter → neid EI loeta → väldib vale-positiive (markerid,
//   stanchion-id, jalgpallivõrgud, sädemevõrgud, kus "mitu mõõtu" on ERI-LIIKI, mitte sama-liigi-kollaps).
//   Flag AINULT kui raw ≥2 eri φ-diameetrit JA clean TÄPSELT 1 (clean=0 = väljajätt, ohutu, EI flagi).
//   Loeb toor-rich (sourceCorpus EI sisalda rich-i → eraldi argument, isoleeritud).
const MDX_PHI_U = /[φϕ⌀Ø]\s*(\d+(?:[.,]\d+)?)\s*(?:[x×]\s*\d+(?:[.,]\d+)?\s*)?(in(?:ch)?\b|mm\b|")/gi;
const MDX_KIT = /\b(\d+\s*[- ]?(?:piece|pieces|pcs|pc)\b|\bkit\b|\bset\b)/i;
const mdxNorm = (s) => parseFloat(String(s).replace(",", "."));
function mdxDistinct(arr, tol) { const out = []; for (const v of arr) if (!out.some((u) => Math.abs(u - v) <= tol)) out.push(v); return out; }
function mdxRawDia(text) {
  const phi = []; let m;
  MDX_PHI_U.lastIndex = 0; while ((m = MDX_PHI_U.exec(text))) { const u = m[2].toLowerCase(); phi.push(u === "mm" ? mdxNorm(m[1]) : mdxNorm(m[1]) * 25.4); }
  return { phi: mdxDistinct(phi, 2) };
}
function mdxCleanDia(text) {
  const vals = []; let m;
  // mm-ühikus diameeter
  const r1 = /(\d+(?:[.,]\d+)?)\s*mm\s+(?:(?:pipe|tube|outer|inner|nominal)\s+){0,2}dia(?:meter)?\b/gi;
  const r2 = /\bdia(?:meter)?\b(?:\s+(?:of|is))?\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*mm\b/gi;
  const r3 = /[φϕ⌀Ø]\s*(\d+(?:[.,]\d+)?)\s*mm/gi;
  for (const r of [r1, r2, r3]) { r.lastIndex = 0; while ((m = r.exec(text))) vals.push(mdxNorm(m[1])); }
  // imperiaal-ühikus diameeter (regen võib kollapsi inch/"-i panna: "8 pipes with a 3-inch diameter") → mm-i (auk-fix)
  const ri1 = /(\d+(?:[.,]\d+)?)[\s-]*(?:in(?:ch)?\b|")[\s-]*(?:(?:pipe|tube|outer|inner|nominal)\s+){0,2}dia(?:meter)?\b/gi;
  const ri2 = /\bdia(?:meter)?\b(?:\s+(?:of|is))?\s*[:=]?\s*(\d+(?:[.,]\d+)?)[\s-]*(?:in(?:ch)?\b|")/gi;
  for (const r of [ri1, ri2]) { r.lastIndex = 0; while ((m = r.exec(text))) vals.push(mdxNorm(m[1]) * 25.4); }
  return mdxDistinct(vals, 2);   // tol 2mm: 3" (76.2) ≠ 2" (50.8) eristub; ümardus-müra ei lahkne
}
/** Toor-rich korpus (sisaldab rich_description — sourceCorpus EI). Segadim-värava sisend. */
export function rawRichCorpus(p) {
  return [p.title || "", p.description || "", p.rich || "", p.sanitized_rich || "", p.sanitized || ""].join("\n");
}
/** Segadimensiooni-kit värav. clean-objekt + toor-rich tekst → {pass, offenders}. Fail-closed. */
export function mixedDimGate(clean, rawRichText) {
  if (!rawRichText) return { pass: true, offenders: [] };
  const raw = String(rawRichText).replace(/<[^>]*>/g, " ");
  if (!MDX_KIT.test(raw)) return { pass: true, offenders: [] };           // ainult mitme-osalised kitid
  const rd = mdxRawDia(raw);
  if (rd.phi.length < 2) return { pass: true, offenders: [] };            // raw pole ≥2 eri φ-diameetrit
  const cleanTxt = (clean.title_en_clean || "") + " \n " + (clean.description_en_clean || "");
  const cd = mdxCleanDia(cleanTxt);
  if (cd.length !== 1) return { pass: true, offenders: [] };              // kollaps = TÄPSELT 1; 0 = väljajätt (ohutu)
  const dias = rd.phi.map((v) => Math.round(v * 10) / 10).join(", ");
  const cdR = Math.round(cd[0] * 10) / 10;
  return { pass: false, offenders: [`segadim-kit: toores ≥2 eri diameetrit [${dias} mm] → clean üldistas ühte [${cdR} mm]; loetle IGA osa diameeter ERALDI, ÄRA üldista ühte mõõtu`] };
}

// ─────────── GEN-SISEND ⊇ ALLIKAS: ÜLDMÕÕDU-EKSTRAKT (Tarmo 2026-12-15 samm 1, HARD RULE #5/#6) ───────────
// JUURPÕHJUS (record-stand `87 x 43.5 x 15.5 cm` hallutsinatsioon): cleanUser GEN-prompt EI sisaldanud
//   toorest kirjeldust, ja specs-ekstrakt oli PUUDULIK (ainult dimensions_height:765, laius+sügavus kadunud),
//   kuigi toores "Size: 1133 x 360 x 765 mm / 44.61 x 14.17 x 30.12 inch" olemas → GEN ei näinud täismõõtu →
//   leiutas. Väravad (sourceCorpus) JA kohtunik nägid toorest → GEN pime. Parandus: toome EKSPLITSIITSED
//   üldmõõdu-kolmikud (sildiga Size/Dimensions eelistatud) toorest allikast GEN-i MÕÕTMED-sektsiooni.
// FAIL-CLOSED: AINULT "A x B x C ühik" kolmikud (ei leiuta); meetriline eelistatud (imperiaal ainult kui
//   meetrilist pole); HTML stripitud, degNorm; cap 6; dedup. Nii väravad kui GEN näevad nüüd SAMA täis-mõõtu.
const RAW_TRIPLE_G = /(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m|inch(?:es)?|in|")(?![a-zA-Z])/gi;
// Silt kolmiku ees. Lubab:
//  (a) valikuline "(L x W x H)" telje-spets sulgudes sildi ja kooloni vahel,
//  (b) valikuline imperiaalne/meetriline vastaskolmik sildi ja PRAEGUSE kolmiku vahel
//      ("Dimensions (L x W x H): 11.02 x 9.84 x 3.94 in / 280 x 250 x 100 mm" → ka
//       meetriline 280×250×100 saab sildi "Dimensions").
// Silti kasutatakse AINULT boolean-ina (labeled) + kuva-prefiksina; väärtused tulevad m[1..3]-st,
// seega sildi täpsus ei mõjuta mõõte. (Tarmo 2026-12-15 GEN-hook — imperial-enne-metric vorm.)
// Sulgudes kvalifikaator SÄILITATAKSE sildis (nt "Product Dimensions (Single)", "Dimensions (Folded)"),
//   et allavoolu DISALLOW (single/folded/…) saaks tuvastada komponent-/olek-mõõdu. DROP AINULT telje-notatsioon
//   "(L x W x H)" / "(LxWxH)" / "(Length x Width x Height)" (puhas kuva-müra). m[2] = sulgude sisu (või undefined).
const DIM_LABEL_BEFORE = /([A-Za-z][A-Za-z \/&-]{1,40})\s*(?:\(([^)]{0,24})\)\s*)?[:：]\s*(?:[\d.,]+\s*[x×*]\s*[\d.,]+\s*[x×*]\s*[\d.,]+\s*(?:in|inch(?:es)?|"|mm|cm|m)\b\s*[\/,]?\s*)?$/i;
const AXIS_QUAL = /^(?:l|w|h|d|length|width|height|depth|dia|diameter)(?:\s*[x×*]\s*(?:l|w|h|d|length|width|height|depth|dia|diameter))+$/i;
export function extractDimsFromRaw(rawText) {
  if (!rawText) return [];
  const txt = degNorm(String(rawText).replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ");
  const metric = [], imperial = [];
  const seen = new Set();
  let m; RAW_TRIPLE_G.lastIndex = 0;
  while ((m = RAW_TRIPLE_G.exec(txt))) {
    const rawU = m[4].toLowerCase();
    const isImp = rawU === '"' || rawU.startsWith("in");
    const unit = isImp ? "inch" : rawU; // mm/cm/m säilib
    const dkey = `${normNum(m[1])}x${normNum(m[2])}x${normNum(m[3])}|${unit}`;
    if (seen.has(dkey)) continue; seen.add(dkey);
    const before = txt.slice(Math.max(0, m.index - 90), m.index); // 90: mahutab "Label (L x W x H): <imperial> / " enne meetrilist
    const lm = DIM_LABEL_BEFORE.exec(before);
    let label = lm ? lm[1].trim() : "";
    const qual = lm && lm[2] ? lm[2].trim() : "";
    if (label && qual && !AXIS_QUAL.test(qual)) label = `${label} (${qual})`; // säilita mitte-telje kvalifikaator
    const entry = { labeled: !!label, text: `${label ? label + ": " : ""}${m[1]} x ${m[2]} x ${m[3]} ${unit}` };
    (isImp ? imperial : metric).push(entry);
  }
  const pick = metric.length ? metric : imperial;
  pick.sort((x, y) => (y.labeled ? 1 : 0) - (x.labeled ? 1 : 0)); // sildiga (Size/Dimensions) ette
  return pick.slice(0, 6).map((e) => e.text);
}

// ─────────────────────────── PROMPTID ───────────────────────────
export const CLEAN_SYS = `Sa oled XL e-poe (xlmarket.ee) ingliskeelse sisu MASTER-toimetaja. Sulle antakse TARNIJA (VEVOR) TOORE ingliskeelse toote title + müügipunktid + spetsifikatsioonid. Tee neist PUHAS, display-kvaliteediga ingliskeelne MASTER-title ja -kirjeldus.

RANGED REEGLID:
1. title_en_clean: LÜHIKE selge toote-nimi (nagu inimese kataloogis), MAX ~70 tähte. EI keyword-stuffing'ut ega komaga atribuut-loendit. Nimeta toode + 1-2 eristavat omadust. MITTE "VEVOR".
2. description_en_clean: LOOMULIK inglise proosa, 3-5 lauset, SIHT ~700 tähemärki (MAX 800 — ära ületa). MITTE ühtegi HTML-tagi. MITTE "VEVOR". Kirjelda MIS toode on + peamine kasu/kasutus + konkreetsed allika-omadused (ära täida tühja turundus-sõnavaraga).
3. 🔑 FAKTID (kriitiline): KÕIK, mida kirjutad — komponendid, komplekti-sisu, funktsioonid, materjalid — PEAB tulema allikast. ÄRA leiuta ühtegi omadust ega komponenti. Kui allikas ei ütle → ÄRA kirjuta.
4. 🔑 NUMBRID+ÜHIKUD: iga number ja ühik PEAB esinema allikas. ÄRA leiuta numbreid. KOPEERI NUMBRID TÄPSELT nii nagu allikas — ÄRA ümarda, ära kärbi kümnendkohti ega muuda vahemiku otsi (nt allikas "0,1 cm" → kirjuta "0,1 cm", MITTE "0.1 cm" ümardatuna millekski muuks; allikas "25-30°F" → säilita "25-30°F", ära laienda "5~50°F"-ks).
5. 🔑 ÜHIKUD — ÄRA TEISENDA ISE: kui allikas annab meetrilise (mm/cm/m/kg/L/°C), KASUTA SEDA. Kui allikas annab ainult imperiaalse (lbs/ft/inch/°F), JÄTA imperiaalne nii nagu allikas (süsteem lisab meetrilise ise). ÄRA KUNAGI teisenda mm→toll ega lbs→kg ise. Eelista meetrilist seal, kus allikas pakub.
6. 🔑 KOMPLEKT/VARIANT — ÄRA ÜLDISTA: kui allikas annab ERINEVATELE osadele/variantidele ERINEVAD mõõdud või kaalud (nt 3 ketast: 210 / 214 / 213 mm), ÄRA kirjuta "each/all/every/per X" ühe variandi arvuga — see on VALE (üldistad ühe mõõdu kõigile). Kas loetle variandid eraldi VÕI jäta konkreetne arv välja ("in three sizes"). Komplekti kogukaal/-mõõt ≠ ühe eseme oma.
7. 🔑 ALLIKA VASTUOLU: kui allikas annab SAMALE atribuudile vastuolulised väärtused (nt mootor "100 HP" ühes kohas, "150 HP" teises), ÄRA vali vaikselt ühte. Kui SPETSIFIKATSIOONI-väljal (specs) on väärtus, kasuta SEDA; kui specs ei ütle, JÄTA see number hoopis välja. Ära arva. Lisa iga selline juhtum "data_quality" loendisse (nt "motor power: source conflicts 100 HP vs 150 HP").
8. 🔑 TOOTE VÄLISMÕÕT (A x B x C) PROOSASSE AINULT MÕÕTMED-plokist: kirjuta toote välismõõt AINULT ülaltoodud MÕÕTMED-plokist. Kui MÕÕTMED ütleb "mõõte pole kinnitatud" → ÄRA pane ÜHTEGI toote-mõõtu kirjeldusse (ära võta title'ist ega müügipunktidest; pakend/karbi/komponendi/kokkuklapitud mõõt EI ole toote välismõõt). Komponendi (nt "heating pad 15x15 in") mõõt on OK, kui nimetad komponendi — AGA mitte toote enda välismõõduna.
9. 🔑 TEMPERATUUR/VÕIMSUS/PINGE: võta need arvud AINULT SPETSIFIKATSIOONIDEST (specs). Kui toore title/kirjeldus annab SUUREMA väärtuse kui specs (nt title "0-250°C" vs specs "max 232°C"), kasuta SPECS väärtust — ÄRA kopeeri title'i suuremat/ümardatud arvu. Specs on autoriteet.

Tagasta AINULT JSON: {"title_en_clean":"<lühike puhas EN title>","description_en_clean":"<loomulik EN proosa>","data_quality":["<vastuolu/väljajätu märge või tühi loend>"]}`;

// STRUKTUREERITUD VÄLJUND (Tarmo 2026-11-21 Samm 4): batch-GEN sunnib selle tööriista → parse-fail kaob
//   (mudel ei saa tagastada vigast JSON-i). Inline-tee (hook/parse-retry) kasutab ikka teksti-JSON-i —
//   CLEAN_SYS hoiab "Tagasta AINULT JSON" rea, nii et MÕLEMAD teed töötavad. cleanFromMessage proovib
//   esmalt tool_use plokki, siis langeb tagasi teksti-parsele.
export const CLEAN_TOOL = {
  name: "emit_clean",
  description: "Tagasta puhastatud EN master-title + kirjeldus + data_quality märked.",
  input_schema: {
    type: "object",
    properties: {
      title_en_clean: { type: "string", description: "Lühike puhas EN toote-nimi, max ~70 tähte, ei VEVOR, ei keyword-stuffing." },
      description_en_clean: { type: "string", description: "Loomulik EN proosa 3-5 lauset, ~700 tähemärki (max 800), ei HTML, ei VEVOR." },
      data_quality: { type: "array", items: { type: "string" }, description: "Allika-vastuolu/väljajätu märked (TÜHI loend [] kui pole — alati tagasta see väli)." },
    },
    // data_quality KOHUSTUSLIK (Tarmo 2026-11-21): valikulisena jättis mudel selle JUHUTI välja ja lekitas
    //   sulu-markup'i description-stringi (vt stripToolMarkup). Kohustuslikuna emiteerib eraldi parameetrina.
    required: ["title_en_clean", "description_en_clean", "data_quality"],
  },
};

export function cleanUser(p, avoidNote) {
  const sp = Array.isArray(p.selling_points) ? p.selling_points.map((s) => `  • ${s}`).join("\n") : "  (pole)";
  const specs = specsLines(p.specs).map((l) => `  • ${l}`).join("\n") || "  (pole)";
  // MÕÕTMED (Tarmo 2026-12-15 GEN-hook): EELISTA reconcile'itud struktuurset metadata.dimensions
  //   (dims-reconcile [4.6] valib labeldatud Size-rea + sanity → autoriteetne). Kui olemas → AINULT see,
  //   EI sööda toore veeru kolmikuid (extractDimsFromRaw), mis võivad olla pakend-/variant-/vananenud mõõt
  //   → LLM kopeeriks vale (tõestatud: PV box clean "33x31x17cm", tegelik 28x25x10cm; plaadimängija
  //   "55x24.5x46cm" vs tegelik 43x37.5x16.4cm). Reconcile JOOKSEB ENNE GEN-i (pipeline [4.6]<[6.55];
  //   backfill reconcile'ib enne). Kui reconcile'itud dims PUUDUB → fallback toore allika kolmikutele
  //   (GEN-sisend ⊇ allikas → ei hallutsineeri, status quo).
  // TOORE-VABATEKSTI FALLBACK EEMALDATUD (Tarmo 2026-12-16): extractDimsFromRaw tõi pakend/variant/folded-mõõdu
  //   proosasse (reconcile nulliks selle → aga fallback kopeeris toore uuesti → VALE mõõt). Nüüd: AINULT
  //   reconcile'itud struktuurne metadata.dimensions. Kui puudub (null=peidetud VÕI reconcile pole jooksnud) →
  //   generaator EI pane toote välismõõte proosasse (dimsProseGate jõustab). "vale mõõtu ei kuvata kunagi."
  const hasDims = p.dimensions && typeof p.dimensions === "object" && +p.dimensions.high > 0 && +p.dimensions.wide > 0 && +p.dimensions.long > 0;
  const dims = hasDims ? `  • ${JSON.stringify(p.dimensions)}` : "  (mõõte pole kinnitatud — ÄRA pane toote välismõõte kirjeldusse)";
  return `TOORE TITLE (VEVOR):\n${p.title}\n
MÜÜGIPUNKTID (allikas, puhas proosa):\n${sp}\n
SPETSIFIKATSIOONID (allikas — numbrid+ühikud):\n${specs}\n
MÕÕTMED (allikast — kopeeri TÄPSELT, ära leiuta ega üldista):\n${dims}\n
TOOTE-TÜÜP: ${p.vptype || p.vevor_product_type || ""}\n${avoidNote ? `\n⚠️ EELMINE KATSE KUKKUS. ${avoidNote}\n` : ""}
Tee puhas EN master-title + kirjeldus. Kõik faktid ja numbrid AINULT ülaltoodud allikast. Ära teisenda ühikuid.`;
}

export const JUDGE_SYS = `Sa oled range faktikontrollija e-poe sisule. Antakse ALLIKAS (tarnija toore toote-andmed) ja PUHASTATUD master-tekst. Leia PUHASTATUD tekstis IGA konkreetne faktiväide, mida ALLIKAS EI TOETA.
Konkreetne väide = komponent/osa, komplekti kuuluv ese, funktsioon/režiim, materjal, sertifikaat, ühilduvus, nimetatud omadus/võimekus.
TOETATUD = allikas ütleb seda VÕI vihjab üheselt; ümbersõnastus/sünonüüm on toetatud; üldine turundus-omadussõna (vastupidav, kvaliteetne) EI ole väide.
🌐 SPETSID võivad olla EESTIKEELSETE siltidega (nt "keevituskadu" = fusion loss, "võimsus" = power, "kaal" = weight). Kui PUHASTATUD väite väärtus+ühik vastab mõnele allika-spetsi väärtusele, on see TOETATUD — sildi keel EI loe. Ära märgi toetamatuks väidet, mille number+ühik on allika spetsides olemas.
📐 MÕÕDUD: allika mõõdud (high/long/wide + ühik) kokku pandud kujule "A x B x C ühik" on TOETATUD, kui kõik kolm väärtust on allikas samade numbritega. Ära märgi seda leiutamiseks.
🔑 PER-VARIANT ÜLDISTUS (loe rikkumiseks): kui puhas tekst ütleb "each/all/every/per <ese>" KOOS konkreetse mõõdu/kaaluga, aga allikas annab erinevatele variantidele ERINEVAD väärtused (nt kettad 210 vs 214 vs 213 mm), siis on see TOETAMATA väide — üks variandi arv on vale-üldistatud kõigile. Lisa see "unsupported" loendisse (why = millised allika-väärtused erinevad).
Tagasta AINULT JSON: {"ok":true|false,"unsupported":[{"claim":"<väide>","field":"title|description","why":"<miks allikas ei toeta>"}]}`;

export function judgeUser(p, clean, orphans) {
  return `ALLIKAS:\nTITLE: ${p.title}\nMÜÜGIPUNKTID: ${(Array.isArray(p.selling_points) ? p.selling_points.join(" | ") : "")}\nSPETSID: ${specsLines(p.specs).join(" | ")}\nKIRJELDUS(raw): ${(p.description || "").slice(0, 500)}\n\nPUHASTATUD TITLE: ${clean.title_en_clean}\nPUHASTATUD DESCRIPTION: ${clean.description_en_clean}\n\nVIHJE (sõnad, mida allikas-tekstis sõnasõnalt polnud — kontrolli kas need on leiutatud väited või lihtsalt sünonüümid): ${(orphans || []).slice(0, 30).join(", ") || "(pole)"}\nLoetle toetamata konkreetsed väited.`;
}

// ─────────────────────────── PARSE ───────────────────────────
// TOOL-MARKUP leke (Tarmo 2026-11-21 Samm 4.3 juurpõhjus): sunnitud tool_use korral lisab mudel JUHUTI
//   valikulise `data_quality`-parameetri SULU-MARKUP'i otse description_en_clean STRINGI lõppu, nt
//   "...40-120 PSI).</description_en_clean>\n<parameter name=\"data_quality\">[]". See on parse-artefakt (MITTE
//   mudeli sisu): tegelik tekst ENNE lekke-markerit on terviklik. Lõika stringi esimesest tool-markerist →
//   taastab soovitud väljundi (muidu vallandab HTML-värava + paisutab pikkust = vale skip). DB vana-tee
//   base'id (1756) seda EI sisalda → ohutu lisand.
const TOOL_MARKUP_RE = /\s*<\/?(?:title_en_clean|description_en_clean|data_quality|parameter|invoke|function_calls|antml:[a-z_]+)\b[^>]*>[\s\S]*$/i;
export function stripToolMarkup(s) {
  return typeof s === "string" ? s.replace(TOOL_MARKUP_RE, "") : s;
}
// Üks normaliseerija: valideeri + trimmi (jagatud teksti-parse ja tool-use parse vahel).
export function normalizeClean(o) {
  if (!o || typeof o.title_en_clean !== "string" || typeof o.description_en_clean !== "string")
    throw new Error("title_en_clean/description_en_clean puudub");
  const dq = Array.isArray(o.data_quality)
    ? o.data_quality.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim())
    : [];
  return {
    title_en_clean: stripToolMarkup(o.title_en_clean).trim(),
    description_en_clean: stripToolMarkup(o.description_en_clean).trim(),
    data_quality: dq,
  };
}
export function parseCleanJson(raw) {
  const t = (raw || "").replace(/```(?:json)?/gi, "").trim();
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) throw new Error(`JSON puudub: ${t.slice(0, 120)}`);
  return normalizeClean(JSON.parse(m[0]));
}
// KAHE-TEE: batch-GEN tagastab tool_use ploki (struktureeritud) → võta input otse; inline-GEN tagastab
//   teksti-JSON-i → parse. message = Anthropic Messages API vastus (content-massiiv).
export function cleanFromMessage(message) {
  const blocks = message?.content || [];
  const tu = blocks.find((b) => b.type === "tool_use" && b.name === CLEAN_TOOL.name);
  if (tu && tu.input) return normalizeClean(tu.input);
  const text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("\n");
  return parseCleanJson(text);
}
export function parseJudgeJson(raw) {
  const t = (raw || "").replace(/```(?:json)?/gi, "").trim();
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) throw new Error(`kohtuniku JSON puudub: ${t.slice(0, 120)}`);
  return JSON.parse(m[0]);
}

// ─────────── VÄRAV 7 — DIMENSIOONI-PROOSA (Tarmo 2026-12-16): proosa mõõt = AINULT struktuurne reconcile'itud ───────────
// JUURPÕHJUS: 32/35 GEN-defekti = proosa esitas pakend/karbi/komponent-mõõdu toote välismõõduna (toorest title/
//   müügipunktist), kuigi accuracyGate PASS (number esines toores allikas → olemasolu ≠ õige mõõt). Nüüd: iga
//   proosa-kolmik "A x B x C ühik" PEAB vastama struktuursele reconcile'itud metadata.dimensions'ile (mm-norm,
//   ±max(2mm,2%)). dims null/puudub → ükski proosa-kolmik pole lubatud (peida vale mõõt). FAIL-CLOSED → regen/skip.
const TRIPLE_RE = /(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*[x×*]\s*(\d+(?:[.,]\d+)?)\s*(mm|cm|m|inch(?:es)?|in|")/gi;
function toMmVal(n, unit) {
  const v = parseFloat(String(n).replace(",", "."));
  const u = String(unit).toLowerCase();
  if (u === "mm") return v;
  if (u === "cm") return v * 10;
  if (u === "m") return v * 1000;
  return v * 25.4; // inch / in / "
}
function structDimsMm(p) {
  const d = p && p.dimensions;
  if (!d || typeof d !== "object") return null;
  const hi = +d.high, wi = +d.wide, lo = +d.long;
  if (!(hi > 0 && wi > 0 && lo > 0)) return null;
  const u = (typeof d.unit === "string" && d.unit.trim()) ? d.unit.trim() : "cm";
  return [toMmVal(hi, u), toMmVal(wi, u), toMmVal(lo, u)].sort((x, y) => x - y);
}
function tripMatch(a, b) { return a.every((v, i) => Math.abs(v - b[i]) <= Math.max(2, 0.02 * Math.max(v, b[i]))); }
export function dimsProseGate(clean, p) {
  const txt = degNorm((clean.title_en_clean || "") + " \n " + (clean.description_en_clean || ""));
  const struct = structDimsMm(p);
  const offenders = []; const seen = new Set();
  let m; TRIPLE_RE.lastIndex = 0;
  while ((m = TRIPLE_RE.exec(txt))) {
    const tri = [toMmVal(m[1], m[4]), toMmVal(m[2], m[4]), toMmVal(m[3], m[4])].sort((x, y) => x - y);
    const key = tri.map((v) => Math.round(v)).join("x");
    if (seen.has(key)) continue; seen.add(key);
    if (!struct) offenders.push(`PROOSA-MÕÕT «${m[1]}×${m[2]}×${m[3]} ${m[4]}»: toote välismõõt pole kinnitatud (reconcile=null/puudub) → EEMALDA toote mõõt kirjeldusest`);
    else if (!tripMatch(tri, struct)) offenders.push(`PROOSA-MÕÕT «${m[1]}×${m[2]}×${m[3]} ${m[4]}» ei vasta kinnitatud toote välismõõdule → kasuta AINULT struktuurset mõõtu või jäta mõõt välja`);
  }
  return { pass: offenders.length === 0, offenders };
}

// ─────────── VÄRAV 8 — TEMPERATUURI-VÄIDE (Tarmo 2026-12-16): proosa temp ei ÜLETA specs max temp ───────────
// JUURPÕHJUS: proosa "0-250°C / 0-482°F" vs specs "max 232°C" (toore title oli 250 → LLM kopeeris; specs=autoriteet).
//   accuracyGate PASS (250 esines title'is); srcConflictGate jättis VAHEMIKU vahele (ainult üksik-väärtus).
//   Nüüd: normaliseeri KÕIK temp °C-sse (°F→°C), võrdle specs-max vs proosa-max; proosa > specs*1.02+1 → fail.
//   Ainult ÜLETAMINE loeb (vahemiku-algus 0°C < max → ok). Specs ilma tempita → värav vahele (pole autoriteeti).
// (?<![\d.]) väldib vahemiku-kriipsu ("0-250°C") haaramist negatiivse märgina → muidu 250 → -250 → proseMax vale.
// Päris-negatiivne ("-18°C", kriipsu ees tühik/algus) jääb tabatuks.
const TEMP_RE = /(?<![\d.])(-?\d+(?:[.,]\d+)?)\s*°\s*([CF])/gi;
function tempsCelsius(txt) {
  const out = []; let m; TEMP_RE.lastIndex = 0; const s = degNorm(txt);
  while ((m = TEMP_RE.exec(s))) { let v = parseFloat(m[1].replace(",", ".")); if (m[2].toUpperCase() === "F") v = (v - 32) * 5 / 9; out.push(v); }
  return out;
}
export function tempClaimGate(clean, p) {
  const specTemps = tempsCelsius(specsLines(p && p.specs).join("\n"));
  if (!specTemps.length) return { pass: true, offenders: [] };
  const specMax = Math.max(...specTemps);
  // specMax ≤ 0 = külmaklassi MIINIMUM (nt sügavkülmik −43°C), MITTE kuumus-lagi → värav ei rakendu
  // (muidu vale-positiiv: proosa ambient 15°C "ületaks" −43°C). Kontroll püüab AINULT kuumus-üleväiteid.
  if (specMax <= 0) return { pass: true, offenders: [] };
  const proseTemps = tempsCelsius((clean.title_en_clean || "") + " \n " + (clean.description_en_clean || ""));
  if (!proseTemps.length) return { pass: true, offenders: [] };
  const proseMax = Math.max(...proseTemps);
  if (proseMax > specMax * 1.02 + 1)
    return { pass: false, offenders: [`TEMP-VÄIDE: proosa max ${Math.round(proseMax)}°C ületab spetsi max ${Math.round(specMax)}°C → kasuta AINULT spetsi temp-väärtust, ära kopeeri title/kirjelduse suuremat arvu`] };
  return { pass: true, offenders: [] };
}

// ─────────────────────────── DETERMINISTLIKUD VÄRAVAD (üks koht) ───────────────────────────
/** Jooksuta KÕIK deterministlikud väravad (1-6 + dims-proosa + temp-väide) + lemma-orvud. Tagastab {detOff, detail, orphans}.
 *  `p` (toode) vajalik dims-proosa + temp-värava jaoks (struktuurne dims + specs); ära anna → need väravad vahele. */
export function runDetGates(clean, srcNums, srcPairs, srcText, allowExtraPairs, p) {
  const acc = accuracyGate(clean, srcNums);
  const un = unitGate(clean, srcPairs, allowExtraPairs);
  const br = brandGate(clean), ht = htmlGate(clean), ln = lengthGate(clean);
  const orphans = lemmaOrphans(clean, srcText);
  const dp = p ? dimsProseGate(clean, p) : { pass: true, offenders: [] };
  const tc = p ? tempClaimGate(clean, p) : { pass: true, offenders: [] };
  const detOff = [...acc.offenders, ...un.offenders, ...br.offenders, ...ht.offenders, ...ln.offenders, ...dp.offenders, ...tc.offenders];
  return { detOff, orphans, detail: { accuracy: acc.pass, unit: un.pass, brand: br.pass, html: ht.pass, length: ln.pass, dimsProse: dp.pass, tempClaim: tc.pass } };
}

// ─────────────────────────── INLINE orkestraator (hook / regen / väikesed jooksud) ───────────────────────────
/**
 * cleanGatedInline — puhasta ÜKS toode inline-kutsetega (max `maxAttempts` regen). Kasutab:
 *   • öine hook (delta), kui batch ei tasu ära
 *   • batch-backfilli regen-tee (parse-fail / värava-fail healing)
 *
 * callGen(system, user)   → tagastab mudeli RAW-teksti (string)
 * callJudge(system, user) → tagastab mudeli RAW-teksti (string); kui pole, kohtunik vahele (det-only)
 */
export async function cleanGatedInline(p, srcText, { callGen, callJudge, maxAttempts = 3 } = {}) {
  const srcNums = numSet(srcText);
  const srcPairs = srcUnitPairs(srcText);
  let avoid = "", clean = null, gate = null, orphans = [], judgeRes = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const raw = await callGen(CLEAN_SYS, cleanUser(p, avoid));
    clean = parseCleanJson(raw);
    const det = runDetGates(clean, srcNums, srcPairs, srcText, null, p);
    orphans = det.orphans;
    if (det.detOff.length === 0 && callJudge) {
      try { judgeRes = parseJudgeJson(await callJudge(JUDGE_SYS, judgeUser(p, clean, orphans))); }
      catch (e) { judgeRes = { ok: true, unsupported: [], _err: e.message }; }
    } else { judgeRes = det.detOff.length === 0 ? { ok: true, unsupported: [] } : null; }
    const claimOff = (judgeRes && !judgeRes.ok) ? filterJudgeClaims(judgeRes.unsupported, srcPairs).map((x) => `VÄIDE «${x.claim}» (${x.field}): ${x.why}`) : [];
    const offenders = [...det.detOff, ...claimOff];
    gate = { pass: offenders.length === 0, offenders, attempts: attempt, orphans, detail: { ...det.detail, claim: claimOff.length === 0 } };
    if (gate.pass) break;
    avoid = `Paranda KÕIK: ${offenders.join("; ")}. Kasuta AINULT allika fakte/numbreid/ühikuid; eemalda leiutatud väited; ära teisenda ühikuid.`;
  }
  const { metrized } = applyMetric(clean);
  // ÜHIKU-VASTUOLU-VÄRAV (Tarmo 2026-12-17): sama arv ERI pikkusühikuga allikas → lause välja + signaal.
  //   Title-vastuolu / tühjaks-jääv desc → clean._unitConflictSkip=true (kutsuja EI kirjuta, jätab signaaliks).
  const uc = srcUnitConflictGate(clean, srcText);
  if (uc.conflictNums.length) {
    clean.data_quality = [...(clean.data_quality || []), { code: "src_unit_conflict", nums: uc.conflictNums, dropped: uc.droppedSentences, skip: uc.skip }];
  }
  if (uc.skip) {
    clean._unitConflictSkip = true;
  } else {
    clean.title_en_clean = uc.title_en_clean;
    clean.description_en_clean = uc.description_en_clean;
  }
  clean._gate = { ...gate, metrized, unitConflictSkip: !!clean._unitConflictSkip, data_quality: clean.data_quality || [] };
  return clean;
}

/** Ehita avoid-note väravarikkujatest (batch-regen jaoks, et promptid ühtiksid inline-teega). */
export function buildAvoidNote(offenders) {
  return `Paranda KÕIK: ${offenders.join("; ")}. Kasuta AINULT allika fakte/numbreid/ühikuid; eemalda leiutatud väited; ära teisenda ühikuid.`;
}
