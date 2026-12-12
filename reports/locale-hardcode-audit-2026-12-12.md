# LOCALE-KÕVAKOODI AUDIT (HARD RULE #14 punkt 3)

> Kuupäev: 2026-12-12 · Koostatud ENNE ühtegi muudatust (Tarmo nõue: "raport tabelina ENNE muutmist").
> Eesmärk: leia KÕIK kohad, kus ET/EN on koodis kõvasti → et uus keel = uus profiil-fail + tõlked, **0 koodimuudatust**.

## Olemasolev infra (lähtepunkt)

| Komponent | Fail | Seis |
|---|---|---|
| Tõlke-dictionary | `storefront/messages/et.json` + `en.json` | **OLEMAS** — 22 top-level võtit (nav, hero, cart, search, footer, cookie, newsletter…), ~262 lehte |
| Dictionary-laadija | `storefront/lib/i18n.ts` | `getTranslations(locale)` + `t(dict, "a.b.c")` dot-path helper |
| Locale-nimekiri SSoT | `storefront/lib/i18n.ts` | `locales = ['et','en']`, `defaultLocale='et'`, `isValidLocale()` |
| Hinna-vorming (osaline SSoT) | `storefront/lib/medusa.ts:331-335` | `intlLocale(locale)` + `formatPrice(amount,cur,locale)` — TASK 1-s juba SSoT, AGA mapping kõvakoodis |
| Marsruut-segmendid | `lib/i18n.ts` `CATEGORY_SEGMENT` | mõlemad locale'id = `kategooriad` (teadlik otsus, dok kommentaaris) |

**Põhiprobleem:** dictionary on olemas, aga **382 UI-stringi möödub sellest** inline-ternaarina (`locale === "et" ? "..." : "..."`). Lisaks kümnendmärk/Intl-locale/valuuta on mitmes kohas eraldi kõvakoodis, osa isegi **valel locale'il** (en-GB ET lehel).

---

## KATEGOORIA A — UI-tõlked inline-ternaaridena (`locale === "et" ? … : …`)

**382 esinemist storefront-is.** Need on tekst-stringid (vead, nupud, sildid), mis peaksid elama `messages/*.json`-is, mitte koodis. Uus keel nõuab praegu iga ternaari käsitsi-muutmist → **0-koodi-põhimõte katki**.

| Fail | Esinemisi | Näide |
|---|---|---|
| `app/[locale]/tellimus/page.tsx` | 68 | `locale === "et" ? "Eesnimi on kohustuslik" : "First name is required"` |
| `app/[locale]/ostukorv/page.tsx` | 32 | korvi-sildid, tühja-korvi tekst |
| `components/VevorFooter.tsx` | 18 | jaluse lingid/pealkirjad |
| `components/search/VevorSearchFilters.tsx` | 17 | filtri-sildid |
| `app/[locale]/account/page.tsx` | 16 | konto-sildid |
| `app/[locale]/toode/[handle]/ProductContent.tsx` | 15 | toote-UI sildid |
| `app/[locale]/konto/register/…` | 15 | registreerimis-vormi sildid |
| `components/BranchFilters.tsx` | 14 | haru-filtri sildid |
| `app/[locale]/otsing/page.tsx` | 13 | otsingu-sildid |
| `app/[locale]/kategooriad/[handle]/…` | 11 | kategooria-UI |
| … (ülejäänud ~40 faili) | ~163 | samad mustrid |

**Hinnang:** VAJA ÄRA TEHA — kolib dictionary'sse (järk-järgult, mitte ühe lukuga 382 rida).

---

## KATEGOORIA B — kümnendmärk kõvakoodis (`,` vs `.`)

| Fail:rida | Kood | Probleem |
|---|---|---|
| `backend/src/lib/email.ts:138` | `(amount/100).toFixed(2).replace(".", ",")` | ET-koma kõvakoodis (kiri) |
| `backend/src/lib/invoice-pdf.ts:70` | sama muster | ET-koma kõvakoodis (arve PDF) |
| `storefront/components/MuujaWidget.tsx:153` | `.replace(".", ",")` | ET-koma kõvakoodis |

**Hinnang:** VAJA ÄRA TEHA. Backend (email/invoice) on **eraldi SSoT** storefrontist — locale-profiil peab olema jagatav (nt `config/locales/*.json` loetav mõlemalt poolt, VÕI backend-peegel).

---

## KATEGOORIA C — Intl-locale string kõvakoodis (ei käi `intlLocale` SSoT-st)

| Fail:rida | Kõvakoodis | Staatus |
|---|---|---|
| `components/search/VevorSearchFilters.tsx:446-447` | `toLocaleString("en-GB")` | 🔴 **VIGA** — en-GB grupeering ET lehel |
| `app/[locale]/otsing/page.tsx:191` | `toLocaleString("en-IE")` | 🔴 **VIGA** — en-IE arv ET lehel |
| `components/SearchBar.tsx:339` | `toLocaleString("en-IE")` | VAJA ÄRA TEHA |
| `components/SubcategoryGrid.tsx:88` | `toLocaleString("en-US")` | VAJA ÄRA TEHA |
| `components/category/SubcategoryCarousel.tsx:206,210` | `toLocaleString("en-GB")` | VAJA ÄRA TEHA |
| `app/[locale]/account/page.tsx:131` | `toLocaleString("en-IE")` (kuupäev) | VAJA ÄRA TEHA |
| `app/xl-admin/review-bucket/…:525` | `toLocaleString("et-EE")` | admin — madalam prio |
| `app/xl-admin/taxonomy-health/page.tsx:105` | `toLocaleString("en-IE")` | admin — madalam prio |

**Hinnang:** 2× 🔴 CRITICAL (nähtav vale vorming kliendi ET lehel), ülejäänud VAJA ÄRA TEHA. Kõik peavad käima `localeProfile(locale).intlLocale` kaudu.

---

## KATEGOORIA D — `intlLocale` SSoT ise kõvakoodib mapping'u

| Fail:rida | Kood |
|---|---|
| `storefront/lib/medusa.ts:331-333` | `return locale === "et" ? "et-EE" : "en-IE"` |

See on TASK 1 SSoT — õige suund, aga mapping peab tulema profiil-failist (`et.json → intlLocale: "et-EE"`), mitte if-ternaarist. Uus keel = uus rida ternaari → katki.

**Hinnang:** VAJA ÄRA TEHA — profiil-faili loetav väli.

---

## KATEGOORIA E — sisu-transform ET-sõned (keelega seotud loogika master-andmetel)

| Fail | Element | Probleem |
|---|---|---|
| `scripts/lib/metric-et.mjs:28-37` | `EXC_KEYWORD` — eesti tüved (`rehv\|velg\|jalgratt\|teler\|ekraan\|toru\|keere\|velotrenažöör`…) | erand-tuvastus regexina eesti keeles |
| `scripts/lib/metric-et.mjs:117` | `localizeEt()` — koma-kümnend + token-korrastus | ET-spetsiifiline vorming transformis |

**Põhimõtte (punkt 2) rikkumine:** sisu-reegel (ümardus, erandid) peab olema **keelest sõltumatu**, töötama master-andmetel, väljund **struktuurne (number+ühik)**; keele-vorming (koma vs punkt) alles **kuvamisel/genereerimisel profiilist**. Praegu erand-sõnad + koma on transformi sisse keevitatud → EN-master/ES ei saa sama transformi kasutada.

**Hinnang:** VAJA ÄRA TEHA — **see on TASK 4 tuum.** Erand-sõnad → profiil (`et.json → unitExceptionWords`, `en.json → …`), kümnend-vorming → profiili `decimal`.

---

## KATEGOORIA F — qa-lang-leak ET/EN eeldused

| Fail | Element |
|---|---|
| `scripts/qa-lang-leak.mjs` | `for (const loc of ["et","en"])` + UI-string-leak detektsioon ET lehel (rida 47+) |

**Hinnang:** VAJA ÄRA TEHA — loop peaks käima locale-nimekirja (`locales`) SSoT peal, mitte kõvakoodis `["et","en"]`.

---

## KOKKUVÕTE — mis blokeerib "0 koodimuudatust uue keele jaoks"

| Kiht | Praegu | Peab olema |
|---|---|---|
| Arvu/valuuta/kuupäeva Intl-locale | kõvakoodis 8+ kohas (2 valel locale'il) | `localeProfile(locale).intlLocale` |
| Kümnendmärk / tuhande-eraldaja | `.replace(".",",")` 3 kohas | profiili `decimal` / `thousands` |
| Valuuta vorming | hajutatud (€ ees/taga, EUR suffix) | profiili `currency` (Intl style) |
| UI-stringid | 382 inline-ternaari | `messages/{locale}.json` dictionary |
| Ühiku-erand-sõnad | metric-et.mjs eesti regex | profiili `unitExceptionWords` |
| Sisu-vorming (koma) transformis | `localizeEt()` hardcode | transform annab struktuuri, vorming profiilist kuvamisel |
| locale-nimekiri | osalt `["et","en"]` kõvakoodis (qa) | `locales` SSoT igal pool |

**CRITICAL (2):** VevorSearchFilters.tsx:446-447 + otsing/page.tsx:191 — klient näeb ET lehel en-GB/en-IE arvuvormingut JUBA praegu.

**Ülejäänu = VAJA ÄRA TEHA.** Ükski pole "nice-to-have".
