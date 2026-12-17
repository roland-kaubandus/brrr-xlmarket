# XLmarket — Cutover-ettevalmistuse kontroll-nimekiri, seis 2026-12-17

> Ettevalmistuse checklist Tarmole. **Strateegia A (KINNITATUD):** k33g STAGING promoveeritakse prod'iks **domeeni-swapiga** (`staging.xlmarket.ee` → `xlmarket.ee`), MITTE andmemigratsioon. uo28 PROD (coming-soon, külmutatud) → 30p backup. `.eu` → `.ee` 301-redirect.
>
> ⚠️ See on **ettevalmistuse checklist** (mis peab enne cutoverit TÕENE/kontrollitud olema), MITTE samm-sammuline minute-by-minute runbook. Runbook kirjutatakse vahetult enne cutoverit, värskena (väldib vananemist).
>
> Topoloogia: uo28 (PROD, külmutatud) ja k33g (STAGING) on **samal Hetzner-boxil** (65.21.126.235, sama docker-daemon). A = domeen osutab teisele juba-jooksvale stackile samas riistvaras → madalaim risk.

## 0. EELTINGIMUS — koodi pool valmis
- [x] Koodi/andmete valmidus — vt `reports/launch-valmidus-2026-12-17.md`. CRITICAL koodi-blokeerijaid pole.
- [ ] 55 WEAK spec↔dims üle vaadatud või teadlikult signaali jäetud.
- [ ] Klassifikaatori shadow-ledger üle vaadatud (auto-create üleminek: lubada enne launchi või jätta shadow'sse).

## 1. DNS + sertifikaat (CUTOVER-BLOKEERIJA — Tarmo + DNS-halduri töö)
- [ ] **Wildcard DNS** `*.xlmarket.ee → 65.21.126.235` (ja apex `xlmarket.ee`). Ilma selleta A ei saa LE-serti ega domeeni-swappi.
- [ ] **Let's Encrypt cert** k33g-stackile `xlmarket.ee` jaoks (asendab self-signed). Coolify oskab ise, kui DNS osutab boxile.
- [ ] `.eu` → `.ee` **301-redirect** konfigureeritud (püsi-redirect, mitte teine storefront-Host). `.eu` pole praegu marsruuditud.
- [ ] TTL langetatud **enne** cutoverit (kiire tagasipööramine, nt 300s), tõstetud peale stabiliseerumist.

## 2. Taristu-valmidus (k33g prod-tasemel)
- [x] k33g prod-tasemel riistvara (12c/62GB), config identne prod'iga.
- [x] Offsite db-k33g backup + test-restore puhas.
- [ ] **Uptime-Kuma: `xlmarket.ee` monitor** lisatud (praegu ainult xlrent.eu subdomeenid). — pisiauk mälust.
- [ ] (Valikuline) k33g Meili eraldi snapshot kiiremaks taasteks (muidu taastub reindeksiga pg'st).
- [ ] Coolify env: storefront `NEXT_PUBLIC_*` / CORS / `STORE_CORS`/`ADMIN_CORS`/`AUTH_CORS` sisaldavad `https://xlmarket.ee` (HARD RULE #12: k33g env muudatus → sessioonilogi + Telegram).

## 3. E-post (prod-režiim)
- [ ] `EMAIL_DISABLED=true` → **false** ja allowlist **tühjaks** (praegu staging-kaitse: disabled + allowlist=tarmo@naissaar.eu). SSoT = `emailGate`.
- [ ] Väljuva SMTP relay vahetus prodis (D1, mälust lahtine) — kinnitada mailcow `mail.xlrent.eu` kaudu.
- [ ] SPF/DKIM/DMARC `xlmarket.ee` jaoks kehtivad (NDR-nähtavus).

## 4. Cutover-samm (A — domeeni-swap, HARD RULE #9: deploy ≠ DB-write korraga)
- [ ] uo28 PROD külmutatud + **viimane DB-dump** varuks (30p backup).
- [ ] k33g Coolify: lisa domeen `xlmarket.ee` (eemalda/jäta `staging.` vastavalt plaanile) → LE cert → redeploy.
- [ ] Eemalda/suuna uo28 coming-soon domeenilt `xlmarket.ee` (väldi konflikti samal proxyl).
- [ ] stack-lock: cutover-redeploy ajal EI tohi öine import jooksta (embargo + lock).

## 5. Post-cutover verifitseerimine (HARD RULE #13)
- [ ] **Smoke 23/23** prod-domeeni (`https://xlmarket.ee`) vastu (`playwright.staging-smoke.config.ts`, QA_SMOKE_URL vahetatud).
- [ ] PDP (5 toodet): hind (KM sees), specs, EN-master pealkiri+kirjeldus, ET-tõlge, 0 €NaN, 0 keele-leke.
- [ ] Otsing + facetid + liitsõna; kategooria-nav (L1/L2/L3); korv + kassa (Montonio); uudiskirja opt-in.
- [ ] 301 `.eu → .ee` töötab; cert kehtiv; admin login.
- [ ] Öine pipeline esimene prod-jooks: STATUS=OK + Telegram digest.

## 6. Rollback
- [ ] DNS tagasi uo28-le (madal TTL) VÕI k33g domeen eemalda → uo28 coming-soon tagasi.
- [ ] uo28 30p backup puutumata kuni prod stabiilne.
- [ ] Undo-ledgerid (EN-master, spec-dim, klassifikaator) olemas iga automaat-kirjutuse jaoks.

## Avatud blokeerijad (kokkuvõte — vt täis-tabel `reports/launch-valmidus-2026-12-17.md`)
| # | Punkt | Omanik |
|---|---|---|
| A1 | Wildcard DNS + LE cert `xlmarket.ee` + `.eu→.ee` 301 | Tarmo / DNS-haldur (juhend `reports/dns-wildcard-le-juhend-2026-12-17.md`) |
| A2 | Montonio PROD-võtmed | Tarmo + Claude Code (k33g env, loal) |
| A3 | Raamatupidaja: INVOICE_SERIES_ENABLED prod + testtellimus | Tarmo + raamatupidaja |
| A4 | Juriidilised lehed (Tarmo loeb+kinnitab) | Tarmo |
| A5 | E-post prod-režiim (disabled→false, allowlist tühi, SMTP relay D1) | Claude Code (k33g, Tarmo loal) + Tarmo |
| A6 | Uptime-Kuma xlmarket.ee monitor | Claude Code / Tarmo |
| A7 | uo28 külmutuse avamine / domeeni-eemaldus | **AINULT Tarmo luba** (HARD RULE #12) |
