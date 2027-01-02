# Kokkulepped — XLmarket

> Elav register Tarmoga kokkulepitud **äri- ja arhitektuuriotsustest**, mis ei tulene otse koodist/gitist.
> Eesmärk: üks koht, kuhu vaadata "mis me kokku leppisime ja miks". Täienda, kui uus otsus langeb.
> Täpsemad HARD RULE-id: `CLAUDE.md`. Otsuste pikem kontekst: `memory/decisions/` + `memory/*.md`.
>
> Viimati uuendatud: 2026-12-31.

---

## Hinnastamine

| Kokkulepe | Väärtus | Kinnitatud | Allikas |
|---|---|---|---|
| Hinnavalem on **mitmeastmeline** (EI lihtne ×1.15) | `MAP ÷(1+source_vat) ×(1−discount) = cost_net → ×markup → ×(1+sell_vat)` | Tarmo | `config/pricing-rules.yaml`, CLAUDE.md |
| source_vat (VEVOR, MAP seest maha) | 0,22 | Tarmo 2026-08-25 + 2026-10-12 | task 3 SULETUD |
| discount (VEVOR PRO) | 0,05 | Tarmo | uuendada kui PRO-tase muutub |
| markup = juurdehindlus **kulule**, astmeline | 0–15€→1.60 · 15–40€→1.40 · 40–100€→1.28 · 100€+→1.15 | Tarmo | `config/pricing-rules.yaml` |
| sell_vat (müügi-KM, Eesti) | 0,24, lisandub **eraldi** lõpus | Tarmo | SSoT `pricing-rules.yaml:sell_vat_rate` |
| Tarne | **hinna sees EI ole** — kassas eraldi (VEVOR küsib eraldi) | Tarmo | — |

## Sisu-arhitektuur

| Kokkulepe | Otsus | Kinnitatud |
|---|---|---|
| Sisu MASTER | **puhastatud EN** (meie tekstid); tarnija toorfeed = ainult ALLIKAS | Tarmo 2026-11-18 |
| Keeled | iga riik = kohalik keel + EN; tõlge-kiht `metadata.*_et` (hiljem `_es`/`_fi`/…) | Tarmo 2026-04-24 |
| Riigi-spetsiifika (KM/valuuta/juriidika/tarne) | poe-seadetest, MITTE sisust | Tarmo |
| Vana juuni-tõlge (ET) | ASENDATAKSE generaatoriga, ei lapita | — |
| **Materjali-pooliktõlge (glossary et/en/ru)** | ✅ **VALMIS+LIVE (2027-01-01, tõendatud DB)** — `material-glossary.yaml` 119 vormi (et/en/ru, ru valmis tulevaseks); transform SSoT `translate-materials.mjs` (longest-match, ET sõnapiir) + `material-residue.mjs` (laensõna-ACCEPT) + `material-field-keys.mjs`. **Backfill** batch `material-2027-01-01`: **831 rida / 805 toodet** (828 determin. + 3 LLM Haiku), re-skänn material-väljadel **506→0**, undo `xl_material_translate_undo`. Näited: "Linen + PVC"→"linane + PVC", "600D Oxford Fabric"→"600D Oxford-kangas", "Carbon Steel"→"süsinikteras". **Hook** `import-pipeline.sh` [6.37] (delta, deterministlik $0, HOIATUS-mitte-FAIL). **Skoop ainult material-key**, MITTE `--all-spec` (prosa-väljadel tekitaks EN-ET hübriide — kvaliteedi-regressioon; prosa-EN-jääk = content-gen territoorium). Laiem EN-skänn `reports/en-residue-scan-2027-01-01.md`: 1035 toodet ≥1 EN-hit, valdavalt laensõnad (oxford/mesh/foam). Commit v4 `686aa4fa`/main `65a2207e`, deploy stack `-20270101T165953`, smoke 108/108. | Claude Code 2027-01-01 |
| **EN-feedid (valik 2): locale-parameetriga generaator** | ✅ **VALMIS+DEPLOYED (2027-01-01, tõendatud kood+smoke)** — üks SSoT-generaator locale-parameetriga (HARD #14): `feed-common.mjs` `FEED_LOCALES` profiil (et/en/ru) + `feedLocaleProfile()` + `collectEligible(…, locale)`. Väljund `google-feed-{locale}.xml` / `facebook-feed-{locale}.xml`; iga keel emiteeritakse AINULT oma keele tekstidega, tõlkimata → välja sellest feedist. RU tuleb sama generaatoriga ilma koodita. Serveerimine: backend-routes `?locale=en\|ru` + storefront dünaamiline `app/feeds/[file]/route.ts`; olemasolevad ET-routes muutumatud. Test-jooks: EN google 11821 (tõlkimata 42), ET 11862 (tõlkimata 0). **Vastuolu 26.12 ET-only otsusega PUUDUB** (Tarmo kinnitas: 26.12 = ET-feedis ei tohi EN-fallbacki — jääb; täna = kõik keeled kõikjal, iga feed ainult oma keel). GMC/FB ühendus post-cutover. Commit v4 `f9ff1fd5`/main `8f2573f9`, deploy stack `-20270101T175810`, smoke 108/108. | Claude Code 2027-01-01 |
| **HARD #14 juur-fixid (d): Valik 1 = F+A+C/B+es-test** | ✅ **VALMIS+DEPLOYED (2027-01-01, tõendatud tsc+test+smoke)** — deterministlik (0 LLM). **(F)** locale-nimekiri SSoT `storefront/lib/locales.ts` (Edge-safe), 6 kutsujat loevad ühest allikast. **(A)** klient-UI `locale===`-ternaarid → `messages/{et,en}.json` dictionary (`j43.ui/returnStatus/stockNotify/sort/checkoutStock` + uus `tf()` interpolatsioon); 11 komponenti/lehte migreeritud. **(C/B)** admin-vorming → `storefront/lib/admin-format.ts` (`localeProfile('et')`): kõik kõva `"et-EE"`/`"en-GB"` 12 admin-failist eemaldatud (grep 0). **(es-test)** `scripts/lib/locale-es-profile.test.mjs` tõestab uus keel = ainult profiil-fail (16/16). Üks commit 34 faili. Commit v4 `2e85f2c1`/main `de4f68f2`, deploy stack `-20270101T191415`, smoke **108/108**. | Claude Code 2027-01-01 |
| **PDF kirillitsa-font (RU-plaan WP8)** | ✅ **TEHTUD (c)-s 2027-01-01** — Noto Sans embed KÕIGILE PDF-idele (arve/kreedit/taganemine), ET/EN/RU, 0 .notdef (fontkit glüüfi-katvus + pdftotext round-trip tõestatud kirillitsa/läti/€). Commit v4 `f75a7938`/main `851636db`. **→ WP8 EEMALDATUD RU-insener-plaanist (ei ole enam lahtine).** | Tarmo + Claude Code 2027-01-01 |
| **Long-copy + sisu-välja ternaarid → RU-WP skoopi** | Tarmo 2027-01-01 (d-järel): (d)-st edasi-lükatud ühe-faili long-copy (SearchBar(Chat) placeholderid, verticals, tellimus-shipment 948/964) + sisu-välja ternaarid (title_et/description_et tootes, JsonLdProduct, meilisearch, ProductSlider, outlet-sildid, kategooria-SEO) **lisatakse RU-WP-töösse** (põhimõte: kõik keeled kõikjal). | Tarmo 2027-01-01 |
| **B2B-pärand EI tõlgita/refaktoreerita praegu** | ⏸ **OOTAB B2B DISAINI.** «Starterid»/«alustajale» + «Ärikliendile»/«arikliendile» lehed + `lib/b2b-messages.ts` on pärand; B2B-süsteem pole läbi mõeldud → **ÄRA tõlgi ega refaktori** (RU-WP-st VÄLJAS). Taasavada kui B2B disainitud. | Tarmo 2027-01-01 |
| **Toote-handle sisaldab "vevor" (99,5%)** | Osaliselt teadlik: handle = `vevor-<toore-pealkirja-slug>-<sku>` (impordi-artefakt toorest VEVOR-pealkirjast). Title-strip jättis handle **teadlikult muutmata** (`pipeline-strip-titles.mjs:12` "HANDLE EI MUUTU… Handle = eraldi veerg") — URL-stabiilsus, MITTE positiivne bränd-otsus. 301-infra olemas+LIVE (0 rida) → muutus hiljem valmis. RU taaskasutab sama ladina-handle't (Otsus #4). | Claude Code 2027-01-01 (tõend koodist) |

## Ladu & mitme-riigi (Järk 1a/2 — planeerimise otsused)

| Kokkulepe | Otsus | Kinnitatud |
|---|---|---|
| KM | locale → sait (riigi-seadetest, mitte koodis) | Tarmo (GO Järk 1a) |
| Soetushind | **kaalutud keskmine** (weighted-avg cost) | Tarmo |
| Ekspordi-liides | **ainult programmist sõltumatu** liides | Tarmo |
| es-test profiil | ainult testides (tõestab: uus keel = fail, mitte kood — HARD #14) | Tarmo |
| Oma laoseis vs dropship | **oma ladu ENNE dropshippi** (routeLine SSoT) | Tarmo (2c) |
| Oma lao tarneviisid/hinnad | **placeholder config** kuni Montonio vastab | Tarmo (2d) |
| 2a algseisu CSV | mall + import + undo ehitatakse; Tarmo **olemasoleva laokauba sisestamine** = hiljem eraldi (andmetöö, mitte tööriist) | Tarmo |
| Käsitsi-korrigeerimise UI (põhjus+ajalugu+undo) | JÄÄB 2a-sse | Tarmo |
| Stock-puhver | N=0 (müü kõik); feed 1–2 → "Viimased tükid" badge | Tarmo |
| **Järk 2 "valmis" lävi** | AINULT kui kliendivaade on **päris poe kaudu** tõendatud (mitte backend-funktsiooniga) — stsenaariumid a–e rohelised (HARD #16) | Tarmo 2026-12-31 |
| **Järk 2 staatus** | ✅ **ROHELINE (2026-12-31)** — a–e kõik päris poe kaudu tõendatud (vt allpool "Acceptance a–e"). Lävi täidetud ALLES pärast lõpetamise-punkte 1–2 (allpool). Smoke **105/105**. Ootab: Tarmo enda proov. | Claude Code 2026-12-31 |
| **Järk 2 lõpetamise-punktid (eeltingimus "valmis"-le)** | **(1)** `EMAIL_DISABLED=false` + allowlist taastatud + redeploy + smoke — ✅ TEHTUD. **(2)** OOS-dropship-värav: oma=0 + feed OTSAS → **409** (xl-complete, EI vaikset dropshipi) — ✅ TEHTUD (commit `ac214472`). **Märkus:** staatus floobiti POOLELI→ROHELINE varem (commit `28c98b35`) enne punkte 1–2; nüüd on punktid 1–2 päriselt valmis → ROHELINE on õigustatud. | Claude Code 2026-12-31 |
| **Spec-kaal (neto) parandus** | `specs.kaal.v` AINULT feedi "Net Weight" väljast (mitte pealkirja numbritest); hook uutele (spec-extract). Tootelehel **"Kaal (neto)"** + oluline bruto-vahe → **"Pakendiga kaal"** (ET+EN). Backfill 566 muudetud, 325+111 kahtlast eraldi nimekirjas (`reports/kaalu-kahtlased-2026-12-31.md`); päris-lekke jääk = 0. `weight_kg` (bruto, hinnastus+Google feed) PUUTUMATA. Undo: `xl_kaal_undo`. Commit `28438503`/main `aa405515`. | Claude Code 2026-12-31 |

### Acceptance a–e (päris poe kaudu, test-identiteet `claude-code-test`, staging)

| Stsenaarium | Tulemus | Tõend |
|---|---|---|
| **(a)** oma-lao toode (ka VEVOR feedis) | ✅ PDP "Meie laost" + "Tarne 1–3 päeva (meie laost)"; tellimus läheb laost (–1 sale) | brauseri-render (badge nähtav) + tellimus #72/#76 own-rida `-1 sale` pearaamatus |
| **(b)** segaostukorv (oma + dropship) | ✅ checkout 2 saadetist: `own` "Meie laost" 399¢ (placeholder) + `dropship` "Tarnija otsesaadetis (kuller)" 499¢; oma-rida → laomüük, dropship-rida → tarnija-queue (pärast makse-capture); kinnitusmeil-voog käivitub (3 kirja: klient+müük+arve, väravatud); XL Admin: pakkimine (pick-list) + telli-tarnijalt (tarnija-tellimus) | `/api/cart/shipping` 2 saadetist + #76 own `-1 sale` + worker emailGate-logi + XL Admin vaated olemas |
| **(c)** oversell + samaaegne viimane tükk | ✅ korv > laos → HTTP 409 `own_stock_exceeded` selge teade; 2 samaaegset ostu viimasele tükile → üks saab laost (`-1 sale`), teine → dropship; laoseis EI lähe miinusesse (advisory lock) | 409-vastus + 2 paralleelset test-checkout'i: lõpp-laoseis 0, täpselt ÜKS `-1 sale` |
| **(d)** tühistus enne väljasaatmist | ✅ kogus tagasi laoseisu (order-canceled-stock subscriber, undo-batch) | #73/#74 tühistus → `-1 sale` `undone_by=order-canceled-stock`, laoseis taastus |
| **(e)** VEVOR lõpetab (feed OOS) | ✅ oma laoseis > 0 → jääb müügis (force-true, Meili-sõltumatu); laoseis = 0 → `in_stock:false` (reindeksi järel) → kaob/tellimisel | own=6: `in_stock:true`; own=0 + feed OOS: `in_stock:false` (cache-buster) |

### Test-makseviis (gated — acceptance jaoks)

| Kokkulepe | Otsus | Kinnitatud |
|---|---|---|
| Test-makse route (`POST /api/test-checkout`, `pp_system_default`) | Töötab **AINULT** kui **3 väravat korraga**: (1) env-lipp `XL_TEST_PAYMENT_ENABLED=true` · (2) staging-host (`staging.`) · (3) test-identiteet `claude-code-test@xlmarket.ee`. Ükski puudu → **404** (route "ei eksisteeri"). Prod-is env-lipp puudu + host ≠ staging → 404. | Tarmo 2026-12-31 |
| Tõend | smoke S91 (LIVE: ilma identiteedita → 404; KOOD: 3 väravat + 404 allikas) | — |

## Tagastused & Outlet

| Kokkulepe | Otsus | Kinnitatud |
|---|---|---|
| B2B (firmaost) tagastus | 14 p heast tahtest tingimustega (kasutamata/originaalpakend/müügikõlblik; tagasisaatmise kulu ostja); kasutatud/paigaldatud → ainult garantii | Tarmo |
| Eraisik tagastus | seadusjärgne täisplokk (14 p) | seadus |
| Tagastatud ühik → Outlet | vaba hind (soovitus 15/30/40%, alla-kulu = kollane hoiatus); Omnibus EI -% silti ("Uue toote hind") | Tarmo (outlet-looja plaan) |
| **Outlet-looja staatus** | ✅ **EHITATUD + DEPLOYED + tõendatud 2026-12-31** (`/xl-admin/outlet`, loome-vorm, foto-upload, bulk-hind + undo, müügi-hook→resaleRevenue aruanne). Osa 105/105 smoke'ist. "OOTAB GO" oli AINULT vananenud auto-mälu indeks-rida (29.12 plaani-seis) — GO anti, ehitati, bug-fix 30.12. | Claude Code 2026-12-31 |
| Outleti ainus lahtine (EI outlet-defekt) | oma-lao tarneviiside **päris kulleri-hinnad** (praegu placeholder 399¢) kuni Montonio vastab → **Tarmo-sõltuvus** (vt rida "Oma lao tarneviisid/hinnad") | — |

## Uudiskiri & nõusolek

| Kokkulepe | Otsus | Kinnitatud |
|---|---|---|
| Opt-in | kassa + jalus MÕLEMAD **single opt-in** (jalus double→single 2026-12-08) | Tarmo |

## E-post (staging-kaitse)

| Kokkulepe | Otsus |
|---|---|
| Staging | `EMAIL_DISABLED=false` + `EMAIL_ALLOWLIST=tarmo@naissaar.eu` → kirjad AINULT Tarmole |
| Meili-kodu | mailcow `mail.xlrent.eu` (MX liigutatud 2026-10-17) |

## Severity (HARD #2)

Ainult **CRITICAL/BLOKEERIJA** ja **"VAJA ÄRA TEHA"**. LOW/MEDIUM ei eksisteeri.

## Deploy & cutover

| Kokkulepe | Otsus |
|---|---|
| Töö toimub | k33g = staging; uo28 = PROD (külmutatud, ÄRA puutu ilma Tarmo loata — HARD #12) |
| Cutover | strateegia A (k33g domeeni-swap samas boxis) + `.eu`→`.ee` 301; runbook enne cutover'it |

## Teise saidi avamise kontroll-loend (KOHUSTUSLIK — mitte backlog)

> **Ilma selle loendi täieliku läbimiseta EI panda teist saiti (nt ES) live'i.** Tarmo 2027-01-01.
> Järk 4.2 tegi EE juriidika profiilipõhiseks (valik A): ettevõtte-rekvisiidid voolavad
> `activeSite().company`'st, juriidika/global CMS-**fallback** skoobitakse `legalKey` järgi.
> See EI kata mitut korraga-live saiti — allolev on enne teise saidi avamist kohustuslik.

| # | Kontroll | Miks / seis |
|---|---|---|
| 1 | **Backend CMS legalKey-skoop (valik B)** — lisa backend CMS-salvestusse legalKey-mõõde (migration), et live-CMS juriidika oleks jurisdiktsiooni-skoobitud, kui 2 saiti korraga live | Praegu live-CMS võti ainult locale → kaks live-saiti põrkaksid samal `legal-*`/`global` võtmel. Fallback juba legalKey-skoobitud (4.2), live-CMS EI ole. **BLOKEERIJA.** |
| 2 | **Juriidika sisufailid uuele legalKey-le** — `legal-{terms,privacy,shipping,returns,cookies}.{legalKey}.{locale}.json` + `global.{legalKey}.{locale}.json` uue riigi jurisdiktsiooni + keele jaoks | Ilma nendeta langeb fallback EE-tekstile → vale jurisdiktsioon. es-test profiil: "EI lisata poodi ilma tõlgete/region/company sisuta". |
| 3 | **Site-profiil täidetud** — `config/sites/{uus}.json`: regionId, warehouse.stockLocationId, company (name/reg/vat/address/email/emailB2b/phone/domain), vat.rate riigist | es-test praegu tühi (test:true). Region + ladu Medusas loodud. |
| 4 | **KMKR/VAT-vorming riigi-teadlik** — `b2b-validate.ts` eeldab praegu EE-vormingut (EE+9); uus riik vajab oma vorming-reeglit (+ reverseCharge profiilist) | Praegu EE-hardcode validaatoris. |
| 5 | **Base-URL / sitemap / robots / metadataBase / JsonLd url'd** uue domeeni peale | Praegu `xlmarket.ee` env-fallback mitmes kohas (robots.ts, sitemap.ts, layout metadataBase, JsonLdWebsite/Category). |
| 6 | **Täis-smoke + transform-testid uue profiili peal** (HARD #14 tõestus: keel/riik lisandub failiga, mitte koodiga) | HARD #14 §4: "töötab ilma koodita" ILMA uue-profiili testita = tõestamata. |

---

## Protsessi-õppetunnid (HARD #16 — "✅ tehtud" ilma tõestuseta)

> **Reegel:** ÄRA raporteeri "tehtud/✅" enne, kui on **tõestatud** (render/brauser/test/DB nähtud),
> MITTE grep/oletus. HARD #16: "kuidas/kuhu" + "kas tehtud" → kontrolli päris tööriista/rendit, märgi
> selgelt tõendatud vs kontrollimata.

| Kuupäev | Rikkumine | Mis oli tegelikult | Õppetund |
|---|---|---|---|
| 2027-01-01 | SKU bränd-plokis PDP-l raporteeriti **"✅ tehtud"**, aga EI OLNUD juurutatud | B.4 tegi AINULT (a) SKU-otsingu Meilis, (b) admin-tellimuse vaate, (c) JSON-LD `mpn` — aga **PDP-l bränd-ploki all SKU-d EI KUVATUD** ühelegi kasutajale. Admin-kuvatõmmis (`/tmp/claude-0/pdp-admin.png`) näitas "Bränd: VEVOR" ilma SKU-ta. | "SKU tehtud" ≠ "SKU PDP-l nähtav". **Tõesta renderdusega** (playwright/brauser-kuvatõmmis), mitte "mõnes kohas SKU olemas" grep. Tarmo avastas brauseris. → Parandatud 2027-01-01: SKU juurutatud PDP-l **admin-režiimis** (`data-testid="admin-sku"`, klient ei näe), smoke S97 tõestab nähtav-admin / peidetud-klient. |

---

## RU-keel — Tarmo otsus (2027-01-02)

> RU-valim (20 toodet + 5 kategooriat, Sonnet-5) vastu võetud. Tarmo otsus kogu RU-juurutuse kohta:

1. **Maht — RU täismahus KÕIKJAL, SEO-sõbralik:** tooted, kategooriad + SEO, otsing, meilid,
   juriidika, feedid. Täisjooks Pariteet/Sonnet, **cost-cap $600** — KÄIVITUB alles **pärast WP6
   parandusi** (metric-transform + kirillitsa ühikud + segaskript) **ja uut 20+5 valimit** (Tarmo GO).
2. **Leitavus AINULT passiivne:** `/ru/` URL-id, hreflang, sitemap, IndexNow (ilma Yandexi kontota).
   Bing Webmaster + Google Search Console → **cutover-nimekirja**. **Yandexi kontot/Webmasterit EI looda.**
3. **EI mingit RU esiletõstmist:** EI Yandex Direct / VK / RU-reklaame, EI RU-spetsiifilisi bännereid
   ega kampaaniaid. Keelevahetajas lihtsalt **"RU"** teiste kõrval. RU uudiskiri **ainult kliendile,
   kes valis RU**.

> **ERAND (endiselt):** "Starterid" ja "Ärikliendile" lehed + b2b-messages = pärand, **ootab B2B disaini**
> — EI tõlgita ega refaktorita RU-töös.

---

*Register, mitte spec. Iga rida = kokkulepe + (võimalusel) kinnitaja/kuupäev. Vastuolu koodiga → koodi-/mälu-kontroll (HARD #16).*
