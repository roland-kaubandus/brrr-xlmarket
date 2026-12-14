# XL LAUNCH-BLOKEERIJAD — konsolideeritud staatuse-tabel (2026-12-14)

> Eesmärk: planeerida launch'i kuupäev. Severity = AINULT CRITICAL / VAJA ÄRA TEHA (HARD RULE #2).
> Allikad: `reports/PROJEKTI-SEIS-JA-JARJEKORD.md` (okt-ankur), `reports/launch-qa-2026-12-14.md`,
> `reports/cutover-valmidus-audit.md`, mälu, + värske k33g DB-kontroll 2026-12-14.
> Staging k33g: **20045 toodet · 1970 kat · 0 zombie (puhastatud 2026-12-14)** · synonym-review 0 pending · classifier-review 2.

---

## A. GO-LIVE BLOKEERIJAD — peab ENNE launch'i (kõik VAJA ÄRA TEHA)

| # | Blokeerija | Omanik | Seis | Mis täpselt puudu |
|---|---|---|---|---|
| **A1** | **Cutover teostus** (strateegia A, k33g→prod domeeni-swap) | Code + Tarmo GO | ALUSTAMATA (strateegia kinnitatud; ETTEVALMISTUS käib 2026-12-14) | (1) `.eu` routing (Traefik Host / 301) · (2) TLS/LE bare-domeenile · (3) uo28 backup enne stop'i · (4) **E2E smoke prod-domeenil sh Montonio PÄRIS-makse** · (5) feed-sync sihtmärk (A puhul muutmatu) · (6) uptime-kuma `xlmarket.ee` monitor · (7) k33g Meili snapshot |
| **A2** | **Montonio PROD-režiim** (live API-võtmed, mitte sandbox) | Tarmo (võtmed) + Code | ⚠️ KONTROLLIMATA | staging = sandbox. Prod vajab live-credse + 1 päris-makse test (osa A1 punktist 4). uo28-write = Tarmo luba. |
| **A3** | **Raamatupidamine: arve-seeria + refund/kreeditarve** | Tarmo (raamatupidaja) + Code | ⚠️ KONTROLLIMATA | `INVOICE_SERIES_ENABLED` staging'us **unset** (=false) → arve-numbriseeria ei jookse. Vaja: prod lülita sisse + **raamatupidaja valideerib PÄRIS prod-testtellimuse arve + refund/kreeditarve voogu** (õige seeria, KM, kreeditarve viitab originaalile). Reaalne müük ilma korrektse arveta = õigusrisk. |
| **A4** | **Juriidilised lehed** (müügitingimused, privaatsus, tagastus, küpsised) | Tarmo (loeb/kinnitab) | ⚠️ KONTROLLIMATA | EE e-kaubandus nõuab seaduslikult. §6 privaatsus LIVE, aga **Tarmo peab lehed üle lugema + kinnitama** (tingimused/tagastusõigus/kontaktandmed korrektsed enne müüki). |
| **A5** | **Prod väljuv SMTP (D1)** | Code + Tarmo | ⚠️ KATKI (553) | Väljuva relay vahetus pooleli (MX juba mailcow, vt [[mail-mx-cutover-mailcow]]). Prodis **553-viga** → tellimuse-kinnitus + arve-kiri EI lähe kliendile. Staging `EMAIL_DISABLED=true` (õige kaitse). Prod vajab töötavat relay'd + 1 test-kiri läbi. |
| **A6** | **EN-master — OTSUS: enne launchi või post-launch?** | Tarmo otsustab | 🟡 OTSUS OOTAB | `EN_MASTER_INDEX=false` → **EN-leht kuvab toorest VEVOR keyword-teksti** (title+description). 13.10 otsus = "2 puhast keelt". ET on primaar+puhas; EN on kliendile nähtav. Kulu/aeg/risk kokkuvõte → `reports/en-master-detsembri-kokkuvote.md`. **Kui otsus = post-launch → kolib C-sektsiooni.** |

---

## B. LAHENDATUD / EI BLOKEERI — tõestatud töötab

| Teema | Seis | Tõestus |
|---|---|---|
| **363 zombie-kaksikut** | ✅ **PUHASTATUD 2026-12-14** | Hard-delete (lukk+backup+transaktsioon+guard). 363 soft-deleted+published dubleerist (sama handle+external_id kui elus-twin) kustutatud ID järgi. Elus-arv muutumatu 20045, zombie=0. Handle-kollisioon kadus (jagatud handle nüüd 1 elus-rida, API resolvib elus-tootele). Undo: `reports/zombie-undo-20261214T102025.csv` (chmod 600). Meili/redeploy ei vajanud (zombid polnud Meilis, struktuur muutumatu). smoke 20/20. |
| **Konto sama-origin proxy (LEID 1)** | ✅ | smoke S18/S19, assertNoInternalHost; v4 `ab929861` |
| **Parooli-taastamine voog (LEID 2)** | ✅ (1 gap → C-sektsioon) | smoke S20; no-leak + rate-limit; täisahel confirm/login testitud |
| **Tellimuste-ajalugu (LEID 3)** | ✅ ei ole bug | phaseB `/store/orders count=1` sisselogitud kliendil |
| **Locale-arhitektuur Faas 0–5,7** | ✅ 2 CRITICAL parandatud | `launch-qa-2026-12-14.md`; es-profiil 15/15; 0 koodimuudatust uuele keelele |
| **€NaN + korvi-regressioonid** | ✅ | smoke S5–S17 roheline |
| **Taksonoomia v4 / kat-pildid / sünonüümid** | ✅ LIVE | inv 0 FAIL; 1680 pilti; synonym-review nüüd 0 pending |
| **Hinnastamine / öine pipeline / backup / monitooring** | ✅ EHITATUD+LIVE | ankur §1.4–1.9; pipeline rc=0 verifitseeritud |
| **smoke-komplekt tervik** | ✅ **20/20 roheline** (2026-12-14, stack `20261214T010320`) | HARD RULE #13 |

---

## C. POST-LAUNCH — teadlikult edasi lükatud (EI blokeeri launch'i)

| # | Teema | Omanik | Miks edasi |
|---|---|---|---|
| **C1** | **Reset-token single-use** (korduskasutatav 15min) | Code | Tarmo 2026-12-14: 15min-aegumine jääb. Hash-seotud secret muster — turvatundlik, eraldi hoolikalt. |
| **C2** | **Sessiooni-JWT ei tühistu parooli-vahetusel** (vana JWT kehtib kuni 24h, ka teisel seadmel) | Code | **POST-LAUNCH, AGA ESIMESTE HULGAS** (Tarmo 2026-12-14). SAMA juur kui C1 (staatiline `jwtSecret`). Üks fix (`secret=jwtSecret+password_hash`) katab C1+C2. Kontrollitud+raporteeritud 2026-12-14. |
| **C3** | **Uudiskiri ESP-ühendus** (§6) | Code | **Tarmo 2026-12-14: post-launch.** Nõusolekute ahel tõestatud (kassa+jalus single opt-in, opt-out whitelist); tegelik ESP ühendamata → nõusolek salvestub, kiri ei lähe veel. (Oli A4.) |
| **C4** | Multi-feed (Powermat/BlackTools/KraftDele) | Tarmo otsus | Phase-2; EE läheb üles VEVOR-iga (ei blokeeri). |
| **C5** | Topelt-ladu / StockLocation (EE/Tenerife) | Code+andmed | Phase-2. |
| **C6** | A3/A4 mitmekeelsus (309 inline-ternaari → sõnastik; 3. keel ES/DE) | Code | Pärast launchi; EN töötab. |
| **C7** | EN-pakett B1 (L2/L3 SEO ET+EN + kat-nimede tõlge 1970 eesti→EN) | Code | Ei blokeeri EE-launchi (ET primaar); EN-lehel kat-nimed eesti keeles = kvaliteedi-jääk. |
| **C8** | **956-backlog import** (vt allmärkus †) | Tarmo äriotsus | Launch-inventari otsus. |
| **C9** | Outlet ristkuvamine + atmosphere-pildid + feed condition-routing | Code | Kosmeetiline/väike; ei blokeeri. |
| **C10** | Review-bucket klastri-UI | Code | Andmed nüüd väikesed (synonym 0, classifier 2); nähtavus HARD RULE #6 — post-launch. |

---

## D. OPERATIIV / TURVA — tehtavad, ei blokeeri launch'i (hügieen)

| # | Teema | Omanik | Seis |
|---|---|---|---|
| **D1** | **Vana read-only Coolify token tühistada** (sha `0163cd16fbd5`) | Tarmo (Coolify UI → Keys & Tokens) | Write-token (sha `07fcc9f24e1b`) juba kasutusel (HARD RULE #12). Vana read-only token veel aktiivne → tühistada. Code tuletab meelde. |
| **D2** | **Scaleway restic off-site backup (#13)** | Code | Off-site varukoopia (restic → Scaleway). Seotud cutover-valmidusega (uo28/k33g backup enne swap'i). Kontrollida: jookseb + taastatav. |

---

## Kokkuvõte launch-kuupäeva planeerimiseks

**Tegelik kriitiline tee = A-sektsioon (6 punkti).** Kõige mahukam = **A1 cutover** (7 alam-sammu, vajab Tarmo GO + uo28-luba). A2 (Montonio prod) käib A1 sees. **Uued selgelt-blokeerivad: A3 raamatupidamine (arve+refund), A4 juriidilised lehed, A5 prod SMTP** — need on "päris müük" eeldused, mitte app-funktsionaalsus. A6 EN-master = Tarmo otsus (enne/pärast).

**Code-poolne tehniline valmidus on kõrge** — kogu app-kiht (konto, kassa, makse-voog sandbox'is, locale, sisu, hind, pipeline, zombie-puhastus) tõestatud, smoke 20/20. **Launch'i blokeerib peamiselt cutover-teostus (infra + domeen + prod-makse) + äri/juriidika/raamatupidamise valmidus, mitte rakenduse-funktsionaalsus.**

**OTSUSED TARMOLT enne kuupäeva lukustamist:**
1. Cutover GO + uo28-luba (A1/A2)
2. Montonio prod-võtmed (A2)
3. EN-master enne või pärast launchi (A6 — vt kokkuvõte-raport)
4. 956-import enne või pärast launchi (C8)
5. A3 raamatupidaja-valideerimine + A4 juriidiliste lehtede ülelugemine ajastada

---

† **"956-import" = mis see on:** VEVOR-feedi öine klassifikaator klassifitseeris **956 uut toodet**, mis on praegu **DB-st välja hoitud** (`--skip-new`): auto-paigutatud 818, review-bucketis 82, päris-uut-tüüpi (new_l3) 9, karantiinis 15 (vt mälu `956-autopaigutus-pipeline-leiud.md`, ankur A5). Tooted on klassifitseeritud + hinnastatavad, AGA ei ole poes (kodutud). **Nende importimine = launch-inventari äriotsus** (kas EE läheb üles 20045 või ~21000 tootega). Tehniliselt väike samm; otsus Tarmo.
