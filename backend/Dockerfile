# syntax=docker/dockerfile:1.7
# XLMarket Medusa backend — multi-stage build for Coolify

# ---------- Stage 1: builder ----------
FROM node:22-alpine AS builder
WORKDIR /app

# DO NOT set NODE_ENV=production here — medusa build needs devDependencies (typescript, vite, esbuild)
ENV NPM_CONFIG_LOGLEVEL=warn

COPY package.json package-lock.json* ./
RUN npm ci --include=dev --no-audit --no-fund

COPY . .

# Admin-SPA backend-URL KÜPSETATAKSE build-ajal (medusa-config.ts:84 loeb
# process.env.MEDUSA_BACKEND_URL || "https://xlmarket.ee"). Ilma selle ARG/ENV-ita
# küpses admin-bundle'i ALATI default "https://xlmarket.ee" → staging-api-lt serveeritud
# /app kutsus külmutatud prod-domeeni (405) → iga /app login "Failed to fetch".
# Väärtus tuleb compose build.args kaudu (MEDUSA_ADMIN_PUBLIC_URL env, per-keskkond:
# staging=https://staging-api.xlmarket.ee, prod default=https://xlmarket.ee).
ARG MEDUSA_BACKEND_URL
ENV MEDUSA_BACKEND_URL=$MEDUSA_BACKEND_URL

RUN npm run build

# ---------- Stage 2: runner ----------
# Medusa v2 production pattern: serve from .medusa/server/ which is self-contained
# (includes own package.json, public/admin/, compiled src/)
FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=9000 \
    HOSTNAME=0.0.0.0 \
    SKIP_MEILISEARCH_STARTUP_INDEXING=true \
    # Keela Node happy-eyeballs (autoSelectFamily) — Alpine/musl+Docker põhjustab
    # ~5s vahelduvaid connect-stalle (redis/meili/db hostinime-ühendused) →
    # cart-loomine + SSR fetch'id flaky/timeout. Single-stack IPv4, IPv6 pole vaja.
    NODE_OPTIONS=--no-network-family-autoselection

RUN apk add --no-cache dumb-init wget && \
    addgroup --system --gid 1001 medusa && \
    adduser --system --uid 1001 medusa

# Copy the entire built .medusa/server/ as the runtime root
COPY --from=builder --chown=medusa:medusa /app/.medusa/server/ ./
COPY --from=builder --chown=medusa:medusa /app/scripts/index-meilisearch.mjs ./scripts/index-meilisearch.mjs
# Feed-pipeline draft-importer (samm [3]): loob feedist UUSI SKU-sid status='draft', ilma
#   kategooria/hinnata (klass [4] + reprice [5] täidavad). AINULT Medusa framework + node
#   builtins (crypto/fs) — 0 lokaalset lib-dep'i. VAJALIK cronile: runtime-stage kopeerib
#   skriptid nimekaupa (COPY . . on ainult builderis) → ilma selleta importer image'ist puudu.
COPY --from=builder --chown=medusa:medusa /app/scripts/import-new-drafts.mjs ./scripts/import-new-drafts.mjs
# AKTIIVNE Scheduled Task (churned→OOS + cache-värskus): sh scripts/refresh-feed-cache.sh
#   Stock-only (download → build-cache /data → reindeks), wget-põhine (konteineris pole curl-i),
#   EI puutu hindu. Vt reports/churned-oos-juur-2026-07-23.md.
COPY --from=builder --chown=medusa:medusa /app/scripts/refresh-feed-cache.sh ./scripts/refresh-feed-cache.sh
# Arhiveerimis-loogika: feed-status-stamp (last_seen_in_feed + feed_status, refresh sammu 3/4) +
#   archive-proposals (>90p kadunud → ettepanek; --execute delist'ib, leht+URL jäävad SEO-le).
COPY --from=builder --chown=medusa:medusa /app/scripts/feed-status-stamp.mjs ./scripts/feed-status-stamp.mjs
COPY --from=builder --chown=medusa:medusa /app/scripts/archive-proposals.mjs ./scripts/archive-proposals.mjs
# Saadavuse ÜKS tõde: sync-medusa-inventory (churned/OOS → Medusa stocked=0, ostukorv/checkout
# blokk) + lib/feed-stock (jagatud isOosFromFeed otsus, mida impordib ka index-meilisearch).
COPY --from=builder --chown=medusa:medusa /app/scripts/sync-medusa-inventory.mjs ./scripts/sync-medusa-inventory.mjs
COPY --from=builder --chown=medusa:medusa /app/scripts/lib/feed-stock.mjs ./scripts/lib/feed-stock.mjs
# lib/own-stock-map (Järk 2c: xl_stock_cost → Map<sku,qty>, fail-safe) — impordib nii
#   sync-medusa-inventory kui index-meilisearch (oma laoseis → in_stock/stocked_quantity SSoT).
#   Ilma selleta konteineri reindeks + öine sync kukuvad ERR_MODULE_NOT_FOUND.
COPY --from=builder --chown=medusa:medusa /app/scripts/lib/own-stock-map.mjs ./scripts/lib/own-stock-map.mjs
# lib/brand-derive (deriveBrandSlug/deriveBrandName SSoT, inline BRAND_NAMES, 0 faili-dep) — impordib
#   index-meilisearch (brand/brand_name väljad). 51a48b66 eraldas inline'ist, aga unustas selle COPY-rea
#   → konteineri reindeks kukkus ERR_MODULE_NOT_FOUND (2026-11-20). Ilma selleta öine 03:00 reindeks sureb.
COPY --from=builder --chown=medusa:medusa /app/scripts/lib/brand-derive.mjs ./scripts/lib/brand-derive.mjs
# lib/eligibility-core (kõlblikkus-reegli SSoT, HARD RULE #5, node-vaba 0-dep) — impordib index-meilisearch
#   (`eligible` facet avalehe slaidrile). SAMA reegel kui feed-common collectEligible. Ilma selle COPY-reata
#   öine 03:00 reindeks sureb ERR_MODULE_NOT_FOUND (vrd brand-derive 2026-11-20 juhtum).
COPY --from=builder --chown=medusa:medusa /app/scripts/lib/eligibility-core.mjs ./scripts/lib/eligibility-core.mjs
# Feed-sync-bulk skriptid (build-cache + reindeks + synonyms). ⚠️ feed-sync-bulk.sh ISE EI ole
#   praegu cron-ohutu: selle [2/5] feed-bulk-price.mjs = flat MAP×1.15, mis KONFLIKTIB uue
#   pricing-engine'iga (computeRetail kulu+kaal) → revertiks hinnad iga 4h. Ära wire'i cronina
#   enne kui feed-bulk-price viiakse pricing-engine'ile. Cache/reindeks käib refresh-feed-cache.sh'ist.
COPY --from=builder --chown=medusa:medusa /app/scripts/build-vevor-feed-cache.mjs ./scripts/build-vevor-feed-cache.mjs
COPY --from=builder --chown=medusa:medusa /app/scripts/feed-bulk-price.mjs ./scripts/feed-bulk-price.mjs
COPY --from=builder --chown=medusa:medusa /app/scripts/sync-synonyms.mjs ./scripts/sync-synonyms.mjs
COPY --from=builder --chown=medusa:medusa /app/scripts/feed-sync-bulk.sh ./scripts/feed-sync-bulk.sh
# warm-cache.sh — homepage külm-render 504 leevendus (Coolify Scheduled Task iga 15min
# + feed-sync [8/8]). POSIX sh (konteineris pole bash). Vt scaling-doc §17/§19.
COPY --from=builder --chown=medusa:medusa /app/scripts/warm-cache.sh ./scripts/warm-cache.sh
# Uudiskirja-nõusolekute tabeli ÜHEKORDNE setup (idempotentne DDL, `node scripts/setup-newsletter-consent.mjs`).
#   AINULT pg + node builtins. Vajalik image's, et tabel saaks luua ka pärast DB-reset'i / prod-cutover'it
#   ilma docker cp'ta. Moodul ise (src/modules/newsletter) kompileeritakse medusa build'iga → ei vaja COPY-rida.
COPY --from=builder --chown=medusa:medusa /app/scripts/setup-newsletter-consent.mjs ./scripts/setup-newsletter-consent.mjs
# Uudiskirja-koondstatistika SSoT-SQL (HARD RULE #5: sama fail, mida loeb weekly-qa [4b]).
#   Loeb backend/src/api/admin/newsletter/route.ts (fs.readFileSync) runtime'is → admin-tiles.
#   Mitte-TS asset → medusa build EI kopeeri .medusa/server'i → vajab eksplitsiitset COPY-rida
#   (sama muster kui filter-profiles.yaml). Ilma selleta admin-tiles näitab "—" (list töötab edasi).
COPY --from=builder --chown=medusa:medusa /app/scripts/sql/newsletter-stats.sql ./scripts/sql/newsletter-stats.sql
COPY --from=builder --chown=medusa:medusa /app/src/filters ./src/filters
COPY --from=builder --chown=medusa:medusa /app/src/data/filter-profiles.yaml ./src/data/filter-profiles.yaml
# pricing-rules.generated.yaml — ÜKS tõeallikas (HARD #5). Allikas = config/pricing-rules.yaml
#   (repo-juur, VÄLJASPOOL ./backend build-konteksti → EI ole otse kopeeritav). Deploy-samm
#   regen_pricing_fallback() (coolify-deploy.sh) genereerib sellest backend/src/data/pricing-rules.generated.yaml
#   (build-konteksti SEES, git-committed, --check guard = S40 smoke-valve). `medusa build` EI emiteeri
#   ÜHTEGI yaml-i .medusa/server'i (ka filter-profiles vajab eksplitsiitset COPY-rida — sama muster) →
#   see COPY-rida toob generated yaml konteineri /app/src/data/-i. Ilma selleta loadRules() tagastab
#   null → kulu/marginaal = unknown (fail-loud, EI hardcode'itud peeglit, HARD #5). KONTROLL (deploy-teade):
#   docker exec <medusa> node -e 'console.log(require("/app/src/lib/pricing-invert.js").pricingRulesVersion())' → "1".
COPY --from=builder --chown=medusa:medusa /app/src/data/pricing-rules.generated.yaml ./src/data/pricing-rules.generated.yaml
# suppliers.generated.yaml — ÜKS tõeallikas (HARD #5). Allikas = config/suppliers.yaml (repo-juur,
#   VÄLJASPOOL ./backend build-konteksti). Deploy regen_suppliers_fallback() genereerib sellest
#   backend/src/data/suppliers.generated.yaml (git-committed, --check guard = smoke). Ilma selleta
#   loadSuppliers() ei leia faili → tarnija NIMI = null (xl-order-enrich/product-lookup/cost-snapshot).
COPY --from=builder --chown=medusa:medusa /app/src/data/suppliers.generated.yaml ./src/data/suppliers.generated.yaml
# fulfillment.generated.yaml — ÜKS tõeallikas (HARD #5). Allikas = config/fulfillment.yaml (repo-juur,
#   VÄLJASPOOL ./backend build-konteksti). Deploy regen_fulfillment_fallback() genereerib sellest
#   backend/src/data/fulfillment.generated.yaml. Ilma selleta loadFulfillmentConfig() ei leia faili →
#   0 tarneviisi → kassa ei paku ühtegi viisi (moodul 6).
COPY --from=builder --chown=medusa:medusa /app/src/data/fulfillment.generated.yaml ./src/data/fulfillment.generated.yaml
# l1-l2-overrides.json — categorization-queue create_rule POST loeb seda (src/taxonomy/rules/).
#   `medusa build` viskab .json ära .medusa/server/src-ist → eksplitsiitne COPY builder-src-ist (kus
#   originaal säilib). MÄRKUS: create_rule KIRJUTAB ka siia (writeFileSync) → konteineris EFEMEERNE
#   (redeploy taastab image-versiooni); püsiv kirjutus = OOTEL (UI: "järgmine faas"). Lugemine töötab.
COPY --from=builder --chown=medusa:medusa /app/src/taxonomy/rules/l1-l2-overrides.json ./src/taxonomy/rules/l1-l2-overrides.json

# PDF-fondid (Noto Sans, OFL) — invoice/credit-note/withdrawal PDF-id (pdf-font.ts SSoT).
#   `medusa build` viskab .ttf ära .medusa/server-ist → eksplitsiitne COPY builder-src-ist.
#   Ilma selleta: runtime registerPdfFonts → "PDF-font puudub" → arve/kreedit PDF kukub.
COPY --from=builder --chown=medusa:medusa /app/src/lib/fonts ./src/lib/fonts

# Install production deps using the package.json from .medusa/server
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# Debug-preload (event-loop block tuvastaja) — AKTIIVNE ainult kui DEBUG_BLOCKED_AT
# env + NODE_OPTIONS=--require /app/debug-blocked-at.cjs (ainult staging-uuring).
# blocked-at = 0 sõltuvust (standalone async_hooks). npm ci wipe'b node_modules,
# seega kopeerime PEALE seda. Prod-ohutu: ilma env/--require'ita no-op.
COPY --from=builder --chown=medusa:medusa /app/debug-blocked-at.cjs ./debug-blocked-at.cjs
COPY --from=builder --chown=medusa:medusa /app/node_modules/blocked-at ./node_modules/blocked-at

# --require alles NÜÜD (peale npm ci + COPY), et build-aegne npm ci EI prooviks
# faili laadida. Aktiveerub ainult kui DEBUG_BLOCKED_AT env seatud (vt .cjs).
ENV NODE_OPTIONS="--no-network-family-autoselection --require /app/debug-blocked-at.cjs"

# The Meilisearch plugin ships one-shot cron jobs that run a full product and
# category reindex during Medusa startup. On the live catalog this delays the
# API listener long enough for Coolify health checks to fail and leaves the
# storefront undeployed. Keep runtime indexing explicit instead of blocking boot.
RUN node <<'NODE'
const fs = require("fs")

const patches = [
  {
    file: "/app/node_modules/@rokmohar/medusa-plugin-meilisearch/.medusa/server/src/jobs/meilisearch-products-index.js",
    needle: "    logger.info('Starting product indexing...');",
    guard: "    if (process.env.SKIP_MEILISEARCH_STARTUP_INDEXING !== 'false') { logger.info('Skipping product indexing on startup'); return; }\n",
  },
  {
    file: "/app/node_modules/@rokmohar/medusa-plugin-meilisearch/.medusa/server/src/jobs/meilisearch-categories-index.js",
    needle: "    logger.info('Starting category indexing...');",
    guard: "    if (process.env.SKIP_MEILISEARCH_STARTUP_INDEXING !== 'false') { logger.info('Skipping category indexing on startup'); return; }\n",
  },
  {
    // EELTINGIMUS #1 (2026-06-08): plugin loader rakendab indexSettings IGAL boot'il
    // (updateSettings PATCH) → Meili 1.41 intermittent 408 → kukutab deploy'd +
    // blokeerib multi-instance boot'i. Settingsid on SSoT index-meilisearch.mjs's
    // (feed-sync rakendab). SKIP boot'il → töökindlad/kiired deploy'd + unblock scaling.
    file: "/app/node_modules/@rokmohar/medusa-plugin-meilisearch/.medusa/server/src/modules/meilisearch/loaders/index.js",
    needle: "    await Promise.all(Object.entries(settings || {}).map(async ([indexName, value]) => {",
    guard: "    if (process.env.SKIP_MEILISEARCH_STARTUP_INDEXING !== 'false') { console.log('[meili] Skipping settings update on startup (SSoT: index-meilisearch.mjs)'); return; }\n",
  },
]

for (const { file, needle, guard } of patches) {
  const source = fs.readFileSync(file, "utf8")
  if (source.includes(guard)) continue
  if (!source.includes(needle)) {
    throw new Error(`Could not patch Meilisearch startup job: ${file}`)
  }
  fs.writeFileSync(file, source.replace(needle, `${guard}${needle}`))
}
NODE

USER medusa

EXPOSE 9000

HEALTHCHECK --interval=30s --timeout=10s --start-period=600s --retries=5 \
    CMD wget --no-verbose --tries=1 --spider http://127.0.0.1:9000/health || exit 1

ENTRYPOINT ["dumb-init", "--"]
CMD ["npm", "run", "start"]
