#!/usr/bin/env node
/**
 * locale-es-profile.test.mjs — HARD RULE #14 TÕESTUS: uus keel = profiil-fail, 0 koodimuudatust.
 *
 * es on LISATUD AINULT profiilina (config/locales/es.json → locales.generated.json). Poe
 * UI-keel seda EI ole (locales = ['et','en']) — es on "testprofiil", nagu HARD RULE #14 §4 nõuab:
 * tõestus, et number/raha/kuupäeva-vorming töötab ÜKSNES profiili-väljadest, ilma ühegi
 * `if (locale === 'es')` / kõvasti-kirjutatud Intl-stringita koodis.
 *
 * Testi tuum: ÜKS geneeriline, profiili-juhitud vormindaja (allpool `fmtCurrency` / `fmtNumber`)
 * jookseb KOLME profiili (et, en, es) peal ja annab igaühele õige tulemuse — sama kood, eri sisend.
 * Kui es vajaks koodiharu, poleks see võimalik.
 *
 * Käivita: node scripts/lib/locale-es-profile.test.mjs   (exit 0 = pass, 1 = fail)
 */
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"

const __dirname = dirname(fileURLToPath(import.meta.url))
const profilesPath = resolve(__dirname, "../../storefront/lib/locale/locales.generated.json")
const PROFILES = JSON.parse(readFileSync(profilesPath, "utf8"))

let fail = 0
function ok(cond, name, extra = "") {
  if (cond) console.log(`✅ ${name}`)
  else { fail++; console.error(`❌ ${name}${extra ? "\n   " + extra : ""}`) }
}

// ── GENEERILINE VORMINDAJA — loeb AINULT profiili-välju, EI SISALDA keele-nimesid ─────────────
// (sama muster nagu lib/medusa formatPrice / lib/admin-format — siin isoleeritult, et tõestada
//  vorming on profiili-juhitud; ühtki `locale === "..."` haru pole.)
function fmtCurrency(profile, value) {
  return new Intl.NumberFormat(profile.intlLocale, {
    style: "currency",
    currency: profile.currency.code,
    useGrouping: true,
  }).format(value)
}
function separatorsOf(profile) {
  // 1234.5 → eralda tuhande- ja kümnend-märk, nagu Intl neid tegelikult kasutab.
  const parts = new Intl.NumberFormat(profile.intlLocale, {
    minimumFractionDigits: 2,
    useGrouping: true,
  }).formatToParts(1234.5)
  const group = parts.find((p) => p.type === "group")?.value ?? ""
  const decimal = parts.find((p) => p.type === "decimal")?.value ?? ""
  return { group, decimal }
}

// ── (1) es-profiil on genereeritud koopias olemas + õige kujuga ───────────────────────────────
ok(!!PROFILES.es, "es-profiil on locales.generated.json-is (config/locales/es.json → generaator)")
const es = PROFILES.es
ok(es?.intlLocale === "es-ES", "es.intlLocale = es-ES")
ok(es?.number?.decimal === "," && es?.number?.thousands === ".", "es number: dec=',' thousands='.'")
ok(es?.currency?.code === "EUR" && es?.currency?.position === "after", "es valuuta: EUR, sümbol järel")

// ── (2) SAMA vormindaja annab KÕIGILE kolmele profiilile struktuurselt õige tulemuse ──────────
// Iga keele puhul: Intl kasutatud kümnend/tuhande-märk PEAB kattuma profiili number.*-väljadega.
// See tõestab, et profiili-väljad on Intl-iga kooskõlas → vorming tuleb profiilist, mitte koodist.
for (const loc of ["et", "en", "es"]) {
  const p = PROFILES[loc]
  ok(!!p, `profiil '${loc}' olemas`)
  if (!p) continue
  const sep = separatorsOf(p)
  // NB: Intl võib kasutada sisutühikut (U+00A0) — normaliseeri võrdluseks tavatühikuks.
  const normGroup = sep.group.replace(/\u00A0/g, " ")
  const profGroup = p.number.thousands.replace(/\u00A0/g, " ")
  ok(sep.decimal === p.number.decimal, `${loc}: Intl kümnendmärk = profiili decimal ('${p.number.decimal}')`,
     `Intl='${sep.decimal}'`)
  ok(normGroup === profGroup, `${loc}: Intl tuhande-märk = profiili thousands ('${profGroup}')`,
     `Intl='${normGroup}'`)
}

// ── (3) es raha-vorming on tegelikult hispaaniapärane (ei kattu en-iga) ───────────────────────
const esCur = fmtCurrency(es, 1234.5)
const enCur = fmtCurrency(PROFILES.en, 1234.5)
ok(esCur.includes("1.234,50"), "es raha 1234.5 → tuhat-punkt + koma-kümnend (1.234,50)", `saadud='${esCur}'`)
ok(esCur !== enCur, "es raha-vorming ERINEB en-ist (sama kood, eri profiil → eri tulem)",
   `es='${esCur}' en='${enCur}'`)

// ── (4) es-ile EI OLE koodiharu: locale-profile.ts ei sisalda 'es'/'es-ES' literaali ──────────
const lpPath = resolve(__dirname, "../../storefront/lib/locale-profile.ts")
const lpSrc = readFileSync(lpPath, "utf8")
ok(!/["'`]es(-ES)?["'`]/.test(lpSrc),
   "locale-profile.ts EI sisalda 'es'/'es-ES' literaali (keel tuleb profiilist, mitte koodist)")

console.log(fail === 0
  ? "\n✅ HARD #14 TÕESTATUD: es töötab ainult profiili-failiga, 0 koodimuudatust."
  : `\n❌ ${fail} testi kukkus.`)
process.exit(fail === 0 ? 0 : 1)
