# Google Merchant Center — plaan (PLAAN, mitte teostus)

> Koostatud 2026-12-26. Kirjutatud Tarmole. Eesmärk: xlmarket.ee tooted Google Shoppingus (ostukuulutused + tasuta loendid).
> Staatus-märked: **tõendatud** = koodist/DB-st nähtud · **kontrollimata** = oletus, vajab katset.

---

## 0. Lühikokkuvõte (TL;DR)

- Meil on **juba pool teed valmis**: `scripts/generate-facebook-feed.mjs` väljastab praegu **täpselt Google Shopping RSS-skeemi** (`xmlns:g`, `<g:id>`, `<g:title>`, `<g:price>`, `<g:brand>`, `<g:google_product_category>` jne). **(tõendatud)**
- Google-feed = **selle lähikoopia** uue nimega `generate-google-feed.mjs`, millele lisame 4 asja: **`g:gtin`** (meil 100% olemas), **`g:mpn`**, **ET keel** (title_et/description_et), **tarne-info**.
- **GTIN-katvus = 100%** (20254/20254 tootel kehtiv UPC `metadata.vevor_upc`), **mpn ≈ 100%** (`metadata.vevor_sku`). **(tõendatud)** — see on Google'i jaoks parim võimalik stardipositsioon; enamik poode hädas just GTIN-iga.
- **Mida pead SINA tegema** = §7 (konto + aadressi/maksu/tarne/tagastus seaded + feedi URL lisamine + omandi kinnitus). Tehniline feed = MINA ehitan.

---

## 1. Feed-väljad (mida feed tootest saadab)

Google Shopping nõuab miinimumi + soovitab lisasid. Tabel: mis väljale mis meie andmest tuleb.

| Google atribuut | Kohustuslik? | Meie allikas | Seis |
|---|---|---|---|
| `id` | ✅ | `metadata.vevor_sku` (unikaalne) | tõendatud, olemas fb-feedis |
| `title` | ✅ | **`metadata.title_et`** (ET pood) → fallback title_en_clean | lisada (fb-feed kasutab praegu toorest `title`) |
| `description` | ✅ | **`metadata.description_et`** → fallback description_en_clean | lisada |
| `link` | ✅ | `https://xlmarket.ee/toode/{handle}` | tõendatud |
| `image_link` | ✅ | toote thumbnail (VEVOR CDN) | tõendatud |
| `additional_image_link` | soovitus | `metadata.gallery_images` | lisada (lihtne) |
| `availability` | ✅ | in_stock SSoT (`feed-instock.mjs`) → `in stock`/`out of stock` | tõendatud (fb-feed juba filtreerib laoseisu) |
| `price` | ✅ | retail_gross (KM sees), `XX.XX EUR` | tõendatud |
| `brand` | ✅ | `VEVOR` (üks bränd) | tõendatud |
| **`gtin`** | ✅ (tugevalt) | **`metadata.vevor_upc`** (12-kohaline UPC) | **100% olemas — LISADA** |
| **`mpn`** | ✅ kui gtin puudub | `metadata.vevor_sku` | lisada (varu, gtin katab 100%) |
| `condition` | ✅ | `new` | tõendatud |
| `google_product_category` | soovitus | CATEGORY_MAP (praegu 11 rida → vaikimisi "Hardware") | **laiendada — vt §1a** |
| `product_type` | soovitus | meie kategooria-nimi | tõendatud |
| `item_group_id` | kui variandid | SPU-grupp (sama toode, eri variant) | kontrollimata — kas meil variante feedis |
| **`shipping`** | ting-kohustuslik | tarne-reeglid (vt §4) | lisada |
| `shipping_weight` | soovitus | `metadata.weight_kg` | lisada |
| `identifier_exists` | — | `yes` (meil on gtin+brand) | lisada (vaikeväärtus õige) |

### 1a. google_product_category katvus (PROBLEEM, mis vajab lahendust)
- Praegune CATEGORY_MAP = **ainult 11 rida** → valdav osa tooteid langeb vaikimisi `"Hardware"` peale. **(tõendatud)**
- Google soovitab täpset [Google tootekategooria taksonoomiat](https://support.google.com/merchants/answer/6324436). Vale/liiga lai kategooria → halvem paigutus.
- **Lahendus (plaan):** kaardistame meie L1/L2 → Google taksonoomia ID-d (ühekordne, ~20-30 L1-haru kaetud). HARD RULE #6: üks kaardistus-tabel (SSoT), feed loeb sealt; uus kategooria → üks rida juurde. **MINA ehitan, kontrollin katvuse >95%.**

---

## 2. GTIN / mpn katvus (Tarmo küsis protsenti)

| Väli | Allikas | Katvus | Näide |
|---|---|---|---|
| **GTIN** | `metadata.vevor_upc` | **20254 / 20254 = 100%** (kõik kehtiv 12-kohaline UPC) | 609832142485, 840281545810 |
| **mpn** | `metadata.vevor_sku` | **20253 / 20254 ≈ 100%** (1 puudu) | — |
| brand | konstant VEVOR | 100% | — |

**(tõendatud, DB-päring 2026-12-26.)** → Google'i "unikaalsed tootetunnused" nõue on **täielikult täidetud**. See on tugevaim külg: paljud poed saavad siin hoiatusi/tagasilükkeid, meil probleemi EI OLE.

---

## 3. ET keel

- Pood on eestikeelne → feed peab olema **ET** (title/description).
- **(tõendatud):** `metadata.title_et` olemas **20213** tootel, `description_et` samuti. Jääk → fallback puhas EN master (title_en_clean, 20162).
- Merchant Centeris märgid feedi keeleks **eesti (et)** + sihtriik **Eesti (EE)**. **(§7)**
- Praegune fb-feed kasutab ekslikult toorest EN `title` → Google-feedis **parandame ET-le** (SSoT: sama `getProductTitle(hit, 'et')` loogika mis storefront). HARD RULE #14 kooskõla: keel tuleb profiilist, mitte kõvakodeeritud.

---

## 4. Tarne- ja tagastus-info

**Tarne (shipping):**
- Meil tarne **EI OLE hinna sees** — kassas eraldi (`api/cart/shipping`, `tarne` leht olemas). **(tõendatud)**
- Google nõuab tarne-infot kas (a) feedis `g:shipping` või (b) Merchant Center konto-tasandi tarne-seadetes.
- **Soovitus:** konto-tasandi tarne-seaded Merchant Centeris (lihtsam hooldada kui per-toode feedis). Pakiautomaat/kuller hinnad + tasuta-tarne lävi → üks kord seadistad. **MINA saan lisada ka feedi `g:shipping`, kui soovid toote-täpset.**

**Tagastus (returns):**
- RMA-voog olemas (`tagastus/[orderId]`, 14-päeva taganemisõigus). **(tõendatud)**
- Google nõuab **tagastuspoliitika** Merchant Centeris (konto-tasand): taganemis-aken (päevades), kes maksab tagastus-saatmise, tagasimakse aeg.
- **MINA ei saa seda feedist panna** — see on **konto-seade**, mille **SINA** sisestad (§7). Mina annan sulle valmis teksti meie tegeliku poliitika järgi.

---

## 5. Uuendussagedus

- Feed regenereeritakse **koos feed-sync tsükliga iga 4h** (öine import-pipeline + päevane). **(tõendatud: feed-sync.sh step [6] genereerib osta/fb/sitemap)**.
- **⚠️ Lünk (tõendatud):** Coolify staging `import-pipeline.sh` **EI genereeri praegu väljuvaid feede** (ainult vana VPS feed-sync.sh teeb seda). → Google-feedi samm tuleb **lisada import-pipeline'i** (HARD RULE #5 hook-muster), muidu feed ei värskene uue stacki peal.
- Google Merchant: seadistad feedi **ajastatud tõmbe (scheduled fetch)** nt 1×/ööpäevas URL-ilt `https://xlmarket.ee/feeds/google-feed.xml`. Google tõmbab ise.
- Laoseisu kiireks sünkroonimiseks → vt §6.

---

## 6. Hind + laoseis sünkroonis

- **Hind:** feed võtab `retail_gross` (sama SSoT mis pood, KM 24% sees) → feedi hind = poe hind alati. **(tõendatud, pricing-engine SSoT)**
- **Laoseis:** fb-feed juba filtreerib **ainult laos-olevad** (`feed-instock.mjs` SSoT, fail-loud kui Meili maas). **(tõendatud)** → out-of-stock toode ei lähe feedi / märgitakse `out of stock`.
- **Hinna/laoseisu triivi-risk:** kui Google tõmbab 1×/päevas, aga hind muutub tunni jooksul → max 24h vananemine. Google **lükkab tellimuse tagasi kui feedi hind ≠ maandumislehe hind** (price mismatch). **Lahendus:** (a) sage fetch (iga 4h, sama kui feed-gen), VÕI (b) Merchant Center **"automated price & availability updates"** (Google loeb hinda otse maandumislehe structured-data'st) — meil on juba JsonLdProduct structured data → **(kontrollimata: kas JsonLd hind = retail_gross; tuleb kontrollida).**
- **MINA:** tagan feedi hinna = poe hinna (sama mootor) + kontrollin JsonLd hinna-vastavuse.

---

## 7. ⭐ MIDA PEAD SINA (Tarmo) TEGEMA Merchant Centeris

> Need on **konto-seaded**, mida kood ei saa teha. Mina teen feedi + annan sulle valmis tekstid/väärtused.

1. **Loo/ava Google Merchant Center konto** (merchants.google.com) xlmarket.ee jaoks.
2. **Kinnita domeeni-omand** (xlmarket.ee) — Google annab kas HTML-faili/meta-tagi või DNS-kirje. **→ saada see mulle, mina lisan saiti** (meta-tag storefronti või DNS-kirje Tarmo DNS-i).
3. **Ettevõtte andmed:** ärinimi, aadress, klienditeenindus (e-post/telefon).
4. **Maksud:** Eesti KM 24% — Merchant Center tarne/maksu seaded (meie hinnad on KM-ga, märgi "hinnad sisaldavad KM").
5. **Tarne-seaded:** tarneviisid + hinnad + tasuta-tarne lävi (pakiautomaat/kuller). **Mina annan tegelikud hinnad meie `tarne` lehelt.**
6. **Tagastuspoliitika:** taganemis-aken 14 päeva, kes maksab tagastuse, tagasimakse aeg. **Mina annan valmis teksti.**
7. **Lisa feed (scheduled fetch):** URL `https://xlmarket.ee/feeds/google-feed.xml`, keel **et**, riik **EE**, sagedus 1×/päevas (või 4h). **URL-i annan ma sulle, kui feed on ehitatud.**
8. **(valikuline) Ühenda Google Ads** ostukuulutuste jaoks (tasuta loendid töötavad ka ilma Adsita).

---

## 8. Teostus-sammud (kui annad GO — PLAAN, mitte veel tehtud)

1. `scripts/generate-google-feed.mjs` — fb-feedi baasil + `g:gtin`/`g:mpn`/ET/`shipping_weight`/`additional_image_link`/`identifier_exists`. **(SSoT: jagab fb-feediga price/instock helpereid)**
2. Google-taksonoomia kaardistus L1/L2 → `config/google-product-category-map.yaml` (katvus >95%).
3. Lisa feed-gen samm **import-pipeline.sh**-i (HARD RULE #5 hook, delta ei kehti — feed on täis-regen; fail-loud).
4. Serveerimine: `/feeds/google-feed.xml` avalikuks (Coolify storefront public VÕI nginx — **kontrollida kuidas Coolify stack feede serveerib; vana nginx.conf viitab vanale VPS-teele `/home/brrr/...`**).
5. Smoke-test: S-test et feed valideerub (gtin 100%, hind=poe-hind, ET keel).
6. Sina: §7 konto-seaded + feedi URL lisamine.

---

## 9. Lahtised küsimused (vajavad sinu/katse-vastust)

- **Variandid (`item_group_id`):** kas meil on sama toote variante (värv/suurus) eraldi SKU-dena? → kui jah, grupeerime. **(kontrollimata)**
- **JsonLd hind:** kas structured-data hind = retail_gross (price-match jaoks)? **(kontrollimata — kontrollin enne GO-d)**
- **Coolify feed-serveerimine:** kuidas uus stack `/feeds/*` serveerib (vana nginx.conf on VPS-spetsiifiline). **(kontrollimata)**
- **Tasuta loendid vs Ads:** kas alustame tasuta Shopping-loenditest (0€) või kohe Ads? → äriotsus, sinu.

---

## 10. TEOSTUS 2026-12-26 — GO plaani järgi + Tarmo 5 lisa (EHITATUD)

> Staatus: kood ehitatud, typecheck roheline (backend+storefront exit 0), generaator testitud live staging-API vastu (11891 toodet, XML korrektne). Commit + deploy + smoke eraldi all.

### Lisa 1 — Feed AINULT eestikeelsed tooted (title_et + description_et), EI EN-fallback
- **TEHTUD:** generaator `scripts/generate-google-feed.mjs` filter: `if (!title_et || !description_et) { notEt++; continue }`. Tõlkimata toode **jäetakse feedist välja**, kuni tõlgitud — **mitte** EN-fallback. (Erineb §1/§3 varasemast "fallback EN masterile" plaanist — Tarmo otsus 2026-12-26 muudab selle rangeks ET-only.)
- **Tõendatud (DB):** `published_total=20254`; `title_et`+`description_et` MÕLEMAD olemas = **20213**; välja jääb **41** tõlkimata toodet. Testjooksus `notEt=41` (kattub DB-ga täpselt).

### Lisa 2 — Feed URL-id/lingid = prod xlmarket.ee (env-põhine); GMC lisamine PÄRAST launch'i
- **TEHTUD:** `scripts/lib/site-config.mjs` → `STORE_URL = process.env.STORE_URL || 'https://xlmarket.ee'` (env-põhine, vaikimisi **prod**). Tootelingid feedis = `https://xlmarket.ee/toode/{handle}`.
- **Cutover-checklist samm lisatud:** vt §11 → "GMC feed aktiveerimine". GMC-sse feedi EI lisata enne launch'i.

### Lisa 3 — Vana VPS feed-sync.sh: mis feede saadab + kuhu (tõendatud)
- **Tõendatud** (`scripts/feed-sync.sh` rida 207–214, cron `0 */4 * * *` vanal VPS-il): samm **[6/6]** genereerib **3 väljuvat feedi**:
  1. **osta.ee** — `generate-osta-feed.mjs` (Osta.ee XML turg)
  2. **Facebook** — `generate-facebook-feed.mjs` (Facebook/Meta Commerce katalog)
  3. **sitemap** — `generate-sitemap.mjs` (Google otsing, mitte Shopping)
- Serveeritakse vana VPS nginx `/feeds/` alias alt (`data/feeds/`).
- **Cutover-checklist samm lisatud:** vt §11 → "vana feed-sync.sh VÄLJA", et pärast cutover'it EI jookseks 2 feed-generaatorit paralleelselt (vana VPS + uus Coolify pipeline) → topelt/vananev feed.

### Lisa 4 — Tarnehinnad (samad mis kassas) — TABEL
> **Tõendatud (staging DB `shipping_option`, 2026-12-26):**

| Tarneviis | Hind (kassas) | Tüüp | Märkus |
|---|---|---|---|
| **Tavaline tarne** | **€4.99** (499c) | flat (ühtne) | **PÄRIS tarneviis** — läheb GMC-sse |
| Test tarne A | €7.99 | flat | TEST-fixtuur, EI lähe GMC-sse |
| Test tarne B | €11.99 | flat | TEST-fixtuur, EI lähe GMC-sse |

- **Kaalu-lisatasu EI OLE** (tõendatud: `app/api/cart/shipping/route.ts` ainult proksib Medusat, ühtne flat). Tasuta-tarne läve EI OLE praegu seatud.
- **GMC konto-tarne seaded:** üks tsoon (Eesti), üks hind **€4.99**, hinnad KM-ga (24% sees).
- **⚠️ kontrollimata:** PROD (uo28) tegelik tarne-konfiguratsioon — staging'us ainult üks päris + 2 testi. Enne GMC-aktiveerimist kinnita PROD tarneviisid.

### Lisa 5 — §7 klõps-klõpsult juhis + vana GMC konto
- **Vana GMC konto:** **ei tea** — mul puudub ligipääs sinu Google-kontole. Palun ütle: oli varem xlmarket GMC konto või mitte? (kui oli → taaskasuta, kui ei → loo uus).
- **Klõps-klõpsult juhis** = §12 all (iga samm märgitud tõendatud/kontrollimata).

---

## 11. CUTOVER-CHECKLIST LISAD (Tarmo lisa 2 + 3)

> Lisandub olemasolevasse cutover-runbooki (strateegia A, k33g domeeni-swap). **Alles PÄRAST launch'i.**

1. **☐ GMC feed aktiveerimine** — pärast seda, kui `xlmarket.ee` on live Coolify stacki peal: lisa GMC-sse scheduled fetch URL `https://xlmarket.ee/feeds/google-feed.xml` (keel et, riik EE). ENNE launchi feed-URL vastab prod-domeenile, aga domeen pole veel live → ära lisa enne.
2. **☐ Vana VPS feed-sync.sh VÄLJA** — keela vana VPS cron `0 */4 * * *` (osta/fb/sitemap), et uus Coolify `import-pipeline.sh` oleks AINUS feed-generaator. Muidu 2 paralleelset feedi (vana VPS + uus) → vananev/topelt andmestik Osta.ee + Facebook jaoks. **NB:** uus pipeline peab enne cutover'it ka osta+fb+sitemap genereerima (praegu ainult google-feed lisatud; osta/fb/sitemap migratsioon = eraldi samm).

---

## 12. §7 KLÕPS-KLÕPSULT (Tarmo juhis — tõendatud/kontrollimata)

> **kontrollimata** = ma ei ole Google Merchant Center UI-d ise selle kontoga läbi klõpsanud; sammud põhinevad Google'i avalikul dokumentatsioonil + üldteadmisel. Palun ütle, kui UI erineb, siis täpsustan.

1. **Konto** *(kontrollimata — Google UI)*: ava `merchants.google.com` → logi sisse oma Google-kontoga → "Create account" → ärinimi **XLmarket**, riik **Eesti**, ajavöönd Europe/Tallinn.
2. **Domeen** *(tõendatud, et MINA saan lisada)*: GMC → Business info → Website → sisesta `https://xlmarket.ee` → vali kinnitusviis. **HTML-tag/fail → saada mulle, lisan storefronti**; **DNS-kirje → lisad DNS-i** (või saada mulle, kui Tarmo DNS-ligipääs).
3. **Ettevõte** *(kontrollimata)*: Business info → ärinimi, aadress, klienditeenindus (e-post/telefon). *(Mina ei tea juriidilist ärinime/aadressi — sina sisestad.)*
4. **Tarne** *(hind tõendatud = €4.99)*: Shipping & returns → Shipping → uus teenus: tsoon **Eesti**, hind **€4.99 flat**, "hinnad sisaldavad KM" (24%). *(§10 lisa 4 tabel.)*
5. **Tagastus** *(kontrollimata — poliitika tekst)*: Shipping & returns → Returns → taganemis-aken **14 päeva**, tagasimakse aeg (nt 14 päeva), kes maksab tagastus-saatmise. **Mina annan valmis poliitika-teksti meie RMA-voo järgi, kui vajad.**
6. **Feed** *(URL tõendatud)*: Products → Feeds → Scheduled fetch → URL `https://xlmarket.ee/feeds/google-feed.xml`, keel **et**, riik **EE**, 1×/päevas. **AINULT pärast launch'i (§11 samm 1).**

---

## 13. SERVEERIMIS-ARHITEKTUUR (ehitatud — tõendatud)

Lahendab §8 samm 4 (lahtine "kuidas Coolify feede serveerib"):

```
import-pipeline.sh [7.8] (HOST)  →  node generate-google-feed.mjs  →  /tmp/google-feed.xml
   →  docker cp  →  medusa:/data/google-feed.xml   (volume, püsib recreate üle)
   →  backend route GET /store/google-feed  (loeb /data/google-feed.xml, 503 kui puudub)
   →  storefront route GET /feeds/google-feed.xml  (proksib medusa + lisab publishable key)
   →  AVALIK: staging.xlmarket.ee/feeds/google-feed.xml  →  prod xlmarket.ee/feeds/google-feed.xml
```

- Feed-gen jookseb HOST-il (nagu [4][5][6]), EI vaja Dockerfile-muudatust (generaator+lib repos, backend route = kompileeritud TS jõuab runnerisse ise).
- `/data` on medusa volume → fail püsib konteineri recreate üle.
- Vastab vana-VPS `/feeds/` konventsioonile → GMC URL muster sama.
- **HARD RULE #5 hook:** [7.8] EXECUTE-only, DRY jätab vahele (docker cp = write), fail-loud WARN (DB-töö juba tehtud → ei abordi pipeline'i, aga Telegram + slack).
