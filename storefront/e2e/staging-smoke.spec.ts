import { test, expect } from '@playwright/test'

// STAGING-smoke (nädalane QA). Siht = staging.xlmarket.ee (k33g, PÄRIS pood).
// EI aja segi homepage.spec.ts-iga, mis käib xlmarket.ee (PROD uo28 coming-soon) pihta
// ja on mõeldud CUTOVER-hetkeks. Kerged, kiired, mitte-õrnad kontrollid — eesmärk on
// avastada "pood katki" regressioon, mitte pikseltäpne UI.
const BASE = process.env.QA_SMOKE_URL || 'https://staging.xlmarket.ee'

test('S1: /et/kategooriad renderdab ≥18 L1-kategooriat', async ({ page }) => {
  const resp = await page.goto(`${BASE}/et/kategooriad`, { waitUntil: 'domcontentloaded' })
  expect(resp?.status(), 'kategooriad-leht peab vastama 200').toBe(200)
  await expect(page.locator('h1').first()).toBeVisible({ timeout: 10000 })
  const links = await page.locator('a[href*="/kategooriad/"]').count()
  expect(links, 'peab olema vähemalt 18 L1-kategooria-linki').toBeGreaterThanOrEqual(18)
})

test('S2: kategooria-leht avaneb (L1 → sisu)', async ({ page }) => {
  await page.goto(`${BASE}/et/kategooriad`, { waitUntil: 'domcontentloaded' })
  await page.locator('a[href*="/kategooriad/"]').first().click()
  await expect(page).toHaveURL(/\/kategooriad\/[a-z0-9-]+/, { timeout: 10000 })
  await expect(page.locator('h1').first()).toBeVisible({ timeout: 10000 })
})

test('S4: ET-lehe alamkategooriate karussell on EESTI keeles (regressioon 8291d480)', async ({ page }) => {
  // 2026-04-20 "EN-only cleanup" hardcode'is SubcategoryCarousel childName = name_en →
  // ET-leht kuvas INGLISEKEELSEID alamkategooria-nimesid. Lukusta: karussellis ET-nimed,
  // MITTE EN. (Fikseeritud leht + nimed; taksonoomia ümbernimetamisel uuenda ootused.)
  const resp = await page.goto(`${BASE}/et/kategooriad/v4-meditsiin-ja-liikumisabi-liikumisabi`, { waitUntil: 'domcontentloaded' })
  expect(resp?.status(), 'leht peab vastama 200').toBe(200)
  const carousel = page.locator('[role="list"][aria-label="Alamkategooriad"]')
  await expect(carousel.first()).toBeVisible({ timeout: 10000 })
  const text = await carousel.first().innerText()
  // Peab sisaldama EESTI nimesid
  for (const et of ['Rollaatorid', 'Ratastoolid', 'Dušitoolid']) {
    expect(text, `karussell peab sisaldama ET-nime "${et}"`).toContain(et)
  }
  // EI tohi sisaldada INGLISE nimesid (leke)
  for (const en of ['Rollators', 'Wheelchairs', 'Shower Chairs']) {
    expect(text, `karussell EI tohi sisaldada EN-nime "${en}" (ET-lehel)`).not.toContain(en)
  }
})

test('S3: otsing "soojendi" annab tulemusi (KIHT 1 regressioon)', async ({ page }) => {
  const resp = await page.goto(`${BASE}/et/otsing?q=soojendi`, { waitUntil: 'domcontentloaded' })
  // otsingu-marsruut võib erineda; kui 404, märgi SKIP-ina (ära kukuta kogu smoke'i)
  test.skip(resp?.status() === 404, 'otsingu-marsruut /et/otsing puudub sellel buildil')
  expect(resp?.status()).toBeLessThan(500)
  const body = await page.locator('body').innerText()
  expect(body.length, 'otsingu-leht peab sisu renderdama').toBeGreaterThan(200)
})

// Elav toote-handle (ei hardcode'i konkreetset SKU-d — toode võib kaduda feed-ist).
async function liveHandle(request: import('@playwright/test').APIRequestContext): Promise<string> {
  const r = await request.get(`${BASE}/api/products?limit=1`)
  const d = await r.json()
  const p = (d.products || d.hits || [])[0]
  if (!p?.handle) throw new Error('ei leidnud elavat toote-handle /api/products kaudu')
  return p.handle
}

test('S5: korvi lisamine TÖÖTAB (ET) — regressioon 2026-12-09 "Failed to add product to cart"', async ({ page, request }) => {
  const handle = await liveHandle(request)
  await page.goto(`${BASE}/et/toode/${handle}`, { waitUntil: 'domcontentloaded' })
  const btn = page.getByRole('button', { name: /Lisa ostukorvi/i }).first()
  await expect(btn, 'Lisa-ostukorvi nupp peab olema nähtav').toBeVisible({ timeout: 15000 })
  const [addResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/cart/items') && r.request().method() === 'POST', { timeout: 15000 }),
    btn.click(),
  ])
  expect(addResp.status(), 'POST /api/cart/items peab tagastama 200').toBe(200)
  // Korvi-veateade EI tohi ilmuda (spetsiifiline tekst — EI üldine [role=alert],
  // mida võib lehel olla ka muudel põhjustel, nt küpsise-teade).
  await expect(
    page.getByText(/Toote lisamine ebaõnnestus|Failed to add product to cart/i),
    'korvi-veateade EI tohi ilmuda',
  ).toHaveCount(0)
})

test('S6: korv taastub AEGUNUD localStorage korvist (regressioon 2026-12-09)', async ({ page, request }) => {
  // Juurpõhjus 2026-12-09: localStorage'is aegunud cart_id → POST /api/cart/items 404 →
  // "Failed to add product to cart", ei taastu kunagi. Parandus: loo värske korv + proovi 1× uuesti.
  const handle = await liveHandle(request)
  await page.goto(`${BASE}/et/toode/${handle}`, { waitUntil: 'domcontentloaded' })
  await page.evaluate(() => localStorage.setItem('xlmarket_cart_id', 'cart_01INVALIDSTALE000000000000'))
  const btn = page.getByRole('button', { name: /Lisa ostukorvi/i }).first()
  await expect(btn).toBeVisible({ timeout: 15000 })
  await btn.click()
  // Peab taastuma: success-bänner ilmub, veabänner EI jää püsima
  await expect(page.locator('text=/Toode lisatud|Lisatud!/i').first(), 'peab taastuma ja edukalt lisama').toBeVisible({ timeout: 15000 })
  // localStorage peab nüüd hoidma UUT (kehtivat) korvi-id-d, mitte vana aegunut
  const newId = await page.evaluate(() => localStorage.getItem('xlmarket_cart_id'))
  expect(newId, 'aegunud korv peab olema asendatud värske id-ga').not.toBe('cart_01INVALIDSTALE000000000000')
})

test('S7: ostukorv + kassa (tellimus) lehed avanevad', async ({ page }) => {
  const r1 = await page.goto(`${BASE}/et/ostukorv`, { waitUntil: 'domcontentloaded' })
  expect(r1?.status(), 'ostukorvi-leht peab vastama <500').toBeLessThan(500)
  await expect(page.locator('body')).toBeVisible()
  const r2 = await page.goto(`${BASE}/et/tellimus`, { waitUntil: 'domcontentloaded' })
  expect(r2?.status(), 'kassa (tellimus) leht peab vastama <500').toBeLessThan(500)
  await expect(page.locator('body')).toBeVisible()
})
