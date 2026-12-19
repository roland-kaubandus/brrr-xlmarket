# Operatsioonide valmiduse audit (2026-12-19)

> Tarmo tellimus: "pisiasjad, mis pole pisiasjad" — tuhanded tellimused + laienemine paljudesse riikidesse.
> **AINULT RAPORT, ei ehitatud midagi.** Iga protsess: mis süsteemis / käsitsi / puudub + soovitus.
> Risk hinnatud mastaabis (tuhanded tellimused/kuus + mitu riiki). Allikas: tegelik koodi-skänn repos.

---

## 🔑 LAUNCH-PRIORITEET (kokkuvõte Tarmole)

**LAUNCH-BLOKEERIJAD (ilma ei saa EE-only käivitada):**
1. **1a — Tarnija-integratsioon PUUDUB täielikult** — iga tasutud tellimus tuleb tarnija-portaalis KÄSITSI sisestada. Suurim juurauk; otsene HARD RULE #6 rikkumine. **Lahendus TARNIJA-AGNOSTILINE (Tarmo parandus, HARD RULE #5):** üks tellimuste-edastus-mootor + tarnija-adapterid (API/EDI/CSV/e-post), seadistus `suppliers.yaml`-is; segaostukorb → auto-jaga tarnija kaupa. Eeldab identiteedi-üldistust `vevor_sku`→`supplier_sku`/`source` (vt `reports/vevor-hardcode-audit-2026-12-19.md`). Ehitus algab alles kui tarnija-küsimustik (`reports/tarnija-kusimustik-2026-12-19.md`) tagasi.
2. **1d — Laoseisu-sünk on ~4h viitega binaarne lipp** → mid-order OOS = **ületäitmise-risk** (klient tellib läbimüüdud kauba). Vajab checkout-aegset stock-väravat.
3. **4f — Tarneviisid/-hinnad Medusa adminis seadistamata** (koodis/seedis puudu) — muidu kassa ei toimi EE-ski.
4. **5a — GPSR** (tootja nimi+aadress, EL-vastutav isik, hoiatused tootelehel) PUUDUB; VEVOR-feed ei anna. Pood = importija = EL-vastutav. *(Juriidika = Tarmo + spetsialist.)*
5. **6a — GDPR andmesubjekti-päring** (eksport/kustutus): privaatsuspoliitika LUBAB juba "export/delete", tööriista POLE. Launch'iks piisab dokumenteeritud käsitsi-protsessist + mallist; self-service hiljem.
6. **5b — EE WEEE/patarei/pakend tootja-registreering enne elektroonika müüki** (juriidiline kohustus).
7. **6d — Toote-tagasikutsumise (recall) päring + mall** — mõjutatud ostjad DB-st päritavad, tööriista pole.

**⏳ OOTAB TARNIJA VASTUST (Tarmo 2026-12-19 — EI ehita, EI oleta enne vastuseid):**
- **1a** tellimuste edastus tarnijale (mootor + adapterid) · **"Telli tarnijalt" admin-kaart** · `vevor_sku → supplier_sku` migratsioon · **segaostukorvi jagamine** tarnija kaupa · **4f tarneviisid+hinnad kassas** (hind per-tarnija SSoT-st) · **ostukanalid**.
- Põhjus: kõik sõltuvad tarnija integratsiooni-/tarne-/laoseisu-vastustest (`reports/tarnija-kusimustik-2026-12-19.md`). Ehitus algab alles vastuste saabumisel.

**LAUNCH = EI (vajalik laienemisel / kohe peale launchi):**
- **Kohe peale launchi (skaala-kriitiline):** 3a (arvete auto-sync raamatupidamisse), 2a (helpdesk), 1b/1e (tracking auto + kliendi enese-tühistus).
- **Multi-country (üks tööpakett ~1 nädal, enne esimest välisriiki):** 4a OSS-KM + 4b per-riigi hinnakuva + 4c B2B VIES-pöördmaks + 4d valuutad + 4e riigipõhised tingimused.
- **Soovituslik:** 2b/2c vastuse-mallid+SLA, 3b e-arve, 6b chargeback, 6c pettuse-sõel.

**Hea uudis:** transaktsiooniliste kirjade ahel (kinnitus+arve+kreeditarve, ET/EN, fail-loud Telegram) + Montonio refund-torustik (admin) + locale-arhitektuur (HARD RULE #14) on juba ehitatud — puudu on pealmised kihid + region-dimensioon.

> **⚙ ARHITEKTUURI-PÕHIMÕTE (Tarmo 2026-12-19, HARD RULE #5):** kõik tarnija-loogika (tellimuste edastus, laoseis, GPSR, garantii/tagastus tarnijale, hinnastamine) on **tarnija/brändi SSoT-st** (`suppliers.yaml` + adapter), MITTE VEVOR-kõvakoodis. Uus tarnija (BlackTools/KraftDele/GEKO/…) = adapter + konfiguratsioon, 0 koodimuudatust mujal. Praegune VEVOR-kõvakoodi seis: `reports/vevor-hardcode-audit-2026-12-19.md` (põhiblokeerija = `metadata.vevor_sku` universaalne identiteet).

---

## ALA 1 — TELLIMUSE ELUTSÜKKEL & TÄITMINE

| Protsess | Seis | Risk | Launch'iks vajalik | Ajahinnang |
|---|---|---|---|---|
| **1a.** Tasutud tellimus → tarnija | **PUUDUB** | **kõrge** | **jah** | ⏳ **ootab tarnija vastust** — mootor+adapterid, suur (sõltub tarnija API/EDI/CSV vastusest) |
| **1b.** Jälgimiskood Medusasse + kliendile | KÄSITSI (Medusasse) + SÜSTEEMIS (kiri) | kõrge | jah | ~2–3 p (kui tracking-allikas olemas) |
| **1c.** Saatmisteavitus (e-kiri) | SÜSTEEMIS | madal | jah (toimib juba) | 0 (olemas) |
| **1d.** Laoseisu-sünk (VEVOR → pood) | SÜSTEEMIS (osaline, ~4h viide, binaarne lipp) | kõrge | jah | ~2–4 p (ületäitmise-värav) |
| **1e.** Tellimuse tühistamine + refund | KÄSITSI admin / PUUDUB klient | kõrge | jah | ~3–5 p |
| **1f.** Mitme lao mudel (VEVOR EL-ladu dropship / oma Eesti ladu / sisseostetav kaup) | **PUUDUB** (üks virtuaal-ladu, feed-kogus) | kesk | **ei (launch'iks)** | ⏳ **OOTEL — ootab tarnija vastust** (Tarmo 2026-12-19: ÄRA EHITA veel); sõltub tarnija tarne-/laomudelist |

**1a** — ükski koodikoht ei edasta tasutud tellimust VEVORile. `config/suppliers.yaml` = puhas hinna/tarne-konfig, API-välju pole. Iga tellimus käsitsi portaali → suurim pudelikael, ei skaleeru.
**1b** — `order-shipped.ts` saadab tracking-kirja auto, aga tracking-number tuleb käsitsi adminisse lisada (1a tagajärg).
**1d** — `feed-sync.sh` Step 5 + `feed-instock.mjs` → Meili `in_stock` boolean, sünk iga ~4h + öine 03:00. Pole reaalaja-reserveerimist ega checkout-kontrolli → ületäitmise-oht.
**1e** — Montonio refund olemas+ühendatud (admin toimib), AGA kliendil pole enese-tühistust, pole `order.canceled`/refund-subscriberit, VEVOR-tühistus käsitsi. Auto-capture → raha juba liikunud → tühistus nõuab ALATI refundi.
**1f** — praegu üks virtuaal-ladu (laoseis = VEVOR-feed-kogus, puhver N=0). **Mitme lao mudel** (dropship EL-laost vs oma Eesti ladu vs ette ostetud kaup — eri saadavus/tarneaeg/marsruutimine + segakorvi tükeldus) on OOTEL, kuni tarnija(d) vastavad tarne-/laomudeli küsimustikule (`reports/tarnija-kusimustik-2026-12-19.md`). ÄRA ehita ega eelda enne vastuseid (HARD RULE #6 — disain sõltub tarnija tegelikust mudelist). Seotud: 1a (tellimuse edastus), 4f (tarneviisid+hinnad).

---

## ALA 2 — KLIENDITEENINDUS

| Protsess | Seis | Risk | Launch'iks vajalik | Ajahinnang |
|---|---|---|---|---|
| **2a.** Kirjade vastuvõtt (et midagi ei kao) | **KÄSITSI** — jagatud postkast `info@` (kõik aliased → info@); piletisüsteemi POLE; kontaktileht = ainult e-posti link, vormi pole | kõrge | ei (algmahul toimib) | Helpdesk `info@`-ga — ~0,5–1 p (konfig) |
| **2b.** Vastuse-mallid ET/EN (canned) | **PUUDUB** — ainult transaktsioonilised mallid (ET/EN) | kesk | ei | canned-replies ET/EN — ~1 p sisutöö |
| **2c.** Auto-vastus / SLA / suunamine | **PUUDUB** — "1 tööpäev" lubadus, mitte jõustatud | kesk | ei | auto-reply/SLA — ~0,5 p (helpdesk'iga) |

Klienditeenindus täielikult käsitsi + ühe postkasti peal → mastaabis "midagi kaob" risk (ei jälgitavust, ei määramist, ei mitme-agendi tuge). NDR-nähtavus OK (sieve → info@).

---

## ALA 3 — RAAMATUPIDAMISE EKSPORT

| Protsess | Seis | Risk | Launch'iks vajalik | Ajahinnang |
|---|---|---|---|---|
| **3a.** Arved+kreeditarved → raamatupidamisprogrammi (auto) | **KÄSITSI** — ainus tee = PDF e-kirjaga `arved@` BCC (ise alias → info@); API-integratsiooni POLE | kõrge | ei (algmahul käsitsi) | Merit/SmartAccounts API-sync — ~3–5 p |
| **3b.** E-arve (Finvoice/Peppol BIS) | **PUUDUB** — ainult PDF (pdfkit) | kesk | ei (B2C launch); EL B2B/avalik sektor hiljem | e-arve operaator — ~3–5 p |
| **3c.** Mahakandmise kanne (tagastatud kaup) | **PUUDUB** — kreeditarve on, laokauba mahakandmist pole | kesk | ei (RMA pole launchis) | osa RMA-st — ~2–3 p (pärast RMA) |
| **3d.** Perioodiline müügi+KM eksport (kuu) | **PUUDUB** — raamatupidaja käsitsi PDF-idest | kesk (kõrge mitme riigiga/OSS) | ei (üheriigiline launch) | seotud OSS-iga — ~2–4 p |

Raamatupidamine täielikult käsitsi ümbersisestus. 7-aastane säilitus kaetud ainult PDF-arhiiviga. 3a + 2a lagunevad esimesena skaalal → prioriteet kohe peale launchi.

---

## ALA 4 — MITMERIIKLIK KM & KAUBANDUS

| Protsess | Seis | Risk | Launch'iks vajalik | Ajahinnang |
|---|---|---|---|---|
| **4a.** OSS KM (per-riigi määr) | PUUDUB — 24% EE üks region kõvakodeeritud | kõrge (laienemisel) | EI (EE-only); JAH enne multi-country | region+tax-rate + OSS-eksport ~3–5 p |
| **4b.** Hinna kuva per-riik (KM-inclusive) | PUUDUB — hind EUR bruto 24% sees | kõrge (laienemisel) | EI (EE-only); JAH enne multi-country | region-hinna-resolver ~2–4 p |
| **4c.** EL B2B pöördmaks + VIES | KÄSITSI/osaline — KMKR-väli (ainult EE-vorming) arvel, 0%-loogikat/VIES-i POLE | kõrge | EI (EE-sisene B2B = tavaline 24%); JAH enne EL B2B | VIES + 0%-märge ~2–4 p |
| **4d.** Valuutad | PUUDUB — EUR-only (fx.yaml = ainult tarnija-kulu) | kesk | EI (eurotsoon); JAH enne SEK/PLN | region-currency + fx-konveier ~3–5 p |
| **4e.** Riigipõhised tingimused | PUUDUB — tingimused locale-põhised (ET/EN sama) | kesk | EI (EE-only); JAH enne iga riiki | ~1–2 p/riik (sisutöö) |
| **4f.** Tarneviisid & -hinnad kassas | KÄSITSI — shipping-optionid adminis (seedis puudu) | kesk | **JAH** | ⏳ **ootab tarnija vastust** (tarnehind per-tarnija SSoT-st); EE-tasand ~0,5–1 p kui hinnad teada |

**EE-only launch:** 4a–4e kõik "launch = EI" (arhitektuurselt üks region EE/EUR/24% = korrektne EE-müügiks). **Ainus launch-kriitiline = 4f.** Multi-country = üks "mitme-regiooni" tööpakett (~1 nädal), mitte lapike — OSS-lävi €10 000 koond kogu EL peale (ületamisel sihtriigi KM + OSS kvartaalne). B2B VIES + 0% alles teise-riigi KM-kohustuslasele müües.

---

## ALA 5 — EL TOOTENÕUDED

| Protsess | Seis | Risk | Launch'iks vajalik | Ajahinnang |
|---|---|---|---|---|
| **5a.** GPSR (tootja nimi+aadress, EL-vastutav isik, hoiatused tootelehel) | **PUUDUB** — VEVOR-feed ei anna; "Brand"=VEVOR ≠ tootja juriidiline isik | **kõrge** | **jah** | 2–4 p (tootelehe väljad + feed-mäpp) + juriidika |
| **5b.** WEEE / patareid / pakendid (tootjavastutus, EE + sihtriigid) | **PUUDUB** — süsteem ei jälgi registreeringut ega käitlustasu | kõrge | osaliselt (EE reg. enne müüki) | 1–2 p kaardistus; registreering = Tarmo+org |

**5a** = launch-kriitiline. GPSR (EU) 2023/988 kehtib 13.12.2024. VEVOR xlsx-s puuduvad tootja juriidiline nimi/aadress, EL-vastutav isik, hoiatused. **Kuna VEVOR EL-väline (Hiina) → pood ise = importija = EL-vastutav ettevõtja** (kogu ohutus+dok-vastutus). *Juriidika = Tarmo + spetsialist.*
**5b** — elektroonika EE-s (ja igas sihtriigis) → tootja-registreering + käitlustasu, per-riik. Ainult kaardistus.

---

## ALA 6 — GDPR / VAIDLUSED / PETTUS / RECALL

| Protsess | Seis | Risk | Launch'iks vajalik | Ajahinnang |
|---|---|---|---|---|
| **6a.** GDPR andmesubjekti-päring (eksport+kustutus) | **PUUDUB self-service; KÄSITSI** (info@, admin käsitsi) | kõrge | jah (protsess peab olema; endpoint ei) | 0,5 p protsess/mall; 3–5 p kui self-service |
| **6b.** Maksevaidlused / chargeback (Montonio) | **PUUDUB** — ainult väljuv refund; sissetulevat vaidlust ei töödelda | kesk→kõrge | ei (protsess enne skaleerumist) | 1 p protsess/juhend |
| **6c.** Pettuse-sõel kassas (velocity/aadress) | **PUUDUB** | kesk | ei (soovituslik) | 2–3 p (lävi-reeglid + flag) |
| **6d.** Toote tagasikutsumine (recall → mõjutatud ostjad) | **KÄSITSI/osaline** — DB-päring võimalik, tööriista/teavitust pole | kõrge | jah (päring+mall) | 1–2 p |

**6a** — privaatsuspoliitika LUBAB juba "access/correct/delete/export → info@", st protsess on käsitsi. Launch'iks piisab dok-protsessist+mallist; mastaabis vajab self-service endpointi. *Konflikt: lubadus avaldatud, tööriist puudub.*
**6b/6c** — Montonio käsitleb ainult väljuvat refundi; sissetulevat chargebacki/pettuse-sõela pole.
**6d** — mõjutatud ostjad DB-st päritavad (order_line_item → variant), aga admin-päringut ega e-posti malli pole.

---

*Koostatud: 2026-12-19. 6 ala, koodi-skänn repos `/opt/xlmarket-github`. Ei ehitatud midagi. Juriidilised hinnangud (GPSR importija-staatus, WEEE-registreering, OSS) = Tarmo + spetsialist.*
