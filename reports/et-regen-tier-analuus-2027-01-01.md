# ET-regen tier-analüüs — 2027-01-01

> Vastus Tarmo ülesannetele #1 (EN-master jääk), #2 (tier A viga), #3 (tier B tõend).
> Kõik arvud DB-st (`db-k33g…-20270101T110629`), mitte hinnang. DRY LLM-jooks 15 tootel, $0.48, DB puutumata.

---

## #1 — EN-master jääk (TEHTUD)

**Hinnang "~1141" oli VANANENUD** — öine hook on nädalate jooksul jäägi tühjendanud (HARD #6: masin töötas). Päris seis DB-st:

| Mõõt | Enne | Pärast |
|---|---|---|
| backfill-jääk (attempts<3) | 10 | **3** |
| remetric-propagatsioon (ümardus-fix) | — | **5 toodet / 7 välja** |
| giveup (attempts≥3, vajab prompti-tööd) | 64 | **66** (+2) |
| clean olemas | 20300 | **20300** |

- **Kulu: $6.52 → $6.65 = $0.13** (cap $20 kaugelt all). GEN 10/10 ok, JUDGE 3 ok, 7 kukkus väravas → batch-regen → 5 kirjutatud, 5 gate-skip, 2 uut giveup.
- Undo-ledger: `reports/en-master-batches/enmaster-2027-01-01T11-28-19.json` + remetric `reports/en-master-remetric-undo-2027-01-01T11-28-07.json`.
- `EN_MASTER_INDEX=false` → clean-väljad poodi EI kuvata (eraldi detsembri-otsus); seega reindeks/deploy polnud vaja.
- **Jääk 66 giveup** = struktuurselt väravat mitteläbivad (desc-konflikt, metricGate) → vajavad prompti-parandust, mitte korduvat jooksu. Eraldi töö.

---

## #2 — Tier A "428" viga — MIDA ANALÜÜS LEIDIS (loe ENNE regenit)

**"428" EI ole üks defekt. Jaguneb kaheks, ja üks pool EI OLE viga:**

| Alam | Arv | Mis see on | Tegevus |
|---|---|---|---|
| **Juhtiv "VEVOR " prefiks** | **376** | `description_et` algab "VEVOR …" (brändi-prefiks lekkis ET-kirjeldusse) | **PÄRIS viga** → strip |
| **VEVOR lause keskel** | **52** | ühilduvus-viide ("sobib VEVOR 31,8 cm höövlitele", "BlueDri ja VEVOR õhupuhastitele") | **EI ole viga → JÄTA** (sama reegel kui kesk-pealkirja VEVOR = ühilduvus, [[brand-agnostiline-ja-midtitle]]) |

### Regen on VALE tööriist selle jaoks — 3 tõendatud põhjust:

1. **Hash-guard skipiks kõik 428.** `content_gen_hash = hash(EN-allikas + GEN_VERSION)`. Need on juba cg-v1, sama allikas → hash kattub → `filterNeedsGen` skip → **tavaline `--write` ei kirjutaks midagi** (kui just versiooni ei bumbi/forci).
2. **Regen taastab imperiaalühikud.** DRY tõestas (tier-B näited): praegune meetriline ET → regen tõi tagasi "10 FT", "1/2 Ton", "30.5m" (punkt-kümnend). Metric-ET transform peaks JÄRGNEMA — lisa-samm, lisa-risk.
3. **LLM mittedeterminism.** Regen-väljund on iga jooksu erinev → VEVOR-strip pole garanteeritud (võib järgmisel jooksul tagasi tulla). Deterministlik strip on garanteeritud.

### Soovitus: **deterministlik juhtiv-brändi strip 376-le** (nagu title-strip, [3.5])
- Vaba (LLM-ita), garanteeritud, 0 imperiaal-riski, 0 hash-probleemi.
- **Bränd-teadlik `deriveBrandSlug` SSoT** (HARD #5 multi-feed: mitte VEVOR-hardcode — Powermat/KraftDele ka).
- **Backfill (376) + HOOK** (öine pipeline, delta, fail-loud) — HARD #5 mõlemad.
- 52 kesk-viidet EI puuduta.
- **Ootab GO** — see on uus transform (väike), mitte olemas-tööriista jooks. Title-strip muster olemas (`pipeline-strip-titles.mjs`), laiendan description_et-le.

---

## #3 — Tier B/C tõend (Tarmo otsustab — EI jooksnud)

**Baasfakt:** kogu korpus (20353) on juba `cg-v1` (mitte vana juuni-tõlge). "B=6458" oli eelmise sessiooni hinnang — **pole üheski raportis** → ei leidnud kinnitust. Ainsad mõõdetavad kvaliteedi-ämbrid peale tier A:

| Ämber | Arv |
|---|---|
| lühike desc_et (<120 tähte) | 161 |
| juhtiv-VEVOR title_et | 18 |
| ülejäänu (cg-v1, puhas) | ~19900 |

**10 juhusliku mitte-A toote DRY-võrdlus (praegune vs uus ET) → `reports/etregen-dry15.md`.** Kokkuvõte:

- **Praegune cg-v1 ET on juba puhas ja korralik.** Uus ET ≈ sama kvaliteet, ±sama pikkus (vana 149 / uus 156 tähte keskmiselt), 0 VEVOR-leket, 0 tõlkeviga kummaski.
- **Vahe = kosmeetiline parafraas**, mitte defekti-parandus. Nt "Liimpitskruvid"→"Puiduklambrite komplekt", "ketitõstuk"→"käsiketiturvits".
- **⚠️ REGEN REGRESSEERIB osal:** uus ET tõi tagasi imperiaal/punkt-kümnend, mille metric-ET oli juba parandanud:
  - "Käsitsi ketitõstuk 499 kg, G80 kett **3048 mm**" → regen: "…**10 FT**, **1/2 Ton**"
  - "Mini split … **30,5m**, 6,4/9,5mm" → regen: "**30.5m**, OD **6.4/9.5mm**"

**Järeldus:** B/C täis-regen = **marginaalne kosmeetiline võit + reaalne regressiooni-risk + ~$300 (batch) / ~$600 (realtime)** kogu korpusele. Ei soovita ilma selge kvaliteedi-eesmärgita. Kui siht on "värskem prompt", tuleks GEN_VERSION bumbida + metric-ET alati järele aheldada + väravad. **Tarmo otsustab.**

---

## #4 — Outlet-looja (TEHTUD, ei "oota GO")

- **"OOTAB GO" esines AINULT `MEMORY.md` indeks-real** (auto-mälu) — vananenud 29.12 plaani-seis. `kokkulepped.md` seda EI öelnud.
- Mälufail `outlet-looja-otsused.md` ise: "GO anti, ehitati, bug-fix 2026-12-30, osa 105/105 smoke'ist."
- **Parandatud:** MEMORY.md rida + kokkulepped.md outlet-rida märgitud DEPLOYED.
- **Päriselt lahtine (EI ole outlet-defekt):** oma-lao tarneviisid = placeholder-hind (399¢) kuni Montonio/kulleri päris-hinnad → Tarmo-sõltuvus (kokkulepped.md rida 40, juba teada).
