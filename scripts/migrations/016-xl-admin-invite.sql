-- Migration 016: xl_admin_user kutse + parooli-taastuse voog (B.5 jätk, 2026-12-19).
-- Kasutab: backend/src/api/admin/xl-users/{route,invite,set-password,invite-info}.ts,
--          storefront /admin-konto (avalik parooli-seadmise leht ühekordse tokeniga).
--
-- MIKS: HARD RULE #8 — Claude Code EI sea KUNAGI inimese parooli. Lahendus: admin loob
--   kasutaja-kirje (e-post + roll) ILMA paroolita → genereerib ühekordse kutse-tokeni →
--   iga INIMENE seab ise oma parooli lingilt. Sama mehhanism = parooli-taastus (unustatud
--   parool → uus ühekordne link). Skaleerub (HARD RULE #6): töötajad onboard'ivad end ise.
--
-- TURVALISUS (HARD RULE #11): salvestatakse AINULT tokeni sha256-räsi (invite_token_hash),
--   MITTE token ise. Token nähakse ÜHE korra (loomis-vastuses) → läheb lingi sisse → kaob.
--   Räsi-põhine otsing → 32-baidist tokenit ei saa brute-force'ida.
--
-- Idempotentne (IF NOT EXISTS / DROP NOT NULL on ohutu korduvalt).

BEGIN;

-- Kutsutud (veel aktiveerimata) kasutajal pole veel parooli → password_hash võib olla NULL.
ALTER TABLE xl_admin_user ALTER COLUMN password_hash DROP NOT NULL;

-- Ühekordse tokeni räsi + aegumine + otstarve ('invite' | 'reset').
ALTER TABLE xl_admin_user ADD COLUMN IF NOT EXISTS invite_token_hash text;
ALTER TABLE xl_admin_user ADD COLUMN IF NOT EXISTS invite_expires_at  timestamptz;
ALTER TABLE xl_admin_user ADD COLUMN IF NOT EXISTS invite_purpose     text;
ALTER TABLE xl_admin_user ADD COLUMN IF NOT EXISTS invite_created_at  timestamptz;

-- Tokeni-otsing käib räsi järgi → indeks (osaline: ainult aktiivsed kutsed).
CREATE INDEX IF NOT EXISTS idx_xl_admin_user_invite_hash
  ON xl_admin_user (invite_token_hash)
  WHERE invite_token_hash IS NOT NULL;

COMMIT;
