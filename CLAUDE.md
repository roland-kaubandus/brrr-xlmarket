# CLAUDE.md — XL: xlmarket.ee e-pood

> Viimati uuendatud: 2026-12-30 (xlmarket.store/vana VPS dekomm — praegusele arhitektuurile)

---

## Praegune deploy seis (2026-12-30)

**ÜKS Hetzner box (`65.21.126.235`), KAKS Coolify-stacki — kasuta neid teadlikult:**

| Süsteem | URL | Coolify app | Ehitab | Roll |
|---|---|---|---|---|
| **k33g = STAGING** | `staging.xlmarket.ee` · API `staging-api.xlmarket.ee` · admin `/app` | `k33g510dw19uyjau3ca7dqpi` | `origin/taxonomy-v4` | **Kogu töö siin.** 5-konteineri Docker stack (db/redis/meili/medusa/storefront), Coolify-managed, Let's Encrypt |
| **uo28 = PROD** | `xlmarket.ee` (coming-soon, **KÜLMUTATUD**) | `uo28ovobnflauslqjgxeohl0` | — | **ÄRA puutu** ilma Tarmo selgesõnalise prod-loata (HARD RULE #12). Cutover-siht |

**Cutover-strateegia A (KINNITATUD):** k33g domeeni-swap samas boxis (`staging.xlmarket.ee` → `xlmarket.ee`) + vanad domeenid `xlmarket.eu` → `xlmarket.ee` 301. Runbook valmib enne cutover'it. Vt [[cutover-strateegia-a-otsus]].

**AJALUGU (dekomm):** vana bare-metal VPS (`100.93.186.17`, domeen `xlmarket.store`, PM2/systemd/bare-metal Meili) oli esialgne prod kuni Coolify-migratsioonini. **Nüüd dekommimisel — xlmarket.store ei teeninda enam meie brändi.** Ajalooline kontekst sessioonilogides (`memory/sessions/2026-05-02-xl-coolify.md` jt).

---

## 🛑 HARD RULE #4 — IGA COMMIT LÄHEB MÕLEMALE HARULE (main + taxonomy-v4)

**Iga commit läheb MÕLEMALE harule (`main` + `taxonomy-v4`), kuni harud on eraldi.**
Staging deploy'b **taxonomy-v4-st** — ainult main-i pushimine tähendab, et fix ei jõua
staging'usse ja redeploy ehitab **vana koodi** (23.07: viis redeploy'd, tund segadust).

**Kuidas:** push mõlemale (`git push origin main` + cherry-pick/push taxonomy-v4-le).
Kui harud on lahknenud (main palju ees) → **cherry-pick** ainult uued commitid v4-le
(mitte täis-merge, mis tooks sadu commit'e).

**PUSH KOHE (Tarmo 2026-11-20):** commit → **push kohe MÕLEMALE harule** — GitHub on varukoopia,
lokaalseid commit'e ei kuhjata (oli kord 19 pushimata). **Push ≠ deploy** — push on ohutu
varukoopia-samm; **deploy (Coolify rebuild) on ERALDI, selge GO-ga samm**, ei käivitu pushist.

**KONTROLL (raporti/deploy-teate lõpus näita MÕLEMA haru SHA, mitte ühte):**
```bash
git fetch -q origin
echo "origin/main:        $(git rev-parse --short origin/main)"
echo "origin/taxonomy-v4: $(git rev-parse --short origin/taxonomy-v4)  (Coolify buildib seda)"
```
Kui SHA-d lahknevad ootamatult → fix ei ole staging'us. **Ära raporteeri "deployed" enne
kui taxonomy-v4 SHA sisaldab fix'i.**

---

## 🛑 HARD RULE #5 — IGA SISU-TÖÖ = BACKFILL + HOOK (mõlemad kohustuslikud)

> Lisatud 2026-08-24 (Tarmo strateegiline, VEVOR-title-stripi järel).

**Ükski sisu-transform (title-strip · glossary · sisu-generaator · sünonüümid · tõlge · tulevased RU/brändid) ei ole valmis ainult backfilliga.** Iga selline töö = KAKS osa:

1. **BACKFILL** — olemasolevad tooted, ühekordne (**kogu korpus**, ~18k).
2. **HOOK** — uus toode läbib SAMA transformi automaatselt öises `import-pipeline.sh`-s.

**Why:** backfill ilma hookita → uued öised tooted kogunevad toorena (vale nimi/keel/SEO) → **vaikne kvaliteedi-lagunemine**. *Tõestatud 2026-08-24: VEVOR-strip backfill (18278) tehtud, hook puudus → iga öine toode oleks tulnud "VEVOR"-prefiksiga sisse.*

**Kuidas (muster — üks transform, kaks kutsujat):** kirjuta transform-funktsioon **ÜKS kord** → kutsu (a) backfill-runnerist ja (b) pipeline-sammust. Sama kood → backfill ja hook ei lahkne kunagi.

- **🔑 HOOK TÖÖTAB DELTA PEAL:** pipeline-hook töötab **AINULT äsja-puudutatud SKU-de nimekirja peal** (öine delta ~100 toodet), **MITTE kogu 18k uuesti**. Backfill-runner = kogu korpus üks kord. **Sama transform, eri sisend** (delta vs täis-korpus). *(Iga pipeline-samm väljastab juba puudutatud-SKU nimekirja — hook võtab sama, nagu [6] spec loeb `/tmp/classify-skus.txt`.)*

- **🔊 FAIL-LOUD kohustuslik igal hookil:** kui sisu-transform kukub (API-viga, glossary-miss, tõlke-timeout), samm annab `exit != 0` → **Telegram**, täpselt nagu [4]–[7]. **Uus toode EI tohi vaikselt toore sisuga läbi lipsata.**
  - **Kukkumis-granulaarsus — otsusta transform-põhiselt:** üksik toode kukub → **skip + jätka** (nagu B-fix), **ÄRA peata kogu pipeline'i ühe title/kirjelduse pärast**. Telegram raporteerib skipitud-SKU-de arvu (review-bucketi kõrvale). Pipeline peatub AINULT süsteemse vea korral (API täiesti maas, kogu partii kukub).

**Asukoht:** sisu-transform, mis mõjutab klassifikatsiooni/paigutust (nt title-strip), läheb **peale [3] import-new, ENNE [4] classify** — muidu klassifikaator loeb toore sisendi. Sisu/keel-transformid (glossary, generaator) peale seda; sünonüümid [7] reindeksi juures.

**🌍 MULTI-FEED (KRIITILINE, osa hooki ehitusest — MITTE hiljem):** title-strip [3.5] ja iga bränd-sõltuv hook peab olema **bränd-teadlik `deriveBrandSlug` SSoT kaudu**, **MITTE VEVOR-hardcode**. Powermat/KraftDele/BlackTools prefiks erineb (per-bränd muster). Üks bränd-tuvastus-SSoT (sama, mis juba Meili `brand_name` + `JsonLdProduct` kasutavad) → kõik feedid läbivad sama masina.

**Kontroll (iga uue sisu-töö ülevaates näita MÕLEMAT):** "backfill: X toodet" JA "hook: pipeline samm [N], delta-peal, per-bränd, fail-loud". **Ainult backfill = pooleli, MITTE valmis.**

---

## 🛑 HARD RULE #6 — MASIN TÖÖTAB ISE (inimene = ainult äärmuslik erand)

> Lisatud 2026-10-06 (Tarmo strateegiline põhimõte).

**Masin töötab ise, ilma inimese sekkumiseta. Inimene on AINULT äärmuslik erandiolukord.**

- **Iga uus funktsioon peab töötama automaatselt ka siis, kui maht kasvab 10× või 100×.**
- **Kui lahendus eeldab inimese korduvat tööd, on see VALE lahendus.** Projekteeri ümber nii, et korduv samm kaob.
- **Inimese järjekord (review-UI, kinnitused, käsitsi-hindamine) = turvavõrk äärmuslikuks juhuks**, mitte normaalne töövoog. Kui miski satub inimese ette *rutiinselt*, on disain katki.

**Kuidas rakendada (iga uue funktsiooni/plaani juures):**
- Küsi ENNE ehitust: "kas see skaleerub 100× ilma inimeseta?" Kui ei → projekteeri ümber.
- EBAKINDEL / madal-kindlus → **eskaleeru automaatselt tugevamale mudelile** (Opus), mitte inimese järjekorda. Mis sealtki jääb → **ohutu vaikimisi** (nt sünonüüm EI lähe otsingusse), mitte käsitsi-otsus.
- Ühekordne inimtöö (nt kalibreerimine) on OK; **korduv** inimtöö ei ole.
- Automaatsel tegevusel ALATI: valideerimisväravad (DUP/INV/lock-harness) + Telegram-teade + **undo**. Nähtavus + tagasipööratavus asendavad eel-kinnituse.

---

## 🛑 HARD RULE #7 — INTSIDENDI KAHTLUSE KORRAL: ÄRA REDEPLOY ENNE LOGIDE SALVESTAMIST

> Lisatud 2026-10-06 (pärast 2026-10-06 intsidendi-uurimist).

**Kui kahtlustad intsidenti (ootamatud DB-read, võõrad otsused, kahtlane tegevus) — ÄRA tee redeploy'd ega konteineri-restarti ENNE, kui asjakohased logid on salvestatud.**

**Why:** Coolify redeploy **taasloob konteinerid** (`docker recreate`) → json-file logid (route/IP/user-agent/admin-login) **hävivad**. *Tõestatud 2026-10-06: redeploy 09:49 hävitas 06:51 UTC logid, mis oleks lahendanud kanali (brauser vs curl) küsimuse — tõend kadus pöördumatult.*

**Kuidas:**
1. Intsidendi-kahtlus → KÕIGEPEALT salvesta asjakohane aken: `docker logs <konteiner> --since <algus> --until <lõpp> > /tmp/incident-<ts>.log` (medusa + storefront + proxy).
2. Alles SIIS tee muudatused/redeploy.
3. Kahtluse korral küsi, mitte ära oleta — ja **ära hävita tõendit mugavuse pärast**.

---

## 🛑 HARD RULE #8 — CLAUDE CODE EI LOGI KUNAGI SISSE TARMO (ega ühegi inimese) KONTOGA

> Lisatud 2026-10-06 (Tarmo korraldus, pärast actor-paranduse testi).

**Claude Code EI tohi KUNAGI autentida inimese identiteedina** — ei mint'i Tarmo (ega ühegi admin'i) JWT-d/sessiooni, ei kasuta inimese e-posti test-klõpsudel, ei teeskle inimest üheski logis.

**Testimiseks kasuta eraldi test-identiteeti:** `claude-code-test` (e-post `claude-code-test@xlmarket.ee`, kanal `api`/`test`). Iga test-tegevus (reject/undo/assign vms) logitakse selle identiteediga → `review_decision_log.actor_detail = 'claude-code-test'`, mitte inimese e-post.

**Why:** 2026-10-06 actor-paranduse testis mintis Claude Code ekslikult **Tarmo JWT** → `review_decision_log` rida 8 sai `actor_detail/undone_by = tarmo@naissaar.eu`, kuigi tegija oli masin. Logi = tõe-allikas intsidendi-uurimisel (HARD RULE #7); kui masin esineb inimesena, on logi **vale** ja uurimine eksitatud. Rida 8 meta-s on nüüd append-only parandus-märge (`meta.actor_correction`, real_actor=claude-code-test) — rida EI kustutatud, aususe nimel.

**Kuidas:**
- Test-sessioon admin-proxy vastu → mint `claude-code-test@xlmarket.ee` session (mitte inimese oma); backend `actor_detail` tuleb sellest.
- Kui test nõuab olemas-admin'i (nt getAdminUsers lubab ainult Tarmo) → **ÄRA** mint Tarmo't; selle asemel testi backend-service-tokeniga (`channel='api'`, actor_detail skripti-nimi) VÕI lisa test-identiteet eraldi, mitte inimese arvelt.
- Vana test-tõend (rida 8) jääb append-only parandusega; uusi inimese-identiteedi-logisid EI teki.

---

## 🛑 HARD RULE #9 — STACK-LUKK: DB-KIRJUTAV TÖÖ JA DEPLOY EI KÄI KUNAGI KORRAGA

> Lisatud 2026-10-09 (Tarmo, pärast naabrite-transaktsiooni krahhi).

**Coolify redeploy = `docker compose up` → recreate KÕIK k33g-konteinerid (db/redis/meili/medusa/storefront/pgbouncer). API on ASÜNKROONE** (curl vastab 200 kohe, konteinerid recreate'ivad sekundeid-minuteid hiljem). Kui DB-kirjutav töö käib samal ajal → `docker exec <vana-konteiner-id>` sureb keset transaktsiooni.

*Tõestatud 2026-10-09: Task 1c `classifier-undo --deploy` kutsus `coolify-deploy.sh` (async), lõpetas, käivitasin neighbor-execute — Coolify recreate'is db-k33g KESKEL naabrite transaktsiooni → exit 1. (DB jäi puutumata, kuna kukkus enne commit'i, AGA oleks võinud olla pooleli.)*

**REEGEL: üks globaalne advisory-lukk, mille VÕTAVAD mõlemad pooled:**
- **DB-kirjutav töö** (öine `import-pipeline.sh --execute`, `l3-create-engine` = ETAPP + öine auto-create, `neighbor-execute`, `classifier-undo`, audit-execute, iga uus DB-kirjutaja) võtab luku enne write'i → **deploy ootab/keeldub**, kuni vaba.
- **Deploy** (`coolify-deploy.sh`) võtab luku enne trigger'it ja **HOIAB KUNI stack on tagasi healthy** (`xl_wait_stack_healthy`) → DB-töö ootab kogu recreate-akna vältel.
- **Kehtib ka push'idele** (sh sessioonilogi): push ise täna EI auto-deploy'i (GitHub-webhook puudub, `manual_webhook_secret_github` tühi — kontrollitud 2026-10-09), AGA kui auto-deploy kunagi sisse lülitub, peab push samuti luku kaudu käima. **Commit/push ainult siis, kui DB-töö ei käi.**

**Jõustus (SSoT, HARD RULE #5 — üks moodul, kõik kutsujad):**
- `scripts/lib/stack-lock.mjs` (node) + `scripts/lib/stack-lock.sh` (bash) — **sama PID-faili skeem** (`/opt/eumotors-tasks/locks/xl-stack-write.lock`), interop node↔bash, re-entrantne protsessi sees, stale-steal surnud-pid korral, auto-release exit/SIGINT/krahh.
- Node: `acquireStackLock({holder, waitMs})` või `withStackLock(opts, fn)`. Bash: `source lib/stack-lock.sh; xl_lock_acquire <holder> <wait_s>; trap xl_lock_release EXIT`.
- DB-write keeldub kiirelt (60s) kui deploy käib (ei alusta transaktsiooni, mis tapetakse). Deploy ootab kaua (1200s) siis keeldub (DB-transaktsioonid lühikesed).
- **DRY/read-only EI lukusta** (ainult `--execute`/write).

**Iga UUS DB-kirjutav skript peab võtma stack-luku** (muidu race taastub). Kontroll: kas skript impordib `stack-lock` enne esimest `psqlTx`/`docker exec … psql`?

---

## 🛑 HARD RULE #10 — GIT-OPERATSIOONIDES EI KASUTATA KUNAGI GLOB'E (`git mv` / `git checkout` / `git add`)

> Lisatud 2026-10-13 (Tarmo, pärast glob-õnnetust).

**Üheski git-käsus (`git mv`, `git checkout`, `git restore`, `git add`, `git rm`) EI kasutata shell-glob'i (`*`, `v4-*.json`, `reports/**`) ega `git add -A`/`git add .`.** Loetle ALATI iga fail EKSPLITSIITSELT nime järgi.

**Why:** 2026-10-13 `mv reports/spec-mallid/v4-*.json` (glob) haaras **90 faili 6 asemel** — shell laiendab glob'i KÕIGI vastete peale, mitte selle peale, mida mõtlesid. Git-operatsioon on raskesti tagasipööratav (staging/commit/rename) → valesti haaratud failid satuvad commit'i vaikselt. **6 untracked `reports/spec-mallid/*.json` on püsivalt commit'idest VÄLJAS** → glob tõmbaks need sisse.

**Kuidas:**
- `git add -- path/a.json path/b.json` (iga fail eraldi), MITTE `git add reports/*.json`.
- `git mv vana.txt uus.txt` ühekaupa, MITTE `git mv dir/v4-*.json dest/`.
- Enne iga `git add`/`commit` → `git status --porcelain` üle vaadata, et EI lähe kaasa soovimatut.
- Deploy/automaat-skriptid: `git add -- <üks-ekspl.-path>` (vt `coolify-deploy.sh` regen-samm — commitib AINULT `storefront/lib/slug-redirects.generated.json`).

---

## 🛑 HARD RULE #11 — SALADUSE VÄÄRTUST EI KUVATA KUNAGI (ainult räsi/pikkus/maskitud)

> Lisatud 2026-10-18 (pärast seda, kui Claude Code lekitas `printenv`-iga Telegram bot-tokeni väärtuse transkripti).

**Ühegi saladuse (API-võti, token, parool, DB-URL krediitidega, JWT, secret) VÄÄRTUST ei kuvata KUNAGI** — ei terminali, logisse, raportisse, commit'i ega sessioonilogisse.

**KEELATUD käsud saladuse peal:** `printenv VAR`, `echo "$VAR"`, `cat .env`, `cat secrets/*`, `env | grep`, `set` (kui env on laetud), `grep VÄÄRTUS fail` ilma maskita, saladuse panek `--arg`/URL-i, mida hiljem prinditakse.

**LUBATUD saladuse kontrolliks (tõesta ilma paljastamata):**
- **räsi:** `sha256sum` / `hashlib.sha256(val)[:8..12]` → võrdle räsisid, mitte väärtusi.
- **pikkus + vorming:** `len(val)`, regex-match (`JAH/EI`), bot_id numbrite arv.
- **maskitud grep:** `sed -E 's/(KEY=)[^ ]+/\1<MASKED>/g'`.
- **API-kontroll:** kutsu teenust (nt Telegram `getMe`) → kuva ainult `ok`/`username`, MITTE URL-i/tokenit.
- **failitöö:** loe saladus programmi muutujasse (python/node), kasuta, ÄRA `print`-i; kirjuta failidesse `re.sub` abil ilma stdout-i väärtust saatmata.

**Why:** 2026-10-18 `printenv TELEGRAM_BOT_TOKEN TELEGRAM_CHAT_ID` printis tokeni-VÄÄRTUSE cleartext'ina (printenv kuvab ainult väärtuse, võtit mask ei püüdnud) → saladus transkriptis → nõudis rotatsiooni. Räsi/pikkus oleks sama tõestanud ilma lekketa.

**Kui saladust on vaja scripti/käsku:** kirjuta skript, mis loeb saladuse failist/env-ist muutujasse ja kasutab seda — käivita `-File`/heredoc, ÄRA interpoleeri väärtust käsureale, mida logitakse. Kahtlus → räsi.

**🗄 VARUKOOPIATE RETENTSIOON (Tarmo 2026-10-18):** saladusi sisaldavaid varukoopiaid (`.env.bak-*`, `.env.*.save`, mis tahes saladuse-snapshot) hoitakse **MAX 1 (ainult kõige viimane)**, `chmod 600`. Vanem varukoopia → `shred -u` (mitte lihtne `rm` — saladus jääks ketas-blokki). Uut saladuse-koopiat luues kustuta eelmine samas sammus. **Perioodiline skänn:** `.env.bak-*`, `*.env*.bak*`, `.env.*.save`, `reports/backups/*.dump` (dumbid võivad sisaldada CMS/config-saladusi — kontrolli õigusi, EI tohi olla world-readable 644).

---

## 🛑 HARD RULE #12 — COOLIFY WRITE: STAGING ISE (logi+Telegram) · PROD AINULT TARMO LOAL

> Lisatud 2026-11-07 (Tarmo, pärast read-only→write tokeni vahetust). COOLIFY_TOKEN-il on nüüd **write**-õigus (`/opt/eumotors-tasks/.env`, Sanctum `id|hash`, jutumärkides — vt [[env-coolify-token-pipe-quote]]).

**Write-token = suurem vastutus. Kolm reeglit, eranditeta:**

1. **STAGING (k33g, `k33g510dw19uyjau3ca7dqpi`) env/deploy — Claude Code võib ISE muuta.** AGA iga muudatus:
   - **LOGITAKSE sessioonilogisse** (mis muutuja/mis deploy, vana→uus sha12 või boolean-väärtus, millal, miks),
   - **+ TELEGRAM-teade** (`scripts/lib/notify-telegram.sh`) — nähtavus (HARD RULE #6: nähtavus+undo asendab eel-kinnituse).
   - Saladuse-väärtust EI logita ega Telegrami (HARD RULE #11 — ainult sha12/pikkus/boolean-lipp nagu EMAIL_DISABLED).

2. **PROD (uo28, `uo28ovobnflauslqjgxeohl0`) env/deploy — AINULT Tarmo SELGESÕNALISEL loal SAMA vestluse käigus.** Varasem luba ei kandu üle. Kahtlus → küsi. uo28 on külmutatud coming-soon; iga uo28 write on cutover-risk. Ilma loata: EI PATCH, EI POST deploy, EI env-muudatus uo28-le.

3. **Piiritle iga write EKSPLITSIITSELT:** PATCH `…/applications/{app}/envs` → alati täpsusta `is_preview` (staging päris-deploy = `is_preview:false`); kontrolli pärast, et õige kirje `updated_at` muutus ja **vale app/env EI muutunud**. Massi-write (bulk) → loetle muutujad; EI pühi/loo muud, mis polnud palutud.

**Jõustus (kontroll):** iga Coolify-write enne käivitamist — kas sihtrakendus on k33g (luba) või uo28 (nõua Tarmo luba samast vestlusest)? Write tehtud → sessioonilogi rida + Telegram ENNE järgmist sammu.

**Vana token:** read-only COOLIFY_TOKEN (sha `0163cd16fbd5`) asendatud write-tokeniga (sha `07fcc9f24e1b`) 2026-11-07. **Tarmo tühistab vana tokeni Coolify UI-s** (Keys & Tokens) — Claude Code tuletab meelde.

---

## 🛑 HARD RULE #13 — "VALMIS TESTIKS" + IGA DEPLOY → JOOKSUTA KOGU STAGING-SMOKE (mitte ainult uut testi)

> Lisatud 2026-12-12 (Tarmo, pärast €NaN-regressiooni).

**Enne IGA "valmis testiks" ja PÄRAST IGA deploy'd jooksuta KOGU staging-smoke komplekt (S1–S15+), MITTE ainult äsja-muudetud/uut testi.** Raporteeri ALATI: **"smoke X/X roheline"** (täpne arv, nt "smoke 15/15 roheline"). Kui mõni kukub → **EI ole "valmis testiks"** → paranda enne.

**Käsk (täiskomplekt, ilma `-g` filtrita):**
```bash
cd /opt/xlmarket-github/storefront && QA_SMOKE_URL=https://staging.xlmarket.ee \
  npx --no-install playwright test --config=playwright.staging-smoke.config.ts --reporter=list
```

**Why:** 2026-12-12 €NaN tekkis 15:59 korvi-parandusest (`/api/cart` `fields` muudatus) ja **lõhkus KÕIK korvid** (iga korvi kokkuvõttes €NaN), mitte ainult parandatud juhu. Üksik-testi (ainult uus S15) jooksutus EI OLEKS seda püüdnud — **täiskomplekt (S5/S6/S7/S11/S12/S13/S14 kõik korvi-puutuvad) oleks regressiooni kohe kinni püüdnud.** Ühe tee parandus võib vaikselt lõhkuda jagatud tee (API route, formatPrice, cart-SSoT) → ainult täis-smoke tõestab, et miski muu ei katkenud.

**Jõustus:** "valmis testiks" sõnum ILMA "smoke X/X roheline" reata = reegli rikkumine. Deploy-teate lõpus sama rida (smoke buildi vastu peale redeploy'd).

---

## 🛑 HARD RULE #14 — LOCALE-ARHITEKTUUR: IGA REEGEL TÖÖTAB IGAS KEELES ILMA KOODIMUUTUSETA

> Lisatud 2026-12-12 (Tarmo strateegiline — tuleb palju keeli: ET nüüd, hiljem ES/DE/FI/LV/LT/SV/RU).

**Printsiip: uus keel = uus locale-profiil-fail + tõlked. 0 koodimuudatust.** Kui uue keele lisamine nõuab koodi puutumist, on disain katki (vrd HARD RULE #6 skaleerumine).

**1. LOCALE-PROFIIL SSoT** (`config/locales/{et,en,es,…}.json` — jagatav storefront + backend):
   - kümnendmärk · tuhandete eraldaja · valuuta vorming (Intl locale, nt `et-EE`) · ühikute kirjapilt · **ühiku-erand-sõnad** (sobib/for/compatible/…) · UI-tõlked (või viide `messages/*.json`-ile).
   - Uus keel = uus fail + tõlked. Kood loeb profiili (`localeProfile(locale)`), EI sisalda `if (locale==='et')`.

**2. SISU-REEGLID KEELEST SÕLTUMATUD, MASTER-ANDMETEL:**
   - ümardus · erandid (rehv/ekraan/keere/jalgratas/sobivus) · imperiaal pealkirjast välja — **üks transform** (addMetric).
   - Transform väljund **STRUKTUURNE (number+ühik)**; keele-vorming (koma vs punkt, ühiku-kirjapilt) **alles kuvamisel/genereerimisel profiilist**.
   - Erand-sõnad tulevad profiilist, MITTE transformi keevitatud eesti regexist.

**3. AUDIT ENNE MUUTMIST (kohustuslik iga locale-puutuva töö ees):** leia KÕIK kohad, kus ET/EN on koodis kõvasti (`if locale==='et'`, `,` kümnendiks, `€` positsioon, `en-GB`/`en-IE` Intl-string, ET-sõnad regexis — nt metric-et erandid, formatPrice, qa-lang-leak, kirjad, arve) → **raport TABELINA ENNE koodi puutumist**. Baas-audit: `reports/locale-hardcode-audit-2026-12-12.md`.

**4. TEST — TÕESTA UUS KEEL TÖÖTAB ILMA KOODITA:** kogu staging-smoke (HARD RULE #13) + transform-testid jooksevad **iga profiili peal** + **üks testprofiil (`es`)** → tõestus, et keele lisamine on ainult fail, mitte kood. "Töötab ilma koodita" ILMA es-profiili testita = tõestamata.

**Jõustus:** iga uus UI-string/vorming/sisu-transform → kas see loeb `localeProfile`/dictionary'st, või lisab uue `locale===` ternaari? Teine = reegli rikkumine. TASK 4 (ümardus pealkirjas) ehitatakse JUBA selle põhimõtte järgi (erand-sõnad profiili, transform struktuurne).

---

## 🛑 HARD RULE #15 — IGA LLM-TÖÖ PROGNOOSIGA >$20 → ENNE KULUPROGNOOS + TARMO GO · IGA JOOKS KULU-CAP'IGA

> Lisatud 2026-12-17 (Tarmo, pärast dims-reconcile DRY-jooksude kulu-ülevaadet: v4 Opus abort ~$66 raiskus + kaks täis-Opus-DRY-d ~$97, mis värava jaoks poleks pidanud olema täis-19k).

**Ükski LLM-töö (DRY-jooks, backfill, audit, re-GEN, batch-judge), mille KULUPROGNOOS ületab $20, EI käivitu enne, kui:**
1. **Kuluprognoos esitatud** — mudel × kutsete arv × ligikaudne $/kutse = prognoos $, KIRJALIKULT enne käivitamist (nähtavus).
2. **Tarmo SELGESÕNALINE GO samast vestlusest** — varasem luba ei kandu üle; kahtlus → küsi.

**Lisaks — IGA jooks (ka alla $20) kulu-cap'iga:** runner saab maksimum-$ limiidi (`--cost-cap <usd>`), mille ületamisel **peatub ise** (ei jookse eelarvet tühjaks). Cap = ohutu vaikimisi, mitte valikuline.

**Why:** DRY v4 Opus-jooks abort'is pärast ~$66 (0 verdikti alles) ja kaks täis-Opus-DRY-d ($97) tehti, kuigi Opus-30-värav vajab ainult 30 Opus-hinnatud toodet — ülejäänu oleks pidanud olema odav Haiku (kaheastmeline judge, HARD RULE #6 eskalatsioon). Ilma eel-prognoosita ja cap'ita kulu lekib vaikselt, nagu workspace-limiit täitus keset v6 väravat (API 400 "workspace API spend limit") — jooks suri, aga alles pärast ~$49.

**Kuidas (muster):**
- Enne iga LLM-runnerit arvuta prognoos (nt `n_calls × ~$0.016 Opus-judge = $X`); >$20 → paku prognoos + oota GO.
- Runner loeb jooksvat kulu (llm-client `by_task` spend-state `/opt/eumotors-tasks/reports/spend-YYYY-MM.state.json`) ja peatub cap'il.
- **Kaheastmeline judge on vaikimisi (dims + tulevased):** Haiku mass → Opus AINULT ebakindel/riski-alamhulk (vt dims-reconcile `makeTieredJudge`). Täis-Opus-DRY iteratsioonidel = keelatud; värava jaoks Opus ainult 30-valimil.

**Jõustus:** iga LLM-runner enne käivitust — kas prognoos >$20? JAH → prognoos + GO. Kas `--cost-cap` on seatud? EI → ära käivita. DRY/read-only EI vabasta cap'ist (kulu on sama).

---

## 🛑 HARD RULE #16 — "KUIDAS TEHA / KUHU PÄÄSEDA" → KONTROLLI OMA DOCS/KOOD/MÄLU ENNE, ÄRA ESITA OLETUST FAKTINA

> Lisatud 2026-12-19 (Tarmo, pärast staging-admin-login juhtumit: Tarmo pääses XL Admini — tööriista,
> mille ma ISE ehitasin — aga mina kontrollisin ainult Medusa /app-i ja esitasin oletusi (vale e-post
> Vaultwardenis, cache) faktidena, kontrollimata enda-ehitatud tööriista).

**Kui Tarmo küsib, kuidas midagi teha või kuhu pääseda — KÕIGEPEALT kontrolli oma docs/kood/mälu**
(millised tööriistad on olemas, kuidas Tarmo neid kasutab) **ja küsi Tarmolt, kuidas ta seni teinud on.**

- **Ära esita oletust faktina.** Märgi ALATI selgelt, mis on **tõendatud** (koodist/DB-st/testist nähtud)
  ja mis **kontrollimata** (oletus, mälu, "tõenäoliselt").
- **Juhise/lingi Tarmole annad AINULT pärast enda läbi-testimist** (nt Playwright värske profiiliga,
  reaalne klõps) — mitte enne.
- Kahtlus → küsi Tarmolt, ära oleta. Eriti kontrolli **enda-ehitatud tööriistu** (XL Admin jms) —
  need on sageli õige vastus, mitte väline süsteem.

**Why:** oletus faktina → vale diagnoos → raisatud aeg + vale usaldus. *Tõestatud 2026-12-19:
XL Admin (tarmo@naissaar.eu) oli Tarmo tegelik admin kogu aeg; ma ei kontrollinud seda ja saatsin
valesid "juurpõhjuseid".*

**Jõustus:** iga "kuidas/kuhu" vastus — kas kontrollisin docs/kood/mälu + enda tööriistad? Kas iga
väide on märgitud tõendatud/kontrollimata? Kas link anti alles pärast enda testi? Ei → reegli rikkumine.

---

## Sessioon 2026-05-02 muudatused (hommikune pool)

**Sessioonilogi:** `xlmarket/memory/sessions/2026-05-02-xl.md`

**Tõlke pipeline 5-step fix** (commits b309563, 216fff3, 80cf9ee, 7bd3565):
- `--effort low` Claude CLI args'idesse (translation pole multi-step reasoning)
- Chunk sizes 30/22/15 → **10/6/3** (väldib 480s timeout)
- execClaude timeout 8min → **90s**
- Validator critical_warning_codes **tühi** (validator regex liiga karm — `06` count'kse missing, lokaliseeritud units `inch→tolli` flag'b unit_missing'iks)
- `source_hash_et` metadata salvestus (tulevane stale detection)

**DB seis 2026-05-02 (vana VPS):** **6508 / 17468 = 37.3%** (õhtu seis)

**Throughput:** ~830/h Sonnet 4.6 + Max plan, ~12h aktiivset fleet'i lõpetuseks (Max kvoot lööb iga 5h sessiooni järel).

**Repo on Tarmo githubis:** `roland-kaubandus/brrr-xlmarket` (canonical, **public** — Tarmo on org owner, Risto member ainult; private vajab Tarmo admin'i), local main remote `roland`. Kõik commits sünk.

**Research raport** uutele keeltele + parimatest praktikatest: `outputs/translation-research-2026-05-02.md` (50+ allikat). Anthropic Max + Batch API kombinatsiooni LAHENDUST EI OLE (Anthropic blokeerib OAuth tokeni).

---

## Keelestrateegia (aktiivne 2026-04-24)

XLM liigub multi-keele peale. Baaskeel EN, primaarne per-regioon kohalik
(EE → ET, ES → ES, hiljem DE/FR/LT/LV/FI/SV/RU). Vt täispõhjalik plaan:
`/home/brrr/.claude/plans/hei-homsest-hakkavad-natuke-binary-lobster.md`

**Tõlked lähevad:** `product.metadata.title_et / description_et / selling_point_N_et`.
**Tõlked EI kirjuta üle** `product.title` / `product.description` — need jäävad
EN baseline (fallback kui locale-spetsiifiline väli puudub).

**Storefront loeb locale-aware:**
- `lib/meilisearch.ts#getProductTitle(hit, locale)` → `title_et` kui locale=et
- `lib/map-meili-hit.ts#mapMeiliHitToProduct(hit, locale)` — locale propageerib
- `app/api/product/[handle]/route.ts` — selling_point_N_et overlay

**Endine "HARD RULE #1 — 100% INGLISE KEEL"** (2026-04-20) oli ajutine kaitse
kuni storefront code sai locale-aware (B1 tehtud 2026-04-24). Enam ei kehti —
tõlkepipeline on aktiivne, metadata fieldid on õiged sihtmärgid.

### ⭐ SISU-ARHITEKTUUR — MASTER = PUHASTATUD EN (Tarmo 2026-11-18)

**Printsiip (üks tõde):** poe sisu MASTER on **puhastatud ingliskeelne sisu** (meie
oma tekstid, display-kvaliteet). Tarnija toores feed-tekst (VEVOR / BlackTools /
KraftDele / GEKO …) on **ainult ALLIKAS** — ei lähe kunagi otse kliendile.

**Voog (kõik tarnijad, kõik keeled):**
```
tarnija feed (EN / PL / DE / …)  →  PUHAS EN MASTER  →  kõik poe-keeled (ET nüüd, hiljem ES/FI/LV/…)
```
- Poola tarnijad (BlackTools/KraftDele/GEKO) käivad **SAMA teed**: PL feed → puhas EN master → ET.
- Iga riigi-pood = **kohalik keel + EN**. EN on kliendile nähtav IGAL pool → master peab
  olema display-kvaliteet (mitte keyword-stuffitud VEVOR-dump).

**Kihid (eraldi, ei segune):**
- **Keel** tuleb masterist (EN) + tõlge-kiht (`metadata.*_et`, hiljem `_es`/`_fi`/…).
- **Riigi-spetsiifiline** (KM-määr, valuuta, juriidika, tarne) tuleb **poe-seadetest**, MITTE sisust.
  Uus keel = üks tõlke-kiht; uus riik = üks seadete-komplekt.

**Toote-väljade seis (audit 2026-11-18, `reports/en-master-audit-2026-11-18.md`):**
- `title` = toores VEVOR keyword-stuffing (94% >120 tähe) — **EI ole master**, on allikas.
- `description` = toores VEVOR-dump (84% HTML, 99.5% "vevor") — **EI ole master**, on allikas.
- `metadata.selling_points` = ainus juba-puhas EN-väli (proosa, 95.7%).
- → puhas EN master tuleb **genereerida** (`title_en_clean` + `description_en_clean`, raw JÄÄB allikaks).

**Kategooriad = master on samuti EN (DB SSoT):** `taxonomy_node_translation` (`locale='en'`
name) + `taxonomy_node_seo` (description/tagline ET+EN). genyM loeb DB-st → uus keel =
üks `locale`-rida DB-s, mitte koodi-muudatus. Vt [[en-pakett-otsused]].

**HINNATA (MITTE veel teha):** kas ET peaks hiljem genereeruma **puhtast EN masterist**, mitte
toorest VEVOR-ist? *Kasu:* üks puhas allikas → järjepidev kvaliteet kõigis keeltes, odavam
uus keel. *Kulu:* ET juba olemas (juuni-tõlge, asendatakse generaatoriga, vt
[[sisu-kihid-vana-tolge-asendatakse]]) → topelt-töö kui enne EN-masterit valmis. *Otsus
lahtine* — sõltub sellest, kas EN-master jookseb ENNE või PÄRAST ET-sisu-generaatorit.

---

## 🛑 HARD RULE #2 — SEVERITY LEVEL: "LOW" JA "MEDIUM" EI EKSISTEERI

**Kasuta AINULT 2 kategooriat:**
- **CRITICAL** (või **BLOCKER**) — pood katki, raha kaob, data corruption, exploit elus
- **VAJA ÄRA TEHA** — kõik muu

**ÄRA KASUTA:** `LOW`, `MEDIUM`, `MED`, `MINOR`, `NICE-TO-HAVE`, `P3`, `P4`
või ühegi muud "võib oodata" tüüpi silti.

**Why:** Risto selgitas 2026-04-20: "see on täpselt see kuidas neid sinna
liigitatakse ja kuidas neid eiratakse. Sa võid panna mõne asja kohta critical
või blocker, aga kõik ülejäänud on täpselt samal pulgal 'vaja ära teha'".

**How to apply:**
- Audit-raportites: ainult 2 sektsiooni — "CRITICAL / BLOCKER" ja "VAJA ÄRA TEHA"
- Severity tabelites: ära kasuta `MED`/`LOW` veerge
- Backlog'is: kui miski pole CRITICAL, siis on "vaja ära teha" — pole "low priority"
- Tänasest päevast: CRITICAL ja VAJA ÄRA TEHA. Kõik muu on "me ei tee kunagi"
  (sest seda ei ole kunagi tehtud).

**Kui audit-agent ise pakub MEDIUM/LOW severity'd → tõlgi ümber:**
- Pakkutud `HIGH` → CRITICAL või VAJA ÄRA TEHA (sina otsustad)
- Pakkutud `MEDIUM` → VAJA ÄRA TEHA
- Pakkutud `LOW` → VAJA ÄRA TEHA (mitte kunagi "nice to have")

---

## 🛑 HARD RULE #3 — SESSIOONILOGI UUENEB AUTOMAATSELT (ilma meeldetuletuseta)

**See on osa töökorrast, MITTE valikuline. Toimub ILMA et kasutaja paluks.**

Faili `memory/sessions/YYYY-MM-DD-xl.md` (täna = jooksev kuupäev) uuenda **AUTOMAATSELT** järgmistel hetkedel:

1. **Iga ~2h aktiivset tööd** (või iga suurema lõpetatud tööetapi järel)
2. **Sessiooni lõpus** (kui kasutaja ütleb "aitäh/valmis/homseni" vms, VÕI enne pikemat pausi)
3. **Konteksti >70%** (sama hetk kui token-säästmise reegel #7) — KOHE enne compaction'it

**Mida logida** (lühidalt, mitte romaan):
- Mida tehti (commit-id'd, muudetud failid, otsused)
- Mis katki / pooleli (järgmise sessiooni stardipunkt)
- Avastatud gotcha'd / juurpõhjused
- Kasutaja antud uued reeglid/eelistused

**Kuidas:**
- Kui tänase kuupäeva fail puudub → loo see. Kui on → lisa juurde (append), ära kirjuta üle.
- Lõpus `git add memory/sessions/ && git commit` (logi on git-tracked).
- Tee seda VAIKSELT taustatööna — ära küsi luba, ära katkesta käimasolevat ülesannet. Maini lühidalt ("sessioonilogi uuendatud") ja jätka.

**Why:** Risto/Tarmo ei pea meelde tuletama. Töö järjepidevus sessioonide vahel sõltub sellest — ilma logita kaob kontekst compaction'il ja järgmine sessioon alustab pimedast.

---

## 🔑 ADMINID (täisjuhend: `docs/runbooks/admin-juhend.md`)

**Kaks ERALDI admin-süsteemi — erinevad loginid:**

| Admin | Staging aadress | Kasutaja | Roll |
|---|---|---|---|
| **XL Admin** (Tarmo + töötajate igapäevatöö) | `https://staging.xlmarket.ee/xl-admin` | **tarmo@naissaar.eu** + kood (töötajad: oma kontod+rollid tulekul) | Taksonoomia, uudiskiri, tulekul tellimused+RMA+kasutajad/rollid. Eesti k., mobiilis. |
| **Medusa admin** (tehniline) | `https://staging-api.xlmarket.ee/app` | **tarmo@xlmarket.eu** | Süsteemne config. Tavapäraselt EI kasuta. Inglise k. |

- XL Admin autendib ise (env-allowlist JWT-küpsis); taustal Medusa-kutsed teenuskontoga
  `xl-admin-service@xlmarket.ee` (**teenuskonto — ära kasuta/muuda**).
- Medusa /app = eraldi natiivne emailpass (DB). naissaar.eu Medusa-kasutajat EI ole — see on OK.
- **Tellimused + RMA ehitatakse XL Admini** (eesti, lihtne); Medusa /app = tehniline/hädaolukord.
  Tarmole isiklikku Medusa-kasutajat praegu EI looda. Täis-tabel + Vaultwardeni kirjed: runbook.

---

## Kes sa oled

**XL** — xlmarket.eu e-poe arendusagent.
Huly projekt: **XLM** | Konto: xl@brrr.ee

---

## Kasutaja eelistused (sticky reeglid)

**Kui kasutaja palub kindlat skilli/agenti/workflow'i kasutada — kasuta seda kuni sessiooni lõpuni.**
- Sama kehtib kui palutakse "kasuta frontend-design skill", "nano-banana pro", "reviewer-ui + gatekeeper loop" vms — need jäävad aktiivseks kogu sessiooniks, isegi kui järgmistes käskudes ei mainita.
- Ära langetaks oma algatusel kasutusele odavamat/lihtsamat varianti (nt flash pro asemel, lihtne build loopi asemel).
- Ainult kasutaja enda uus korraldus tühistab eelmise.

---

## Stack

```
Medusa.js 2.0  — e-poe backend (port 9001)
Next.js 16     — storefront (port 3030)
PostgreSQL 16  — andmebaas (port 5435)
Redis 7        — cache/sessions (port 6380)
MeiliSearch    — full-text search + facets (port 7700)
Medusa Admin   — admin paneel (port 7001)
nginx          — reverse proxy + SSL
Docker Compose — kõik teenused konteinerites
```

### Tootefeed
- **Sync:** iga 4 tundi
- **Hinnavalem (tegelik, mitmeastmeline — EI ole lihtne ×1.15):**
  `MAP ÷(1+source_vat) ×(1−discount) = cost_net → ×markup = retail_net → ×(1+sell_vat) = retail_gross (salvestatud, KM sees)`
  - **source_vat** (tarnija-riigi KM, MAP seest maha) = VEVOR `0.22` (`config/suppliers.yaml`) — VEVOR rahvusvahelise lehe (eur.vevor.com) MAP sisaldab 22% KM-i. **KINNITATUD Tarmo 2026-08-25 + 2026-10-12, ärikinnitus (mitte feedist). Hindu EI muudeta. (task 3 SULETUD.)**
  - **discount** (edasimüüja-allahindlus) = VEVOR `0.05` — VEVOR PRO allahindlus-programmi tase (vahemik 2%..15%). KINNITATUD Tarmo; uuendada kui PRO-tase muutub.
  - **tarne** — VEVOR küsib tarne ERALDI → kassas eraldi, MITTE hinna sees.
  - **markup** = juurdehindlus **KULULE** (cost_net), astmeline (`config/pricing-rules.yaml`): 0–15€→1.60 · 15–40€→1.40 · 40–100€→1.28 · 100€+→1.15. **1.15 = juurdehindlus, MITTE käibemaks.** Astmeline = Tarmo ärotsus, praegused astmed kehtivad.
  - **sell_vat** (müügi-KM, Eesti) = **0.24** (24%, SSoT `pricing-rules.yaml:sell_vat_rate`) — lisandub **eraldi** lõpus. Medusa region on `is_tax_inclusive=true` → salvestatud hind sisaldab juba 24% KM.
  - Mootor: `scripts/lib/cost-engine.mjs` + `scripts/lib/pricing-engine.mjs`; ainus autoriteetne UPDATE: `scripts/pipeline-reprice.mjs`
- **Tooted:** ~16 046, 1 688 kategooriat

### Makselahendus
- **Montonio** — pangalingid + kaardimaksed

### Integratsioonid
- osta.ee (XML feed), Facebook Commerce + Pixel, X Twitter Cards

---

## Commands

```bash
# Storefront
npm run dev                     # dev (port 3000)
npm run build && npm run start  # prod (port 3030)

# Backend
cd backend && npm run dev       # medusa (port 9001)

# VEVOR import
node scripts/import-vevor-feed.mjs --execute --update

# Backfill sanitized HTML (kiire, ilma XLSX-ita)
node scripts/backfill-sanitized-html.mjs --execute

# VPS deploy
cd storefront && npm run build
cp -r .next/static .next/standalone/.next/static
pm2 reload xlmarket-storefront
```

---

## Gotchas

- **sanitizeHtml regex:** PEAB kasutama bounded quantifiers! `{0,50}[^{}]{0,300}\{[^}]{0,5000}\}`. Vana nested regex `(?:\s+[charclass]*)*` põhjustas catastrophic backtracking ja kogu serveri hangumise.
- **MeiliSearch otse brauserist:** ProductGrid küsib `/meili/indexes/products/search` (nginx proxy). Ära kunagi tõsta MeiliSearch päringuid tagasi Next.js API route'i — see oli hangumise põhjus.
- **sanitizeHtml pre-compute:** Feed import salvestab `sanitized_description` + `sanitized_rich_description` Medusa metadata'sse. Product API route loeb neid, fallback runtime sanitize'ile.
- **Standalone build static copy:** `npm run build` järel PEAB tegema `cp -r .next/static .next/standalone/.next/static` — muidu CSS puudub!
- **PM2 deploy:** Kasuta `pm2 reload xlmarket-storefront`, mitte `fuser -k`. 5 cluster workerit, graceful reload.
- **Next.js fetch cache:** Medusa API update järelt storefront serveerib vana data. Fix: `rm -rf .next/cache/fetch-cache` + rebuild
- **MeiliSearch facetDistribution:** Tagastab KÕIK category_handles. Filtreeri L1 branch handles manuaalselt (`lib/branches.ts`)
- **VEVOR CDN %2B:** Mõned failinimed sisaldavad `+` (%2B). ÄRA decodeURIComponent — CDN nõuab kodeeritud URL-e
- **Medusa admin (Vite):** `allowedHosts` + `backendUrl` peavad kattuma serveeritava domeeniga (staging: `staging-api.xlmarket.ee`; cutover-järgselt `xlmarket.ee`).
- **nginx /app proxy:** `location ^~` (mitte `location /`)
- **Email subscribers AKTIIVSED (uuendatud 2026-10-14):** `order-placed.ts` (`order.placed` → `sendOrderConfirmation` + `sendInvoice`) ja `order-shipped.ts` (`order.fulfillment_created` → `sendShippingConfirmation`) EI OLE kommenteeritud. Saatmist kontrollib `email.ts#emailGate` (SSoT): (1) `EMAIL_DISABLED=true` → blokeerib KÕIK (jäme kill-switch, ESIMENE), (2) `EMAIL_ALLOWLIST` mittetühi → ainult allowlistitud aadressid (staging-kaitse), (3) prod (allowlist tühi, kill-switch maas) → saada. Staging praegu (kontrollitud 2026-12-19 server+worker konteinerist): `EMAIL_DISABLED=false` + `EMAIL_ALLOWLIST=tarmo@naissaar.eu` → kirjad lähevad AINULT Tarmole (allowlist on staging-kaitse; kill-switch maas, et allowlist-voog päriselt testitav oleks). **E-posti aadressid + marsruutimine + DNS (SPF/DKIM/DMARC) + NDR-nähtavus:** `docs/runbooks/email-aadressid.md`. Meili-kodu = mailcow `mail.xlrent.eu` (MX liigutatud Zone→mailcow 2026-10-17).
- **CORS:** STORE_CORS, ADMIN_CORS, AUTH_CORS peavad sisaldama serveeritavat domeeni (staging: `https://staging.xlmarket.ee`; cutover-järgselt `https://xlmarket.ee`)
- **Meili index WIPED (price/taxonomy puudu):** Medusa plugin kirjutab cron restart'i järel indeksi üle minimaalsete väljadega. Taastamine: `cd /home/brrr/xlmarket && set -a && source .env && set +a && unset DATABASE_URL && node backend/scripts/index-meilisearch.mjs && node scripts/sync-existing-synonyms.mjs` + `find /home/brrr/xlmarket/storefront/.next/cache -type f -delete` + `pm2 reload xlmarket-storefront`. feed-sync.sh EXIT trap + Slack alerts peaks nüüd kaitsma (2026-04-22 acff4d7).
- **admin@xlmarket.eu jagab login + feed-sync cron auth:** Parooli vahetades UUENDA `.env` MEDUSA_ADMIN_PASS ka, muidu cron hängib [3/6] Medusa import sammu juures, [4/6] Meili reindex ei käivitu, sait näitab €0.00.
- **Meili settings PATCH panics:** Meili 1.41 teadaolev bug — `PUT /indexes/products/settings/searchable-attributes` crashib internal error'iga. Kui vaja muuta, tee kogu index uuesti (`index-meilisearch.mjs` loob õiged settings'id).
- **Valideerimise väravad EI TOHI sisaldada fikseeritud numbreid** (doc-count, tootearv, hinnalävi). Võrdle ALATI tõe-allikaga ja luba hälve. Fikseeritud lävi aegub vaikselt ja annab vale-alarme. *(24.07: `MIN_MEILI_DOCS=15000` aegus arhiveerimisel (18062→14820<15000), cron oli punane 3 jooksu, kuigi reindeks õnnestus. Fix: võrdle Meili doc-count'i elusate toodete arvuga (`EXPECTED_DOCS` DB-st) + `max(50, 1%)` hälve — isekohanduv.)*

---

## Key files

- `scripts/import-vevor-feed.mjs` — VEVOR XLSX importer (SPU grouping, image dedup, sanitizeHtml pre-compute)
- `scripts/backfill-sanitized-html.mjs` — Kerge backfill: sanitized HTML kõigile toodetele (ilma XLSX-ita)
- `scripts/feed-sync.sh` — Cron sync (4h): download, cache, reindex, stock, feeds
- `storefront/lib/sanitize.ts` — HTML sanitizer (KRIITLINE: bounded quantifiers regex!)
- `storefront/lib/meilisearch.ts` — MeiliSearch client + compound word expansion
- `storefront/lib/map-meili-hit.ts` — MeiliSearch hit → Product mapper (shared)
- `storefront/components/ProductGrid.tsx` — Client-side tooteloend, küsib MeiliSearch'i otse brauserist
- `storefront/components/SafeLink.tsx` — Link wrapper, prefetch=false + 300ms throttle
- `storefront/app/api/product/[handle]/route.ts` — Toote andmete koondamine (Medusa + MeiliSearch + sanitizeHtml)
- `storefront/app/api/products/route.ts` — Toote otsingu API (fallback)
- `storefront/app/[locale]/toode/[handle]/page.tsx` — Toote detail (kerge SSR shell)
- `storefront/app/[locale]/toode/[handle]/ProductPageClient.tsx` — Bridge: fetchib API, renderdab client-side
- `storefront/app/[locale]/toode/[handle]/ProductContent.tsx` — Toote UI (client-only)
- `storefront/app/[locale]/kategooriad/[handle]/page.tsx` — Kategooria leht (L1/L2/L3, spec §3.5)
- `storefront/app/xl-admin/taxonomy-health/page.tsx` — Live invariants dashboard (F5.7)
- `storefront/app/xl-admin/categorization-queue/page.tsx` — Review queue UI (F3.5)
- `storefront/components/CategoryThumb.tsx` — Ühtne kategooria pilt/SVG fallback (F5b)
- `storefront/components/MegaMenu.tsx` — N-level SSoT drill (F5b)
- `storefront/lib/category-tree.ts` — SSoT helpers (getBreadcrumbTrail, firstKnownHandle, getL1Ancestor)
- `backend/src/data/taxonomy.yaml` — SSoT (F2.1)
- `backend/src/data/taxonomy-image-aliases.yaml` — Image alias map (F5b, 176/176 kate)
- `scripts/genyM.mjs` — nav-puu SSoT generaator (DB → `taxonomy-music.yaml`); auto-värskendab dumbid DB-st; data-snapshot `scripts/data/2026-06-15-final-tree.json`. **Kanooniline git-koopia** (eumotors-tasks/ai-classification-trial/genyM.mjs = symlink siia)
- `scripts/gen-category-tree.mjs` — YAML → JSON snapshot (`--check`, `--report`)
- `scripts/check-taxonomy-invariants.mjs` — 23 invariants, `--json` CI mode
- `docs/runbooks/taxonomy-invariant-failures.md` — per-INV remediation steps
- `storefront/lib/branches.ts` — Branch definitsioonid
- `storefront/ecosystem.config.js` — PM2 cluster config (5 workerit)
- `nginx/microcache.conf` — nginx microcache konfiguratsioon

---

## Reeglid

- Pildid: kasuta VEVOR CDN URL-e, ara kopeeri serverisse
- Tarmole peab admin olema lihtne ja eestikeelne
- Tootehinnad: mitmeastmeline hinnavalem (astmeline markup kulule + Eesti KM 24% eraldi) — vt **Tootefeed → Hinnavalem**. **EI ole lihtne ×1.15.** KM-määr SSoT: `config/pricing-rules.yaml:sell_vat_rate` (0.24).


---

## 🧭 KATEGOORIA-PAIGUTUSE MEETOD (kehtib IGA toote-liigutuse + IGA feed-impordi juures)

> Lisatud 2026-07-07 (Tarmo strateegiline). **Probleem:** iga tootja/masintõlge nimetab sama toodet erinevalt → nimepõhine paigutus tekitab topelt-kodusid, valed kokku, segadus kasvab feed-kasvul lõpmatuseni. **Reegel: paiguta KOGU info + TEGELIKU tüübi järgi, MITTE nime/tõlke järgi.** Detailid + wagon-testjuhtum: `reports/wagon-meetod.md`.

> **🔒 META-REEGEL — ÜKSKI REEGEL ILMA KONTROLLITA (Code'i ettepanek, 2026-07-09):** iga uus reegel lisatakse **KOOS jõustusmehhanismiga** — (a) **invariant** (andme-kontroll `scripts/inv-taxonomy.mjs`), (b) **protsessi-värav** (`scripts/lock-harness.mjs`), või (c) **WARN-detektor**. Kui reeglit EI SAA masinaga kontrollida, märgitakse ta selgelt **⚠️ OTSUS — vajab inimest** (ei jõustu ise; feed-impordil ei kaitse). **Proosa-reegel ilma kontrollita EI TOIMI** — *tõestatud: signaali-hierarhia kirjutati ja rikuti samas lukus (750lbs "for Kids" kiik jäi Sporti); invariant (INV-SEG-01) püüdis.* Reeglite kontroll-katvus: `reports/reegel-kontroll-maatriks.md`.

> **🗑 TÜHJA L3 EI KUSTUTATA AUTOMAATSELT (Tarmo 2026-10-07, ETAPP 2 audit):** tühi L3 (count=0) on **automaatselt peidetud** (nav/kategooria-leht ei kuva productless-kategooriat) → **kahjutu**. Seega **ei kustutata ühtegi L3-e lihtsalt sellepärast, et ta on praegu tühi või tundub tootetüübilt duplikaat.** Eemaldamine on lubatud **AINULT siis, kui on TÕENDATUD sama KLIENDIKONTSEPTSIOON** (sama ostja otsib sama asja samas kontekstis) — MITTE lihtsalt "sama tootetüüp praegu". *Näide: «Kanal- ja renn-äravool» (õue-äravool) ≠ «Dušitrapid» (vannituba) — sama tootetüüp (äravool), AGA eri kliendikontseptsioon → MÕLEMAD jäävad, tühigi.* **Jõustus:** (a) check-taxonomy-invariants lubab tühja leaf-L3 (`productless`/`concept_only` → skip, EI ole INV-rikkumine); (b) protsessi-värav — ükski auto-tööriist (klassifikaator, audit, lock) EI väljasta `DELETE`/`deleted_at` L3-le ilma inimese kliendikontseptsiooni-tõestuseta; kahtlus → jäta alles + signaal.

### ⭐ UNIVERSAALNE PAIGUTUS-REEGEL (segment vs tüüp — kehtib IGA toote + IGA feedi juures)

> **Kõige tähtsam üld-reegel — ühendab domeeni-reegli + eksklusiivsuse-testi + hübriid-reegli üheks.** (Lisatud 2026-07-08, Tarmo strateegiline.)

- **PRIMAARNE KODU = TÜÜP + funktsionaalne DOMEEN** (kus toode kuulub, kus ostja otsib), **MITTE ostja-segment** (kodu/kommerts/HoReCa/lapsed/sugu).
- **OSTJA-SEGMENT = ristlõikav VAADE** (silt/virtuaal-osakond, Phase-2), pandud tüüp-kodu **PEALE** — mitte primaarne paigutus.
- **ERAND — EKSKLUSIIVSUS:** kui toode on **AINULT ühe segmendi oma** (ainult kodu / ainult kommerts / ainult laps — teine segment EI kasuta), siis **segment ONGI ta tüüp** → elab selle segmendi kodus primaarselt.
- **NÄITED:** murutraktor (hotell+kodu) → AED (tüüp, mitte "kellele"); köögikombain (kodu+kommerts) → köögitehnika (tüüp); sisseehitatud nõudepesumasin (ainult kodu) → kodu (eksklusiivne); tööstus-ahi (ainult kommerts) → suurköök (eksklusiivne); 3+ batuut (ainult laps) → lastele (eksklusiivne).
- **EESMÄRK:** väldib iga kaheti-toote juures lõputut põrgatamist; feed-mahu kasvades (Powermat/BlackTools/KraftDele) deterministlik paigutus. Ühendab senised reeglid: **domeeni-reegel + eksklusiivsus-test + hübriid-reegel = üks üldreegel.**

> **🚪 EKSKLUSIIVSUS-VÄRAV (kehtib IGA toote-liigutuse juures — ka misfile-koristusel + feed-impordil):** ENNE kui paigutad toote TÜÜBI-koju, kontrolli EKSKLUSIIVSUS — kas toode on **AINULT ühe segmendi oma** (ainult laps / ainult kodu / ainult kommerts)? Kui JAH → **segmendi kodu, MITTE tüüp-kodu.**
> - **SIGNAALID (loe title+kirjeldus):** vanus ("for Kids Ages 3", "Toddler", "3+ Years", "Ages 6-8") · suurus/kandevõime (91cm mini-batuut, 25kg limiit, laste-mõõt) · disain (laste-teema, mängu-otstarve).
> - **LÕKS:** tüübi-põhine marsruutimine ("scooter → Sport scooterid") VIIB EKSITUSSE, kui toode on **toddler-scooter (eksklusiivselt laps → Lastele)**. Sama: laste-kiik ≠ üld-aiakiik; laste-batuut 91cm ≠ üld-batuut.
> - **Tõestatud:** Lastele-lukus B-koristus marsruutis TÜÜBI järgi → toddler-scooter (Ages 3) jäi ekslikult Sporti. **FEED-KRIITILINE:** feed toob laste-versioone, mis tüübi järgi satuvad täiskasvanu-kodudesse — värav peab iga liigutuse juures eksklusiivsust uuesti kontrollima.

> **🌍 SEGMENT-KODU LOOMISEL → SKÄNNI KOGU KATALOOG (mitte ainult allikas-main):** kui lood segment-kodu (Lastele / Kodu-köök / Kommerts vms), skänni ENNE lukku **KÕIK mainid** selle segmendi EKSKLUSIIVSETE toodete järele. Allikas-maini vaatamine EI PIISA — eksklusiivsed tooted peituvad mujal. *Tõestatud: Lastele-lukk vaatas #12 Sporti; 13× laste batuut-loss "Ages 3-8" peitus #20 Peoinventaris, jäi nägemata; leiti alles kogu-kataloogi eksklusiivsuse-skänniga.* See on **SAMM 0 laiendus:** segment-kodu = kogu-kataloogi skänn, mitte teema-skänn. **FEED:** sama uue tüübi-kodu loomisel.

> **⚖️ EKSKLUSIIVSUSE SIGNAALI-HIERARHIA (mis tõestab, mis eksitab):**
> - **TUGEV (otsustab):** vanus title/kirjelduses ("Ages 3-8", "Toddler", "3+ Years") · **DISAIN/otstarve** (kiigekomplekt liumäega = laste mänguväljak; bucket-iste turvarihmadega) · turundus ("for Kids", "for Children").
> - **NÕRK/EKSITAV: KANDEVÕIME** — see on RAAMI tugevus (turvavaru), MITTE kasutaja-vanus. **318kg laste-kiigekomplekt on ikka eksklusiivselt laste.** Kandevõime eristab AINULT üksik-istme puhul (saucer-kiik 750lbs = täiskasvanu istub päriselt = kaheti).
> - *Tõestatud: Kids Swing Set (199-318kg) = #24 (disain otsustab), saucer-kiik (750lbs) = kaheti (üksik-iste, kandevõime asjakohane).*

> **🥇 REEGLITE PINGERIDA (kui reeglid konfliktivad, KÕRGEM võidab):**
> 1. **EKSKLUSIIVSUS-VÄRAV** (ainult-üks-segment → segment-kodu) — kõrgeim
> 2. **TÜÜP + DOMEEN** (universaalne paigutus-reegel)
> 3. **🚪 DUP-VÄRAV** (kas siht-L3 juba OLEMAS mujal? → liiguta sinna) — **VÕIDAB variant/laiuse üle**
> 4. **SEOTUD TÜÜBID KOOS**
> 5. **HÜBRIID-REEGEL** (kaheti-funktsioon → primaar sisust + Phase-2)
> 6. **VARIANT vs ERI TÜÜP** (sama funktsioon+eri vorm → koos; eri funktsioon → split)
> 7. **LAIUSE-REEGEL** (eelista laia L3)
>
> **🚪 DUP-VÄRAV ENNE VARIANT/LAIUSE-OTSUST:** enne kui otsustad "variant → jäta koos" või "loo uus L3", kontrolli ALATI, kas sihtkoht juba OLEMAS mujal. Kui kodu on olemas → **dup-värav VÕIDAB** (liiguta sinna), ka siis kui variant-reegel ütleks "jäta koos". *Tõestus: griddle'id jäeti "Praepannidesse" variant-reegli järgi, kuigi "Lauagrillid ja grillplaadid" L3 oli olemas → oleks pidanud sinna.*
>
> **NÄIDE (Code'i konflikt):** toddler-wagon "for Kids 250kg" → eksklusiivsus (1) võidab otstarbe/hübriidi üle → #24. AGA kui pealkiri "for Kids **AND Adults**" → pole eksklusiivne → reegel 2 (tüüp+domeen) → veovankrid. **Eksklusiivsuse tuvastamiseks:** signaali-hierarhia (vanus/disain/turundus = TUGEV; kandevõime = NÕRK).

**SAMM 0 — KAARDISTA KOGU SEOTUD TEEMA ENNE (kohustuslik):** ära tegele ainult nimekirjas oleva üksik-tüübiga; vaata üle KÕIK seotud/naaber-tüübid samas domeenis (kõik mis on, kus on, miks on), sh naaber-L3-d kus sama-tüüpi võib PEIDUS olla. **Lahenda TERVIK, mitte tükk.** (Nt "rannakärud" → vaata KOGU käru/veovanker/istme-teema; "etiketimasin" → vaata KOGU pakendus-teema.)
> **IMPERATIIV — Claude Code AVARDAB kitsa käsu ISE:** kui käsk on "tegele X kohas Y", kaardista **KOGU X-teema üle kõigi mainide ise** — käsu kitsus EI ole luba kitsaks tööks. **Ära oota, et kasutaja ütleks "kaardista terve teema".** Kehtib feed-impordil samuti (uus feed-toode → kaardista terve tüübi-pere enne paigutust).
> **MIKS (Tarmo):** kitsalt tegeledes võib sama-tüüpi olla peidus naaber-L3-s (rannakäru töökoja-kärude hulgas; aiakäru "Aiaistmete" all) → jääks puutumata. **Feed-tulevikus sama:** kui uus feed toob "rannakäru"/"kanuukäru", peab meetod nägema KOGU käru-pilti (kus ranna/üld/töökoja/aia/kanuu kärud on) → siis on selge kas kodu olemas (mappi), sobib olemasolevasse (laiuse-reegel), või vajab uut (ainult kui pole ega sobi). Kitsas vaade → valesti-paigutus + peidus-dupid. Tervik-vaade → õige kodu + feed-kindlus. *(Positiivne näide: `pakendusmasinad-kaart.md` kaardistas terve pakendus-teema → õige. Negatiivne: wagon-lukk vaatas kitsalt → jättis "Aiaistmete" all peidus aiakärud puutumata.)*

**7 sammu (rakenda iga toote/feedi juures, PEALE SAMM 0):**
1. **Kogu KOGU info** — title_en + kirjeldus + tehniline spets (mõõt/materjal/võimsus/kandevõime) + pilt + otstarve. *Nimi = KÕIGE nõrgem signaal; tehniline + otstarve = tugevaim.*
   - **PÕHJALIKKUSE-REEGEL — uuri IGA kahtlase toote juures KÕIK 9:** (1) nimetus/title_en (2) pilt (3) kirjeldus (4) tehniline info (5) praegused kategooriad (6) kuuluvus/domeen — kes ostab (7) olemasolevad mainid/L2/L3 — kas siht olemas (8) sarnasus — lähedased koos (9) otstarve/ostja-loogika — mida veel vajab. **Nimi = NÕRGIM signaal.**
2. **Tuvasta TEGELIK tüüp semantiliselt** (mitte leksikaalselt). Masintõlge/tootja-nimi eksitab — nt "Beach Wagon Cart" spetsist võib olla ÜLD-veovanker (all-terrain folding), mitte ranna-spets. *Sisu otsustab, mitte sõna nimes.*
3. **Kas see tüüp on JUBA olemas** (võib-olla teise nimega)? → semantiline otsing + loe kandidaat-L3-de sisu → **mappi sinna. [DUP-VÄRAV — hoiab ära topelt-kodu.]**
4. **Kas sobib olemasolevasse** (laiuse-reegel)? Eelista LAIA L3 (mahutab variante); kitsas nimi ("Rannakärud") laiale sisule ≠ sundi. Liiga kitsas → laienda/rename VÕI eraldi L3.
   - **🔬 VARIANT vs ERI TÜÜP (otsustab, kas "X ja Y" L3 splitida — FEED-KRIITILINE, sest tüübi-profiil kirjeldab ÜHT tüüpi):**
     - **VARIANT (jäta KOOS):** funktsioon SAMA, erineb kinnitus/suurus/värv/materjal. Nt lae- vs seinaventilaator (mõlemad liigutavad õhku, eri paigaldus) · väline vs kammer-vaakumpakendaja.
     - **ERI TÜÜP (SPLIT):** FUNKTSIOON erineb. Nt õhuniisuti (lisab niiskust) ≠ jahuti (langetab temp) · kaminasims ≠ kaminatööriist ≠ kaminarest.
     - **TEST:** "kas ostja otsib sama asja, ainult teises vormis?" JAH → variant. "Kas need teevad eri asja?" JAH → eri tüüp.
     - **🎯 VARIANT-TESTI TÄPSUSTUS — VÄLJUND OTSUSTAB:** kui masina/toote **VÄLJUND (tulem)** erineb, on tegu **ERI TÜÜBIGA**, isegi kui üldfunktsioon kõlab sama.
       - **ERI TÜÜP (väljund erineb):** helbejäämasin ≠ kuubikjäämasin (helbejää katab kala; kuubik jookidesse — ei ole vahetatavad; ostja otsib spetsiifiliselt) · õhuniisuti ≠ jahuti (niiskus vs temp).
       - **VARIANT (väljund sama, erineb vorm/paigaldus/energiaallikas/materjal):** tornventilaator ≈ põrandaventilaator (mõlemad õhuvool) · lae- ≈ seinaventilaator · päikese- ≈ võrguventilaator · pitsakivi ≈ pitsateras.
       - **TEST:** "kas toode A saab asendada toote B, sama tulemus?" JAH → variant. EI → eri tüüp. *(Rakendub ka merge-judge + grab-bag-judge promptis.)*
     - **PÕHJUS:** L3 = üks tüüp = üks profiil, mille vastu feed mapib. "X ja Y" nimi → ähmane profiil → feed mapib valesti. Nime aususe test ("nimi katab mõlemad") EI PIISA feed-determinismiks.
5. **UUS L3/L2 AINULT kui** pole kuskil (S3) JA ei sobi ühtegi (S4). Uue kategooria lävi KÕRGE; nimeta õige laiusega.
   - **NIME-REEGEL — UUE L2/L3 NIMI (püsiv, kehtib nii praegu kui FEED-impordil, Tarmo — parima töövoo+lõpptulemuse nimel):** iga uus kategooria saab **LOOMISHETKEL** parima Eesti nime **Eesti müüjate etalonide järgi** (1a.ee kogu-kataloog · ajtooted.ee ladu/büroo/tööriist · storitgroup.com riiulid · hydroshop.ee/flexib.ee hüdraulika · ITAK med · jt CLAUDE.md/mälu etalon-loend). **MITTE masintõlge/inglise/tööversioon.** **PÕHJUS:** feed-impordil (Powermat/BlackTools/KraftDele) loodud kategooriatel EI OLE hilisemat nime-faasi — nimi peab olema õige **sünnihetkel**, muidu jääb vigane nimi püsima. Piiripealne nimi → paku parim + **MÄRGI nime-faasi ülevaatuseks** (masin pakub, etalon kontrollib, Tarmo kinnitab). **ERISTUS:** nime-**FAAS** (lõpus, ühekordne) = paranda OLEMASOLEVATE nimed; nime-**REEGEL** (see, püsiv) = iga UUS kategooria sünnib kohe õige nimega. Mõlemad vaja: faas puhastab vana, reegel hoiab uue puhtana + feed-kindel.
6. **Domeeni-kontroll + cross-main dup-kontroll.** Domeen = kus OSTJA seda otsib (otstarbe primaar), mitte tootja-kategooria. Reegel: sama tüüp ERI domeenis = ÕIGE; sama tüüp + sama domeen eri kohas = DUP → koonda ÜHTE.
7. **Seotud tüübid koos + luku lõpp-terviklikkus** (kas jäi 2 kohta? dup/orphan 0?).
   - **🔁 SPLIT ON REKURSIIVNE — KONTROLLI JÄÄKI:** pärast grab-bag splitti jooksuta judge/sisu-analüüs **JÄÄK-L3 peal uuesti, kuni CLEAN**. Split võib olla OSALINE (üks klaster välja, teised peidus). *Tõestus: "Potid" (49) → splititi bakeware (7), aga jääki (42) jäid peidus survepotid (5, rõhk=eri funktsioon) + aurutuspotid (6, aur=eri funktsioon).* **Lõpp-checklist: kas iga jääk-L3 on nüüd ÜHE tüübiga?**
   - **🪤 KEYWORD-SPLIT KOMBINATSIOON-LÕKS (feed-kriitiline):** kui SPLIT põhineb keyword-mustril (nt "rope", "post", "distiller"), **KONTROLLI: kas liigutatud tooted sisaldavad MÕLEMAT tüüpi märksõna?** "post + stanchion + ROPE" = post+nöör-KOMPLEKT (üks süsteem) → EI ole puhas nöör → **ÄRA liiguta**. **Keyword-match ≠ tüübi-match** — toode kahe märksõnaga = tõenäoliselt kombinatsioon/süsteem. **ENFORCEMENT: iga keyword-põhise SPLIT'i järel JOOKSUTA merge-judge väljalõigatud L3-l ENNE commit'i** — kõrge merge-verdikt = revert. *Pretsedent: Piirdepostid — 36 "rope"-toodet olid post+nöör-komplektid, merge-judge kõrge → SPLIT REVERTED (a1019dcb).* **FEED-RELEVANTS:** feedid mappivad keyword-mustri järgi → sama lõks kordub igal feed-impordil; reegel kandub feed-mapping'usse.
   - **LUKU LÕPP-CHECKLIST (kontrolli KÕIK):** 0 orb · 0 dead · 0 dup-L3-nimi · 0 global-handle-dup · 0 cross-main dup (sama tüüp üle mainide) · **distinct-tooteid säilinud (0 tootekadu)** · L1-arv õige · v4-scoped · **teostus TÄIELIK mitte osaline** (ükski L3 ei jäänud 2 kohta) · **jääk-L3 ühe-tüübiga (split rekursiivne)**.
   - **🔍 JOOKSUTA `node scripts/inv-taxonomy.mjs` IGA luku lõpus** (rules-as-checks — proosa-reegel ei peata vigu, kontroll peatab). **FAIL → paranda ENNE commit'i** (või lisa kinnitatud kaheti-toode `scripts/inv-whitelist.json`-i). WARN → vaata üle. Invariandid: SEG-01/02 (laste-eksklusiivsus) · DUP-01 (cross-main L3-nimi) · STRUCT-01 (orb/dead/dup-handle) · NAME-01 (inglise nimi) · WIDTH-01 (kitsas L3, info) · ORPHAN-01 (kulumaterjal, nime-põhine=müra) · COMPLETE-01 (dubleeriv L3-nimi ühes mainis).
   - **🔬 GRAB-BAG tuvastus = `scripts/grab-bag-judge.mjs`** (LLM-semantiline, EI ole inv-is — keyword recall 0% tõestatud vale-negatiiv, jagatud dominant-sõna maskeerib). Võti: `set -a; . /opt/eumotors-tasks/.env; set +a` (ANTHROPIC_API_KEY, **väärtust EI logi**). **⚠️ judge = WARN, MITTE FAIL — LLM pole deterministlik, inimene otsustab** (verdikt kindlus: kõrge=usalda, kesk=piiripealne vaata üle). Kolm kihti: inv (struktuur, FAIL) → harness (protsess, FAIL) → **judge (semantika, WARN)**.
     - **Inkrementaalne (iga lukk):** lock-harness POST kutsub judge automaatselt AINULT puudutatud L3-del (~$0.01, vahele kui võti puudub) → WARN kui uus heterogeensus.
     - **Täis-skänn (verstapostidel — enne feed-importi, enne cutoverit):** `node scripts/grab-bag-judge.mjs` (834 L3 ≥8 toodet, ~$6, ~8 min). Cache `reports/grab-verdiktid.json` → järgmine jooks raporteerib ainult MUUTUSED. Raport: `reports/grabbag-judge-taisnimekiri.md` (rankitud + main-kaupa). Valideerimine: `reports/detektor-valideerimine.md`.
     - **Õppetund: nime/märksõna-põhine detektsioon EI TÖÖTA semantika jaoks — vajab LLM-judge'i.**
   - **🚦 JOOKSUTA `node scripts/lock-harness.mjs`** — protsessi-väravad: `pre <kaart.md> [<migrate.sql>]` (ENNE: kaart+backup+baseline-inv+evidence olemas) · `post <migrate.sql> <baseline_distinct> <baseline_l3>` (PÄRAST: inv 0 FAIL · distinct säilinud · mpath terve · struktuur-muutus→push kontroll · Meili värske). **POST FAIL → EI ole "valmis".**
   - **SEOTUD TÜÜBID KÕRVUTI (näited):** printer + kulumaterjal/lint koos · seade + varuosa kõrvuti · tootmisliin (täitja+sulgur+etiketeerija) koos · ranna-käru kõrval üld-veovanker. *Ostja leiab seotud tooted ühest kohast.*

**HÜBRIID-REEGEL (Tarmo, samm 6 juurde):** kui toode on PÄRISELT kaheselt funktsionaalne (nt "Garden Cart with Seat 226kg" = iste+käru; "Scooter with Storage Bin" = iste+hoiu) ega ole selget primaar-kodu — **ÄRA põrgata lõputult**. Jäta kus on (kui pole vale), määra primaar sisust (istud → iste), **märgi CROSS-LISTING Phase-2** (kuvatakse hiljem mõlemas vaates — EI liiguta ega dubleeri andmeid nüüd), liigu edasi. *Mõlemad õiged, kumbki pole vale = aktsepteeritav.* Väldib ummikut/lõputut ümber-paigutamist.

**📐 JÄRJEKORRA-REEGEL (suur plokk → kodu ENNE fine-koristust):** kui suur koherentne toote-plokk vajab uut kodu (uus main/L2), **loo see kodu ENNE fine-koristust** mainidest, kust plokk lahkub. Kodu-loomine lahendab vale-paigutused JUURTASANDIL; fine-koristus pärast on väiksem + väldib topelttööd. *Tõestatud: Peoinventar/Ladu/Büroo/Elektroonika (kodutu tüüp-plokk sai maini, siis fine-paigutus).* **FEED:** kui feed toob suure uue tüübi-ploki (nt soojuspumbad) → loo kodu enne, siis fine-paiguta.

**Feed-põhimõtted (Powermat/BlackTools/KraftDele):**
- **Tüübi-profiil = SSoT:** L3 `description` = "mis TÜÜP siia kuulub" (otstarve+tunnus), mille vastu feed-toode mappida — mitte nime järgi.
- **Masintõlke-immuunsus:** kinnita tehnilisest spetsist + pildist, mitte tootja-nimest. Bränd A "garden wagon" ja Bränd B "beach cart" = SAMA üld-veovanker → sama L3.
- **Kohustuslik DUP-värav** enne uue feed-toote lisamist (semantiline "kas juba olemas?").
- **Perioodiline cross-main dup-skänn** feed-kasvul.
- **Laiuse-reegel:** eelista laia tüübi-L3; kitsas ainult tõeliselt spetsiifilisele (nt ranna-spets sand-wheels).
- **Domeeni-esimene paigutus:** otsusta PRIMAAR-domeen otstarbest (kus OSTJA otsib), mitte tootja-kategooriast (nt beach/camping wagon → vaba-aeg, mitte aiatööriist).

### 🔍 SKÄNNID RAKENDAVAD 9-PUNKTI SISU-REEGLIT ISE (mitte nime-põhine)

> **Lisatud 2026-07-08 — nime-põhine skänn jättis RC-tanki Konstruktoritesse (süsteemne, feed-kriitiline).**

Iga skänn/QA (grab-bag · cross-main dup · intra-L3 · feed-mapping) **LOEB toote kirjeldust/sisu**, MITTE ei usalda nime. Nime-põhine skänn jätab **NIME-LÕKSUD** püüdmata (nt "STEM Building Toys 554 PCS" nimi = konstruktor, aga kirjeldus = "remote control tank" = RC-sõiduk). *Tõestatud: nime-QA jättis 5 misfitti (2 RC-sõidukit + 3 baby-table), sügav sisu-QA püüdis.* **FEED-KRIITILINE:** tootjad panevad eksitavaid nimesid → skänn PEAB sisu lugema, muidu sadu feed-tooteid valesti.

### 📋 NELI QA-SKÄNNI TÜÜPI (täielik katvus)

1. **GRAB-BAG** (`grab-bag-judge.mjs`) — heterogeenne L3 (mitu tüüpi ühes L3-s → split).
2. **CROSS-MAIN DUP** (inv DUP-01) — sama tüüp mitmes mainis.
3. **INTRA-MAIN L3-QA** (`intra-qa-judge.mjs`) — toode vales L3-s OMA mainis.
4. **🔀 MERGE** (`merge-judge.mjs`) — kaks KÕRVUTI-L3 (sama L2) on TEGELIKULT SAMA TÜÜP (VARIANT) → üle-fragmenteerimine → merge.

**🔀 MERGE-DETEKTOR (4. kontroll, lisatud 2026-07-10):** split-detektor leiab heterogeensuse; merge-detektor leiab **üle-fragmenteerimise** (kõrvuti-L3 = sama tüüp). **Jooksuta pärast IGA split-lukku + nime-faasis.** **VARIANT (sama funktsioon, eri vorm) → merge; eri funktsioon → jäta lahku.** WARN, inimene otsustab. *Kalibratsioon: Kaminatööriistad/Tuhaämbrid, Potid/Küpsetusvormid, Õhuniisutid/Õhujahutid EI merge'itud (eri funktsioon) ✓.* Käsk: `node scripts/merge-judge.mjs --l2 <id,id>` või `--main <L1-id>`.

Kõik 4 rakendavad 9-punkti sisu-reeglit. **Uue maini / feed-impordi järel: jooksuta KÕIK 4.**

### 🚀 IGA v4-LUKU DEPLOY = 4 KOHUSTUSLIKKU SAMMU (järjekorras, ükski ei tohi jääda)

> **Lisatud 2026-07-08 — põhjustas 2026-07-07 #9 nav-stale bugi (push ununes).**

1. **DB-migratsioon** — `docker cp` + `psql -f` (transaktsioonis, ON_ERROR_STOP).
2. **Meili reindeks** — `index-meilisearch.mjs` (medusa konteineris). Leht loeb tootearvud Meili'st — muidu vanad arvud.
3. **`git push origin taxonomy-v4`** — Coolify buildib **origin'ist**, mitte lokaalsest. Push puudu → nav vana (build vanast commit'ist).
4. **Coolify storefront redeploy** — `category-tree.generated.json` on **build-time bundle**; redeploy rebuildib nav-puu (uued L3-d ilmuvad, kustutatud kaovad).

**LÜNK ÜHESKI = vale seis:** DB õige aga Meili/nav vana. **Eile #9:** samm 3 (push) ununes → nav näitas "Lükanduste riistvara" 69 (vana) kuni push+redeploy. **KONTROLLI iga luku lõpus: kas kõik 4 tehtud?**

> **⚠️ GENYM STALE-DUMP GOTCHA (SSoT-regen samm 1 juurde):** `genyM.mjs` EI lugenud DB-d otse, vaid `/tmp/x-l2.txt` + `/tmp/x-l3.txt` dumpe. Kui dumbid vanad → SSoT/nav-puu genereeriti VANA struktuuriga (uued/renamed/kustutatud L3 puuduvad), **kuigi DB on õige**. *Tõestus: torn-merge 1. deploy kasutas stale dumpe → torn jäi navi.* **JÕUSTUS (2026-07-10):** genyM.mjs algusesse lisatud **automaatne dump-värskendus DB-st** (docker exec psql → /tmp/x-l*.txt) — värskus nüüd garanteeritud igal jooksul, käsitsi dump ei ole enam vajalik. Kui genyM ei leia db-k33g konteinerit → WARN + kasutab olemasolevaid dumpe (võivad olla stale).

> **🔧 TÖÖRIISTAD GIT-IS (2026-07-10):** kõik kriitilised skriptid (genyM, inv-taxonomy, lock-harness, grab-bag-judge, merge-judge, intra-qa-judge, gen-category-tree, check-taxonomy-invariants) elavad **xlmarket-github/scripts/ repos**, mitte scratch-kaustas. **Uus tööriist → KOHE git'i** (asendamatu tööriist ilma versioonihalduseta ühel hostil = risk). genyM data-snapshot: `scripts/data/2026-06-15-final-tree.json`. Ajaloolised ühekordsed lock-build skriptid (`ai-classification-trial/*-lock.mjs`, `*-build.mjs`) jäävad scratch'i (migratsioonid v4-staging/*.sql-is juba jäädvustatud). **Saladused (.env, secrets/, backups/*.dump) EI lähe git'i** (.gitignore katab).

**🚀 DEPLOY-NÜANSS (kergem tee):** kui **AINULT toote-lingid liiguvad** (0 L3 lisatud/kustutatud/nimetatud/reparent — **struktuur muutumatu**) → piisab **AINULT Meili reindeksist** (leht loeb arve Meili'st), EI vaja SSoT-regen/push/redeploy. **Täis-4-sammu ainult kui STRUKTUUR muutub** (uus/kustutatud/renamed/reparent L3/L2/L1).

---

## 🤖 AUTO-KLASSIFIKAATOR (feed-cron) — TÄISAUTOMAATIKA (Tarmo, 2026-10-06; asendab 2026-07-22 propose-not-create)

> Kinnitatud siht: **Opus-klassifikaator jääb tootmises, resolver-v2 asendub** (resolver-v2 ei tunne uusi tüüpe → kalastus/ladu/SDS satuvad review-bucketisse, ja jääb VEVOR-sortimeni kasvades aina kaugemale). Täisspets (koodita): `reports/b-klassifikaator-taisautomaatika-spets.md`.

> **✅ SEIS 2026-10-06 (ETAPP2 + öine hook EHITATUD):**
> - **ETAPP2 backfill VALMIS** — batch `e2-2026-10-06T1820`, 4 uut L3 (40 toodet), undo `node scripts/classifier-undo.mjs e2-2026-10-06T1820`.
> - **ÖINE HOOK EHITATUD + torus** (`scripts/pipeline-classify-chain.mjs`, import-pipeline.sh **[4]**). HARD RULE #5 täidetud: **SAMA otsustusahel** (`scripts/lib/classify-chain.mjs`) jookseb nii ETAPP1 dry-runis (`classify-chain-dryrun.mjs`) kui öises hookis — üks transform, kaks kutsujat.
> - **VARIANT 1 "shadow enne" AKTIIVNE:** olemas-L3 assign → **LIVE kohe**; **UUS L3 → SHADOW** (masin läbib kõik väravad, logib "oleks loonud" `classifier_shadow_ledger`-isse + Telegram, AGA EI loo). **MITTE inimese järjekorda, MITTE review-bucketi.**
> - **AUTO-ÜLEMINEK (HARD RULE #6, inimene EI otsusta):** auto-create lülitub ISE sisse, kui ≥3 PÄRIS uut-tüüpi (DISTINCT cluster_key) läbisid kõik väravad stabiilselt + 0 koodiviga (`shadow-ledger.evaluateTransition`, kriteerium KOODIS mitte ööde-arv). Koodiviga väravas → shadow tagasi + Telegram. Seis staging-DB-s: `classifier_config.auto_create_enabled=false` (shadow-režiim, ohutu algseis).
> - **SSoT-moodulid git-is:** `scripts/lib/classify-chain.mjs` (ahel §2c asümm-kindlus + väravad), `scripts/lib/l3-gates.mjs` (nimi/SEO/pilt/täielikkus), `scripts/lib/shadow-ledger.mjs` (shadow + transition), `judge.rateClassifyReferenceClusters` (klastri-tasandi pime referents).

**🔄 REEGLI-MUUTUS 2026-10-06 (HARD RULE #6 kooskõla):** vana 2026-07-22 "cron EI LOO L3, inimene kinnitab" on **ASENDATUD**. Uus:

**🔒 PÕHIREEGEL — cron LOOB L3-sid ISE, väravatega.** Masin töötab ise (HARD RULE #6); nähtavus + tagasipööratavus asendavad eel-kinnituse:
- Cron **auto-paigutab olemas-L3-desse** (konsensus Opus+Sonnet) JA **loob puuduvad L3-d automaatselt** (lahkheli → Fable-viigimurdja → 2/3 enamus → auto-create).
- **Auto-loomise väravad (KÕIK kohustuslikud, transaktsioonis):** DUP-värav → über-frag-guard L2 → nime-reegel → inv-taxonomy → lock-harness → merge-judge → 4-sammu deploy → **Telegram-teade + undo**. Värav kukub → ROLLBACK + HOLD + Telegram.
- **Tarmo kinnitust EI nõuta** L3-loomiseks. Inimene = turvavõrk AINULT äärmuslikuks juhuks (kõik väravad kukkusid / kõik 3 mudelit eri meelt → HOLD = ohutu vaikimisi).
- **Triivi-kaitse EI ole enam "ära loo", vaid "loo + väravad + undo":** suhteline granulaarsus-lävi (mitte fikseeritud arv) + merge-judge isekohandus hoiab kategooria-plahvatust (vt spets §4–§6).
- **⚖️ ASÜMMEETRILINE KINDLUS (Tarmo 2026-10-06): struktuuri muutvad otsused nõuavad stabiilsust, toote paigutus mitte.** assign_existing (konsensus või 2/3) → 1 Fable-kutse piisab. `new_l3` VIIGIMURDJA kaudu → **Fable 3× hääletus, enamus (≥2/3) otsustab**; 3 jooksu ei anna enamust → toode olemas-koju (või LCA) + signaal kogunema, **MITTE uus L3**. `new_l3` KONSENSUSEGA → **1× Fable kinnitus** (kinnitus vaidleb vastu → konservatiivne fallback). Põhjus: Fable on mittedeterministlik → üksik kutse on viigimurdja, mitte tõe-allikas; struktuuri-otsus ei tohi sõltuda ühest mündiviskest. Spets §2c.
- **🔤 NIMEVÄRAV = KLIENDI-ARUSAAMINE (Tarmo 2026-10-06):** uue L3-nime kontroll lisaks eestikeelsusele, **3 alakontrolli ühes Fable-kutses**: (1) kas Eesti klient saab nimest KOHE õigesti aru, mis tooted seal on + kas segi aetav olemas-kategooria/tavakeelega? Näide: «Puiduriiulid» (loetakse "puidust riiulid", mitte "puitmaterjali hoiuriiulid"). **(3a) tehniline termin/lühend EI alusta nime** — esimene sõna tavakeelne (nt «LiFePO4 energiasalvestusakud» → «Energiasalvestusakud (LiFePO4)»). **(3b) nimi sirvimistasandil, mitte ühe tootetüübi järgi** — mahutab tulevased sarnased, laienda AINULT kui DUP lubab (nt «Päikesepaneelide hoiu- ja kandekotid» → «Päikesepaneelide tarvikud»). Kukub → mudel pakub uue → max 3× → fallback olemas-koju. Spets §4 gate #3.
- **🧩 TÄIELIKKUS-VÄRAV (HARD RULE #5, Tarmo 2026-10-06):** uus L3 peab saama AUTOMAATSELT KÕIK, mis olemas-L3-del on — pilt (Gemini pipeline, hele valge taust; 1680/1680 pildi-invariant), ET+EN nimi, slug/handle, SEO-tekst, navigatsioon, Meili facet. Midagi puudu → **värav kukub, L3 jääb loomata, tooted olemas-koju. MITTE poolikut kategooriat poodi.** Spets §4 gate #3.5.
- **🔑 SEO-REEGEL — kategooria-tekst = KATEGOORIA TERVIKUNA (DIRECTIVE task 1, Tarmo 2026-10-06):** iga kategooria SEO-kirjeldus+tagline (olemas- JA uued) kirjeldab kogu kategooriat (mitte üksik-toodet) ja vastab L3 nimele/laiusele. **KEELATUD: konkreetsed numbrid + tehnilised lubadused (tsüklid, mahud, pinged, kaitsed — «4000 tsüklit», «200 W», «veekindel», «BMS», «kandevõime»), mis ei kehti KÕIGILE toodetele kategoorias.** Üks toode on 200 W, teine 400 W → kategooria-tekst «200 W» on pooltele vale. **AUTOMAAT-KONTROLL (mõõdetav):** `seoClaimGate()` — number või lubadus-sõna SEO-väljas → värav kukub → Fable regen (max 3×). Jõustus `scripts/classify-etapp2-create.mjs`. Spets §4.5 SEO-REEGEL.
- **🖼 PILDI-HELEDUS-KONTROLL (DIRECTIVE task 2, Tarmo 2026-10-06):** kategooria-pilt peab olema **hele/valge taustaga** (tumedad ei sobi kataloogi). **Mõõdetav kontroll, MITTE silma järgi:** `imageBrightnessCheck()` loeb webp serva-pikslid, arvutab keskmise luminantsi; alla läviväärtuse (225/255) → värav kukub → regen (Gemini valge taust). Jõustus `scripts/classify-etapp2-create.mjs`.
- **Jõustus:** INV-STRUCT-01 (tühi L3 keeld) + lock-harness + merge-judge revert + `classifier-undo <batch_id>`.

**👁 REVIEW-BUCKET VAJAB NÄHTAVUST** (Tarmo lisa — muidu täitub vaikselt: tooted imporditud + hinnaga, aga kodutud = otsingus/kategoorias puudu = praktikas müügil olematud):
1. **Teade** kui bucketisse tuleb (nt nädalane kokkuvõte "12 uut tüüpi ootab").
2. **Ülevaatus KLASTRITE kaupa, mitte tootekaupa** (nagu kalastuse-haru täna — semantiline klaster, mitte 956 üksik-rida).
3. **Näita klastri kohta:** mis tüüp · mitu toodet · mis L2 alla sobiks · kas on juba lähedane olemas-L3 (DUP-värav).

**Kaks paigutajat = triivi-oht:** kui resolver-v2 JA Opus mõlemad jäävad live, hakkavad lahknema. Seega resolver-v2 → **fallback ainult** (API maas / Opus madal-kindlus), mitte teine primaar-paigutaja. Detailne B-disain: [[b-disain-opus-klassifikaator-feed]].

---

## 💎 TOKEN-SÄÄSTMISE REEGEL (lisatud 2026-04-30)

1. **PowerShell skript >5 rida** → kirjuta .ps1 faili, käivita `-File` (mitte inline)
2. **Diagnostika** → ÜKS batch-skript, mitte mitu eraldi tool-call'i
3. **Taustal jooksvale tööle** → ÜKS check, mitte spam
4. **2 katset ebaõnnestus** → küsi userilt, mitte 5. lähenemist proovida
5. **Pika info kuvamiseks** → markdown-fail `outputs/`-i + link
6. **SSH/Bash escape probleem** ($, \, ") → kohe script-faili lähenemisele
7. **Kontekst >70%** → KOHE mälu kirjutada (compaction reegel)
8. **Vastused lühikesed:** tabel/link > pikk seletus. Selgitused ainult kui küsitakse.

Detailid: `brrr-printer2/memory/sessions/2026-04-30-cowork.md`

---

## Memory

- **Sessioonilogi:** `memory/sessions/YYYY-MM-DD-<agent>.md` (git tracked) — **uuenda AUTOMAATSELT, vt 🛑 HARD RULE #3**
- **Otsused:** `memory/decisions/`
- **Gotchas:** `memory/gotchas/`
- **ck quick state:** `~/.claude/ck/contexts/xlmarket/`

**Migreeritud kadzin'ist (2026-05-03):**
- `memory/sessions/2026-05-02-xl.md` (hommikune sessioon)
- `memory/sessions/2026-05-02-xl-coolify.md` (Tarmo Coolify deploy)

**Repo rename'd 2026-05-03:** `/home/brrr/brrr-xlmarket/` → `/home/brrr/xlmarket/`. Kõik path viited uuendatud.

