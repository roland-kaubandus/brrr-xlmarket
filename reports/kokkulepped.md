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
| **Järk 2 "valmis" lävi** | AINULT kui kliendivaade on **päris poe kaudu** tõendatud (mitte backend-funktsiooniga) — stsenaariumid a–e rohelised. Kuni siis = **POOLELI** (HARD #16) | Tarmo 2026-12-31 |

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

---

*Register, mitte spec. Iga rida = kokkulepe + (võimalusel) kinnitaja/kuupäev. Vastuolu koodiga → koodi-/mälu-kontroll (HARD #16).*
