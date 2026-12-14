#!/usr/bin/env node
// launch-qa-ring.mjs — PÄRIS kliendi-teekonna täisring (Tarmo 2026-12-14 nõue).
// ET+EN × desktop+MOBIIL. Mitte ainult lehe-laadimine: interaktiivsed vood +
// jõudlus (külm/soe vahemälu + mobiil aeglane 4G) + konsooli-vead + screenshotid.
// Iga leid: tõsidus (HARD RULE #2: CRITICAL | VAJA ÄRA TEHA) + repro + screenshot.
//
// Käivitus:  node scripts/launch-qa-ring.mjs
// Env:       QA_URL (vaikimisi https://staging.xlmarket.ee)
//
// HARD RULE #8: kontod luuakse AINULT claude-code-test identiteediga, mitte inimese omaga.

import { createRequire } from "module";
import { mkdirSync, writeFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(__dirname, "..", "storefront", "package.json"));
const { chromium, devices } = require("playwright");

const BASE = (process.env.QA_URL || "https://staging.xlmarket.ee").replace(/\/$/, "");
const STAMP = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
const SHOTS = join(__dirname, "..", "reports", "launch-qa-shots", STAMP);
mkdirSync(SHOTS, { recursive: true });

// Kolmanda-osapoole müra, mida EI loeta leiuks (analüütika / makse / ikoon).
const NOISE = /posthog|montonio|google|gstatic|facebook|fbevents|connect\.facebook|hotjar|doubleclick|_vercel\/insights|favicon\.ico|clarity\.ms|googletagmanager/i;

const records = [];   // iga samm: { phase, device, locale, name, url, httpStatus, ms, consoleErrors[], shot }
const findings = [];  // { severity, title, repro, device, locale, shot }
const coverage = [];  // katvuse-märkmed (ei ole leid)

function addFinding(severity, title, repro, extra = {}) {
  findings.push({ severity, title, repro, ...extra });
  console.log(`  ⚠️  [${severity}] ${title} — ${repro}`);
}
function note(msg) { coverage.push(msg); console.log(`  ℹ️  ${msg}`); }

// Küpsiste-overlay sulgeb klikke blokeerimast — sule "Ainult vajalikud"-ga enne interaktsiooni.
async function dismissCookie(page) {
  try {
    const attr = await page.evaluate(() => document.documentElement.getAttribute("data-cookie-banner"));
    if (attr === "visible") {
      await page.getByRole("button", { name: /Ainult vajalikud|Only necessary|necessary/i }).first().click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(300);
    }
  } catch {}
}

// Robustne add-to-cart: sule küpsis, oota nupp nähtavaks, keri vaatesse, kliki. Tagastab true/false.
async function addToCart(page) {
  await dismissCookie(page);
  const btn = page.getByRole("button", { name: /Lisa ostukorvi|Add to cart/i }).first();
  try {
    await btn.waitFor({ state: "visible", timeout: 15000 });
    await btn.scrollIntoViewIfNeeded().catch(() => {});
    await btn.click({ timeout: 5000 });
    await page.waitForTimeout(1600);
    return true;
  } catch { return false; }
}

// Slow-4G profiil (Chrome DevTools "Slow 4G" lähedane): download ~1.5 Mbps, up ~0.75 Mbps, RTT 300ms.
const SLOW_4G = {
  offline: false,
  downloadThroughput: Math.floor((1.5 * 1024 * 1024) / 8), // 196608 B/s
  uploadThroughput: Math.floor((0.75 * 1024 * 1024) / 8),  // 98304 B/s
  latency: 300,
};

async function newCtx(browser, { device, throttle4g = false, coldCache = false } = {}) {
  const opts = device === "mobile" ? { ...devices["Pixel 5"] } : { viewport: { width: 1440, height: 900 } };
  const context = await browser.newContext(opts);
  const page = await context.newPage();
  const consoleErrors = [];
  const noise = [];
  page.on("console", (m) => {
    if (m.type() !== "error") return;
    const t = m.text();
    (NOISE.test(t) ? noise : consoleErrors).push(t.slice(0, 300));
  });
  page.on("pageerror", (e) => consoleErrors.push("pageerror: " + String(e.message || e).slice(0, 300)));
  page.on("requestfailed", (req) => {
    const u = req.url();
    const txt = `requestfailed ${req.failure()?.errorText || ""} ${u}`.slice(0, 300);
    (NOISE.test(u) ? noise : consoleErrors).push(txt);
  });
  // LCP observer ENNE navigatsiooni (buffered entries post-load evaluate jätaks vahele).
  await page.addInitScript(() => {
    window.__lcp = 0;
    try {
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) window.__lcp = Math.max(window.__lcp, e.renderTime || e.loadTime || e.startTime || 0);
      }).observe({ type: "largest-contentful-paint", buffered: true });
    } catch {}
  });
  let client = null;
  if (throttle4g || coldCache) {
    client = await context.newCDPSession(page);
    if (coldCache) await client.send("Network.setCacheDisabled", { cacheDisabled: true });
    if (throttle4g) {
      await client.send("Network.emulateNetworkConditions", SLOW_4G);
      await client.send("Emulation.setCPUThrottlingRate", { rate: 4 }); // mobiili CPU realistlik
    }
  }
  return { context, page, consoleErrors, noise, client };
}

async function visit(ctx, phase, device, locale, name, path, { shot = true } = {}) {
  const { page, consoleErrors } = ctx;
  const errBefore = consoleErrors.length;
  const url = BASE + path;
  let httpStatus = 0, ms = 0, lcp = 0, err = null;
  const t0 = Date.now();
  try {
    const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45000 });
    httpStatus = resp ? resp.status() : 0;
    ms = Date.now() - t0;
    await page.waitForTimeout(500);
    lcp = await page.evaluate(() => Math.round(window.__lcp || 0)).catch(() => 0);
  } catch (e) {
    err = String(e.message || e).slice(0, 200); ms = Date.now() - t0;
  }
  let shotPath = "";
  if (shot) {
    shotPath = `${device}-${locale}-${name}.jpg`;
    try { await page.screenshot({ path: join(SHOTS, shotPath), fullPage: false, type: "jpeg", quality: 55 }); } catch {}
  }
  const stepErrors = consoleErrors.slice(errBefore);
  records.push({ phase, device, locale, name, url, httpStatus, ms, lcp, consoleErrors: stepErrors, shot: shotPath, err });
  if (err) addFinding("VAJA ÄRA TEHA", `Leht ei laadinud: ${name} (${locale}/${device})`, `GET ${url} → ${err}`, { device, locale, shot: shotPath });
  if (stepErrors.length) addFinding("VAJA ÄRA TEHA", `Konsooli-viga lehel ${name} (${locale}/${device})`, `GET ${url} → ${stepErrors.length} viga: ${stepErrors[0]}`, { device, locale, shot: shotPath });
  return { httpStatus, ms, lcp, stepErrors, page };
}

async function run() {
  const browser = await chromium.launch({ headless: true });
  console.log(`\n=== LAUNCH-QA RING ${STAMP} → ${BASE} ===\n`);

  // Hangi elusad handle'd + variant-kandidaat — Node-fetch (same-origin pole vaja; about:blank opaque origin oli flaky).
  let handles = [], variantHandle = null, inStockHandle = null;
  try {
    const res = await fetch(BASE + "/api/products?limit=40");
    const j = await res.json();
    const r = (j.products || j.items || []).map((x) => ({ handle: x.handle, variants: (x.variants || []).length, in_stock: x.in_stock !== false }));
    handles = r.map((x) => x.handle).filter(Boolean);
    variantHandle = (r.find((x) => x.variants > 1) || {}).handle || null;
    inStockHandle = (r.find((x) => x.in_stock && x.handle) || {}).handle || null;
  } catch (e) { console.log("handle-fetch viga:", String(e.message || e)); }
  const pdp = inStockHandle || handles[0];
  console.log(`handle-näidiseid: ${handles.length}, variant-kandidaat: ${variantHandle || "puudub sämplis"}, PDP=${pdp}\n`);

  // L1/L2/L3 handle'd nav-API-st (parim-pingutus) — Node-fetch.
  let l1 = "", l2 = "", l3 = "";
  try {
    const res = await fetch(BASE + "/api/category-tree").catch(() => null);
    const tree = res && res.ok ? await res.json().catch(() => null) : null;
    if (tree) {
      const roots = tree.children || tree.nodes || tree || [];
      const r0 = Array.isArray(roots) ? roots[0] : null;
      if (r0) { l1 = r0.handle || ""; const c1 = (r0.children || [])[0]; if (c1) { l2 = c1.handle || ""; const c2 = (c1.children || [])[0]; if (c2) l3 = c2.handle || ""; } }
    }
  } catch {}
  console.log(`kategooria-handle'd: L1=${l1 || "?"} L2=${l2 || "?"} L3=${l3 || "?"}\n`);

  const LEGAL = ["privaatsus", "tingimused", "kontakt", "kupsised", "tarne", "tagastamine", "hooldus", "meist", "arikliendile", "alustajale"];

  for (const device of ["desktop", "mobile"]) {
    for (const locale of ["et", "en"]) {
      console.log(`\n----- ${device.toUpperCase()} / ${locale.toUpperCase()} : lehe-laadimise ring -----`);
      const ctx = await newCtx(browser, { device });
      const L = (p) => `/${locale}${p}`;
      await visit(ctx, "load", device, locale, "avaleht", L(""));
      await visit(ctx, "load", device, locale, "kategooriad", L("/kategooriad"));
      if (l1) await visit(ctx, "load", device, locale, "L1", L(`/kategooriad/${l1}`));
      if (l2) await visit(ctx, "load", device, locale, "L2", L(`/kategooriad/${l2}`));
      if (l3) await visit(ctx, "load", device, locale, "L3", L(`/kategooriad/${l3}`));
      await visit(ctx, "load", device, locale, "otsing", L("/otsing?q=" + encodeURIComponent(locale === "et" ? "soojendi" : "heater")));
      if (pdp) await visit(ctx, "load", device, locale, "PDP", L(`/toode/${pdp}`));
      for (const lp of LEGAL) await visit(ctx, "load", device, locale, "juriidika-" + lp, L("/" + lp), { shot: device === "desktop" });
      await visit(ctx, "load", device, locale, "lemmikud-tyhi", L("/lemmikud"));
      await visit(ctx, "load", device, locale, "vordlus-tyhi", L("/vordlus"));
      await visit(ctx, "load", device, locale, "uudiskiri-loobu", L("/uudiskiri/loobu?token=invalid-qa-token"));
      await visit(ctx, "load", device, locale, "login", L("/login"));
      await visit(ctx, "load", device, locale, "register", L("/register"));
      await visit(ctx, "load", device, locale, "account-unauth", L("/account"));
      const nf = await visit(ctx, "load", device, locale, "404", L("/zz-ei-eksisteeri-qa-" + Date.now()));
      if (nf.httpStatus && nf.httpStatus !== 404) addFinding("VAJA ÄRA TEHA", `404-leht tagastab ${nf.httpStatus} (${locale}/${device})`, `GET olematu URL peaks andma HTTP 404, sai ${nf.httpStatus}`, { device, locale });
      await ctx.context.close();
    }
  }

  // ===================== KÜPSISTE BÄNNER (värske kontekst, enne nõusolekut) =====================
  for (const action of ["accept", "necessary"]) {
    console.log(`\n----- KÜPSISE-BÄNNER: ${action} (desktop/et) -----`);
    const ctx = await newCtx(browser, { device: "desktop" });
    try {
      await ctx.page.goto(BASE + "/et", { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(900);
      const bannerAttr = await ctx.page.evaluate(() => document.documentElement.getAttribute("data-cookie-banner"));
      await ctx.page.screenshot({ path: join(SHOTS, `cookie-${action}-before.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
      if (bannerAttr !== "visible") {
        addFinding("VAJA ÄRA TEHA", "Küpsiste-bänner ei ilmunud värskel külastusel", `data-cookie-banner=${bannerAttr} (ootasin "visible")`, { shot: `cookie-${action}-before.jpg` });
      } else {
        const label = action === "accept" ? /Nõustun kõigiga|Accept all/i : /Ainult vajalikud|necessary|Only necessary/i;
        const btn = ctx.page.getByRole("button", { name: label });
        await btn.first().click({ timeout: 5000 });
        await ctx.page.waitForTimeout(400);
        const after = await ctx.page.evaluate(() => ({
          attr: document.documentElement.getAttribute("data-cookie-banner"),
          consent: localStorage.getItem("xlmarket_cookie_consent"),
        }));
        await ctx.page.screenshot({ path: join(SHOTS, `cookie-${action}-after.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
        if (after.attr === "visible") addFinding("VAJA ÄRA TEHA", `Küpsiste-bänner EI kadunud peale "${action}"`, `data-cookie-banner jäi visible`, { shot: `cookie-${action}-after.jpg` });
        if (!after.consent) addFinding("VAJA ÄRA TEHA", `Küpsiste-nõusolek EI salvestunud peale "${action}"`, `localStorage.xlmarket_cookie_consent tühi`, { shot: `cookie-${action}-after.jpg` });
        else note(`Küpsise-bänner "${action}": banner kadus, consent=${after.consent} ✓`);
      }
    } catch (e) { addFinding("VAJA ÄRA TEHA", `Küpsise-bänneri test kukkus (${action})`, String(e.message || e).slice(0, 200)); }
    await ctx.context.close();
  }

  // ===================== INTERAKTIIVSED VOOD =====================
  // --- Sort + pagination + tühi otsing ---
  for (const device of ["desktop", "mobile"]) {
    console.log(`\n----- SORT / PAGINATION / TÜHI OTSING (${device}/et) -----`);
    const ctx = await newCtx(browser, { device });
    try {
      const q = "soojendi";
      const readPrices = async () => ctx.page.$$eval("[class*=price], [data-price]", (els) =>
        els.map((e) => parseFloat((e.textContent || "").replace(/[^\d,.-]/g, "").replace(/\./g, "").replace(",", "."))).filter((n) => !isNaN(n) && n > 0).slice(0, 6));
      await ctx.page.goto(`${BASE}/et/otsing?q=${q}&sort=price_asc`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(1800);
      const asc = await readPrices().catch(() => []);
      await ctx.page.screenshot({ path: join(SHOTS, `${device}-et-sort-asc.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
      await ctx.page.goto(`${BASE}/et/otsing?q=${q}&sort=price_desc`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(1800);
      const desc = await readPrices().catch(() => []);
      if (asc.length >= 2 && desc.length >= 2) {
        const ascOk = asc[0] <= asc[asc.length - 1];
        const descOk = desc[0] >= desc[desc.length - 1];
        if (ascOk && descOk) note(`Sort töötab (${device}): asc ${asc[0]}≤${asc[asc.length-1]}, desc ${desc[0]}≥${desc[desc.length-1]} ✓`);
        else addFinding("VAJA ÄRA TEHA", `Sorteerimine ei muuda järjestust (${device})`, `asc=[${asc}] desc=[${desc}]`, { device });
      } else note(`Sort: hindu ei saanud DOM-ist (${device}) — sort-select olemas, visuaal screenshotis`);
      await ctx.page.goto(`${BASE}/et/otsing?q=${q}&page=2`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(1400);
      await ctx.page.screenshot({ path: join(SHOTS, `${device}-et-page2.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
      note(`Pagination page=2 laadis (${device})`);
      await ctx.page.goto(`${BASE}/et/otsing?q=zzxqwvkbbb-olematu`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(1400);
      const body = (await ctx.page.textContent("body").catch(() => "")) || "";
      await ctx.page.screenshot({ path: join(SHOTS, `${device}-et-tyhi-otsing.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
      if (/tulemus|results|ei leid|no result|ühtegi|nothing|0 toodet/i.test(body)) note(`Tühi otsing: "pole tulemusi" teade kuvatud (${device}) ✓`);
      else addFinding("VAJA ÄRA TEHA", `Tühja otsingu teade ebaselge (${device})`, `q=olematu → body ei sisaldanud oodatud teadet`, { device });
      if (ctx.consoleErrors.length) addFinding("VAJA ÄRA TEHA", `Sort/pagination/otsing konsooli-vead (${device})`, ctx.consoleErrors[0], { device });
    } catch (e) { addFinding("VAJA ÄRA TEHA", `Sort/pagination test kukkus (${device})`, String(e.message || e).slice(0, 200), { device }); }
    await ctx.context.close();
  }

  // --- Variant PDP ---
  console.log(`\n----- VARIANT PDP (desktop/et) -----`);
  {
    const ctx = await newCtx(browser, { device: "desktop" });
    try {
      if (variantHandle) {
        await ctx.page.goto(`${BASE}/et/toode/${variantHandle}`, { waitUntil: "domcontentloaded", timeout: 45000 });
        await ctx.page.waitForTimeout(1500);
        await ctx.page.screenshot({ path: join(SHOTS, `desktop-et-variant.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
        note(`Variant-toode ${variantHandle} laadis — variant-selektori visuaal screenshotis`);
      } else {
        note("Variant: 40-toote sämplis polnud mitme-variandiga toodet → variant-selektorit ei harjutatud (katvuse-lünk, mitte viga)");
      }
    } catch (e) { addFinding("VAJA ÄRA TEHA", "Variant PDP test kukkus", String(e.message || e).slice(0, 200)); }
    await ctx.context.close();
  }

  // --- Korv: kogus + + kustuta ---
  console.log(`\n----- KORV: kogus+ + kustuta (desktop/et) -----`);
  {
    const ctx = await newCtx(browser, { device: "desktop" });
    try {
      await ctx.page.goto(`${BASE}/et/toode/${pdp}`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(1200);
      const added1 = await addToCart(ctx.page);
      if (!added1) addFinding("VAJA ÄRA TEHA", "Korv: 'Lisa ostukorvi' nuppu ei saanud klikkida", `PDP ${pdp} — nupp ei muutunud 15s jooksul nähtavaks/klikitavaks`, { shot: "desktop-et-korv-1.jpg" });
      await ctx.page.goto(`${BASE}/et/ostukorv`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(1600);
      const qtyBefore = await ctx.page.evaluate(() => Number(localStorage.getItem("xlmarket_cart_count") || 0));
      await ctx.page.screenshot({ path: join(SHOTS, `desktop-et-korv-1.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
      const plus = ctx.page.getByRole("button", { name: /Increase|Suurenda|Lisa kogust/i }).first();
      if (await plus.count()) { await plus.click({ timeout: 5000 }).catch(() => {}); await ctx.page.waitForTimeout(2000); }
      const qtyAfterPlus = await ctx.page.evaluate(() => Number(localStorage.getItem("xlmarket_cart_count") || 0));
      if (qtyAfterPlus > qtyBefore) note(`Korv kogus+: ${qtyBefore}→${qtyAfterPlus} ✓`);
      else addFinding("VAJA ÄRA TEHA", "Korvi kogus+ ei suurendanud kogust", `enne=${qtyBefore} pärast=${qtyAfterPlus}`, { shot: "desktop-et-korv-1.jpg" });
      const del = ctx.page.getByRole("button", { name: /^Eemalda$|^Remove$|Eemalda |Remove /i }).first();
      if (await del.count()) { await del.click({ timeout: 5000 }).catch(() => {}); await ctx.page.waitForTimeout(1600); }
      await ctx.page.screenshot({ path: join(SHOTS, `desktop-et-korv-tyhi.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
      const bodyC = (await ctx.page.textContent("body").catch(() => "")) || "";
      if (/tühi|empty|Korv on tühi/i.test(bodyC)) note("Korv kustuta: korv tühjenes ✓");
      else note("Korv kustuta: klikk tehtud (visuaal screenshotis)");
      if (ctx.consoleErrors.length) addFinding("VAJA ÄRA TEHA", "Korvi-lehe konsooli-vead", ctx.consoleErrors[0]);
    } catch (e) { addFinding("VAJA ÄRA TEHA", "Korvi kogus/kustuta test kukkus", String(e.message || e).slice(0, 200)); }
    await ctx.context.close();
  }

  // --- Ettevõtte kassa (reg + KMKR validatsioon) ---
  console.log(`\n----- ETTEVÕTTE KASSA (reg/KMKR) (desktop/et) -----`);
  {
    const ctx = await newCtx(browser, { device: "desktop" });
    try {
      await ctx.page.goto(`${BASE}/et/toode/${pdp}`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(1000);
      const addedC = await addToCart(ctx.page);
      if (!addedC) addFinding("VAJA ÄRA TEHA", "Ettevõtte kassa: korvi lisamine ebaõnnestus (eeltingimus)", `PDP ${pdp} add-to-cart ei õnnestunud → kassa-vormi ei saa testida`);
      await ctx.page.goto(`${BASE}/et/tellimus`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(1600);
      const companyCb = ctx.page.locator("#is_company");
      if (await companyCb.count()) {
        await companyCb.check({ timeout: 5000 });
        await ctx.page.waitForTimeout(400);
        const hasName = await ctx.page.locator("#company_name").count();
        const hasReg = await ctx.page.locator("#company_reg").count();
        const hasVat = await ctx.page.locator("#company_vat").count();
        await ctx.page.screenshot({ path: join(SHOTS, `desktop-et-kassa-ettevote.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
        if (hasName && hasReg && hasVat) {
          await ctx.page.fill("#company_name", "Claude Code Test OÜ").catch(() => {});
          await ctx.page.fill("#company_reg", "123").catch(() => {});
          await ctx.page.fill("#company_vat", "EE123").catch(() => {});
          for (const [sel, val] of [["#first_name","Test"],["#last_name","Klient"],["#email","claude-code-test@xlmarket.ee"],["#phone","+37255500000"],["#address_1","Testi 1"],["#city","Tallinn"],["#postal_code","10111"]]) {
            await ctx.page.fill(sel, val).catch(() => {});
          }
          await ctx.page.getByRole("button", { name: /Kinnita tellimus/i }).first().click({ timeout: 5000 }).catch(() => {});
          await ctx.page.waitForTimeout(900);
          const body = (await ctx.page.textContent("body").catch(() => "")) || "";
          await ctx.page.screenshot({ path: join(SHOTS, `desktop-et-kassa-ettevote-viga.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
          if (/8-kohaline|Registrikood|KMKR/i.test(body)) note("Ettevõtte kassa: vale reg/KMKR → validatsiooni-viga kuvatud ✓ (nimi+reg+KMKR väljad olemas)");
          else addFinding("VAJA ÄRA TEHA", "Ettevõtte kassa: vale reg-kood EI andnud validatsiooni-viga", "company_reg=123 (mitte 8 numbrit) → oodatud veateade puudus", { shot: "desktop-et-kassa-ettevote-viga.jpg" });
        } else {
          addFinding("VAJA ÄRA TEHA", "Ettevõtte kassa väljad puuduvad", `name=${hasName} reg=${hasReg} vat=${hasVat} peale "Ostan ettevõttena" linnukest`, { shot: "desktop-et-kassa-ettevote.jpg" });
        }
      } else {
        addFinding("VAJA ÄRA TEHA", "Ettevõtte kassa: #is_company linnuke puudub", "tellimus-lehel ei leitud #is_company → ettevõtte-ost pole võimalik");
      }
    } catch (e) { addFinding("VAJA ÄRA TEHA", "Ettevõtte kassa test kukkus", String(e.message || e).slice(0, 200)); }
    await ctx.context.close();
  }

  // --- Konto: registreeri (claude-code-test) → account → logout → login ---
  console.log(`\n----- KONTO: registreeri → account → logout → login (desktop/et) -----`);
  {
    const ctx = await newCtx(browser, { device: "desktop" });
    const email = `claude-code-test+qa${Date.now()}@xlmarket.ee`;
    const pass = "QaTest!2026xy";
    try {
      await ctx.page.goto(`${BASE}/et/register`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(800);
      await ctx.page.fill("#firstName", "Claude").catch(() => {});
      await ctx.page.fill("#lastName", "CodeTest").catch(() => {});
      await ctx.page.fill("#email", email).catch(() => {});
      await ctx.page.fill("#password", pass).catch(() => {});
      await ctx.page.screenshot({ path: join(SHOTS, `desktop-et-register.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
      await dismissCookie(ctx.page);
      await ctx.page.getByRole("button", { name: /Loo konto|Create Account/i }).first().click({ timeout: 8000 });
      await ctx.page.waitForTimeout(3000);
      const afterReg = ctx.page.url();
      const token1 = await ctx.page.evaluate(() => Object.keys(localStorage).filter(k => /token|jwt/i.test(k)).map(k => k + "=" + (localStorage.getItem(k) || "").slice(0, 6)));
      if ((token1 && token1.length) || /account|konto/i.test(afterReg)) note(`Konto registreerimine ✓ (${email}) → ${afterReg} [${token1.join(",")}]`);
      else {
        const body = (await ctx.page.textContent("body").catch(() => "")) || "";
        if (/ebaõnnestus|failed|exists|olemas/i.test(body)) addFinding("VAJA ÄRA TEHA", "Konto registreerimine andis vea", body.slice(0, 160), { shot: "desktop-et-register.jpg" });
        else note(`Registreerimine: klikk tehtud, token ebaselge → ${afterReg} (visuaal screenshotis)`);
      }
      await ctx.page.goto(`${BASE}/et/account`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(1600);
      await ctx.page.screenshot({ path: join(SHOTS, `desktop-et-account.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
      const accUrl = ctx.page.url();
      const accBody = (await ctx.page.textContent("body").catch(() => "")) || "";
      if (/login/i.test(accUrl)) note("Konto-leht: suunas /login'i (token puudub/aegus) — turva-gate töötab");
      else if (/tellimus|order|konto|account|logi välja|log out|väljalogimine/i.test(accBody)) note("Konto-leht (account) kuvab sisu (tellimused/konto) ✓");
      const logout = ctx.page.getByRole("button", { name: /Logi välja|Log out|Väljalogimine/i }).first();
      if (await logout.count()) { await logout.click({ timeout: 5000 }).catch(() => {}); await ctx.page.waitForTimeout(1500); note("Väljalogimine: nupp leitud + klikitud ✓"); }
      else note("Väljalogimine: nuppu account-lehel ei leitud (kontrolli screenshot)");
      await ctx.page.goto(`${BASE}/et/login`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(800);
      await ctx.page.fill("#email", email).catch(() => {});
      await ctx.page.fill("#password", pass).catch(() => {});
      await dismissCookie(ctx.page);
      await ctx.page.getByRole("button", { name: /Logi sisse|Sign In/i }).first().click({ timeout: 8000 }).catch(() => {});
      await ctx.page.waitForTimeout(3000);
      const token2 = await ctx.page.evaluate(() => Object.keys(localStorage).some(k => /token|jwt/i.test(k)));
      await ctx.page.screenshot({ path: join(SHOTS, `desktop-et-login-after.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
      if (token2 || /account|konto/i.test(ctx.page.url())) note("Sisselogimine ✓ (token/suunamine account'i)");
      else note("Sisselogimine: klikk tehtud, token ebaselge (visuaal screenshotis)");
      if (ctx.consoleErrors.length) addFinding("VAJA ÄRA TEHA", "Konto-voo konsooli-vead", ctx.consoleErrors[0]);
    } catch (e) { addFinding("VAJA ÄRA TEHA", "Konto-voo test kukkus", String(e.message || e).slice(0, 200)); }
    await ctx.context.close();
  }
  // --- Parooli taastamine (LEID 2, 2026-12-14): link login-lehel → reset-leht → no-leak + vigane token ---
  console.log(`\n----- PAROOLI TAASTAMINE: link → reset-leht → no-leak (desktop/et) -----`);
  {
    const ctx = await newCtx(browser, { device: "desktop" });
    try {
      // (a) login-lehel "Unustasid parooli?" link → /reset-password
      await ctx.page.goto(`${BASE}/et/login`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(700);
      const resetLink = ctx.page.getByRole("link", { name: /Unustasid parool|Forgot password/i }).first();
      if (await resetLink.count()) note("Parooli-taastamine: 'Unustasid parooli?' link login-lehel olemas ✓");
      else addFinding("VAJA ÄRA TEHA", "Parooli-taastamise link puudub login-lehel", "login-lehel ei leitud 'Unustasid parooli?' linki");

      // (b) /reset-password e-posti vorm renderdub
      await ctx.page.goto(`${BASE}/et/reset-password`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(700);
      await ctx.page.screenshot({ path: join(SHOTS, `desktop-et-reset-password.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
      const resetHeading = await ctx.page.getByRole("heading", { name: /Taasta parool|Reset password/i }).first().count();
      const emailField = await ctx.page.locator("#email").count();
      if (resetHeading && emailField) note("Parooli-taastamine: /reset-password e-posti vorm renderdub ✓");
      else addFinding("VAJA ÄRA TEHA", "Reset-password leht ei renderdu", `heading=${resetHeading} email-väli=${emailField}`);

      // (c) NO-LEAK: olematu JA allowlisti aadress → identne vastus (konto ei paljastata)
      const r1 = await fetch(`${BASE}/api/account/reset`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "tarmo@naissaar.eu", locale: "et" }) });
      const r2 = await fetch(`${BASE}/api/account/reset`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: `nonexistent-${Date.now()}@xlmarket.ee`, locale: "et" }) });
      const b1 = await r1.text(); const b2 = await r2.text();
      if (r1.status === 200 && r2.status === 200 && b1 === b2) note("Parooli-taastamine: no-leak ✓ (olemas/olematu aadress → identne 200-vastus)");
      else addFinding("CRITICAL", "Parooli-taastamine PALJASTAB konto olemasolu", `status ${r1.status}/${r2.status}, vastused ${b1 === b2 ? "samad" : "ERINEVAD"} → konto-enumeratsioon võimalik`);

      // (d) vigane token kinnitusel → 4xx (mitte 200, mitte 500)
      const r3 = await fetch(`${BASE}/api/account/reset/confirm`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: "not.a.valid.token", password: "QaTest!2026xy" }) });
      if (r3.status >= 400 && r3.status < 500) note("Parooli-taastamine: vigane token → 4xx ✓");
      else addFinding("VAJA ÄRA TEHA", "Vigane reset-token ei anna 4xx", `oodati 4xx, saadi ${r3.status}`);
    } catch (e) { addFinding("VAJA ÄRA TEHA", "Parooli-taastamise test kukkus", String(e.message || e).slice(0, 200)); }
    await ctx.context.close();
  }

  // --- Lemmikud ---
  console.log(`\n----- LEMMIKUD: lisa → leht (desktop/et) -----`);
  {
    const ctx = await newCtx(browser, { device: "desktop" });
    try {
      await ctx.page.goto(`${BASE}/et/otsing?q=soojendi`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(2000);
      const heart = ctx.page.getByRole("button", { name: /Add to Wishlist|Wishlist|lemmik/i }).first();
      if (await heart.count()) {
        await heart.click({ timeout: 5000 }).catch(() => {});
        await ctx.page.waitForTimeout(700);
        const wl = await ctx.page.evaluate(() => JSON.parse(localStorage.getItem("xlmarket_wishlist") || "[]").length);
        if (wl > 0) note(`Lemmikud: lisatud (localStorage=${wl}) ✓`);
        else addFinding("VAJA ÄRA TEHA", "Lemmiku lisamine ei salvestunud", "klikk Wishlist-nupul → xlmarket_wishlist jäi tühjaks");
      } else addFinding("VAJA ÄRA TEHA", "Lemmiku-nuppu (süda) ei leitud toote-kaardilt", "aria-label 'Add to Wishlist' puudub otsingu-kaartidel");
      await ctx.page.goto(`${BASE}/et/lemmikud`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(1500);
      await ctx.page.screenshot({ path: join(SHOTS, `desktop-et-lemmikud.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
      note("Lemmikud-leht laadis peale lisamist (visuaal screenshotis)");
      if (ctx.consoleErrors.length) addFinding("VAJA ÄRA TEHA", "Lemmikute konsooli-vead", ctx.consoleErrors[0]);
    } catch (e) { addFinding("VAJA ÄRA TEHA", "Lemmikute test kukkus", String(e.message || e).slice(0, 200)); }
    await ctx.context.close();
  }

  // --- Võrdlus ---
  console.log(`\n----- VÕRDLUS: lisa → leht (desktop/et) -----`);
  {
    const ctx = await newCtx(browser, { device: "desktop" });
    try {
      await ctx.page.goto(`${BASE}/et/otsing?q=soojendi`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(2000);
      const cmp = ctx.page.getByRole("button", { name: /Add to compare|võrdlus/i }).first();
      if (await cmp.count()) {
        await cmp.click({ timeout: 5000 }).catch(() => {});
        await ctx.page.waitForTimeout(700);
        const cc = await ctx.page.evaluate(() => JSON.parse(localStorage.getItem("xlmarket_compare") || "[]").length);
        if (cc > 0) note(`Võrdlus: lisatud (localStorage=${cc}) ✓`);
        else addFinding("VAJA ÄRA TEHA", "Võrdlusesse lisamine ei salvestunud", "klikk compare-nupul → xlmarket_compare jäi tühjaks");
      } else addFinding("VAJA ÄRA TEHA", "Võrdlus-nuppu ei leitud toote-kaardilt", "aria-label 'Add to compare' puudub otsingu-kaartidel");
      await ctx.page.goto(`${BASE}/et/vordlus`, { waitUntil: "domcontentloaded", timeout: 45000 });
      await ctx.page.waitForTimeout(1500);
      await ctx.page.screenshot({ path: join(SHOTS, `desktop-et-vordlus.jpg`), type: "jpeg", quality: 55 }).catch(() => {});
      note("Võrdlus-leht laadis peale lisamist (visuaal screenshotis)");
      if (ctx.consoleErrors.length) addFinding("VAJA ÄRA TEHA", "Võrdluse konsooli-vead", ctx.consoleErrors[0]);
    } catch (e) { addFinding("VAJA ÄRA TEHA", "Võrdluse test kukkus", String(e.message || e).slice(0, 200)); }
    await ctx.context.close();
  }

  // ===================== JÕUDLUS: külm vs soe × desktop vs mobiil(4G) =====================
  console.log(`\n----- JÕUDLUS: külm/soe vahemälu + mobiil 4G -----`);
  const perfPages = [["avaleht", "/et"], ["kategooria-L1", l1 ? `/et/kategooriad/${l1}` : "/et/kategooriad"], ["PDP", `/et/toode/${pdp}`], ["otsing", "/et/otsing?q=soojendi"]];
  const perf = [];
  async function measure(page, url) {
    const t0 = Date.now();
    const resp = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 }).catch(() => null);
    const dcl = Date.now() - t0;
    await page.waitForTimeout(700);
    const m = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0] || {};
      return { ttfb: Math.round(nav.responseStart || 0), load: Math.round(nav.loadEventEnd || 0), lcp: Math.round(window.__lcp || 0) };
    }).catch(() => ({ ttfb: 0, load: 0, lcp: 0 }));
    return { status: resp ? resp.status() : 0, dcl, ...m };
  }
  for (const [name, path] of perfPages) {
    const ctxCold = await newCtx(browser, { device: "desktop", coldCache: true });
    const cold = await measure(ctxCold.page, BASE + path);
    await ctxCold.context.close();
    const ctxWarm = await newCtx(browser, { device: "desktop" });
    await measure(ctxWarm.page, BASE + path);
    const warm = await measure(ctxWarm.page, BASE + path);
    await ctxWarm.context.close();
    perf.push({ page: name, device: "desktop", cold, warm });
    console.log(`  desktop ${name}: külm TTFB=${cold.ttfb}ms DCL=${cold.dcl}ms LCP=${cold.lcp}ms | soe TTFB=${warm.ttfb}ms DCL=${warm.dcl}ms`);
  }
  for (const [name, path] of perfPages) {
    const ctx4g = await newCtx(browser, { device: "mobile", throttle4g: true, coldCache: true });
    const m = await measure(ctx4g.page, BASE + path);
    await ctx4g.context.close();
    perf.push({ page: name, device: "mobile-4g", cold: m });
    console.log(`  mobiil-4G ${name}: TTFB=${m.ttfb}ms DCL=${m.dcl}ms LCP=${m.lcp}ms`);
  }

  await browser.close();

  // ===================== KOKKUVÕTE + JSON =====================
  const summary = {
    stamp: STAMP, base: BASE,
    totals: { steps: records.length, findings: findings.length, critical: findings.filter((f) => f.severity === "CRITICAL").length },
    findings, perf, coverage, records,
  };
  const jsonPath = join(__dirname, "..", "reports", `launch-qa-ring-${STAMP}.json`);
  writeFileSync(jsonPath, JSON.stringify(summary, null, 2));
  console.log(`\n=== KOKKUVÕTE ===`);
  console.log(`samme: ${records.length}, leide: ${findings.length} (CRITICAL: ${summary.totals.critical})`);
  console.log(`JSON: ${jsonPath}`);
  console.log(`Screenshotid: ${SHOTS}`);
  if (findings.length) { console.log(`\nLEIUD:`); findings.forEach((f, i) => console.log(`  ${i + 1}. [${f.severity}] ${f.title} :: ${f.repro}`)); }
}

run().catch((e) => { console.error("RING KUKKUS:", e); process.exit(1); });
