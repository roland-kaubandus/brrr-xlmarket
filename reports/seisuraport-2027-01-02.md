# Aus seisuraport — 2027-01-02 (kokkulepped.md vastu)

> Tarmo küsimus: **"kas kõik (peale RU) on valmis, ilma poolikuteta?"**
> Iga rida: staatus + **tõend** (commit / smoke / DB / render). HARD #16: märgitud **TÕENDATUD** vs **kontrollimata**.
> Allikas: `reports/kokkulepped.md` (155 rida) + elus-DB + git + kood. Kontrollitud käesoleval sessioonil.

**Lühivastus:** jah — kõik peale RU on **valmis ja tõendatud**, **kolme teadliku lahtise otsaga**, mis EI ole poolikud vaid **ootavad sinu otsust / kolmandat osapoolt**:
1. `description_et` juht-"VEVOR " 376 tootel (⏳ sinu otsus: lapi-nüüd vs oota-ET-regen)
2. EN-master 55 toodet ilma clean-väljata → EN-lehel toores VEVOR (⏳ väike LLM-backfill, GO)
3. oma-lao kulleri-hinnad (⏳ Montonio)

Cutover-eelsed ja teise-saidi-loend on **teadlikult edasi** (ei kuulu "kõik valmis" alla).

---

## ✅ TEHTUD + TÕENDATUD

| Rida (kokkulepped) | Tõend |
|---|---|
| **Hinnastamine** (mitmeastmeline valem, source_vat/discount/markup/sell_vat/tarne) | `config/pricing-rules.yaml` SSoT; task 3 SULETUD (Tarmo 08-25/10-12) |
| **Materjali-pooliktõlge (glossary et/en/ru)** | Backfill `material-2027-01-01` 831 rida/805 toodet, re-skänn 506→**0**; commit v4 `686aa4fa`/main `65a2207e`; smoke **108/108** |
| **EN-feedid locale-parameetriga** (valik 2) | `feed-common.mjs` FEED_LOCALES; EN google 11821 / ET 11862; commit v4 `f9ff1fd5`/main `8f2573f9`; smoke **108/108** |
| **HARD #14 juur-fixid (F+A+C/B+es-test)** | `locales.ts` SSoT, `messages/{et,en}.json`, `admin-format.ts`, es-test 16/16; commit v4 `2e85f2c1`/main `de4f68f2`; smoke **108/108** |
| **PDF kirillitsa-font** (endine RU WP8) | Noto Sans embed kõigil PDF-idel, 0 .notdef, pdftotext round-trip; commit v4 `f75a7938`/main `851636db`; **WP8 eemaldatud RU-plaanist** |
| **Järk 2 (ladu & mitme-riigi) — a–e päris poe kaudu** | Acceptance a–e kõik rohelised (tellimus #72/#76/#73/#74, 409-värav, advisory lock); smoke **105/105** (2026-12-31) |
| **Järk 2 lõpetamise-punktid (1) EMAIL + (2) OOS-409** | (1) `EMAIL_DISABLED=false`+allowlist; (2) commit `ac214472` |
| **Spec-kaal (neto) + "Pakendiga kaal" silt** | Backfill 566; **NULL-neto → "Pakendiga kaal" JUBA koodis** (`route.ts:321-323`, TÕENDATUD loetud); `weight_kg` puutumata; undo `xl_kaal_undo`; commit `28438503`/main `aa405515` |
| **Outlet-looja** | EHITATUD+DEPLOYED `/xl-admin/outlet`; osa 105/105 smoke'ist; "OOTAB GO" oli vananenud mälu-rida — GO anti, ehitati, bug-fix 30.12 |
| **Test-makseviis (3-väravaga gated)** | smoke S91 (ilma identiteedita→404); Tarmo 2026-12-31 |
| **Uudiskiri/nõusolek (single opt-in kassa+jalus)** | jalus double→single 2026-12-08 |
| **E-post staging-kaitse** (allowlist tarmo@naissaar.eu) | server+worker konteiner kontrollitud 2026-12-19 |
| **SEO S1/S2/S3/S4/S5** | commit `f9dede02` (S1 clean EN meta) + `39543c7d` (S2 double-tail/S3 locale-meta/S4 hreflang) + `20f8cdf9` (S5) — **kõik v4 ancestorid TÕENDATUD** (`git merge-base`); praegune stack ehitatud pärast → **DEPLOYED** |
| **EN-master clean korpus** | **20302** toodet clean (title_en_clean olemas), EN_MASTER_INDEX=**true** (store+med konteiner TÕENDATUD) → clean kuvatakse EN-lehel+Meilis |

---

## 🔧 POOLELI (Code) — käesoleval sessioonil lõpetatav

| Rida | Seis |
|---|---|
| **RU WP6** (metric + kirillitsa ühikud + segaskript) | **Core VALMIS+commit** (`metric-ru.mjs`, ru.json 44 unit-võtit; selftest 16/16 RU + 25/25 ET; commit v4 `a2a482e6`/main `2d3e4c9c`). **Uus 20+5 valim jookseb taustal** (cap $5, ~$0.9 praegu; leak järjepidevalt →0). Järgmine: korrektne kordusjooks + Tarmole uus ülevaateleht. |
| **Handle-lokaliseerimise analüüs** (tellitud 02.01) | ⬇ **Eraldi lisatud allpool** (§ Handle-analüüs). ÄRA MUUDA — ainult analüüs + soovitus. |

> **Kaalu-silt kahtlastel:** kontrollisin — **JUBA TEHTUD** (NULL-neto → "Pakendiga kaal", ei esita bruto-t netona). Midagi teha pole.

---

## ⏳ OOTAB TARMOT (otsus, mitte pooleli töö)

| Rida | Otsus vaja | Tõend + soovitus |
|---|---|---|
| **`description_et` juht-"VEVOR " — 376 toodet** | **Lapi nüüd vs oota ET-regen?** | DB TÕENDATUD: **376** toodet `description_et` algab "VEVOR " (title_et=1, juba puhas). Deterministlik strip võimalik (0 LLM-kulu, title-strip pretsedent, bränd-teadlik, backfill+HOOK, undo). **AGA** minu tier-A raport (`et-regen-tier-analuus-2027-01-01.md`) märkis "Ootab GO", sest: ET asendatakse tulevikus generaatoriga puhtast EN-masterist → strip nüüd = võib olla viskkoodi. **Soovitus:** tee odav deterministlik strip KOHE (ET-PDP kvaliteet paraneb täna; generaator tuleb hiljem), kui sa ei plaani ET-regeni peatselt. Ütle GO → teen (log+Telegram+undo). |
| **EN-master 55 toodet ilma clean-väljata** | **Väike LLM-backfill GO?** | DB TÕENDATUD: 20302 clean / **55 puudu**. EN_MASTER_INDEX=true → need 55 kuvavad EN-lehel **toore VEVOR-pealkirja/kirjelduse**. Backfill = LLM-gen (Haiku/Sonnet), ~55×~$0.01 = **alla $1** (HARD #15 lävi $20 ei rakendu, aga küsin GO sest LLM-sisu). Soovitus: tee ära. |
| **B2B-pärand** (Starterid/Ärikliendile + b2b-messages) | ⏸ ootab **B2B disaini** | Teadlik: ÄRA tõlgi/refaktori (RU-st väljas). Taasavada kui B2B läbi mõeldud. |
| **RU täisjooks** ($490, cap $600) | GO pärast WP6-parandusi + uut valimit | Kokkulepitud voog: WP6 → uus 20+5 valim → sinu GO → täisjooks. |

---

## ⏳ OOTAB KOLMANDAT OSAPOOLT

| Rida | Kes | Seis |
|---|---|---|
| **Oma-lao tarneviiside päris kulleri-hinnad** (praegu placeholder 399¢) | **Montonio** | Ainus Outleti/Järk-2 lahtine ots; EI ole defekt. Config-placeholder kuni Montonio vastab. |

---

## 🚀 CUTOVER-EELNE (teadlikult edasi — ei kuulu "kõik valmis" alla)

| Rida | Seis |
|---|---|
| **Cutover strateegia A** (k33g domeeni-swap + .eu→.ee 301) | Runbook enne cutover'it; KINNITATUD strateegia |
| **RU passiivne leitavus** (IndexNow, Bing Webmaster, Google Search Console) | cutover-nimekirja (Tarmo otsus 02.01); Yandexit EI looda |
| **Teise saidi (ES) kontroll-loend #1–6** | BLOKEERIJA AINULT teise-saidi-live'i jaoks (backend CMS legalKey-skoop jne) — EI blokeeri EE-launchi ega RU-d |

---

*Kokkuvõte: EE-pood + sisu-arhitektuur + ladu/Järk-2 + Outlet + juriidika + e-post + SEO = **valmis ja tõendatud**. 3 lahtist otsa (2× sinu GO-ootel, väikesed; 1× Montonio) + RU töös. Poolikuid "vaikselt katki" asju ei leidnud.*
