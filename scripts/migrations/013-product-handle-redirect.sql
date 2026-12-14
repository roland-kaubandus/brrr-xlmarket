-- Migration 013: product_handle_redirect (P11, 2026-12-14)
-- Toote-handle MUUTUMISE 301 (/toode/{vana} → /toode/{uus}). Eri nimeruum kui:
--   * slug_redirect       (from_slug = KATEGOORIA-handle → kategooria, /kategooriad/ + /haru/)
--   * product_redirect    (from_handle = toote-handle → KATEGOORIA, soft-kustutatud >365p toode)
--   * product_handle_redirect (SEE) = from_handle = toote-handle → UUS TOOTE-handle (/toode/)
--
-- MIKS eraldi tabel (mitte slug_redirect): slug_redirect.from_slug on kategooria-handle ja
-- middleware rakendab teda AINULT /kategooriad/ + /haru/ segmentidele — toote-handle sinna
-- pandud oleks surnud kood (/toode/ ei matchi). Sama põhjus kui 003-product-redirect.
--
-- KUTSUJA: split-spu-groups.mjs (SPU-splitt muudab toote handle'it) kirjutab SIIA, läbi
-- scripts/lib/slug-redirect.mjs#recordProductHandleRedirect (HARD RULE #5 SSoT). Iga tulevane
-- toote re-slug sama tee. Middleware productHandleRedirect() loeb generated-JSON productHandleRedirects.
-- Pööratav: rida kustutades URL läheb taas otse (või 404, kui vana toode kadunud).
-- Idempotentne.

BEGIN;

CREATE TABLE IF NOT EXISTS product_handle_redirect (
  from_handle  TEXT PRIMARY KEY,                 -- vana toote handle (/toode/{from_handle})
  to_handle    TEXT NOT NULL,                    -- uus toote handle (/toode/{to_handle})
  reason       TEXT NOT NULL DEFAULT 'reslug',   -- 'reslug' | 'merge' (SPU-splitt)
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT product_handle_redirect_no_self CHECK (from_handle <> to_handle)
);

CREATE INDEX IF NOT EXISTS idx_product_handle_redirect_to ON product_handle_redirect(to_handle);

COMMIT;
