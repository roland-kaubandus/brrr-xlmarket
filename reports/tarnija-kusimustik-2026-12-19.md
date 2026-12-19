# Tarnija-küsimustik (üldine, tarnija-agnostiline) — 2026-12-19

> Tarmo tellimus (parandus #4): ÜKS üldine küsimustik iga tarnija jaoks (VEVOR, BlackTools, KraftDele, GEKO, tulevased) — MITTE VEVOR-spetsiifiline. Vastused → `config/suppliers.yaml` per-tarnija SSoT. Lisatakse hinna/KM-kirjale.
>
> **Allpool KAKS vormingut:** (A) saadetav kiri tarnijale (ET + EN), (B) sisemine kaardistus — milline vastus läheb millisesse suppliers.yaml-i väljasse.

---

## (A) KIRI TARNIJALE — EN (saadetav)

**Subject: Integration & compliance questionnaire — XLmarket (Estonia) reseller onboarding**

Dear partner,

To list and sell your products in our Estonian online store, we need the following information. Please answer every block; if a point does not apply, write "N/A".

**1. ORDER TRANSMISSION (how we send you an order)**
- 1.1 Which methods do you support: real-time API / EDI / scheduled CSV / email? If API — base URL, auth method (API key / OAuth), sandbox available?
- 1.2 Required order fields and format (SKU format, quantities, shipping address, end-customer vs. reseller)?
- 1.3 Order confirmation — do you return an order ID / acknowledgement, and how (sync response / webhook / email)?
- 1.4 Cut-off times, order batching, minimum order value?

**2. FULFILLMENT & SHIPPING**
- 2.1 Model: dropship directly to end customer / ship to our warehouse / mixed?
- 2.2 Shipping origin country/warehouse(s); do you ship split per-warehouse?
- 2.3 Lead time (dispatch + delivery) to Estonia/EU; per-product or flat?
- 2.4 Shipping cost model: per order / per weight / per item / free over threshold?
- 2.5 Do you ship under our branding (neutral/white-label parcel, our packing slip)?

**3. TRACKING**
- 3.1 Do you return a tracking number + carrier back to us? Via which channel (API/webhook/email/portal)?
- 3.2 Typical time from order to tracking number?

**4. STOCK / INVENTORY ACCURACY**
- 4.1 How do we get live stock: feed field (exact qty vs. in/out boolean) / API endpoint / file? Refresh frequency?
- 4.2 How accurate is the stock figure, and how often does it go stale (oversell risk)?
- 4.3 Do you reserve stock on order, or is it first-come?
- 4.4 Backorder / restock-date info available?

**5. GPSR / PRODUCT COMPLIANCE (EU General Product Safety Regulation 2023/988)**
- 5.1 Manufacturer legal name + postal address (per product or per brand)?
- 5.2 EU Responsible Person (Art. 16 EU 2023/988) — name, address, email — for products placed on the EU market? If none, can you act as / appoint one?
- 5.3 CE / EU declarations of conformity, warnings, age restrictions, safety instructions — available per product, in which languages?
- 5.4 Where in your feed/API are these fields, or can you add them?

**6. WARRANTY, RETURNS & DEFECTS (reseller terms)**
- 6.1 Warranty period you grant the reseller per product category?
- 6.2 Return-to-supplier (RMA) process for defective/DOA items: do you accept returns, within what window, who pays return shipping, do you require photos / RMA number?
- 6.3 Credit / replacement / repair — which, and typical turnaround?
- 6.4 Your RMA contact + portal/email.

**7. VAT & INVOICING**
- 7.1 Your VAT number and country; is the price you quote VAT-inclusive or net?
- 7.2 Invoice issued to us with which VAT treatment (reverse charge / local VAT / export)?
- 7.3 Currency; price-list update frequency; reseller discount tier + how it is applied (line discount / coupon / net price)?

Thank you — please reply to this email; we will map your answers into our system configuration.

---

## (A) KIRI TARNIJALE — ET (meie sisemiseks, kui tarnija eesti keelt eelistab)

*(Sama 7 plokki eesti keeles — tellimuse edastus · täitmine/tarne · jälgimine · laoseis · GPSR/vastavus · garantii/tagastused · KM/arved. EN-versioon on vaikimisi saadetav; ET vajadusel.)*

---

## (B) VASTUS → `suppliers.yaml` KAARDISTUS (sisemine)

| Plokk/küsimus | suppliers.yaml väli |
|---|---|
| 1.1 meetod | `order_transport.method` (api/edi/csv/email) + `endpoint`/`auth` |
| 1.2 väljad | `field_map` (tellimuse suund) |
| 1.3 kinnitus | `order_transport.ack` (sync/webhook/email) |
| 2.1 mudel | `fulfillment_model` (dropship/stock/mixed) — JUBA OLEMAS |
| 2.2 päritolu/jagamine | `ship_from`, `split_shipment: true/false` |
| 2.3 tarneaeg | `lead_time_days` |
| 2.4 tarnehind | `shipping_model` (per_order/per_weight/...) — JUBA OLEMAS |
| 3.1 jälgimiskood | `tracking.source` (api/webhook/email) |
| 4.1 laoseis | `stock.source` + `stock.field` + `stock.refresh` |
| 4.2 täpsus | `stock.staleness` → määrab `stock_safety_buffer` (vt N-ettepanek) |
| 5.1–5.4 GPSR | `gpsr.manufacturer`, `gpsr.eu_responsible_person`, `gpsr.doc_fields` |
| 6.1–6.4 garantii/RMA | `warranty.period`, `rma.accepts`, `rma.window_days`, `rma.return_shipping`, `rma.requires_photo`, `rma.contact` |
| 7.1–7.3 KM/hind | `price_includes_vat`, `source_vat_rate`, `currency`, `discount_model`, `discount_value` — JUBA OLEMAS |

**Uus tarnija = täida need väljad + kirjuta adapter (`feeds/adapters/<id>.mjs`). 0 koodimuudatust mujal** (eeldab VEVOR-kõvakoodi auditi punkt-1 lahendust: `supplier_sku`/`source` identiteet).

*Koostatud: 2026-12-19.*
