# Mitu riiki + ladu — plaan & hardcode-audit (2026-12-31)

> **Staatus: PLAAN + AUDIT. Midagi EI ole ehitatud** (Tarmo: "Ära ehita veel").
> Severity: ainult **CRITICAL/BLOKEERIJA** ja **VAJA ÄRA TEHA** (HARD RULE #2).
> Iga väide märgitud **[tõendatud]** (koodist/DB-st loetud) või **[kontrollimata]** (oletus) — HARD RULE #16.

---

## A. Lao-plaan (multi-riik-sobiv)

### A1. Põhimudel (Tarmo otsus augustis + täna)
- **.ee on master.** Hiljem .es/.fi/.lv/.lt/.se + xlmarketcanarias.es sama baasi peal.
- **Ladu on SAIDI/RIIGI küljes, mitte globaalne.** Üks ladu VÕIB teenindada mitut saiti.
- Praegu: **ainus oma ladu = Pärnu mnt 211, Tallinn** (EE). Kanaarid = oma kohalik ladu (tulevik).

### A2. Mis on JUBA olemas (õige hook multi-riigi jaoks) — [tõendatud]
| Komponent | Fail | Staatus |
|---|---|---|
| Tarnija SSoT (`fulfillment_model`, `default_location`, `shipping_model`) | `config/suppliers.yaml` | ✅ Olemas — uus tarnija = uus blokk, 0 koodi |
| Lao-asukoht tarnija küljes | `backend/src/lib/supplier-info.ts:27,138,160` `default_location` | ✅ Loeb configist/DB-st — see ON "ladu saidi/riigi küljes" õige hook |
| Fulfillment-mudeli põhine tarne | `backend/src/api/store/xl-shipping-options/route.ts` | ✅ Filtreerib ostukorvi tarnija-mudelite järgi, 0 hardcode riiki/tsooni |
| Kuller-config | `config/couriers.yaml` → `couriers.ts` | ✅ "uus kuller = uus YAML, 0 koodi" (HARD RULE #14) |
| Laoseisu-tasemed | `scripts/backfill-inventory-levels.sh` (`deriveStockedQty`) | ✅ Olemas |
| Tarnija-tellimuse järjekord (moodul 1) | migration 025 + `xl-supplier-order/route.ts` | ✅ Per-(order, supplier) "kas tellitud" — tarnija-agnostiline |

**Järeldus:** lao-arhitektuuri ALUS on multi-riigi-valmis. Ladu = `default_location` (StockLocation) tarnija/saidi küljes. Puudu on AINULT: (a) GEKO-tüüpi MOQ-koondtellimuse loogika, (b) "laos vs tellimisel" per-toode otsus GEKO-sarnastele (mitte-dropship) tarnijatele.

### A3. "Laos vs tellimisel" — mitte-dropship tarnija (GEKO jt)
Reegel (Tarmo): mitte-dropship tarnija kaup →
- **Eesti laos olemas (stock > 0)** → müük laost, kiire tarne (oma lao tarne-aeg).
- **Laos pole (stock = 0)** → müük "tellimisel" — **sama 3–15 p tarneaeg nagu VEVOR dropship** (kõik tarnijad, kui Eesti laos pole). **Tsüklipõhist tarneaja arvutust EI ehita** (Tarmo täpsustus 2026-12-31).

See on juba `fulfillment_model: mixed` muster — `deriveStockedQty` otsustab laoseisu. Tarne-aeg kliendile = olemasolev `delivery.ts` 3–15 p (hiljem profiilist, §C V5). [tõendatud: `storefront/lib/delivery.ts` on hardcoded 499c + 3–15 päeva]

---

## B. GEKO / MOQ koondtellimuse mehhanism (ettepanek — EI ehita veel)

### B1. Uued `suppliers.yaml` väljad (per-tarnija, 0 koodi uuele tarnijale)
```yaml
geko:
  active: true
  fulfillment_model: mixed        # laos → stock, laos pole → tellimisel
  default_location: tallinn-parnu-211
  shipping_model: per_batch       # koondtellimus
  # UUED väljad koondtellimuse jaoks:
  moq_eur: 1000                   # min tellimuse väärtus enne kui tarnijale tellida saab (GEKO=1000)
  order_days: [1, 3]              # PLACEHOLDER — millal koondtellimus tarnijale esitada (XL Admin vaade); kuni GEKO vastab
  supplier_lead_days: 7           # PLACEHOLDER — info XL Admin vaates; kuni GEKO vastab
```
> **Kliendi tarne-aeg (tellimisel toode) = fikseeritud 3–15 p nagu VEVOR** (Tarmo 2026-12-31). **Tsüklipõhist arvutust EI ehita.** `order_days`/`supplier_lead_days` = ainult XL Admin koondtellimuse-vaate info (millal tellida), MITTE kliendi tarneaja sisend. [kontrollimata — GEKO tegelikud väärtused tulevad hiljem; placeholder ei blokeeri]

### B2. XL Admin "Koondtellimusse ootel" vaade (ettepanek)
Ehitada **moodul 1 (`xl_supplier_order`) peale**, tarnija-kaupa grupeeritud:

```
┌─ Koondtellimusse ootel: GEKO ──────────────────────────┐
│ Kogunenud: 847 € / 1000 € MOQ    [███████░░] 85%        │
│ Järgmine tellimispäev: esmaspäev 5. jaan (4 p pärast)   │
│ Ootel tellimusi: 12  ·  Vanim: 3 p                      │
│                                                         │
│ ⚠ MOQ EI täis → tarne-aeg kliendile pikeneb iga päev    │
│                                                         │
│ [Telli GEKO-le kohe]  (alla MOQ = kinnitus-dialoog)     │
└─────────────────────────────────────────────────────────┘
```
- **Grupeering tarnija-kaupa** (mitte tootekaupa) — HARD RULE #6 (klaster, mitte 847 üksikrida).
- **Progress MOQ vastu** + järgmine tellimispäev + vanim ootel-tellimus (SLA-risk).
- **"Telli kohe"** nupp (alla MOQ → kinnitus: "GEKO MOQ 1000€ täitmata, kas tellid 847€ eest?").
- **Automaatika (HARD RULE #6):** kui MOQ täis JA tellimispäev käes → Telegram "GEKO koondtellimus valmis (1240€, 15 tellimust)". Inimene = turvavõrk.
- Andmeallikas: makstud tellimused, kus on GEKO-read JA `fulfillment_model` otsustas "tellimisel" (stock=0 ostuhetkel) JA pole veel `xl_supplier_order` rida. Sama DUP-loogika mis moodul 1.

### B3. Mis moodul 1-st puudu (et B2 töötaks)
- Moodul 1 (`xl_supplier_order`) on **per-order märge** "kas tellitud". Puudub: **agregeerimine MOQ vastu** + **tellimispäeva arvutus** + **ootel-väärtuse summeerimine**. B2 on moodul 1 laiendus, mitte uus süsteem.

---

## C. Riigipõhine hardcode-audit ("riigipõhine = config, mitte kood")

> Kaks config-kihti on JUBA olemas ja TÖÖTAVAD: `config/locales/*.json` (KM/valuuta/vorming — `es.json` test-profiil 21% KM tõestab mehhanismi) ja `config/pricing-rules.yaml`. Probleem = **osa koodi EI loe neid veel**, + **KM on praegu KEELE (et/en) küljes, mitte RIIGI küljes** — see konflikteerib multi-riigiga.

### 🔴 CRITICAL / BLOKEERIJA (blokeerib .es/.fi/.se käivituse)

| # | Koht | Probleem | Fail [tõendatud] |
|---|---|---|---|
| C1 | **Riigi/saidi profiili TELG puudub** | KM+valuuta on `locale` küljes (et JA en = 24% EE). Riik ≠ keel. Enne iga uut riiki vaja `site → {country, vatRate, currency, region_id, paymentProvider, companyIdentity, legalKey}` kaarti | `locales.generated.ts` (vat locale-põhine) |
| C2 | **Makse = ainult Montonio** (Balti-only) | `medusa-config` registreerib AINULT Montonio mooduli. Refund-voog (`xl-return-refund`, `xl-refund-resolve`, `refund-reconcile.ts`, `montonio_refund` tabel) on Montonio-spetsiifiline. Hispaania vajab Redsys/Stripe → nõuab provider-abstraktsiooni | `backend/medusa-config.*:191-207`; `xl-return-refund/route.ts:133-210` |
| C3 | **Valuuta `'eur'` SQL-literaalid** | Hinnapäringud pinnitud EUR-i → **SE (SEK) katki**. EE/ES/FI/LV/LT euro OK | `xl-order-enrich:64`, `xl-product-lookup:108`, `xl-outlet-listing:347`, `bulk-price/undo:73`, `map-meili-hit:63` |
| C4 | **Üks `NEXT_PUBLIC_REGION_ID`** kogu storefrontis | Üks region per deploy → multi-riik vajab region-valikut saidi/riigi järgi | `medusa.ts:6,164,181,203,285`, `medusa-proxy.ts`, `sitemap.ts:16`, `api/cart/route.ts:16` |
| C5 | **Ettevõtte identiteet pinnitud "et"-le** | `getCompanyInfo` loeb CMS `global/et`; `COMPANY_FALLBACK` (Roland Kaubandus, EE100217007, Pärnu mnt 211) + DUBLEERITUD 2× `email.ts:500-503` ja `email.ts:676-680`. Kanaarid = eri juriidiline isik → ei esinda | `company-info.ts:22-26,32`; `email.ts:500-503,676-680` |

### 🟡 VAJA ÄRA TEHA (riigipõhine, aga ei blokeeri 1. käivitust / EUR-riiki)

| # | Koht | Probleem | Fail [tõendatud] |
|---|---|---|---|
| V1 | KM hardcoded koodis | `cost-estimate.ts:25` `SELL_VAT_RATE=0.24` (+ markup-tiers dubleeritud yaml-ist, bundle-piiri tõttu); `credit-note-totals.ts:36` `||24`; `invoice-totals.ts:38`, `xl-report.ts:154` fallback `24` | ülal |
| V2 | KM-sisene hinna eeldus (`is_tax_inclusive=true`) | Kogu arve/hinna-matemaatika eeldab KM-sees. Medusa region-seade (config), AGA kood eeldab läbivalt → KM-väline riik lõhuks | `invoice-totals.ts:6-7` |
| V3 | VAT-ID validatsioon EE-spetsiifiline | `b2b-validate.ts` `fallbackCountry="EE"`, `isEstonianVatFormat`, `ariregister.rik.ee`; checkout default `country_code:"ee"` (`tellimus/page.tsx:82`). VIES (EL-ülene) on geneeriline ✓ | `b2b-validate.ts:22,49,66-74`; `tellimus/page.tsx:82,167,203` |
| V4 | SEO structured data EE-hardcode | `applicableCountry:"EE"`, `addressCountry:"EE"`, `shippingRate:"4.99"`, `merchantReturnDays:14` | `JsonLdProduct.tsx:134,149` |
| V5 | Tarne hardcode (keel ET-tingimusel) | `SHIPPING_FEE_CENTS=499`, `DELIVERY_DAYS 3–15`, `deliveryLeadTimeLabel` `locale==="et"` | `storefront/lib/delivery.ts` |
| V6 | Juriidiline SISU per-KEEL, mitte per-RIIK | `legal-terms*.json`, email taganemis-tekst, arve "KMS §37", raamatupidaja-eksport "KMKR". Ettevõtte-väljad ON mallitud `{{company_name}}` ✓, aga **õiguse-sisu** (Eesti VÕS, tarbijakaitse, vaidluskomisjon, 14 p, Montonio pangad) on Eesti-spetsiifiline. Hispaania jaoks kogu sisu vale | `legal-terms.json`, `email.ts:269-386`, `invoice-view.ts:104`, `xl-accountant-export.ts:62,122` |
| V7 | UI-stringide ternaarid `locale==='et'/'en'` | **330 inline ternaari** (baas 382, ~14% vähem). Profiilides pole veel UI-string/message-kihti → es lisamine nõuab koodi. Tihedaim: tellimus(67), ostukorv(28), VevorFooter(18), SearchFilters(16), account(16), register(15) | locale-audit (agent 2) |
| V8 | Domeen `xlmarket.ee` fallback | `medusa-config:201,207` storeUrl/backendUrl default; JsonLd URL. Env-ülekirjutatav aga EE default | `medusa-config.*:201,207` |
| V9 | Ajavöönd + sisu-24% | `Europe/Tallinn` hardcoded (`xl-report-export.ts`, `xl-accountant-export.ts`); "24%" seemne-sisus `verticals.yaml:148,288,428` | ülal |

### ✅ JUBA ÕIGE (config/profiil-põhine, multi-riik-valmis)
- KM/valuuta/vorming profiilist: `outlet-pricing.ts` (`localeProfile().vat.rate`), `locale-profile.ts` (number/decimalMark), `invoice-view.ts` (KM-määr parameetrina) — [tõendatud]
- KM-määr tuletatud **tegelikust tellimusest** (tax/net), mitte literaalist: `invoice-totals.ts:36`, `xl-report.ts:153` — [tõendatud]
- Kuller/fulfillment/tarnija = YAML-config, 0 koodi uuele — [tõendatud]
- Pöördmaks per-tarnija configist (`suppliers.yaml reverse_charge`) + `vat.reverseChargeEnabled` — [tõendatud]
- Ettevõtte-info üks SSoT (`getCompanyInfo`, DB + fallback) — disain õige, ainult "et"-pinnitus + 2 email-duplikaati vajavad parandust (C5)

---

## D. Mida KOHE parandada vs hiljem (soovitus)

**Enne ÜHTEGI uut riiki (CRITICAL):**
1. **C1 — riigi/saidi profiili telg.** Kõige alus. KM+valuuta+region+payment+company+legal RIIGI küljes, mitte keele. Ilma selleta kõik muu on lapp.
2. **C5 — company identity de-duplikeeri** (`email.ts` 2 koopiat → `getCompanyInfo`) + parameetriseeri riigi järgi. Väike töö, suur võit.

**Esimese EUR-riigi käivitusega (ES/FI/LV/LT — euro, nii et C3 ei blokeeri):**
3. C2 (makse-provider abstraktsioon) — ES vajab mitte-Montonio.
4. V6 (juriidiline sisu per-riik CMS) — ES tarbijaõigus ≠ Eesti.
5. V3 (VAT-ID + checkout country default).

**SE (SEK) käivitusega:** C3 + C4 (valuuta/region) — enne seda ei saa Rootsit.

**Pidev taustatöö (VAJA ÄRA TEHA, ei blokeeri):** V7 (330 ternaari → message-kiht), V1/V9 fallback-literaalid, V5 tarne configi.

---

## E. Lahtised küsimused Tarmole (vajavad kinnitust — [kontrollimata])
1. GEKO tegelik MOQ (1000€ netos või brutos?), tarne-aeg GEKO→meie ladu, tellimispäevad.
2. Kas KM jääb KEELE külge (et/en=24%) VÕI liigub RIIGI külge nüüd (C1)? See otsus määrab kogu profiili-telje.
3. Makse Hispaanias — Redsys, Stripe, vm? (C2 abstraktsiooni kuju).
4. Kanaaride ladu — millal, kas oma juriidiline isik (C5 mõjutab)?

---

## F. Kiht 2 — lao/inventory töövoog (oma ladu, Pärnu mnt 211)

> Ettepanek, EI ehita. "Kiht 2" = füüsilise lao haldus (oma kaup), eristatuna dropshipist (VEVOR, Kiht 1). Suur osa Medusa-primitiive on olemas (reservation, StockLocation, fulfillment) — [tõendatud Medusa v2]; XL-pool (vastuvõtt, COGS, pakkimine, CSV) vaja ehitada.

### F1. Ostutellimus → vastuvõtt (PO → receiving)
- **PO:** tarnijale tellimus (GEKO koondtellimus §B2 VÕI tavaost). Rida = SKU + kogus + oodatav soetushind.
- **Vastuvõtt:** kaup saabub → kinnita **tegelik kogus + tegelik soetushind** (võib PO-st erineda). Loob inventory IN-liikumise, `location=tallinn-parnu-211`.
- **FIFO vs kaalutud keskmine — SOOVITUS: kaalutud keskmine.**
  - Kaalutud keskmine = `(vana jääkväärtus + uus ost) / (vana kogus + uus kogus)`, üks soetushind per SKU. Lihtne, Eesti VKE-praktika, piisav COGS-iks, ei plahvata partii-SKU-sid.
  - FIFO = partii-täpne (lot tracking), vajalik ainult aeguval kaubal (toit/ravim) — **meil pole** → FIFO üle-inseneeritud.
  - [kontrollimata — äriotsus Tarmole; mõjutab F7 COGS-i]

### F2. Reserveerimine / oversell-kaitse / tühistus+tagastus
- **Reserveerimine:** Medusa `reserved_quantity` — ostukorv reserveerib, makse kinnitab, väljasaatmine vähendab `stocked`. [tõendatud Medusa]
- **Oversell-kaitse:** `stock_safety_buffer` (praegu env `STOCK_SAFETY_BUFFER=0` = "müü kõik") + kassa 409-värav juba olemas. [tõendatud — [[stock-puhver-n0-viimased-tukid]]]
- **Tühistus/tagastus → kogus tagasi lattu** (IN-liikumine, `reason=cancel/return`). Seostub RMA disposition-järjekorraga (migration 022). [tõendatud — 022 olemas]

### F3. Käsitsi korrigeerimine (inventuur, kadu, praak)
- +/− kogus käsitsi → **iga korrigeerimine logitud** (kes, millal, põhjus, vana→uus) + **undo** (HARD RULE #6: nähtavus + tagasipööratavus asendab eel-kinnituse). XL Admin ladu-vaates.

### F4. CSV-import olemasoleva laokauba jaoks
- Pärnu mnt 211 füüsiline algseis → CSV (`SKU, kogus, soetushind`) → bulk IN-liikumine, `location=tallinn-parnu-211`. Ühekordne algseis; hiljem inventuuri-sync sama teed.

### F5. Segaostukorv (VEVOR kuller + oma ladu = 2 saadetist)
- Osaliselt olemas: `fulfillment-config.ts` "osa eraldi pakis" teade. [tõendatud]
- **Checkout:** 2 saadetist → 2 tarnehinda (VEVOR dropship-kuller + oma lao tarne). **Kuva jaotus:** "Saadetis 1 (oma ladu): X€ · Saadetis 2 (VEVOR): Y€", kokku summa. Mitte peita, et 2 pakki tuleb.

### F6. Pakkimisnimekiri + "Välja saadetud" + jälgimiskood
- Oma lao tellimus → **pakkimisnimekiri (pick list)** XL Adminis.
- Pakitud → nupp **"Välja saadetud"** → sisesta **jälgimiskood** → `order.fulfillment_created` → `order-shipped.ts` saadab kliendile (hook juba olemas). [tõendatud — order-shipped.ts aktiivne]
- Jälgimiskood kliendile e-kirjas + XL Adminis nähtav.

### F7. COGS + lao jääkväärtus kuuaruandes
- **COGS** = väljastatud kauba tegelik soetushind (kaalutud keskmine väljastushetkel).
- **Kuuaruanne** (`xl-report`): käive + COGS + brutomarginaal + **lao jääkväärtus kuu lõpus** (`stocked_qty × kaalutud keskmine soetushind`).
- Toidab raamatupidamist (§G). [praegu `xl-report` käibe-põhine, COGS/jääkväärtus vaja lisada — tõendatud agent-auditist]

---

## G. Raamatupidamine — oma moodul vs API vs hübriid

> **Võtmekontekst (Tarmo): Roland Kaubandus OÜ = KOGU firma, mitte ainult pood.** Pood on üks müügikanal; firmal on palk, üür, muud ostud, aastaaruanne. → raamatupidamine EI tohi elada poe-moodulis.

| Variant | Hinnang |
|---|---|
| **1. Oma täis-raamatupidamise moodul XL-is** | ❌ EI. RPS (raamatupidamise seadus) nõuab pearaamatut, bilanssi, aastaaruannet, audit-jälge. Oma ehitus = tohutu + riskantne + **dubleerib firma olemasoleva raamatupidamise**. Pood ≠ firma. |
| **2. Täis-sync raamatupidamis-tarkvara API-sse** (Merit Aktiva / SmartAccounts — mõlemal REST API; e-arveldaja/RIK = tasuta aga piiratud API) | 🟡 Õige SUUND, aga mitte "täis" — pood annab algandmed, tõe-allikas firma tasandil tarkvaras. |
| **3. Hübriid** | ✅ SOOVITUS. Pood peab oma müügi/lao/COGS-arvestust (kuuaruanne §F7) JA **ekspordib** raamatupidamis-tarkvarasse. |

**Soovitus: HÜBRIID, API-sync valmidus. Oma pearaamatut EI ehita.**
- **Juba olemas (hübriidi algus):** `xl-accountant-export.ts` (osturaamat/müügiraamat CSV, KMKR, pöördmaks). [tõendatud]
- **Lühike:** CSV / e-arve eksport (olemas) → raamatupidaja impordib.
- **Kesk:** otse-API Merit/SmartAccounts (müügiarve + ostuarve + lao-liikumine push).
- **RPS-nõuded** (arve järjekorranumber muutmatu, 7 a säilitus, KMD-andmed) tulevad raamatupidamis-tarkvarast — pood annab ainult algandmed.
- **Multi-riik:** iga riik oma raamatupidamine (Kanaarid = Hispaania tarkvara/eksport) → seob **§C C1 profiili-teljega** (company identity + legal + accounting per riik).

---

## H. Tarmo otsused (2026-12-31) — jõustunud, täiendab §C/§D/§E

1. **KM liigub keelelt RIIGILE nüüd.** Profiili telg (C1) = ehituse alus.
2. **Ehitusse KOHE** (deterministlik, smoke'iga): **C1** (riigi/saidi profiil) · **C3** ('eur' literaalid → profiilist) · **C4** (region profiilist) · **C5** (company identity de-dup) · **KM-hardcode** (`cost-estimate.ts`) · **`delivery.ts`** profiilist · **`applicableCountry`** profiilist · **`Europe/Tallinn`** profiilist · **330 UI-ternaari** (= HARD RULE #14 rikkumine → message-kiht, smoke'iga).
3. **C2 (makse-abstraktsioon) + SEK = EDASI** — alles kui vastav riik avaneb JA provider teada (ei arva ette).
4. **GEKO:** `moq_eur: 1000` · **esimene tellimus ettemaks** · **vedu kinnitatakse pärast pakkimist** · `order_days`/`supplier_lead_days` = **placeholder kuni GEKO vastab** (ei blokeeri ehitust). **Tellimisel-kauba kliendi tarne-aeg = fikseeritud 3–15 p nagu VEVOR; tsüklipõhist arvutust EI ehita.** Säilib: tarnijapõhine `moq_eur` + XL Admin koondtellimuse-vaade + Telegram kui MOQ täis.
5. **Juriidiline isik = riigi/saidi profiili väli** (C1). Mõnes riigis kohalik firma (nt Kanaarid), lähiriigid võivad jääda Roland Kaubanduse alla. **Praegu ainult VÄLI profiilis — sisu täidetakse uue saidi tegemisel.**

---

## I. Ehitusjärjekord + mahuhinnang

> Üks järjekord, Tarmo määratud loogika: **profiili-telg → ladu → feed-raamistik.** Mahuhinnang = ligikaudsed inseneri-päevad, **[kontrollimata]** (täpsustub detailplaanil). S≈1-2p · M≈3-5p · L≈6-10p · XL≈10p+.

| Järk | Töö | Sõltub | Maht |
|---|---|---|---|
| **1a** | **Profiili telg** (`site → {country, vat, currency, region_id, company, legal, timezone}`) — laienda olemasolevat `locales/*.json` arhitektuuri RIIGI-teljega | — | **M** |
| **1b** | C3/C4/C5/KM-hardcode/`delivery.ts`/`applicableCountry`/`Europe/Tallinn` → loevad profiilist + de-dup company (3→1) | 1a | **M** |
| **1c** | 330 UI-ternaari → message/dictionary-kiht (`messages/*.json`), es-testprofiil roheline (HARD #14 tõestus) + full smoke | 1a | **M–L** (mehaaniline aga lai) |
| **2a** | Kiht 2 ladu: PO→vastuvõtt, kaalutud keskmine, reserveerimine/oversell, käsitsi korrigeerimine+undo, CSV-import | 1a (lao-asukoht profiilil) | **L–XL** |
| **2b** | Segaostukorv (2 saadetist checkout+kuva), pakkimisnimekiri + "Välja saadetud" + jälgimiskood | 2a | **M–L** |
| **2c** | COGS + lao jääkväärtus kuuaruandes; accountant-export laiendus | 2a | **M** |
| **2d** | GEKO MOQ koondtellimus (§B) + XL Admin "koondtellimusse ootel" vaade | 2a + moodul 1 (025) | **M** |
| **3** | Feed-raamistik: multi-feed bränd-agnostiline (`deriveBrandSlug` SSoT, mitte VEVOR-hardcode) + "laos vs tellimisel" per-tarnija (GEKO jt), toidab Kiht 2 | 2a | **L** |

**Kogumaht [kontrollimata]: ~L×2 + M×4 + XL×1 ≈ 35–55 inseneri-päeva** kogu skoobile. Järk 1 (profiili-telg + hardcode-fix + ternaarid) on **esimene tarnitav plokk** (~10–15 p), avab kõik ülejäänu ja annab HARD #14 tõestuse.

**Soovitus:** alusta **1a → 1b → 1c** ühe plokina (profiili-telg tervikuna + smoke), enne ladu (2x). Ladu sõltub profiilist (lao-asukoht saidi küljes), nii et järjekord on õige.
