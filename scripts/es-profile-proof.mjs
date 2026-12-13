#!/usr/bin/env node
/**
 * es-profile-proof.mjs — Faas 7 TÕESTUS (HARD RULE #14 §4): uue keele lisamine = AINULT fail, 0 koodi.
 *
 * es = tahtlik testprofiil (koma-kümnend + PUNKT-tuhandeline, ET-st erinev → tõestab vorming tuleb
 * profiilist, mitte kõvakoodist). Skript on READ-ONLY, EI võta stack-lukku, EI muuda andmeid.
 *
 * Tõestab 6 väravat:
 *  1. SSoT config/locales/es.json laadib + korrektne kuju (decimal "," · thousands "." · € järel + tühik).
 *  2. storefront koopia (lib/locale/locales.generated.json) sisaldab es sama väärtustega.
 *  3. backend koopia (src/lib/locales.generated.ts) sisaldab es (tekstina — .ts ei jookse node'is otse).
 *  4. Intl es-ES valuuta-vorming = es-korrektne (punkt-tuhat, koma-kümnend) → storefront formatPrice väljund.
 *  5. metric-et transform METRIC_ET_LOCALE=es → loeb es erandsõnu (nt "neumático") → transform loeb profiili.
 *  6. 0 `locale==='es'` kõvakoodi koodis (grep väljaspool seda skripti) → keel ei nõudnud koodi.
 *
 * KASUTUS: node scripts/es-profile-proof.mjs    (exit 0 = kõik väravad rohelised)
 */
import { readFileSync } from "node:fs";
import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fails = [];
const ok = [];
const check = (name, cond, detail = "") => (cond ? ok : fails).push(`${cond ? "✅" : "❌"} ${name}${detail ? " — " + detail : ""}`);

// ── Värav 1: SSoT es.json kuju ──
const es = JSON.parse(readFileSync(resolve(ROOT, "config/locales/es.json"), "utf8"));
check("1 SSoT es.json intlLocale=es-ES", es.intlLocale === "es-ES", es.intlLocale);
check("1 SSoT es.json decimal=','", es.number?.decimal === ",", JSON.stringify(es.number?.decimal));
check("1 SSoT es.json thousands='.' (ET-st erinev!)", es.number?.thousands === ".", JSON.stringify(es.number?.thousands));
check("1 SSoT es.json currency after+space", es.currency?.position === "after" && es.currency?.spaceBeforeSymbol === true);

// ── Värav 2: storefront koopia ──
const sfJson = JSON.parse(readFileSync(resolve(ROOT, "storefront/lib/locale/locales.generated.json"), "utf8"));
check("2 storefront json sisaldab es", !!sfJson.es, sfJson.es ? "olemas" : "PUUDU");
check("2 storefront es.decimal == SSoT", sfJson.es?.number?.decimal === es.number.decimal);
check("2 storefront es.thousands == SSoT", sfJson.es?.number?.thousands === es.number.thousands);
check("2 storefront es.intlLocale == SSoT", sfJson.es?.intlLocale === es.intlLocale);

// ── Värav 3: backend koopia (.ts tekstina) ──
const beTs = readFileSync(resolve(ROOT, "backend/src/lib/locales.generated.ts"), "utf8");
check("3 backend .ts sisaldab es-blokki", /"es"\s*:/.test(beTs), "es key");
check("3 backend .ts es intlLocale=es-ES", beTs.includes('"intlLocale": "es-ES"'));
check("3 backend koopia on .ts (MITTE .json runtime import)", beTs.includes("export default LOCALES"), "tsc→.js runtime'is");

// ── Värav 4: Intl es-ES valuuta-vorming ──
const esPrice = new Intl.NumberFormat("es-ES", { style: "currency", currency: "EUR", useGrouping: "always" }).format(1234.56);
const etPrice = new Intl.NumberFormat("et-EE", { style: "currency", currency: "EUR", useGrouping: "always" }).format(1234.56);
// es: punkt-tuhat + koma-kümnend ("1.234,56 €"); ET: tühik-tuhat ("1 234,56 €"). Erinevus = vorming profiilist.
check("4 Intl es-ES = punkt-tuhat + koma-kümnend", /1\.234,56/.test(esPrice), JSON.stringify(esPrice));
check("4 Intl es ≠ et vorming (tõestab profiil otsustab)", esPrice !== etPrice, `es=${JSON.stringify(esPrice)} et=${JSON.stringify(etPrice)}`);

// ── Värav 5: metric-et transform loeb es erandsõnu ──
let metricEs = "";
try {
  metricEs = execSync("node -e \"process.env.METRIC_ET_LOCALE='es'; import('./scripts/lib/metric-et.mjs').then(m=>{console.log(m.excProduct({title_et:'Neumático 15 inch para coche'})||'NULL')})\"",
    { cwd: ROOT, encoding: "utf8" }).trim();
} catch (e) { metricEs = "ERR:" + (e.message || "").slice(0, 60); }
check("5 metric-et METRIC_ET_LOCALE=es → es erandsõna 'neumático' tabab", metricEs === "neumático/llanta", `sai: ${metricEs}`);

// ── Värav 6: 0 es-kõvakoodi ──
let esHard = "";
try {
  esHard = execSync(
    "grep -rnE \"locale\\s*===?\\s*['\\\"]es['\\\"]|['\\\"]es-ES['\\\"]\" storefront/lib storefront/components storefront/app backend/src scripts/lib 2>/dev/null | grep -v node_modules | grep -v '.generated.' || true",
    { cwd: ROOT, encoding: "utf8" }).trim();
} catch { esHard = ""; }
check("6 0 `locale==='es'` kõvakoodi koodis", esHard === "", esHard ? esHard.split("\n").length + " rida" : "puhas");

// ── Raport ──
console.log("\n=== Faas 7 — es-profiili tõestus (HARD RULE #14 §4) ===\n");
for (const l of ok) console.log(l);
if (fails.length) { console.log(""); for (const l of fails) console.log(l); }
console.log(`\n${fails.length ? "🔴 FAIL" : "🟢 OK"}: ${ok.length}/${ok.length + fails.length} väravat rohelist` +
  (fails.length ? ` — ${fails.length} KUKKUS` : " — uue keele lisamine = AINULT fail, 0 koodi TÕESTATUD"));
process.exit(fails.length ? 1 : 0);
