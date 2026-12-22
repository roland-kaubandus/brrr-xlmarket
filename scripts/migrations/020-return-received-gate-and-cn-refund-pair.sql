-- 020-return-received-gate-and-cn-refund-pair.sql
-- Intsident 2026-12-22 (#49/#9). Kaks DB-tasandi kõva invarianti (server-väravad route'ides on
-- PRIMAARSED + annavad puhta eestikeelse UX-i; need triggerid on VIIMANE kaitse ka Medusa /app-i
-- kaudu). Täiendab 019-t (topelt-raha + tühistatud-tagastus).
--
--   (C) xl_guard_review_received — JÄRJEKORRA-VÄRAV.
--       Blokeerib xl_return_review INSERT/UPDATE, kui salvestatakse OTSUS (matches = Vastab/Ei vasta
--       VÕI disposition = kauba saatus) ENNE, kui tagastus on SAABUNUKS märgitud (return.received_at
--       IS NULL). Puhas seisukord/märkus ilma otsuseta on lubatud.
--       JUUR: #9 sai "Vastab (kinnitatud)" + kreeditarve, kuigi "Saabus" oli märkimata ("Avatud").
--       UI otsusenupud ei olnud received-väravaga → Vastab klikitav enne vastuvõttu.
--       OHUTUS: ei jõusta, kui NEW.matches JA NEW.disposition on mõlemad NULL (nt ainult condition_ok).
--
--   (D) xl_guard_credit_note_refund_pair — KREEDITARVE ⟺ REFUND PAARIREEGEL (Tarmo: "kumbki ei tohi
--       olla ilma teiseta"). Blokeerib credit_note_number INSERT'i, kui sama tagastuse (return_id)
--       kohta EI ole montonio_refund rida staatusega 'pending' VÕI 'confirmed'.
--       JUUR: tõestatud #24/#49 — 7/7 kreeditarvel puudus edukas refund (3 failed + 4 refund puudu).
--       Montonio-refund KEELDUS (failed) → kreeditarvet EI tohi väljastada; manuaal-hüvitis →
--       refund-route kirjutab 'pending' manuaal-rea ENNE kreeditarvet (paar püsib).
--       OHUTUS: INSERT-only (olemasolevaid test-kreeditarveid ei puuduta); kui mõni legitiimne voog
--       seda riivaks → DROP TRIGGER trg_xl_guard_credit_note_refund_pair ON credit_note_number;
--
-- Idempotentne (CREATE OR REPLACE + DROP TRIGGER IF EXISTS). Rakendus: stack-luku all docker cp + psql -f.
-- Tagasipööratav (DROP TRIGGER kommentaarides).

BEGIN;

-- (C) otsust ei salvestata enne saabumist ---------------------------------------------------------
CREATE OR REPLACE FUNCTION xl_guard_review_received() RETURNS trigger AS $$
DECLARE
  v_received timestamptz;
  v_display  int;
BEGIN
  -- Ainult OTSUSE salvestamisel (matches või disposition esitatud). Muidu (ainult seisukord/märkus) luba.
  IF NEW.matches IS NULL AND NEW.disposition IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT r.received_at, r.display_id INTO v_received, v_display
    FROM "return" r WHERE r.id = NEW.return_id;

  -- Tundmatu tagastus → ära sekku (muud väravad katavad).
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF v_received IS NULL THEN
    RAISE EXCEPTION 'XL_RETURN_NOT_RECEIVED: tagastus #% pole saabunuks märgitud — otsust (Vastab/Ei vasta/kauba saatus) salvestada ei saa', COALESCE(v_display::text, NEW.return_id)
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_xl_guard_review_received ON xl_return_review;
CREATE TRIGGER trg_xl_guard_review_received
  BEFORE INSERT OR UPDATE ON xl_return_review
  FOR EACH ROW EXECUTE FUNCTION xl_guard_review_received();

-- (D) kreeditarve ⟺ refund paar --------------------------------------------------------------------
CREATE OR REPLACE FUNCTION xl_guard_credit_note_refund_pair() RETURNS trigger AS $$
BEGIN
  IF NEW.return_id IS NULL THEN
    RETURN NEW; -- ilma tagastuseta kreeditarve (nt käsitsi) → ära jõusta siin
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM montonio_refund mr
     WHERE mr.idempotency_key = NEW.return_id
       AND mr.status IN ('pending', 'confirmed')
  ) THEN
    RAISE EXCEPTION 'XL_CREDIT_NOTE_WITHOUT_REFUND: kreeditarvet (tagastus %) ei saa väljastada — pole aktiivset raha-tagastust (pending/confirmed). Montonio keeldus või refund puudub.', NEW.return_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_xl_guard_credit_note_refund_pair ON credit_note_number;
CREATE TRIGGER trg_xl_guard_credit_note_refund_pair
  BEFORE INSERT ON credit_note_number
  FOR EACH ROW EXECUTE FUNCTION xl_guard_credit_note_refund_pair();

COMMIT;
