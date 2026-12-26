# CUTOVER-INVENTUUR — vana süsteemi KÕIK väljuvad/sissetulevad ühendused

> Koostatud 2026-12-26. Read-only uuring, **midagi ei muudetud**. Eesmärk: enne cutover'it (vana VPS `xlmarket.store` → uus Coolify `xlmarket.ee`) ei tohi ükski väljuv ega sissetulev ühendus katkeda.
> **tõendatud** = koodist/DB-st/DNS-ist nähtud siin · **kontrollimata** = vana VPS live-olek (Tailscale `100.93.186.17` **ssh timeout — pole praegu tailnetis**, ei saanud vana masina crontab/env/nginx otse lugeda; kõik allpool = repo-kood, mis vanal VPS-il jookseb).

---

## 0. TL;DR — mis on puudu uues süsteemis (ENNE cutover'it ehitada)

| Kanal | Vana VPS | Uus Coolify | Tegevus enne cutover |
|---|---|---|---|
| **osta.ee feed** | ✓ feed-sync [6] 4h | ✗ **PUUDUB** | **ehita** import-pipeline'i (nagu google-feed [7.8]) |
| **Facebook/Meta katalog feed** | ✓ feed-sync [6] 4h | ✗ **PUUDUB** | **ehita** import-pipeline'i |
| **Google Shopping feed** | ✗ (polnud) | ✓ **[7.8] tehtud täna** | — (GMC-sse pärast launchi) |
| **sitemap.xml** | ✓ generate-sitemap.mjs | ✓ live (44482 loc) | ✓ olemas |
| **Meta Pixel** | kontrollimata (env old VPS) | ✗ env tühi (staging+uo28) | **kinnita vana pixel-ID → sea `NEXT_PUBLIC_META_PIXEL_ID`** |
| **Google Search Console** | ✓ verification baked | ✓ sama token baked | ✓ olemas (vt §3) |
| **Montonio makse + webhook** | ✓ | ✓ moodul olemas | **registreeri UUS notification-URL Montonios** (sissetulev) |
| **SMTP/kirjad** | ✓ (old SMTP) | ✓ mailcow mail.xlrent.eu | ✓ MX juba cutover'itud (§6) |
| **Slack-alertid** | ✓ `~/bin/slack-send.py` | → Telegram | ✓ asendatud Telegramiga |

**Puudu = 2 feedi (osta.ee + Facebook) + Meta Pixel env + Montonio webhook-URL.** Kõik muu olemas või ei vaja.

---

## 1. MÜÜGIKANALID / FEEDID (väljuvad)

| Feed | Allikas (vana) | Sihtkoht | Sagedus | Uues? | Tegevus |
|---|---|---|---|---|---|
| **osta.ee XML** | `generate-osta-feed.mjs` → `data/feeds/osta-ee.xml` | Osta.ee **tõmbab** URL-ilt (`/feeds/osta-ee.xml`) | 4h (feed-sync [6]) | ✗ **puudu** | ehita pipeline'i + Osta.ee-s URL vaheta |
| **Facebook/Meta katalog** | `generate-facebook-feed.mjs` → `data/feeds/facebook-feed.xml` | Meta Commerce **tõmbab** scheduled feed URL-ilt | 4h | ✗ **puudu** | ehita pipeline'i + Meta-s URL vaheta |
| **Google Shopping** | — (polnud vanal) | GMC tõmbab `/feeds/google-feed.xml` | öine [7.8] | ✓ **tehtud 2026-12-26** | GMC-sse pärast launchi |
| **sitemap.xml** | `generate-sitemap.mjs` | Google otsing (robots viitab) | 4h | ✓ live | — |

- **Mehhanism:** kõik 4 = **pull** (platvorm tõmbab meie URL-i), mitte push. → cutover = URL vahetus platvormi-poolel + uus feed peab samal pathil (`/feeds/*`) elama.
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
| **.eu/.store → .ee 301** | ⚠️ cutover-strateegia A | **sea 301 domeeni-tasandil** (`xlmarket.eu` + `xlmarket.store` → `xlmarket.ee`), et Google positsioon ei kaoks |
| **Google verification** | ✓ baked (§2) | püsib |

---

## 6. DNS (praegu — tõendatud `dig` 2026-12-26)

| Domeen | A-kirje | MX | Tähendus |
|---|---|---|---|
| **xlmarket.ee** | 104.21.11.249 / 172.67.150.206 (**Cloudflare**) | `mail.xlrent.eu` (mailcow ✓) | sihtdomeen; Cloudflare proxy ees |
| **xlmarket.eu** | 65.21.126.235 (**see Coolify boks**) | elkdata.ee | → cutoveril 301 .ee-le |
| **xlmarket.store** | 65.109.86.254 (**vana VPS avalik**) | self | praegu LIVE prod; → cutoveril 301 .ee-le |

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
- ⚠️ Vana VPS (`xlmarket.store`, praegune päris-live) tarne-konfiguratsiooni **ei saanud lugeda** (ssh timeout) — kui kahtlus, kinnita vana poe admin'ist. uo28 (cutover-siht) = €4.99.

---

## 10. VANA GMC KONTO — juhis MÕLEMAKS juhuks

### A) Kui vana GMC konto OLI olemas
1. Logi sisse **samale Google-kontole**, millega vana konto loodi → `merchants.google.com`.
2. **⚠️ Domeeni-lõks:** kui vana konto oli seotud **xlmarket.store** või **.eu** domeeniga → tootelingid viitavad vanale domeenile. Pärast cutover'it (301 → .ee) Google näeb ümbersuunamist → võib tekitada disapproval'eid. **Lisa + kinnita uus domeen `xlmarket.ee`** ja suuna feed sellele.
3. **Vaheta feed-URL** vana (.store/.eu) → `https://xlmarket.ee/feeds/google-feed.xml`.
4. **Eemalda vana feed** (vana .store XML), et ei oleks 2 feedi.
5. Üle vaata tarne (€4.99) + tagastus (14 päeva) seaded.

### B) Kui vana GMC kontot EI OLNUD (või "ei tea")
→ Loo uus konto nullist: **plaan §12 klõps-klõps** (`reports/google-merchant-plaan-2026-12-26.md`). Puhas start, domeen kohe xlmarket.ee.

> **Soovitus:** kui "ei tea" → kontrolli `merchants.google.com` oma Google-kontoga sisse logides, kas konto juba eksisteerib. Kui jah → A, kui ei → B.

---

## 11. CUTOVER-CHECKLIST (järjekord: uus live + URL vahetatud ENNE vana väljalülitamist)

**ENNE cutover'it (ehita):**
1. ☐ **osta.ee feed** import-pipeline'i (SSoT, ET, õiged hinnad/laoseis, fail-loud — nagu [7.8])
2. ☐ **Facebook feed** import-pipeline'i (sama muster)
3. ☐ **Meta Pixel ID** → `NEXT_PUBLIC_META_PIXEL_ID` (kinnita vana pixel-ID)
4. ☐ Kontrolli prod `NEXT_PUBLIC_BASE_URL=https://xlmarket.ee` (robots lubab indekseerimise)

**CUTOVER (URL vaheta ENNE vana kinni):**
5. ☐ Uus stack live `xlmarket.ee` (strateegia A domeeni-swap)
6. ☐ **Montonio**: registreeri uus notification/webhook-URL (xlmarket.ee backend)
7. ☐ **Osta.ee**: vaheta feed-URL → `xlmarket.ee/feeds/osta-ee.xml`
8. ☐ **Meta Commerce**: vaheta feed-URL → `xlmarket.ee/feeds/facebook-feed.xml`
9. ☐ **GMC**: lisa feed-URL `xlmarket.ee/feeds/google-feed.xml` (konto A või B, §10)
10. ☐ **301**: `xlmarket.eu` + `xlmarket.store` → `xlmarket.ee` (SEO säilib)

**PÄRAST (vana välja):**
11. ☐ Kontrolli: uued feedid platvormidel tõmmatud OK (osta/fb/google), maksed laekuvad
12. ☐ **Vana VPS feed-sync.sh cron VÄLJA** (`0 */4 * * *`) — et ei jookseks 2 feed-generaatorit paralleelselt
13. ☐ Vana VPS 30p backupina (CLAUDE.md strateegia A), siis välja

---

## 12. LAHTISED (vajavad Tarmo/vana-VPS kontrolli)
- **Meta Pixel ID** — mis ID vanal VPS-il? (ssh timeout, ei saanud lugeda)
- **Vana GMC konto** — oli/ei olnud? (§10)
- **Vana VPS crontab** — kas AINULT feed-sync.sh 4h, või veel cron'e? (ei saanud lugeda — repo järgi ainult feed-sync)
- **GA/GTM väliselt** — kas vanal VPS-il Google Analytics GTM-konteineri kaudu (koodis pole)?
- **Väljuva SMTP relay** prodis (D1) — vt mälu `mail-mx-cutover-mailcow`
