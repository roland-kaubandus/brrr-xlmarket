# Dimensiooni-allika konflikti audit (metadata.dimensions)

> 2026-12-15 · READ-ONLY uurimine · Tarmo direktiiv "JUURPÕHJUS = import-parser, raporteeri 1–3 ENNE parandust"
> Ajend: EN-master re-audit 50 leidis record-stand `prod_01KNXXHNXHK08284ET6T0RPRSV` clean "87 × 43.5 × 15.5 cm" vs allikas "Size: 1133 × 360 × 765 mm".

---

## 1. JUURPÕHJUS — EI OLE regex-parse-viga. On **feed-allika konflikt.**

Import EI parsi kunagi "Size:" rida. Ta loeb VEVOR XLSX **struktuursed veerud otse**
([import-vevor-feed.mjs:248-251](../scripts/import-vevor-feed.mjs#L248-L251)):

```js
dimensionHigh: parseFloat(r["High"]) || null,
dimensionWide: parseFloat(r["Wide"]) || null,
dimensionLong: parseFloat(r["Long"]) || null,
dimensionUnit: String(r["goods_size_unit"] || "cm").trim(),
```

Nii et **"1133×360×765 mm" EI muutunud "87×43.5×15.5 cm"-ks.** Need on KAKS sõltumatut feed-välja:

| Väli | Allikas | record-stand väärtus |
|---|---|---|
| `metadata.dimensions` | VEVOR veerud `High`/`Wide`/`Long`/`goods_size_unit` (verbatim) | `15.5 × 43.5 × 87 cm` |
| "Size: …" tekstis | VEVOR `Product description` vabatekst (importi EI loe) | `1133 × 360 × 765 mm` (= 113.3 × 36 × 76.5 cm) |
| `specs.dimensions_height` | tekstist parsitud (spec-extractor) | `765 mm` ✓ (õige kõrgus) |

**Ükski aritmeetika ei vii ühest teise** (113.3≠87, 36≠43.5, 76.5≠15.5). VEVOR-i struktuursed veerud
on selle SKU jaoks lihtsalt **vale/nihkes**. Meie enda kaks välja on isegi omavahel vastuolus:
`specs.dimensions_height = 765 mm` vs `dimensions.high = 15.5 cm (=155 mm)`.

**Järeldus:** "parseri viga" meie koodis EI OLE — import kopeerib feedi täpselt. Viga on **usaldada
VEVOR-i struktuurseid veerge toote-mõõduna**, kui need on ebausaldusväärsed. Parandus = sama kuju
nagu HARD RULE #5: ära usalda veerge pimesi → sobita kirjelduse "Size:" reaga → konflikti korral
otsusta autoriteet (või jäta + signaal, fail-closed).

---

## 2. DETERMINISTLIK SKÄNN — kogu kataloog (19 219 toodet, millel `metadata.dimensions`)

Võrdlus: `metadata.dimensions` (mm-i, sorteeritud) vs KÕIK kirjeldusest leitud "Size:"-kolmikud
(`extractDimsFromRaw`, mm-i). Parim-sobiv raw valitakse telg-suhte järgi.

| Klass | Arv | % kõigist | Tähendus |
|---|---:|---:|---|
| **EXACT** (≤3%) | 89 | 0.5% | md = kirjeldus täpselt |
| **NEAR** (≤10%) | 558 | 2.9% | ümardus/mõõtevahe |
| **UNIFORM_BIGGER** (md ~1.1–1.4× ühtlaselt) | 1 775 | 9.2% | **md = karton/pakend, raw = neto-toode** (legitiimne vahe) |
| **UNIFORM_SMALLER** | 111 | 0.6% | md ühtlaselt väiksem |
| **MODERATE** (spread 1.18–1.6) | 3 395 | 17.7% | mitte-ühtlane, osa karton-laadne, osa viga |
| **GARBLED** (spread > 1.6) | **5 696** | **29.6%** | **teljed ebajärjekindlad — record-standi klass** |
| RAW_SUSPECT (raw = riba/leht/pindala, mitte kast) | 897 | 4.7% | raw ise ebausaldusväärne |
| NO_RAW (võrreldavat "Size:" kolmikut pole) | 6 698 | 34.9% | md on ainus allikas, ei saa kontrollida |

**Peasõnum:** ainult **0.5% ühtib täpselt**; ~0.8% ≤10%. **md ja kirjeldus ei ole praktiliselt
kunagi sama allikas.** See TÕESTAB, et `metadata.dimensions` ei tulene kirjeldusest ja kaks allikat
lahknevad süstemaatiliselt.

**⚠️ Deterministika üksi EI OTSUSTA, kumb pool on vale.** GARBLED segab kaht asja:
- *md vale* (record-stand: high 15.5 vs 76.5 cm) — tõeline andmeviga;
- *raw vale* (nt md "46×36×20 cm" vs raw "6100×3040×850 mm" = 6 m → raw on katvus-/koostepindala, mitte kast).

Samuti: struktuursete veergude TÄHENDUS on feed-üleselt ebajärjekindel — vahel karton (1775×),
vahel neto, vahel praht. Seepärast on vaja **LLM-kohtunikku täis-allikaga** (Tarmo samm 2), et valida
tõeline toote-mõõt — nüüd põhjendatud ANDMETASANDIL, mitte ainult teksti-tasandil.

`specs.dimensions_*` ristkontroll: ainult **28 / 19 219** tootel on nii `dimensions` kui
`dimensions_height` → liiga hõre skaala-kontrolliks (25/28 konfliktis).

---

## 3. MÕJU — kus `metadata.dimensions` kuvatakse/kasutatakse

| Pind | Kasutab dims? | Klient näeb? | Viide |
|---|---|---|---|
| **PDP spetsitabel "Mõõdud (K×L×P)"** | **JAH** | **JAH — ET ja EN, LIVE** | [route.ts:283-293](../storefront/app/api/product/[handle]/route.ts#L283-L293) |
| spec-extractor → `length/width/height_cm` | JAH | kaudselt (võrdlus/filtri-spetsid) | [spec-extractor.mjs:119-130](../backend/src/filters/spec-extractor.mjs#L119-L130) |
| EN-master clean tekst (GEN kopeerib md) | JAH | JAH kui flip | — (fabrikatsiooni-klass) |
| JSON-LD (`JsonLdProduct`) | **EI** | — | dims-välju pole |
| Hind / tarne | **EI** | — | pricing/cost-engine ei viita dims-ile; tarne = kaalu-põhine |
| osta.ee / Facebook / Google feed | **EI** | — | MetaPixel + feedid dims-i ei kasuta |

**Vastus Tarmo küsimusele "kas ET kliendid näevad praegu valesid mõõte?" → JAH.**
record-stand ET-leht näitab praegu **"15.5 × 43.5 × 87 cm"** (K×L×P) — vale, sõltumatult EN-flipist.
Ulatus: ~29.6% GARBLED + osa MODERATE-ist on potentsiaalselt vale kuva (täpne arv vajab kohtunikku).
Hea uudis: mõju on piiratud **ühe kuva-pinnaga** (PDP spetsitabel + võrdlus) — **mitte** hinnas, tarnes,
JSON-LD-s ega välisfeedides.

---

## 4. EDASINE PLAAN (Tarmo direktiiv — EI veel teosta, ootab GO)

1. **Import-hook (SSoT):** importi dims-samm sobitab veerud kirjelduse "Size:"-reaga; konflikt →
   fail-closed (eelista labeldatud "Size:"/"Product Size:" rida kui usaldusväärne; kahtlus → jäta
   olemasolev + signaal). Sama transform backfill + öine hook (HARD RULE #5).
2. **Backfill dims allikast:** deterministlik + LLM-kohtunik (täis-allikas: dimensions-JSON + raw Size +
   specs) otsustab tõelise toote-mõõdu; fail-closed. Undo-ledger + stack-lock + Telegram.
3. **Re-GEN AINULT konfliktiga toodete tekstid** (EN clean; ET kui mõjutatud) parandatud dims-iga.
4. **Re-audit 50 → 0 fabrikatsiooni → flip** (Tarmo otsustab flipi).

**Märkus samm-1 (eelmine sessioon):** `extractDimsFromRaw` + `cleanUser` juba commit'itud
(v4 `ff0f76a4` / main `3de74532`) — söödab GEN-ile ka raw Size-rea. Kahjutu (parandab GEN-i sisendit),
AGA EI lahenda andmeviga: raw Size on ise vahel ebausaldusväärne (RAW_SUSPECT 897). Päris-parandus =
samm 1–2 ülal (andmeallikas enne teksti).
