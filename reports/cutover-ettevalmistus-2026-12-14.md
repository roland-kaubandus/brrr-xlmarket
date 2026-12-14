# XL CUTOVER — ETTEVALMISTUSE VALMIDUS (2026-12-14)

> **Staatus: ETTEVALMISTUS (prep). KÄIVITUS = EI — ootab Tarmo selget GO-d + uo28-luba (HARD RULE #12).**
> Severity: AINULT CRITICAL / VAJA ÄRA TEHA (HARD RULE #2). Strateegia **A** (KINNITATUD).
> Täiendab: `reports/cutover-plaan.md` (sammud/rollback/vastutajad) + `/opt/eumotors-tasks/CUTOVER-RUNBOOK.md` (tehniline teostus, Dec 10).

See dokument katab täna Tarmo palutud 4 ettevalmistus-sammu: **(1) runbook üle · (2) proov-taaste · (3) uo28 backup plaan · (4) kontroll-nimekiri.**

---

## 1. RUNBOOK ÜLE VAADATUD ✅

- **`reports/cutover-plaan.md`** (strateegia A, koodita plaan): sammud A→G, ENNE vs cutover-päev, seisak ~15–20 min + DNS TTL, rollback (DNS tagasi uo28-le), Tarmo-vastutused. **Loetud, kehtiv.**
- **`/opt/eumotors-tasks/CUTOVER-RUNBOOK.md`** (tehniline, 9,5 KB, Dec 10): olemas.
- **Kooskõla launch-tabeliga** (`reports/launch-blokeerijad-2026-12-14.md`): plaani §4 CRITICAL-id kaardistuvad A-sektsiooni — Montonio live (A2), prod SMTP (A5), raamatupidamine/arve (A3), juriidilised lehed (A4). **A3 zombie = TEHTUD** (ei ole enam cutover-risk).
- **Üks värskendamist vajav koht runbookis:** plaani §0 "19780 toodet" (nov) → nüüd **20045 elus** (dec). Seisu-arvud cutover-päeval loetakse elusast DB-st, mitte fikseeritud arvust (HARD RULE: valideerimine tõe-allikaga, mitte fikseeritud lävi).

---

## 2. PROOV-TAASTE ✅ LÄBIS (2026-12-14 10:27 CET)

Mittepurustav taaste throwaway `postgres:16-alpine` konteinerisse (`scripts/db-restore-test.sh`, `--rm`, prod/staging DB puutumata):

| Allikas | Dump | Taaste | Verifikatsioon |
|---|---|---|---|
| **Storage Box staging** (`medusa-staging-db-2026-12-14.dump`, 01:00 cron) | 129 MB, custom | **rc=0, 24 s, puhas** | products=20049 · categories=17907 · orders=37 · cms_page=20 |

→ **Strateegia A kriitiline varukoopia (k33g staging → saab prodiks) on TÕESTATUD taastatav.**
Prod-dump (`medusa-db-*.sql`) taaste tõestatud varem (2026-11-07 Task 2b); cutover-päeval korratakse mõlemad.

---

## 3. uo28 (PROD) BACKUP-PLAAN

**Praegune seis (read-only kontroll Storage Boxis 2026-12-14):** uo28 prod varundub **päevaselt** (01:00 cron):
- `medusa-db-2026-12-14.sql` — **593 MB** (prod Medusa DB, täna 01:00) ✅
- + coolify-db (36M), wordpress-db (18M), umami-db (59K), nextcloud-db (851K) — kõik päevaselt.
- Lisaks Scaleway restic off-site (append-only, vt launch-tabel D2 / plaani #13 retention-lukk).

**Cutover-päeva uo28 backup-plaan (JÄRJEKORD, käivitus alles GO järel):**
1. **ENNE igasugust uo28-muudatust:** võta **värske on-demand uo28 pg dump** (ära oota 01:00 cron'i) → Storage Box + lokaalne koopia. (Belt-and-suspenders olemas-päevase kõrvale.)
2. **Verifitseeri see dump taastub** (`db-restore-test.sh storagebox prod` VÕI local värske dump) ENNE edasi-liikumist.
3. **uo28 jääb PUUTUMATA 30 päeva** (rollback = DNS tagasi uo28 IP-le → coming-soon naaseb kohe TTL-akna jooksul). uo28-d EI kustutata ega kirjutata üle cutover'il — uus prod = k33g samal boxil (strateegia A).
4. **uo28 env-snapshot** (sha-räsid, HARD RULE #11 — väärtusi EI logita) ENNE ühtegi D1 SMTP-write'i, et rollback env-ile oleks võimalik.

**⚠️ uo28 iga write (env/deploy) = AINULT Tarmo selgel loal samas vestluses (HARD RULE #12).** Backup-dump ise = read-only (pg_dump), ei vaja write-luba; env-muudatus (D1 SMTP) vajab.

---

## 4. GO / NO-GO KONTROLL-NIMEKIRI (cutover-päev, ENNE DNS-swapi)

> Iga rida peab olema ✅ enne F1 (DNS A-swap). Ükski ⚠️/❌ = STOPP.

**A. Eeldused (ENNE cutover-akent, riskivaba):**
- [ ] Tarmo **selge GO** + uo28-luba antud (samas vestluses)
- [ ] main ↔ taxonomy-v4 SHA teadlik/sünkis (HARD RULE #4)
- [ ] Juriidilised lehed Tarmo loetud+kinnitatud (A4) — staging 10/10 HTTP 200, prodi jõuab C1 DB-dumpiga
- [ ] Montonio **live-võtmed** Vaultwardenist valmis (A2/E1)
- [ ] Raamatupidaja valmis valideerima prod-testtellimuse arvet+refundit (A3)
- [ ] DNS TTL alandatud 300 s-ni ≥1 päev ENNE (Tarmo)
- [ ] Prod infra: Coolify prod-projekt + wildcard `*.xlmarket.ee` + Let's Encrypt cert (B1/B2)

**B. Backup & rollback valmis (STOPP kui ükski puudu):**
- [ ] **Värske uo28 pg dump võetud + taaste-verifitseeritud** (§3 samm 1–2)
- [ ] uo28 env-snapshot (sha-räsid) võetud
- [ ] Staging backup taaste-tõestatud (§2 ✅ täna; korda cutover-hommikul)
- [ ] Rollback-plaan käepärast (DNS tagasi uo28 IP; Coolify one-click prev deploy)

**C. Cutover-aken (seisak ~15–20 min, stack-lukk HARD RULE #9):**
- [ ] C1 DB kirjutamised külmutatud (stack-lukk) → värske pg+Meili dump staging→prod
- [ ] C2 Meili reindeks prodis
- [ ] D1 prod SMTP write (`noreply@xlmarket.ee` + 32-märg app-parool) + `EMAIL_DISABLED=true` kill-switch (Tarmo loal)
- [ ] D3 testkiri läbi → **EMALDA EMAIL_DISABLED + EMAIL_ALLOWLIST mõlemad** (kontrollsamm); ebaõnnestub → kill-switch tagasi
- [ ] E2 Montonio **päris 1€ makse** → webhook → order → capture → kinnitus+arve kiri (From/Reply-To õiged)
- [ ] D4 testtellimuse koristus: Montonio refund + arve-pool (raamatupidaja; VARIANT A kreeditarve VÕI B INVOICE_SERIES_ENABLED)

**D. DNS swap + kontroll:**
- [ ] F1 `xlmarket.ee` A → 65.21.126.235 · F2 `xlmarket.eu` → 301 `.ee`
- [ ] G1 prod storefront redeploy (v4 SHA) + `xl_wait_stack_healthy`
- [ ] G2 suitsutestid prod-domeenil: avaleht · kategooria · toode · otsing · **kassa + hinnad € (mitte €NaN)** · pildid
- [ ] **KOGU staging-smoke prod-domeeni vastu (HARD RULE #13): smoke X/X roheline**
- [ ] **G5 PostHog GDPR-värav prodis (staging'us testimata — võti puudub, SAMM 2 dormant):**
      prod-võti olemas → (a) network-kontroll ENNE nõusolekut = **0 päringut** PostHogi (`posthog.com`/`/decide`/`/e/`);
      (b) "Nõustu kõigiga" → PostHog KÄIVITUB (init + ~10% session-recording valim); (c) "Keeldu/necessary" →
      **mitte kunagi** PostHog-päringut. (Staging S21 katab ainult (a) tühja võtmega; (b)/(c) vajavad päris võtit —
      VÕI testi staging'us ajutise test-võtmega enne cutoverit.)
- [ ] G3 `inv-taxonomy.mjs` 0 FAIL + Meili doc-count vs elus-tooted (hälve lubatud)
- [ ] G4 uptime-kuma väline monitor `xlmarket.ee` roheline

**Lõppkontroll:** origin/main + origin/taxonomy-v4 SHA raportis; uo28 puutumata (30p rollback); Telegram "cutover done + smoke X/X".

---

## 5. JÄRELDUS

**Ettevalmistus-valmidus kõrge:** runbook üle vaadatud, **proov-taaste läbis (24 s, rc=0)**, uo28+staging varundus päevane+off-site olemas, kontroll-nimekiri valmis. **Käivitus EI** — ootab Tarmo GO + uo28-luba. Tehnilised app-eeldused tõestatud (smoke 20/20); allesjäänud kriitiline tee = cutover-teostus (infra+DNS+prod-makse) + äri/juriidika/raamatupidamine (launch-tabel A2–A6).
