# XLmarket — Launch-valmidus (KOODI POOL), seis 2026-12-17

> Lõppraport Tarmole pärast EN-master/dims-töö lõpetamist. Skoop = **mis on koodi/andmete poolel launch'iks valmis staging'us (k33g)**. Taristu-cutover eraldi: `reports/cutover-checklist-2026-12-17.md`.
> Severity (HARD RULE #2): ainult **CRITICAL/BLOCKER** ja **VAJA ÄRA TEHA**.

## Kokkuvõte

Staging (k33g, `staging.xlmarket.ee`, buildib `origin/taxonomy-v4`) kannab **täielikku prod-taseme sisu + automaatikat**. Öine pipeline jookseb ise (viimane 2026-12-17 02:04 UTC, rc=0, 28 loodud / 6 review-ootel). Smoke 24/24 roheline. **Koodi pool on launch-valmis;** avatud punktid on kõik taristu-cutoveri (DNS/cert/prod-külmutus) või teadliku Faas-2 (ristkuvamine) poolel, mitte koodi-blokeerijad.

## Andmekate (DB, 2026-12-17)

| Mõõdik | Arv | Kate |
|---|---|---|
| Tooteid (elus) | 20 113 | — |
| Published | 20 079 | — |
| `title_en_clean` (EN-master pealkiri) | 20 031 | 99.8% |
| `description_en_clean` (EN-master kirjeldus) | 20 031 | 99.8% |
| `metadata.specs` | 20 075 | 99.98% |
| `title_et` (ET-tõlge) | 20 079 | 100% published |

## VALMIS (live staging'us)

### Sisu — EN-master arhitektuur
- **Puhas EN master** (`title_en_clean` / `description_en_clean`) genereeritud + serveeritakse live (`EN_MASTER_INDEX=true`). Toores VEVOR-feed jääb AINULT allikaks. Base-väljad (`*_en_base`) säilitatud.
- **Metric-ET** (imperiaal→meetriline ET-kuju, meetriline ees, komakümnend) juurutatud 2026-11-24, hook [6.52].
- **spec↔dims ühiku-reconcile** (SSoT, deterministlik $0) — 63 STRONG parandatud, hook [6.3], test 17/17. 55 WEAK signaalis.
- **Ühiku-vastuolu-värav** (`srcUnitConflictGate`) allika-sisese vastuolu puhul → mõõt lausest välja + signaal.
- **Glossary / sisu-generaator / sünonüümid / morph-et** — kõik pipeline'is self-healing deficit-sammudena.

### Taksonoomia
- v4-taksonoomia live (DB SSoT + genyM nav-puu). Invariandid (`inv-taxonomy.mjs`), lock-harness, grab-bag/merge/intra-qa judge'd olemas.

### Hinnastamine
- Mitmeastmeline hinnavalem (astmeline markup kulule + ET KM 24% eraldi), SSoT `cost-engine.mjs` + `pricing-engine.mjs`, ainus autoriteetne UPDATE `pipeline-reprice.mjs`. Omnibus + marginaali-alarm pipeline-sammus [5].

### Automaatika (öine pipeline, HARD RULE #6)
- Host-cron 03:00 CEST: `import-pipeline-cron.sh` (flock + STATUS + Telegram fail-loud). ~25 ise-tervendavat alam-sammu [1]–[7.7].
- **Auto-klassifikaator:** olemas-L3 assign LIVE; uus-L3 SHADOW (`classifier_config.auto_create_enabled=false` — ohutu algseis). Väravad + undo + Telegram.
- Igal DB-kirjutaval sammul: stack-lock (HARD RULE #9), embargo-aken, undo-ledger, fail-loud.

### Otsing
- Meili full-text + facetid; liitsõna-laiendus; sünonüümid + folk-vocab 2-kihiline; otsing-regress-test [7.6] + handle-drift turvavõrk [7.7].

### E-post / nõusolek
- `emailGate` SSoT (kill-switch → allowlist → prod). Tellimus-kinnitus + arve + saatmis-kinnitus aktiivsed. Uudiskirja nõusolek single opt-in (kassa+jalus), §6 privaatsus live.
- Mail MX cutover mailcow'le tehtud (2026-10-17).

### Monitooring / backup
- Uptime-Kuma + Coolify-sentinel + Telegram dead-man's-switch. Öine backup 02:00 + offsite db-k33g (test-restore puhas). Nädalane QA (`weekly-qa.sh`, esmasp 06:00).

## VAJA ÄRA TEHA (koodi pool — enne launchi suletav, EI ole blokeerija)

- **55 WEAK spec↔dims** — puutumata + signaalis (`reports/specdim-weak-signal-2026-12-17.json`); üksik-täisarv-juhus/range, ei ole deterministlikult kindel. Vaadata üle käsitsi VÕI jätta signaali (ohutu vaikimisi).
- **Klassifikaatori auto-create üleminek** — praegu shadow; läheb ise LIVE kui ≥3 päris uut-tüüpi läbivad väravad stabiilselt (`shadow-ledger.evaluateTransition`). Enne launchi: vaadata shadow-ledger üle, kas kriteerium täidetud.
- **Faas-2 ristkuvamine (cross-listing)** — hübriid-tooted (iste+käru jne) märgitud, kuvamine mõlemas vaates teadlikult edasi lükatud. EI ole launch-blokeerija.

## CRITICAL / BLOCKER — LAUNCH-BLOKEERIJAD (kõik, koodi + operatiiv)

**Koodi/andmete pool = 0 blokeerijat.** Launchi blokeerivad taristu + operatiiv/juriidika punktid allpool:

| # | Blokeerija | Kes | Seis |
|---|---|---|---|
| A1 | DNS wildcard `*.xlmarket.ee` + Let's Encrypt cert + `.eu→.ee` 301 | Tarmo / DNS-haldur | ⏳ ootel — vt samm-sammult `reports/dns-wildcard-le-juhend-2026-12-17.md` |
| A2 | **Montonio PROD-võtmed** (praegu test/staging võtmed) — maksed ei toimi prodis ilma | Tarmo (Montonio konto) + Claude Code (env k33g, loal) | ⏳ ootel — prod API key/secret vaja |
| A3 | **Raamatupidaja**: arve-seeria + **kreeditarve** (XL-KR-AAAA-NNNNN) + `INVOICE_SERIES_ENABLED` + testtellimus läbi täisahela | Tarmo + raamatupidaja | 🔄 kreeditarve EHITATUD (6 faili); **loendur prefiksi-põhine** (`series_key`) → staging-test-seeria (`INVOICE_SERIES_PREFIX=XL-TEST`) ja päris-seeria (`XL`) SÕLTUMATUD → cutover'il päris algab 00001, 0 duplikaati (strateegia A, staging DB = prod). Arve-kirja pealkiri/failinimi nüüd = seeria-nr (ühtib kreeditarvega). Sünteetiline test **23/23 roheline** (XL-TEST algab 00001 + prefiksi-sõltumatus XL-PROOF + 4 kreeditarve-juhtu PDF+kiri; tabelid koristatud tühjaks) + smoke **24/24**. OOTEL: Tarmo päris testtellimus (storefront Montonio sandbox → admin osaline tagastus; järgmine tellimus saab XL-TEST-2026-00001) + cutover: prefiks `XL-TEST`→`XL` + lipp + staging-test-read eemaldus (runbook) |
| A4 | **Juriidilised lehed** (müügitingimused, privaatsus, tagastus, kontakt) — Tarmo loeb + kinnitab sisu | Tarmo | ⏳ ootel — sisu-ülevaatus |
| A5 | **Prod väljuva SMTP relay** (D1) — e-post prodis (disabled→false, allowlist tühi, relay mailcow kaudu) | Claude Code (k33g env, loal) + Tarmo (SMTP) | ⏳ ootel |
| A6 | **Sitemap facet-cap (SEO)** — Meili `maxValuesPerFacet=500` trunkeeris sitemapi `taxonomy.ancestors` facet'i alfabeetiliselt → 1471 mitte-tühja kategooriat (v4-kodu/köök/sport/tööriistad) puudus sitemapist (otsimootorid ei leia). Noindex-värav EI mõjutatud (per-handle `totalHits`, mitte globaalne facet). | Claude Code | ✅ **SULETUD 2026-12-17** — cap 5000 + cap-detektor fail-open (v4 ff191f30 / main 87e8a31d), reindeks → facet 500→**1971**, sitemap 500→**1971** kat (44130 `<loc>`), 20/20 sitemapi-kat INDEX (0 vastuolu), **smoke 24/24 roheline** (S24 = facet-cap regressioon-värav) |

**Reegel:** uo28 prod-külmutuse avamine ja iga uo28 write = **AINULT Tarmo luba samast vestlusest** (HARD RULE #12). k33g env-muudatused (A2/A5) = Claude Code võib teha, logib sessioonilogisse + Telegram (saladuse-väärtust ei logi, ainult sha12/boolean).

> Koodi-blokeerijate seis: **0 CRITICAL** — kõik teadaolevad koodi-blokeerijad suletud.
