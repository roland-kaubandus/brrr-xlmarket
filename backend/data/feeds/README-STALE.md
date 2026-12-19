# ⚠️ backend/data/feeds/ — STALE TEST-ONLY koopiad

Need xlsx/json failid EI OLE git-tracked (`.gitignore: backend/data/feeds/*.xlsx`) ja on
LOKAALSED JÄÄGID (nt `vevor-571.TEST-ONLY-STALE.xlsx` = Jul-22, 5 kuud vana).

**ÄRA kasuta neid hinna-/laoseisu-/impordi-skriptides.** VÄRSKE feed = konteineri
`/data/vevor-571.xlsx` (4h-cron laeb S3-st).

Kõik käsitsi-skriptid (pipeline-reprice, pipeline-margin-backfill, enrich-products,
rebuild-categories, import-feed-v2) kasutavad nüüd `scripts/lib/feed-source.mjs`
`resolveFeedXlsx()`-i: vaikimisi värske konteineri-feed; valitud fail > 2 päeva vana
→ KUKUB LÄBI (loud throw), MITTE vaikne aegumine. Teadlik test-feed: `FEED_ALLOW_STALE=1`.
