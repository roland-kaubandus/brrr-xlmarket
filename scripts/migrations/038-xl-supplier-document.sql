-- 038-xl-supplier-document.sql — Tarnija arve DOKUMENDIPÕHINE mitmevaluuta + kreeditarve
-- (Tarmo 2027-01-02, VEVOR päris-arve CZ20261230000118 + kreeditarve CZ20261230000117).
--
-- MIKS: üks tellimus võib omada MITU arvet (VEVOR saadab mitmes pakis) + osalisi kreeditarveid.
-- Efektiivne kulu = Σ arved − Σ kreeditarved. xl_supplier_order (migr 029) jääb KOONDIKS/ühilduvuseks
-- (route rollup'ib efektiivse summa sinna, et olemas-lugejad (apportion, osturaamat fallback) töötaks).
--
-- VALUUTA: arve võib olla muus valuutas (VEVOR: CZK, kurss 24.2477 CZK/EUR). Salvestame ORIGINAALI
-- (valuuta + summa + kurss) JA arvutatud EUR-i. EUR = ARVUTUSBAAS: eur_cents = round(original_cents / fx_rate).
-- Kursi allikas = arvel olev kurss (salvestatud); raamatupidaja otsustab KMD-kursi eraldi (märgitud ekspordis).
--
-- KM: 0% pöördmaksustamine (reverse charge) — tarnija-konstant (config/suppliers.yaml → getSupplierTax),
-- MITTE dokumendi-väli. Kõik *_cents = KM-ta neto.
--
-- Rakenda KÄSITSI (docker cp + psql -f, ON_ERROR_STOP=1) stack-luku all. Idempotent.

BEGIN;

CREATE TABLE IF NOT EXISTS xl_supplier_document (
  id                      text PRIMARY KEY,
  order_id                text NOT NULL,
  supplier_slug           text NOT NULL,
  doc_type                text NOT NULL CHECK (doc_type IN ('invoice','credit_note')),
  doc_no                  text NOT NULL,                      -- tarnija dokumendi number (arve/kreeditarve)
  doc_date                date,                               -- dokumendi kuupäev (arvel)
  currency                text NOT NULL DEFAULT 'EUR',        -- ISO-kood (CZK, EUR…)
  fx_rate                 numeric(18,6) NOT NULL DEFAULT 1,   -- original ÷ fx_rate = EUR (CZK/EUR = 24.2477)
  net_original_cents      bigint NOT NULL DEFAULT 0,          -- TOODETE neto orig-valuutas (enne special discount'i)
  net_eur_cents           bigint NOT NULL DEFAULT 0,          -- = round(net_original / fx_rate)
  shipping_original_cents bigint NOT NULL DEFAULT 0,          -- TARNE neto orig-valuutas
  shipping_eur_cents      bigint NOT NULL DEFAULT 0,
  discount_original_cents bigint NOT NULL DEFAULT 0,          -- "Special discount" orig (positiivne = vähendab netot)
  discount_eur_cents      bigint NOT NULL DEFAULT 0,
  ref_doc_no              text,                               -- kreeditarvel: viide algarve doc_no-le
  created_at              timestamptz NOT NULL DEFAULT now(),
  created_by              text
);

-- Sama dokumenti ei sisestata kaks korda (idempotentne UPSERT võti).
CREATE UNIQUE INDEX IF NOT EXISTS uq_xl_supplier_document_no
  ON xl_supplier_document (supplier_slug, doc_no);
-- Efektiivse kulu arvutus (kõik ühe tellimuse-tarnija dokumendid).
CREATE INDEX IF NOT EXISTS ix_xl_supplier_document_order
  ON xl_supplier_document (order_id, supplier_slug);

COMMIT;
