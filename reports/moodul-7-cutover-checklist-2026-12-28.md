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
| **6** | Vanad domeenid → 301 (.eu + .store) | **Tarmo** (DNS) + Claude Code (Traefik) | VAJA ÄRA TEHA |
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

---

## FAAS 1 — Tarmo-eeltöö (CRITICAL — cutover ei saa alata enne)

> Need on **ainult Tarmo** teha (välised kontod / juriidika). Claude Code ei saa neid teha ega kontrollida — ainult meelde tuletada.

- [ ] **A2 — Montonio PROD-võtmed** — praegu test/sandbox. Hangi Montonio kontost prod API key + secret. → annad Claude Code'ile, see seab k33g env (loal, Faas 3). **Ilma selleta maksed prodis EI TOIMI.**
- [ ] **A3 — Raamatupidaja kinnitus** — arve-seeria (XL-AAAA-NNNNN) + kreeditarve (XL-KR-…) loogika OK. Üks **päris testtellimus** storefront Montonio-sandboxist läbi (admin osaline tagastus → kreeditarve). Loendur prefiksi-põhine → prod algab 00001, 0 duplikaati.
- [ ] **A4 — Juriidilised lehed** — müügitingimused, privaatsus, tagastus (14p eraisik + B2B tingimustega, vt [[b2b-tagastus-otsus]]), kontakt. Loed + kinnitad sisu.
- [ ] **GA4 otsus** — kas soovid Google Analytics 4? Praegu **kummaski süsteemis pole**. JAH → Claude Code lisab `NEXT_PUBLIC_GA_ID` + script.
- [ ] **Meta Pixel otsus** — kas soovid konversioonijälgimist? JAH → loo Pixel (Faas 8.3) → annad ID → Claude Code seab `NEXT_PUBLIC_META_PIXEL_ID`.
- [ ] **VEVOR KMKR + tarnija-tagastuse URL** (Moodul 5) — reaalne `return_url_template` + KMKR → `config/suppliers.yaml` (praegu null).

---

## FAAS 2 — Testandmete koristus + test-tarneviisid välja (Claude Code, loal)

> **Strateegia A tähtis nüanss:** staging-DB = prod-DB (sama box, domeeni-swap). Seega KÕIK test-tellimused / test-tarneviisid / test-arved peavad olema koristatud ENNE swap'i, muidu jäävad prodi.

- [ ] **Test-tarneviisid OFF** — jäta ainult **Tavaline tarne €4.99**. Peida/kustuta *Test tarne A (€7.99)* + *Test tarne B (€11.99)* (`shipping_option`, prod-DB uo28-l identne — kontrollitud read-only). → Claude Code SELECT-kontroll + UPDATE (stack-lock, loal).
- [ ] **Test-tellimused + test-arved kustutus** — eemalda kõik claude-code-test / sandbox-tellimused + nende arved. XL-TEST arve-seeria read-id'd eemalda (A3 runbook).
- [ ] **Test-identiteet** — `claude-code-test@xlmarket.ee` jääb (ei ole prod-kasutaja); review_decision_log test-read'id OK jätta (ajalugu).
- [ ] **Uudiskiri-subscribers** — kontrolli, et test-aadressid (naissaar.eu välja arvatud) koristatud.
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

> Alus: `reports/moodul-9-vanad-domeenid-301-2026-12-28.md`. **Path-säilitav 301** (mitte avalehele). **⚠️ MÕLEMAL vanal domeenil töötav e-post → MX/SPF/DKIM puutumata.**

- [ ] **xlmarket.eu** → Variant (b): A juba k33g-l (65.21.126.235), MX otse elkdata → **Claude Code lisab AINULT Traefik 301** → xlmarket.ee (path-säilitav) + LE cert. **Tarmo tegevus: 0.**
- [ ] **xlmarket.store** → Variant (a): .store MX = iseenda A (vana VPS) → (b) tapaks e-posti. **OTSUS (Tarmo):** kas .store e-post kasutuses?
  - EI → Variant (b) OK (Claude Code Traefik 301).
  - JAH → Variant (a): Tarmo viib NS Cloudflare'i (MX/SPF/DKIM/DMARC üle ENNE NS-vahetust) + Cloudflare Redirect Rule `xlmarket.store/*` → `https://xlmarket.ee/$1`.
- [ ] **Spot-check** cutover-järgselt: `curl -I https://xlmarket.store/et/toode/<handle>` → 301 Location xlmarket.ee; 404-de kontroll (sama repo → risk madal).

---

## FAAS 7 — Cutover-järgne kontroll (CRITICAL)

- [ ] **(Claude Code)** Täis-smoke prod-URL-i vastu: `QA_SMOKE_URL=https://xlmarket.ee ...` → **X/X roheline**.
- [ ] **(Tarmo + Claude Code)** **Päris maksetest** — storefront → Montonio prod (väike summa) → PAID → capture → arve XL-2026-00001 + kiri saabub.
- [ ] **(Claude Code)** `robots.txt` prodis lubab indekseerimise + viitab sitemapile (44522 loc).
- [ ] **(Claude Code)** `sitemap.xml` + feedid live: `/feeds/{google,osta-ee,facebook}-feed.xml` (11891 toodet igaühes).
- [ ] **(Claude Code)** Cert kehtiv (LE, mitte self-signed); HTTPS roheline.
- [ ] **(Claude Code)** Öine pipeline jookseb prod-DB vastu rc=0; Telegram STATUS.
- [ ] **(Tarmo)** XL Admin (tarmo@naissaar.eu) login prodis töötab.

---

## FAAS 8 — Kanalite ühendamine (VAJA ÄRA TEHA — päevad pärast, Tarmo platvormi-UI)

> Vana VPS kadunud → kõik kanalid puhtalt (juhtum B). Feedid juba live + avalikud (pull). Klõps-klõpsult: `cutover-inventuur-2026-12-26.md` §13 + `google-merchant-plaan-2026-12-26.md`.

- [ ] **8.1 Google Merchant Center** — loo konto → verifitseeri `xlmarket.ee` (Search Console meetod, token juba baked) → Shipping €4.99 → Taxes "prices include tax" → Scheduled fetch `https://xlmarket.ee/feeds/google-feed.xml` (päevas). Feed sisaldab g:gtin+g:mpn+g:google_product_category.
- [ ] **8.2 osta.ee** — müüja-konto → XML-feed import `https://xlmarket.ee/feeds/osta-ee.xml` (tihti müügitoe kaudu; kategooria-mäpping lahtine).
- [ ] **8.3 Meta Commerce** — Business Manager → Commerce Manager → katalog → Scheduled feed `https://xlmarket.ee/feeds/facebook-feed.xml` (Daily, EUR) → domeeni-kinnitus xlmarket.ee → (valikuline) Pixel ID → Claude Code seab env.
- [ ] **Kontroll:** iga platvorm tõmbas feedi OK (tooted ilmuvad).

---

## FAAS 9 — Rollback-plaan (Claude Code)

- [ ] **uo28 (vana prod)** jääb külmutatud **30 päeva backup**iks. Ära kustuta.
- [ ] **Kui swap katki** (cert / DNS / maksed): Tarmo pöörab `xlmarket.ee` A-kirje tagasi uo28-le; k33g jääb `staging.xlmarket.ee` alla.
- [ ] **DB backup** enne Faas 2 koristust — snapshot (saab taastada test-andmed, kui vale kustutus).
- [ ] **HARD RULE #7:** intsidendi-kahtlus → salvesta logid ENNE redeploy'd.

---

## AVATUD OTSUSED (Tarmo — vajan enne cutover'it)

1. **xlmarket.store e-post kasutuses?** (määrab .store 301 variandi a/b) — Faas 6.
2. **GA4 soovid?** (praegu pole kummaski) — Faas 1.
3. **Meta Pixel soovid?** — Faas 1.
4. **VEVOR KMKR + tarnija-tagastuse URL** — Faas 1 (Moodul 5 täiendus).
5. **Cutover-kuupäev** — millal Faas 4 (DNS-swap) teeme?

---

**Blokeerijate kokkuvõte (CRITICAL):** A1 (DNS/cert) · A2 (Montonio prod) · A3 (arve-seeria testtellimus) · A4 (juriidika) · A5 (prod SMTP). Kõik **Tarmo-poolne eeltöö** või **Tarmo-loaga k33g env** — koodi pool 0 blokeerijat.
