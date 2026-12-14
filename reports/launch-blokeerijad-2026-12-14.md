# XL LAUNCH-BLOKEERIJAD — konsolideeritud staatuse-tabel (2026-12-14)

> Eesmärk: planeerida launch'i kuupäev. Severity = AINULT CRITICAL / VAJA ÄRA TEHA (HARD RULE #2).
> Allikad: `reports/PROJEKTI-SEIS-JA-JARJEKORD.md` (okt-ankur), `reports/launch-qa-2026-12-14.md`,
> `reports/cutover-valmidus-audit.md`, mälu, + värske k33g DB-kontroll 2026-12-14.
> Staging k33g: 20045 toodet · 1970 kat · 363 zombie · synonym-review 0 pending · classifier-review 2.

---

## A. GO-LIVE BLOKEERIJAD — peab ENNE launch'i (kõik VAJA ÄRA TEHA)

| # | Blokeerija | Omanik | Seis | Mis täpselt puudu |
|---|---|---|---|---|
| **A1** | **Cutover teostus** (strateegia A, k33g→prod domeeni-swap) | Code + Tarmo GO | ALUSTAMATA (strateegia kinnitatud, runbook teadlikult kirjutamata enne valmidust) | (1) `.eu` routing (Traefik Host / 301) · (2) TLS/LE bare-domeenile · (3) uo28 backup enne stop'i · (4) **E2E smoke prod-domeenil sh Montonio PÄRIS-makse** · (5) feed-sync sihtmärk (A puhul muutmatu) · (6) uptime-kuma `xlmarket.ee` monitor · (7) k33g Meili snapshot |
| **A2** | **Montonio PROD-režiim** (live API-võtmed, mitte sandbox) | Tarmo (võtmed) + Code | ⚠️ KONTROLLIMATA | staging = sandbox. Prod vajab live-credse + 1 päris-makse test (osa A1 punktist 4). uo28-write = Tarmo luba. |
| **A3** | **363 zombie-kaksikut** (published + soft-deleted, 2026-04-19 re-import) | Code | ALUSTAMATA (nimekiri genereerimata) | 103 paaril tühi live-twin = **katkised tootelehed**. Järjekord: värske backup → hard-delete AINULT 363 (`deleted_at NOT NULL AND status=published AND created 2026-04-19`) → redirect. |
| **A4** | **Uudiskiri ESP-ühendus** (§6) | Code | 🟡 POOLELI | Nõusolekute ahel tõestatud (kassa+jalus single opt-in, opt-out whitelist), AGA tegelik ESP (mailing-teenus) ühendamata → nõusolek salvestub, kiri ei lähe. Otsus: kas blokeerib või post-launch. |

---

## B. LAHENDATUD / EI BLOKEERI — tõestatud töötab

| Teema | Seis | Tõestus |
|---|---|---|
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
| **C2** | **Sessiooni-JWT ei tühistu parooli-vahetusel** (vana JWT kehtib kuni 24h, ka teisel seadmel) | Code | SAMA juur kui C1 (staatiline `jwtSecret`, pole seotud parooli-hash'iga). Üks fix (`secret=jwtSecret+password_hash`) katab C1+C2. Kontrollitud 2026-12-14, raporteeritud. |
| **C3** | Multi-feed (Powermat/BlackTools/KraftDele) | Tarmo otsus | Phase-2; EE läheb üles VEVOR-iga (ei blokeeri). |
| **C4** | Topelt-ladu / StockLocation (EE/Tenerife) | Code+andmed | Phase-2. |
| **C5** | A3/A4 mitmekeelsus (309 inline-ternaari → sõnastik; 3. keel ES/DE) | Code | Pärast launchi; EN töötab. |
| **C6** | EN-pakett B1 (L2/L3 SEO ET+EN + kat-nimede tõlge 1970 eesti→EN) | Code | A9: ei blokeeri EE-launchi (ET primaar); EN-lehel kat-nimed eesti keeles = kvaliteedi-jääk. |
| **C7** | 956-backlog import | Tarmo äriotsus | Launch-inventari otsus. |
| **C8** | Outlet ristkuvamine (P4) + atmosphere-pildid (P5) + feed condition-routing (P6) | Code | Kosmeetiline/väike; ei blokeeri. |
| **C9** | Review-bucket klastri-UI (P7) | Code | Andmed nüüd väikesed (synonym 0, classifier 2); nähtavus HARD RULE #6 — post-launch. |

---

## Kokkuvõte launch-kuupäeva planeerimiseks

**Tegelik kriitiline tee = A-sektsioon (4 punkti).** Kõige mahukam = **A1 cutover** (6-7 alam-sammu, vajab Tarmo GO + uo28-luba). A2 (Montonio prod) käib A1 sees. A3 (zombie) = väike, ohutu, iseseisev (saab teha ükskõik millal enne). A4 (ESP) = otsus kas blokeerib.

**Code-poolne tehniline valmidus on kõrge** — kogu app-kiht (konto, kassa, makse-voog sandbox'is, locale, sisu, hind, pipeline) tõestatud, smoke 20/20. **Launch'i blokeerib peamiselt cutover-teostus (infra + domeen + prod-makse), mitte rakenduse-funktsionaalsus.**

**OTSUSED TARMOLT enne kuupäeva lukustamist:** (1) cutover GO + uo28-luba · (2) Montonio prod-võtmed · (3) A4 ESP blokeerib või post-launch · (4) 956-import enne või pärast launchi.
