# XL — NOVEMBRIS ALUSTATUD TÖÖDE PÕHJALIK AUDIT (2026-12-14)

> **READ-ONLY audit — midagi ei parandatud.** Kõik seisud TÕENDIGA (live k33g staging, DB `…20261214T010320`), mitte mälust. Severity: AINULT CRITICAL / VAJA ÄRA TEHA (HARD RULE #2). Prod uo28 KONTROLLIMATA kõigis punktides (külmutatud, ei puudutatud).
> Meetod: 4 paralleelset read-only agenti (kataloog/sisu · vanad blokeerijad · server/turva · jõudlus).

## KÕIGE OLULISEM ETTE

- **Server EI OLE aeglane.** Backend-TTFB täna 30–85 ms, box jõude (load 0.14, 52 GB RAM vaba, disk 24%), DB+Meili terved. Tarmo "viimase nädala aeglus" = **(a)** Tarmo testib tõenäoliselt **staging.xlmarket.ee't, mis EI ole Cloudflare taga** (prod on) → ~885 KB JS + pildid lähevad ~3500 km otse Hetznerist Kanaarile ilma edge-cache'ita; **(b)** Dec 2–8 reaalne piigi-aken (deploy-müra, nüüd taastunud).
- **2 CRITICAL turva/GDPR-leidu** (P14 vana token elus, P15 world-readable PII-dumbid) — ei ole "pood katki", aga enne avalikku launchi peab tehtud olema.

---

## KOONDTABEL

| # | Punkt | Algus | Seis | Tõend | Järgmine samm | Launch-blok. |
|---|---|---|---|---|---|---|
| **1** | EN-master | 11-18 | **pooleli** (põhi tehtud, kuvamine ootab otsust) | `title_en_clean` 19986/20050 (99,7%), NULL=**64** (MITTE 479 — öine hook vähendas); EN_MASTER_INDEX **false** → EN-leht kuvab toorest VEVOR-it. 129 skip + 6 minorit dok `en-master-rangefix-olek.md` | 129 edasilükatu base-regen + #2 base-vaste → INDEX=true + reindeks + render-tõestus. Tarmo otsus (A6) | ei |
| **2** | A2 grab-bag §2c | 10-06 | **mehhanism VALMIS; split EI teostatud** | `classify-chain.mjs:238` päris `for(i<3)` Fable-hääletus + 2/3 enamus (mitte kommentaar); cache `grab-verdiktid.json`. A2-split DRY, ootab execute-luba (31 L3) | A2 execute-luba Tarmolt (post-launch OK) | ei |
| **3** | INV-20/26 4 pildita kat | 11-17 | **valmis** | `check-taxonomy-invariants.mjs`: **28 pass / 0 warn / 0 crit**. 4 renaimitut said image_alias → katvus taastatud | — | ei |
| **4** | A4 misfit 103 (38 kõrge) | 11-17 | **38 kõrge TEHTUD; ~65 madalamat tegemata** | `a4-intra-qa-…-migrate.sql` 38 paari, live kinnitatud (prod_01KNXX… → Pudelitungrauad) | ~65 madalam-kindlus (post-launch) | ei |
| **5** | SEO-pikkused | B1 | **pooleli — meta description ÜLE LIMIIDI** | **Kõik 1966 `description_et` >160 tähte** (avg 330, max 481); `page.tsx:84-92` kasutab seda **kärpimata** meta-descriptionina → Google kärbib. `tagline_et` (avg 36) jääb kasutamata. 7 nime >49 tähte → title ~66 | Meta-descriptioniks `tagline_et` VÕI kärbi description_et; title-suffiks pikkadele | ei (VAJA ÄRA TEHA, SEO) |
| **6** | TASK 4 ümardus (metric-et) | 11-24 | **valmis + LIVE + korduv** | Backfill 1816 välja, Opus-audit 100/100 roheline, Playwright 4/4, undo olemas; uus undo 13.12 = hook jookseb korduvalt. Jagatud rnd()-fix en-master-clean.mjs-is | — | ei |
| **7** | Kiht 2 glossary / soojendi-praeahi | 08-24 | **väravad+hook VALMIS (SHADOW); kiht2-backfill DRY** | `test-glossary-gates.mjs` **51 pass / 0 fail**; hook `[6.4]` SHADOW (live_enabled=false). Kiht2-sõnavara DRY (ei kirjutatud). "soojendi/praeahi" = **otsingu-morfoloogia** (ahi 38→95), MITTE glossary; nimelist regr-testi EI ole (väravad rohelised) | Kiht2 execute-otsus; soojendi/praeahi = otsingu-katvus (post-launch) | ei |
| **8** | Semaphore hang (getProduct) | okt | **valmis** | `98807f02` FIX; `lib/medusa.ts` MAX_CONCURRENT=3, releaseSlot() `finally`-s, SEMAPHORE_TIMEOUT 5s + 10s AbortController. Topelt-loenduse leke parandatud | — | ei |
| **9** | Staging DB PK-skeem | okt | **valmis (paranenud)** | **140/171** BASE TABLE PK-ga (vana väide 41/147 ei kehti). 31 puuduvast ~22 = Medusa-natiivsed link-tabelid (PK-ta disaini järgi) + 4 backup-tabelit. Strateegia A = staging-DB **saab** prodiks (ei kopeerita) → skeem on juba jooksev | (valikuline) PK app-tabelitele (vertical_collection*, product_synonym, slug_redirect) | ei |
| **10** | Migrate idempotentsus | okt | **valmis** | `coolify-migrate-import.sh`: DROP SCHEMA + pg_restore = kordus-ohutu. 28 seemne-skripti `ON CONFLICT` | — | ei |
| **11** | 301-ümbersuunamised | okt-nov | **pooleli** | `slug-redirects.generated.json`: **628 kat-redirecti, 0 toote-redirecti**. CURL-test **19/19 vana handle → 301**. LÜNK: A3 kustutas 363 zombie't, neile pole toote-301-e | Regenereeri toote-301-d A3-kustutatutele (SEO 404 vältimiseks) | ei (kat ✓; toote-lünk = vaja ära teha) |
| **12** | Vana inglise kat-puu | okt | **valmis** | Elus `product_category`=**1970, kõik eesti**. Vana inglise puu=15937 **soft-deleted** (peidetud, kahjutu). `taxonomy_node_translation` 2150 en/176 et = EN-master disaini-kiht | (valikuline) arhiveeri 15937 soft-del enne cutoverit | ei |
| **13** | Feed-sync öine cron | okt | **valmis** | Host-crontab `0 3 * * * import-pipeline-cron.sh` AKTIIVNE. Jooksis Dec 13 rc=0 (5528s) JA Dec 14 (03:03). Teadlikult host-cron (vajab API-key+docker exec) | — | ei |
| **14** | Vana Coolify token tühistatud? | 11-07 | **alustamata (EI tühistatud)** | Vana token (sha12 `0163cd16fbd5`) `.env.bak`-is; API test `/teams`+`/version` → **HTTP 200** = ELUS 5+ nädalat pärast swap'i. Uus token sha `07fcc9f24e1b` õige | **Tarmo tühistab Coolify UI-s** (Keys & Tokens); test peab siis andma 401 | **JAH (CRITICAL)** |
| **15** | Saladus-backup õigused + git (GDPR) | — | **pooleli (2 GDPR-leidu)** | `.env*` kõik 600 (OK). **GDPR-1:** `reports/backups/` 3 dumpi **chmod 644** (sh 96 MB + 100 MB täis-DB kliendi-PII). **GDPR-2:** 97 MB dump oli KUNAGI git'is → kraabitud filter-branch'iga, **avalikku repo EI jõudnud**, AGA lokaalne jääk-ref `refs/original/…` hoiab alles | (a) `chmod 600` backups/*.dump (b) lokaalne jääk-ref kustutus + gc | **JAH (CRITICAL — GDPR)** |
| **16** | Mailcow DBPASS/WATCHDOG/SPF/DMARC | — | **suures osas mail-sessioon (skoobist väljas)** | `email-aadressid.md`: SPF sisaldab veel `include:mail.spf.elkdata.ee` (üle vaadata); DMARC `p=none`. WATCHDOG/REDISPASS kohta tõendit pole (eraldi host) | Mail-sessioonis: SPF elkdata eemaldus + DMARC p=quarantine | ei |
| **17** | NDR noreply@→info@ edastus | 10-18 | **valmis** | §5 ✅ TEHTUD 18.10 (O-64); mailcow sieve `:copy "info@xlmarket.ee"`, 2 testi mõlemas postkastis. Kaasleid: sieve redirect oli katki → parandatud | (valikuline) cron NDR-detektor → Telegram | ei |
| **18** | Scaleway restic #13 | 11-07 | **pooleli (ootab Tarmo IAM)** | Taaste-test LÄBIS 07.11 (13 snapshot'i, 5/5 sha). "Access Denied" `locks/*` = append-only võtmel pole `s3:DeleteObject` (teadlik, **mittefataalne**, backup töötab). IAM-õigust ei lisatud | Tarmo: Scaleway IAM `s3:DeleteObject` AINULT `locks/*` prefiksile | ei |
| **19** | Detsembri kulu by_task | — | **valmis (esimene mitte-degrade kuu)** | `spend-2026-12.state.json`: `by_task` sisaldab **classify** ($9.43, 229 kutset) JA **spec** ($0.33, 248) = päris omistus, mitte degrade. Kuu $96.64 | — | ei |
| **20a** | Kuma trend 30p | — | prod MÕÕDETUD; staging-monitorit POLE | Prod admin/health **kogu kuu 19–20 ms püsiv**; avaleht-monitor Nov27 piik 640ms, **Dec2–8 avg 82–1105ms + max 1,9–147s**, Dec9–14 taastunud ~40ms. ping_min püsis ~18ms (üksik-hangud, mitte püsiaeglus) | Lisa Kuma-monitor staging'ule (trend praegu pime) | ei |
| **20b** | Serveri koormus | — | **TERVE** | load 0.14/0.32/0.36; RAM 52 Gi vaba; disk 24%; docker **~22 GB prune'itav** (ei põhjusta aeglust) | (puhtus) `docker image/builder prune` ~22 GB | ei |
| **20c** | Meili | — | **TERVE** | 0.14% CPU/337 MB; 20045 doc, isIndexing=false, kõik väljad olemas | — | ei |
| **20d** | Postgres | — | **TERVE; pg_stat_statements PUUDUB** | 0% CPU/204 MB; 1 active/20 idle/0 idle-in-tx; **cache hit 93,5%**. Aeglaste päringute TOP = KONTROLLIMATA (laiendus pole) | (valik) luba pg_stat_statements (vajab restart'i) | ei |
| **21** | Nädala muudatused | — | **ükski EI lisa blokeerivat fetch'i** | AdminProvider = ainult küpsis (DB-d ei puutu, perf-PARANDUS); Uudiskirja-riba = localStorage, 0 fetch; Kaardinupp = fetch ainult klõpsul (ei N+1); Korvi Meili = fetch ainult korvi avamisel | — (hästi disainitud) | ei |
| **22** | Vastuseajad + CDN | — | MÕÕDETUD (box-sisene, EI Tenerife) | Server-TTFB /et 30–41ms, kat 44–70ms, toode 36–61ms. Avaleht ISR `x-nextjs-cache:HIT`. Esma-JS ~885 KB/17 chunki. **Prod CF taga; staging.xlmarket.ee = OTSE Hetzner, CF-ta** | **Suurim hoob:** pane staging CF taha VÕI testi prodi vastu; kaalu first-load JS + PostHog vähendamist | ei |

---

## TÕENÄOLINE JUURPÕHJUS AEGLUSELE (pingereas)

1. **Staging'ul PUUDUB Cloudflare, prodil on** (kinnitatud: staging→Hetzner-IP otse, prod→cf-ray). Kui Tarmo testib Tenerifelt **staging't**, iga vara (~885 KB JS + pildid + HTML) läbib ~3500 km ilma edge-cache'ita. Struktuurne. **Kui "läks nädalaga aeglasemaks" = Tarmo kolis prodi-testimiselt staging'ule → ongi see.**
2. **Dec 2–8 reaalne piigi-aken** (avg kuni 1105 ms, max 147 s), AGA min püsis ~18 ms = üksik-hangud, mitte püsiaeglus. Klapib tiheda deploy-nädalaga (Coolify recreate konteinerid). **Dec 9–14 taastunud ~40 ms.** Admin-monitor terve kogu aeg.
3. **Raske kliendi-JS igal lehel:** ~885 KB + PostHog session-recording (rrweb) igal külastajal — vahemaa võimendab.
4. **Backend tõestatult kiire kogu perioodi** — pudelikael EI ole serveris.

---

## KOKKUVÕTE — ÜHE PLAANI JAOKS

**GO-LIVE blokeerijad (CRITICAL, enne avalikku launchi):**
- **P14** — Tarmo tühistab vana Coolify tokeni (elus mandaat, 5+ nädalat).
- **P15** — `chmod 600` world-readable PII-dumpidele + lokaalse git jääk-ref'i puhastus (GDPR).

**VAJA ÄRA TEHA (kvaliteet, mitte pood-katki):**
- **P5** SEO meta-description (1966 kat üle limiidi) · **P11** toote-301-d A3-zombidele · **P22/staging-CF** jõudlus-tunnetus.

**Tarmo otsused (post-launch OK):** P1 EN-master (A6), P2 A2-split, P4 ~65 misfit, P7 kiht2, P16 mail-hügieen, P18 restic IAM, P20d pg_stat_statements.

**Valmis:** P3, P6, P8, P9, P10, P12, P13, P17, P19, P20b/c, P21.

**Ükski punkt ei ole "pood katki / raha kaob / data corruption".** Server on terve; jõudlus-tunnetus = CDN + vahemaa, mitte backend.
