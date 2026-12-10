#!/usr/bin/env bash
# backfill-inventory-levels.sh — ühekordne BACKFILL: loo PUUDUV inventory_level kõigile
# feed-managed variantidele (published+draft), millel level puudub.
#
# JUURPÕHJUS (2026-12-10): aprilli backfill lõi level'id, HOOK puudus (HARD RULE #5) → iga hiljem
# imporditud toode sai inventory_item ILMA level'ita → cart add-line-item HTTP 400 → ostmatu.
# See skript = BACKFILL-POOL. HOOK-pool: import-new-drafts.mjs (sünni-hook) + sync-medusa-inventory.mjs
# (öine ise-tervendav reconcile). KÕIK kolm kasutavad SAMA transformi lib/feed-stock.mjs#deriveStockedQty.
#
# KOGUS (Tarmo 2026-12-10): feed annab PÄRIS koguse → see; 100 ainult boolean-in-stock; OOS → 0.
#
# TEOSTUS = sama kood mis öine reconcile (sync-medusa-inventory.mjs execute) — üks runner, ei lahkne.
# STACK-LUKK (HARD RULE #9): võtab luku; deploy ootab/keeldub. UNDO: loodud level-id'd faili.
#
# Kasutus:  scripts/backfill-inventory-levels.sh [--execute]   (vaikimisi DRY)
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
EXECUTE=0; [ "${1:-}" = "--execute" ] && EXECUTE=1

ENV_FILE="${PIPELINE_ENV_FILE:-/opt/eumotors-tasks/.env}"
[ -f "$ENV_FILE" ] && { set -a; . "$ENV_FILE"; set +a; }
NOTIFY="$ROOT/scripts/lib/notify-telegram.sh"

# KRIITILINE: PIN k33g (staging) — EI tohi KUNAGI uo28 (prod) peal joosta. Node-skript jookseb
# medusa-konteineri SEES ja ühendub SELLE konteineri DATABASE_URL-iga → vale konteiner = prod-write
# (HARD RULE #12). `^medusa` ilma suffiksita võib docker-ps järjekorras valida uo28 → KEELATUD.
MEDUSA_NAME="$(docker ps --format '{{.Names}}' | grep '^medusa-k33g' | grep -v worker | head -1 || true)"
DB_NAME="$(docker ps --format '{{.Names}}' | grep '^db-k33g' | head -1 || true)"
[ -n "$MEDUSA_NAME" ] || { echo "❌ medusa-k33g (staging) konteinerit ei leitud — KATKESTAN (ei riski prod-iga)"; exit 1; }
[ -n "$DB_NAME" ] || { echo "❌ db-k33g konteinerit ei leitud"; exit 1; }
case "$MEDUSA_NAME" in *uo28*) echo "❌ valitud konteiner on uo28 (PROD) — KATKESTAN"; exit 1;; esac
echo "  konteiner (staging, pinned): $MEDUSA_NAME · db: $DB_NAME"

dbq() { docker exec -i "$DB_NAME" psql -U xlmarket -d xlmarket -tA -v ON_ERROR_STOP=1 -c "$1"; }

# Kopeeri PRAEGUNE host-skript konteinerisse ja jooksuta SEDA (mitte baked image'i oma).
# MIKS: kui image on vana (deploy tegemata), /app/scripts/ sisaldab vana INNER-JOIN loogikat →
# backfill looks VAIKSELT 0 level'it (false-OK). Kopeerime /app alla, et node_modules (pg) resolvub.
CTMP="/app/scripts/.inv-backfill"
sync_in_container() {  # $1 = lisaargumendid (nt --dry-run)
  docker exec "$MEDUSA_NAME" mkdir -p "$CTMP/lib"
  docker cp "$ROOT/backend/scripts/sync-medusa-inventory.mjs" "$MEDUSA_NAME:$CTMP/sync-medusa-inventory.mjs"
  docker cp "$ROOT/backend/scripts/lib/feed-stock.mjs" "$MEDUSA_NAME:$CTMP/lib/feed-stock.mjs"
  docker exec -e FEED_CACHE_PATH=/data/vevor-feed-cache.json -e UNDO_FILE=/tmp/inv-level-undo.txt \
    "$MEDUSA_NAME" node "$CTMP/sync-medusa-inventory.mjs" $1
}
MISSING_SQL="SELECT count(*) FROM product_variant v
  JOIN product p ON p.id=v.product_id AND p.deleted_at IS NULL AND p.status IN ('published','draft')
  JOIN product_variant_inventory_item pvii ON pvii.variant_id=v.id
  JOIN inventory_item ii ON ii.id=pvii.inventory_item_id AND ii.deleted_at IS NULL
  LEFT JOIN inventory_level il ON il.inventory_item_id=ii.id AND il.deleted_at IS NULL
  WHERE v.deleted_at IS NULL AND il.id IS NULL
    AND (p.metadata->>'vevor_sku') IS NOT NULL AND trim(p.metadata->>'vevor_sku')=trim(v.sku)"

echo "=== BACKFILL inventory_level ($([ $EXECUTE = 1 ] && echo EXECUTE || echo DRY)) ==="
BEFORE="$(dbq "$MISSING_SQL" | tr -d '[:space:]')"
echo "  puuduva-leveliga feed-managed variante ENNE: $BEFORE"

if [ "$EXECUTE" != "1" ]; then
  echo "  [DRY] sync-medusa-inventory.mjs --dry-run (host-koodiga konteineris):"
  sync_in_container "--dry-run" 2>&1 | sed 's/^/    /'
  echo "  DRY — ei kirjutanud. Käivita --execute'ga."
  exit 0
fi

# ── STACK-LUKK (DB-write; deploy ei tohi samal ajal) ──
source "$ROOT/scripts/lib/stack-lock.sh"
xl_lock_acquire "backfill-inventory-levels" "${XL_DBWRITE_WAIT_S:-1200}" \
  || { echo "❌ stack-lukk hõivatud (deploy käib?) — backfill KEELDUB."; exit 1; }
trap 'xl_lock_release' EXIT INT TERM

TS="$(date -u +%Y%m%dT%H%M%S)"
UNDO_HOST="$ROOT/reports/backups/inventory-level-backfill-undo-$TS.txt"
mkdir -p "$ROOT/reports/backups"

echo "  → execute (loob puuduvad level'id, kogus=deriveStockedQty):"
set +e
sync_in_container "" 2>&1 | tee /tmp/backfill-inv.out | sed 's/^/    /'
RC=${PIPESTATUS[0]}
set -e
docker cp "$MEDUSA_NAME:/tmp/inv-level-undo.txt" "$UNDO_HOST" 2>/dev/null || true
CREATED=0; [ -f "$UNDO_HOST" ] && CREATED="$(grep -c . "$UNDO_HOST" || echo 0)"

AFTER="$(dbq "$MISSING_SQL" | tr -d '[:space:]')"
echo "  puuduva-leveliga feed-managed variante PÄRAST: $AFTER (oli $BEFORE)"
echo "  loodud level'id: $CREATED · undo-fail: $UNDO_HOST"
echo "  UNDO:  cat '$UNDO_HOST' | docker exec -i $DB_NAME psql -U xlmarket -d xlmarket -c \"DELETE FROM inventory_level WHERE id = ANY(string_to_array(trim(pg_read_file('...')),E'\\n'))\"  (või: WHERE id IN (<id-d>))"

MSG="📦 Backfill inventory_level ($([ $RC = 0 ] && echo OK || echo \"rc=$RC\"))
  puuduvaid ENNE: $BEFORE → PÄRAST: $AFTER
  loodud level'id: $CREATED
  undo: reports/backups/inventory-level-backfill-undo-$TS.txt
  (juurpõhjus: HARD RULE #5 hook puudus → nüüd sünni-hook + öine reconcile torus)"
[ -x "$NOTIFY" ] && "$NOTIFY" "$MSG" || true

if [ "$RC" != "0" ]; then echo "❌ sync-medusa-inventory rc=$RC"; exit "$RC"; fi
echo "✅ backfill valmis."
