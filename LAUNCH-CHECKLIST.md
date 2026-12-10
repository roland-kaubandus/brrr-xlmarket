# xlmarket — Launch-checklist (enne reaalset müüki)

> Viimati uuendatud: 2026-06-03. Sait on tehniliselt live (xlmarket.ee 200), aga REAALSEKS MÜÜGIKS vajab allolevat.

> ⚠️ **17.10.2026 — kaks linnukest selles failis olid VALED, parandatud kohapeal.**
> Meiliahela tegelik seis ja cutover'i eeltingimused elavad
> `/opt/eumotors-tasks/CUTOVER-RUNBOOK.md`-s. Muus osas on see fail 10.06.2026
> seis; kus ta meili kohta midagi väidab, usu runbooki.

## 🔴 Blokeerivad (ilma nendeta EI tohi müüki avada)
- [ ] **Montonio makse** — provider integreeritud, test + live võtmed (Vaultwarden), checkout end-to-end testitud
- [ ] **Tellimuse vormistus** end-to-end (cart → checkout → makse → tellimus loodud Medusas)
- [ ] **Email tellimuse kinnitus** — ⚠️ **17.10.2026: see linnuke oli vale, võetud maha.** Toodangu Medusa SMTP-mandaat on vale → server vastab `553`, kinnituskiri EI lähe välja, ja `EMAIL_DISABLED` kill-switchit toodangus ei ole. Juuni-väide „relay töötab" käis *staging'u* kohta ja kehtis seal; toodangu kohta seda ei mõõdetud. Mõõdetud 17.10.2026 — vt `/opt/eumotors-tasks/CUTOVER-RUNBOOK.md` eeltingimus **E2**. *(order-placed subscriber on aktiivne; order-shipped testida)*
- [ ] **Tarne-teavitus** email testitud (order-shipped.ts)
- [x] **Backup + restore** — `scripts/backup.sh` olemas; restore testida
- [x] **Secrets Vaultwardenis** — SMTP/DB/JWT Coolify Is Secret; .env.example placeholder'id ✅
- [x] **SSL kehtiv** — kõik domeenid Let's Encrypt (kehtivad aug-sept 2026), kontrollitud 2026-06-04 ✅
- [ ] **Õiguslikud lehed** sisustatud — tingimused, privaatsus, tagastus, tarne (CMS)
- [ ] **Inventory-level invariant** — iga avaldatud toote iga variant on OSTETAV (inventory_level olemas → cart add 200, mitte 400). Launch-värav (SSoT): `scripts/inv-inventory-levels.sh` → exit 0 = OK, exit 1 = FAIL (müügikadu, blokeerib launchi). Juur 2026-12-10: sünni-hook puudus feed-impordist; kaitse = hook (import-new-drafts.mjs) + öine reconcile (sync-medusa-inventory.mjs) + see värav (ka weekly-qa [4c]).

## 🟡 Enne live'i soovituslik
- [x] SEO: sitemap, robots (.ee), canonical, JSON-LD ✅
- [ ] Monitooring / uptime alert (nt Coolify sentinel + väline)
- [ ] Analytics / Pixel (PostHog setup olemas — kontrolli)
- [x] 404/error lehed ✅
- [ ] Mobiilivaade testitud (brauseris)
- [ ] Admin basic-auth (xl-admin)

## xlmarket-spetsiifiline
- [ ] Hinnavalem *1.15 (käibemaks) kõigil toodetel õige
- [x] Meili index täielik (17105 dok) + price/taxonomy + settingud (2026-06-04 reindex + config-fix) ✅ — sünonüümid kontrollida
- [ ] VEVOR feed-sync cron töötab (4h) — ei tühjenda Meili indeksit
- [ ] ET-tõlked piisavas mahus (vähemalt top-kategooriad)
- [ ] osta.ee XML feed + Facebook Commerce (kui vaja)

---

## 🔴 CHECKOUT/MONTONIO — launch-blokeerijad (2026-06-09 e2e-test staging-sandbox)

Staging-sandbox e2e-test leidis 3 launch-kriitilist asja (kõik koodi-fix'id commit'itud, prod'i EI veel deployitud):

1. **Montonio client vale endpoint** `/orders` → `/api/orders` (Stargate v2). Andis 404 → checkout payment-session 500 → makse VÕIMATU. **FIX commit b0b08acc**, verifitseeritud staging.
2. **Montonio amount vales ühikus** — Medusa=sendid, Montonio API=eurod. €837 cart → grandTotal 83758 → "exceeding max 14999.99" (>€150 tellimused kukuvad + 100× ülemakse-risk). **FIX commit 7bc2d629** (initiate/refund /100, webhook *100). Väljuv verifitseeritud (session loob, €837.58 OK); webhook *100 vajab brauseri-sandbox-makse-testi.
3. **PROD Montonio = sandbox-mode** (MONTONIO_ENV=sandbox + tõenäoliselt sandbox-võtmed, sama pikkus staging'uga). Päris-makse vajab `MONTONIO_ENV=live` + production accessKey/secretKey (partner.montonio.com → Stargate live).

### e2e-staatus (staging-sandbox, headless)
✅ cart loob (1s) → add-to-cart (24s, cart-stall #11922, stopgap katab) → email+aadress+shipping → payment-collection → **Montonio payment-session + sandbox payment-URL**.
⏳ VAJAB BRAUSERIT: tegelik sandbox-makse Montonio lehel → webhook (notificationUrl) → Medusa authorize/capture → tellimus admin'is → kinnitus-email (staging EMAIL_DISABLED=true; **prod EI saadaks** — SMTP-mandaat vale → `553`, mõõdetud 17.10.2026). order-placed subscriber aktiivne, AGA täis-voog (makse→webhook→order→email) testimata.

### Prod päris-makse-launch NÕUDED (järjekord)
1. Deploy fix'id (b0b08acc + 7bc2d629) prod'i.
2. **Brauseri-sandbox e2e** (staging): soorita Montonio sandbox-makse lõpuni → kinnita webhook-capture + order + email. (Webhook *100 + capture testimata.)
3. Prod env: `MONTONIO_ENV=live` + production-võtmed (partner.montonio.com).
4. Väike päris-makse test prod'is enne avalikku launch'i.
5. Region↔montonio link prod'is OK (kinnitatud); staging'ule lisatud testiks.

---

## 🔴🔴 CART-CREATE LAUNCH-BLOKEERIJA (2026-06-09 Tarmo browser-test + diagnoos)

**Sümptom:** Tarmo browser staging: add-to-cart 30-40s → "Failed to create cart". Blokeerib checkout'i.

**Diagnoos (prod+staging, idle, headless 5×):**
- cart-create `POST /store/carts`: **5-15s IDLE** (prod: 15/6/8/0/5s, staging: 11/7/5/5/6s) — pole liiklust, ikka aeglane.
- Võrdlus baseline: `/health` 0s, **`/store/regions` 0s** (kiire query.graph). → POLE kogu query.graph/pgbouncer/kontentsioon. **Cart-WORKFLOW ise spetsiifiliselt aeglane** (#11922 cart-tee).
- add-to-cart = create (5-15s) + add-line-item (24s) = **30-40s > stopgap 26s** (2×13s) → fail.
- pg-conn 1 active/10 idle (pole exhaustion). pgbouncer pool OK.

**Hinnang:**
- **LAUNCH-BLOKEERIJA JAH.** Cart-create ebausaldusväärselt aeglane isegi 1 kasutaja / idle. Stopgap (26s) EI kata (üksik create kuni 15s, +add 24s ületab). Halb UX (15-40s ootamine) + sage fail.
- **Variant D (1 web-replica) EI lahenda** — see on per-operatsioon latents, mitte kontentsioon. 2. replica aitab concurrency't, mitte üksik-cart-latentsi.
- **Stopgap on plaaster, MITTE lahendus.** Vaja PÄRIS cart-stall fix.

**Soovitus (real fix, mitte stopgap):**
1. Profileeri `createCartWorkflow` + add-line-item — leia TÄPNE aeglane samm (5-15s). /store/regions kiire → cart-workflow spetsiifiline (sales-channel/region/pricing-context setup VÕI cart-response query.graph relation-expansion).
2. Trimmi cart-ops query.graph relatsioonid (nagu Fix#1 tegi product-detail'iga) — cart GET kasutab juba `*items.variant.product` (raske).
3. Kontrolli kas Medusa createCartWorkflow teeb liigseid samme / N+1 (võib olla pricing-context või sales-channel-link).
4. Kuni real-fix: checkout EI ole launch-valmis. Stopgap-budget tõstmine (band-aid) ei paranda UX-i.

**Fix#1 (0119c2d3) EI kata cart'i** — see oli product-detail field-trim + Meili-price (browse). Cart/checkout läheb endiselt läbi raske Medusa-workflow.

### CART-STALL JUUR KINNITATUD + FIX-PLAAN (2026-06-09 profileerimine staging'us)

**Profileerimise-leid (pg-query-logging + ioredis-timing):**
- cart-create: 5-16s, VARIEERUB metsikult (0.66s ↔ 12s). AINULT **7 pg-päringut** (DB pole pudelikael).
- add-line-item: 7s, **~90 pg-päringut** (N+1 relation-expansion — cart-refresh laiendab `*items.variant.product` täis-graafi).
- cart-GET (raske fields): 0.59s (pole pudelikael soojas).
- `/store/regions`: 0s (üldine query.graph kiire).

**JUUR (kinnitatud mõõtmisega):**
1. **Redis ioredis cold-connect INTERMITTENTNE 5-10s** (IPv4/IPv6 family / Happy-Eyeballs). Mõõdetud: default cold-connect 27ms / 27ms / **5238ms** (intermittentne); **family:4 alati 3-6ms**. Cart-create kasutab redis workflow-engine + locking (lisatud 2026-06-06 in-memory-serialiseerumise vastu) → maksab intermittentse cold-connect-stalli → cart-create variance 0.66s↔12s. raw-TCP connect 7ms (võrk OK), `--no-network-family-autoselection` NODE_OPTIONS EI mõju ioredis'ile.
2. **add-line-item N+1** (~90 päringut) = query.graph relation-expansion `*items.variant.product`.

**FIX-PLAAN (2 osa, siht: cart-create <2s, add-line-item <2s):**
- **A (PRIMAARNE, cart-create): sunni IPv4 (`family:4`) kõigile redis-moodul-ühendustele** (WE/locking/cache/events + projectConfig.redisUrl) — medusa-config redis-options VÕI `?family=4` URL-is. Kaotab intermittentse 5-10s cold-connect-stalli → cart-create järjepidevalt <1s (0.66s juhtum saab normiks). **NB: see oli VARJATUD — `family:4` mõjub ioredis'ile, NODE_OPTIONS-lipp mitte.**
- **B (add-line-item): trimmi cart query.graph relatsioonid** storefront'is (`/api/cart/items` + `/api/cart` GET) minimaalseks — cart-UI vajab: item id, title, thumbnail, unit_price, quantity, variant id/title. EI täis `*items.variant.product` graafi. Kaotab ~90→<10 päringut.
- Fix#1 (0119c2d3) EI katnud cart'i (oli browse/product-detail).

**Mõju:** sama setup prod's → sama cart-stall. family:4 fix kandub prod'i. EI veel deployitud (ootab plaani-kinnitust). Saab staging'us tõestada (apply family:4 → re-mõõda) enne prod'i.

### KORREKTSIOON (2026-06-10): family:4 fix EI aidanud — juur on event-loop-block, mitte redis-family

**Puhas idle-mõõtmine (host load 2.84) — prod(fix'imata) vs staging(family:4+relation-trim):**
- PROD: 5.8/6.2/**0.67**/6.3/**0.64**s. STAGING: 16.1/**0.62**/5.7/11.5/**0.68**s.
- **MÕLEMAD bimodaalsed (~0.65s VÕI 5-16s), IDENTNE.** family:4 EI parandanud.

**Korrigeeritud juur:** cart-create on **bimodaalne ~0.65s (kiire) VÕI 5-16s (aeglane)** isegi IDLE'is (load 2.84), SÕLTUMATA family:4'st. raw-TCP redis'ele alati kiire (0-7ms), redis-server OK, host idle → intermittentne 5-16s on **event-loop-blokk cart-workflow'/query.graph JS-is** (#11922 RemoteJoiner raske sünk-assembly cache-miss'il vs cache-hit kiire). Varasem "family:4 lahendab" oli **õnneliku 5-sample-jooksu artefakt** — family:4-connect on ka intermittentne (6406ms peale deploy'd). ioredis cold-connect aeglus = event-loop-gated JS-handshake (TCP kiire), mitte family.

**Mida fix'id ANDSID (jäävad, kahjutud/kasulikud):**
- family:4 (benign, IPv4-explicit, ei kahjusta) — JÄÄB.
- relation-trim cart GET `*items.variant.product`→`*items` (kergem cart-GET, õiged denormaliseeritud väljad) — KASULIK, JÄÄB. Aga EI lahenda cart-create/add latentsi.

**Cart-stall on endiselt LAHENDAMATA launch-blokeerija.** Reaalsed valikud (kõik mitte-triviaalsed):
1. Sügav Medusa query.graph/workflow profileerimine (debug-logging) → leia mis blokeerib event-loopi 5-16s cache-miss'il. Framework-tasandi fix.
2. Medusa versiooni-upgrade (kontrolli kas #11922 upstream parandatud).
3. 2. web-replica (concurrency aitab AINULT samaaegsust, MITTE üksik-op-latentsi — bimodaalne 0.65/16s jääks).
4. Eskaleeri Medusa community/support (#11922).

**EI deployitud prod'i** (fix ei tööta). Prod gated → 0 checkout-liiklust → pole kohene oht, aga launch-blokeerija püsib.

### CART-STALL JUUR — LÕPLIK DIAGNOOS (2026-06-10 sügav profileerimine, kõik 3 angle't)

**Definitiivsed mõõtmised (kõik staging, kõik välistab/kinnitab):**
- **Angle 1 (CPU):** aeglase cart-create ajal medusa CPU **~0%** (RUN: 7.65s @ 0/0/11% sämplid). → **OFF-CPU WAIT, mitte RemoteJoiner/CPU.** Kasutaja "polling/wait" hüpotees ÕIGE.
- **Angle 2 (redis-moodulid):** in-memory-WE cart-create ikka bimodaalne (10.7/0.72/6.5/8.1/7.2s); in-memory-WE+LOCKING ikka bimodaalne (6.6/.../22.5/.../0.66s, 2/8 kiire). → **redis-WE EGA locking POLE süüdlane.** 2026-06-06 redis-muudatus pole põhjus.
- **Angle 3 (upstream):** #11922 "Requests serially" teada; v2.10.1 cart-perf-fix juba 2.13.5's; pole garanteeritud >2.13.5 fix'i.
- **JUUR-isolatsioon:** node-pg **OTSE-postgres cold-connect ~4.7s** (#1=4738ms, rest 5-8ms); node-pg→pgbouncer **enamasti kiire** (pgbouncer hoiab warm) AGA intermittentselt ~4.7s; ioredis ka intermittentne ~6s. **DNS kiire** (12ms), **raw-TCP kiire** (7ms), **CPU idle**, **family:4 ei katnud**, **blocked-at no-op**.

**JUUR:** **intermittentne ~5s ühenduse-ESTABLISHMENT** (postgres backend-fork / redis-handshake) — server vastab uue ühenduse handshake'ile ~5s, kiire kord ühendatud. pgbouncer + warm-pool'id PEIDAVAD enamasti, aga cart-create tabab intermittentselt värske ühenduse → ootab ~5s (bimodaalne: warm=0.66s / cold=5-16s). **POLE Medusa cart-kood, POLE redis-moodulid, POLE CPU/query.graph.** ~5s cold-connect on **abnormaalne isegi vaiksel hostil** → host-tasandi fork/ressurss-latents (**49 konteinerit** hostil, mälusurve?).

**FIX-TEED (su otsus):**
1. **Hoia KÕIK ühendused warm** (kõige praktilisem launch'iks): knex pool min=max (nt 20/20, ei kasva→ei cold-connect) + `idleTimeoutMillis` kõrge (ei evict) + pgbouncer `min_pool_size`=`pool_size` (server-conn alati warm). → cart-create taaskasutab warm → ei fork → kiire. Madala/keskmise launch-liikluse korral piisav. Testitav staging'us. **EI lahenda kõrge-concurrency pool-kasvu.**
2. **Uuri abnormaalset ~5s postgres cold-connect'i** (host-tasand): postgres backend-fork-latents 49-konteineri-hostil, mälu/swap-surve. Vähenda konteinereid / lisa RAM / postgres-tuuning. (Juur-juur.)
3. 2. web-replica (edasi lükatud) aitab concurrency't, MITTE per-connect cold-latentsi.

**Soovitus:** #1 (pool-warmth) kiire testitav launch-fix + #2 (host cold-connect uurimine) juur-juureks. family:4+relation-trim jäävad (kahjutud). EI deployitud prod'i.

**Host-ressurss (2026-06-10):** host EI ole mälu/swap-surve all (51Gi vaba, swap 0%, load 1.9, 48 konteinerit) → fix-tee #2 "mälu->aeglane fork" NÕRK. ~5s cold-connect pole ressurss-piirang → fix-tee #1 (pool-warmth, väldi cold-connect) praktiline launch-tee.

### 🎯🎯 CART-STALL PÄRIS JUUR — host audit-reegel (2026-06-10 DEFINITIIVNE)

**JUUR:** Linux `auditd` reegel **`-a always,exit -F arch=b64 -S all -F uid=1001 -F key=risto_all`** auditeerib **KÕIK syscall'id uid 1001 jaoks**. **uid 1001 = `medusa`-konteineri protsess** (staging + prod). Busy Node-protsessi iga syscall → audit-backlog ületäitub (`backlog 5084/8192, lost 362, dmesg "backlog limit exceeded"`) → `backlog_wait_time=60000` paneb medusa syscall'id OOTAMA → **intermittentne 5-16s syscall-stall** (connect/read/write).

**Seletab KÕIK varasemad mõõtmised:**
- OFF-CPU wait (syscall kinni audit_backlog_wait'is, mitte CPU/query.graph).
- Intermittentne ~5s, bimodaalne (backlog täitub/tühjeneb).
- Connection-establishment aeglus (node-pg/ioredis connect = connect-syscall, auditeeritud).
- Miks family:4, pool-warmth, redis-WE-revert EI aidanud — see on KERNELI audit, mitte app/redis/pool.
- Mõlemad keskkonnad (prod+staging medusa = uid 1001). Host load "kõrge" aga konteinerid madala CPU-ga → **auditd ise 35-85% CPU**.

**FIX (host-tasand, Risto security-config — vajab go't):**
```
# Eemalda agressiivne reegel (auditeerib KÕIK medusa syscall'id):
auditctl -d always,exit -F arch=b64 -S all -F uid=1001 -F key=risto_all
# + /etc/audit/rules.d/*.rules failist (et ei naaseks reboot'il)
```
Alt (kui audit vaja säilitada): kitsenda reeglit (mitte `-S all`), tõsta `backlog_limit`, sea `backlog_wait_time=0` (ära blokeeri, lihtsalt drop). Aga `-S all` busy-protsessil on fundamentaalselt performance-katastroof.

**VALIDEERIMINE (reverditav, vajab go't):** `auditctl -d ...` (eemalda) → mõõda cart-create (peaks järjepidevalt <1s) → `auditctl -a ...` (taasta Risto reegel). Definitiivne kinnitus.

**App-fix'id (family:4, pool-warmth idleTimeout, relation-trim) JÄÄVAD — kahjutud/kasulikud, aga POLE cart-stall'i juur.** Cart-stall = host audit-reegel.
