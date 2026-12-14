# P11 — Toote handle-muutuse 301-uuring (2026-12-14)

Read-only uuring k33g staging-DB vastu (suffix 20261214T134436). Kirjutamist EI tehtud.

## 1. Zombie-koristus (363 toodet) → 301 EI OLE vaja

- `reports/zombie-undo-20261214T102025.csv` = 363 kustutatud toote undo-snapshot (deleted_at 2026-04-19).
- DB-s praegu **0 soft-kustutatud toodet** (zombie'd on hard-kustutatud / dup-koristus eemaldas duplikaadid).
- CSV-i 363 handle'it vs elus (`deleted_at IS NULL`) tooted:

| kontroll | tulemus |
|---|---|
| zombie handle'id | 363 (unikaalsed) |
| **elus-kaksikuga** (URL jääb elama) | **363 / 363** |
| surnud URL (ilma kaksikuta) | **0** |

- Iga zombie oli **duplikaat** — koristus jättis ühe elus-koopia SAMA handle'iga alles (nt zombie `prod_01KP6FANYQ…` → elus `prod_01KPJV4Z63…`, sama handle, published, sama loomispäev).
- **Järeldus: zombie-koristuse tõttu ei kao ükski URL → 301 pole vaja.**

## 2. Toote handle on feed-torus MUUTUMATU

- `makeHandle(sku, title)` = `{title-slug-70}-{sku-slug}` — sõltub pealkirjast.
- AGA `updateProduct()` (import-vevor-feed.mjs) **EI kirjuta handle'it** update'il — ainult status/thumbnail/metadata/images/categories/price. Pealkirja-transformid (VEVOR-strip, title_et) lähevad `title`/`metadata`-sse, **mitte handle'isse**.
- Kinnitatud: ükski muu skript (en-pack, outlet, classify, l3-create) ei muuda toote handle'it — kõik vasted on **kategooria**-handle'id.
- **Järeldus: tavapärases töös toote handle ei muutu kunagi → 404-riski ei teki.**

## 3. AINUS handle-muutja = `split-spu-groups.mjs` → LATENTNE 404-BUG

- SPU-grupi splittimisel kustutatakse vana (koond)toode, luuakse uued per-variant tooted uue handle'iga.
- Skript **salvestab redirecti** `slug_redirect` tabelisse (`from_slug=vana-toote-handle → to_slug=uus-toote-handle`, reason='merge').
- **PROBLEEM:** middleware `categorySlugRedirect()` rakendab `slug_redirect`-i AINULT prefiksitele `/kategooriad/` ja `/haru/` — **MITTE `/toode/`**. Seega toote-handle `slug_redirect`-is on **surnud kood** — `/toode/{vana-handle}` annab 404.
- Praegu DB-s: `slug_redirect` 628 rida, millest 0 on toote-kujulised (kõik 38 "pikka" on v4-* kategooria-handle'id). → split-spu pole seda DB-d puudutanud / redirecte ei tekkinud.
- **Järeldus: latentne bug** — kui split-spu (või tulevane re-slug) jookseb, vana toote-URL 404-ib vaikselt (SEO-kadu). Praegu ei ole käivitunud.

## Soovitus — ehita puuduv lüli (301 `/toode/{vana}` → `/toode/{uus}`)

**Disain (eelistatud — eraldi tabel + middleware-haru):**
1. **DB:** uus tabel `product_handle_redirect(from_handle text PK, to_handle text NOT NULL, reason text, created_at timestamptz default now())`.
2. **Hook (HARD RULE #5):** split-spu-groups kirjutab toote→toote muutuse SIIA (mitte `slug_redirect`-i); iga tulevane toote re-slug sama tee. Backfill: pole vaja (0 muutunud handle't täna).
3. **Generaator:** `export-slug-redirects.mjs` lisab uue `productHandleRedirects` kaardi generated-JSON-i.
4. **Middleware:** uus `productHandleRedirect()` — `/toode/{vana}` → 301 `/toode/{uus}`, jookseb ENNE olemas-`productSlugRedirect`-i (toode→kategooria). Locale-agnostiline (HARD RULE #14).
5. **Chain:** kui `/toode/{vana}` → uus toode mis ise hiljem kustutati → olemas product→category redirect katab. ( ketikaitse.)
6. Deploy: 4-sammu pole vaja (ainult middleware+JSON) → build+redeploy. Smoke X/X (HARD RULE #13).

**Alternatiiv B:** laienda olemas `product_redirect` tabelit veeruga `to_product_handle` (NULL=kategooria, väärtus=toode). Vähem tabeleid, aga segab kaks semantikat.

---

## 4. TÄIENDUS (Tarmo nõue, enne deploy'd) — grep KÕIK handle-muutjad + turvavõrk

### Grep-audit: KÕIK kohad, mis muudavad `product.handle`

| Koht | Muudab product.handle? | Redirect-helper? |
|---|---|---|
| `scripts/split-spu-groups.mjs` | JAH — SPU-split re-slugib (vana koond-handle → uus per-variant) | ✅ `recordProductHandleRedirect()` (rida 350, reason="merge") |
| `scripts/import-vevor-feed.mjs` `createProduct`/`createProductFromGroup` | EI (loob UUE toote uue SKU-ga — pole handle-MUUTUS) | pole vaja (uus toode, mitte muutus) |
| `scripts/import-vevor-feed.mjs` `updateProduct()` | EI — ei kirjuta `handle`-it (ainult status/thumbnail/metadata/images/categories/price) | — |
| `backend/src/scripts/import-feed*.mjs` (v1-legacy/import-feed/v2) | EI (loovad UUSI tooteid; pole aktiivne importer) | pole vaja |
| `pipeline-apply-metric-et.mjs`, en-master, title-strip, glossary, sisu-gen | EI — loevad `handle`-it, kirjutavad title/metadata/specs | — |
| Admin API route'id (`backend/src/api`) | EI — ükski ei kirjuta product.handle | — |
| `scripts/migrations/*` | EI — ükski ei `UPDATE product SET handle` | — |
| Raw SQL `UPDATE product SET handle` | **0 esinemist kogu repos** | — |

**Järeldus:** ainus toote-handle MUUTJA = `split-spu-groups.mjs`, ja see on **SSoT-helperiga ühendatud** (✅). Kõik muu loob uusi tooteid (pole muutus) või ei puuduta handle'it.

### Turvavõrk (HARD RULE #6: masin ise + Telegram + undo)

Kui tulevikus mõni UUS skript/admin/käsitsi-SQL muudab handle'it helperit MÖÖDA → öine kontroll püüab:

- **`scripts/check-handle-drift.mjs`** — võrdleb tänast `product.handle`-seisu eilse snapshot'iga (`/opt/eumotors-tasks/reports/handle-drift-snapshot.json`). Surnud vana handle (ükski elus toode ei kasuta) + puuduv redirect → lisab turvavõrk-301 (`reason='drift-safety-net'`) + Telegram + undo-SQL teates.
- **SSoT:** kirjutab `buildProductHandleRedirectSQL()` kaudu (slug-redirect.mjs) — SAMA 3-sammu loogika kui `recordProductHandleRedirect()`, literaal-SQL-ina (host-side docker-exec, pole node pg-klienti).
- **Puhas loogika** `scripts/lib/handle-drift.mjs` (`computeHandleDrift`) — IO-vaba, **10 unit-testi rohelist**. Jagatud-handle (vana endiselt elus) → EI redirecti (nagu zombie-leid).
- **Hook:** `import-pipeline.sh` **[7.7]** (pärast reindeks, mitte-fataalne HOIATUS, jookseb ka krediit-degrade'il). Pipeline hoiab juba stack-lukku (`XL_STACK_LOCK_HELD=1` → node acquire re-entrant no-op).
- **Tõestus:** DRY k33g vastu → bootstrap (20050 toodet) → 0 triivi muutumatul → sünteetiline triiv (surnud vana handle) tuvastatud, DRY ei kirjutanud.

**Kiht-kaitse kokkuvõte:** (1) PEAMINE = `recordProductHandleRedirect()` iga helperit-kutsuva muutja juures · (2) TURVAVÕRK = öine drift-kontroll helperit-möödunud muutustele · (3) NÄHTAVUS = Telegram + undo.
