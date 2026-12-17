# Spetsitabel ↔ Item Dimensions ühiku-vastuolu — skänn (2026-12-17)

**Tarmo direktiiv step 3:** skänn kogu kataloog ET+EN — sama number eri ühikuga `metadata.specs` vs Item Dimensions (`metadata.dimensions`). Juur? Arvud + 5 näidet. >100 toodet → **raporteeri ENNE kirjutust.**

## Tulemus — 118 toodet (> 100 → ootab GO-d, EI kirjutatud)

- Skännitud: 19 232 toodet, kus on nii `metadata.specs` kui `metadata.dimensions` (18 404 mõlemad objektid).
- **Vastuolu: 118 toodet** — spec-välja `.v` (arv) langeb kokku Item Dimensions väärtusega, AGA `.d` kuva-ühik ≠ `dimensions.unit`.
- **ET+EN:** `metadata.specs` on ainus spetsi-struktuur (ET-võtmed; `specs_en`/`specs_et` ei eksisteeri, 0 toodet). Ühik (`mm`/`cm`) on keele-neutraalne → **viga ilmneb nii ET- kui EN-lehel samast `.d` väljast.**

### Konfidentsi-jaotus
| Tase | Tooteid | Kriteerium |
|---|---|---|
| **STRONG** (peaaegu kindel viga) | **63** | kümnend-arvu kokkulangevus, VÕI ≥2 väärtust sama toote dims-kolmikuga, VÕI võti sisaldab ühikut (`korgus_mm` dims=cm) |
| **WEAK** (võib olla juhus) | **55** | üksik täisarv-kokkulangevus (nt `7 m` ↔ dims.high=7cm) või range (`94–199 mm`) — arv langeb juhuslikult kokku |

### Ühiku-paarid (vale → õige)
`mm→cm: 117 · m→cm: 20 · cm→mm: 14 · m→mm: 2 · mm→m: 2` (valdav: mm valesti cm asemel)

## Juur — SPEC-EXTRACT (mitte tõlge)

`scripts/spec-extract-skus.mjs` (LLM) ehitab `metadata.specs = { key: {v, d} }`, kus
`d = "<arv> <unit>"` ja `unit` tuleb per-L3 mallist (`f.unit`). **LLM/mall määrab dimensioonivälja ühiku valesti** (nt võtab `mm` feed-atribuudi nimest `korgus_mm`), AGA `.v` arvväärtus on õige ja langeb kokku autoriteetse `metadata.dimensions` väärtusega (cm).
- **Tõend tõlke VÄLISTAMISEKS:** arvud on muutmata, `.v` == dims-väärtus; tõlge ei muuda numbreid ega ühikuid; specs on üks jagatud struktuur (pole eraldi EN-specs).
- **Tõend spec-extract KASUKS:** paljudel vigastel võtmetel on ühik nime SEES (`korgus_mm`, `laius_mm`, `sügavus_mm`), samal ajal kui `dimensions.unit=cm` → mall/LLM võttis ühiku atribuudi-nimest, mitte tegelikust mõõdust.

## 5 näidet (STRONG)
1. `prod_01KNXX7YZXETY6K75HWCNCCB9S` dims `{18.9×36.5×16.5 cm}` → `korgus_mm.d="18.9 mm"`, `leuade_laius_mm.d="16.5 mm"` (peaks cm)
2. `prod_01KNXXDCMD1RSKBZBMXP5HDJ0R` dims `{5.3×77.5×61.7 cm}` → `laius_mm="61.7 mm"`, `korgus_mm="77.5 mm"`, `sügavus_mm="5.3 mm"` (kõik 3 = cm)
3. `prod_01KNXX7M6VZV5VFTTX2BBHMM0Q` dims `{152×36×26 cm}` → `mootmed_laius="26 mm"`, `mootmed_korgus="152 mm"`, `mootmed_sygavus="36 mm"` (kõik cm)
4. `prod_01KNXX7YZYPE3JPTS3W30YYVFZ` dims `{203.2×109.2×114.3 cm}` → `kogumahud_mm="203,2 mm"`, `parempikkus_mm="114,3 mm"` (cm)
5. `prod_01KNXX79FE7D561S6N30E18N0Y` dims `{64.8×104.1×55.9 cm}` → `laius="55,9 mm"`, `pikkus="104,1 mm"` (cm)

(baking-dish `prod_01KNXXK20KBMPV56AYM969EYZT` — step-2 FAIL juhtum — kuulub samasse pilti: `sügavus.d="7.9 mm"` vs dims.high=7.9 cm.)

## Ettepanek — deterministlik juur-fix ($0, EI LLM)

**Reconcile-pass** (uus moodul, SSoT): iga spec `{v,d}` kirje puhul, mille `.v` langeb kokku `dimensions` väärtusega JA `.d` pikkus-ühik ≠ `dimensions.unit` → **kirjuta `.d` ümber autoriteetse `dimensions.unit`-ga** (säilita arv; re-deriveeri imperiaal-konversioon kui oli).
- **Juhuse-kaitse (HARD#6 ohutu vaikimisi):** paranda AINULT STRONG (kümnend / ≥2 väärtust / võti-ühik). WEAK (üksik täisarv, range) → **EI puutu + signaal backlog'i** (vale "7 m"→"7 cm" oleks regressioon).
- **BACKFILL:** 63 STRONG toodet (undo-ledger).
- **HOOK (HARD#5):** sama reconcile-pass pipeline'is PÄRAST spec-extract sammu, delta-SKU-de peal, fail-loud.
- **Deploy:** backfill DB `metadata.specs` + **Meili reindeks** (Meili kannab `compare_specs = meta.specs` → PDP näeb). Struktuur ei muutu → ainult reindeks.

## Otsus vajab Tarmo GO-d (>100 reegel)
- **Skoop:** (A) ainult 63 STRONG (soovitus — ohutu, juur-kindel) · (B) kõik 118 koos juhuse-kaitsega (55 WEAK jääks nagunii puutumata → praktikas = A) · (C) muu.
