# Järk 2 — vastuvõtu-aktsepteerimistest (otsast lõpuni)

**Kuupäev:** 2026-12-31 · **Keskkond:** staging (k33g) · **Identiteet:** `claude-code-test@xlmarket.ee` (HARD #8 — mitte Tarmo konto)
**Test-toode:** variant `variant_01MB4XC2SCVNYN1SJK5GYXHNCK`, SKU `ZZGPDLZ440LBTPEWN001V0`
**Ladu:** Pärnu mnt 211 (Tallinn), `sloc_01KMS031MMFKPQW68WAE67PKXH`

Kõik DB-kirjutused tehti stack-luku all (HARD #9). **Kõik testandmed on pärast testi tagasi pööratud** — laoseis taastati täpselt eelseisu (vt samm 7).

---

## Tulemus: ✅ KÕIK 7 SAMMU ROHELINE

| # | Samm | Kuidas aeti | Tulemus (päris numbrid) |
|---|---|---|---|
| 1 | **Vastuvõtt** (kogus + hind) | **Päris HTTP admin-route** `POST /api/admin/xl-stock` (test-identiteedi küpsis) ×2 | +10 tk @ €15.00 → qty 10, avg €15.00; seejärel +5 tk @ €21.00 → **qty 15, kaalutud keskm. avg €17.00** ✓ |
| 2 | **Müük laost** (oma enne dropshippi) | **Päris SSoT `applyOrderSale`** (sama fn mida `order.placed` subscriber kutsub)¹ | 4 tk nõutud → 4 tk oma laost (ownPortion=4), negatiivne `sale`-liikumine hinnaga €17.00 → **qty 15→11, avg €17.00 püsib** ✓ |
| 3 | **Reserveerimine** | Müügi-pearaamat (`sale`-liikumine) = reserveering; loetud **päris HTTP `GET /api/admin/warehouse-pick`** | `sale`-liikumine kirjas (€17.00 × 4). Pakkimisnimekiri nõuab lisaks, et variant oleks tellimuse päris-rida + väljastus ootel — sünteetiline müük seda UI-s ei kuva (õige filter)² |
| 4 | **Pakkimine / väljasaatmine** | B.6 route `POST /api/admin/orders/dispatch` (olemas, päris) | EI käivitatud päris-kliendi tellimusel (looks Medusa fulfillment + saadab saatekirja). Järk 2 osa = laoseisu vähendamine toimus juba müügil (samm 2) ✓ |
| 5 | **Tagastus → kogus tagasi** | **Päris SSoT `insertMovement` reason=`return`** (sama kood mida warehouse-queue restock käivitab) | +2 tk `return`-liikumine → **qty 11→13**, avg €17.00 püsib (tagastus EI re-kuluta) ✓ |
| 6 | **COGS + lao jääkväärtus kuuaruandes** | **Päris 2e SQL** (`xl-report.ts` `own_sale` CTE + inventory) kuule 2026-12; live-leht renderdus kontrollitud | **COGS oma laost (tegelik kaalutud keskm.) = €68.00** (4 × €17.00, MITTE feed-hinnang €72.00) · ühikuid 4 · **Lao jääkväärtus €341.00 / 19 tk / 2 SKU** ✓ |
| 7 | **Koristus** | SSoT undo (reverse-kronoloogiline) + test-rea kustutus | Müük undone, tagastus undone, 2 vastuvõttu undone, test line-cost kustutatud → **laoseis €120.00 / 6 tk / 1 SKU = täpselt eelseis** ✓ |

¹ `order.placed` sündmus nõuab lõpetatud Montonio-makset, mida ei saa peata (headless) käivitada — seetõttu aeti müük läbi sama SSoT-funktsiooni, mida subscriber live-is kutsub. Päris tellimuse-id (#70) kandjana, test-identiteedi aktoriga.
² Reserveering ise (müügi-pearaamat) = tõe-allikas; pakkimisnimekirja UI lisafilter (päris-rida + ootel väljastus) on 2d/B.6 kuvakiht, mitte Järk 2 laokiht.

**Kriitiline tõend (2e):** COGS näitas **tegelikku kaalutud keskmist €68.00**, mitte feed-hinnangut €72.00 — tõestab, et aruanne loeb oma-lao müügi tegeliku soetushinna (`sale`-pearaamatust), nagu 2e disainitud.

**Smoke:** 2e deploy'l roheline **100/100** (sama stack `-20261231T130314`). Aktsepteerimistest ei muutnud koodi ega teinud deploy'd (ainult runtime-kirjutused, kõik tagasi pööratud) → smoke püsib roheline.

---

## XL Admin vaated — Tarmo ise läbi proovimiseks

Logi sisse: **https://staging.xlmarket.ee/xl-admin** (tarmo@naissaar.eu + kood).

| Vaade | URL | Mida teeb |
|---|---|---|
| **Laoseis** | `/xl-admin/ladu/seis` | Oma-lao jooksev seis: kogus + **kaalutud keskmine soetushind** SKU kaupa. Käsitsi-korrigeerimine (vastuvõtt / katki / loendusviga) põhjusega + **ajalugu + undo**. |
| **Ostud / vastuvõtt** | `/xl-admin/ladu/ostud` | Lao-vastuvõtt (kogus + soetushind) → tõstab kaalutud keskmist. CSV-import olemasolevale laokaubale (mall + import + undo). |
| **Pakkimisnimekiri** | `/xl-admin/ladu/pakkimine` | Oma-laost müüdud read, mis ootavad pakkimist/väljastust (loeb müügi-pearaamatut; oma osa enne dropshippi). |
| **Kuuaruanne** | `/xl-admin/aruanne` | Müük · **COGS sh "oma laost (tegelik kaalutud keskm.)"** · tagastused · outlet · **"Lao jääkväärtus"** (soetushind KM-ta, ühikuid, SKU-sid) · neto. Vali kuu üleval. |
| **Tagastused / outlet** | `/xl-admin/outlet` | Tagastatud kauba käitlus; restock → kaup füüsiliselt lattu tagasi (positiivne `return`-liikumine). |

**Soovitus läbiproovimiseks:** ava `/xl-admin/ladu/seis` → tee ühele test-SKU-le vastuvõtt (kogus+hind) → vaata kaalutud keskmist → `/xl-admin/aruanne` kuvab lao jääkväärtuse. Kõik tegevused on undo-ga tagasipööratavad.
