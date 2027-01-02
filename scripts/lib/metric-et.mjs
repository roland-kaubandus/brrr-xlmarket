#!/usr/bin/env node
/**
 * metric-et.mjs — IMPERIAAL→MEETRILINE ET-väljadele (title_et / description_et / specs).
 *
 * HARD RULE #5 SSoT: taaskasutab TÄIELIKULT scripts/lib/en-master-clean.mjs addMetric-ahelat
 *   (sama transform kui EN-masteril + ET-spetsidel). EI ole uus teisendus-loogika — ainult
 *   ET-spetsiifiline KEST: erandi-värav, inverteeritu-pööre, ET-lokaliseerimine (koma-kümnend +
 *   token-korrastus), ja samad fail-closed väravad (metricOffenders tagasiarvutus + srcConflictGate).
 *
 * Tarmo GO 2026-11-24:
 *   1. ET-kuju: meetriline ees + imperiaal sulgudes; koma-kümnend; token-korrastus (8FT→8 ft).
 *   2. 84 inverteeritut ("12\" (30 cm)") → pööra "30 cm (12\")".
 *   3. Erandid ENNE backfilli (toll Eestis standard): rehvid/veljed · telerid/ekraanid/projektorid ·
 *      toru-/keermemõõdud · jalgrattad + VELOTRENAŽÖÖRID (26"-29" rattad) · foto/etiketi-mõõdud (4x6", 5x7").
 *      Erand = SKIP (mitte teisendus). Fail-closed: kahtlus → jäta puutumata + logi.
 *   4. Skoop: title_et + description_et; specs AINULT kus meetriline puudub.
 *
 * TEISENDUS-KETT (ühe välja kohta):
 *   excProduct?  → skip (erand-kategooria/märksõna)
 *   maskProtected (foto-mõõdud) → addMetric(masked) → flipInverted → localizeEt → unmask
 *   → metricOffenders (tagasiarvutus) + srcConflictGate (allikas) → fail → skip + offenders
 */
import { addMetric, metricOffenders, srcConflictGate } from "./en-master-clean.mjs";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// ─────────────────────────── LOCALE-PROFIIL SSoT (HARD RULE #14 §2) ───────────────────────────
// Erandsõnad + kümnendmärk tulevad locale-profiilist (config/locales/<locale>.json), MITTE kõvakoodist.
// Uus keel = uus profiil-fail, 0 koodimuudatust. Host-skript loeb SSoT-i otse (repo-juur).
const METRIC_LOCALE = process.env.METRIC_ET_LOCALE || "et";
function loadLocaleProfile(locale) {
  const here = dirname(fileURLToPath(import.meta.url)); // scripts/lib
  const p = resolve(here, "..", "..", "config", "locales", `${locale}.json`);
  return JSON.parse(readFileSync(p, "utf8"));
}
const PROFILE = loadLocaleProfile(METRIC_LOCALE);
const DECIMAL = (PROFILE.number && PROFILE.number.decimal) || ",";
const THOUSANDS = (PROFILE.number && PROFILE.number.thousands) || " ";

// ─────────────────────────── ERANDID (toll Eestis standard → SKIP) ───────────────────────────
// Kategooria-nime JA pealkirja/kirjelduse märksõna (velotrenažöör ei ole alati puhtas kategoorias).
// TÜVED (eesti käänded) — ainult juhtiv \b, EI lõpu-\b (muidu "keermega"/"rehvid"/"ekraaniga" jääks püüdmata).
// Sõnad tulevad profiilist (unitExceptionWords) — regex ehitatakse samast sõnaloendist (juhtiv \b, /i).
const EXC_KEYWORD = Object.entries(PROFILE.unitExceptionWords || {}).map(
  ([name, words]) => [name, new RegExp("\\b(" + words.join("|") + ")", "i")]
);
/** Kas toode on erand (toll = standard-spetsifikatsioon) → kogu toode SKIP. Vaatab kat-nimed + title + desc. */
export function excProduct({ title_et = "", description_et = "", cats = [] } = {}) {
  const hay = [(cats || []).join(" "), title_et, description_et].join("  ");
  for (const [name, re] of EXC_KEYWORD) if (re.test(hay)) return name;
  return null;
}

// ─────────── FOTO-/ETIKETI-STANDARDMÕÕDUD (token-tase, fail-closed → jäta puutumata) ───────────
// Standard foto-print tollides. addMetric teisendaks x-grupi (nt "4x6\"" → "10,2 x 15,2 cm") — EI soovi.
// Mask → placeholder (DIGIT-VABA, et localize/addMetric ei puutuks) → unmask lõpus (ORIGINAAL säilib täpselt).
const PHOTO_PAIRS = new Set([
  "4x6", "5x7", "6x8", "6x9", "8x10", "8x12", "8.5x11", "85x11",
  "10x12", "11x14", "12x16", "12x18", "13x18", "16x20", "16x24", "18x24", "20x24", "20x30", "24x36",
]);
const PHOTO_RE = /(\d{1,2}(?:[.,]\d)?)\s*[x×]\s*(\d{1,2}(?:[.,]\d)?)\s*(?:inches|inch|in|["″])/gi;
// "N-in-N" / "N-in-1" = MULTIFUNKTSIOONI toote-tüüp (5-in-1, 2-in-1), MITTE mõõt. addMetric teisendaks
// "5 in" → 12,7 cm (vale). Mask → placeholder → originaal säilib. Katab side-/tühik-variandid.
const INN_RE = /\b\d{1,3}\s*-?\s*in\s*-?\s*\d{1,3}\b/gi;
// placeholder: Private-Use algus + [a-j]-kodeeritud indeks + lõpp. Ei sisalda numbreid ega punkte.
const PH_A = "", PH_Z = "";
const encIdx = (i) => String(i).replace(/\d/g, (d) => "abcdefghij"[+d]);
function maskProtected(text) {
  const masks = [];
  let out = String(text).replace(PHOTO_RE, (full, a, b) => {
    const key = `${a.replace(",", ".")}x${b.replace(",", ".")}`.toLowerCase();
    const keyNoDot = key.replace(".", "");
    if (!PHOTO_PAIRS.has(key) && !PHOTO_PAIRS.has(keyNoDot)) return full; // pole standard-fotomõõt → luba teisendus
    const ph = `${PH_A}${encIdx(masks.length)}${PH_Z}`;
    masks.push(full);
    return ph;
  });
  // N-in-N toote-tüüp (peale foto — eraldi muster, ei kattu x-mõõduga)
  out = out.replace(INN_RE, (full) => {
    const ph = `${PH_A}${encIdx(masks.length)}${PH_Z}`;
    masks.push(full);
    return ph;
  });
  return { out, masks };
}
function unmask(text, masks) {
  let out = String(text);
  for (let i = 0; i < masks.length; i++) {
    const ph = `${PH_A}${encIdx(i)}${PH_Z}`;
    out = out.split(ph).join(masks[i]);
  }
  return out;
}

// ─────────────────────────── INVERTEERITU PÖÖRE: "imp (meetr)" → "meetr (imp)" ───────────────────────────
// addMetric JÄTAB need muutmata (meetriline on juba sulus). PUHAS ümberjärjestus — EI arvuta uut numbrit
// (mõlemad väärtused olid juba allikas). Hilisem metricOffenders valideerib tagasiarvutusega.
const _IMP_U = `inches|inch|feet|foot|ft|in|lbs|lb|pounds|pound|gallons|gallon|gal|["″]|°\\s?F`;
const _MET_U = `mm|cm²|cm³|cm|m²|m³|m|kg|g|mL|ml|L|°C`;
const _GRP = `\\d+(?:[.,]\\d+)?(?:\\s*[x×]\\s*\\d+(?:[.,]\\d+)?)*`;
// Imperiaal-JADA inverteeritud mõõdu puhul (meetriline sulg katab KÕIKI imperiaal-numbreid). Kaks kuju:
//   (A) ühik IGAL numbril:    `8" x 8"`, `2"x72"`, `22 in`  → _IMP_TOK (×-kordus)
//   (B) JAGATUD lõpp-ühik:    `18 x 25"`, `18 x 34 ft`      → _GRP + üks lõpp-ühik
// (A) PEAB olema enne (B)-d, muidu _GRP haaraks `8` ja jätaks `x 8"` ripakile.
const _IMP_TOK = `\\d+(?:[.,]\\d+)?\\s*(?:${_IMP_U})`;
const _IMP_SEQ = `(?:${_IMP_TOK}(?:\\s*[x×]\\s*${_IMP_TOK})+|${_GRP}\\s*(?:${_IMP_U}))`;
const FLIP_RE = new RegExp(
  `(?<![\\w"”″.,])(${_IMP_SEQ})\\s*\\(\\s*(${_GRP})\\s*(${_MET_U})\\s*\\)`,
  "gi",
);
const _numCount = (s) => (String(s).match(/\d[\d.,]*/g) || []).length;
export function flipInverted(text) {
  return String(text).replace(FLIP_RE, (full, impSeq, metNum, metUnit) => {
    // FAIL-CLOSED: pööra AINULT kui meetrilisel ja imperiaalil on SAMA arv numbreid.
    // Ebavõrdne (nt allikas "10x7 ft (3080x1850x1970 mm)" = 2 vs 3) = allika-ebakõla → ÄRA pööra,
    // jäta inverteerituks (meetriline on juba olemas, loetav) — ei kinnita moondunud ümberjärjestust.
    if (_numCount(impSeq) !== _numCount(metNum)) return full;
    // Imperiaal-jada jääb VERBATIM (sama arv+ühik+paigutus), ainult järjekord pöördub: meetriline ette.
    return `${metNum} ${metUnit} (${impSeq.trim()})`;
  });
}

// ─────────────────────────── ET-LOKALISEERIMINE (koma-kümnend + token-korrastus) ───────────────────────────
// addMetric annab punkt-kümnendi ("2.44 m", "64.8 cm (25.5\")"); ET-lokaal + olemasolevad spetsid = KOMA.
// Koma ainult DIGIT.DIGIT (kümnend) — mudeli-numbrid ilma kümnendita ei muutu. Placeholderid digit-vabad → ohutud.
// Token: "8FT"/"18IN" → "8 ft"/"18 in" (väiketäht + tühik). "2 IN 1" (turundus) EI puudutata (lookahead \d).
const UNIT_FIX = /(\d)\s*(FT|FEET|FOOT|INCHES|INCH|IN|LBS|LB|POUNDS|POUND|GALLONS|GALLON|GAL)\b(?![-\s]?\d)/gi;
// Imperiaal-VAHEMIK: kaks arvu sidekriipsuga, kus mõõt-grupp kannab imperiaal-ühikut (vahetult VÕI "x N" järel).
const RANGE_IMP = /\d[\d.,]*\s*[-–]\s*\d[\d.,]*(?:\s*[x×]\s*\d[\d.,]*)*\s*(?:["″]|\b(?:in|inch|inches|ft|feet|foot|lbs?|pounds?|gal|gallons?)\b)/i;
// paren-sügavus positsioonil (tuhandete-pass peab, nagu kümnend-pass, jätma sulu-sisu puutumata).
function _depthAt(s, idx) { let d = 0; for (let i = 0; i < idx; i++) { const c = s[i]; if (c === "(") d++; else if (c === ")") d = Math.max(0, d - 1); } return d; }
// Kas tekstis on DEPTH-0 punkt-kümnend (nt "9.525 mm", "4.3\"") → tekst on EN-konventsioonis (värske tõlge:
// punkt=kümnend, koma=tuhanded). Juba-lokaliseeritud ET-tekstis (uus jooks) depth-0 punkti POLE (kõik koma)
// → koma on seal KÜMNEND → üksik koma-grupp EI tohi tuhandeks minna (fail-closed, väldib "9,525 mm" rikke).
function _hasEnDecimal(s) {
  let d = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "(") d++;
    else if (c === ")") d = Math.max(0, d - 1);
    else if (c === "." && d === 0 && /\d/.test(s[i - 1] || "") && /\d/.test(s[i + 1] || "")) return true;
  }
  return false;
}
const _IMP_AFTER = /^\s*(?:lbs?|pounds?|ft|feet|foot|gal|gallons?|in\b|inch|inches|["″])/i;
export function localizeEt(text) {
  let out = String(text);
  // TUHANDETE-ERALDAJA (Tarmo 2026-12-15 ②, HARD RULE #14): allika EN-tuhanded (koma + ranged 3-numbri grupid,
  //   väärtuse kontekst) → profiili thousands (ET " ") ENNE kümnend-passi. "tuvasta ENNE lokaliseerimist".
  //   ÜHESELT tuhanded (teisenda ka lokaliseeritud teksti uuel jooksul — IDEMPOTENTNE, ei riku kümnendit):
  //     (a) ≥2 koma-gruppi ("1,234,567") — kümnendil ei saa olla 2 koma;
  //     (b) järgneb punkt-kümnend ("3,787.5") — koma on tuhanded, punkt on kümnend;
  //     (c) järgneb IMPERIAAL-ühik ("13,200 LBS") — meetrilise kümnendi järel on meetriline ühik, mitte imperiaal.
  //   TINGLIKULT tuhanded (AINULT EN-konventsioonis = depth-0 punkt-kümnend olemas → värske tõlge):
  //     (d) üksik koma-grupp + meetriline/muu ühik ("23,723 kg") — värskel EN-sisendil koma=tuhanded üheselt;
  //         lokaliseeritud uuel jooksul (punkti pole) → FAIL-CLOSED, jäta (koma võib olla kümnend).
  //   Juhtiv MITTENULL + (?!\d) järel → "0,035\"" (kümnend) ja "1,2345" (ebavalid grupp) EI haara. Sulu-sisu
  //   PUUTUMATA (verbatim allikas). "," ja profiili-tühik mõlemad 1 märk → offset ei nihku.
  if (THOUSANDS !== ",") {
    const enConv = _hasEnDecimal(out);
    out = out.replace(/(?<![\d.,])[1-9]\d{0,2}(?:,\d{3})+(?!\d)/g, (m, off) => {
      if (_depthAt(out, off) !== 0) return m;                                   // sulus = allikas
      const multiGroup = /,\d{3},/.test(m);                                     // (a)
      const rest = out.slice(off + m.length);
      const dotFollows = /^\.\d/.test(rest);                                    // (b)
      const impFollows = _IMP_AFTER.test(rest);                                 // (c)
      if (multiGroup || dotFollows || impFollows || enConv) return m.replace(/,/g, THOUSANDS);
      return m;                                                                 // (d) fail-closed
    });
  }
  // kümnend-punkt → koma AINULT väljaspool sulgu. Imperiaal on sulus (meetriline (imperiaal)) ja
  // peab jääma ALLIKA-kujule (nt "(2.5\")" MITTE "(2,5\")") — see on verbatim allika-viide, mille
  // srcConflictGate/metricOffenders tagasi arvutab. Ainult meetriline EES saab ET-koma.
  let depth = 0, res = "";
  for (let i = 0; i < out.length; i++) {
    const c = out[i];
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    if (c === "." && depth === 0 && /\d/.test(out[i - 1] || "") && /\d/.test(out[i + 1] || "")) { res += DECIMAL; continue; }
    res += c;
  }
  out = res;
  out = out.replace(UNIT_FIX, (m, n, u) => `${n} ${u.toLowerCase()}`); // 8FT → 8 ft
  return out;
}

// ─────────── PROFIILI-PÕHINE ÜHIKU-TEISENDUS (PSI→bar · HP→kW · GPM→l/min) — HARD RULE #14 ───────────
// Tegurid + siht-/originaal-nimed tulevad AINULT profiilist (unitConvert). ET ja RU erinevad AINULT
// profiili poolest (ET bar/kW/l/min + orig PSI/hp/GPM; RU бар/кВт/л/мин + orig PSI/л.с./GPM) — 0 koodimuudatust.
// Kuju: "<meetriline> <siht> (<orig-arv> <orig-ühik>)" — meetriline EES, originaal sulgudes VERBATIM allikast.
// Erineb addMetric-ist: (a) addMetric ei tunne PSI/HP/GPM-i; (b) RU vajab HP-originaali sulus "л.с." kujul,
//   mida cyrillicUnits (ainult depth-0) ega addMetric (keele-agnostiline) ei oska. _METU/_IMP väravad EI
//   sisalda bar/kW/л → tagasiarvutus-gate ei anna vale-positiivi (kontrollitud). Idempotentne: orig jääb
//   sulgu (depth>0) → kordus-jooks ei haara; "bar"/"kW" pole convert-võti → ei teisendu uuesti.
// Ümardus MAGNITUUDI-põhine (väldib vale-täpsust 189,6 → 190): ≥100 → täisarv · ≥1 → 1 koht · <1 → 2 kohta.
const UNIT_CONVERT = PROFILE.unitConvert || {};
const _UC_KEYS = Object.keys(UNIT_CONVERT).sort((a, b) => b.length - a.length); // horsepower enne hp
const _UC_RE = _UC_KEYS.length
  ? new RegExp(
      `(?<![\\w.,])(-?\\d+(?:[.,]\\d+)?)\\s*(${_UC_KEYS.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`,
      "gi",
    )
  : null;
const _KW_RE = /(\d)\s*kw(h?)\b/gi;                 // "4 KW"/"4 kw" → "4 kW" (+ kWh); RU: cyrillicUnits → кВт
const _RANGE_BEFORE = /\d\s*[-–—~]\s*$/;            // "2000-" enne → vahemiku ots, fail-closed
const _RANGE_AFTER = /^\s*[-–—~]\s*\d/;             // "-4000" järel → vahemiku algus, fail-closed
function _sensibleMetric(v) {
  const a = Math.abs(v);
  if (a >= 100) return Math.round(v);               // 189,6 → 190
  if (a >= 1) return Math.round(v * 10) / 10;        // 2,237 → 2,2
  return Math.round(v * 100) / 100;                  // 0,689 → 0,69
}
function _replaceDepth0(s, re, fn) {
  return s.replace(re, (...args) => {
    const off = args[args.length - 2];
    if (_depthAt(s, off) > 0) return args[0];        // sulus = allikas verbatim → ära puutu
    return fn(...args);
  });
}
export function convertUnits(text) {
  let s = String(text);
  // KW-casing (depth-0): mudeli/allika vale-kapitalisatsioon "4 KW" → "4 kW".
  s = _replaceDepth0(s, _KW_RE, (m, n, h) => `${n} kW${h ? "h" : ""}`);
  if (!_UC_RE) return s;
  s = _replaceDepth0(s, _UC_RE, (full, num, unit, off, str) => {
    const spec = UNIT_CONVERT[unit.toLowerCase()];
    if (!spec) return full;
    const before = str.slice(Math.max(0, off - 16), off);
    const after = str.slice(off + full.length);
    if (_RANGE_BEFORE.test(before) || _RANGE_AFTER.test(after)) return full; // vahemik → jäta imperiaaliks
    const v = parseFloat(num.replace(",", "."));
    if (!isFinite(v)) return full;
    const met = _sensibleMetric(v * spec.factor);
    // meetriline PUNKT-kümnendiga (localizeEt teeb depth-0 koma); originaal-arv VERBATIM allikast
    return `${String(met)} ${spec.to} (${num} ${spec.orig})`;
  });
  return s;
}

// ─────────────── FAAS 5: PEALKIRJA-ÜMARDUS + IMPERIAAL-STRIP (title_et-ONLY) ───────────────
// Tarmo TASK 4: pealkirjas ümar arv + imperiaal-sulg VÄLJA. TÄPNE+imperiaal jääb SPETSIDESSE
// (specid/kirjeldus puutumata) → EN-master jagatud roundMet PUUTUMATA (ümardus ainult kuva-pealkirjas).
//   1) ümardus-delta on kirurgiline: cm on juba õige (roundMet ≥100→täisarv, <100→1 koht);
//      AINUS muutus = m ∈ [1,10) → 1 koht (nt "2,44 m"→"2,4 m"). Fail-closed: klass ei muutu (jääb ≥1 m).
//   2) imperiaal-sulg (nt "(8 ft)", "(18\")", "(8\" x 8\")") eemaldatakse pealkirjast.
//   Kümnendmärk = DECIMAL (profiilist). Rakendub ka JUBA-teisendatud pealkirjale ("2,44 m (8 ft)").
const _IMP_PAREN_INNER = /["″]|\b(?:ft|feet|foot|in|inch|inches|lbs?|pounds?|gal|gallons?)\b|°F/i;
const _MET_PAREN_INNER = /\b(?:mm|cm|m|kg|g|ml|L|W|kW|V|A|°C)\b|m²|m³/i;
export function roundStripTitle(t) {
  let s = String(t);
  const decEsc = DECIMAL.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // 1) ümardus: m ∈ [1,10) → MAX 1 koht. "m" PEAB olema eraldiseisev ühik (mitte sõna algus nagu
  //    "mündisahtel"/"mängu" — eesti ä/ü/õ pole \w → vale \b). Lookahead: m järel pole tähte/²/³.
  const mRe = new RegExp(`(\\d[\\d${decEsc}]*)\\s*m(?![\\p{L}²³])`, "gu");
  s = s.replace(mRe, (full, num) => {
    const v = parseFloat(num.replace(DECIMAL, "."));
    if (!isFinite(v) || v < 1 || v >= 10) return full;      // ainult [1,10)
    const r = Math.round(v * 10) / 10;
    if (r < 1) return full;                                 // fail-closed: klass peab jääma ≥1 m
    // ei lisa ,0 täisarvule (6 m → 6 m, MITTE 6,0 m); vähenda ainult liigsed kümnendkohad
    const str = (Number.isInteger(r) ? String(r) : r.toFixed(1)).replace(".", DECIMAL);
    return full.replace(num, str);
  });
  // 2) imperiaal-sulg VÄLJA: ( ... ) mis sisaldab imperiaali JA MITTE meetrilist
  s = s.replace(/\s*\(([^()]*)\)/g, (full, inner) =>
    _IMP_PAREN_INNER.test(inner) && !_MET_PAREN_INNER.test(inner) ? "" : full
  );
  return s.replace(/\s{2,}/g, " ").replace(/\s+([,.;:])/g, "$1").trim();
}

// ─────────────────────────── TÄIS-TRANSFORM ühe välja kohta ───────────────────────────
/**
 * transformField(text, {source, isException}) → { out, changed, skip, reason, offenders }
 *   source = allikas-korpus (specid .d + orig title_et/desc_et) srcConflictGate jaoks.
 *   isException = kui toode on juba erand-tasandil märgitud → skip ilma teisenduseta.
 */
export function transformField(text, { source = "", isException = null, roundTitle = false } = {}) {
  const orig = String(text ?? "");
  if (!orig.trim()) return { out: orig, changed: false, skip: false, reason: "tühi", offenders: [] };
  if (isException) return { out: orig, changed: false, skip: true, reason: `erand:${isException}`, offenders: [] };

  // FAIL-CLOSED: imperiaal-VAHEMIK (nt "72-82 x 2 in", "2-6 ft", "96\"x97-103\"") → addMetric laiendaks
  // vahemiku valeks x-mõõtmeks (183 x 208 cm = justkui 2 mõõdet). Jäta väli puutumata + logi.
  if (RANGE_IMP.test(orig)) return { out: orig, changed: false, skip: true, reason: "vahemik", offenders: ["imperiaal-vahemik (semantika)"] };

  // FAIL-CLOSED: jala-prim "10'" (ÜKSIK feet-sümbol) — addMetric EI tunne '-i → osaline teisendus
  // (ebaühtlane mõõt-string, nt "10' x 83,8 cm"). Mitmetähenduslik (jalg/minut/apostroof) → jäta puutumata.
  // NB: KAKS apostroofi "16''" = TOLLI-märk (mitte jalg) → EI skipi siin; addMetric jätab no-op'iks (ohutu).
  if (/\d\s*(?:'(?!')|′)/.test(orig)) return { out: orig, changed: false, skip: true, reason: "jala-prim", offenders: ["jala-prim ' (teisendamata ühik)"] };

  // FAIL-CLOSED: per-aja/rate-ühik ("50 ft/min", "2\"/min", "lb/ft") — addMetric lisab sulu imperiaal-ühiku
  // JÄREL ja lõikab "/min" sulust välja ("15,2 m (50 ft)/min" ⟵ vigane; peaks "15,2 m/min (50 ft/min)").
  // Rate-ühikud harvad + riskantsed auto-teisendada → jäta väli puutumata + logi. (imp-ühik + "/" + täht)
  if (/(?:["″]|\b(?:ft|feet|foot|in|inch|inches|lbs?|pounds?|gal|gallons?))\s*\/\s*[a-z]/i.test(orig)) {
    return { out: orig, changed: false, skip: true, reason: "rate-ühik", offenders: ["per-aja/rate-ühik (imp/X — mangel)"] };
  }

  const { out: masked, masks } = maskProtected(orig);
  // Tühik-tuhandeeraldaja ("15 000 lbs") → addMetric loeks "000 lbs" eraldi (0 kg). Normaliseeri "15000".
  const normed = masked.replace(/\b\d{1,3}(?:\s\d{3})+\b/g, (m) => m.replace(/\s/g, ""));
  const conv = convertUnits(flipInverted(addMetric(normed, new Set()))); // addMetric + pööre + PSI/HP/GPM/KW
  // SKOOP-VÄRAV: lokaliseeri AINULT kui tegelik imperiaal-teisendus/pööre toimus.
  // Muidu pelk-meetriline väli (nt "30.5 cm", imperiaali POLE) muutuks ainult koma pärast —
  // see on GO-skoobist (imperiaal→meetriline) VÄLJAS. Dot→koma mass-fix = eraldi otsus.
  if (conv === normed) {
    // Pole uut imperiaal-teisendust. AGA juba-teisendatud pealkiri ("2,44 m (8 ft)") vajab
    // Faas 5 ümardust + imperiaal-strippi (varasem backfill-värav kehtis juba täpsel kujul).
    if (roundTitle) {
      const rt = roundStripTitle(orig);
      if (rt && rt !== orig) return { out: rt, changed: true, skip: false, reason: "round-strip", offenders: [] };
    }
    return { out: orig, changed: false, skip: false, reason: "no-op", offenders: [] };
  }

  let t = localizeEt(conv);         // koma-kümnend + token-korrastus (kogu väljal → järjepidevus)
  t = unmask(t, masks);             // foto-mõõdud tagasi (ORIGINAAL täpselt)

  if (t === orig) return { out: orig, changed: false, skip: false, reason: "no-op", offenders: [] };

  // ── FAIL-CLOSED väravad lõppväljundil ──
  const clean = { title_en_clean: t, description_en_clean: "" };
  const off = [
    ...metricOffenders(t),                                   // tagasiarvutus + kordus/topelt-sulg
    ...srcConflictGate(clean, source).offenders,             // arvutatud meetriline vs allika-spets
  ];
  if (off.length) return { out: orig, changed: false, skip: true, reason: "värav", offenders: off.slice(0, 6) };

  // FAAS 5 (title-only): pärast väravat — ümardus + imperiaal-strip. Gate kontrollis TÄPSET kuju
  // (tagasiarvutus imperiaalist); pealkiri KUVAB ümara + strippiga. Specid/kirjeldus jäävad täpseks.
  if (roundTitle) {
    const rt = roundStripTitle(t);
    if (rt && rt !== t) t = rt;
  }
  if (t === orig) return { out: orig, changed: false, skip: false, reason: "no-op", offenders: [] };

  return { out: t, changed: true, skip: false, reason: "ok", offenders: [] };
}

// ─────────────────────────── SPETSID: AINULT kus meetriline PUUDUB ───────────────────────────
// specs = { key: { d: "<kuva-str>", v: <arv> } | <str> }. Tarmo #4: puutu AINULT entry'd, mille .d-s on
// imperiaal AGA MITTE meetrilist (= imperiaal-ainult). Enamik specse on juba "meetriline (imperiaal)" → SKIP.
const _HAS_METRIC = new RegExp(`\\d[\\d.,]*\\s*(?:${_MET_U})\\b`, "i");
const _HAS_IMPERIAL = new RegExp(`\\d[\\d.,]*\\s*(?:${_IMP_U})`, "i");
export function transformSpecs(specs, { source = "", isException = null } = {}) {
  if (!specs || typeof specs !== "object" || Array.isArray(specs)) return { specs, changed: false, touched: [], skipped: [] };
  const out = Array.isArray(specs) ? [...specs] : { ...specs };
  const touched = [], skipped = [];
  let changed = false;
  for (const [k, v] of Object.entries(specs)) {
    const d = (v && typeof v === "object") ? v.d : v;
    if (typeof d !== "string" || !d) continue;
    if (!_HAS_IMPERIAL.test(d)) continue;                    // pole imperiaali → jäta
    if (_HAS_METRIC.test(d)) continue;                       // meetriline JUBA olemas → Tarmo #4 SKIP
    const r = transformField(d, { source, isException });
    if (r.skip) { skipped.push({ key: k, reason: r.reason, offenders: r.offenders }); continue; }
    if (!r.changed) continue;
    if (v && typeof v === "object") out[k] = { ...v, d: r.out }; // .v (arv) säilib
    else out[k] = r.out;
    touched.push({ key: k, before: d, after: r.out });
    changed = true;
  }
  return { specs: out, changed, touched, skipped };
}

// ─────────────────────────── allikas-korpus (ET): specid .d + orig tekstid ───────────────────────────
export function etSource({ title_et = "", description_et = "", specs = null } = {}) {
  const parts = [title_et, description_et];
  if (specs && typeof specs === "object") {
    for (const v of Object.values(specs)) {
      if (v == null) continue;
      if (typeof v === "object") { if (v.d) parts.push(String(v.d)); }
      else parts.push(String(v));
    }
  }
  return parts.filter(Boolean).join("  ·  ");
}

// ─────────────────────────── ENESETEST (node scripts/lib/metric-et.mjs --selftest) ───────────────────────────
if (process.argv[1] && process.argv[1].endsWith("metric-et.mjs") && process.argv.includes("--selftest")) {
  const T = [
    // [sisend, oodatav väljund-FRAGMENT (sisaldub), pööre?]
    ["Spandeksist laudlinad 8FT ristkülikulauale", "2,44 m (8 ft)"],
    ["Survepesu pindapuhastaja 18\" 4000 PSI", "45,7 cm (18\")"],
    ["Puitküttega õuepizzaahi 12\", kuni 500°C", "30,5 cm (12\")"],
    ["Raske koormusega sahtliliugurid 22\", 226,8 kg", "55,9 cm (22\")"],
    ["Mini metallitreipink 7x14\" 550W", "17,8 x 35,6 cm (7x14\")"],
    ["Labori tõstuklaud 8\" x 8\", alumiinium", "20,3 x 20,3 cm (8\" x 8\")"],
    ["Külmlamineerimismasin, fooliumi laius 25.5\"", "64,8 cm (25.5\")"], // imperiaal sulus = allika-kuju (punkt)
    ["Terasest riiulikandurid 8x9x2.5\"", "(8x9x2.5\")"],                 // koma AINULT meetrilisel, imp punktiga
    ["Lamamiskäru, kandevõime 100 lbs", "45,4 kg (100 lbs)"],
    ["Haakekonksud 6 tk, kandevõime 15 000 lbs", "6804 kg (15000 lbs)"], // tühik-tuhat + ≥100 kg → täisarv
    ["Paberigiljotiin 12\" (30 cm)", "30 cm (12\")"],   // inverteeritu PÖÖRE
    ["Labori tõstuklaud 8\" x 8\" (20,3 x 20,3 cm), alumiinium", "20,3 x 20,3 cm (8\" x 8\")"], // inverteeritud mõõt-PAAR (ühik igal)
    ["5-in-1 termopress 15\"x12\" digitaalne", "38,1 x 30,5 cm (15\"x12\")"], // N-in-1 EI teisendu (mask), dim küll
    ["kuivatusala 18 x 25\" (470 x 635 mm)", "470 x 635 mm (18 x 25\")"],   // inverteeritud, JAGATUD lõpp-ühik "
    ["mõõtudega 18 x 34 ft (5,49 x 10,36 m)", "5,49 x 10,36 m (18 x 34 ft)"], // inverteeritud, JAGATUD lõpp-ühik ft
    ["Survepesuri surve kuni 2750 PSI", "190 bar (2750 PSI)"],                 // PSI → bar (magnituud → täisarv)
    ["Bensiinimootor 3 HP jõuallikas", "2,2 kW (3 hp)"],                       // HP → kW (orig kanooniline profiilist)
    ["Veepump vooluhulk 2.63 GPM mootoriga", "10 l/min (2.63 GPM)"],           // GPM → l/min
    ["Generaator väljundvõimsus 4 KW pidev", "4 kW"],                          // KW-casing → kW
  ];
  let pass = 0;
  for (const [inp, frag] of T) {
    const r = transformField(inp, { source: inp });
    const ok = r.out.includes(frag);
    console.log(`${ok ? "✅" : "❌"} "${inp.slice(0, 48)}"\n    → "${r.out}" ${r.skip ? `[SKIP ${r.reason}: ${r.offenders[0] || ""}]` : ""}${ok ? "" : `\n    OOTASIN fragmenti: "${frag}"`}`);
    if (ok) pass++;
  }
  // erand-näited (peavad SKIP'ima)
  const EXC = [
    { title_et: "Projektoriekraan 60\" 152 cm", cats: ["Telerid"] },
    { title_et: "Teemantpuurkroon 5/8\"-11 keermega", cats: ["Tööriistad"] },
    { title_et: "Velotrenažöör 26\"-28\" rattad", cats: ["Sport"] },
    { title_et: "Fotoprinter 4x6\" ja 5x7\" paberile", cats: ["Printerid"] },
  ];
  // VAHEMIK + allika-ebakõla (peavad SKIP'ima / MITTE pöörama)
  const EDGE = [
    ["Lintlihvija 72-82 x 2 in lindid", "skip", "vahemik"],                 // imperiaal-vahemik → skip
    ["Võrkaia värav 32 x 46 in, sobib 2-6 ft x 4 ft avadele", "skip", "vahemik"],
    ["Bimini-katus 96\"x97-103\"", "skip", "vahemik"],
    ["Golfi harjutusvõrk 10x7ft (3080x1850x1970 mm)", "noflip", "3080x1850x1970 mm (10x7 ft)"], // ei pööra (2≠3)
    ["Täispuhutav SUP-laud 10' x 33\" x 6\"", "skip", "jala-prim"],       // jala-prim ' → fail-closed skip
    ["Traadikoorija kiirus 50 ft/min mootoriga", "skip", "rate-ühik"],    // per-aja rate → fail-closed skip
  ];
  console.log("\n── VAHEMIK + EBAKÕLA (fail-closed) ──");
  for (const [inp, mode, expect] of EDGE) {
    const r = transformField(inp, { source: inp });
    let ok;
    if (mode === "skip") ok = r.skip && r.reason === expect;
    else ok = !r.out.includes("3080x1850x1970 mm (10x7"); // EI tohi pöörata (jääb inverteerituks VÕI muutmata)
    console.log(`${ok ? "✅" : "❌"} "${inp.slice(0, 48)}" → ${r.skip ? `SKIP(${r.reason})` : `"${r.out}"`}`);
    if (ok) pass++;
  }

  console.log("\n── ERANDID (peavad jääma MUUTMATA / skip) ──");
  for (const p of EXC) {
    const ex = excProduct(p);
    const r = transformField(p.title_et, { source: etSource(p), isException: ex });
    const unchanged = !r.changed;
    console.log(`${unchanged ? "✅" : "❌"} "${p.title_et}" → ${r.skip ? `SKIP (${r.reason})` : (r.changed ? `MUUDETUD: "${r.out}"` : "muutmata")}`);
    if (unchanged) pass++;
  }
  const TOTAL = T.length + EDGE.length + EXC.length;
  console.log(`\n${pass}/${TOTAL} testi OK`);
  process.exit(pass === TOTAL ? 0 : 1);
}
