#!/usr/bin/env bash
# inv-inventory-levels.sh — INVARIANT (SSoT): iga AVALDATUD toote iga variant on OSTETAV.
#
# Iga published-toote variandi inventory_item'il PEAB olema inventory_level. Kui puudub,
# Medusa cart add-line-item → HTTP 400 "sales channel ... not associated with stock location"
# → toode on kataloogis nähtav AGA ostmatu (vaikne müügikadu). Juur 2026-12-10: HARD RULE #5
# hook puudus import-torus. Kaitse nüüd: sünni-hook (import-new-drafts.mjs) + öine reconcile
# (sync-medusa-inventory.mjs). SEE skript = regressiooni-värav, üks SSoT kahele kutsujale
# (weekly-qa.sh + launch-gate). Fikseeritud numbrita: nõuab TÄPSELT 0 puuduvat.
#
# READ-ONLY (ainult SELECT) → EI võta stack-lukku (HARD RULE #9).
#
# KASUTUS:  scripts/inv-inventory-levels.sh [--telegram]
# VÄLJUND:  stdout "MISSING=<n>"; exit 0 kui 0 puudu, 1 kui >0 puudu, 2 kui DB kättesaamatu.
set -uo pipefail
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

WANT_TG=0
[ "${1:-}" = "--telegram" ] && WANT_TG=1

ENV_FILE="${PIPELINE_ENV_FILE:-/opt/eumotors-tasks/.env}"
DB_USER="${PGUSER:-xlmarket}"
DB_NAME="${PGDATABASE:-xlmarket}"

tg() {
  [ "$WANT_TG" = 1 ] || return 0
  local tok chat
  tok="$(grep -E '^TELEGRAM_BOT_TOKEN=' "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"'"'"' ')"
  chat="$(grep -E '^TELEGRAM_CHAT_ID=' "$ENV_FILE" 2>/dev/null | head -1 | cut -d= -f2- | tr -d '"'"'"' ')"
  [ -n "$tok" ] && [ -n "$chat" ] || return 0
  curl -s -m 20 -X POST "https://api.telegram.org/bot$tok/sendMessage" \
    --data-urlencode "chat_id=$chat" --data-urlencode "text=$1" -o /dev/null || true
}

DB="$(docker ps --format '{{.Names}}' | grep -E 'db-k33g|postgres-k33g' | head -1)"
if [ -z "$DB" ]; then
  echo "MISSING=? (db-konteiner puudub)"
  tg "⚠️ inv-level: db-konteinerit ei leitud — invariant SKIP"
  exit 2
fi

SQL="SELECT count(*) FROM product_variant v
  JOIN product p ON p.id=v.product_id AND p.deleted_at IS NULL AND p.status='published'
  JOIN product_variant_inventory_item pvii ON pvii.variant_id=v.id
  JOIN inventory_item ii ON ii.id=pvii.inventory_item_id AND ii.deleted_at IS NULL
  LEFT JOIN inventory_level il ON il.inventory_item_id=ii.id AND il.deleted_at IS NULL
  WHERE v.deleted_at IS NULL AND il.id IS NULL;"

MISSING="$(docker exec -i "$DB" psql -U "$DB_USER" -d "$DB_NAME" -tA -c "$SQL" 2>/dev/null | tr -d '[:space:]')"

if ! [[ "$MISSING" =~ ^[0-9]+$ ]]; then
  echo "MISSING=? (päring ebaõnnestus)"
  tg "⚠️ inv-level: DB-päring ebaõnnestus — invariant ei saanud kontrollida"
  exit 2
fi

echo "MISSING=$MISSING"
if [ "$MISSING" -eq 0 ]; then
  echo "OK — kõigil avaldatud variantidel on inventory_level"
  exit 0
fi

echo "FAIL — $MISSING avaldatud varianti ILMA inventory_level'ita = OSTMATUD"
tg "🔴 inv-level invariant: $MISSING avaldatud varianti ILMA inventory_level'ita = OSTMATUD (cart 400). Jooksuta: scripts/backfill-inventory-levels.sh --execute"
exit 1
