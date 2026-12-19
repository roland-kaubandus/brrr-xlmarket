#!/usr/bin/env node
/**
 * feed-source.mjs — SSoT VÄRSKE-FEEDI lahendaja + VANANEMIS-VÄRAV (HARD RULE #5/#6).
 *
 * MIKS: käsitsi-skriptid (reprice, margin-backfill, enrich, rebuild-categories, import-feed-v2)
 *   vaikimisi kasutasid repo-koopiat backend/data/feeds/vevor-571.xlsx, mida 4h-cron (konteineri
 *   /data) EI puutu → aegus vaikselt (nähtud: Jul-22 koopia 5 kuud vana). DRY jooksis vana feedi
 *   peal. Nüüd: eelista KONTEINERI värsket /data/vevor-571.xlsx; valitud fail vanem kui MAX_AGE_DAYS
 *   → KUKUB LÄBI (loud throw), MITTE vaikne aegumine.
 *
 * Kasutus:
 *   import { resolveFeedXlsx } from "./lib/feed-source.mjs";
 *   const { path, source, ageDays } = resolveFeedXlsx({ explicitPath });  // throw kui aegunud
 *   // test-feed (teadlik vana): FEED_ALLOW_STALE=1  või  resolveFeedXlsx({ allowStale:true })
 */
import { execSync } from "node:child_process";
import { statSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MAX_AGE_DAYS = Number(process.env.FEED_MAX_AGE_DAYS) || 2;
const CONTAINER_FEED = "/data/vevor-571.xlsx";

const ageDaysOf = (p) => (Date.now() - statSync(p).mtimeMs) / 86_400_000;

function tryContainerCopy(destDir) {
  try {
    const medusa = execSync(
      "docker ps --format '{{.Names}}' | grep -E '^medusa-k33g' | grep -v worker | head -1",
      { encoding: "utf8" },
    ).trim();
    if (!medusa) return null;
    const dest = `${destDir.replace(/\/$/, "")}/vevor-571-container.xlsx`;
    execSync(`docker cp ${medusa}:${CONTAINER_FEED} ${dest}`, { stdio: "ignore" });
    return existsSync(dest) ? dest : null;
  } catch {
    return null;
  }
}

/**
 * @param {{explicitPath?:string|null, allowStale?:boolean, tmpDir?:string}} opts
 * @returns {{path:string, source:"explicit"|"container-fresh"|"repo-fallback", ageDays:number}}
 */
export function resolveFeedXlsx({ explicitPath = null, allowStale = false, tmpDir = "/tmp" } = {}) {
  const allow = allowStale || process.env.FEED_ALLOW_STALE === "1";
  let path, source;
  if (explicitPath) {
    path = explicitPath;
    source = "explicit";
  } else if (existsSync(CONTAINER_FEED)) {
    // Konteineri sees jooksev skript: /data/vevor-571.xlsx on otse-ligipääsetav (värske, 4h-cron).
    path = CONTAINER_FEED;
    source = "container-local";
  } else {
    const c = tryContainerCopy(tmpDir);   // host: kopeeri konteineri värske koopia
    if (c) {
      path = c;
      source = "container-fresh";
    } else {
      path = fileURLToPath(new URL("../../backend/data/feeds/vevor-571.xlsx", import.meta.url));
      source = "repo-fallback";
    }
  }
  if (!existsSync(path)) throw new Error(`feed-source: feed-fail puudub: ${path}`);
  const age = ageDaysOf(path);
  if (age > MAX_AGE_DAYS && !allow) {
    throw new Error(
      `❌ FEED AEGUNUD: ${path} on ${age.toFixed(1)} päeva vana (> ${MAX_AGE_DAYS}p lubatud). ` +
      `Allikas=${source}. Värske feed: konteiner ${CONTAINER_FEED} (4h-cron). ` +
      `Teadlik test-feed: FEED_ALLOW_STALE=1.`,
    );
  }
  return { path, source, ageDays: age };
}
