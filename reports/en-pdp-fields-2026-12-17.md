# EN PDP väljade allikas-tabel (2026-12-17)

Allikas: `storefront/app/api/product/[handle]/route.ts`. Locale = `en`.
**CLEAN** = EN-master puhastatud väli (`*_en_clean`), **väravaga** `EN_MASTER_INDEX==='true'` (gate off → clean ei jõua PDP-sse, fallback toorele — identne Meili-indeksi käitumisega). **TOORES** = VEVOR feed-sisu.

| PDP-väli | EN allikas (eelistus) | Toores / Clean | Märkus |
|---|---|---|---|
| `localizedTitle` | `title_en_clean` → `title` → `title_en` | **CLEAN** (gate), fallback toores `product.title` | juba OK (rida 217–220) |
| `localizedDescription` (lühi) | `description_en_clean` → `description` → `description_en` | **CLEAN** (gate), fallback toores | juba OK (rida 222–225) |
| **`mainDescriptionHtml` (pikk)** | **`description_en_clean`** → `product.description` → `feedEntry.descriptionHtml` → sanitize | **CLEAN** (gate), fallback toores | **PARANDATUD 17.12** — oli varem alati TOORES (`product.description`); clean käigus → sanitize clean'i, toores fallback → pre-arvutatud `sanitized_description` |
| `sellingPoints` | `metadata.selling_points` (või `feedEntry.sellingPoints`) | **CLEAN** | ainus juba-puhas EN-väli (proosa, CLAUDE.md); EN-is tõlget pole |
| `richDescription` | `sanitized_rich_description` (re-sanitize) → toores `rich_description` (VEVOR-stripitud) | **TOORES** | clean-varianti EI ole genereeritud → jääb toores VEVOR rich-HTML |
| `specs` (tabel) | `metadata.specs`/`parseSpecs(description)` + struktuursed (dimensions/weight) | **TOORES** (väärtused) | sildid hardcoded `locale==='et'?…:…` → **item 4** (HARD #14 rikkumine) |
| `compareItem.title` | = `localizedTitle` | **CLEAN** (gate) | |
| `compareItem.specs` | `metadata.specs` (kanoonilised) | **TOORES** (metric väärtused) | item 4 |
| `brand` / `brandName` | `meiliHit.brand` / `brand_name` | N/A | bränd-agnostiline SSoT |
| `images` | thumbnail + `gallery_images` | N/A | |
| `priceFormatted` / `priceAmount` / omnibus | Meili `price` / `sale_price` / `omnibus_ref_price` | N/A | |
| `productTypeTrail` / `breadcrumbItems` / `categoryName` | SSoT taksonoomia (`getBreadcrumbTrail(…, locale)`) | N/A | kat-tõlked DB SSoT (locale-rida) |

## Kokkuvõte
Pärast 17.12 paranduse: **kõik 3 tekstivälja, millel on clean-variant (title, lühi-kirjeldus, pikk mainDescription) eelistavad nüüd clean'i** (EN_MASTER_INDEX väravaga), fallback toorele.
- **Clean:** `localizedTitle`, `localizedDescription`, `mainDescriptionHtml`, `sellingPoints` (juba puhas).
- **Toores (pole clean-varianti):** `richDescription`, `specs`-väärtused.
- **Edasi (item 4):** spec-tabeli SILDID keeleprofiilist (praegu hardcoded ET/EN ternaar); `qa-lang-leak` laiendus spetsidele + kirjeldustele.
