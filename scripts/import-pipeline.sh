#!/usr/bin/env bash
# import-pipeline.sh — FEED IMPORT-PIPELINE orchestraator (HOST-run, k33g).
#
# Ahel (committed disain reports/cron-wiring-kaardistus.md):
#   [1] cache-refresh      — download + build-cache + stamp + churn/OOS   (KONTEINER: refresh-feed-cache.sh)
#   [2] (osa [1]-st: stock/churn→OOS + reindeks juba refresh'is)
#   [3] IMPORT-NEW         — AINULT uued SKU-d → draft, KATEGOORIATA        (⚠️ OTSUS — vt allpool)
#   [3.5] TITLE-STRIP      — brändi-prefiks maha (delta) ENNE classify      (HOST: pipeline-strip-titles.mjs)
#   [4] CLASSIFY           — Opus propose-not-create, olemas-L3 auto        (HOST: pipeline-classify.mjs)
#   [5] PRICE              — computeRetail; HIND=ainus SSoT-erand           (HOST: pipeline-reprice.mjs)
#   [6] SPEC               — Haiku spec-ekstrakt L3-mallist                 (HOST: spec-extract-skus.mjs)
#   [7] REINDEX            — Meili (uued tooted + hinnad nähtavaks)         (KONTEINER: index-meilisearch.mjs)
#
# MIKS HOST-run: sammud [4][5][6] vajavad ANTHROPIC_API_KEY (ainult hostil /opt/eumotors-tasks/.env)
# ja kirjutavad DB-sse `docker exec db-k33g psql` kaudu (hostil pole pg-porti). Host jääb elus ka
# post-cutover (kaob ainult vana VPS). Sammud [1][2][7] on konteiner-natiivsed (docker exec medusa).
#
# FAIL-LOUD (nagu refresh-feed-cache.sh): iga samm tõestab tulemust; ükski lünk → exit!=0 + Slack.
# DRY vaikimisi — EI kirjuta. --execute lülitab kirjutuse sisse (KÕIK alam-sammud saavad --execute).
#
# Kasutus:
#   scripts/import-pipeline.sh                 # DRY: mõju-raport, EI kirjuta
#   scripts/import-pipeline.sh --execute       # LIVE: import + klassifikatsioon + hind + spec + reindeks
#   IMPORT_CMD="docker exec …" scripts/import-pipeline.sh --execute   # step [3] plug-in (vt OTSUS)
set -euo pipefail

# ── env ──────────────────────────────────────────────────────────────────────
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
ENV_FILE="${PIPELINE_ENV_FILE:-/opt/eumotors-tasks/.env}"
[ -f "$ENV_FILE" ] && { set -a; . "$ENV_FILE"; set +a; }   # ANTHROPIC_API_KEY, SLACK_WEBHOOK_URL (väärtust EI logi)

EXECUTE=0; [ "${1:-}" = "--execute" ] && EXECUTE=1
MODE=$([ "$EXECUTE" = "1" ] && echo EXECUTE || echo DRY-RUN)
EXFLAG=$([ "$EXECUTE" = "1" ] && echo "--execute" || echo "--dry")

# ── STACK-LUKK (item 1): öine DB-kirjutav pipeline EI tohi käia keset deploy-recreate'i (ega vastupidi).
# Ainult --execute. Ootab kuni 20min kui deploy käib, siis keeldub (öö-aknas deploy't niikuinii pole). ──
if [ "$EXECUTE" = "1" ]; then
  source "$ROOT/scripts/lib/stack-lock.sh"
  xl_lock_acquire "import-pipeline" "${XL_DBWRITE_WAIT_S:-1200}" || { echo "❌ stack-lukk hõivatud (deploy käib?) — pipeline KEELDUB."; exit 1; }
  # NB: release toimub _pipeline_atexit-is (ainus EXIT-trap) — EI tohi siin eraldi `trap … EXIT` seada,
  # sest rida ~57 kirjutaks selle üle (bash trap = asendus, mitte liitmine) → vana leke. Signaalid: stack-lock.sh.
fi

MEDUSA_NAME="$(docker ps --format '{{.Names}}' | grep '^medusa' | head -1 || true)"
DB_NAME="$(docker ps --format '{{.Names}}' | grep '^db-k33g' | head -1 || true)"
SLACK="${SLACK_WEBHOOK_URL:-}"
NOTIFY="$ROOT/scripts/lib/notify-telegram.sh"   # Telegram fail-loud + digest (sama bot/chat = Uptime Kuma)
RUN_START=$(date -u +%s)

# notify → Slack (kui webhook seatud) + Telegram (kui bot/chat seatud). Kumbki puudu → vaikselt vahele.
slack() {
  [ -n "$SLACK" ] && wget -qO- --header="content-type: application/json" \
    --post-data="{\"text\":\"$1\"}" "$SLACK" >/dev/null 2>&1 || true
  [ -x "$NOTIFY" ] && "$NOTIFY" "$1" >/dev/null 2>&1 || true
}
fail() { echo "❌ IMPORT-PIPELINE FAIL [$1]: $2" >&2; slack "❌ XLM import-pipeline FAIL [$1]: $2"; exit "${3:-1}"; }
# ÜKS EXIT-handler: (a) vea-teade kui rc!=0, (b) stack-luku vabastus ALATI (normaalne lõpp + viga).
# Varem oli siin eraldi vea-print-trap, mis kirjutas üle rida ~41 release-trapi → lukk ei vabanenud KUNAGI
# (rc=0 lõpus kustutas `trap - EXIT` kõik). Nüüd üks handler teeb mõlemad; signaalid katab stack-lock.sh.
_pipeline_atexit() {
  local rc=$?
  [ "$rc" -ne 0 ] && echo "❌ import-pipeline KATKES (rc=$rc) $(date -u +%FT%TZ)" >&2
  [ "$EXECUTE" = "1" ] && command -v xl_lock_release >/dev/null 2>&1 && xl_lock_release
}
trap _pipeline_atexit EXIT

echo "=== IMPORT-PIPELINE START ($MODE) $(date -u +%FT%TZ) ==="
echo "  medusa=$MEDUSA_NAME  db=$DB_NAME  root=$ROOT"
[ -n "$DB_NAME" ] || fail "prep" "db-k33g konteinerit ei leitud (docker ps)"
[ -n "$MEDUSA_NAME" ] || fail "prep" "medusa konteinerit ei leitud (docker ps)"
[ "$EXECUTE" = "1" ] && [ -z "${ANTHROPIC_API_KEY:-}" ] && fail "prep" "ANTHROPIC_API_KEY puudub ($ENV_FILE) — sammud [4][6] ei saa jooksta"

dbq() { docker exec -i "$DB_NAME" psql -U xlmarket -d xlmarket -tA -v ON_ERROR_STOP=1 -c "$1"; }

# ── DEFICIT (Fix 2 self-healing, Tarmo 2026-10-14) ───────────────────────────
# Öine LLM-samm töötleb oma DEFICITi (tooted, millel väljund PUUDUB — sh eelmisel ööl kukkunud),
# MITTE ainult selle-öö deltat → kukkunud toode jõuab järele järgmisel ööl ISE (HARD RULE #6).
# Deficit ⊇ delta (uus toode = väljund puudub → sisaldub). READ-ONLY (SSoT scripts/lib/deficit.mjs) → EI luku.
# Krediit = loomulik lagi (suur deficit → rc=3 degrade → jääk järgmine öö). Siin AINULT mõõda + Telegram kui suur.
DEFICIT_WARN_N="${DEFICIT_WARN_N:-1000}"
compute_deficit() {  # $1=step (spec|content|synonyms)  $2=outfile → kirjutab SKU-d faili; kaja: "n ~\$est"
  local step="$1" out="$2" derr n est
  derr=$(node "$ROOT/scripts/lib/deficit.mjs" --step "$step" --out "$out" 2>&1 >/dev/null) \
    || { echo "  ⚠️ deficit($step) arvutus kukkus → samm vahele: $derr" >&2; : > "$out"; return 0; }
  n=$(printf '%s' "$derr" | grep -oE 'DEFICIT_N=[0-9]+' | cut -d= -f2); n=${n:-0}
  est=$(printf '%s' "$derr" | grep -oE 'EST_USD=[0-9.]+' | cut -d= -f2); est=${est:-0}
  echo "  deficit($step): $n toodet · ~\$$est (self-healing: sh eelmistel öödel kukkunud)"
  if [ "$n" -gt "$DEFICIT_WARN_N" ] && [ "$EXECUTE" = "1" ]; then
    slack "⚠️ XLM $step deficit SUUR: $n toodet ootab (~\$$est). Töötleb kuni krediit-degrade → jääk järgmine öö (self-heal). Kui püsib → kontrolli krediiti/backfilli."
  fi
}

# ── KREDIIT-PROBE (LLM-väravate eeltingimus, pipeline'i alguses) ──────────────
# 1-token proov ENNE [4] → seab CREDIT_OK. Väldib 18k×retry ASJATUT API-katset kui krediit juba maas.
# ERISTUS KRIITILINE ("ära aja segamini", Tarmo): krediit maas → DEGRADE (LLM skip, laoseis JÄTKUB);
#   API maas (timeout/5xx) → süsteemne (LLM skip + laoseis JÄTKUB, aga HOIATUS et API katki, mitte krediit).
# Kummalgi juhul laoseis/hind/reindeks EI blokeeru (Tarmo #1 prioriteet: pood uueneb katkestuse ajal).
CREDIT_OK=1; PROBE_STATUS=ok
if [ -n "${ANTHROPIC_API_KEY:-}" ]; then
  node "$ROOT/scripts/credit-probe.mjs" && PROBE_RC=0 || PROBE_RC=$?
  case "$PROBE_RC" in
    0) echo "  💳 probe: krediit OK — LLM-sammud [4][6][6.5][6.55] jooksevad"; CREDIT_OK=1; PROBE_STATUS=ok ;;
    3) echo "  💳 probe: krediit maas — LLM-sammud [4][6][6.5][6.55] SKIP (degrade); laoseis/hind/reindeks JÄTKUB"; CREDIT_OK=0; PROBE_STATUS=credit ;;
    *) echo "  ⚠️ probe: API maas (rc=$PROBE_RC, MITTE krediit) — LLM-sammud SKIP, laoseis JÄTKUB (süsteemne)"; CREDIT_OK=0; PROBE_STATUS=api ;;
  esac
else
  echo "  ⚠️ probe: ANTHROPIC_API_KEY puudub → LLM-sammud [4][6][6.5][6.55] SKIP (degrade)"; CREDIT_OK=0; PROBE_STATUS=api
fi
# ANTI-SPÄMM digest + taastumis-teade (reports/credit-outage.state): 1 teade/päev, mitte igal jooksul
# (õppetund: 26 identset = müra). Skript otsustab kas teavitada; tühi väljund = vaikus. EXECUTE-only.
if [ "$EXECUTE" = "1" ]; then
  NOTIFY_MSG=$(node "$ROOT/scripts/credit-outage-state.mjs" --status "$PROBE_STATUS" 2>/dev/null || true)
  [ -n "$NOTIFY_MSG" ] && slack "$NOTIFY_MSG"
fi

# ── [1][2] CACHE-REFRESH + churn/OOS (konteiner-natiivne) ────────────────────
# refresh-feed-cache.sh = download+cache+stamp+inventory+reindeks, ise fail-loud.
# EI ole dry-võimeline (kirjutab cache+inventory). DRY-s ainult TÕESTA, et cache värske.
echo "[1/7] cache-refresh (churn/OOS)"
if [ "$EXECUTE" = "1" ]; then
  docker exec "$MEDUSA_NAME" sh /app/scripts/refresh-feed-cache.sh || fail "cache-refresh" "refresh-feed-cache.sh rc!=0"
else
  CACHE_AGE=$(docker exec "$MEDUSA_NAME" sh -c 'echo $(( $(date -u +%s) - $(stat -c %Y /data/vevor-feed-cache.json 2>/dev/null || echo 0) ))' 2>/dev/null || echo 999999)
  echo "  [DRY] cache vanus ${CACHE_AGE}s (live-jooksul refresh uuendaks)"
fi

# ── [3] IMPORT-NEW (propose-not-create): AINULT uued SKU-d → draft, KATEGOORIATA ──
# import-new-drafts.mjs (konteiner-natiivne) loob uued SKU-d status="draft", KATEGOORIATA — EI loo
# kategooriaid ega publitseeri (erinevalt import-feed-v2.mjs-st, mis rikuks SSoT/propose-not-create).
# Kodu määrab [4] classify (draft→published alles paigutusel); autoriteetse hinna [5] reprice.
echo "[3/7] import-new (draft, kategooriata)"
# UUTE SKU-de loend = feed-cache SKU-d MIINUS DB-s olevad vevor_sku-d (comm = orchestraatori tõde).
docker exec "$MEDUSA_NAME" node -e '
  try { const c=require("/data/vevor-feed-cache.json"); console.log(Object.keys(c.bySku||{}).join("\n")); }
  catch(e){ }' 2>/dev/null | sort -u > /tmp/pl-feed-skus.txt || true
dbq "SELECT metadata->>'vevor_sku' FROM product WHERE deleted_at IS NULL AND metadata->>'vevor_sku' IS NOT NULL" 2>/dev/null | sort -u > /tmp/pl-db-skus.txt || true
comm -23 /tmp/pl-feed-skus.txt /tmp/pl-db-skus.txt 2>/dev/null > /tmp/pl-new-skus.txt || true
NEW_N=$(grep -c . /tmp/pl-new-skus.txt || echo 0)
CREATED_N=0; SKIPPED_N=0   # tegelik loodud / dup-skip (import-new-drafts väljundist; digest kasutab neid)
echo "  feed SKU=$(wc -l < /tmp/pl-feed-skus.txt|tr -d ' ') · DB SKU=$(wc -l < /tmp/pl-db-skus.txt|tr -d ' ') · UUSI (feed∖DB)=$NEW_N"
if [ "$EXECUTE" = "1" ]; then
  if [ -n "${IMPORT_CMD:-}" ]; then
    echo "  IMPORT_CMD antud (override) → jooksutan"; eval "$IMPORT_CMD" || fail "import-new" "IMPORT_CMD rc!=0"
  elif [ "$NEW_N" -gt 0 ]; then
    # Anna eel-arvutatud uute-SKU loend konteinerisse (kiire tee — väldib toote-mooduli täisloopi).
    docker cp /tmp/pl-new-skus.txt "$MEDUSA_NAME":/tmp/pl-new-skus.txt || fail "import-new" "docker cp uute-SKU loend nurjus"
    # `medusa exec` = framework-konteiner (workflow'd) ILMA REST-auth'ita. Positsioon: <skus-fail> execute.
    IMPORT_OUT=$(docker exec "$MEDUSA_NAME" sh -c 'cd /app && npx medusa exec scripts/import-new-drafts.mjs /tmp/pl-new-skus.txt execute' 2>&1) \
      || { echo "$IMPORT_OUT"; fail "import-new" "import-new-drafts.mjs rc!=0 ($NEW_N uut SKU-d)"; }
    echo "$IMPORT_OUT"
    # DUP-värav skibib VEVOR-reformaadid → digest raporteerib TEGELIKU CREATED + skip, mitte pre-dedup NEW_N.
    CREATED_N=$(printf '%s' "$IMPORT_OUT" | grep -oE 'CREATED=[0-9]+' | tail -1 | grep -oE '[0-9]+' || echo 0)
    SKIPPED_N=$(printf '%s' "$IMPORT_OUT" | grep -oE 'SKIPPED_DUP=[0-9]+' | tail -1 | grep -oE '[0-9]+' || echo 0)
  else
    echo "  0 uut SKU-d → import-samm vahele (steady-state)"
  fi
else
  if [ "$NEW_N" -gt 0 ]; then
    docker cp /tmp/pl-new-skus.txt "$MEDUSA_NAME":/tmp/pl-new-skus.txt 2>/dev/null || true
    docker exec "$MEDUSA_NAME" sh -c 'cd /app && npx medusa exec scripts/import-new-drafts.mjs /tmp/pl-new-skus.txt dry 2>&1' | grep -E 'NEW_DRAFTS=|DRY|·|puudub' | sed 's/^/  /' || true
  else
    echo "  [DRY] 0 uut SKU-d → import vahele"
  fi
fi

# ── [3.5] TITLE-STRIP (HARD RULE #5 hook): brändi-prefiks maha ENNE classify ──
# Uus draft [3] tuleb feed'ist toore "VEVOR …" title'iga; classify [4] LOEB title'it → strip ENNE.
# BRÄND-TEADLIK (deriveBrandSlug SSoT, mitte VEVOR-hardcode). Töötab AINULT delta (/tmp/pl-new-skus.txt,
# variant.sku järgi), idempotentne (topelt-strip võimatu), handle EI muutu. FAIL-LOUD: süsteemne→exit!=0;
# üksik katkine title (E1) → skip+logi, EI peata. Backfill = sama skript --all (scripts/pipeline-strip-titles.mjs).
echo "[3.5/7] title-strip (brändi-prefiks, delta) — KÕIK title-keeled (HARD RULE #5)"
STRIP_SKIP_N=0
if [ "$NEW_N" -gt 0 ] && [ -s /tmp/pl-new-skus.txt ]; then
  # Strip katab KÕIK title-/kirjeldus-keeled: EN product.title + title_et + description_et (+capitalize).
  # title_et/description_et delta = täna no-op (uue toote tõlge tühi kuni generaator jookseb) — hoitakse
  # ohutusvõrguks (tulevane title_et/description_et-kirjutaja, nt juunitõlge-stiilis "VEVOR " + proosa).
  # Uue keele lisamine → uus väli siia loendisse (sama transform, eri --field).
  for FLD in title title_et description_et; do
    STRIP_OUT=$(node "$ROOT/scripts/pipeline-strip-titles.mjs" --skus /tmp/pl-new-skus.txt --field "$FLD" $([ "$EXECUTE" = "1" ] && echo --execute || echo --dry) 2>&1) \
      || { echo "$STRIP_OUT"; fail "title-strip" "pipeline-strip-titles.mjs --field $FLD rc!=0 (SÜSTEEMNE)"; }
    echo "$STRIP_OUT" | sed "s/^/  [$FLD] /"
    FLD_SKIP=$(printf '%s' "$STRIP_OUT" | grep -oE 'SKIPPED=[0-9]+' | tail -1 | grep -oE '[0-9]+' || echo 0)
    STRIP_SKIP_N=$((STRIP_SKIP_N + FLD_SKIP))
  done
  # E1-tüüpi skip (katkine tootenimi) = nähtav käsitsi-parandusse, EI peata pipeline'i (HARD RULE #5).
  [ "$EXECUTE" = "1" ] && [ "${STRIP_SKIP_N:-0}" -gt 0 ] \
    && slack "⚠️ XLM import: ${STRIP_SKIP_N} title strip-skip (katkine tootenimi) → reports/title-parandus-nimekiri.md"
else
  echo "  0 uut SKU-d → strip vahele"
fi

# ── [3.6] LOKALISEERITUD HANDLE'D (HARD RULE #5 hook): slug per keel (ET/EN/RU) ──
# PÄRAST [3.5] title-strip → title_et on puhastatud ("vevor" väljas). Deterministlik ($0, 0 LLM),
# delta (/tmp/pl-new-skus.txt), KÜLMUTATUD (seab handle_<loc> AINULT kui NULL — idempotentne, ei
# muutu pealkirja muutudes). ET handle töötab kohe (title_et olemas); EN handle (title_en_clean)
# täidab en-master backfill + sama skript --all; RU kuni launch (title_ru puudu → skip). Base handle
# jääb muutumatuks → vana URL töötab ikka (storefront 301'b kanoonilisele). FAIL-LOUD: süsteemne→exit!=0;
# üksik toode (sku-sufiks puudu / handle>128 / kollisioon) → skip+logi, EI peata. Backfill = --all.
echo "[3.6/7] lokaliseeritud handle'd (slug per keel, delta, deterministlik \$0 — HARD RULE #5)"
if [ "$NEW_N" -gt 0 ] && [ -s /tmp/pl-new-skus.txt ]; then
  LH_OUT=$(node "$ROOT/scripts/pipeline-localized-handles.mjs" --skus /tmp/pl-new-skus.txt $([ "$EXECUTE" = "1" ] && echo --execute || echo --dry) 2>&1) \
    || { echo "$LH_OUT"; fail "localized-handles" "pipeline-localized-handles.mjs rc!=0 (SÜSTEEMNE)"; }
  echo "$LH_OUT" | sed 's/^/  /'
  LH_SKIP=$(printf '%s' "$LH_OUT" | grep -oE 'SKIPPED=[0-9]+' | tail -1 | grep -oE '[0-9]+' || echo 0)
  [ "$EXECUTE" = "1" ] && [ "${LH_SKIP:-0}" -gt 0 ] \
    && slack "⚠️ XLM import: ${LH_SKIP} lokaliseeritud-handle skip (sku-sufiks/pikkus/kollisioon) → vaata üle"
else
  echo "  0 uut SKU-d → handle vahele"
fi

# ── [4] CLASSIFY (host, Opus-ahel: assign LIVE + uus-L3 SHADOW) ───────────────
echo "[4/7] classify (Opus-ahel — assign LIVE, uus-L3 SHADOW → auto-create ise)"
# pipeline-classify-chain.mjs = SAMA otsustusahel kui ETAPP1 dry-run (scripts/lib/classify-chain.mjs, HARD RULE #5).
# Variant 1 "shadow enne": olemas-L3 assign → LIVE kohe; UUS L3 → SHADOW (väravad läbib, EI loo) kuni auto-create
#   ISE sisse lülitub (shadow-ledger evaluateTransition, HARD RULE #6 — inimene EI otsusta).
# source=unhomed: kata VÄRSKED draftid [3] + olemas-backlog (kõik kategooriata, draft VÕI published).
# KREDIIT/API-DEGRADE: probe maas → SKIP + tühjenda classify-skus (kaskaad [6]/[6.5] skip); mid-run (rc=3)
#   → degrade HOIATUS, laoseis/hind/reindeks JÄTKUB. Muu rc → süsteemne fail.
if [ "$CREDIT_OK" = "1" ]; then
  CL_OUT=$(node "$ROOT/scripts/pipeline-classify-chain.mjs" --source unhomed $EXFLAG --out /tmp/pipeline-classify-chain-results.json 2>&1) && CL_RC=0 || CL_RC=$?
  echo "$CL_OUT" | sed 's/^/  /'
  CL_PENDING=$( { echo "$CL_OUT" | grep -oE 'CREDIT_PENDING=[0-9]+' | tail -1 | cut -d= -f2; } || true); CL_PENDING=${CL_PENDING:-0}
  case "$CL_RC" in
    0) : ;;  # OK
    3) echo "  ⚠️ [4] KREDIIT-DEGRADE — klass vahele, laoseis/hind/reindeks JÄTKUB (${CL_PENDING} ootab kodu)"
       CREDIT_OK=0                    # kaskaad: [6]/[6.5] skibivad automaatselt
       : > /tmp/classify-skus.txt     # tühja loend → [6]/[6.5] gate `-s` false → skip
       slack "⚠️ XLM classify [4] KREDIIT-DEGRADE (HOIATUS, mitte FAIL): ${CL_PENDING} toodet ootab klassifikatsiooni (krediit maas jooksu ajal). Laoseis+hind+reindeks JÄTKUB — pood uueneb." ;;
    *) fail "classify" "pipeline-classify.mjs rc=$CL_RC (süsteemne — API/DB maas?)" ;;
  esac
else
  echo "  💳 krediit/API maas (probe) → classify SKIP; kodutud draftid ootavad (degrade)"
  : > /tmp/classify-skus.txt          # tagab [6]/[6.5] skip (vana loend ei tohi lekkida)
fi

# ── [4.5] NAABRITE ÜLEHINDAMINE (host; HARD RULE #5 HOOK) ─────────────────────
# pipeline-neighbor-chain.mjs = SAMA tuum kui backfill/DRY (scripts/lib/neighbor-core.mjs). DELTA-peal:
# iga selle öö UUE L3 (klassifikaatori shadow_names) naabrid loetakse LIVE DB-st → sama ahel →
# kas mõni lõksus-naaber-toode kuulub uude L3-sse PARIMA koduna. SHADOW (logib "oleks liigutanud")
# kuni auto_create_enabled flipib → siis LIVE (neighbor-execute.mjs, kõik väravad).
# FAIL-LOUD mitte-blokeeriv: rc=3 degrade (api/krediit), muu rc → Slack-hoiatus + JÄTKA (kvaliteedi-optimeering,
# EI ole laoseisu/hinna-kriitiline → EI peata pipeline'i ühe naaber-vea pärast).
if [ "$CREDIT_OK" = "1" ]; then
  NB_OUT=$(node "$ROOT/scripts/pipeline-neighbor-chain.mjs" --from-classify /tmp/pipeline-classify-chain-results.json $EXFLAG --out /tmp/pipeline-neighbor-chain-results.json 2>&1) && NB_RC=0 || NB_RC=$?
  echo "[4.5/7] naaber-reeval (uue L3 sünnil — SHADOW kuni auto_create)"
  echo "$NB_OUT" | sed 's/^/  /'
  case "$NB_RC" in
    0) : ;;
    3) echo "  ⚠️ [4.5] api/krediit-DEGRADE — naaber-reeval pooleli (re-run järgmisel ööl, idempotentne)" ;;
    *) echo "  ⚠️ [4.5] rc=$NB_RC — naaber-reeval ebaõnnestus, AGA pipeline JÄTKUB (kvaliteedi-optimeering, mitte stock/hind)"
       slack "⚠️ XLM naaber-reeval [4.5] rc=$NB_RC (HOIATUS, mitte FAIL): uue L3 naaber-ülehindamine kukkus. Laoseis+hind+reindeks JÄTKUB. Vt /tmp/pipeline-neighbor-chain-results.json" ;;
  esac
else
  echo "[4.5/7] naaber-reeval SKIP (krediit/API maas)"
fi

# ── [4.6] DIMS-RECONCILE (host; HARD RULE #5 HOOK) ───────────────────────────
# pipeline-dims-reconcile.mjs = SAMA SSoT-transform kui backfill (scripts/lib/dims-reconcile.mjs ·
# reconcileDimsFull: det + Haiku-kohtunik, fail-closed). DELTA-peal (/tmp/classify-skus.txt = selle öö
# äsja-koduga published tooted). metadata.dimensions = VEVOR-feedi struktuur-veerud (High/Wide/Long) vs
# kirjelduse "Size:" rida lahknevad süsteemselt → reconcile: labeldatud Size võidab + sanity; ambivalentne
# → kohtunik; kohtunik ebakindel/viga → dims=null (spetsitabeli rida PEIDETUD, vale mõõtu EI kuvata).
# ASUKOHT: PÄRAST [4] classify (delta valmis, tooted published), ENNE [6] spec → spec-ekstrakt näeb
# korrigeeritud mõõte. Kirjutab aknas (03:00–04:30) nagu import/classify/price — EI ole en-master (see
# ootab 04:30-ni). Stack-lukk sees. FAIL-LOUD: üksik toode → skip+count (rc=0); krediit (rc=3) → degrade
# (defer, reindeks JÄTKUB); süsteemne → rc=1 Telegram. Display-kvaliteet, mitte stock/hind → rc=1 = HOIATUS.
echo "[4.6/7] dims-reconcile (mõõtmete allika-vastuolu — delta, fail-closed null)"
# FEATURE-FLAG (Tarmo 2026-12-16): HOOK_DIMS_RECONCILE_ENABLED=0 → peata öine reconcile-write TÄIELIKULT
# (turvavõrk, kui reconcile-loogikas leitakse viga → mõõdud korrigeerib backfill/järgmine öö pärast parandust).
# Vaikimisi 1 (lubatud) — allowlist+keep→kohtunik parandus valideeritud 2026-12-16 (väravad+audit).
if [ "${HOOK_DIMS_RECONCILE_ENABLED:-1}" != "1" ]; then
  echo "  ⏸ [4.6] dims-reconcile PEATATUD feature-flag'iga (HOOK_DIMS_RECONCILE_ENABLED=${HOOK_DIMS_RECONCILE_ENABLED}) — mõõte-parandus vahele, [5]+ JÄTKUB"
  slack "⏸ XLM dims-reconcile [4.6] PEATATUD feature-flag'iga (HOOK_DIMS_RECONCILE_ENABLED=${HOOK_DIMS_RECONCILE_ENABLED}). Mõõtmete öine parandus EI jookse. Laoseis+hind+reindeks JÄTKUB. Taasta: env=1 + redeploy."
elif [ "$CREDIT_OK" = "1" ] && [ -s /tmp/classify-skus.txt ]; then
  DR_OUT=$(node "$ROOT/scripts/pipeline-dims-reconcile.mjs" --skus /tmp/classify-skus.txt \
    $([ "$EXECUTE" = "1" ] && echo --execute || echo --dry) 2>&1) && DR_RC=0 || DR_RC=$?
  echo "$DR_OUT" | sed 's/^/  /'
  case "$DR_RC" in
    0) : ;;
    3) echo "  ⚠️ [4.6] KREDIIT-DEGRADE — dims-reconcile vahele, [5]+ JÄTKUB (mõõdud korrigeerib järgmine öö)" ;;
    *) echo "  ⚠️ [4.6] dims-reconcile rc=$DR_RC — HOIATUS (ei blokeeri): [5]+ JÄTKUB (display-kvaliteet, mitte stock/hind)"
       slack "⚠️ XLM dims-reconcile [4.6] rc=$DR_RC (HOIATUS, mitte FAIL): mõõtmete allika-vastuolu-parandus kukkus. Laoseis+hind+reindeks JÄTKUB. Self-heal järgmine öö või backfill." ;;
  esac
else
  [ "$CREDIT_OK" = "1" ] && echo "  klassifitseeritud SKU-loend puudub → dims-reconcile vahele" || echo "  krediit/API maas → dims-reconcile SKIP (degrade)"
fi

# ── FEED-SNAPSHOT ÜHTLUSTUS (gap-fix 2026-07-25) ─────────────────────────────
# [3] import loeb /data/vevor-feed-cache.json; [5] reprice loeb xlsx-i. MÕLEMAD peavad
# tulema SAMAST allikast — /data/vevor-571.xlsx, mille [1] refresh laadis JA millest cache
# ehitati. Reprice vaikefeed oli repo-koopia backend/data/feeds/vevor-571.xlsx, mida refresh
# (konteiner /data) EI puutu → aegus (nähtud: repo 3 päeva vana, /data värske) → import ja
# hind töötasid LAHKNEVATE feedide peal. Kopeeri konteineri värske xlsx hostile → sama snapshot.
FEED_XLSX_HOST=/tmp/pl-feed.xlsx
if docker cp "$MEDUSA_NAME":/data/vevor-571.xlsx "$FEED_XLSX_HOST" 2>/dev/null; then
  echo "  feed-snapshot ühtlustatud: /data/vevor-571.xlsx → $FEED_XLSX_HOST (import-cache + reprice = SAMA allikas)"
else
  FEED_XLSX_HOST=""
  echo "  ⚠️ /data/vevor-571.xlsx puudub konteineris → reprice kasutab repo-vaikefeed'i (VÕIB lahkneda import-cache'ist!)"
fi

# ── [5] PRICE (host; HIND=ainus SSoT-erand) ──────────────────────────────────
echo "[5/7] price (computeRetail + Omnibus + marginaali-alarm)"
node "$ROOT/scripts/pipeline-reprice.mjs" $EXFLAG ${FEED_XLSX_HOST:+--feed "$FEED_XLSX_HOST"} || fail "price" "pipeline-reprice.mjs rc!=0"

# ── [6] SPEC (host) ──────────────────────────────────────────────────────────
echo "[6/7] spec-extract (DEFICIT: specita tooted — self-healing, Fix 2)"
# KREDIIT-DEGRADE: CREDIT_OK=0 (probe/[4]) → skip; mid-run krediit (rc=3) → degrade HOIATUS + [7] JÄTKUB.
# Fix 2: sisend = spec-DEFICIT (KÕIK specita, sh eelmisel ööl kukkunud), MITTE ainult classify-delta.
if [ "$CREDIT_OK" = "1" ]; then
  compute_deficit spec /tmp/deficit-spec.txt
fi
if [ "$CREDIT_OK" = "1" ] && [ -s /tmp/deficit-spec.txt ]; then
  SP_OUT=$(node "$ROOT/scripts/spec-extract-skus.mjs" --skus /tmp/deficit-spec.txt $([ "$EXECUTE" = "1" ] || echo --dry) 2>&1) && SP_RC=0 || SP_RC=$?
  echo "$SP_OUT" | sed 's/^/  /'
  SP_PENDING=$( { echo "$SP_OUT" | grep -oE 'CREDIT_PENDING=[0-9]+' | tail -1 | cut -d= -f2; } || true); SP_PENDING=${SP_PENDING:-0}
  case "$SP_RC" in
    0) : ;;
    3) echo "  ⚠️ [6] KREDIIT-DEGRADE — spec vahele, [7] reindeks JÄTKUB (${SP_PENDING} ootab spec)"
       CREDIT_OK=0                    # kaskaad: [6.5] skip
       slack "⚠️ XLM spec [6] KREDIIT-DEGRADE (HOIATUS, mitte FAIL): ${SP_PENDING} toodet ootab spec-ekstraktsiooni (krediit maas). Laoseis+hind+reindeks JÄTKUB." ;;
    *) fail "spec" "spec-extract-skus.mjs rc=$SP_RC (süsteemne — API/DB maas?)" ;;
  esac
else
  [ "$CREDIT_OK" = "1" ] && echo "  spec-deficit tühi → spec vahele (kõik tooted spec'itud)" || echo "  krediit/API maas → spec SKIP (degrade)"
fi

# ── [6.3] SPEC↔DIMS ÜHIKU-RECONCILE (host) — HARD RULE #5 HOOK (turvavõrk, PÄRAST [6] spec) ─
# SAMA transform (scripts/lib/spec-dim-reconcile.mjs) kui backfill (spec-dim-reconcile-backfill.mjs) +
# juur-fix (spec-extract-skus.mjs sees). DELTA-peal (deficit-spec.txt = selle öö specita/äsja-specitud).
# Juur-fix parandab ühiku JUBA ekstraktsioonis; see hook on TURVAVÕRK (juhul kui mõni spec hoiab vana .d
# ühikut vastuolus dims.unit'iga). DETERMINISTLIK, $0 (EI LLM) → krediit-degrade EI mõjuta (jookseb ikka).
# OHUTU VAIKIMISI: parandab AINULT STRONG (tõestatav); WEAK → signaal, puutumata. FAIL-LOUD: süsteemne
# viga → script exit 1 → HOIATUS (slack), EI blokeeri reindeksit (sama põhimõte kui [6.4]). HARD RULE #9 stack-lukk sees.
echo "[6.3/7] spec↔dims ühiku-reconcile (turvavõrk, delta, deterministlik \$0)"
if [ -s /tmp/deficit-spec.txt ]; then
  SDR_OUT=$(node "$ROOT/scripts/spec-dim-reconcile-backfill.mjs" --skus /tmp/deficit-spec.txt $([ "$EXECUTE" = "1" ] && echo --execute || echo --dry) 2>&1) && SDR_RC=0 || SDR_RC=$?
  echo "$SDR_OUT" | sed 's/^/  /'
  if [ "$SDR_RC" != "0" ]; then
    echo "  ⚠️ [6.3] spec-dim-reconcile rc=$SDR_RC — HOIATUS (ei blokeeri): [6.4]+ JÄTKUB"
    slack "⚠️ XLM spec-dim-reconcile [6.3] rc=$SDR_RC (HOIATUS, mitte FAIL): ühiku-reconcile kukkus. Reindeks JÄTKUS. Parandab järgmine öö / backfill."
  fi
else
  echo "  spec-deficit tühi → reconcile vahele"
fi

# ── [6.35] STAINLESS-TÕLKEPARANDUS (host) — HARD RULE #5 HOOK (roostevaba teras, PÄRAST [6] spec) ─
# SAMA transform (scripts/lib/fix-stainless-et.mjs) + SAMA runner kui backfill
# (fix-stainless-backfill-2027-01-01.mjs --skus = delta). specs.materjal garbled/inglise stainless-viited
# (nerts*/neostainless/"stainless steel"/pasupüütu) → kanooniline "roostevaba teras". DELTA-peal
# (deficit-spec.txt = selle öö äsja-specitud). DETERMINISTLIK, $0 (EI LLM) → krediit-degrade EI mõjuta.
# EI puutu roostekindel/rooste-resistentne (võib olla tsingitud) ega muid materjale. FAIL-LOUD: süsteemne
# viga → rc!=0 → HOIATUS (slack), EI blokeeri reindeksit (sama põhimõte kui [6.3]/[6.4]). Stack-lukk sees
# (re-entrant no-op, pipeline hoiab juba). Undo: xl_stainless_undo.
echo "[6.35/7] stainless-tõlkeparandus (turvavõrk, delta, deterministlik \$0)"
if [ -s /tmp/deficit-spec.txt ]; then
  ST_OUT=$(node "$ROOT/scripts/fix-stainless-backfill-2027-01-01.mjs" --skus /tmp/deficit-spec.txt $([ "$EXECUTE" = "1" ] && echo --execute || echo --dry) 2>&1) && ST_RC=0 || ST_RC=$?
  echo "$ST_OUT" | sed 's/^/  /'
  if [ "$ST_RC" != "0" ]; then
    echo "  ⚠️ [6.35] stainless-fix rc=$ST_RC — HOIATUS (ei blokeeri): [6.4]+ JÄTKUB"
    slack "⚠️ XLM stainless-fix [6.35] rc=$ST_RC (HOIATUS, mitte FAIL): roostevaba-terase parandus kukkus. Reindeks JÄTKUS. Parandab järgmine öö / backfill."
  fi
else
  echo "  spec-deficit tühi → stainless-fix vahele"
fi

# ── [6.37] MATERJALI-TÕLKEPARANDUS (host) — HARD RULE #5 HOOK (materjali-glossary, PÄRAST [6] spec) ─
# SAMA transform (scripts/lib/translate-materials.mjs, material-glossary.yaml) + SAMA runner kui backfill
# (material-translate-backfill-2027-01-01.mjs --skus = delta). specs.materjal/värv/kate jne inglise
# materjali-terminid (Die-cast Aluminum/Plastic/PP/Carbon Steel/Rubber/Surface Coating/ABS/Nylon jne)
# → kanooniline eesti (142 lukus glossary-vormi). DELTA-peal (deficit-spec.txt = selle öö äsja-specitud).
# DETERMINISTLIK, $0, --no-llm (öös EI LLM → krediit-degrade EI mõjuta; LLM-jääk = ühekordne backfill,
# harv uus garble → HOIATUS → inimene). SKOOP: ainult material-key väljad (materjal/värv/kate/tüüp) —
# prosa-väljadel glossary teeb hübriide, seega EI --all-spec. FAIL-LOUD: süsteemne viga → rc!=0 →
# HOIATUS (slack), EI blokeeri reindeksit (sama kui [6.3]/[6.35]). Stack-lukk sees (re-entrant no-op,
# pipeline hoiab juba). Undo: xl_material_translate_undo.
echo "[6.37/7] materjali-tõlkeparandus (turvavõrk, delta, deterministlik \$0)"
if [ -s /tmp/deficit-spec.txt ]; then
  MT_OUT=$(node "$ROOT/scripts/material-translate-backfill-2027-01-01.mjs" --skus /tmp/deficit-spec.txt --no-llm $([ "$EXECUTE" = "1" ] && echo --execute || echo --dry) 2>&1) && MT_RC=0 || MT_RC=$?
  echo "$MT_OUT" | sed 's/^/  /'
  if [ "$MT_RC" != "0" ]; then
    echo "  ⚠️ [6.37] material-translate rc=$MT_RC — HOIATUS (ei blokeeri): [6.4]+ JÄTKUB"
    slack "⚠️ XLM material-translate [6.37] rc=$MT_RC (HOIATUS, mitte FAIL): materjali-tõlge kukkus. Reindeks JÄTKUS. Parandab järgmine öö / backfill."
  fi
else
  echo "  spec-deficit tühi → material-translate vahele"
fi

# ── [6.4] GLOSSARY-TERMID (host) — HARD RULE #5 HOOK (uued EN→ET terminid, ENNE sisu-gen) ─
# SAMA otsustusahel (glossary-term-chain.mjs) kui backfill (glossary-term-backfill.mjs). DELTA-peal
# (classify-skus.txt). ASUKOHT: PÄRAST [6] spec, ENNE [6.5] sisu-gen → uued glossary-terminid lukus
# enne kui sisu-gen EN→ET tõlget teeb (sisu kasutab värsket glossaryt). Multi-feed: bränd-agnostiline
# (loeb toote OMA EN-allikat). FAIL-LOUD: süsteemne (kõik terminid kukkusid, API maas) → script exit 1;
# WRAPPER kohtleb seda HOIATUSENA (slack), MITTE hard-fail — glossary = rikastus, ei tohi blokeerida
# laoseisu/hinda/reindeksit (sama põhimõte kui [6.5] krediit-degrade). Üksik termin kukub → skip inside.
#
# ⚠️ SHADOW/LIVE — DB-JUHITUD (Tarmo 2026-10-11 p4, HARD RULE #6 AUTO-ÜLEMINEK): režiimi otsustab
# glossary_config.live_enabled (algseis false=SHADOW), MITTE kõva --shadow lipp. Hook hindab igal jooksul
# evaluateGlossaryTransition → kui ≥3 stabiilset terminit üle ≥2 öö + 0 koodiviga, flipib ISE LIVE'i +
# Telegram teatab. Koodiviga LIVE-is → tagasi SHADOW. Tarmo EI otsusta. --execute = "mitte-DRY" (DB-lipp
# otsustab shadow vs live); --shadow saab manuaalselt sundida (hindamine siis vahele). Ohutu algseis = SHADOW.
echo "[6.4/7] glossary-terminid (DB-juhitud SHADOW/LIVE — uued EN→ET terminid, ENNE sisu-gen)"
if [ "$CREDIT_OK" = "1" ] && [ -s /tmp/classify-skus.txt ]; then
  GT_OUT=$(node "$ROOT/scripts/pipeline-glossary-terms.mjs" --skus /tmp/classify-skus.txt \
    $([ "$EXECUTE" = "1" ] || echo --dry) 2>&1) && GT_RC=0 || GT_RC=$?
  echo "$GT_OUT" | sed 's/^/  /'
  if [ "$GT_RC" != "0" ]; then
    echo "  ⚠️ [6.4] glossary-hook rc=$GT_RC — HOIATUS (ei blokeeri): [6.5]+ JÄTKUB"
    slack "⚠️ XLM glossary-hook [6.4] rc=$GT_RC (HOIATUS, mitte FAIL): uute terminite tuvastus kukkus (API maas?). Sisu-gen+reindeks JÄTKUS. Terminid täidab järgmine öö / backfill."
  fi
else
  [ "$CREDIT_OK" = "1" ] && echo "  klassifitseeritud SKU-loend puudub → glossary-terminid vahele" || echo "  krediit/API maas → glossary-terminid SKIP (degrade)"
fi

# ── [6.5] SISU-GEN (host) — HARD RULE #5 HOOK (ET-sisu uutele, ENNE reindeks) ─
# SAMA transform+write kui backfill (content-gen-run.mjs --all). DELTA-peal (classify-skus.txt,
# sama kui [6] spec). Multi-feed: content-gen loeb toote OMA EN-allikat (bränd-agnostiline).
# FAIL-LOUD: süsteemne (API maas / >50% kukub) → fail()/Telegram; üksik toode → skip+count.
echo "[6.5/7] sisu-gen (DEFICIT: ET-sisu puuduolevatele — self-healing, Fix 2)"
# KREDIIT-DEGRADE: CREDIT_OK=0 (probe/[4]/[6]) → skip KOHE (ei proovi ühtki API-katset).
# Fix 2: sisend = sisu-DEFICIT (content_gen_hash puudu = kunagi genereeritud, sh eelmisel ööl kukkunud).
if [ "$CREDIT_OK" = "1" ]; then
  compute_deficit content /tmp/deficit-content.txt
fi
if [ "$CREDIT_OK" = "1" ] && [ -s /tmp/deficit-content.txt ]; then
  # RC-püüdmine set -e all: && RC=0 || RC=$? (muidu set -e katkestaks enne haru-valikut).
  CG_OUT=$(node "$ROOT/scripts/pipeline-content-gen.mjs" --skus /tmp/deficit-content.txt \
    $([ "$EXECUTE" = "1" ] && echo --execute || echo --dry) 2>&1) && CG_RC=0 || CG_RC=$?
  echo "$CG_OUT" | sed 's/^/  /'
  # || true: grep no-match (exit 1) + pipefail muidu katkestaks set -e all enne :-0 default'it.
  CG_SKIPPED=$( { echo "$CG_OUT" | grep -oE 'SKIPPED=[0-9]+' | tail -1 | cut -d= -f2; } || true); CG_SKIPPED=${CG_SKIPPED:-0}
  CG_PENDING=$( { echo "$CG_OUT" | grep -oE 'CREDIT_PENDING=[0-9]+' | tail -1 | cut -d= -f2; } || true); CG_PENDING=${CG_PENDING:-0}
  case "$CG_RC" in
    0)
      # OK — üksik-skipid on review (mitte krediit); Telegram HOIATUS kui skippe oli.
      [ "$CG_SKIPPED" -gt 0 ] && slack "⚠️ XLM sisu-gen [6.5]: $CG_SKIPPED toodet skipiti (review) — ET-sisu puudu, vaata üle"
      ;;
    3)
      # KREDIIT-DEGRADE (rc=3): sisu OOTAB, AGA laoseis/hind/spec + [7] reindeks JÄTKUB.
      #   Krediidi-tõrge (mitte sisu-viga) EI TOHI laoseisu-uuendust blokeerida (Tarmo 2026-08-25).
      #   Sama muster kui B-fix: mitte-kriitiline tõrge ei peata kogu pipeline'i. Sisu → re-run/järgmine öö.
      echo "  ⚠️ [6.5] KREDIIT-DEGRADE — sisu vahele, [7] reindeks JÄTKUB (${CG_PENDING} toodet ootab sisu)"
      slack "⚠️ XLM sisu-gen [6.5] KREDIIT-DEGRADE (HOIATUS, mitte FAIL): ${CG_PENDING} toodet ootab ET-sisu (krediit maas). Laoseis+hind+spec+reindeks JÄTKUS — pood uueneb. Sisu täidab: Console makse korda → 'bash scripts/run-content-backfill.sh' (või järgmine öö kui krediit tagasi)."
      ;;
    *)
      # MUU süsteemne (API täiesti maas / DB kaos) → PEATA (Telegram punane).
      fail "content-gen" "pipeline-content-gen.mjs rc=$CG_RC (süsteemne — API/DB maas?)"
      ;;
  esac
else
  [ "$CREDIT_OK" = "1" ] && echo "  sisu-deficit tühi → sisu-gen vahele (kõigil ET-sisu olemas)" || echo "  krediit/API maas → sisu-gen SKIP (degrade)"
fi

# ── [6.52] METRIC-ET (host) — imperiaal→meetriline ET-kuju HOOK (HARD RULE #5+#6) ──
# SAMA transform+väravad kui backfill (scripts/pipeline-apply-metric-et.mjs jagab lib/metric-et.mjs +
# en-master-clean.mjs addMetric-ahelat). DETERMINISTLIK (MITTE-LLM) → EI sõltu krediidist, jookseb alati.
# --all (self-healing, HARD RULE #6: deficit ⊇ delta): normaliseerib uued tooted + [6.5] sisu-gen'i värsked
# ET-kirjeldused + varasemad möödalased. Idempotentne (juba-normaliseeritu = NOOP, 0 kirjutust). Fail-closed
# väravad sees (allika-vastuolu / imperiaal-vahemik / jala-prim ' / rate-ühik / erandid foto+ratas+velo).
# ASUKOHT: PÄRAST [6.5] sisu-gen (ET-tekst värske), ENNE [6.9] morph + [7] reindeks (morph/indeks näevad
# normaliseeritud title_et). Stack-lukk päritakse (re-entrant). Vaikne aken 02:45–04:30: jookseb post-04:30
# (pärast en-master [6.55] ooteakent); kui ERANDINA aknasse satub → runner exit 1 → HOIATUS + self-heal.
# FAIL-SOFT: ET-mõõtkuju = display-poleerimine (pood toimib ka toore kujuga) → rc!=0 = HOIATUS, EI blokeeri reindeksit.
echo "[6.52/7] metric-et (imperiaal→meetriline ET-kuju — self-healing --all, deterministlik)"
if [ "$EXECUTE" = "1" ]; then
  MT_OUT=$(node "$ROOT/scripts/pipeline-apply-metric-et.mjs" --all --execute 2>&1) && MT_RC=0 || MT_RC=$?
  echo "$MT_OUT" | sed 's/^/  /'
  if [ "$MT_RC" != "0" ]; then
    echo "  ⚠️ [6.52] metric-et rc=$MT_RC — HOIATUS (ei blokeeri): [7] reindeks JÄTKUB"
    slack "⚠️ XLM metric-et [6.52] rc=$MT_RC (HOIATUS, mitte FAIL): ET-mõõtkuju normaliseerimine kukkus (vaikne aken / stack-lukk / DB?). Pood uueneb (toores ET-kuju jääb). Self-heal järgmine öö või käsitsi: node scripts/pipeline-apply-metric-et.mjs --all --execute"
  else
    MT_N=$(printf '%s' "$MT_OUT" | grep -oE 'APPLIED=[0-9]+' | tail -1 | cut -d= -f2); MT_N=${MT_N:-0}
    echo "  metric-et rakendatud: $MT_N välja-muudatust"
  fi
else
  MT_OUT=$(node "$ROOT/scripts/pipeline-apply-metric-et.mjs" --all 2>&1 || true)
  echo "$MT_OUT" | sed 's/^/  /'
fi

# ── [6.55] EN-MASTER PUHASTUS (host) — HARD RULE #5 HOOK (display-kvaliteet EN, ENNE reindeks) ─
# SAMA transform+write kui backfill (en-master-backfill.mjs jagab en-master-clean.mjs lib'i). DEFICIT-peal
# (title_en_clean puudu — self-healing, Fix 2). Batch API: GEN→kohtunik→regen→det-väravad→applyMetric.
# ASUKOHT: ENNE [7] reindeks → Meili doc saab title_en_clean/description_en_clean (otsitav + display).
# KVIET-AKEN: skript ise ootab DB-kirjutusega 02:45–04:30 välja (batch-LLM jookseb kvieti sees); stack-lukk sees.
# FAIL-LOUD: süsteemne → fail()/Telegram; krediit (rc=3) → degrade; üksik toode → skip+count (rc=2, järgmine öö).
echo "[6.55/7] en-master puhastus (DEFICIT: title_en_clean puuduolevatele — self-healing, Fix 2)"
# KREDIIT-DEGRADE: CREDIT_OK=0 → skip KOHE. Fix 2: sisend = EN-master-DEFICIT (title_en_clean NULL).
if [ "$CREDIT_OK" = "1" ]; then
  compute_deficit enmaster /tmp/deficit-enmaster.txt
fi
if [ "$CREDIT_OK" = "1" ] && [ -s /tmp/deficit-enmaster.txt ]; then
  EM_OUT=$(node "$ROOT/scripts/en-master-backfill.mjs" --skus /tmp/deficit-enmaster.txt \
    $([ "$EXECUTE" = "1" ] && echo --execute || echo --sample 0) 2>&1) && EM_RC=0 || EM_RC=$?
  echo "$EM_OUT" | sed 's/^/  /'
  EM_SKIPPED=$( { echo "$EM_OUT" | grep -oE 'skipped=[0-9]+' | tail -1 | cut -d= -f2; } || true); EM_SKIPPED=${EM_SKIPPED:-0}
  case "$EM_RC" in
    0|2)
      # OK (0) või osaline (2: üksik toode kukkus väravatest). Mõlemal: deficit proovib jääki JÄRGMINE öö.
      # Üksik-skip = väraval kukkunud puhastus (täpsus/väide/ühik) — EI blokeeri reindeksit; toores jääb display'ks.
      [ "$EM_SKIPPED" -gt 0 ] && slack "ℹ️ XLM en-master [6.55]: $EM_SKIPPED toodet skipiti (väravad) — toores EN jääb display'ks, deficit proovib järgmine öö"
      ;;
    3)
      # KREDIIT-DEGRADE: EN-master OOTAB, laoseis/hind/spec/sisu + [7] reindeks JÄTKUB (toores EN display'ks).
      echo "  ⚠️ [6.55] KREDIIT-DEGRADE — EN-master vahele, [7] reindeks JÄTKUB (toores EN jääb display'ks)"
      slack "⚠️ XLM en-master [6.55] KREDIIT-DEGRADE (HOIATUS, mitte FAIL): tooted ootavad puhastatud EN-i (krediit maas). Reindeks JÄTKUS — pood uueneb toore EN-iga. Täidab: krediit korda → 'node scripts/en-master-backfill.mjs --all --execute' või järgmine öö."
      ;;
    *)
      # MUU süsteemne (API maas / DB kaos) → PEATA (Telegram punane).
      fail "en-master" "en-master-backfill.mjs rc=$EM_RC (süsteemne — API/DB maas?)"
      ;;
  esac
else
  [ "$CREDIT_OK" = "1" ] && echo "  en-master-deficit tühi → puhastus vahele (kõigil title_en_clean olemas)" || echo "  krediit/API maas → en-master SKIP (degrade)"
fi

# ── [6.6] SÜNONÜÜMID (host) — HARD RULE #5 HOOK (otsingu sünonüümid+variandid, ENNE reindeks) ─
# SAMA transform+write kui backfill (synonym-gen-run.mjs --all). DELTA-peal (classify-skus.txt).
# ASUKOHT: peale [6.5] (title_et olemas → parem sünonüüm), ENNE [7] reindeks. Meili sync = [7.5] PÄRAST.
# FAIL-LOUD: süsteemne → fail(); krediit (rc=3) → degrade; üksik chunk → skip+count.
echo "[6.6/7] sünonüümid (DEFICIT: ET-sünonüümita tooted — self-healing, Fix 2)"
# Fix 2: sisend = sünonüüm-DEFICIT (NOT EXISTS product_synonym lang='et') → EI taasgenereeri juba-olemas
# sünonüümidega tooteid (ei reset'i inimese review'sid) + jõuab eelmisel ööl kukkunud tooteni järele.
if [ "$CREDIT_OK" = "1" ]; then
  compute_deficit synonyms /tmp/deficit-synonyms.txt
fi
if [ "$CREDIT_OK" = "1" ] && [ -s /tmp/deficit-synonyms.txt ]; then
  SY_OUT=$(node "$ROOT/scripts/pipeline-synonyms.mjs" --skus /tmp/deficit-synonyms.txt \
    $([ "$EXECUTE" = "1" ] && echo --execute || echo --dry) 2>&1) && SY_RC=0 || SY_RC=$?
  echo "$SY_OUT" | sed 's/^/  /'
  SY_REVIEW=$( { echo "$SY_OUT" | grep -oE 'REVIEW=[0-9]+' | tail -1 | cut -d= -f2; } || true); SY_REVIEW=${SY_REVIEW:-0}
  SY_PENDING=$( { echo "$SY_OUT" | grep -oE 'CREDIT_PENDING=[0-9]+' | tail -1 | cut -d= -f2; } || true); SY_PENDING=${SY_PENDING:-0}
  case "$SY_RC" in
    0)
      [ "$SY_REVIEW" -gt 0 ] && slack "⚠️ XLM sünonüümid [6.6]: $SY_REVIEW terminit review-bucketis (synonym_review) — madal kindlus, vaata üle" ;;
    3)
      echo "  ⚠️ [6.6] KREDIIT-DEGRADE — sünonüümid vahele, [7] reindeks JÄTKUB (${SY_PENDING} ootab)"
      slack "⚠️ XLM sünonüümid [6.6] KREDIIT-DEGRADE (HOIATUS, mitte FAIL): ${SY_PENDING} chunki ootab (krediit maas). Reindeks JÄTKUS. Sünonüümid täidab: 'bash scripts/run-synonym-backfill.sh' või järgmine öö." ;;
    *)
      fail "synonyms" "pipeline-synonyms.mjs rc=$SY_RC (süsteemne — API/DB maas?)" ;;
  esac
else
  [ "$CREDIT_OK" = "1" ] && echo "  sünonüüm-deficit tühi → sünonüümid vahele (kõigil ET-sünonüümid olemas)" || echo "  krediit/API maas → sünonüümid SKIP (degrade)"
fi

# ── [6.7] SÜNONÜÜMI-KONSENSUS (host) — A6 HOOK (Tarmo 2026-10-06), HARD RULE #5+#6 ──
# [6.6] generaator paneb madal-kindluse terminid synonym_review'sse (status=pending). SEE samm
# hindab need KAHE mudeliga (Sonnet-kohtunik + Opus-referents → synConsensus): mõlemad OK → läheb
# product_synonym'i (otsingusse); muu → ohutu vaikimisi (EI otsingusse), MITTE inimese järjekorda.
# SAMA transform kui backfill (synonym-backfill.mjs). DELTA-peal (--skus classify-skus.txt — ainult
# öine delta, MITTE kogu backlog). FAIL-LOUD: süsteemne → fail(); krediit maas → skip (degrade).
echo "[6.7/7] sünonüümi-konsensus (DEFICIT: KÕIK pending synonym_review — self-healing, Fix 2)"
# Fix 2: deficit = KÕIK status='pending' synonym_review (MITTE ainult selle-öö delta) → eelmisel ööl
# jäänud pending-kirjed saavad konsensuse järgmisel ööl ISE. --skus ära jäetud = skript võtab kõik pending
# (status!='pending' = inimese otsustatud → EI puututa). Krediit = lagi (rc=3 → jääk järgmine öö).
if [ "$CREDIT_OK" = "1" ]; then
  SC_OUT=$(node "$ROOT/scripts/synonym-backfill.mjs" \
    $([ "$EXECUTE" = "1" ] && echo --execute || echo --dry) \
    --out "$ROOT/reports/syn-consensus-hook-$(date +%Y%m%d).json" 2>&1) && SC_RC=0 || SC_RC=$?
  echo "$SC_OUT" | sed 's/^/  /'
  if [ "$SC_RC" != "0" ]; then
    fail "synonym-consensus" "synonym-backfill.mjs rc=$SC_RC (süsteemne — API/DB maas?)"
  fi
  # üksik-chunki kukkumised lähevad kirjetele EBAKINDEL → ohutu vaikimisi (ei otsingusse); teata kui disagreement-bucket suur
  SC_DIS=$( { echo "$SC_OUT" | grep -oE 'disagreement.*\) ([0-9]+)' | grep -oE '[0-9]+' | head -1; } || true); SC_DIS=${SC_DIS:-0}
  [ "$SC_DIS" -gt 0 ] && slack "ℹ️ XLM sünonüümi-konsensus [6.7]: $SC_DIS terminit lahkheli/EBAKINDEL → ohutu vaikimisi (EI otsingusse). Kattuvus-signaalid digestis."
else
  echo "  krediit/API maas → konsensus SKIP (degrade)"
fi

# ── [6.8] OUTLET-RISTKUVAMINE (host) — HARD RULE #5 HOOK + preservation-mudel (2026-10-12, directive B p2) ─
# PRESERVATION: Outletisse tõstmisel säilib toote tüüp-kategooria seos (Medusa lubab mitut kategooriat) →
#   toode jääb KA oma tüüp-L3-s → storefront ristkuvab union'ist AUTOMAATSELT (iga tüübiga, ILMA käsitsi
#   TYPE_DISPLAY lubaloendita, mis on EEMALDATUD — hard rule #6: masin töötab ise, mitte inimese nimekiri).
# SKÄNN: outlet-korpus pisike (admin-loodud, mitte feed) → skännib KÕIK outlet-tooted iga öö. Jaotab TYPED
#   (tüüp-link säilinud → juba ristkuvatud, midagi teha pole) vs UNTYPED (ainult outlet-kodus → anomaalia).
# READ-ONLY: typed-tooted on JUBA mõlemas kategoorias → skriptil POLE midagi INSERT'ida → ei kirjuta DB-sse
#   → HARD RULE #9 järgi EI võta stack-lukku ega saa deadlock'ida. (Stack-lukk pärandub siiski rida 40-st, kui
#   kunagi vaja — stack-lock teek tunneb XL_STACK_LOCK_HELD=1 ise ära.) UNTYPED → OHUTU VAIKIMISI: jääb Outletis
#   nähtavaks (müügil), skript EI OLETA tüüpi → SIGNAALIB Telegrami (tüüp-link taastada admin/klassifikaator).
# ASUKOHT: ENNE [7] reindeks (kui tüüp-seosed muutuvad, indekseeritakse samal ööl).
# FAIL-SOFT: ristkuvamine = rikastus (toode on Outletis niikuinii nähtav) → HOIATUS, MITTE hard-fail.
echo "[6.8/7] outlet-ristkuvamine (preservation-skänn: typed vs untyped; read-only + signaal)"
if [ "$EXECUTE" = "1" ]; then
  OC_OUT=$(node "$ROOT/scripts/outlet-crossdisplay.mjs" --execute 2>&1) && OC_RC=0 || OC_RC=$?
  echo "$OC_OUT" | sed 's/^/  /'
  if [ "$OC_RC" != "0" ]; then
    echo "  ⚠️ [6.8] outlet-ristkuvamine rc=$OC_RC — HOIATUS (ei blokeeri): [7] reindeks JÄTKUB"
    slack "⚠️ XLM outlet-ristkuvamine [6.8] rc=$OC_RC (HOIATUS, mitte FAIL): outlet-toodete tüüp-lisakuvamine kukkus. Outlet-tooted on Outletis endiselt nähtavad. Täidab järgmine öö / käsitsi: node scripts/outlet-crossdisplay.mjs --execute"
  fi
else
  echo "  [DRY] outlet-ristkuvamine vahele (kirjutust polnud)"
fi

# ── [6.9] MORPH-ET (host) — Eesti liitsõna-otsing KIHT 1 HOOK (HARD RULE #5+#6) ──
# SAMA transform+write kui backfill (morph-et-apply.mjs --all). Öine = DEFICIT-režiim: ainult tooted,
# mille morph_et puudub/aegunud (source-hash ≠ salvestatu — self-healing, deficit ⊇ delta; eelmisel ööl
# kukkunu jõuab ISE järele). Python-morfoloogia host-CPU-l (EstNLTK pole konteineris) → DB morph_et →
# [7] reindeks indekseerib. BRÄND-AGNOSTILINE (töötab title_et peal, mitte brändi-prefiksil → kõik feedid).
# ASUKOHT: ENNE [7] reindeks (morph_et peab jõudma samal ööl indeksisse). Stack-lukk päritakse (re-entrant).
# FAIL-LOUD: süsteemne (python/DB maas, kogu partii) → fail(); morph on puhas-andme-rikastus (otsing töötab
# ka ilma — morph_et ainult parandab liitsõna-recalli) → üksik-kukkumisel samm raporteerib, EI blokeeri poodi.
echo "[6.9/7] morph-et (Eesti liitsõna-otsing KIHT 1 — deficit, self-healing, bränd-agnostiline)"
if [ "$EXECUTE" = "1" ]; then
  ME_OUT=$(node "$ROOT/scripts/morph-et-apply.mjs" --execute 2>&1) && ME_RC=0 || ME_RC=$?
  echo "$ME_OUT" | sed 's/^/  /'
  if [ "$ME_RC" != "0" ]; then
    fail "morph-et" "morph-et-apply.mjs rc=$ME_RC (süsteemne — python/EstNLTK või DB maas?)"
  fi
  ME_N=$(printf '%s' "$ME_OUT" | grep -oE 'MORPH_UPDATED=[0-9]+' | cut -d= -f2); ME_N=${ME_N:-0}
  echo "  morph_et uuendatud: $ME_N toodet (qmap MERGE → järgmine deploy toob päringu-poolde)"
else
  MED_OUT=$(node "$ROOT/scripts/morph-et-apply.mjs" 2>&1 || true)
  echo "$MED_OUT" | sed 's/^/  /'
fi

# ── [7] REINDEX (konteiner) — ainult EXECUTE (uued tooted + hinnad nähtavaks) ─
echo "[7/7] reindeks Meili"
if [ "$EXECUTE" = "1" ]; then
  docker exec "$MEDUSA_NAME" node scripts/index-meilisearch.mjs || fail "reindex" "index-meilisearch.mjs rc!=0"
else
  echo "  [DRY] reindeks vahele (kirjutust polnud)"
fi

# ── [7.35] KIHT2-VOCAB-DEFICIT (host) — folk-sõnavara GENEREERIMINE uutele L3-dele ──
# HARD RULE #5 hook: SAMA transform kui backfill (kiht2-vocab-gen.mjs), KAKS kutsujat. Kutsuja-sisend =
# DEFICIT (kiht2-vocab-deficit.mjs): live-L3-d, millel pole veel folk-sõnavara reports/kiht2-sonavara-dry.json-is.
# Deficit ⊇ delta: uus L3 ([4] auto-create / A2) = puudub OUT-ist → saab sõnavara. --merge täidab AINULT augud
# (ei taasgenereeri olemas-L3-sid → ei reset'i). ENNE [7.4] folk-sync'i (värske JSON → sync product_synonym'i).
# LLM → järgib krediit-degrade't (CREDIT_OK). Deficit-build ise = read-only (vaba). Mitte-fataalne: viga ≠ pood
# katki (uued L3-d ilma folk-laienduseta kuni järgmine öö; otsing töötab L3-nime peal) → HOIATUS.
echo "[7.35/7] kiht2-vocab-deficit (folk-sõnavara uutele L3-dele — DEFICIT, self-healing)"
if [ "$EXECUTE" = "1" ]; then
  node "$ROOT/scripts/kiht2-vocab-deficit.mjs" --out /tmp/kiht2-vocab-deficit.jsonl 2>&1 | sed 's/^/  /' || true
  if [ "$CREDIT_OK" = "1" ] && [ -s /tmp/kiht2-vocab-deficit.jsonl ]; then
    node "$ROOT/scripts/kiht2-vocab-gen.mjs" --input /tmp/kiht2-vocab-deficit.jsonl --merge --budget 3 2>&1 | sed 's/^/  /' \
      || slack "⚠️ XLM kiht2-vocab-gen [7.35] nurjus — uued L3-d ilma rahvakeelse sõnavarata kuni järgmine öö (otsing töötab L3-nime peal). Käsitsi: node scripts/kiht2-vocab-deficit.mjs --out /tmp/d.jsonl && node scripts/kiht2-vocab-gen.mjs --input /tmp/d.jsonl --merge --budget 3"
  elif [ "$CREDIT_OK" != "1" ] && [ -s /tmp/kiht2-vocab-deficit.jsonl ]; then
    echo "  ⚠️ [7.35] KREDIIT/API-DEGRADE — vocab-gen vahele ($(wc -l < /tmp/kiht2-vocab-deficit.jsonl) L3 deficit ootab); [7.4] sync JÄTKUB olemas-JSON-iga"
  else
    echo "  deficit tühi → kõigil live-L3-del on folk-sõnavara (uusi pole)"
  fi
else
  echo "  [DRY] kiht2-vocab-deficit vahele (DB-sõltuv live-L3 päring + LLM, ainult EXECUTE)"
fi

# ── [7.4] KIHT2-FOLK-SYNC (host) — rahvakeelne sõnavara → product_synonym (lang='et-kiht2') ──
# HARD RULE #5 hook: SAMA transform kui backfill (kiht2-folk-sync.mjs). TÄIS-ASENDUS = delta (reconcilib
# reports/kiht2-sonavara-dry.json → kanal), idempotentne. --no-sync: DB-write ENNE [7.5], mis sünkib Meili't.
# Mitte-fataalne: viga ≠ pood katki (KIHT 2 laiendus puudu kuni järgmine öö) → HOIATUS.
echo "[7.4/7] kiht2-folk-sync (rahvakeelne sõnavara → product_synonym, lang=et-kiht2)"
if [ "$EXECUTE" = "1" ]; then
  node "$ROOT/scripts/kiht2-folk-sync.mjs" --execute --no-sync 2>&1 | sed 's/^/  /' \
    || slack "⚠️ XLM kiht2-folk-sync [7.4] nurjus — KIHT 2 rahvakeelne otsing-laiendus puudu kuni järgmine öö (otsing töötab). Käsitsi: node scripts/kiht2-folk-sync.mjs --execute"
else
  echo "  [DRY] kiht2-folk-sync vahele"
fi

# ── [7.5] SYNC-SYNONYMS (konteiner) — KRIITILINE: reindeks [7] KUSTUTAB Meili synonyms ──
# Taasta synonyms DB product_synonym'ist (word+synonyms+variants, täis-ühendatud). PEAB olema PÄRAST [7] JA [7.4].
# Mitte-fataalne: sync-viga ≠ pood katki (otsing töötab, sünonüümid puudu kuni järgmine sync) → HOIATUS.
echo "[7.5/7] sync-synonyms (taasta Meili synonyms — reindeks kustutas)"
if [ "$EXECUTE" = "1" ]; then
  docker exec "$MEDUSA_NAME" node scripts/sync-synonyms.mjs 2>&1 | sed 's/^/  /' \
    || slack "⚠️ XLM sync-synonyms [7.5] nurjus — Meili synonyms puudu kuni järgmine sync (otsing töötab, aga sünonüümid/variandid ei laienda). Käsitsi: docker exec \$MEDUSA node scripts/sync-synonyms.mjs"
else
  echo "  [DRY] sync vahele (reindeksit polnud)"
fi

# ── [7.6] OTSING-REGRESS (host) — Eesti liitsõna-otsing KIHT 1 verifitseerimine ──
# PÄRAST reindeksit + sünonüüm-synci: päri REAALSET storefront'i /api/search (locale=et) iga sõnaga failist
# reports/otsing-regress-sonad.txt → iga PEAB leidma >= min toodet (SUHTELINE lävi). Testib KOGU päringu-teed
# (lemma + põhisõna-fallback + Meili morph_et). Kukub → --notify Telegram (fail-loud). Mitte-fataalne poodile
# (otsing töötab, ainult liitsõna-recall halvenes) → HOIATUS + Telegram, EI katkesta pipeline'i.
echo "[7.6/7] otsing-regress (liitsõna-otsing KIHT 1 verifitseerimine → Telegram kui kukub)"
if [ "$EXECUTE" = "1" ]; then
  node "$ROOT/scripts/otsing-regress-check.mjs" --notify 2>&1 | sed 's/^/  /' \
    || echo "  ⚠️ otsing-regress leidis kukkumisi (Telegram saadetud) — liitsõna-otsing vajab kontrolli (morph_et/qmap/reindeks)"
else
  echo "  [DRY] otsing-regress vahele (storefront päring = live-verifitseerimine, ainult EXECUTE)"
fi

# ── [7.7] HANDLE-DRIFT TURVAVÕRK (host) — P11: redirect iga handle-muutusele, mis läks helperit möödudes ──
# recordProductHandleRedirect() on PEAMINE tee (split-spu). See kontroll püüab AINULT triivi, mis tekkis
# helperit MÖÖDA (uus skript/admin/käsitsi-SQL/migratsioon). Võrdleb tänast handle-seisu eilse snapshot'iga →
# surnud vana handle + puuduv redirect → lisab turvavõrk-301 + Telegram. Jookseb KA krediit-degrade'il (ei vaja
# LLM-i). Pipeline hoiab juba stack-lukku (XL_STACK_LOCK_HELD=1 → node acquire = re-entrant no-op). Mitte-fataalne:
# viga ≠ pood katki → HOIATUS. DRY: read-only, snapshot bootstrap'itakse esimesel jooksul.
echo "[7.7/7] handle-drift turvavõrk (redirect helperit-möödunud handle-muutustele → Telegram kui leitud)"
if [ "$EXECUTE" = "1" ]; then
  node "$ROOT/scripts/check-handle-drift.mjs" --execute --notify --db "$DB_NAME" 2>&1 | sed 's/^/  /' \
    || slack "⚠️ XLM handle-drift [7.7] rc!=0 (HOIATUS, mitte FAIL): handle-triivi-kontroll kukkus (stack-lukk/DB?). Pood uueneb. Triiv jääb järgmiseks jooksuks. Käsitsi: node scripts/check-handle-drift.mjs --execute --notify"
else
  node "$ROOT/scripts/check-handle-drift.mjs" --db "$DB_NAME" 2>&1 | sed 's/^/  /' || echo "  ⚠️ [DRY] handle-drift kontroll rc!=0 (mitte-fataalne)"
fi

# ── [7.8/7] väljaminevad feedid: Google Merchant + osta.ee + Meta/Facebook (locale-parametriseeritud) ─
# Feed-gen = EKSPORT (kogu ostetav korpus SELLES keeles, MITTE delta — feed loetleb iga kord KÕIK
# sobivad tooted). Jookseb peale [7] reindeks (feed-instock loeb Meili in_stock tõe). HOST-run
# (nagu [4][5][6]) → OUTPUT /tmp → docker cp medusa:/data (volume püsib recreate'il) → backend
# route /store/<x>-feed serveerib, storefront proxy /feeds/<x>.xml annab avaliku URL-i.
# KÕIK = SAMA SSoT (scripts/lib/feed-common.mjs: sama kõlblikkus + hind + laoseis + kategooria).
# LOCALE (Tarmo 2027-01-01, HARD RULE #14): FEED_LOCALE env (et|en) valib keele — iga keel OMA
# keele tekstiga eraldi feed-faili. ET = legacy failinimi (google-feed.xml), muu keel = -LOCALE
# suffiks (google-feed-en.xml). RU lisandub = lisa rida "en"→"ru" (0 koodimuudatust generaatoris).
# osta.ee = ET-only (Eesti turg). FAIL-LOUD WARN (nagu [7.7]): generaator fail-loud (emitted<1000 →
# exit!=0); import ei abordi — Telegram HOIATUS, feed jääb vana kuni järgmine jooks. Kanalid = cutover.
echo "[7.8/7] väljaminevad feedid (Google + osta.ee + Meta · et+en locale-parametriseeritud)"
if [ "$EXECUTE" = "1" ]; then
  # locale|script|tmp-fail|/data-failinimi — üks tsükkel, kõik keeled+vormingud (HARD RULE #5/#14)
  for FEED_SPEC in \
    "et|generate-google-feed.mjs|/tmp/google-feed-et.xml|google-feed.xml" \
    "en|generate-google-feed.mjs|/tmp/google-feed-en.xml|google-feed-en.xml" \
    "et|generate-osta-feed.mjs|/tmp/osta-ee.xml|osta-ee.xml" \
    "et|generate-facebook-feed.mjs|/tmp/facebook-feed-et.xml|facebook-feed.xml" \
    "en|generate-facebook-feed.mjs|/tmp/facebook-feed-en.xml|facebook-feed-en.xml"; do
    FEED_LOC="${FEED_SPEC%%|*}"; FEED_REST="${FEED_SPEC#*|}"
    FEED_SCRIPT="${FEED_REST%%|*}"; FEED_REST="${FEED_REST#*|}"
    FEED_TMP="${FEED_REST%%|*}"; FEED_DATA="${FEED_REST#*|}"
    if FEED_LOCALE="$FEED_LOC" MEDUSA_URL="${FEED_MEDUSA_URL:-}" MEDUSA_API_KEY="${FEED_MEDUSA_PUBLISHABLE_KEY:-}" \
       MEDUSA_REGION_ID="${FEED_MEDUSA_REGION_ID:-}" MEILISEARCH_HOST="${FEED_MEILI_HOST:-}" \
       MEILISEARCH_KEY="${FEED_MEILI_KEY:-}" OUTPUT_PATH="$FEED_TMP" \
       node "$ROOT/scripts/$FEED_SCRIPT" 2>&1 | sed 's/^/  /'; then
      if docker cp "$FEED_TMP" "$MEDUSA_NAME":/data/"$FEED_DATA" 2>&1 | sed 's/^/  /'; then
        echo "  ✅ $FEED_DATA ($FEED_LOC) → /data (serveeritav /feeds/$FEED_DATA)"
      else
        slack "⚠️ XLM feeds [7.8] docker cp nurjus: $FEED_DATA ei jõudnud /data-sse. Feed jääb vana. Käsitsi: docker cp $FEED_TMP <medusa>:/data/$FEED_DATA"
      fi
    else
      slack "⚠️ XLM feeds [7.8] rc!=0 (HOIATUS, mitte FAIL): $FEED_SCRIPT ($FEED_LOC) kukkus (Meili maas / korpus katki / API?). Import OK, feed jääb vana. Käsitsi: FEED_LOCALE=$FEED_LOC FEED_* env + node scripts/$FEED_SCRIPT"
    fi
  done
else
  echo "  [DRY] feed-gen vahele (EXECUTE-only — docker cp /data on write)"
fi

# ── review-bucket nähtavus (alati — ka DRY) ──────────────────────────────────
# Telegram-push ainult EXECUTE'l JA kui midagi ootab (digest ise gate'ib items>0 → ei spämmi).
echo ""
node "$ROOT/scripts/pipeline-review-digest.mjs" \
  $([ "$EXECUTE" = "1" ] && echo "" || echo "--from-json /tmp/pipeline-classify-results.json") \
  $([ "$EXECUTE" = "1" ] && echo "--telegram" || echo "") \
  $([ -n "$SLACK" ] && [ "$EXECUTE" = "1" ] && echo "--slack" || echo "") || true

echo ""
echo "=== IMPORT-PIPELINE DONE ($MODE) $(date -u +%FT%TZ) — kestus $(( $(date -u +%s) - RUN_START ))s ==="
if [ "$EXECUTE" = "1" ]; then
  # Review-bucket kogusumma = klassifikaator + sünonüümid (sama, mida digest näitab). 2>/dev/null||? = fail-safe.
  REVIEW_N=$(dbq "SELECT (SELECT count(*) FROM classification_review WHERE status='pending') + (SELECT count(*) FROM synonym_review WHERE status='pending')" 2>/dev/null || echo "?")
  DUR=$(( $(date -u +%s) - RUN_START ))
  slack "$(printf '✅ XLM import-pipeline OK (%ss)\nUusi tooteid: %s · dup-skip: %s · Review-bucketis ootab: %s (sünon+klass)' "$DUR" "${CREATED_N:-0}" "${SKIPPED_N:-0}" "$REVIEW_N")"
fi

# ── [8] PÄEVANE KULU-KOKKUVÕTE (Tarmo 2026-12-14) — kulu-trend + krediit-probe-staatus → Telegram ──
# Mitte-gate (alati exit 0). EXECUTE-only (DRY ei saada päris-kokkuvõtet). Jookseb KA krediit-degrade'il
# (ei vaja LLM-i; probe on 1-token). API EI anna krediidi $-jääki → see päevane trend + probe-staatus (OK/maas)
# on Tarmo fallback jäägi-hoiatuse asemel (esimese-vea alert = alertCreditLow probe/mid-run juures).
if [ "$EXECUTE" = "1" ]; then
  echo ""
  echo "[8] päevane kulu-kokkuvõte → Telegram"
  node "$ROOT/scripts/credit-daily-summary.mjs" 2>&1 | sed 's/^/  /' || echo "  ⚠️ kulu-kokkuvõte rc!=0 (mitte-fataalne)"
fi
# NB: EI tee enam `trap - EXIT` — _pipeline_atexit PEAB jooksma normaalse lõpu korral (rc=0), et stack-lukk
# vabaneks. rc=0 → vea-teadet ei prindi (rc-kontroll handleris), ainult release. (Vana `trap - EXIT` oli leke.)
