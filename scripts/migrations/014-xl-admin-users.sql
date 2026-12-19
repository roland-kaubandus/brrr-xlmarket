-- Migration 014: xl_admin_user — XL Admini päris-kasutajad + rollid (B.5).
-- Kasutab: backend/src/api/admin/xl-users/route.ts (list/create/edit),
--          backend/src/api/admin/xl-users/verify/route.ts (login-kontroll),
--          storefront/app/api/admin-session/login/route.ts (DB-verify proxy kaudu).
--
-- MIKS MIGRATSIOON: prod (cutover) peab selle saama automaatselt. Kanooniline skeem
-- elab SIIN; backend-route EI loo tabelit vaikselt (puuduv tabel = SELGE viga).
-- Idempotentne (IF NOT EXISTS) — ohutu korduvjooksuks.
--
-- ROLLID (Tarmo 2026-12-19):
--   admin → kõik (kasutajate+rollide haldus, tagastused, raha-refund, tellimused)
--   ladu  → väljastus, tagastuse-vastuvõtt (linnukesed: saabunud/vastab/seisukord)
--   müük  → tellimuste ülevaade, kliendid, RMA ülevaade (EI refund)
--
-- PAROOL: scrypt (Node crypto, 0 sõltuvust) — vorming 'scrypt$<N>$<saltHex>$<hashHex>'
--   (vt backend/src/lib/password-hash.ts). password_hash EI OLE kunagi logis/raportis.
--
-- ENV-LOGIN (tarmo@naissaar.eu) JÄÄB hädaabi-sisenemiseks ka pärast DB-kasutajaid
--   (roll 'admin', kanal 'emergency-env') — iga kasutus → action-log + Telegram.
--   DB-kasutajad = igapäevatöö; env = turvavõrk (HARD RULE #6).

BEGIN;

CREATE TABLE IF NOT EXISTS xl_admin_user (
  id            text PRIMARY KEY,            -- 'xau_' + nanoid
  email         text NOT NULL,
  password_hash text NOT NULL,               -- scrypt$N$salt$hash (EI paljastata)
  role          text NOT NULL,               -- 'admin' | 'ladu' | 'müük'
  name          text,                        -- kuvanimi (nt "Mari Maasikas")
  active        boolean NOT NULL DEFAULT true,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  created_by    text,                        -- looja e-post (actor_detail)
  last_login_at timestamptz,
  CONSTRAINT xl_admin_user_role_chk CHECK (role IN ('admin', 'ladu', 'müük'))
);

-- Email unikaalne (case-insensitive) AKTIIVSETE seas — deaktiveeritu ei blokeeri taasloomist.
CREATE UNIQUE INDEX IF NOT EXISTS uq_xl_admin_user_email_ci
  ON xl_admin_user (lower(email));

COMMIT;
