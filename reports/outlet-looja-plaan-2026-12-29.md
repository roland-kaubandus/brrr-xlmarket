# OUTLET-KUULUTUSE LOOJA — plaan (ENNE ehitust)

> Koostatud 2026-12-29. **Audience: Tarmo** (otsustamiseks) + Claude Code (teostus pärast GO).
> Severity (HARD #2): CRITICAL/BLOKEERIJA või VAJA ÄRA TEHA.
> **Ehitamist EI alustata enne Tarmo GO + alt otsuste kinnitust.**

---

## Mis on JUBA olemas (ei ehitata uuesti)

Kaardistus (koodipõhine, file:line):

| Tükk | Seis | Asukoht |
|---|---|---|
| Outlet = taksonoomia **kontseptsioon-kategooria** (26. main, `v4-outlet`, `concept_only`) | ✅ | `taxonomy.yaml:3`, `category-tree.ts:29` |
| Outlet-badge'd (rändavad tootega: "Outlet toode" + L2-ämber) | ✅ | `lib/outlet-labels.ts`, `.generated.json` |
| Outlet-**seisundid** (avatud_pakend/kasutatud/kahjustatud) + siht-L3 + soovitus-% | ⚠️ PLACEHOLDER | `lib/return-taxonomy.ts:59-77` |
| RMA/tagastus täismudel: `return_id`, disposition=`outlet` + `disposition_condition` | ✅ | migrations 017/018, `xl_return_review` |
| Ladu-tööjärjekord (outlet-disposition rida ootab) | ✅ | `app/xl-admin/ladu/LaduClient.tsx` |
| Algne ostuhind (klient maksis, bruto) = `order_line_item.unit_price` | ✅ | `order-cost-snapshot.ts:13`, return item `item.unit_price` |
| Meie netokulu (COGS) = `xl_order_line_cost.cost_net_cents` | ✅ | migration 023, `order-cost-snapshot.ts` |
| Raamatupidamise-aruanne **+ Outlet-sektsioon** | ✅ (auk: resaleRevenue=null) | `lib/xl-report.ts:30-90`, `AruanneClient.tsx:282-292` |
| Object-storage `putImage(visibility:"public")` + EXIF-strip + upload-guard | ✅ (tõestatud selftest) | `lib/object-storage.ts`, `lib/upload-guard.ts` |
| XL Admin auth (`xlm_admin_session`) + uue lehe/route muster | ✅ | `lib/admin-session.ts`, `warehouse-queue/route.ts` |

**Kood viitab juba "Loo Outlet-kuulutus" sammule kui tulevasele tööle:** `return-taxonomy.ts:53,69` (next_et: "Outlet-tööjärjekord → 'Loo Outlet-kuulutus' (foto + soovitushind)").

---

## Mis PUUDUB (= see tööriist ehitab)

1. **"Loo Outlet-kuulutus" samm** — ükski route/UI/backend EI loo uut Outlet-toodet (admin product-create backend/src-is puudub).
2. **Avalik (outlet) foto-upload admin-UI/route** — `putImage(public)` olemas, aga ainult selftest kasutab; see on esimene päris avalik-upload tarbija.
3. **Lõplik hinna/soodustuse loogika** — `suggest_discount_pct` (15/30/40) on placeholder.
4. **`return_id` ↔ edasimüügitulu seos aruandes** — `outlet.resaleRevenue` on kõvasti `null` + märge "ei seostata praegu automaatselt" (`AruanneClient.tsx:290-292`). **← Tarmo selgesõnaline nõue.**

---

## Kavandatav voog (tööriist)

```
Ladu (RMA F2) → outlet-disposition rida (return_id, condition juba teada)
   │
   ├─[nupp] "Loo Outlet-kuulutus"
   │
   ▼
Outlet-looja vorm (XL Admin, uus leht /xl-admin/outlet/[return_id])
   • eeltäidetud: algtoode (title/SKU), seisund, SOOVITUS-hind (auto), algne ostuhind
   • admin lisab: 1–N foto (üleslaadimine → public bucket), kinnitab/muudab lõpphinna, lühimärkus
   │
   ▼
Loob UUE Medusa Outlet-toote (1 tk):
   • SKU = OUTLET-<return_id> (unikaalne, 1 ühik — vastab N=0 puhvrile, müüakse 1 kord)
   • pildid = üleslaetud avalik-URL(id)
   • kategooriad = Outlet-L2 (seisundi-ämber) + algtoote tüüp-L3 (cross-display) → badge rändab
   • hind = kinnitatud lõpphind
   │
   ▼
Kirjutab SEOSE: xl_outlet_listing (outlet_product_id, qty, condition,
   listing_price_cents, created_by, created_at, sold_at/sale_order_id = NULL)
   + xl_outlet_listing_source (üks rida per lähte-ühik: listing_id, return_id,
   order_id, line_item_id, original_sell_gross_cents, original_cost_net_cents)
   → partii = qty N + N source-rida; üksik = qty 1 + 1 source-rida
   │
   ▼
[HOOK, automaatne] order.placed: kui tellimuses on outlet_product_id →
   stamp xl_outlet_listing.sold_at + sale_order_id + resale_gross_cents
   → aruandes outlet.resaleRevenue täitub ISE (HARD #6: masin, mitte inimene)
   │
   ▼
Aruanne (xl-report.ts): Outlet-sektsioon näitab nüüd return_id-seost:
   paigutatud · algne ostuhind (neto) · EDASIMÜÜGITULU (enam mitte "—") · marginaal
```

**Inimese roll (õigustatud ühekordne, mitte rutiin — HARD #6):** iga tagastatud ühik on füüsiliselt unikaalne → foto + seisundi-kinnitus nõuab inimest (nagu kalibreerimine). **Automaatne:** soovitushind, kategooria-seos, badge, **müügiseos (hook)**, aruanne. Inimene ei tee ühtki korduvat arvutust ega seost käsitsi.

---

## Jõustus (HARD-reeglid, iga uus funktsioon)

- **HARD #5 (sisu-transform SSoT + fail-loud):** soovitushinna-valem = ÜKS funktsioon (`return-taxonomy` kõrval või `lib/outlet-pricing.ts`), kutsub nii UI-eeltäide kui backend-validatsioon. Bränd-agnostiline.
- **HARD #6:** müügiseos automaatne (hook), mitte inimese järjekord. Soovitushind auto, admin kinnitab.
- **HARD #8:** test-tegevused `claude-code-test@xlmarket.ee`, mitte Tarmo.
- **HARD #9:** iga DB-kirjutaja (listing-loome, hook) võtab stack-luku.
- **HARD #11:** foto-URL avalik (pole saladus); signed-URL ei logita.
- **HARD #13:** uued smoke-testid (loo kuulutus → toode poes → müü → aruanne-seos) + KOGU smoke roheline enne "valmis".
- **HARD #14:** hind/tekst locale-profiilist (`formatPrice`), 0 kõvakodeeritud `locale===`.
- **Nähtavus+undo:** listing-loome Telegram + undo (kustuta outlet-toode + seose-rida).

---

## Ehitus-etapid (pärast GO)

1. **DB:** migration `xl_outlet_listing` (qty, hind, sold_at) + laps `xl_outlet_listing_source` (per-ühik return_id + algne bruto/kulu) + indeksid.
2. **SSoT:** `lib/outlet-pricing.ts` — soovitushind (seisund→%, algne bruto→soovitus, ümardus profiilist) + **alla-kulu-hoiatus** (listing_net < cost_net → kollane lipp, info). Kutsub nii UI kui backend.
3. **Backend route:** `POST /api/admin/xl-outlet-listing` (loob toote(d) + seose, partii-tugi, stack-lock, transaktsioon, undo) + `PATCH …/bulk-price` (massihind: fikseeritud või −X%).
4. **Foto-upload route:** `POST /api/admin/outlet-photo` (public putImage + upload-guard, kuni 4).
5. **UI:** `/xl-admin/outlet/[return_id]` vorm (üksik + partii-valik mitmest outlet-tagastusest) + Ladu-nupp + massihind-valik Outlet-nimekirjas.
6. **Hook:** order.placed → müügiseos (backend subscriber, stamp sold_at/sale_order_id/resale_gross).
7. **Omnibus:** outlet-toode EI saa `compare_at_price`; storefront toote-kaart/detail → "Uue toote hind: X €" (ei −%). Kontroll storefront map-meili-hit + ProductContent.
8. **Aruanne:** `xl-report.ts` outlet-agregaat (partii summeerib source-read) + `AruanneClient.tsx` + export-sheet (resaleRevenue täidetud, return_id-seos).
9. **Testid + KOGU smoke roheline + 4-sammu deploy (loal).**

---

## ✅ OTSUSTATUD (Tarmo 2026-12-29)

1. **Hinnamudel — VABA HIND:** seisundi % (15/30/40) on **ainult SOOVITUS eeltäiteks**. Admin määrab lõpphinna **vabalt, mistahes summa, ALAMPIIRI POLE** (nt €100 tootele, mis maksis €5).
   - **Kui lõpphind < meie ostuhind (cost_net) → KOLLANE HOIATUS (info, MITTE keeld).** Admin võib ikka salvestada.
2. **Uus toode per ühik** — SKU `OUTLET-<return_id>`, 1 tk. (KINNITATUD)
3. **Seisund → Outlet-L2-ämber:** avatud_pakend→**Kahjustatud pakend** · kasutatud→**Leiunurk** · kahjustatud→**Defektiga toode**. (KINNITATUD)
4. **Kuni 4 fotot** kuulutuse kohta. (KINNITATUD)

### 🆕 Lisanõuded (Tarmo 2026-12-29 — mõjutavad andmemudelit + UI)

5. **MASSITÖÖ (bulk hind):** vali mitu Outlet-toodet korraga → määra **kõigile fikseeritud hind VÕI −X%**. (uus route `PATCH /api/admin/xl-outlet-listing/bulk-price`, stack-lock, undo.)
6. **PARTII-KUULUTUS ("Outlet-partii, 10 tk"):** mitu tagastatud ühikut **ÜHEKS kuulutuseks** ühe hinnaga — kiire tühjendamine.
   - → Andmemudel: `xl_outlet_listing` (1 rida = 1 kuulutus, `qty` N) **+ laps-tabel `xl_outlet_listing_source`** (listing_id, return_id, order_id, line_item_id, original_sell_gross_cents, original_cost_net_cents — **üks rida per lähte-ühik**). Üksik-ühik = qty 1, üks source-rida.
   - Aruande seos (resaleRevenue) summeerib partii lähte-kulud + seob kõik return_id-d.
7. **OMNIBUS — EI näita allahindluse-silti ("−95%"):** outlet-toode on UUS toode, varasemat hinda EI OLE → **ei määrata `compare_at_price`**, storefront EI näita läbikriipsutust/protsenti. Selle asemel info-silt **"Uue toote hind: X €"**.
   - → Kontroll: outlet-toode ei saa compare-at; `outlet-labels` badge jääb (seisund), aga hinna-% EI kuvata. Storefront toote-kaart + detail: outlet → "Uue toote hind".
