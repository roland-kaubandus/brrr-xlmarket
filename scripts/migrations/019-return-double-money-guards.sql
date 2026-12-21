-- 019-return-double-money-guards.sql — TAGASTUSTE TOPELT-RAHA + TÜHISTATUD-TAGASTUSE kõva invariant.
--
-- Intsident 2026-12-21 (#49/#24). Kaks DB-tasandi kaitset (server-väravad route'ides on PRIMAARSED
-- + annavad puhta eestikeelse UX-i; need triggerid on VIIMANE kaitse ka Medusa /app-i kaudu):
--
--   (A) xl_guard_return_item_qty — TOPELT-TAGASTUSE/TOPELT-KREEDITARVE floor.
--       Blokeerib return_item INSERT'i, kui kumulatiivne tagastatav kogus mitte-tühistatud
--       tagastustes ületaks väljastatud koguse (order_item.fulfilled_quantity, kehtiv versioon).
--       JUUR: Medusa natiiv-guard kontrollib AINULT pending requested ≤ fulfilled (MITTE kumulatiivset).
--       Vastuvõetud tagastuse järel (requested→0) saaks uut nõuda → 2× kreeditarve (tõestatud #24:
--       order_item v6 return_received=2 vs fulfilled=1 → KR-00001 + KR-00002).
--       OHUTUS: INSERT-only (ei sekku receive-update'i); fulfilled teadmata/0 → ei jõusta
--       (väldi legitiimsete erivoogude katkestamist); soft-deleted return_item'id välja arvatud.
--       Tagasipööratav: DROP TRIGGER (allpool kommentaaris).
--
--   (B) xl_guard_review_not_canceled — TÜHISTATUD-TAGASTUSE ülevaatuse-lukk (MEIE tabel).
--       Blokeerib xl_return_review INSERT/UPDATE, kui sihttagastus on tühistatud.
--       JUUR: tühistatud #10 näitas UI-s aktiivseid nuppe → Saabus+Vastab salvestati tühistatule.
--       DELETE EI ole blokeeritud → #49 korrastus (orb-review kustutus) toimib.
--
-- MÄRKUS (HARD RULE: Medusa core versioonitabelite trigger = risk): returned-qty-floor jõustatakse
-- return_item peal AINULT selgelt-illegaalsel kumulatiivsel ületusjuhul, defensiivselt (null-fulfilled
-- skip). Kui mõni legitiimne Medusa-voog (nt vahetus) seda eksikombel riivaks → DROP TRIGGER
-- trg_xl_guard_return_item_qty ON return_item;  (server-värav jääb ikka kaitseks).
--
-- Idempotentne (CREATE OR REPLACE + DROP TRIGGER IF EXISTS). Rakendus: stack-luku all docker cp + psql -f.

BEGIN;

-- (A) returned-qty ≤ fulfilled (kumulatiivne) ----------------------------------------------------
CREATE OR REPLACE FUNCTION xl_guard_return_item_qty() RETURNS trigger AS $$
DECLARE
  v_order_id  text;
  v_fulfilled numeric;
  v_existing  numeric;
BEGIN
  SELECT r.order_id INTO v_order_id FROM "return" r WHERE r.id = NEW.return_id;
  IF v_order_id IS NULL THEN
    RETURN NEW; -- tundmatu tagastus → ära sekku
  END IF;

  -- Väljastatud kogus (max version = kehtiv seis).
  SELECT oi.fulfilled_quantity INTO v_fulfilled
    FROM order_item oi
   WHERE oi.order_id = v_order_id AND oi.item_id = NEW.item_id
   ORDER BY oi.version DESC NULLS LAST
   LIMIT 1;

  -- fulfilled teadmata/0 → ära jõusta (väldi legitiimsete erivoogude katkestamist).
  IF v_fulfilled IS NULL OR v_fulfilled <= 0 THEN
    RETURN NEW;
  END IF;

  -- Juba nõutud kogus mitte-tühistatud tagastustes (ilma NEW-ta; soft-deleted välja).
  SELECT COALESCE(SUM(ri.quantity), 0) INTO v_existing
    FROM return_item ri
    JOIN "return" r ON r.id = ri.return_id
   WHERE r.order_id = v_order_id
     AND ri.item_id = NEW.item_id
     AND r.canceled_at IS NULL
     AND ri.deleted_at IS NULL;

  IF v_existing + COALESCE(NEW.quantity, 0) > v_fulfilled THEN
    RAISE EXCEPTION 'XL_RETURN_QTY_EXCEEDS_FULFILLED: rida % — kumulatiivne tagastatav kogus (% + %) ületab väljastatud koguse (%)',
      NEW.item_id, v_existing, NEW.quantity, v_fulfilled
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_xl_guard_return_item_qty ON return_item;
CREATE TRIGGER trg_xl_guard_return_item_qty
  BEFORE INSERT ON return_item
  FOR EACH ROW EXECUTE FUNCTION xl_guard_return_item_qty();

-- (B) tühistatud tagastusel pole ülevaatust (meie tabel) -----------------------------------------
CREATE OR REPLACE FUNCTION xl_guard_review_not_canceled() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "return" r WHERE r.id = NEW.return_id AND r.canceled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'XL_RETURN_CANCELED: tagastus % on tühistatud — ülevaatust salvestada ei saa', NEW.return_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_xl_guard_review_not_canceled ON xl_return_review;
CREATE TRIGGER trg_xl_guard_review_not_canceled
  BEFORE INSERT OR UPDATE ON xl_return_review
  FOR EACH ROW EXECUTE FUNCTION xl_guard_review_not_canceled();

COMMIT;
