# Dims feed-veergude TÄHENDUS — deterministlik hüpoteesi-test (2026-12-16)

> Tarmo nõue (2026-12-16): ENNE null-valikut testi deterministlikult (tasuta), kas VEVOR feed
> `metadata.dimensions` (High/Wide/Long) = **PAKEND** või **TOODE**. Otsus numbrite järgi.

## Meetod

Kogu dims-korpus (19 144 published toodet, millel `metadata.dimensions` sane). Iga toote
title + kirjeldus + sanitized + specs skännitakse `A×B×C unit` kolmikute järele; iga kolmik
klassifitseeritakse eelneva ~45 tähe konteksti järgi:

- **PACKAGE** = `box|carton|pack|packing|package|packaging|parcel|crate|shipping|gift`
- **PRODUCT** = `product|overall|assembled|unfold|expand|erected|working|item|external|whole|net`

Kolmik normeeritakse sorteeritud mm-i, võrreldakse feed-veergudega (`mdToMm`) lävel **±5%**.

## Tulemus

| Tekstisilt | tooteid | feed-veerud klapivad (±5%) | määr |
|---|---:|---:|---:|
| **PRODUCT / Overall** | 10 288 | 8 045 | **78,2%** |
| **PACKAGE / Packing** | 605 | 241 | 39,8% |

Mõlema sildiga tooted (müra-kontroll, n=290): feed ≈ product-ainult 24,5%, package-ainult 19,7%,
kumbki/mõlemad 55,9% (mitu kolmikut, ±5% matchib mõlemat kui lähedased).

**UNIFORM_BIGGER (15.12 audit, 1 775 toodet)** = feed ~1,2× ühtlaselt suurem kui tekstis olev
neto-toode → neil feed = **karton/pakend**. AGA need klassifitseeriti *just seetõttu, et neil ON
võrdlev tekstikolmik* → nad EI ole `md_unconfirmed_nocand` (0 teksti), lähevad niikuinii
kohtuniku (md_unconfirmed) või determinist-replace (branch A) kaudu.

## Otsus (Tarmo reegel)

> `feed ≈ toode (>70% klapib Product Size'iga) → variant 1`

**78,2% > 70% → VARIANT 1.** Feed-veerud ON valdavalt toote välismõõt. Seega:

- `md_unconfirmed_nocand` (7 610 toodet, md sane, **0 tekstikandidaati = pole kahtlast silti**)
  → **keep** (feed = tootemõõt, pole vastu-signaali). MITTE null.
- `md_unconfirmed` (2 474, on konkureeriv raw-kolmik, mis md-ga lahkneb) → endiselt **kohtunik**
  (loeb specs+kirjeldust) → fail-closed null kui ebakindel. UNIFORM_BIGGER satub siia.
- Determinist branch A (allowlistitud PRODUCT-silt olemas) → keep/replace muutumatu.

## Mõju (det-tally, uus vs vana deny-by-default)

| | vana (deny-by-default) | uus (variant 1) |
|---|---:|---:|
| keep | 8 091 | **15 701** |
| judge | 10 930 | **3 320** |
| replace (det) | 123 | 123 |
| **projekteeritud null (peida)** | **~4 723** | **~461** |

Vana loogika oleks peitnud ~4 262 feed-struktuurset tootemõõtu VALESTI (0 vastu-signaali).
Variant 1 peidab ainult tõeliselt mitmetähenduslikud (konkureerivad tekstimõõdud / multi-label konflikt).

## Jõustus

`scripts/lib/dims-reconcile.mjs` branch B (reconcileDimsDet) — `md_unconfirmed_nocand` → `keep`.
Determinist + kohtunik + fail-closed muidu muutumatu. SSoT → sama backfill + öine hook.
