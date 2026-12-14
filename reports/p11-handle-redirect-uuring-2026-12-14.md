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
