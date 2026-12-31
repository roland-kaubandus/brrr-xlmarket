# Detailplaan: Järk 1a (profiili-telg, lao-minimaalne) + Järk 2 (Kiht 2 ladu)

> **PLAAN. Midagi EI ole ehitatud.** Täiendab [multi-riik-ladu-audit-2026-12-31.md](multi-riik-ladu-audit-2026-12-31.md).
> Tarmo järjekord (2026-12-31): **1a (lao-minimaalne profiil) → 2 (Kiht 2 ladu) → 3 (feed+esimene tarnija) → 4 (ülejäänud profiil)**.
> **Iga plokk = eraldi deploy + smoke 91+/91+** (HARD #13, mitte suur pauk). Iga DB-migratsioon stack-luku all (HARD #9), käsitsi `docker cp + psql -f ON_ERROR_STOP` (konvention kinnitatud, järgmine nr = **035**).
> Märge: **[tõendatud]** = koodist loetud · **[kontrollimata]** = hinnang/oletus.

---

## JÄRK 1a — Profiili-telg (ainult see osa, mida ladu vajab)

**Skoop (Tarmo):** KM riigi järgi · saidi/region ID profiilist · laoasukoht↔sait · juriidilise isiku väli · 'eur' literaalid → profiilist · company identity de-dup (C5). **Ei** sisalda 330 ternaari / juriidika / SEO / Europe-Tallinn (= järk 4).

### 1a.0 — Arhitektuuri-otsus: SAIDI/RIIGI profiili telg (eraldi keele-profiilist)
Praegu KM elab **keele**-profiilil (`config/locales/*.json → vat`) — et JA en mõlemad EE 24%. [tõendatud: `et.json:14-18`, `locale-profile.ts:22-23`]. Tarmo: **KM tuleb RIIGIST, mitte keelest.** → lisandub **saidi-profiili telg** keele-profiili KÕRVALE, täpselt sama tõestatud mustriga (SSoT JSON → generator → committed .ts + .json; vrd `gen-locale-profiles.mjs` [tõendatud]).

- **Keele-profiil** (`locales/*.json`) jääb AINULT keel+vorming (number, units, specLabels, intlLocale). `vat` sealt **loetamatuks** (vestigiaalne kuni järk 4, siis eemaldada).
- **Saidi-profiil** (`sites/*.json`) = riik+sait: `vat`, `currency`, `regionId`, `warehouse`, `company`, `timezone`, `legalKey`, `languages`.

### 1a.1 — Uued failid
| Fail | Roll |
|---|---|
| `config/sites/ee.json` | **SSoT** — EE-saidi profiil |
| `config/sites/es-test.json` | **TEST-saidi profiil** (riik ES, KM 21%) — HARD #14 tõestus (vrd `es.json` keele-testprofiil) |
| `scripts/gen-site-profiles.mjs` | Generator (`gen-locale-profiles.mjs` koopia) → kirjutab 2 committed koopiat + `--check` CI-drift-värav |
| `backend/src/lib/sites.generated.ts` | Backend committed koopia (.ts — medusa tsc per-fail, ei bundle .json) [tõendatud: sama põhjus `locales.generated.ts`] |
| `storefront/lib/site/sites.generated.json` | Storefront committed koopia (.json — Next bundler inline'ib) |
| `backend/src/lib/site-profile.ts` | `siteProfile(id?)`, `activeSite()` (env `SITE_ID`, default `ee`), `shopVatRate()` |
| `storefront/lib/site-profile.ts` | Sama storefront-poolel (env `NEXT_PUBLIC_SITE_ID`) |

**`ee.json` sisu:**
```json
{
  "id": "ee", "country": "EE", "languages": ["et","en"], "defaultLocale": "et",
  "regionId": "<staging region id DB-st>",
  "currency": "EUR",
  "vat": { "rate": 0.24, "shopCountry": "EE", "reverseChargeEnabled": false },
  "warehouse": { "stockLocationId": "<staging stock_location id DB-st>", "label": "Pärnu mnt 211 (Tallinn)" },
  "company": { "name": "Roland Kaubandus OÜ", "reg": "10327682", "vat": "EE100217007",
               "address": "Pärnu mnt 211, 11624 Tallinn", "email": "info@xlmarket.ee" },
  "timezone": "Europe/Tallinn", "legalKey": "ee"
}
```
> `regionId` + `stockLocationId` loetakse staging-DB-st enne faili täitmist (region id on juba env `NEXT_PUBLIC_REGION_ID`-s [tõendatud]; stock_location id = ainus rida `stock_location`-tabelis [tõendatud: sync-medusa-inventory.mjs:77 asserteerib count==1]).

### 1a.2 — Muudetavad failid (loevad profiilist, 0 hardcode)
| # | Fail:rida | Praegu | → |
|---|---|---|---|
| 1 | `backend/src/lib/cost-estimate.ts:25` | `SELL_VAT_RATE = 0.24` | `activeSite().vat.rate` [tõendatud rida] |
| 2 | `backend/src/lib/outlet-pricing.ts` + `storefront/lib/outlet-pricing.ts` | `localeProfile().vat.rate` | `activeSite().vat.rate` [tõendatud agent] |
| 3 | `backend/src/lib/invoice-totals.ts:38`, `xl-report.ts:154`, `credit-note-totals.ts:36` | fallback `24` | `Math.round(activeSite().vat.rate*100)` [tõendatud] |
| 4 | `storefront/lib/medusa.ts:6`, `medusa-proxy.ts:3`, `app/sitemap.ts:16` | `process.env.NEXT_PUBLIC_REGION_ID!` | `siteProfile().regionId` (env fallback alles) [tõendatud read] |
| 5 | `xl-order-enrich/route.ts:64`, `xl-product-lookup:108`, `xl-outlet-listing:347`, `bulk-price/undo:73`, `map-meili-hit.ts:63` | `'eur'` literaal | `activeSite().currency.toLowerCase()` [tõendatud agent] |
| 6 | `backend/src/lib/company-info.ts:21-27` | `COMPANY_FALLBACK` konstant | `activeSite().company` |
| 7 | `backend/src/lib/email.ts:~498` (`renderInvoiceHtml`) + `:~676` (krediitarve) | **inline company koopia 2×** | kutsu `getCompanyInfo()` (de-dup 3→1) [tõendatud: 2 koopiat loetud] |

> Company CMS-override (`getPage("global","et")`) jääb — ainult **fallback** tuleb saidi-profiilist, mitte hardcoded konstandist. Hiljem (järk 4) CMS-leht per saidi legalKey.

### 1a.3 — Migratsioon
- **035-name-stock-location.sql** — nimeta olemasolev ainus `stock_location` → "Pärnu mnt 211 (Tallinn)" (üks rida UPDATE). Ettevalmistus järgule 2 (lao-asukoht saidi küljes). Idempotentne, BEGIN/COMMIT, stack-lukk.

### 1a.4 — Smoke-testid (es-testprofiil TÕESTAB: KM riigist, mitte keelest)
1. **Generator drift-värav:** `node scripts/gen-site-profiles.mjs --check` → exit 0 (CI).
2. **Uus node-test `scripts/test-site-vat.mjs`** (HARD #14 tõestus):
   - `siteProfile('ee').vat.rate === 0.24` JA `siteProfile('es-test').vat.rate === 0.21`.
   - **Võti:** sama pöördteisendus (`deriveCostNetCents` analoog) annab **EE-saidil 24%, es-test-saidil 21% — KEELT muutmata** (nt keel `en` mõlemal). → tõestab, et KM-määr sõltub **saidist/riigist**, mitte locale'st.
3. **Olemasolev Playwright smoke 91/91 roheline** peale deploy'd (ET-pood ikka 24%, 0 regressiooni).
4. Raport: **"smoke 91/91 roheline"** + `test-site-vat` roheline.

**Deploy 1a:** 4-sammu pole vaja (struktuur-muutust navis pole); storefront+backend rebuild (profiili-koodi-muudatus) → coolify-deploy.sh → smoke. Migratsioon 035 enne deploy'd, stack-luku all.

**Maht 1a: M (~3–5 p) [kontrollimata].**

---

## JÄRK 2 — Kiht 2 ladu (oma ladu, Pärnu mnt 211)

> **Taaskasutatav (olemas) [tõendatud agent]:** feed→inventory_level (`deriveStockedQty`, `feed-stock.mjs`), üksik-lokatsiooni level-haldus, order-line COGS-snapshot (023/024), tarnija-tellimus+arve markerid (025/029) apportioniga, fulfillment-mudeli SSoT (dropship/stock/mixed) + kassa-filter, kuuaruande COGS/marginaal, käsitsi-SQL-migratsiooni konvention + stack-lukk.
> **Puudub (ehitada) [tõendatud agent]:** nimetatud/mitu StockLocationit (kood asserteerib täpselt 1), käsitsi laoseisu-UI (ladu-leht = ainult tagastus-järjekord), ostutellimus/vastuvõtt, per-ühik soetushind + kaalutud keskmine, split-saadetis segaostukorvil (praegu ainult teade), lao jääkväärtus aruandes.

**Alamplokid — IGA oma deploy + smoke 91+/91+.**

### 2a — Nimetatud StockLocation + liikumis-pearaamat + käsitsi-korrigeerimine + CSV-import
- **Migratsioon 036:** `xl_stock_movement` (append-only pearaamat: `variant_id, sku, location_id, delta, reason[receive|adjust|return|cancel|sale|import], ref, unit_cost_net_cents, actor, note, created_at, undone_at, undone_by`) + `xl_stock_cost` (`variant_id, location_id, qty_on_hand, avg_cost_net_cents, updated_at` — kaalutud keskmine).
- **Lõdvenda "täpselt 1 lokatsioon" asserte** (`sync-medusa-inventory.mjs:77`, `xl-outlet-listing/route.ts:423` [tõendatud]) → resolve `activeSite().warehouse.stockLocationId` järgi, mitte `count==1`.
- **XL Admin ladu-leht:** LISA laoseisu + korrigeerimise sektsioon (praegu ainult RMA-järjekord `LaduClient.tsx` [tõendatud] — ÄRA lõhu olemasolevat; uus tab/sektsioon). Käsitsi +/− põhjuse + ajaloo + **undo**-ga (HARD #6).
- **CSV-import route:** admin laeb CSV (`SKU, kogus, soetushind`) → `receive`+`import` liikumised Tallinn-lokatsioonile. Ühekordne algseis Pärnu mnt 211 jaoks.
- Smoke: uus S-test (laoseisu kuvamine + korrigeerimine+undo API) + 91/91.
- **Maht: L (~6–10 p).**

### 2b — Ostutellimus → vastuvõtt (kaalutud keskmine)
- **Migratsioon 037:** `xl_purchase_order` (`id, supplier_slug, status[draft|ordered|received|closed], dates, note`) + `xl_purchase_order_line` (`po_id, variant_id, sku, qty_ordered, qty_received, expected_cost_net_cents, actual_cost_net_cents`).
- **Vastuvõtt:** kinnita tegelik kogus + tegelik soetushind → `xl_stock_movement(receive)` → uuenda `xl_stock_cost` **kaalutud keskmine** = `(vana_qty×vana_avg + recv_qty×recv_cost)/(vana_qty+recv_qty)`.
- PO võib olla ka GEKO koondtellimus (§B silla-punkt — vaade ise järk 3).
- Smoke: PO loo→telli→võta vastu→laoseis+avg uuenes; 91/91.
- **Maht: L (~6–10 p).**

### 2c — Reserveerimine / oversell / tühistus+tagastus → kogus tagasi
- Medusa core-reservatsioon olemas [tõendatud]. LISA: tühistus/tagastus → `xl_stock_movement(return|cancel)` õigele lokatsioonile; seo RMA disposition "restock"-iga (022-järjekord [tõendatud]).
- Oversell-kaitse: `STOCK_SAFETY_BUFFER` + kassa 409 olemas [tõendatud]; kontrolli oma-lao-stocki katvust.
- Smoke: tühistus→kogus tagasi; oversell-blokk; 91/91.
- **Maht: M (~3–5 p).**

### 2d — Segaostukorv split-saadetis + pakkimine + väljasaatmine + jälgimiskood
- **Praegu ainult teade** ("osa eraldi pakis", `xl-shipping-options/route.ts:~110` [tõendatud], 0 split-loogikat). Ehita: segaostukorv → **2 fulfillmenti** (oma ladu + VEVOR dropship), **kumbki oma tarnehind**.
- Checkout: kuva 2 saadetist + 2 tarnehinda + summa.
- **Pakkimisnimekiri** (pick list) oma-lao-fulfillmentile XL Adminis → **"Välja saadetud"** + **jälgimiskood** → `order.fulfillment_created` → `order-shipped.ts` (olemas [tõendatud]).
- Smoke: segaostukorv 2 tarnehinda; pakkimisnimekiri; väljasaatmine+tracking kiri; 91/91. **See on kõige riskantsem plokk (jagatud kassa-tee → HARD #13 täis-smoke KRIITILINE).**
- **Maht: L–XL (~10 p+).**

### 2e — COGS tegelikust + lao jääkväärtus aruandes
- `xl-report.ts` [tõendatud: COGS olemas, jääkväärtus PUUDUB]: LISA **lao jääkväärtus kuu lõpus** = `Σ(qty_on_hand × avg_cost_net)` `xl_stock_cost`-ist. COGS: eelista tegelikku kaalutud keskmist kui müüdud oma laost.
- Accountant-export laiendus (lao-rida).
- Smoke: aruanne sisaldab jääkväärtust; 91/91.
- **Maht: M (~3–5 p).**

**Maht JÄRK 2 kokku: ~28–40 p [kontrollimata].**

---

## Kogu-mahuhinnang (1a + 2) ja järjekord

| Järk | Plokk | Maht [kontrollimata] | Deploy |
|---|---|---|---|
| 1a | Profiili-telg (lao-min) | M (3–5 p) | 1 deploy + smoke |
| 2a | Nimi + pearaamat + korrig. + CSV | L (6–10 p) | 1 deploy + smoke |
| 2b | PO → vastuvõtt (kaal. keskm.) | L (6–10 p) | 1 deploy + smoke |
| 2c | Reserveerimine/tagastus | M (3–5 p) | 1 deploy + smoke |
| 2d | Split-saadetis + pakkimine | L–XL (10 p+) | 1 deploy + smoke |
| 2e | COGS + jääkväärtus aruandes | M (3–5 p) | 1 deploy + smoke |
| | **KOKKU 1a+2** | **~31–45 p** | 6 eraldi deploy'd |

**Sõltuvused:** 2a..2e sõltuvad 1a-st (lao-asukoht saidi profiilil). 2b→2a (pearaamat), 2d→2a+2c, 2e→2a+2b. GEKO MOQ koondtellimuse-vaade (§B) = järk 3 (vajab esimest uut tarnijat live'is), plumbing (PO) tuleb 2b-st.

**Esimene tarnitav:** 1a (profiili-telg + es-test tõestus) — avab kõik ülejäänu, ei lõhu .ee-d.

---

## Lahtised küsimused enne ehitust
1. **Saidi-profiili telg eraldi keele-profiilist** (1a.0) — kas kinnitad arhitektuuri (vat locale→site)? [kontrollimata — minu soovitus]
2. **Kaalutud keskmine** — raamatupidaja kinnitab hiljem (Tarmo OK juba). Praegu ehitan kaalutud keskmise, FIFO-d mitte.
3. Raamatupidamise programm (Merit/SmartAccounts/e-arveldaja) = Tarmo + raamatupidaja; **praegu ehitan ainult programmist-sõltumatu ekspordi-liidese** (CSV olemas → standardiseeritud). [Tarmo juhis 2026-12-31]

---

## Tarmo täpsustused 2026-12-31 (GO + stop-lisa) — SIDUVAD plaani-muudatused

**Kinnitatud:** (1) KM keelelt → **riigile/saidile**; (2) kaalutud keskmine OK (raamatupidaja kinnitab hiljem); (3) raamatupidamine = ainult programmist-sõltumatu ekspordi-liides.

**1a — es-test profiil AINULT testides:**
- `es-test` **EI tohi olla aktiivne prod-is, sitemapis ega feedides.** Jõustus: `es-test.json` saab `"test": true`; `activeSite()` **ei aktiveeri** `test:true` profiili ilma eksplitsiitse test-opt-in-ita (nt `SITE_ALLOW_TEST=1`, mida kasutab AINULT `test-site-vat.mjs`). Prod/sitemap/feed → alati `ee`. es-test on ainult `siteProfile('es-test')`-iga loetav (test), mitte kuskil enumereeritav.

**2a — kõik tööriistad VALMIS; "hiljem" = ainult Tarmo andmete täitmine:**
- Ehita: **CSV mall + import-route + undo**. Mall-veerud: `SKU või EAN või nimi`, `kogus`, `soetushind`, `seisund`. Mall antakse Tarmole 2a alguses.
- **Käsitsi-korrigeerimise UI (põhjus + ajalugu + undo) JÄÄB 2a-sse** — igapäevane tööriist (katki, kadunud, loendusviga). EI lükku edasi.
- **"Hiljem eraldi" = AINULT Tarmo olemasoleva laokauba sisestamine** (andmete täitmine Pärnu mnt 211 jaoks), MITTE ükski tööriist. Kõik lao-tööriistad (import, korrigeerimine, undo, ajalugu) valmivad 2a-s.

**2c — OMA LAOSEIS ENNE DROPSHIPPI (müügi-marsruutimise reegel + smoke):**
- Toode **oma laos JA VEVOR-feedis** → müük **laost**, tarne "oma laost" + **lühem aeg**.
- VEVOR **lõpetab toote** → toode **jääb müüki** kuni oma laoseis > 0.
- Oma laoseis **0** → tagasi dropship/tellimisel, VÕI eemaldub (kui tarnija ka lõpetanud).
- **Smoke-test sellele marsruudile** (laost-enne-dropshipi + feed-lõpp käitumine).

**2d — oma lao tarneviisid/hinnad = PLACEHOLDER config:**
- Oma lao tarneviisid + hinnad = **placeholder config kuni Montonio vastab**. Montonio liitub hiljem **ainult config + provider** (0 koodimuudatust marsruudiloogikas — HARD #14/C2).

**KOGU KIHT 2 — tõesta ÜHE tootega otsast lõpuni (acceptance):**
- Üks läbiv tõestus (**testtoode VÕI päris staging-toode, MITTE Tarmo konto** — HARD #8, kasuta `claude-code-test`):
  1. **vastuvõtt** (kogus + soetushind) → laoseis + kaalutud keskmine uuenes
  2. **müük laost** (oma ladu enne dropshippi)
  3. **reserveerimine**
  4. **pakkimine → väljasaatmine** (pakkimisnimekiri + tracking)
  5. **tagastus → kogus tagasi**
  6. **COGS** kajastub kuuaruandes (+ lao jääkväärtus)
- See läbiv stsenaarium = Kiht 2 "valmis" kriteerium (lisaks iga ploki smoke 91+/91+).
