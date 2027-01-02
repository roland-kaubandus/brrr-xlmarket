#!/usr/bin/env node
/**
 * metric-ru.mjs — RU sisu-väljade deterministlik ühiku-normaliseerimine (WP6).
 *
 * RU sisu GENEREERITAKSE (Sonnet-5), ei tõlgita ET-st. Generaatori-prompt (config/locales/ru.json
 * contentGen.outputLangSuffix) hoiab ühikud TÄPSELT ingliskeelse allika kujul (ft/in/lbs/"/Ton/bar/...),
 * täpselt nagu ET-allikas → sama deterministlik addMetric-kett kehtib (HARD RULE #5 SSoT).
 *
 * KOLM RU-sammu (ET-transform ei kata):
 *   1. imperialWordsToLatin — TURVAVÕRK: kui generaator siiski kirjutas vene imperiaal-sõna
 *      ("5 дюймов" → "5 in"), normaliseeri ladina tokeniks, et addMetric teisendaks ühtlaselt.
 *   2. transformField (metric-et SSoT, METRIC_ET_LOCALE=ru) — imperiaal→meetriline + koma-kümnend +
 *      SAMAD fail-closed väravad (vahemik/rate/jala-prim/metricOffenders/srcConflictGate).
 *   3. localizeEt (SSoT) — koma-kümnend ka puhta-meetrilise väljal (allikas dot → RU koma).
 *   4. cyrillicUnits — ladina meetriline token → kirillitsa (mm→мм, kW→кВт, bar→бар, RPM→об/мин,
 *      Ton→т, V→В …), AINULT depth-0 (sulu-sisene imperiaal jääb verbatim, nagu ET). Profiilist.
 *   5. mixedScript — ladina täht kirillitsa sõnas: enamus-kirillitsa + kõik ladina konfusaablid →
 *      PARANDA (хonda→хонда); muidu → LIPP (predсказуемый, Sonnet-glitch → regen). Profiilist.
 *
 * HARD RULE #14: kõik kaardid (unitScript, imperialWords, confusables) tulevad locale-profiilist.
 *   ET/EN profiilil neid POLE → identiteet/tühi → 0 käitumis-muutust. Uus keel = profiil-fail.
 *
 * Nõue: protsess peab olema käivitatud METRIC_ET_LOCALE=ru (erandsõnad + kümnend ru-profiilist).
 *   Moodul seab selle vaikimisi ise ENNE metric-et importi (dünaamiline import + top-level await).
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

// ── garanteeri ru-locale metric-et-ile ENNE importi (ESM hoisting ohutu: dünaamiline import) ──
if (!process.env.METRIC_ET_LOCALE) process.env.METRIC_ET_LOCALE = "ru";
const { transformField, localizeEt, excProduct, etSource } = await import("./metric-et.mjs");

// ── RU profiil (unitScript / imperialWords / confusables) ──
const _here = dirname(fileURLToPath(import.meta.url));
const PROFILE = JSON.parse(
  readFileSync(resolve(_here, "..", "..", "config", "locales", "ru.json"), "utf8"),
);
const UNIT_SCRIPT = PROFILE.unitScript || {};
const UNIT_TAIL = PROFILE.unitTail || {};
const IMPERIAL_WORDS = PROFILE.imperialWords || {};
const CONFUSABLES = PROFILE.confusables || {};

const _esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// ─────────────── 1. VENE IMPERIAAL-SÕNA → LADINA TOKEN (turvavõrk) ───────────────
// "N дюйм(ов/а/овый)" → "N in" jne. Number säilib; addMetric teisendab edasi.
// Fail-closed: AINULT "arv + sõna" (juhtiv sõna-piir). Ei puuduta sõna keskelt.
const _IMP_WORD_RE = (() => {
  const pairs = [];
  for (const [latin, words] of Object.entries(IMPERIAL_WORDS)) {
    for (const w of words.sort((a, b) => b.length - a.length)) pairs.push([w, latin]);
  }
  pairs.sort((a, b) => b[0].length - a[0].length); // pikim sõna es: "дюймов" enne "дюйм"
  return pairs;
})();
export function imperialWordsToLatin(text) {
  let out = String(text);
  for (const [word, latin] of _IMP_WORD_RE) {
    // arv (koma/punkt-kümnend, x-grupid) + tühik + vene sõna + sõna-lõpu-piir (mitte \w järel)
    const re = new RegExp(
      `(\\d[\\d.,]*(?:\\s*[x×]\\s*\\d[\\d.,]*)*)\\s*${_esc(word)}(?![\\p{L}])`,
      "giu",
    );
    out = out.replace(re, (_full, num) => `${num} ${latin}`);
  }
  return out;
}

// ─────────────── 4. LADINA MEETRILINE → KIRILLITSA (depth-0, arvu-ankur) ───────────────
// Ainult sulgude-VÄLINE (imperiaal sulus jääb verbatim, nagu ET "30 cm (12\")").
// Token PEAB järgnema arvule; ei tohi järgneda täht/number/²³·· (muidu "Vinyl" → "Вinyl").
const _UNIT_KEYS = Object.keys(UNIT_SCRIPT).sort((a, b) => b.length - a.length);
const _UNIT_RE = _UNIT_KEYS.length
  ? new RegExp(`(\\d)\\s*(${_UNIT_KEYS.map(_esc).join("|")})(?![\\p{L}\\d·])`, "gu")
  : null;
function _mapDepth0(text, fn) {
  let depth = 0, buf = "", out = "";
  const flush = () => { out += depth === 0 ? fn(buf) : buf; buf = ""; };
  for (const c of String(text)) {
    if (c === "(" || c === ")") { flush(); out += c; depth += c === "(" ? 1 : -1; if (depth < 0) depth = 0; }
    else buf += c;
  }
  flush();
  return out;
}
export function cyrillicUnits(text) {
  if (!_UNIT_RE) return String(text);
  return _mapDepth0(text, (span) =>
    span.replace(_UNIT_RE, (_f, d, u) => `${d} ${UNIT_SCRIPT[u]}`),
  );
}

// ─────────────── 4b. LIIT-ÜHIKU LADINA SABA → KIRILLITSA (mudeli pool-konversiooni parandus) ───────────────
// Mudel emiteerib vahel "м/s", "км/h", "л/min" (kirillitsa ühik + ladina saba). Normaliseeri saba:
// kirillitsa täht + "/" + ladina-saba (unitTail-ist), sõna-piiriga. depth-0 (sulu-imperiaal jääb).
const _TAIL_KEYS = Object.keys(UNIT_TAIL).sort((a, b) => b.length - a.length);
const _TAIL_RE = _TAIL_KEYS.length
  ? new RegExp(`([\\u0400-\\u04FF²³])\\/(${_TAIL_KEYS.map(_esc).join("|")})(?![\\p{L}])`, "gu")
  : null;
export function cyrillicUnitTail(text) {
  if (!_TAIL_RE) return String(text);
  return _mapDepth0(text, (span) =>
    span.replace(_TAIL_RE, (_f, head, tail) => `${head}/${UNIT_TAIL[tail]}`),
  );
}

// ─────────────── 5. SEGASKRIPT (ladina täht kirillitsa sõnas) ───────────────
// enamus-kirillitsa + KÕIK ladina tähed on konfusaablid → PARANDA; muidu → LIPP (ei muuda).
// Puhas-ladina (bränd/mudel LiFePO) ega puhas-kirillitsa EI ole segaskript.
const _CYR = /[\u0400-\u04FF]/;
const _LAT = /[A-Za-z]/;
export function mixedScript(text) {
  const fixed = [], flagged = [];
  const out = String(text).replace(/\p{L}+/gu, (w) => {
    const hasCyr = _CYR.test(w), hasLat = _LAT.test(w);
    if (!(hasCyr && hasLat)) return w; // puhas skript → ok
    const cyr = (w.match(/[\u0400-\u04FF]/g) || []).length;
    const lat = (w.match(/[A-Za-z]/g) || []).length;
    if (cyr >= lat) {
      let ok = true;
      const nw = w.replace(/[A-Za-z]/g, (c) => {
        if (CONFUSABLES[c]) return CONFUSABLES[c];
        ok = false;
        return c;
      });
      if (ok && nw !== w) { fixed.push({ from: w, to: nw }); return nw; }
      flagged.push(w);
      return w;
    }
    flagged.push(w); // enamus-ladina + kirillitsa-saba → kahtlane → lipp
    return w;
  });
  return { out, fixed, flagged };
}

// ─────────────── TÄIS-TRANSFORM ühe RU-välja kohta ───────────────
/**
 * transformRuField(text, {source, isException, roundTitle}) →
 *   { out, changed, skip, reason, offenders, mixedFixed, mixedFlagged }
 */
export function transformRuField(text, { source = "", isException = null, roundTitle = false } = {}) {
  const orig = String(text ?? "");
  if (!orig.trim()) return { out: orig, changed: false, skip: false, reason: "tühi", offenders: [], mixedFixed: [], mixedFlagged: [] };

  const pre = imperialWordsToLatin(orig);
  const r = transformField(pre, { source, isException, roundTitle });
  let t = r.out; // skip korral = pre/orig; muidu teisendatud
  t = localizeEt(t); // koma-kümnend ka kui imperiaali polnud (idempotentne)
  t = cyrillicUnits(t); // ladina meetriline → kirillitsa
  t = cyrillicUnitTail(t); // liit-ühiku ladina saba (м/s → м/с), mudeli pool-konversioon
  const m = mixedScript(t);
  t = m.out;

  return {
    out: t,
    changed: t !== orig,
    skip: r.skip,
    reason: r.reason,
    offenders: r.offenders || [],
    mixedFixed: m.fixed,
    mixedFlagged: m.flagged,
  };
}

export { excProduct, etSource };

// ─────────────── ENESETEST (METRIC_ET_LOCALE=ru node scripts/lib/metric-ru.mjs --selftest) ───────────────
if (process.argv[1] && process.argv[1].endsWith("metric-ru.mjs") && process.argv.includes("--selftest")) {
  let pass = 0, total = 0;
  const chk = (label, got, want) => {
    total++;
    const ok = typeof want === "function" ? want(got) : String(got).includes(want);
    console.log(`${ok ? "✅" : "❌"} ${label}\n    → "${got}"${ok ? "" : `\n    OOTASIN: ${want}`}`);
    if (ok) pass++;
  };

  // imperiaal (ladina token allikast) → meetriline kirillitsas
  chk('100 lbs', transformRuField("Домкрат, грузоподъёмность 100 lbs").out, "45,4 кг (100 lbs)");
  chk('18"', transformRuField("Очиститель поверхностей 18\" 4000 PSI").out, "45,7 см (18\")");
  chk('kW', transformRuField("Парогенератор 4 kW с цифровым управлением").out, "4 кВт");
  chk('V attached', transformRuField("Ветрогенератор 12V комплект").out, "12 В");
  chk('bar', transformRuField("Компрессор, давление 8 bar").out, "8 бар");
  chk('RPM', transformRuField("Двигатель 13000 RPM").out, "13000 об/мин");
  chk('Ton = metric (т, no convert)', transformRuField("Пневматический домкрат 3 Ton для седанов").out, (s) => s.includes("3 т") && !/кг/.test(s));
  // vene imperiaal-sõna (turvavõrk)
  chk('5 дюймов → metric', transformRuField("Кожух 5 дюймов для шлифмашины").out, (s) => s.includes("12,7 см") && !/дюйм[а-я]*\s/.test(s.replace(/\(.*\)/, "")));
  chk('36 дюймов', transformRuField("Складной мини-батут 36 дюймов").out, "91,4 см");
  // liit-/kiirus-ühik: sekund ei tohi jääda ladina (m/s → м/с, mitte м/s)
  chk('m/s compound', transformRuField("Скорость ветра 12 m/s номинально").out, (s) => s.includes("12 м/с") && !/м\/s/.test(s));
  // mudeli pool-konversioon: kirillitsa ühik + ladina saba (м/s → м/с)
  chk('half-converted м/s tail', transformRuField("Скорость 2,5 м/s и 12 м/s штатно").out, (s) => !/м\/s/.test(s) && s.includes("м/с"));
  chk('half-converted км/h tail', transformRuField("До 25 км/h предел").out, "25 км/ч");
  chk('km/h compound', transformRuField("Максимум 25 km/h по шоссе").out, "25 км/ч");
  chk('L/min flow', transformRuField("Расход 8 L/min при нагрузке").out, "8 л/мин");
  // eesti koguse-ühik (gen-leak) → vene "шт"
  chk('tk → шт', transformRuField("Количество лопастей: 3 tk в комплекте").out, (s) => s.includes("3 шт") && !/\dtk|\d tk/.test(s));
  // kirillitsa ühik jääb puutumata (idempotentne)
  chk('already cyrillic', transformRuField("Мощность 220 В постоянно").out, "220 В");
  // segaskript
  const ms1 = mixedScript("predсказуемый результат");
  chk('mixed flag (multi-latin)', ms1.flagged.length === 1 && ms1.out.includes("predсказуемый") ? "FLAG-OK" : "FAIL", "FLAG-OK");
  // kirillitsa-ülekaal + ladina confusable ("c" latin) → PARANDA
  const ms2 = mixedScript("насоc работает");
  chk('mixed fix (confusable)', ms2.fixed.length === 1 ? ms2.fixed[0].to : "none", (s) => s === "насос");
  // ladina-ülekaalus sõna ("хonda") → LIPP, mitte parandus (konservatiivne)
  const ms3 = mixedScript("насос хonda");
  chk('mixed flag (latin-majority)', ms3.flagged.length === 1 && ms3.fixed.length === 0 ? "FLAG-OK" : "FAIL", "FLAG-OK");
  chk('pure latin brand untouched', mixedScript("насос VEVOR LiFePO").flagged.length === 0 ? "OK" : "FAIL", "OK");
  // fail-closed guard (vahemik) — skip, aga kirillitsa-normaliseerib siiski
  const g = transformRuField("Лента 72-82 x 2 in шлифовальная");
  chk('range skip', g.skip && g.reason === "vahemik" ? "SKIP-vahemik" : `${g.skip}/${g.reason}`, "SKIP-vahemik");
  // depth-0 ainult: sulu-sisene imperiaal jääb verbatim
  chk('paren imperial verbatim', transformRuField("Ширина 30 cm (12 in)").out, (s) => s.includes("см") && s.includes("(12 in)"));

  console.log(`\n${pass}/${total} RU-testi OK`);
  process.exit(pass === total ? 0 : 1);
}
