-- Migration 016: montonio_refund — RAHA-tagastuste ledger (idempotentne, B.6 refund-turvalisus).
-- Kasutab: backend/src/lib/refund-ledger.ts (performRefund SSoT),
--          backend/src/modules/montonio/service.ts (webhook refundToken → confirm/fail),
--          scripts/refund-reconcile.mjs (igapäevane Montonio↔DB võrdlus).
--
-- MIKS MIGRATSIOON: prod (cutover) peab selle saama automaatselt. Kanooniline skeem elab SIIN;
--   lib EI loo tabelit vaikselt (ensureSchema on ainult dev-mugavuse varukaitse, mitte SSoT).
--
-- ⭐ EESMÄRK — TOPELT-REFUNDI VÄLTIMINE (Tarmo 2026-12-19, CRITICAL):
--   iga raha-tagastus = ÜKS rida, võtmega `idempotency_key` (= refund-PÄRINGU ID:
--   tagastuse return_id, või eraldi hüvitise oma ID). Sama võti kordub → NO-OP, EI teist refundi.
--   Montonio ISE dedupeerib sama idempotencyKey järgi (400 "already has refund with same
--   idempotency key") → topelt-kaitse: meie ledger (väldib üleliigse API-kutse) + Montonio (lõplik).
--
-- STAATUS-ELUTSÜKKEL:
--   pending   = Montonio refund LOODUD (Montonio status PENDING/PROCESSING), ootab webhook'i.
--   confirmed = webhook refundStatus=SUCCESSFUL (VÕI reconcile kinnitas Montoniost).
--   failed    = Montonio REJECTED/CANCELED, või meie kutse viskas vea (lubab uuesti-proovimist).
--
-- KRAHHI-OHUTUS: rida märgitakse 'pending' + commit ENNE Montonio-kutset (claim on püsiv).
--   Kui protsess sureb kutse ajal → kordus näeb 'pending' → NO-OP (EI kutsu teist korda).
--   Reconcile (refund-reconcile.mjs) lahendab kinni-jäänud pending'i Montonio tõe vastu.

BEGIN;

CREATE TABLE IF NOT EXISTS montonio_refund (
  idempotency_key      text PRIMARY KEY,          -- = refund-päringu ID (return_id | hüvitise ID)
  order_id             text,                       -- Medusa tellimuse id (reconcile/vaade)
  payment_uuid         text NOT NULL,              -- Montonio order uuid (= makse)
  amount_cents         int  NOT NULL,              -- MINOR units (sendid) — Medusa-ühtsus
  currency             text NOT NULL DEFAULT 'EUR',
  reason               text,                       -- 'return' | 'goodwill' | vms
  status               text NOT NULL DEFAULT 'pending',  -- pending | confirmed | failed
  montonio_refund_uuid text,                       -- Montonio refund uuid (vastusest/webhook'ist)
  montonio_response    jsonb,                       -- toor-vastus / viimane webhook payload (EI saladusi)
  error                text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  confirmed_at         timestamptz
);

CREATE INDEX IF NOT EXISTS idx_montonio_refund_order
  ON montonio_refund (order_id);

CREATE INDEX IF NOT EXISTS idx_montonio_refund_status
  ON montonio_refund (status);

CREATE INDEX IF NOT EXISTS idx_montonio_refund_mref
  ON montonio_refund (montonio_refund_uuid);

CREATE INDEX IF NOT EXISTS idx_montonio_refund_pay
  ON montonio_refund (payment_uuid);

COMMIT;
