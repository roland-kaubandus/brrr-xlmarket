# MOODUL 7 — CUTOVER-CHECKLIST (üks terviklik nimekiri)

> Koostatud 2026-12-28. **Audience: Tarmo + Claude Code** (operatiivjuhend cutover-päevaks).
> Konsolideerib: `cutover-checklist-2026-12-17.md` · `cutover-inventuur-2026-12-26.md` · `google-merchant-plaan-2026-12-26.md` · `moodul-9-vanad-domeenid-301-2026-12-28.md` · `launch-valmidus-2026-12-17.md`.
> Severity (HARD RULE #2): ainult **CRITICAL/BLOKEERIJA** ja **VAJA ÄRA TEHA**.
> **Strateegia A (KINNITATUD):** k33g staging → prod **domeeni-swap** (`staging.xlmarket.ee` → `xlmarket.ee`), MITTE andmemigratsioon. uo28 (külmutatud) → 30p backup. `.eu`/`.store` → `.ee` 301.

---

## TL;DR — järjekord ja omanik

| Faas | Mida | Kes | Blokeerija? |
|---|---|---|---|
| **0** | Eel-kontroll (kood valmis, smoke roheline) | Claude Code | — |
| **1** | Tarmo-eeltöö (Montonio prod, juriidika, raamatupidaja, GA4/Pixel otsus) | **Tarmo** | CRITICAL (A2/A3/A4) |
| **2** | Testandmete koristus + test-tarneviisid välja | Claude Code (loal) | CRITICAL |
| **3** | Prod-lipud (INVOICE_SERIES XL, SMTP relay, BASE_URL, EMAIL) | Claude Code (loal) | CRITICAL |
| **4** | DNS + cert + domeeni-swap (põhi-cutover) | **Tarmo** (DNS) + Claude Code (Coolify) | CRITICAL (A1) |
| **5** | Sissetulev: Montonio webhook-URL | **Tarmo** (Montonio portaal) | CRITICAL |
| **6** | Vanad domeenid → 301 (.eu) | Claude Code (Traefik) — ✅ **.eu TEHTUD 30.12**, DNS puutumata | VAJA ÄRA TEHA |
| **7** | Cutover-järgne kontroll (smoke, maksetest, sitemap, robots) | Claude Code + Tarmo | CRITICAL |
| **8** | Kanalite ühendamine (GMC, osta.ee, Meta) | **Tarmo** (platvormi-UI) | VAJA ÄRA TEHA (pärast) |
| **9** | Rollback-plaan (kui midagi katki) | Claude Code | — |

**Põhimõte:** Faasid 0–3 saab teha **ENNE** cutover-päeva (ettevalmistus, pööratav). Faas 4 = tegelik cutover (DNS-swap). Faasid 5–7 = kohe pärast. Faas 8 = päevad pärast (kanalid puhtalt).

---

## FAAS 0 — Eel-kontroll (Claude Code)

- [ ] **Kood launch-valmis** — `reports/launch-valmidus-2026-12-17.md`: koodi-blokeerijaid 0. EN-master + metric-ET + taksonoomia + hinnastamine + öine pipeline + otsing + e-post + monitooring kõik live staging'us.
- [ ] **Täis-smoke roheline** (HARD RULE #13): `QA_SMOKE_URL=https://staging.xlmarket.ee npx playwright test --config=playwright.staging-smoke.config.ts` → **X/X roheline** (praegu 88/88). Raporteeri täpne arv.
- [ ] **Öine pipeline rc=0** viimasel jooksul (Telegram STATUS). Backup 02:00 + offsite test-restore puhas.
- [ ] **Mõlema haru SHA sünkroonis** (HARD RULE #4): `origin/main` + `origin/taxonomy-v4`.

### FAAS 0 — vanade blokeerijate tõend (värske kontroll 2026-12-28, MITTE mälust)

| # | Blokeerija | Seis | Tõend |
|---|---|---|---|
| 1 | storefront semaphore hang `getProduct` | ✅ **LAHENDATUD (püsiv koodifix)** | `storefront/lib/medusa.ts:16-43` — handoff-haru EI tee `activeFetches++` (kommentaar 27-30 dokumenteerib vana topelt-loenduse lekke → ratchet → hang); commit'itud, 0 lokaalset diffi (= deploy'tud) |
| 2 | staging-DB PK/unique/index vs prod | ✅ **PUHAS (ka PROD)** | staging: 221 PK-constraint · rogue `uq_order_item_link`=**0** (DROPitud 2026-12-20). **PROD uo28: rogue `uq_order_item_link` DROPitud 2026-12-30** (Tarmo prod-luba) — 5 legitiimset indeksit alles (`IDX_order_item_deleted_at`, `_item_id`, `_order_id`, `_order_id_version`, `order_item_pkey`). **ROLLBACK:** schema-backup `/opt/eumotors-tasks/reports/prod-order_item-schema-20261230T132933.sql` + undo-DDL `/opt/eumotors-tasks/reports/prod-rogue-index-UNDO-DDL-20261230T132933.sql` (chmod 600). Taasta AINULT häda korral (indeks oli vigane — versioonitud tabel, blokeeris väljastusi). · `order_item` ainult `order_item_pkey(id)`, 0 duplikaat-unique · 31 PK-ta tabelit = Medusa link-tabelid (komposiit-unique, normaalne) **+ 4 vana backup-tabelit** (`kiht2_folk_backup`, `price_backup_reprice_20260722`, `product_synonym_null_purge_backup`, `spec_backup_956_20260722`) → Faas 2 DROP |
| 3 | coherence-migrate idempotentsus | ✅ **IDEMPOTENTNE** | eraldi "coherence-migrate" migratsiooni/skripti POLE; coherence = värav `scripts/en-master-backfill.mjs`-is (rida 161: deficit-päring `title_en_clean IS NULL` → juba-puhastatud jäävad välja, resume-safe; fail→skip-not-block→self-heal järgmine öö) |
| 4 | legacy EN kategooriapuu koristus | ✅ **KORISTATUD 2026-12-28** | Oli: 183 stale EN-rida + 3 elus-kat ilma EN-nimeta. Nüüd: 183 DELETE (undo dump) + 2 EN-nime lisatud (3. = internal review-bucket, ei vaja). stale=0, elus-kat ilma EN (v.a internal)=0 |
| 5 | grab-bag lukud / L3 QA | ✅ **STRUKTUUR PUHAS** | 0 globaalset dup-handle · 0 orb (parent elus) · 1 lahtine `taxonomy_overlap_signal` (WARN — inimene otsustab, HARD RULE: grab-bag=WARN mitte FAIL). Täis grab-bag-skänn viimati 2026-11-17 (cache eumotors-tasks/reports) → **soovitus: värske `grab-bag-judge.mjs` + `check-taxonomy-invariants.mjs` cutover-eelõhtul** |

> **Järeldus:** kõik 5 algblokeerijat lahendatud. **Faas 2 DB-koristus tehtud ette 2026-12-28** (stack-luku all, dump+undo): 4 backup-tabelit DROP · 183 stale EN DELETE · 2 EN-nime lisatud · grab-bag/struktuur-skänn puhas. Jääki EI ole. (Grab-bag korratakse cutover-eelõhtul.)

---

## FAAS 1 — Tarmo-eeltöö (CRITICAL — cutover ei saa alata enne)

> Need on **ainult Tarmo** teha (välised kontod / juriidika). Claude Code ei saa neid teha ega kontrollida — ainult meelde tuletada.

- [ ] **A2 — Montonio PROD-võtmed** — praegu test/sandbox. Hangi Montonio kontost prod API key + secret. → annad Claude Code'ile, see seab k33g env (loal, Faas 3). **Ilma selleta maksed prodis EI TOIMI.**
- [ ] **A3 — Raamatupidaja kinnitus** — arve-seeria (XL-AAAA-NNNNN) + kreeditarve (XL-KR-…) loogika OK. Üks **päris testtellimus** storefront Montonio-sandboxist läbi (admin osaline tagastus → kreeditarve). Loendur prefiksi-põhine → prod algab 00001, 0 duplikaati.
- [ ] **A4 — Juriidilised lehed** — müügitingimused, privaatsus, tagastus (14p eraisik + B2B tingimustega, vt [[b2b-tagastus-otsus]]), kontakt. Loed + kinnitad sisu.
- [x] **GA4: JAH** (otsustatud 26.12) — kood valmis. Tarmo loob konto → annab `NEXT_PUBLIC_GA_ID` → Claude Code seab env (Faas 8 järel). ID ootab kontot.
- [x] **Meta Pixel: JAH** (otsustatud 26.12) — komponent valmis. Tarmo loob Pixeli (Faas 8.3) → annab ID → Claude Code seab `NEXT_PUBLIC_META_PIXEL_ID`.
- [ ] **VEVOR KMKR** — Tarmo saadab arvelt → `config/suppliers.yaml`.
- [ ] **VEVOR tarnija-tagastuse URL** — Tarmo kinnitus: kasuta VEVOR PRO-konto **"Minu tellimused"** lehte. Claude Code pakub URL-i (kontrollimata, eur.vevor.com) → Tarmo kinnitab täpse → `return_url_template`.

---

## FAAS 2 — Testandmete koristus + test-tarneviisid välja (Claude Code, loal)

> **Strateegia A tähtis nüanss:** staging-DB = prod-DB (sama box, domeeni-swap). Seega KÕIK test-tellimused / test-tarneviisid / test-arved peavad olema koristatud ENNE swap'i, muidu jäävad prodi.

- [ ] **Test-tarneviisid OFF** — jäta ainult **Tavaline tarne €4.99**. Peida/kustuta *Test tarne A (€7.99)* + *Test tarne B (€11.99)* (`shipping_option`, prod-DB uo28-l identne — kontrollitud read-only). → Claude Code SELECT-kontroll + UPDATE (stack-lock, loal).
- [ ] **Test-tellimused + test-arved kustutus** — eemalda kõik claude-code-test / sandbox-tellimused + nende arved. XL-TEST arve-seeria read-id'd eemalda (A3 runbook).
- [ ] **Test-identiteet** — `claude-code-test@xlmarket.ee` jääb (ei ole prod-kasutaja); review_decision_log test-read'id OK jätta (ajalugu).
- [ ] **Uudiskiri-subscribers** — kontrolli, et test-aadressid (naissaar.eu välja arvatud) koristatud.
- [x] **4 vana backup-tabelit DROP** (FAAS 0 leid #2) — **TEHTUD 2026-12-28** stack-luku all, dump enne (`reports/backups/faas2-backup-tables-*.sql`, chmod 600). `kiht2_folk_backup`(4377) · `price_backup_reprice_20260722`(17106) · `product_synonym_null_purge_backup`(1) · `spec_backup_956_20260722`(956) → 0 alles.
- [x] **Legacy EN kategooriapuu koristus** (FAAS 0 leid #4) — **TEHTUD 2026-12-28** stack-luku all. 183 stale EN-rida DELETE (undo `reports/backups/faas2-stale-en-undo-*.sql`) + 2 EN-nime lisatud (Golf Cart Speed Controllers, Battery Spot Welders). 3. kat "Needs Review (internal)" = `is_internal`, EI vaja EN-nime. Kontroll: stale=0, elus-kat ilma EN (v.a internal)=0.
- [x] **Värske L3 QA** (FAAS 0 leid #5) — **TEHTUD 2026-12-28**: struktuur-skänn (0 dup-handle, 0 orb) + grab-bag-judge semantiline skänn (962 L3). **Korrata cutover-eelõhtul.**
- [ ] **Kinnitus:** `SELECT count(*)` prod-relevantsetel tabelitel = ainult päris-andmed.

---

## FAAS 3 — Prod-lipud (Claude Code, k33g env, loal — HARD RULE #12)

> Iga env-muudatus: sessioonilogi + Telegram (saladuse-väärtust EI logi, ainult sha12/boolean).

- [ ] **INVOICE_SERIES** — `INVOICE_SERIES_PREFIX` `XL-TEST` → **`XL`** + `INVOICE_SERIES_ENABLED=true`. (Prefiksi-põhine loendur → päris algab XL-2026-00001.)
- [ ] **Montonio prod-võtmed** — sea A2 key/secret k33g env (loal).
- [ ] **EMAIL prod-režiim (A5/D1)** — `EMAIL_DISABLED=false` + `EMAIL_ALLOWLIST=` (tühi → kõik kliendid saavad) + prod väljuva SMTP relay mailcow kaudu. **NB:** enne swap'i allowlist=tarmo@naissaar.eu (staging-kaitse); swap-hetkel tühjenda.
- [ ] **NEXT_PUBLIC_BASE_URL** = `https://xlmarket.ee` (robots.txt lubab indekseerimise; kontrolli, et EI sisalda "staging").
- [ ] **STOCK_NOTIFY_ENABLED / INVOICE_PRO_CHECK_PCT / SUPPLIER_RETURN_ALERT_DAYS** — jäävad (Moodul 10/4/5).
- [ ] **GA4/Pixel env** — kui Faas 1 otsus JAH.
- [ ] **🆕 6 SCW-muutujat ka PROD-rakendusele (uo28)** — samad bucketid (`xlmarket-outlet` public + `xlmarket-rma` private, pl-waw), **sama `set-scw-secrets.sh` prod-sihtmärgiga**: `sudo XL_PROD_SCW_CONFIRM=yes bash /opt/eumotors-tasks/scripts/set-scw-secrets.sh --target prod` (küsib 2 saladust; 4 mitte-salajast SCW-muutujat seatakse Coolify API-ga samamoodi). **HARD RULE #12: uo28-kirjutus nõuab Tarmo luba sama vestluse käigus** → EI tehta ette, ainult cutover-hetkel loal. *Põhjus: strateegia A = k33g saab prodiks (SCW juba olemas k33g-l 29.12); AGA uo28 (30p backup) peab samuti storage-konfiga olema, et fallback/rollback ei jääks ilma piltideta.* Staging k33g SCW = ✅ LIVE + tõestatud (püsivus + isolatsioon fr-par 403 + public/private URL, 29.12).
- [ ] Redeploy + re-mint JWT + smoke roheline.

---

## FAAS 4 — DNS + cert + domeeni-swap = PÕHI-CUTOVER (CRITICAL, A1)

> **Kes:** DNS = **Tarmo** (Cloudflare — Claude Code'il ligipääsu EI OLE, tõendatud). Coolify/Traefik = Claude Code.
> Samm-sammult alus: `reports/dns-wildcard-le-juhend-2026-12-17.md`.

- [ ] **(Tarmo)** `xlmarket.ee` A-kirje / proxy → osutab k33g boksile `65.21.126.235` (või Cloudflare proxy edasi sinna). Praegu Cloudflare proxy (188.114.96.3) — kontrolli origin.
- [ ] **(Tarmo)** Wildcard `*.xlmarket.ee` → k33g (kui vaja alamdomeene: `staging-api`→`api` jne).
- [ ] **(Claude Code)** Coolify/Traefik: lisa domeen `xlmarket.ee` k33g storefront + `api.xlmarket.ee` (või samaks jääv) backend + Let's Encrypt cert (asendab self-signed).
- [ ] **(Claude Code)** Backend avalik base-URL `https://xlmarket.ee` (või api-alamdomeen) — Montonio webhook + feedid sellele.
- [ ] **⚠️ MX puutumata** — `xlmarket.ee` MX = `mail.xlrent.eu` (mailcow, juba cutover'itud 2026-10-17). Swap EI tohi MX-i muuta.
- [ ] **(Tarmo)** DNS-levik oota (TTL) → `dig xlmarket.ee` = k33g origin.

---

## FAAS 5 — Sissetulev: Montonio webhook (CRITICAL)

- [ ] **(Tarmo, Montonio portaal)** Registreeri uus `notificationUrl` = prod-backend avalik base (xlmarket.ee / api.xlmarket.ee). **Ilma selleta PAID→capture callback ei tule → maksed ei kinnitu.**
- [ ] **(Claude Code)** Kontrolli webhook-valideerimine (JWT) töötab prod-URL-iga.

---

## FAAS 6 — Vanad domeenid → 301 (VAJA ÄRA TEHA — SEO säilitus)

> Alus: `reports/moodul-9-vanad-domeenid-301-2026-12-28.md`. **Path-säilitav 301** (mitte avalehele). **⚠️ xlmarket.eu-l töötav e-post (elkdata) → MX/SPF/DKIM/DMARC puutumata. Cloudflare NS samme EI OLE.**

- [x] **xlmarket.eu** → ✅ **TEHTUD 2026-12-30, Variant (b) Traefik** (Tarmo 2026-12-30): **NS jääb elkdata, DNS-i EI puudutatud** (A-kirje xlmarket.eu=65.21.126.235=meie box juba; www=CNAME). Claude Code lisas Traefik dünaamika-faili (`/data/coolify/proxy/dynamic/xlmarket-eu-redirect.yaml`, git-peegel `ops/proxy/dynamic/`) → `xlmarket.eu` + `www.xlmarket.eu` → **301** (Traefik v3.6 tagastab **308** = SEO-ekvivalent püsiv ümber­suunamine) → `https://xlmarket.ee` (path säilib) + LE cert (SAN `www.xlmarket.eu, xlmarket.eu`). **MX/SPF muutumatu (dig tõestatud).** Tõend: moodul-9 §3.
- [ ] **Spot-check** cutover-järgselt (kui `.ee` on live, mitte coming-soon): `curl -I https://xlmarket.eu/et/toode/<handle>` → 301/308 Location xlmarket.ee; 404-de kontroll (sama repo → risk madal). Ümber­suunamine ise juba LIVE (ei oota cutover'it) — jääb cutover-swap'i järel automaatselt tööle (sama box, sama Traefik).
- ~~xlmarket.store~~ — **dekommitud** (vana VPS retiring, ei teeninda meie brändi). Eemaldatud scope'ist 2026-12-30.

---

## FAAS 7 — Cutover-järgne kontroll (CRITICAL)

- [ ] **(Claude Code)** Täis-smoke prod-URL-i vastu: `QA_SMOKE_URL=https://xlmarket.ee ...` → **X/X roheline**.
- [ ] **(Tarmo + Claude Code)** **Päris maksetest** — storefront → Montonio prod (väike summa) → PAID → capture → arve XL-2026-00001 + kiri saabub.
- [ ] **(Claude Code)** `robots.txt` prodis lubab indekseerimise + viitab sitemapile. **Vt FAAS 7b (kontrollitud robots-eeldus).**
- [ ] **(Claude Code)** `sitemap.xml` + feedid live: `/feeds/{google,osta-ee,facebook}-feed.xml`.
- [ ] **(Claude Code)** Cert kehtiv (LE, mitte self-signed); HTTPS roheline.
- [ ] **(Claude Code)** Öine pipeline jookseb prod-DB vastu rc=0; Telegram STATUS.
- [ ] **(Tarmo)** XL Admin (tarmo@naissaar.eu) login prodis töötab.

---

## FAAS 7b — 🔴 LEITAVUS / ROBOTS (CRITICAL, Tarmo 2027-01-02) — KONTROLLITUD EELDUS

> **⚠️ KORREKTUUR (tõendatud 2027-01-02, HARD RULE #16):** vana eeldus "prod robots.txt = `Disallow: /`" oli **VALE**. Tegelik prod-seis täna:
> 1. **`xlmarket.ee` on Cloudflare-proxy taga** (DNS `104.21.x`/`172.67.x`, `server: cloudflare`, `cf-ray`). Staging (`staging.xlmarket.ee`) on **otse Hetzneris** (`65.21.126.235`, ei Cloudflare'i). Cutover strateegia A (domeeni-swap) tähendab: kas `xlmarket.ee` DNS osutab edasi Cloudflare'i (origin → k33g box) VÕI otse boksile. **See valik mõjutab robots.txt-i (vt p.3).**
> 2. **Prod robots.txt = `User-agent: * … Allow: /`** (üldine otsing LUBATUD), AI-treening-botid (GPTBot/ClaudeBot/Google-Extended jt) `Disallow: /`. See on **Cloudflare "Managed robots.txt"** (marker `BEGIN/END Cloudflare Managed content`) — **mitte meie `robots.ts`**.
> 3. **Mis TEGELIKULT blokeerib prod-indekseerimise täna:** coming-soon leht serveeritakse KÕIGIL route'idel + kannab `<meta name="robots" content="noindex, nofollow">`. **Cutover-unblock = DNS→k33g** (coming-soon kaob, k33g serveerib päris-sisu). Staging reaallehtedel (koduleht tõendatud) **EI OLE** globaalset noindex-meta't — ainuke blokk on `robots.ts` `Disallow:/` (tingimus: `NEXT_PUBLIC_BASE_URL.includes("staging")`).

- [ ] **(Claude Code)** `NEXT_PUBLIC_BASE_URL` flip (FAAS 3) → `robots.ts` annab `Allow:/` + sitemap-viite. **AGA:** kui `xlmarket.ee` jääb Cloudflare-proxy taha, **Cloudflare Managed robots.txt võib meie `robots.ts` väljundi ÜLE KIRJUTADA/ETTE LISADA servas.** → **(Tarmo)** otsusta: kas Cloudflare Managed robots.txt jääb (sisu OK: `search=yes, Allow:/`, AI-treening blokitud — sobib) VÕI lülita välja, et meie `robots.ts` oleks ainus allikas. **Kumbki OK; peaasi et `*`=`Allow:/` + sitemap-viide jõuab crawleriteni.**
- [ ] **(Claude Code)** 🤖 **ROBOTS SMOKE-TEST (automaat, HARD RULE #13)** — lisa staging-smoke'i uus test `S-robots`: `curl https://<prod-host>/robots.txt` peab pärast cutover'it tõestama **(a)** `User-agent: *` plokis `Allow: /` (MITTE `Disallow: /`), **(b)** ei `noindex`-meta kodulehel (`curl /et` → EI `<meta name="robots"...noindex>`), **(c)** sitemap-rida olemas. Test fail → cutover EI ole valmis. *(Sama loogika kui €NaN-õppetund: automaat-värav, mitte silma järgi.)*
- [ ] **(Claude Code)** **IndexNow** — EI OLE veel ehitatud (grep = 0 tabamust). Ehita enne launchi: (a) IndexNow API-võti (UUID) + `/<key>.txt` route storefrontis; (b) öise pipeline sammu lõppu — muudetud/uued URL-id → `POST https://api.indexnow.org/indexnow` (Bing+Yandex võtavad vastu, passiivne, 0 konto). HARD RULE #5: backfill (esmane sitemap-submit) + hook (pipeline delta). **Passiivne leitavus — kooskõlas RU-otsusega (EI Yandex-kontot, ainult /ru/ + IndexNow-ping).**
- [ ] **(Tarmo)** **Google Search Console** — kinnita `xlmarket.ee` (verify-token juba baked, vt FAAS 8.1) → esita `sitemap.xml`.
- [ ] **(Tarmo)** **Bing Webmaster Tools** — kinnita `xlmarket.ee` (saab Search Console'ist importida) → esita `sitemap.xml`. *(Bing katab ka IndexNow + annab RU-le Bing-nähtavuse ilma Yandex-kontota.)*

---

## FAAS 8 — Kanalite ühendamine (VAJA ÄRA TEHA — päevad pärast, Tarmo platvormi-UI)

> Vana VPS kadunud → kõik kanalid puhtalt (juhtum B). Feedid juba live + avalikud (pull). Klõps-klõpsult: `cutover-inventuur-2026-12-26.md` §13 + `google-merchant-plaan-2026-12-26.md`.

- [ ] **8.1 Google Merchant Center** — loo konto → verifitseeri `xlmarket.ee` (Search Console meetod, token juba baked) → Shipping €4.99 → Taxes "prices include tax" → Scheduled fetch `https://xlmarket.ee/feeds/google-feed.xml` (päevas). Feed sisaldab g:gtin+g:mpn+g:google_product_category.
- [ ] **8.2 osta.ee** — müüja-konto → XML-feed import `https://xlmarket.ee/feeds/osta-ee.xml` (tihti müügitoe kaudu; kategooria-mäpping lahtine).
- [ ] **8.3 Meta Commerce** — Business Manager → Commerce Manager → katalog → Scheduled feed `https://xlmarket.ee/feeds/facebook-feed.xml` (Daily, EUR) → domeeni-kinnitus xlmarket.ee → (valikuline) Pixel ID → Claude Code seab env.
- [ ] **8.4 GA4 + Meta Pixel ID-d** (Faas 1 otsus = JAH) — Tarmo loob kontod → annab `NEXT_PUBLIC_GA_ID` + `NEXT_PUBLIC_META_PIXEL_ID` → Claude Code seab env (loal) + deploy.
- [ ] **Kontroll:** iga platvorm tõmbas feedi OK (tooted ilmuvad).

### Pärast launch'i — täiendavad tööd (Tarmo 2026-12-28, EI blokeeri launchi)

- [x] **Scaleway object-storage** — ✅ **LIVE staging'us (29.12)**: public (`xlmarket-outlet`) + private (`xlmarket-rma`) bucketid, 6 Coolify env-muutujat seatud + tõestatud (püsivus, isolatsioon fr-par 403, public URL avaneb / private ei avane). Toote-piltide liigutus VEVOR CDN-st → eraldi hilisem töö (ei blokeeri launchi). Prod-rakenduse SCW-muutujad → Faas 3 (cutover-hetkel, loal).
- [ ] **Outlet-kuulutuse looja** — tööriist Outlet-toodete kuulutuste genereerimiseks; **allika seos aruandesse** (iga Outlet-toode seotud päritolu/põhjusega raportis).
- [ ] **Avalehe slaiderid** — avalehe banner/slider-haldus (kampaaniad, esiletõstud).

---

## FAAS 9 — Rollback-plaan (Claude Code)

- [ ] **uo28 (vana prod)** jääb külmutatud **30 päeva backup**iks. Ära kustuta.
- [ ] **Kui swap katki** (cert / DNS / maksed): Tarmo pöörab `xlmarket.ee` A-kirje tagasi uo28-le; k33g jääb `staging.xlmarket.ee` alla.
- [ ] **DB backup** enne Faas 2 koristust — snapshot (saab taastada test-andmed, kui vale kustutus).
- [ ] **HARD RULE #7:** intsidendi-kahtlus → salvesta logid ENNE redeploy'd.

---

## AVATUD OTSUSED (Tarmo — vajan enne cutover'it)

1. ✅ **xlmarket.eu → Variant (b) Traefik 301, TEHTUD 2026-12-30** (Tarmo 2026-12-30: NS jääb elkdata, DNS-i EI puutu, Cloudflare NS samme EI OLE); xlmarket.store dekommitud (scope'ist väljas) — Faas 6.
2. ✅ **GA4: JAH** (26.12) — ID pärast kontot (Faas 8.4).
3. ✅ **Meta Pixel: JAH** (26.12) — ID pärast kontot (Faas 8.4).
4. **VEVOR tarnija-tagastuse URL** — Claude Code pakub (eur.vevor.com "Minu tellimused"), Tarmo kinnitab täpse. KMKR Tarmo saadab arvelt.
5. **Cutover-kuupäev** — sihtkuupäev tingimusel et Faas 1 valmis. **❓ OOTAB konkreetset kuupäeva** (sulgudes oli näide, mitte otsus).

---

**Blokeerijate kokkuvõte (CRITICAL):** A1 (DNS/cert) · A2 (Montonio prod) · A3 (arve-seeria testtellimus) · A4 (juriidika) · A5 (prod SMTP). Kõik **Tarmo-poolne eeltöö** või **Tarmo-loaga k33g env** — koodi pool 0 blokeerijat.
