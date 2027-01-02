# Handle-lokaliseerimise analüüs — 2027-01-02

> **Tellitud:** Tarmo 02.01 (RU-valimi GO juures, punkt 3). **ÄRA MUUDA midagi** — see on analüüs + soovitus, Tarmo otsustab.
> **Küsimus:** lokaliseeritud slug'id per keel ilma "vevor"-ita — kas, millal, mis kasu/risk/töömaht.

---

## TL;DR (soovitus)

**JAH, lokaliseeri handle'd — ja tee seda NÜÜD, enne launchi.** Põhjus: **praegu on 301-võlg NULL** (prod blokeerib crawli täielikult → Google'is pole ühtegi `.ee` toote-URL-i indekseeritud). Iga päev pärast launchi kasvatab 301-mahtu ja SEO-riski. See on **odavaim võimalik hetk** — pärast launchi muutub kalliks ja riskantseks.

**Skoop-soovitus:** lokaliseeri **slug** (`vevor-universal-rear-bench-…` → `universaalne-tagaistme-pink-…`), **hoia URL-segment** `/toode/` kõigis keeltes (ära tee `/en/product/`, `/ru/tovar/`). Segmendi-lokaliseerimine lisab routing-keerukust väikese SEO-kasu eest — eraldi, hilisem otsus.

---

## 1. Praegune seis (TÕENDATUD)

| Fakt | Väärtus | Tõend |
|---|---|---|
| Handle-vorming | `vevor-<toore-EN-pealkirja-slug>-<sku>` | DB näide: `vevor-universal-rear-bench-seat-center-console-with-7-color-tykf…001v9` |
| "vevor-" prefiksiga | **99,5%** | DB `status='published'` |
| Slug keel | **inglise** (toores VEVOR-pealkiri) — ka ET/RU lehel sama ladina-slug | kokkulepped #36 |
| prod xlmarket.ee crawl | **`Disallow: /`** (täielik blokk, coming-soon) | `curl robots.txt` |
| staging crawl | **`Disallow: /`** (blokeeritud) | `curl robots.txt` |
| **Indekseeritud toote-URL-e `.ee`-l** | **0** (crawl blokeeritud enne launchi) | ülaltoodust |
| Handle-redirect infra | **OLEMAS+LIVE** — `middleware.ts` (`PRODUCT_PREFIX='/toode/'`, `productHandleRedirectPath`, `redirect-match.ts`), `slug-redirects.generated.json` (praegu 9 kat-rida) | kood loetud |

**Järeldus:** launch pole toimunud, `.ee` pole indekseeritud → handle'i muutmine nüüd **ei lõhu ühtegi elavat Google-linki**. Ainus ajalooline indeks = vana **xlmarket.store** (dekommimisel) — need vajavad `.store`→`.ee` migratsiooni niikuinii, sõltumata handle-vormingust.

---

## 2. Ettepanek — lokaliseeritud slug per keel

**Slug = toote puhta pealkirja (keeles) slugifikatsioon + SKU; ilma "vevor"-ita.**

| Keel | URL (näide) |
|---|---|
| ET | `/et/toode/universaalne-tagaistme-pink-keskkonsooliga-<sku>` |
| EN | `/en/toode/universal-rear-bench-seat-center-console-<sku>` |
| RU | `/ru/toode/universalnoe-zadnee-sidenye-s-konsolyu-<sku>` (kirillitsa → translit ladina slug'iks) |

**Põhimõtted:**
- **SKU jääb slug'i lõppu** (`-<sku>`) → globaalne unikaalsus + stabiilne võti redirect-mapile (pealkiri võib muutuda, SKU ei muutu).
- **Allikas = puhas pealkiri** (`title_et` / `title_en_clean` / `title_ru`), MITTE toores VEVOR-pealkiri. → handle tekib samast SSoT-st mis kuvatav pealkiri.
- **RU:** kirillitsa translitereeritakse ladina slug'iks (URL-ohutus + Google eelistab loetavat ASCII slug'i; kirillitsa-URL %-kodeeritakse koledaks). Deterministlik translit-tabel (ГОСТ/BGN stiil).
- **Per-keel erinev slug** sama tootele → iga keel saab loetava URL-i omas keeles (SEO + kliendi usaldus).

---

## 3. SEO-kasu

| Kasu | Selgitus |
|---|---|
| **Märksõnad URL-is omas keeles** | `universaalne-tagaistme-pink` annab ET-otsingus relevantsus-signaali; `vevor-universal-rear-bench` ei anna ET-kliendile midagi |
| **"vevor" kaob URL-ist** | bränd-neutraalne (kokkulepped #36: title-strip oli juba bränd-otsus; handle jäi ainult URL-stabiilsuse pärast) |
| **Loetav URL = kõrgem CTR** | kasutaja näeb SERP-is/jagamisel arusaadavat URL-i |
| **Per-keel slug + hreflang** | iga keele-URL on "õige" kanooniline oma keeles → puhtam hreflang-klaster |

---

## 4. Risk

| Risk | Hinne | Leevendus |
|---|---|---|
| Vana Google-indeksi 301 | **NULL `.ee`-l** (Disallow:/) | pole midagi leevendada — launch pole toimunud |
| xlmarket.store vana indeks | olemas, AGA `.store` dekommib → `.store`→`.ee` migratsioon niikuinii | cutover-runbook katab `.store`/.`eu`→`.ee` 301 |
| Slug-kollisioon (2 toodet sama pealkiri) | madal (SKU-suffiks tagab unik.) | SKU alati lõpus |
| Pealkiri muutub → slug muutuks | keskmine | **SKU = stabiilne võti**; slug regen AINULT kui pealkiri muutub + vana→uus 301 läbi olemas-infra |
| RU translit ebajärjekindel | madal | deterministlik translit-tabel (SSoT, HARD #14 profiilis) |

**Ainus päris risk** (slug muutub hiljem pealkirja-muutusel) on juba kaetud olemasoleva `slug-redirects` + `productHandleRedirectPath` infraga.

---

## 5. 301-maht

- **`.ee` praegu: 0 URL-i** (crawl blokeeritud) → **0 uut 301-i vaja handle-muutuseks**, kui teha **enne launchi**.
- Kui teha **pärast launchi**: iga indekseeritud toode (kuni ~20300) vajaks vana-handle→uus-handle 301-rida. Infra skaleeruks, aga see on turbe-võrk, mida enne launchi üldse vaja ei lähe.
- **Vana xlmarket.store** 301-maht on **sõltumatu** sellest otsusest (tuleb cutover'il niikuinii).

---

## 6. hreflang mõju

- Praegu: kõik keeled sama ladina-slug → hreflang osutab samale slug'ile eri `/et/ /en/ /ru/` prefiksiga.
- Lokaliseeritud slug'iga: hreflang osutab **per-keel erinevale slug'ile** (`/et/toode/universaalne-…` ↔ `/en/toode/universal-…` ↔ `/ru/toode/universalnoe-…`).
- **Nõue:** hreflang-generaator peab lugema **per-keel handle't** (mitte eeldama ühte jagatud slug'i). See on **koodimuutus** hreflang-loogikas → tuleb teha KOOS handle-lokaliseerimisega, mitte hiljem.
- SEO-kasu: iga keele kanooniline URL on oma keeles → Google seob keele-variandid korrektselt.

---

## 7. Töömaht (hinnang)

| Samm | Maht | LLM-kulu |
|---|---|---|
| Slug-generaator per keel (puhas pealkiri → slug + SKU-suffiks; RU translit-tabel) | 1 moodul (SSoT, HARD #14) | **0** (deterministlik) |
| Backfill olemas-handle'd (20300) + vana→uus 301-map | 1 runner + `slug-redirects` laiend | **0** |
| **HOOK** (HARD #5): uus feed-toode saab lokaliseeritud handle impordi ajal | `import-pipeline.sh` samm | **0** |
| hreflang-generaator: loe per-keel handle | koodimuutus (§6) | **0** |
| Storefront routing: per-keel handle-resolve (`/et/toode/<et-slug>` leiab toote) | middleware/route loogika | **0** |
| Smoke (HARD #13) + transform-test | täiskomplekt | **0** |

**Kokku:** keskmine töömaht, **0 LLM-kulu** (täielikult deterministlik). Peamine keerukus = routing (handle → toode resolve per keel) + hreflang. Mitte triviaalne, aga **selge** ja ilma LLM-riskita.

---

## Otsustuspunkt Tarmole

1. **Lokaliseeri handle NÜÜD (enne launchi)?** — soovitus **JAH** (0 301-võlg täna). 
2. **Skoop:** ainult slug (soovitus) vs slug + URL-segment (`/toode/`→`/product/`/`/товар/`, lisab routing-keerukust).
3. RU-handle = **translit ladina** (soovitus) vs kirillitsa-URL.

GO → ehitan deterministlikult (backfill + hook + hreflang + routing + smoke), 0 LLM-kulu.
