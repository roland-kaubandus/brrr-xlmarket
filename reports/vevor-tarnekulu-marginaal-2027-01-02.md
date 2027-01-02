# VEVOR tarnekulu mõju marginaalile — raport (2027-01-02)

> Tarmo küsimus: "Kas meie kulu-/marginaalimudel arvestab tarnijapoolset tarnetasu? Kui ei → … raporteeri, kui palju see muudab keskmist marginaali." **Ainult raport — hinnavalemit EI muudetud** (vajab Tarmo otsust).

Allikas: VEVOR päris-arve **CZ20261230000118** (tellimus 26072200913212233731, 30.12.2026). Tarne "Shipping costs" **242.48 CZK**, "Special discount" **−43.40 CZK**. Kurss arvel **24.2477** (CZK/EUR).

## 1. Vastus: EI arvesta (tarne on püütud, aga teadlikult COGS-ist väljas)

| Asi | Seis |
|---|---|
| Tarnija tarne salvestus | ✅ `xl_supplier_order.invoice_shipping_cents` (migr 029), **eraldi neto** |
| Tarne → toote `cost_net_cents` (COGS) | ❌ **EI jaotata** — `order-invoice-apportion.ts`: "TARNE … EI jaotata toote-cost_net-i" |
| Tarne → rea `margin` | ❌ marginaal arvutatakse ainult toodete neto pealt |
| Põhjus (config) | `suppliers.yaml`: "VEVOR küsib tarne ERALDI → kassas eraldi rida, MITTE hinna sees" |

→ **Praegune marginaal EI sisalda tarnija tarnetasu.** Tarne on raamatupidamises (OSTURAAMAT, `xl-accountant-ledger` purchases) eraldi real, aga ei mõjuta toote-marginaali.

## 2. Tarne neto EUR-is

`242.48 CZK ÷ 24.2477 = **€10.00** / tellimus` (neto, KM-ta — pöördmaksustamine).
Special discount −43.40 CZK ≈ −€1.79 vähendab **toodete** neto't (mitte tarnet) → kajastub juba `invoice_net_cents`-is (tegelik arve-neto) ja PRO-%-kontrollis.

## 3. Mõju KUI tarne lisataks COGS-i (modelleeritud, 66 VEVOR-tellimust staging'us)

Marginaali-langus protsendipunktides = `tarne_neto / tellimuse_retail_neto`.
(retail_neto = bruto ÷ 1.24; tarne €10 neto.)

| Tellimuse bruto (KM sees) | retail neto | **Marginaali-langus** |
|---|---|---|
| €50 | €40.3 | **−24.8 pp** |
| €95.44 (mediaan toode) | €77.0 | **−13.0 pp** |
| **€224.24 (KESKMINE tellimus)** | €180.8 | **−5.5 pp** |
| €500 | €403 | −2.5 pp |
| €940 | €758 | −1.3 pp |

**Keskmine mõju:** tellimuse-tasandi marginaal langeks **~19% → ~14% (≈ −5.5 pp)**.
**Väikesed tellimused kannatavad ebaproportsionaalselt** (sub-100€: kuni −13…−25 pp), sest tarne on **per-order fikseeritud ~€10**, mitte protsent. Keskmine korv = 1.17 rida → enamik tellimusi on väikesed → tegelik kaalutud mõju on **lähemal väikese-tellimuse otsale kui keskmisele**.

## 4. KRIITILINE eeldus — kas tarne on läbijooksev (pass-through)?

Ülaltoodud langus kehtib **AINULT siis, kui me tarnet kliendilt tagasi ei saa.** Config ütleb: *tarne läheb kassas eraldi reana* → **klient maksab tarne.** Kui kliendi-tarne ≥ tarnija-tarne → **toote-marginaali mõju = 0** (tarne nulldub).

| Stsenaarium | Mõju toote-marginaalile |
|---|---|
| Klient maksab tarne ≥ tarnija tarne (täielik pass-through) | **0 pp** (praegune mudel õige) |
| Osaline (nt tasuta-tarne kampaania, alahindamine) | vahepealne |
| Me katame tarne täielikult (tasuta tarne) | kuni **−5.5 pp keskmine / −13…−25 pp väike tellimus** |

→ **Otsustav küsimus Tarmole:** kas XL kassa **küsib kliendilt tarne**, ja kas see **katab VEVOR-tarne (~€10)**? Kui jah → tarnet EI tohiks COGS-i panna (see oleks topeltarvestus — klient juba maksab). Kui ei (tasuta tarne) → **tarne on reaalne marginaali-auk ~5.5 pp** ja tuleks kas (a) lisada COGS-i või (b) hakata kliendilt küsima.

## 5. Soovitus (hinnavalemit EI muuda ilma otsuseta)

1. **Mitte lisada tarnet pimesi COGS-i.** Enne: **võrdle kliendilt-küsitud tarne vs tarnija-tarne** (tarne-reconcile). See näitab, kas tarne on pass-through (0 mõju) või auk.
2. Kui otsustad, et tarne on osaliselt/täielikult meie kulu → siis jaota `invoice_shipping_cents` ridadele (sama `apportion`-masin, eraldi väli `shipping_cost_net_cents`, et toote-COGS ja tarne-COGS oleks aruandes eristatavad) — **Tarmo GO vajalik.**
3. Vahepeal: **hoia tarne eraldi** (praegune seis on raamatupidamises korrektne — tarne on OSTURAAMATUS nähtav, lihtsalt mitte toote-marginaalis).

---
*Andmed: staging DB `xl_order_line_cost` (supplier_slug='vevor', 66 tellimust, 2027-01-02). Mõju on modelleeritud — see on esimene VEVOR päris-arve, seega ajalooline tarne-andmestik puudub.*
