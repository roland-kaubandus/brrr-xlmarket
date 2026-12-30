# CUTOVER-INVENTUUR — vana süsteemi KÕIK väljuvad/sissetulevad ühendused

> Koostatud 2026-12-26, täiendatud sama päev (Tarmo täpsustus). Eesmärk: enne launch'i/cutover'it on uues süsteemis olemas kõik väljuvad ühendused, mida vaja.
>
> **⚠️ RAAMISTUS (Tarmo 2026-12-26):** Vana VPS **EI EKSISTEERI enam** (kolisime Hetznerisse). osta.ee, Facebook/Meta ja Google — **HETKEL KUSKIL MIDAGI POLE** (ei tooteid ega aktiivset feedi). Kõik kanalid seadistame **pärast launch'i puhtalt**. Seega see pole "migreeri elavaid ühendusi", vaid: **(a)** mida vana kood tegi → kas uues olemas; **(b)** ehita puuduvad feedid ENNE launch'i; **(c)** klõps-klõpsult juhis iga kanali konto loomiseks pärast launch'i.
>
> **tõendatud** = koodist/DB-st/DNS-ist/testist nähtud siin · **kontrollimata** = väline samm (platvormi UI, konto loomine), mida pole saanud ise läbi testida.

---

## 0. TL;DR — mis on puudu uues süsteemis (ENNE cutover'it ehitada)

| Kanal | Vana kood tegi | Uus Coolify | Tegevus enne launch'i |
|---|---|---|---|
| **osta.ee feed** | feed-sync [6] 4h | ✅ **EHITATUD 2026-12-26** — `/feeds/osta-ee.xml` live | — (osta.ee kontosse pärast launchi, §13) |
| **Facebook/Meta katalog feed** | feed-sync [6] 4h | ✅ **EHITATUD 2026-12-26** — `/feeds/facebook-feed.xml` live | — (Meta Commerce'i pärast launchi, §13) |
| **Google Shopping feed** | — (polnud) | ✅ **EHITATUD 2026-12-26** — `/feeds/google-feed.xml` live | — (GMC-sse pärast launchi, §13) |
| **sitemap.xml** | generate-sitemap.mjs | ✓ live (44482 loc) | ✓ olemas |
| **Meta Pixel** | kontrollimata (polnud aktiivne) | ✗ env tühi (staging+uo28) | **sea `NEXT_PUBLIC_META_PIXEL_ID`** kui uus Pixel loodud (§13 Meta) |
| **Google Search Console** | verification baked | ✓ sama token baked | ✓ olemas (vt §2) |
| **Google Analytics / GA4 / GTM** | ✗ (polnud koodis) | ✗ puudub | **otsus:** kas soovid GA4? (praegu kummaski pole) |
| **Montonio makse + webhook** | ✓ | ✓ moodul olemas | **registreeri UUS notification-URL Montonios** (sissetulev) |
| **SMTP/kirjad** | (old SMTP) | ✓ mailcow mail.xlrent.eu | ✓ MX juba cutover'itud (§6) |
| **Slack-alertid** | `~/bin/slack-send.py` | → Telegram | ✓ asendatud Telegramiga |

**Seis 2026-12-26:** kõik **3 feedi EHITATUD + LIVE + testitud** (smoke 61/61, igaühes 11891 toodet, sama SSoT, ET, õiged hinnad/laoseis). **Jääb enne launch'i:** Meta Pixel env (kui soovid Pixelit), Montonio webhook-URL registreerimine, GA4-otsus. Kõik muu olemas. Konto-ühendused = **pärast launch'i** (§13 klõps-klõpsult juhised).

---

## 1. MÜÜGIKANALID / FEEDID (väljuvad)

| Feed | Allikas (vana) | Sihtkoht | Sagedus | Uues? | Tegevus |
|---|---|---|---|---|---|
| **osta.ee XML** | `generate-osta-feed.mjs` | Osta.ee **tõmbab** `/feeds/osta-ee.xml` | öine [7.8] | ✅ **ehitatud 2026-12-26** (ET, 11891) | osta.ee kontosse pärast launchi (§13) |
| **Facebook/Meta katalog** | `generate-facebook-feed.mjs` | Meta Commerce **tõmbab** `/feeds/facebook-feed.xml` | öine [7.8] | ✅ **ehitatud 2026-12-26** (ET, 11891) | Meta Commerce'i pärast launchi (§13) |
| **Google Shopping** | — (polnud vanal) | GMC tõmbab `/feeds/google-feed.xml` | öine [7.8] | ✅ **ehitatud 2026-12-26** (ET, 11891) | GMC-sse pärast launchi (§13) |
| **sitemap.xml** | `generate-sitemap.mjs` | Google otsing (robots viitab) | 4h | ✓ live (44482 loc) | — |

- **Mehhanism:** kõik 4 = **pull** (platvorm tõmbab meie URL-i), mitte push. → launch = feed-URL registreerimine platvormi-poolel; feedid elavad juba samal pathil (`/feeds/*`), avalikud.
- **✅ EHITUS 2026-12-26 (TASK 5.2):** 3 feedi (osta.ee + Facebook/Meta + Google) **jagatud SSoT-ga** (`scripts/lib/feed-common.mjs` — üks kõlblikkus-värav: laos → hind>0 → ET → pilt; HARD RULE #5). Öine pipeline [7.8] genereerib kõik 3 (fail-loud per feed). Igaüks **11891 toodet** (identne kõlblikkus, tõendatud), ET-pealkirjad+kirjeldused, õiged hinnad (mitmeastmeline valem + KM) + laoseis. **Smoke S47 (GUARD, 3 ahelat) + S48/S49/S50 (LIVE) rohelised.** Testlingid staging'us:
  - osta.ee: `https://staging.xlmarket.ee/feeds/osta-ee.xml`
  - Meta/Facebook: `https://staging.xlmarket.ee/feeds/facebook-feed.xml`
  - Google: `https://staging.xlmarket.ee/feeds/google-feed.xml`
- **Hinnavõrdlused (hinnavaatlus.ee / kaup24 / pricerunner):** ✗ **EI leidu koodis** — ei kasutata. *(tõendatud: grep 0 vastet.)*
- **Teised turuplatsid:** ✗ ei leidu. Ainult osta.ee + Facebook + Google.

---

## 2. JÄLGIMINE

| Tööriist | Seis | Märkus |
|---|---|---|
| **Google Search Console** | ✓ **seadistatud** | verification token baked `layout.tsx` (root + locale), domeen xlmarket.ee |
| **Meta Pixel** | ⚠️ **komponent olemas, env tühi** | `components/MetaPixel.tsx`, gate `NEXT_PUBLIC_META_PIXEL_ID` — staging+uo28 **tühi** → pixel ei lae. Vana VPS env **kontrollimata** |
| **Google Analytics / GTM** | ✗ **EI OLE koodis** | grep 0 vastet (gtag/GTM/dataLayer). Kui vanal VPS-il GA GTM-i kaudu väliselt → kontrollimata |
| **structured data (JsonLd)** | ✓ olemas | Product/Breadcrumb/Organization/Website/Category — Google rich results + price-match |
| Clarity / Hotjar / Twitter pixel | ✗ ei ole | — |

**Tegevus:** kinnita vanal VPS-il kasutusel Meta Pixel ID → sea uues `NEXT_PUBLIC_META_PIXEL_ID`, muidu remarketing-publik kaob. Search Console domeen juba xlmarket.ee → cutoveril toimib edasi.

---

## 3. MAKSED · KULLERID · RAAMATUPIDAMINE

| Teenus | Seis | Märkus |
|---|---|---|
| **Montonio** (pangalink+kaart) | ✓ moodul täielik | `backend/src/modules/montonio/` + auto-capture subscriber + refund-reconcile job + webhook-valideerimine (JWT) |
| → **Montonio webhook (SISSETULEV)** | ⚠️ **cutover-kriitiline** | `notificationUrl` = Medusa avalik base. Montonio saadab PAID→capture callback'i. **Registreeri uus URL** (xlmarket.ee backend) Montonio portaalis ENNE cutover'it, muidu maksed ei kinnitu |
| Stripe / PayPal | ✗ ei ole | ainult Montonio |
| **Kullerid** (Omniva/DPD/Smartpost/Itella) | ✗ **integratsioon puudub** | mainitud ainult tarne-poliitika TEKSTIS (`legal-shipping`). Tarne = ühtne flat €4.99, täitmine käsitsi |
| **Raamatupidamine** (Merit/e-arveldaja/e-arve) | ✗ **integratsioon puudub** | grep 0 päris-vastet. Arved genereeritakse poes (`xl-report.ts` + invoice-e-post), väline RP-ühendus puudub |
| SMS (Messente/Twilio) | ✗ ei ole | — |

---

## 4. KIRJAD · UUDISKIRI

| Kanal | Seis |
|---|---|
| **Transaktsioonikirjad** (tellimus/arve/saatmine) | ✓ `email.ts` nodemailer → SMTP (`SMTP_HOST`...). emailGate SSoT |
| **SMTP relay** | self-hosted mailcow `mail.xlrent.eu` (MX juba cutover'itud, vt §6). *Väljuva SMTP relay vahetus prodis = D1 lahtine* |
| **Uudiskiri** | ✓ oma moodul (`modules/newsletter`), DB-subscribers, **single opt-in** (double→single 2026-12-08). Väline ESP (Mailchimp jne) = **ei ole**, planeeritud (#6) |
| SMS/push | ✗ ei ole |

---

## 5. SEO / URL-id / SUUNAMISED

| Element | Seis | Cutover-tegevus |
|---|---|---|
| **robots.txt** | ✓ dünaamiline (`robots.ts`): staging blokeerib KÕIK, prod lubab + sitemap | prod `NEXT_PUBLIC_BASE_URL=xlmarket.ee` → lubab indekseerimise. **Kontrolli, et prodis base EI sisalda "staging"** |
| **sitemap** | ✓ `/sitemap.xml` (44482 loc) | robots viitab |
| **301 slug-redirects** | ✓ 7 kirjet (`slug-redirects.generated.json` + middleware) — kategooria/handle ümbernimetused | sisemised, kanduvad buildiga |
| **.eu → .ee 301** | ⚠️ cutover-strateegia A | **sea 301 domeeni-tasandil** (`xlmarket.eu` → `xlmarket.ee`), et Google positsioon ei kaoks. (xlmarket.store dekommitud — scope'ist väljas.) |
| **Google verification** | ✓ baked (§2) | püsib |

---

## 6. DNS (praegu — tõendatud `dig` 2026-12-26)

| Domeen | A-kirje | MX | Tähendus |
|---|---|---|---|
| **xlmarket.ee** | 104.21.11.249 / 172.67.150.206 (**Cloudflare**) | `mail.xlrent.eu` (mailcow ✓) | sihtdomeen; Cloudflare proxy ees |
| **xlmarket.eu** | 65.21.126.235 (**see Coolify boks**) | elkdata.ee | → cutoveril 301 .ee-le (Variant (a) Cloudflare NS, Tarmo 2026-12-30) |
| ~~xlmarket.store~~ | — | — | **dekommitud 2026-12-30** (vana VPS retiring, ei teeninda meie brändi) |

- **xlmarket.ee MX = mail.xlrent.eu** → meilide cutover juba tehtud (Zone→mailcow 2026-10-17, vt mälu).
- Vana VPS Tailscale 100.93.186.17 ssh **timeout** (pole tailnetis) — vana masina crontab/nginx/env otse-kontroll ei õnnestunud.

---

## 7. SISSETULEVAD ühendused (mida vastu võtab)

| Ühendus | Allikas | Seis | Cutover |
|---|---|---|---|
| **Montonio webhook** (PAID/refund callback) | Montonio serverid → meie backend `notificationUrl` | ✓ moodul | **registreeri uus URL Montonios** (kriitiline) |
| **Feed-pull** (osta/fb/google) | Osta.ee / Meta / Google botid → `/feeds/*` | osta+fb puudu uues | ehita feedid + vaheta platvorm-URL |
| **Google/Meta botid** (sitemap, OG) | otsingubotid | ✓ | robots prodis lubab |

---

## 8. 11891 (feedis) vs 20213 (ET-tooted) — SELGITUS

```
Avaldatud tooteid kokku:            20254
  − tõlkimata (title_et/desc_et puudu):   41   → ET-kvalifitseeruvaid = 20213
ET-toodetest feedi EI lähe:
  − väljamüüdud (OOS):                  8297
  − pildita:                              25
  − hinnata:                               0
= FEEDIS (emitted):                   11891    ✓ (20254−41−8297−25 = 11891)
```

- **Vahe 20213 − 11891 = 8322 toodet** = ET-tõlgitud, AGA **väljamüüdud (8297)** või **pildita (25)**.
- **See on ÕIGE käitumine:** Google Shopping tohib näidata ainult **laos + ostetavaid** tooteid. OOS-toode feedis → Google disapproval / "price/availability mismatch".
- **Automaatne:** kui OOS-toode tuleb lattu tagasi (Meili `in_stock=true`), läheb **öisel [7.8] regeneril automaatselt feedi** — inimest vaja ei ole (HARD RULE #6).

---

## 9. PROD-TARNE kinnitus (read-only)

**Tõendatud** (uo28 prod-DB `shipping_option`, read-only SELECT 2026-12-26) — **identne staging'uga**:

| Tarneviis | Hind | Tüüp |
|---|---|---|
| **Tavaline tarne** | **€4.99** | flat (ainus päris) |
| Test tarne A | €7.99 | test-fixtuur |
| Test tarne B | €11.99 | test-fixtuur |

- Kaalu-lisatasu **ei ole**. → GMC + kõik feedid: tarne **€4.99** (KM 24% sees).
- ⚠️ Vana VPS tarne-konfiguratsiooni **ei saanud lugeda** (ssh timeout; VPS dekommimisel) — kui kahtlus, kinnita vana poe admin'ist. uo28 (cutover-siht) = €4.99.

---

## 10. VANA GMC KONTO — juhis MÕLEMAKS juhuks

> **Täpsustus 2026-12-26 (Tarmo):** kuna kanalites **hetkel midagi aktiivset pole** ja kõik seadistatakse puhtalt pärast launch'i → praktikas kehtib **juhtum B (puhas start)**. Täielik klõps-klõpsult uue konto juhis = **§13.1**. Allolev A-juhtum jääb juhuks, kui mõni vana Google-konto siiski eksisteerib.

### A) Kui vana GMC konto OLI olemas
1. Logi sisse **samale Google-kontole**, millega vana konto loodi → `merchants.google.com`.
2. **⚠️ Domeeni-lõks:** kui vana konto oli seotud **xlmarket.eu** (või vana .store, kui veel eksisteeris) domeeniga → tootelingid viitavad vanale domeenile. Pärast cutover'it (301 → .ee) Google näeb ümbersuunamist → võib tekitada disapproval'eid. **Lisa + kinnita uus domeen `xlmarket.ee`** ja suuna feed sellele.
3. **Vaheta feed-URL** vana (.eu) → `https://xlmarket.ee/feeds/google-feed.xml`.
4. **Eemalda vana feed** (vana XML), et ei oleks 2 feedi.
5. Üle vaata tarne (€4.99) + tagastus (14 päeva) seaded.

### B) Kui vana GMC kontot EI OLNUD (või "ei tea")
→ Loo uus konto nullist: **plaan §12 klõps-klõps** (`reports/google-merchant-plaan-2026-12-26.md`). Puhas start, domeen kohe xlmarket.ee.

> **Soovitus:** kui "ei tea" → kontrolli `merchants.google.com` oma Google-kontoga sisse logides, kas konto juba eksisteerib. Kui jah → A, kui ei → B.

---

## 11. LAUNCH-CHECKLIST (vana VPS kadunud → kanalid seadistame puhtalt pärast launch'i)

**ENNE launch'i (tehnika — suurelt osalt tehtud):**
1. ✅ **osta.ee feed** ehitatud + LIVE (`/feeds/osta-ee.xml`, SSoT, ET, õiged hinnad/laoseis, fail-loud [7.8])
2. ✅ **Facebook/Meta feed** ehitatud + LIVE (`/feeds/facebook-feed.xml`, sama SSoT)
3. ✅ **Google feed** ehitatud + LIVE (`/feeds/google-feed.xml`, sama SSoT)
4. ☐ **Meta Pixel ID** → `NEXT_PUBLIC_META_PIXEL_ID` (loo uus Pixel §13 Meta, kui soovid konversioonijälgimist)
5. ☐ **GA4-otsus** — kas soovid Google Analytics 4? (praegu kummaski pole; kui jah, lisa `NEXT_PUBLIC_GA_ID` + GA-script)
6. ☐ Kontrolli prod `NEXT_PUBLIC_BASE_URL=https://xlmarket.ee` (robots lubab indekseerimise)

**LAUNCH (uus stack live + 301):**
7. ☐ Uus stack live `xlmarket.ee` (strateegia A domeeni-swap)
8. ☐ **Montonio**: registreeri notification/webhook-URL (xlmarket.ee backend)
9. ☐ **301**: `xlmarket.eu` → `xlmarket.ee` (SEO säilib, kui vanal domeenil indeks oli; xlmarket.store dekommitud)

**PÄRAST launch'i (kanalite ühendamine — §13 klõps-klõpsult):**
10. ☐ **Google Merchant Center**: loo konto + lisa feed-URL `xlmarket.ee/feeds/google-feed.xml` (§13.1)
11. ☐ **osta.ee**: loo müüja-konto + registreeri feed-URL `xlmarket.ee/feeds/osta-ee.xml` (§13.2)
12. ☐ **Meta Commerce**: loo katalog + data-feed `xlmarket.ee/feeds/facebook-feed.xml` + Pixel (§13.3)
13. ☐ Kontrolli: iga platvorm tõmbas feedi OK (tooted ilmuvad), maksed laekuvad

---

## 12. LAHTISED / OTSUSED (Tarmo)
- **Meta Pixel** — kas soovid Pixelit (konversioonijälgimine)? Vana polnud aktiivne. Kui jah → §13.3 loob uue ID → `NEXT_PUBLIC_META_PIXEL_ID`.
- **GA4 / Google Analytics** — kas soovid? Praegu **kummaski süsteemis pole** (ei vanas koodis, ei uues). Search Console ≠ Analytics.
- **Väljuva SMTP relay** prodis (D1) — vt mälu `mail-mx-cutover-mailcow`.
- **Osta.ee kategooria-mäpping** — osta.ee võib nõuda oma kategooria-puud; feedis saadame oma L1-nime (vajadusel täpsustame pärast konto loomist, §13.2).

---

## 13. KANALITE ÜHENDAMINE PÄRAST LAUNCH'I — klõps-klõpsult (Tarmole)

> **Märgistus:** **tõendatud** = meiepoolne samm, mida olen ise kontrollinud (feed-URL töötab, smoke-testitud). **kontrollimata** = väline platvormi-UI samm — platvormide menüüd muutuvad, nii et täpne nupu-nimi võib erineda; loogika/järjekord on õige, konkreetset klõpsu pole saanud ise teha. Kõik 3 feedi on **avalikud** (ei vaja autentimist) → platvorm saab neid otse tõmmata.
>
> **Feed-URL-id pärast launch'i (prod):**
> - Google: `https://xlmarket.ee/feeds/google-feed.xml`
> - osta.ee: `https://xlmarket.ee/feeds/osta-ee.xml`
> - Meta: `https://xlmarket.ee/feeds/facebook-feed.xml`
>
> *(Staging'us testimiseks sama path `staging.xlmarket.ee` all — **tõendatud** töötab, smoke 61/61.)*

### 13.1 Google Merchant Center *(feed: Google Shopping)*

**kontrollimata** (väline Google-UI; järgi loogikat, nupu-nimed võivad erineda):
1. Mine `merchants.google.com`, logi sisse oma Google-kontoga. Kui küsib — loo uus Merchant Center konto (ärinimi: XLmarket, riik: Eesti, valuuta: EUR).
2. **Business information** → sisesta ärinimi, aadress, klienditeeninduse e-post/telefon.
3. **Verify your website** → sisesta `https://xlmarket.ee`. Kinnitus: Google pakub HTML-tag või Search Console meetodi. **Meil on juba Search Console verification-token kood-sisse küpsetatud** (*tõendatud §2*) → vali **"Search Console"** meetod, see peaks kohe rohelise linnukese andma.
4. **Shipping** → lisa tarneklass: Eesti, **€4.99** (*tõendatud prod-seadetest §9*), tasuta piir kui soovid.
5. **Taxes** → Eesti: hinnad sisaldavad KM-i (24%) → "prices include tax" (meie feedis hinnad on KM-ga, *tõendatud*).
6. **Products → Feeds → (+)** → **Scheduled fetch** (mitte üleslaadimine). Sisesta:
   - Feed name: `XLmarket ET`
   - Country: Eesti · Language: eesti
   - Fetch URL: `https://xlmarket.ee/feeds/google-feed.xml`
   - Fetch sagedus: päevas (öine; meie pipeline uuendab öösel).
7. Salvesta → Google teeb esimese fetch'i. **Diagnostics** näitab kinnitatud/tagasilükatud tooteid. Feed sisaldab juba `g:gtin` + `g:mpn` + `g:google_product_category` (*tõendatud* — nõutud väljad olemas).

### 13.2 osta.ee *(müügiplatform)*

**kontrollimata** (osta.ee müüja-UI; osta.ee feed-liidese täpne asukoht vajab nende müügitoe kinnitust):
1. Loo/ava **osta.ee müüja (äri) konto** (osta.ee → "Müü" / ärikliendi registreerimine; vajab ettevõtte andmeid + lepingut).
2. Võta ühendust osta.ee müügitoega (või iseteeninduses, kui on) ja ütle, et soovid **XML-feed importi** (automaatne tootekataloog), mitte käsitsi-sisestust.
3. Anna neile feed-URL: `https://xlmarket.ee/feeds/osta-ee.xml`.
   - Feed vorming: `<offers>/<offer>` iga tootega (id, name, description, url, price, image, category) — *tõendatud struktuur, smoke S49*.
4. Kui osta.ee nõuab **oma kategooria-puud** → täpsusta nendega mäpping; meie saadame oma L1-kategooria nime (vajadusel lisame feedi osta-kategooria-koodi, kui nad koodide loendi annavad — **lahtine §12**).
5. Lase neil teha testimport → kontrolli, et hinnad (KM-ga) + laoseis + pildid tulevad õigesti.

> **NB:** osta.ee-l pole alati avalikku self-service feed-liidest — tihti käib see müügitoe kaudu. Täpne klõps-rada **kontrollimata** kuni konto loodud + nende liides näha.

### 13.3 Meta Commerce (Facebook/Instagram pood) *(feed + Pixel)*

**kontrollimata** (Meta Business UI muutub sageli):
1. Mine `business.facebook.com` → **Business Manager** (loo, kui pole: ärinimi XLmarket, seo Facebook-leht + Instagram).
2. **Commerce Manager** (`business.facebook.com/commerce`) → **+ Add catalog** → tüüp **E-commerce** → loo käsitsi (mitte platvormi-plugin).
3. Katalogis **Data sources → Add items → Use a data feed → Scheduled feed**:
   - Feed URL: `https://xlmarket.ee/feeds/facebook-feed.xml`
   - Sagedus: Daily · ajavöönd Europe/Tallinn.
   - Valuuta: EUR.
4. Meta loeb RSS-i (`xmlns:g`, `g:id`, `g:availability`, `g:price`, `g:gtin`) — *tõendatud struktuur, smoke S50; Google RSS = sama vorming mis Meta ootab*.
5. **Pixel (valikuline, konversioonijälgimine):** Events Manager → **Connect data → Web → Create Pixel** → kopeeri **Pixel ID** → anna mulle, ma sean `NEXT_PUBLIC_META_PIXEL_ID` (prod env, HARD RULE #12 — logi + Telegram) → deploy. *(Praegu env tühi — tõendatud §2; ilma Pixelita feed-pood töötab, aga konversioone ei jälgi.)*
6. **Domeeni-kinnitus:** Business Settings → Brand Safety → **Domains** → lisa `xlmarket.ee` → kinnita (meta-tag või DNS-TXT). Vajalik enne reklaami/Shop'i avaldamist.
7. Kontrolli Commerce Manageris, et tooted kinnitatud (gtin olemas → 100% identifitseeritav, *tõendatud* — feed gtin 11891/11891).

> **Ühine muster kõigile 3-le:** **Scheduled/pull feed** (platvorm tõmbab meie URL-i öösel), feed-URL = `xlmarket.ee/feeds/<x>.xml`, sisu uueneb automaatselt öise pipeline'iga. Ükski ei vaja käsitsi-üleslaadimist ega push'i meie poolt.
