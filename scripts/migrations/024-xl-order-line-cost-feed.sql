-- 024-xl-order-line-cost-feed.sql — FEED-hind + arve-hind cost_net reale (Tarmo 2026-12-24).
--
-- MIKS: 023 cost_net oli ainult tagasiarvutus (≈ derived) või stored margin. Tarmo: salvesta
-- tellimuse hetkel VEVOR feed'i PÄRIS ostuhind (feed-cache priceEur), mitte tagasiarvutus. Väli
-- hiljem ka "tegelik ostuhind arvelt" jaoks (hankevoog tuleb pärast tarnija vastust).
-- Märgid kuvamisel: ⤓ feed-hind · ✓ arvelt · ≈ hinnang.
--
-- Rakenda KÄSITSI (docker cp + psql -f, ON_ERROR_STOP=1) stack-luku all. Idempotent.

BEGIN;

ALTER TABLE xl_order_line_cost
  ADD COLUMN IF NOT EXISTS feed_price_eur_cents    integer,  -- tarnija feed MAP toores (⤓ tõend); NULL kui feed'ist ei leitud
  ADD COLUMN IF NOT EXISTS feed_cost_net_cents     integer,  -- cost_net feed-hinnast (allahindlus + source-KM maha); NULL kui feed puudu
  ADD COLUMN IF NOT EXISTS invoice_cost_net_cents  integer,  -- ✓ tegelik ostuhind arvelt (hankevoog, NULL kuni hangitud)
  ADD COLUMN IF NOT EXISTS cost_source             text;     -- efektiivne allikas: invoice | feed | derived | ambiguous | unknown

-- Täida cost_source olemasolevatele ridadele margin_source järgi (feed/invoice puudusid 023-s).
UPDATE xl_order_line_cost
  SET cost_source = COALESCE(cost_source, margin_source)
  WHERE cost_source IS NULL;

COMMIT;
