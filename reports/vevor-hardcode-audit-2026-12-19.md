# VEVOR-kõvakoodi audit — tarnija-sõltumatus (HARD RULE #5) · 2026-12-19

> Tarmo tellimus: mis on praegu VEVOR-spetsiifiliselt kõvakoodis vs tarnija-SSoT-ist. Tarnijad: VEVOR, BlackTools, KraftDele, GEKO, tulevased. Uus tarnija = adapter + konfiguratsioon, MITTE koodimuudatus.

## Põhijäreldus

Repos on **KAKS paralleelset feed-teed:**

1. **PUHAS, tarnija-agnostiline tee (olemas, aga enamjaolt EI ole tootmises juhtmega ühendatud):** `config/suppliers.yaml` + `scripts/lib/cost-engine.mjs` + `pricing-engine.mjs` + `backend/src/feeds/adapters/vevor.mjs` + `normalize.mjs` + `backend/src/data/feeds.yaml` + `brand-derive.mjs`/`brand-strip.mjs`. See pool ON adapter+konfiguratsioon.
2. **TOOTMISES JOOKSEV tee, mis on VEVOR-kõvakoodis:** `build-vevor-feed-cache.mjs` → `vevor-feed-cache.json` → `feed-stock.mjs` / `sync-medusa-inventory.mjs` / `import-new-drafts.mjs` (öine `import-pipeline.sh`) + legacy `feed-sync.sh` → `import-vevor-feed.mjs`. **See tee EI tarbi feeds.yaml adapterit ega suppliers.yaml field_map'i.**

**Suurim tõke:** ühtne tarnija-identiteedi võti = `metadata.vevor_sku` (+ lame `vevor-feed-cache.json`, `bySku` toore SKU-ga ilma tarnija-prefiksita). Laiali ~40 skriptis. **See on segaostukorvi / mitme-tarnija laoseisu-värava tegelik arhitektuuri-blokeerija.**

## TÕELISED lüngad (takistavad uut tarnijat) — ~16

| Fail:rida | Kõvakoodis | Soovitus |
|---|---|---|
| `build-vevor-feed-cache.mjs:11-12` | FEED_PATH/OUTPUT `vevor-571.xlsx`/`vevor-feed-cache.json` | per-tarnija cache `<id>-feed-cache.json` või prefiksitud võtmed |
| `build-vevor-feed-cache.mjs:40-118` | VEVOR xlsx veerunimed kõvakoodis (teine paralleelne parser, ei kasuta adapterit/field_map) | kutsu `feeds/adapters/<id>.mjs` või loe `field_map` suppliers.yaml-ist |
| `build-vevor-feed-cache.mjs:146-147` | `bySku[entry.sku]` lame map, toore SKU-ga, pole tarnija-namespace'i | prefiksi SKU (`normalize.namespaceSku` `VV-`/`PM-`) → kollisioon muidu |
| `feed-stock.mjs:34-35` | churn/OOS loeb AINULT `meta.vevor_sku`; muu tarnija ei lähe kunagi OOS-i | üldistatud `meta.supplier_sku` + `source` |
| `sync-medusa-inventory.mjs:42` | `FEED_CACHE_PATH` default `vevor-feed-cache.json` | itereeri üle aktiivsete feedide / prefiksitud cache |
| `sync-medusa-inventory.mjs:104-106` | `vevorSku=meta.vevor_sku`; `feedManaged=vevorSku===sku` | `supplier_sku` + `source` põhine |
| `sync-medusa-inventory.mjs:77-82` | eeldab TÄPSELT 1 `stock_location` (katkeb muidu) | per-tarnija asukoht (Powermat stock EE nõuab >1) |
| `import-vevor-feed.mjs:34-35` | FEED_PATH/URL `vevor-571.xlsx` / S3 `business/571` | loe feeds.yaml `url`/`local_path`/`adapter` |
| `import-vevor-feed.mjs:61` | `PRICE_SUPPLIER="vevor"` konstant | tarnija feed-konfist (hinnamootor ise juba per-tarnija) |
| `import-vevor-feed.mjs:214,~466` | veerunimed `MAP(...)`/`after coupon price`; thumbnail-loogika | suppliers.yaml `field_map` / adapter |
| `import-vevor-feed.mjs:625-631,703-709,804-808` | `external_id:"vevor:"+sku` + `vevor_sku/upc/link/product_type/spu` metadata | **üldistatud `supplier`/`supplier_sku`/`source` skeem (PÕHILINE)** |
| `import-new-drafts.mjs:40` | `CACHE_PATH` default `/data/vevor-feed-cache.json` | per-feed / prefiksitud cache |
| `import-new-drafts.mjs:85-89` | kirjutab `vevor_sku/upc/...` uutele draftidele | `supplier_*` metadata + `source`/`supplier_sku` |
| `feed-bulk-price.mjs:21-22` | `vevor-571.xlsx`; `MARKUP=1.15` LAME (eirab suppliers.yaml astmeid) | vii `pricing-engine`-ile |
| `feed-bulk-price.mjs:60-66` | SQL `WHERE metadata->>'vevor_sku' IS NOT NULL` | `supplier_sku` põhine |
| `feed-sync.sh:31,80,173-203` | FEED_URL kõvakoodis; inline JS loeb `vevor-feed-cache.json` | legacy — ühtlustada/arhiveerida |
| `pipeline-strip-titles.mjs:93-94,132` | SELECT loeb ainult `vevor_sku/product_type/upc`, ei vali `source`/`supplier_sku` → deriveBrandSlug saab muu tarnija puhul null | lisa `source`+`supplier_sku` päringusse (strip ise juba brand-aware) |

## Kahjutu / sõnastus / aegunud-surnud (EI takista) — ~10

- `import-vevor-feed.mjs:481-487` VEVOR-bänner-regex (ei rakendu teistele) → vii adapterisse.
- `import-new-drafts.mjs:47,64` `PRICE_MARKUP=1.15` platshoidja (samm [5] reprice asendab) → jätta.
- `import-feed-v2.mjs` / `import-feed.mjs` — **surnud kood** (import-pipeline.sh:130 ütleb, et asendatud) → eemaldada.
- `sync-vevor-feed.ts` no-op · `spec-extractor.mjs`/`filter-profiles.mjs` kommentaarid · `adapters/vevor.mjs` veerunimed (adapteri ÕIGE roll).
- ⚠ `adapters/vevor.mjs:25` loeb `Price`, cache-builder loeb `MAP` → sisemine ebakõla, ühtlustada.

## Mis juba hästi (tarnija-SSoT kate)

`suppliers.yaml` + `cost-engine.mjs` + `pricing-rules.yaml` = täielik per-tarnija hind/kulu/discount/fx/markup (Powermat šabloon valmis, `supplier:`-tingimused). `brand-derive.mjs`/`brand-strip.mjs` tõeliselt bränd-agnostilised (`VV-/PM-` + `source`, tundmatu→null). `normalize.mjs` kollisioonivaba `namespaceSku`/`makeHandle`. `feeds.yaml` korralik multi-feed registri SSoT. `feed-stock.mjs` + `pricing-engine` LOOGIKA geneeriline — ainus VEVOR-sõltuvus = identiteedi-võti + cache-tee.

## Prioriteet üleviimiseks (= tarnija-mootori eeltöö)

1. **`vevor_*` metadata → `supplier_*` + `source`/`supplier_sku`** üle importerite + `feed-stock.mjs` + `sync-medusa-inventory.mjs` (**#1 blokeerija**).
2. Cache per-tarnija või prefiksitud `bySku`.
3. Juhtmesta `feeds.yaml` adapter aktiivsesse cache-builderisse (lõpeta kahe paralleelse tee dubleerimine).
4. `sync-medusa-inventory.mjs` mitme-asukoha tugi.
5. Title-strip juba brand-aware — lisa vaid `source`/`supplier_sku` SQL-päringusse.

> **Segaostukorb (su parandus #2) sõltub punktist 1** — ilma üldistatud `supplier_sku`/`source` identiteedita ei saa tellimust tarnija kaupa jagada ega laoseisu-väravat muule tarnijale rakendada.

*Koostatud: 2026-12-19, koodi-skänn. Ei muudetud koodi.*
