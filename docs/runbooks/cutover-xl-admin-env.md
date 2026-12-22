# Runbook — xl-admin env cutover'il (uo28 prod)

> Loodud 2026-09-24 (1f0a tee A). **Ainult nimed + kirjeldused — VÄÄRTUSI siin EI OLE.**

## Kontekst

`/xl-admin` (sh review-bucket) + `/admin-login` vajavad server-side auth-env-e, mida
Coolify compose EI mapi vaikimisi storefront-konteinerisse. `storefront/lib/admin-env.ts`
(`getMissingAdminEnv`) jõustab **FAIL-LOUD** — puudu env → selge nimekiri, MITTE 500.

Staging (k33g) sai need 2026-09-24. **Prod (uo28) vajab cutoveril SAMU env-e** — muidu
prod xl-admin ei avane (FAIL-LOUD kuvab puuduva nimekirja).

## Kohustuslikud env-id (storefront service)

| Env | Kirjeldus | Allikas |
|---|---|---|
| `ADMIN_SESSION_SECRET` | Admin-cookie JWT allkiri. Nõue **≥32 märki**. Genereeri `openssl rand -hex 32`. | Coolify UI env (prod eraldi saladus, mitte staging'i oma) |
| `TARMO_ADMIN_EMAIL` | UI-värava login-email. | Coolify UI env |
| `TARMO_ADMIN_PASS` | UI-värava login-parool. **Tarmo sisestab ise.** | Coolify UI env |
| `MEDUSA_ADMIN_EMAIL` | storefront→Medusa teenuskonto email (emailpass). | Coolify UI env |
| `MEDUSA_ADMIN_PASSWORD` | teenuskonto parool. Loo konto: `npx medusa user -e <email> -p <parool>` prod Medusas. | Coolify UI env |
| `MEDUSA_BACKEND_URL` | Medusa base-URL. **Compose'is literaalina `http://medusa:9000`** → Coolify env EI vaja. | `docker-compose.yml` (git) |

## Cutover-sammud (uo28)

1. Loo prod Medusas eraldi teenuskonto: `docker exec <prod-medusa> npx medusa user -e xl-admin-service@xlmarket.ee -p <tugev-parool>`.
2. Genereeri **uus** `ADMIN_SESSION_SECRET` prodile (`openssl rand -hex 32`) — **ära taaskasuta staging'i oma**.
3. Coolify prod-app env: sea `ADMIN_SESSION_SECRET`, `TARMO_ADMIN_EMAIL`, `TARMO_ADMIN_PASS`, `MEDUSA_ADMIN_EMAIL`, `MEDUSA_ADMIN_PASSWORD`. (`MEDUSA_BACKEND_URL` tuleb compose'ist.)
4. Redeploy prod storefront (compose `environment:` muutus jõustub konteineri recreate'iga).
5. Kontroll: `https://<prod>/xl-admin/review-bucket` avaneb pärast login'i (mitte FAIL-LOUD ekraan).

> **Kontrollnimekiri = `storefront/.env.example`** (sama komplekt, nimed + kirjeldused).

---

# E-mail / SMTP env cutover'il (uo28 prod medusa + worker)

> Lisatud 2026-10-17 (1f0a read-only audit). Erand header-reeglist: **mitte-saladus-väärtused** (aadressid)
> on siin tahtlikult kirjas (cutover-sihtväärtused); **saladus (SMTP_PASSWORD) AINULT räsi-sõrmejäljena**,
> mitte parool ise.
>
> **📍 Aadresside marsruutimine (alias→postkast), DNS (SPF/DKIM/DMARC), NDR-nähtavus:**
> `docs/runbooks/email-aadressid.md`. Meili-kodu = mailcow `mail.xlrent.eu` (MX Zone→mailcow 2026-10-17).

## Prod SIHT-väärtused (mida uo28 peab cutover'i järel kandma)

| Env | Prod siht-väärtus | Teenus |
|---|---|---|
| `SMTP_USER` | `noreply@xlmarket.ee` | medusa + worker |
| `SMTP_PASSWORD` | *(saladus — Coolify UI)* **sha256 algab `deb7ef7a…`** | medusa + worker |
| `SMTP_HOST` / `SMTP_PORT` | *(sisemine relay — Coolify UI)* | medusa + worker |
| `EMAIL_FROM` | `tellimused@xlmarket.ee` | medusa + worker |
| `EMAIL_REPLY_TO` | `info@xlmarket.ee` | medusa + worker |
| `EMAIL_INVOICE` | `arved@xlmarket.ee` (arve BCC-koopia raamatupidamisse; vt arve-muudatus 2026-10-14) | medusa + worker |
| `EMAIL_ADMIN` | `tellimused@xlmarket.ee` (uue-tellimuse admin-teade) | medusa + worker |
| `EMAIL_FROM_NAME` | *(valikuline; puudu → koodi vaikeväärtus `XLmarket.ee`)* | medusa + worker |
| `EMAIL_DISABLED` | **LÕPPSEIS: PUUDUB** (prod saadab). ⚠️ cutover-AKNA ajal AJUTISELT `true` → EEMALDATAKSE (vt §D e-maili kill-switch sekvents) | medusa + worker |
| `EMAIL_ALLOWLIST` | **PUUDUB** (prod saadab kõigile) — allowlist ainult staging'us, prodis EI SEATA kunagi | medusa + worker |

## Coolify Production env — SEADISTATUD (Tarmo 2026-10-17)

Tarmo seadis Production plokki (redeploy'd EI tehtud — jõustub cutover'iga):
`SMTP_USER=noreply@xlmarket.ee` · `SMTP_PASSWORD` (räsi `deb7ef7a…`, app-parool) ·
`EMAIL_FROM=tellimused@xlmarket.ee` · **`EMAIL_REPLY_TO=info@xlmarket.ee` (LISATUD — varasem auk lahendatud)** ·
`EMAIL_ADMIN=tellimused@xlmarket.ee` · `EMAIL_INVOICE=arved@xlmarket.ee`.
`EMAIL_ALLOWLIST` ja `EMAIL_DISABLED` **EI OLE seatud** (kontrollitud) → prod saadab.

- **`EMAIL_FROM_NAME` EI OLE Coolifys** → saatja-nimeks jääb koodi default `XLmarket.ee`. Kui soovitakse muud → lisa.
- **Coolify list-envs API maskib väärtused** (`value=None`) → Coolifys staged väärtusi EI SAA API-st kinnitada;
  õigsust näeb Coolify UI-s (secrets shown-once) JA lõplikult jooksvas konteineris cutover-redeploy järel (allpool).

## 📸 Hetkeseis — jooksev uo28 konteiner (2026-10-17, EI redeploy'tud, VANAD väärtused — ootuspärane)

| Env | Jooksev konteiner (vana) | Prod siht (cutover) |
|---|---|---|
| `SMTP_USER` | `server@xlrent.eu` | `noreply@xlmarket.ee` |
| `SMTP_PASSWORD` | sha256 `9a1b333e…` len=14 | sha256 `deb7ef7a…` |
| `EMAIL_FROM` | `info@xlmarket.ee` | `tellimused@xlmarket.ee` |
| `EMAIL_REPLY_TO` | *(puudub)* | `info@xlmarket.ee` |
| `EMAIL_INVOICE` / `EMAIL_ADMIN` | `tarmo@naissaar.eu` / `tarmo@naissaar.eu` | `arved@xlmarket.ee` / `tellimused@xlmarket.ee` |
| `EMAIL_DISABLED` / `EMAIL_ALLOWLIST` | *(puudub)* ✓ | *(puudub)* ✓ |

> Konteiner = vanad väärtused on **õige seis** — uo28 pole redeploy'tud, env-muutus jõustub alles recreate'il.

## §D — E-maili kill-switch cutover-akna sekvents (Tarmo 2026-11-08)

> **Reegel (Tarmo):** `EMAIL_DISABLED` on prodis AINULT cutover-akna ajal (`true` kuni kontrollid + testkiri tehtud), siis EEMALDATAKSE. **LÕPPSEIS: `EMAIL_DISABLED` JA `EMAIL_ALLOWLIST` mõlemad PUUDUVAD** → prod saadab kõigile, ilma kaitseta. (Allowlisti prodis EI kasutata kunagi, ka akna ajal mitte.)
>
> **Miks ajutine kill-switch:** cutover-akna alguses läheb storefront live ja D1 SMTP-mandaat vahetub (`server@xlrent.eu`→`noreply@xlmarket.ee`). Kuni mandaadi + voo kontroll pole tehtud, EI tohi päris kliendile ekslik/pooleldi-seadistatud kiri välja minna. `EMAIL_DISABLED=true` = turvavõrk selle akna ajaks.

**Sekvents (järjekorras, ükski samm ei tohi jääda):**

1. **Akna algus — kill-switch SISSE.** Prod uo28 env (Coolify, Tarmo loal — HARD RULE #12 r2): sea `EMAIL_DISABLED=true` + D1 SMTP-mandaat (`SMTP_USER=noreply@xlmarket.ee`, `SMTP_PASSWORD` app-parool sha `deb7ef7a…`). Redeploy. Storefront läheb live, kirjad BLOKEERITUD.
2. **Kontrollid (kill-switch veel `true`):** jooksva konteineri env-räsi (§ allpool samm 1) — `SMTP_USER=noreply@`, parool sha `deb7ef7a`, `EMAIL_FROM=tellimused@`, `EMAIL_REPLY_TO=info@`, `EMAIL_DISABLED=true` KEHTIB. Montonio/webhook/order-voog kontroll (E2) — tellimus TEKIB, aga kiri EI lähe (ootuspärane, kill-switch sees).
3. **Testkiri — kill-switch VÄLJA.** EEMALDA `EMAIL_DISABLED` prod env-ist (kustuta muutuja, mitte `=false`) + redeploy. ⚠️ **testkiri saadetakse PÄRAST eemaldamist**, sest `EMAIL_DISABLED=true` blokeerib KÕIK (ka testi). Saada testkiri (prod testtellimus tarmo@naissaar.eu-le) → kinnitus + arve (PDF) jõuab, `From:`=`tellimused@xlmarket.ee`, `Reply-To:`=`info@xlmarket.ee`.
4. **Lõppseis — KONTROLLSAMM (KOHUSTUSLIK):** kinnita jooksvast konteinerist, et **`EMAIL_DISABLED` JA `EMAIL_ALLOWLIST` MÕLEMAD PUUDUVAD**:
   ```bash
   for C in $(docker ps --format '{{.Names}}' | grep -E '^medusa(-worker)?-uo28'); do
     echo "=== $C ==="
     docker exec "$C" sh -c 'printf "EMAIL_DISABLED=[%s] EMAIL_ALLOWLIST=[%s]\n" "$(printenv EMAIL_DISABLED)" "$(printenv EMAIL_ALLOWLIST)"'
   done
   # OODATUD mõlemal: EMAIL_DISABLED=[] EMAIL_ALLOWLIST=[]  (mõlemad TÜHJAD = puuduvad)
   ```
   Kui kumbki EI ole tühi → prod EI ole lõppseisus → eemalda + redeploy enne kui pood kliente teenindab.
5. **Kui testkiri (samm 3) EBAÕNNESTUB:** sea `EMAIL_DISABLED=true` TAGASI + redeploy (kirjad uuesti blokeeritud), paranda mandaat, korda sammust 2. Pood võib jääda live'i (storefront töötab kill-switchiga, ainult kirjad ootel).

### ⚠️ Prod testtellimus (samm 3) = PÄRIS makse + PÄRIS arve

Prod-is ei ole test-režiimi: samm 3 testtellimus on **päris Montonio makse** (raha liigub päriselt) ja **päris arve** (PDF kliendile + BCC raamatupidamisse). Kaks tagajärge tuleb pärast testi käsitseda — **Tarmo otsustab raamatupidajaga, kumb variant:**

1. **Raha tagastus Montonios (ALATI, mõlemal variandil):** päris makse → tee Montonio partnerportaalis (või admin-tagastus, kui seadistatud) **refund** samale kaardile/kontole. Ilma selleta jääb test-raha kliendi (Tarmo) arvelt kinni.

2. **Arve-pool — VARIANT A VÕI B (raamatupidaja otsus):**
   - **VARIANT A — `INVOICE_SERIES_ENABLED` SEES testi ajal → KREEDITARVE.** Kui seeria on testi hetkel SEES, tarbib testtellimus **päris arve-numbri** (`XL-AAAA-00001`) → lünkadeta seeria eeldab, et seda ei "kustutata". Tühistamiseks väljasta **kreeditarve** (sama numbri storno) → raamatupidamine korras, esimene päris-klient saab `…-00002`.
   - **VARIANT B — `INVOICE_SERIES_ENABLED` VÄLJAS testi ajal → lülita SISSE PÄRAST testi.** Kui seeria on testi hetkel VÄLJAS (praegune vaikeseis, kontrollitud 2026-11-09: prod+staging `INVOICE_SERIES_ENABLED=[]`), kasutab testtellimus tellimuse-nr fallback'i → **päris seeria-numbrit EI tarbita, kreeditarvet pole vaja**. Pärast edukat testi sea prod env `INVOICE_SERIES_ENABLED=true` + redeploy → esimene PÄRIS-klient saab puhta `XL-AAAA-00001`. (Montonio refund ikka vaja.)

> **SSoT:** arve-number loogika `backend/src/lib/invoice-number.ts` (`invoiceSeriesEnabled()`, vaikimisi VÄLJAS — HARD RULE #6 ohutu vaikimisi). Lipu väärtus (`true`/puudub) EI ole saladus → tohib logida.

> **Boolean, mitte saladus:** `EMAIL_DISABLED` ja `INVOICE_SERIES_ENABLED` väärtused (`true`/puudub) EI ole saladus → tohib logida/Telegrami (HARD RULE #11). SMTP_PASSWORD väärtust EI kuvata (ainult sha12). Iga prod-write logitakse sessioonilogisse + Telegram (HARD RULE #12 r1 analoog, prodil r2 = Tarmo luba).

## 🧹 KOHUSTUSLIK: testiandmete koristus cutover'i hetkel (Tarmo GO 2026-12-22: D1+D2+D3+D4)

> Teostus AINULT cutover'i hetkel (test jätkub kuni launch'ini). Täisplaan + inventuur:
> `/opt/eumotors-tasks/reports/testiandmed-cutover-plaan-2026-12-22.md`.
> **ENNE teostust: täis `pg_dump` undo (`reports/backups/pre-commerce-reset-<ts>.dump`, chmod 600) + stack-lukk (HARD #9).**

**KUSTUTATAKSE (D1 + D2) — tehingu-/äriandmed:**
- Tellimused (`"order"` 53) + sõltuvad: order_item, order_line_item, order_summary, order_shipping,
  fulfillment/shipment, payment/payment_collection, return/return_item, xl_return_review.
- Arved/kreeditarved: `invoice_number`(+counter), `credit_note_number`(+counter), `montonio_refund`.
- Kliendid (`customer` 135) + korvid (`cart` 1972) + newsletter test-read.
- (Reviewed SQL, transaktsioonis, FK-järjekorras.)

**JÄÄB ALLES (EI puututa):**
| Kategooria | Mis | Kogus |
|---|---|---|
| **Admin-kasutajad** (`user`) | admin@xlmarket.eu (feed-cron), tarmo@xlmarket.eu (Medusa /app), xl-admin-service@xlmarket.ee (teenusekonto — EI PUUTU), xl-import@xlmarket.eu, rb-test@xlmarket.eu | 5 |
| **XL Admin** | env-allowlist JWT (tarmo@naissaar.eu) — pole DB-s | — |
| **claude-code-test** | test-aktor (review_decision_log jälg) — mitte customer | — |
| **Kataloog** | product (20217), product_category (17920), tõlked | — |
| **CMS** | cms_page, cms_page_revision | — |
| **Seaded** | region (Eesti 24% tax-incl), tax_rate, sales_channel, stock_location, shipping_option, price_preference | — |

**D3 — `order_display_id_seq` → esimene päris-tellimus = 10001:**
```sql
ALTER SEQUENCE order_display_id_seq RESTART WITH 10001;
```
**D4 — kataloog JÄÄB** (migratsiooni mõte).

**Nummerdus (eraldi, p.2 raportis):** cutover'il `INVOICE_SERIES_PREFIX` XL-TEST→XL → arve/kreeditarve-seeria
algab 00001-st ILMA kustutuseta (prefiksi-põhine loendur). Kustutus on ÄRIANDMETE puhtuse, mitte nummerduse jaoks.

**Kontroll pärast:** order=0, customer=0 (või ainult päris), cart=0, kataloog puutumata (product count samaks),
smoke 32/32 (S1–S32, sh B2B S26–S32), inv-taxonomy 0 FAIL, `order_display_id_seq` järgmine = 10001.

**B2B-nime-allikas (Tarmo 2026-12-22, kassa ettevõtte-ostja):** firma nimi tuleb ALLIKAST (äriregister EE / VIES
välisfirma), MITTE ostjalt — jõustatud kassa UI-s (nimi-väli lukus) JA serveris (`/api/cart/checkout` kutsub
`resolveB2bBuyer` → nimi asendatakse autoriteetse omaga või tellimus 422). **Cutover-kontroll:** (a) prodist
jõuab välja `https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number` + `https://ariregister.rik.ee`
(ei blokeeri väljuvat HTTPS-i); (b) smoke S30–S32 rohelised prodi vastu (või teenus-maas-haru = aktsepteeritav,
märge 'andmed kontrollimata' XL Adminis). Allikas maas → tellimus läheb LÄBI (ei blokeeri müüki), `b2b_check_status='unchecked'`.

---

## 🔴 KOHUSTUSLIK: prodi esimene päris-test = TERVE RING (ost → raha tagasi)

> Lisatud 2026-12-22 (Tarmo nõue). Senine samm 3 (§96) testib AINULT edasi-voogu (ost + kiri + arve).
> **Sellest EI piisa:** tagastuse-/refund-jalg (kreeditarve + PÄRIS raha tagasi Montoniost) pole prodis
> kunagi päris-maksega läbi käidud. Staging'us ei saanud refund KUNAGI päriselt toimida
> (`MONTONIO_ENV=sandbox`, tellimusi ei makstud päriselt → KÕIK 7 staging-kreeditarvet jäid ilma
> eduka refund'ita). **Prodis tuleb terve ring PÄRIS maksega tõestada ENNE kui pood kliente teenindab.**

**SAMM (kohustuslik, prod päris Montonio võtmetega, ~10 € testost, ostja = tarmo@naissaar.eu):**

```
1. OST            ~10 € toode, PÄRIS Montonio makse (raha liigub päriselt)
2. VÄLJASTUS      XL Admin: fulfillment + shipment (laoseis broneeritakse)
3. TAGASTUS       klient algatab VÕI admin loob tagastuse
4. SAABUS         XL Admin "Märgi saabunuks" → return.received_at täitub
5. VASTAB         otsus "Vastab" — nüüd LUBATUD (kaup saabunud; punkt-1 järjekorra-värav)
6. KREEDITARVE    XL-KR-AAAA-00001 väljastub + performRefund → PÄRIS raha tagasi Montoniost
7. KIRJAD         tellimus-kinnitus + arve + tagastuse-kinnitus + kreeditarve jõuavad
```

**TÕEND (kõik KOHUSTUSLIKUD, muidu cutover EI ole valmis):**
- `montonio_refund.status='confirmed'` (MITTE `pending`/`failed`) — päris makse → päris refund-tee
  (makse-UUID olemas → `performRefund`, mitte manuaalne tee).
- Raha laekus reaalselt tagasi Tarmo kaardile/kontole (kontrolli pangast/Montonio portaalist).
- Kreeditarve ⟺ refund paar kehtib (DB-trigger 020 ei blokeerinud väljastust).
- `refund-reconcile` (06:00 UTC) ei raporteeri probleeme (CN ilma refund'ita = 0).
- Kõik 4 kirja jõudsid `From: tellimused@xlmarket.ee`, `Reply-To: info@xlmarket.ee`.

**Raamatupidamine:** test tarbib päris arve-nr + kreeditarve-nr → see ONGI mõte (tõestab seeria töötab);
esimene päris-klient saab järgmise numbri. Refund tagastab testraha. (Vt §114 VARIANT A/B arve-poole kohta.)

> **Miks "manuaalne tee" prodis EI tohi vallanduda sel testil:** manuaalne tee (`recordManualRefundPending`,
> `payment_uuid='manual'`) käivitub AINULT siis, kui tellimusel POLE Montonio-makset (makseta/sandbox).
> Päris Montonio-ostul on makse-UUID olemas → `performRefund` → automaatne päris refund. Kui see test
> satub `pending` manuaalsele teele → **makse ei registreerunud õigesti → uuri ENNE cutoverit.**

---

## ✅ Cutover-JÄRGNE kontroll (pärast prod redeploy'd — KOHUSTUSLIK)

> **🔑 ÕPPETUND (Tarmo 2026-10-17): kontrolli JOOKSVAT KONTEINERIT, mitte ainult Coolify väärtusi.**
> Coolify salvestatud env ja jooksva konteineri env **VÕIVAD lahkneda ja mõlemad on omas kontekstis õiged** —
> Coolify näitab *staged* (järgmise recreate'i) väärtust, konteiner *praegu kehtivat* (viimase recreate'i) väärtust.
> Env-muutus jõustub AINULT konteineri recreate'il (redeploy), MITTE `docker restart`-il. Seega: ainult Coolify
> väärtuse lugemine EI TÕESTA, et saatmine kasutab õiget kontot. **Tõe-allikas = jooksva konteineri env (räsi) + testkiri.**

1. **Jooksva konteineri env** (väärtust printimata, parool räsina):
   ```bash
   for C in $(docker ps --format '{{.Names}}' | grep -E 'medusa.*uo28|medusa-worker.*uo28'); do
     echo "=== $C ==="
     docker inspect --format '{{json .Config.Env}}' "$C" \
       | python3 -I /opt/xlmarket-github/scripts/... (vt scratchpad env-reader muster)
   done
   ```
   Oota: `SMTP_USER=noreply@xlmarket.ee`, `EMAIL_FROM=tellimused@xlmarket.ee`,
   `EMAIL_REPLY_TO=info@xlmarket.ee`, **SMTP_PASSWORD sha256 algab `deb7ef7a`**,
   `EMAIL_DISABLED`/`EMAIL_ALLOWLIST` PUUDUVAD.
2. **Testkiri:** tee prod-is testtellimus (või käivita saatmine) → kinnitus + arve (PDF-manus) jõuab
   kliendile, arve-koopia BCC raamatupidamisse. Kontrolli `From:` = `tellimused@xlmarket.ee`,
   `Reply-To:` = `info@xlmarket.ee`.
3. **Kui räsi ≠ deb7ef7a VÕI EMAIL_REPLY_TO puudub** → Coolify env vale/puudu → paranda + redeploy ENNE
   kui prod päris kliente teenindab.

---

# Uudiskiri / nõusolekute kogumine cutover'il (uo28 prod)

> Lisatud 2026-11-26 (GO #1 live stagingus). Uudiskirja kassa-nõusolek kogub e-posti aadresse
> (SSoT tabel `newsletter_consent`). **Boolean-lipud (true/puudub) EI ole saladus → tohib logida.**
> Taust: [[uudiskiri-nousolek-plaan]]; env-tööriist `scripts/coolify-env-set.sh`.

## ⚠️ KÕIGE OLULISEM: kaks lippu, kaks ERINEVAT jõustumis-mehhanismi

| Env | Teenus | Tüüp | is_buildtime | Jõustub |
|---|---|---|---|---|
| `NEWSLETTER_COLLECTION_ENABLED` | medusa (backend) | **runtime** | `false` | konteineri recreate'il (redeploy) |
| `NEXT_PUBLIC_NEWSLETTER_ENABLED` | storefront | **BUILD-TIME** | **`true` (KOHUSTUSLIK)** | **ainult REBUILD'il** (mitte restart, mitte recreate) |

> **🔑 ÕPPETUND (2026-11-25 regressioon):** `NEXT_PUBLIC_*` bake'itakse Next.js bundlisse **build-ajal**.
> Kui Coolify kirje `is_buildtime=false`, EI asendata `${VAR}` docker-compose `build.args`'is → Next
> bake'ib väärtuse tühjaks/`false` → kassa-linnukese JSX-plokk **dead-code-eliminate'itakse** (kaob bundlist
> täielikult, runtime-env ei aita). Stagingus läks linnuke seetõttu 3 korda "kadunuks". **Lahendus:**
> `scripts/coolify-env-set.sh` sunnib iga `NEXT_PUBLIC_*` kirjele `is_buildtime=true` AUTOMAATSELT.
> Prodis: kui sead UI-st käsitsi, **märgi kirje "Build Variable" / is_buildtime=True** JA tee **rebuild**
> (mitte pelk redeploy). Tõend pärast: bundle-grep `"Loe lähemalt"` count ≥ 1 VÕI Playwright kassa-linnuke.

## Cutover-sammud (uo28, uudiskiri)

1. **`newsletter_consent` tabeli setup prodis.** Tabel luuakse `scripts/setup-newsletter-consent.mjs`-iga
   (idempotentne; Dockerfile COPY olemas → skript on medusa-konteineris). Prod medusa-konteineris:
   ```bash
   docker exec <prod-medusa> node /app/scripts/setup-newsletter-consent.mjs   # idempotentne DDL
   # Kontroll: tabel olemas + 0 rida + UNIQUE(email)
   docker exec <prod-medusa> node -e 'const{Client}=require("pg");(async()=>{const c=new Client({connectionString:process.env.DATABASE_URL});await c.connect();const r=await c.query("select count(*)::int n from newsletter_consent");console.log("newsletter_consent ridu:",r.rows[0].n);await c.end()})()'
   ```
2. **`legal-privacy` §6 Otseturundus olemas prodis.** Enne lippude sissepanekut peab prod CMS-is olema §6
   (muidu kogud nõusolekut ilma avaldatud otseturundus-punktita). Sünk fallback→prod-DB VÕI kontroll:
   ```bash
   # eeldab MEDUSA_CONTAINER=<prod-medusa>
   MEDUSA_CONTAINER=<prod-medusa> node scripts/cms-fallback-drift.mjs --pages=legal-privacy
   # OODATUD: "OK cms-drift: 2 legal-lehte/keelt kattuvad" (en+et). Kui DB-s PUUDUB → sünk:
   MEDUSA_CONTAINER=<prod-medusa> node scripts/sync-cms-from-fallback.mjs --pages=legal-privacy --execute
   ```
   Live-kontroll pärast: `https://xlmarket.ee/et/privaatsus` sisaldab "6. Otseturundus",
   `/en/privacy` "6. Direct Marketing", jõustumiskuupäev nähtav.
3. **Lipud Coolify prod-app env'i** (Tarmo loal — HARD RULE #12 r2; staging'i tööriist on k33g-lukus,
   prodile EI kirjuta):
   - `NEWSLETTER_COLLECTION_ENABLED=true` (runtime, is_buildtime=false)
   - `NEXT_PUBLIC_NEWSLETTER_ENABLED=true` (**Build Variable / is_buildtime=True**)
4. **REBUILD prod storefront** (mitte pelk redeploy — build-time lipp vajab uut buildi). Backend medusa
   piisab redeploy'st (runtime-lipp).
5. **Kontroll jooksvast seisust (KOHUSTUSLIK):**
   - storefront bundle VÕI live: kassa-linnuke `#marketing_consent` renderdub `/et/tellimus` + `/en/tellimus`
     (vaikimisi märkimata, "Loe lähemalt"/"Read more" → `/{locale}/privaatsus`).
   - backend runtime: `docker exec <prod-medusa> sh -c 'printf "NEWSLETTER_COLLECTION_ENABLED=[%s]\n" "$(printenv NEWSLETTER_COLLECTION_ENABLED)"'` → `[true]`.
   - end-to-end: POST `/api/newsletter/consent` test-aadressiga → `status=confirmed, source=checkout`,
     unsubscribe tokeniga → `status=unsubscribed`, **test-rida kustuta pärast**.

> **Konteiner vs Coolify:** nagu e-maili sektsioonis — env-muutus jõustub recreate'il/rebuild'il, MITTE
> `docker restart`-il. `NEXT_PUBLIC_*` vajab lisaks is_buildtime=True + rebuild'i (muidu vana bundle jääb).
> Tõe-allikas = jooksev bundle/konteiner, mitte Coolify staged väärtus.
