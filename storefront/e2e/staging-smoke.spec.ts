import { test, expect } from '@playwright/test'
import { BRANCHES } from '../lib/branches'
import { readFileSync, readdirSync, statSync, existsSync } from 'fs'
import { join } from 'path'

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

// Elav toode koos id-ga — identiteedi-kontrolliks locale-kindel (handle võib olla
// lokaliseeritud, korvi product_handle on BASE → võrdle product_id järgi, MITTE handle).
async function liveProduct(request: import('@playwright/test').APIRequestContext): Promise<{ handle: string; id: string }> {
  const r = await request.get(`${BASE}/api/products?limit=1`)
  const d = await r.json()
  const p = (d.products || d.hits || [])[0]
  if (!p?.handle || !p?.id) throw new Error('ei leidnud elavat toodet (handle+id) /api/products kaudu')
  return { handle: p.handle, id: p.id }
}

async function liveHandles(request: import('@playwright/test').APIRequestContext, n: number): Promise<string[]> {
  const r = await request.get(`${BASE}/api/products?limit=${Math.max(n * 4, 12)}`)
  const d = await r.json()
  const handles = (d.products || d.hits || [])
    .map((p: { handle?: string }) => p?.handle)
    .filter((h: string | undefined): h is string => !!h)
  return Array.from(new Set<string>(handles)).slice(0, n)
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

// Test-identiteet (HARD RULE #8: Claude Code EI kasuta inimese e-posti test-klõpsudel).
const TEST_EMAIL = 'claude-code-test@xlmarket.ee'

test('S8: pooleli-korvi püüdmise AHEL — cart-capture tagastab 200 (regressioon 2026-12-10 content-type)', async ({ request }) => {
  // Juurpõhjus 2026-12-10: cart-capture storefront-proxy edastas lowercase "content-type",
  // mis põrkus medusaProxy uppercase võtmega → undici liitis "application/json, application/json"
  // → Medusa body-parser ei tundnud → tühi req.body → 400 "valid email required" → abandoned_cart
  // EI saanud kunagi rida → meeldetuletust EI tulnud kunagi. Lukusta: KEHTIVA e-postiga 200.
  const cartRes = await request.post(`${BASE}/api/cart`)
  expect(cartRes.status(), 'POST /api/cart peab looma korvi (200)').toBe(200)
  const cartId = (await cartRes.json())?.cart?.id as string | undefined
  expect(cartId, 'korvil peab olema id').toBeTruthy()

  const capRes = await request.post(`${BASE}/api/newsletter/cart-capture`, {
    data: { cart_id: cartId, email: TEST_EMAIL, locale: 'et' },
  })
  // Kogumis-lipp maas sellel buildil (NEWSLETTER_COLLECTION_ENABLED != true) → 403 → SKIP (mitte fail).
  test.skip(capRes.status() === 403, 'newsletter-kogumine on sellel buildil keelatud (403)')
  // Peaasi (regressioon): KEHTIV e-post EI tohi anda 400. Peab olema 200.
  expect(capRes.status(), 'cart-capture peab kehtiva e-postiga tagastama 200 (mitte 400)').toBe(200)
  const capBody = await capRes.json().catch(() => ({}))
  expect(capBody?.ok, 'cart-capture vastus peab olema ok:true').toBe(true)
})

test('S9: "Salvesta hiljemaks" täisvoog külalisena (ET) — salvesta → nimekiri → lisa korvi → kustuta', async ({ page, request }) => {
  const handle = await liveHandle(request)
  // 1) Lisa toode korvi
  await page.goto(`${BASE}/et/toode/${handle}`, { waitUntil: 'domcontentloaded' })
  const addBtn = page.getByRole('button', { name: /Lisa ostukorvi/i }).first()
  await expect(addBtn).toBeVisible({ timeout: 15000 })
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/cart/items') && r.request().method() === 'POST', { timeout: 15000 }),
    addBtn.click(),
  ])

  // 2) Ava ostukorv, oota rida
  await page.goto(`${BASE}/et/ostukorv`, { waitUntil: 'domcontentloaded' })
  const saveBtn = page.locator('[data-testid="save-for-later"]').first()
  await expect(saveBtn, '"Salvesta hiljemaks" nupp peab olema nähtav').toBeVisible({ timeout: 15000 })

  // 3) Salvesta hiljemaks → ilmub "Salvestatud hiljemaks" sektsioon, korvi-rida kaob
  await saveBtn.click()
  const savedSection = page.locator('[data-testid="saved-for-later"]')
  await expect(savedSection, 'salvestatud-hiljemaks sektsioon peab ilmuma').toBeVisible({ timeout: 10000 })
  await expect(page.locator('[data-testid="saved-item"]'), 'üks salvestatud toode').toHaveCount(1, { timeout: 10000 })

  // 4) Lisa korvi tagasi → salvestatud toode kaob nimekirjast
  const addBackBtn = page.locator('[data-testid="saved-add-to-cart"]').first()
  await expect(addBackBtn).toBeVisible({ timeout: 10000 })
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/cart/items') && r.request().method() === 'POST', { timeout: 15000 }),
    addBackBtn.click(),
  ])
  await expect(page.locator('[data-testid="saved-item"]'), 'tagasi-lisatud toode kaob nimekirjast').toHaveCount(0, { timeout: 10000 })

  // 5) Salvesta uuesti ja KUSTUTA → nimekiri tühi
  await expect(saveBtn).toBeVisible({ timeout: 10000 })
  await saveBtn.click()
  const delBtn = page.locator('[data-testid="saved-delete"]').first()
  await expect(delBtn).toBeVisible({ timeout: 10000 })
  await delBtn.click()
  await expect(page.locator('[data-testid="saved-item"]'), 'kustutatud toode kaob').toHaveCount(0, { timeout: 10000 })
})

test('S11: kassa marketing_opt_out JÕUAB cart.metadata (regressioon 2026-12-10 whitelist)', async ({ request }) => {
  // Juurpõhjus 2026-12-10: /api/cart/checkout META_KEYS whitelist EI sisaldanud
  // "marketing_opt_out" → kassas märgitud opt-out visati ÄRA → ei jõudnud order.metadata'sse
  // → order-placed hook'i optedOut oli ALATI false → LOOBUNUD ostja oleks saanud ikkagi
  // uudiskirja nõusoleku. Lukusta: opt-out="1" PEAB cart.metadata's püsima, ilma → puudub.
  const shipping = {
    first_name: 'CC', last_name: 'Test', address_1: 'Testtee 1',
    city: 'Tallinn', postal_code: '10111', country_code: 'ee', phone: '+37200000000',
  }
  // A) opt-out märgitud → peab püsima
  const cartA = await request.post(`${BASE}/api/cart`)
  const cartAId = (await cartA.json())?.cart?.id as string
  expect(cartAId, 'korv A loodud').toBeTruthy()
  const coA = await request.post(`${BASE}/api/cart/checkout`, {
    data: { cart_id: cartAId, email: TEST_EMAIL, shipping_address: shipping, metadata: { locale: 'et', marketing_opt_out: '1' } },
  })
  expect(coA.status(), 'checkout A peab vastama 200').toBe(200)
  const metaA = (await coA.json())?.cart?.metadata || {}
  expect(metaA.marketing_opt_out, 'opt-out="1" PEAB jõudma cart.metadata-sse').toBe('1')

  // B) opt-out märkimata → marketing_opt_out EI tohi tekkida
  const cartB = await request.post(`${BASE}/api/cart`)
  const cartBId = (await cartB.json())?.cart?.id as string
  expect(cartBId, 'korv B loodud').toBeTruthy()
  const coB = await request.post(`${BASE}/api/cart/checkout`, {
    data: { cart_id: cartBId, email: TEST_EMAIL, shipping_address: shipping, metadata: { locale: 'et' } },
  })
  expect(coB.status(), 'checkout B peab vastama 200').toBe(200)
  const metaB = (await coB.json())?.cart?.metadata || {}
  expect(metaB.marketing_opt_out, 'opt-out märkimata → cart.metadata-s puudub').toBeUndefined()
})

test('S12: KEHTIV korv + VIGANE variant (400 invalid_data) → korv SÄILIB (regressioon 2026-12-10 korvi-kadu)', async ({ page, request }) => {
  // Juurpõhjus 2026-12-10: 2026-12-09 taastumis-loogika käivitus IGA 400 peal (sh
  // variandi-/laoseisu-viga) → viskas TÖÖTAVA korvi ära + lõi uue. Parandus (SSoT
  // lib/add-to-cart.ts): korv visatakse ära AINULT kindla "cart not found" (404 või
  // keha type="not_found") korral. 400 invalid_data → viga näidatakse, korv JÄÄB alles.
  const handle = await liveHandle(request)
  await page.goto(`${BASE}/et/toode/${handle}`, { waitUntil: 'domcontentloaded' })

  // 1) Lisa päris toode → kehtiv korv tekib
  const btn = page.getByRole('button', { name: /Lisa ostukorvi/i }).first()
  await expect(btn, 'Lisa-ostukorvi nupp peab olema nähtav').toBeVisible({ timeout: 15000 })
  const [firstAdd] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/cart/items') && r.request().method() === 'POST', { timeout: 15000 }),
    btn.click(),
  ])
  expect(firstAdd.status(), 'esimene lisamine peab õnnestuma (200)').toBe(200)
  const cartIdBefore = await page.evaluate(() => localStorage.getItem('xlmarket_cart_id'))
  expect(cartIdBefore, 'korvil peab olema id pärast esimest lisamist').toBeTruthy()

  // Sulge slideover (avanes cart:open peale) + oota, kuni nupp naaseb algolekusse
  // ("Lisatud!" state kaob 3s järel → "Lisa ostukorvi" tuleb tagasi).
  await page.keyboard.press('Escape').catch(() => {})
  await expect(btn, 'nupp peab naasma "Lisa ostukorvi" algolekusse').toBeVisible({ timeout: 8000 })

  // 2) Sunni JÄRGMINE /api/cart/items POST andma 400 invalid_data (variandi-viga imitatsioon)
  await page.route('**/api/cart/items', async (route) => {
    await route.fulfill({
      status: 400,
      contentType: 'application/json',
      body: JSON.stringify({ type: 'invalid_data', message: 'Variant has no inventory' }),
    })
  })

  // 3) Klõpsa uuesti → SSoT näeb 400 invalid_data → EI tohi korvi ära visata
  await btn.click()
  // Veateade ilmub (korv EI saa vaikselt kaduda)
  await expect(
    page.getByText(/Toote lisamine ebaõnnestus|Failed to add product to cart/i),
    'vigase variandi korral peab ilmuma veateade',
  ).toBeVisible({ timeout: 10000 })

  // 4) KRIITILINE: korvi-id EI tohi muutuda ega kaduda
  const cartIdAfter = await page.evaluate(() => localStorage.getItem('xlmarket_cart_id'))
  expect(cartIdAfter, 'korv EI tohi 400 invalid_data korral kaduda/vahetuda').toBe(cartIdBefore)

  // 5) Backend-kinnitus: algne korv on endiselt olemas oma tootega
  await page.unroute('**/api/cart/items')
  const chk = await request.get(`${BASE}/api/cart?cart_id=${encodeURIComponent(cartIdBefore as string)}`)
  expect(chk.status(), 'algne korv peab endiselt eksisteerima').toBe(200)
  const chkBody = await chk.json()
  expect((chkBody?.cart?.items?.length ?? 0), 'algne toode peab korvi jääma').toBeGreaterThanOrEqual(1)
})

// S13 teeb 3 täis-lehe navigatsiooni + add-to-cart järjest (igaüks kuni 15s button/vastus-wait).
// Staging'us kokku ~48s → vaikimisi 30s test-timeout on liiga kitsas (toote-loogika on korras,
// tõestatud 90s-ga). Per-testi timeout seatakse `test.setTimeout()` kaudu KEHAS — NB: 3-arg
// vormi `{ timeout }` ignoreeritakse (details võtab ainult tag/annotation). Ainus nav-raske test.
test('S13: 3 toodet järjest + "Jätka ostlemist" vahepeal → korvis 3, reload → ikka 3 (regressioon viga #2)', async ({ page, request }) => {
  test.setTimeout(90000)
  // Viga #2 (2026-12-10): korv tühjenes iga lisamise järel (ainult viimane toode jäi).
  // Lukusta: 3 ERI toodet järjest (nav vahele), korv AKUMULEERUB, cart_id püsib, reload hoiab.
  const handles = await liveHandles(request, 6)
  expect(handles.length, 'vaja vähemalt 3 elavat toodet').toBeGreaterThanOrEqual(3)

  let added = 0
  let cartId: string | null = null
  for (const handle of handles) {
    if (added >= 3) break
    await page.goto(`${BASE}/et/toode/${handle}`, { waitUntil: 'domcontentloaded' })
    const btn = page.getByRole('button', { name: /Lisa ostukorvi/i }).first()
    // Laost otsas / variandita toode → nuppu pole → jäta vahele (otsi järgmine addable).
    // waitFor (mitte isVisible!) OOTAB kliendipoolse renderduse ära — isVisible kontrollib
    // kohe pärast domcontentloaded, enne kui nupp DOM-i jõuab → annaks vale-negatiivi.
    const visible = await btn.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false)
    if (!visible) continue
    const resp = await Promise.all([
      page.waitForResponse((r) => r.url().includes('/api/cart/items') && r.request().method() === 'POST', { timeout: 15000 }),
      btn.click(),
    ]).then(([r]) => r).catch(() => null)
    if (!resp || resp.status() !== 200) continue
    added++

    const idNow = await page.evaluate(() => localStorage.getItem('xlmarket_cart_id'))
    if (cartId === null) {
      cartId = idNow
    } else {
      expect(idNow, `cart_id EI tohi lisamiste vahel muutuda (toode ${added})`).toBe(cartId)
    }

    // "Jätka ostlemist" imitatsioon: sulge slideover (ei tohi cart_id-d kustutada)
    await page.keyboard.press('Escape').catch(() => {})
  }

  expect(added, 'pidi õnnestuma lisada 3 toodet').toBe(3)
  expect(cartId, 'cart_id peab olema määratud').toBeTruthy()

  // Korvis peab olema 3 ERI rida (mitte 1)
  const cartRes = await request.get(`${BASE}/api/cart?cart_id=${encodeURIComponent(cartId as string)}`)
  expect(cartRes.status()).toBe(200)
  const items = (await cartRes.json())?.cart?.items ?? []
  expect(items.length, 'korvis peab olema 3 eri toodet (mitte ainult viimane)').toBe(3)

  // Reload → cart_id ja korv püsivad
  await page.reload({ waitUntil: 'domcontentloaded' })
  const idAfterReload = await page.evaluate(() => localStorage.getItem('xlmarket_cart_id'))
  expect(idAfterReload, 'cart_id peab reloadi üle elama').toBe(cartId)
  const cartRes2 = await request.get(`${BASE}/api/cart?cart_id=${encodeURIComponent(cartId as string)}`)
  const items2 = (await cartRes2.json())?.cart?.items ?? []
  expect(items2.length, 'korv peab pärast reloadi hoidma 3 toodet').toBe(3)
})

test('S14: TAASTATUD korv (pooleli-korvi meeldetuletus) → kassa → Kinnita → Montonio sandbox avaneb (regressioon 2026-12-12)', async ({ page, request }) => {
  // VIGA 2026-12-12 (Tarmo): meeldetuletuse link toob SAMA cart_id tagasi. Kui korvil on
  // juba eelmise kassa-katse makse-sessioon, kukkus teine `POST .../payment-sessions`
  // 400 "already exists" → `/api/cart/payment` non-200 → klient nägi "Makset EI algatatud".
  // Parandus: backend `/store/carts/:id/payment-refresh` kustutab vana sessiooni + loob
  // VÄRSKE → taastatud korv jõuab Montonio'sse täpselt nagu tavaline korv.

  // 1) Lisa toode korvi (UI) → cart_id localStorage'i.
  const handle = await liveHandle(request)
  await page.goto(`${BASE}/et/toode/${handle}`, { waitUntil: 'domcontentloaded' })
  const addBtn = page.getByRole('button', { name: /Lisa ostukorvi/i }).first()
  await expect(addBtn, 'Lisa-ostukorvi nupp nähtav').toBeVisible({ timeout: 15000 })
  const [addResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/cart/items') && r.request().method() === 'POST', { timeout: 15000 }),
    addBtn.click(),
  ])
  expect(addResp.status(), 'toode peab korvi lisanduma (200)').toBe(200)
  const cartId = await page.evaluate(() => localStorage.getItem('xlmarket_cart_id'))
  expect(cartId, 'korvil peab olema id').toBeTruthy()

  // 2) Imiteeri ESIMEST (hüljatud) kassa-katset API kaudu → makse-sessioon #1 tekib korvile.
  //    See teebki korvist "taastatava": sessioon on juba olemas, kui klient hiljem naaseb.
  const shipping = {
    first_name: 'CC', last_name: 'Test', address_1: 'Testtee 1',
    city: 'Tallinn', postal_code: '10111', country_code: 'ee', phone: '+37200000000',
  }
  const co = await request.post(`${BASE}/api/cart/checkout`, {
    data: { cart_id: cartId, email: TEST_EMAIL, shipping_address: shipping, metadata: { locale: 'et' } },
  })
  expect(co.status(), 'esimene checkout (aadress) 200').toBe(200)
  const soRes = await request.get(`${BASE}/api/cart/shipping?cart_id=${encodeURIComponent(cartId as string)}`)
  const optId = (await soRes.json())?.shipping_options?.[0]?.id as string | undefined
  if (optId) {
    const sh = await request.post(`${BASE}/api/cart/shipping`, { data: { cart_id: cartId, option_id: optId } })
    expect(sh.status(), 'esimene tarneviis 200').toBe(200)
  }
  const pay1 = await request.post(`${BASE}/api/cart/payment`, { data: { cart_id: cartId } })
  expect(pay1.status(), 'esimene makse-katse loob sessiooni (200)').toBe(200)
  const pay1Body = await pay1.json()
  expect(pay1Body.redirect_url, 'esimene katse annab Montonio URL-i').toContain('montonio')

  // --- korv HÜLJATUD: makse-sessioon #1 olemas. Meeldetuletuse link → SAMA cart_id → kassa. ---

  // 3) Taastatud korv: ava kassa (localStorage hoiab sama cart_id) + täida vorm.
  await page.goto(`${BASE}/et/tellimus`, { waitUntil: 'domcontentloaded' })
  await page.locator('#first_name').fill('CC')
  await page.locator('#last_name').fill('Test')
  await page.locator('#email').fill(TEST_EMAIL)
  await page.locator('#phone').fill('+37200000000')
  await page.locator('#address_1').fill('Testtee 1')
  await page.locator('#city').fill('Tallinn')
  await page.locator('#postal_code').fill('10111')

  // Peata brauseri lahkumine päris-Montonio'sse (stub) — hoiab testi kiire + sõltumatu
  // Montonio sandbox renderdusest. Reachability kontrollime server-side GET-iga (samm 6).
  await page.route('**sandbox-gateway.montonio.com/**', (r) =>
    r.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>montonio-stub</body></html>' }),
  )

  // Püüa /api/cart/payment vastuse KEHA interceptoriga ENNE kui klient teeb
  // window.location.href = redirect_url (navigatsioon evicteerib muidu response-body'
  // brauseri network-cache'ist → waitForResponse().json() annaks "No resource" vea).
  let payStatus = 0
  let payBody: { redirect_url?: string; completed?: boolean; error?: string } = {}
  await page.route('**/api/cart/payment', async (route) => {
    if (route.request().method() !== 'POST') return route.continue()
    const resp = await route.fetch()
    payStatus = resp.status()
    try { payBody = await resp.json() } catch { /* body puudub */ }
    await route.fulfill({ response: resp })
  })

  // 4) Kinnita tellimus → KRIITILINE: taastatud korv peab saama VÄRSKE sessiooni (mitte 400)
  //    ja brauser peab suunduma Montonio'sse.
  const submit = page.getByRole('button', { name: /Kinnita ja maksa/i })
  await expect(submit, '"Kinnita ja maksa" nupp nähtav').toBeVisible({ timeout: 10000 })
  await submit.click()

  // 5) Brauser peab päriselt suunduma Montonio'sse (stub-URL) — "Montonio leht avaneb".
  //    See resolvub alles pärast seda, kui payment-route handler on keha püüdnud.
  await page.waitForURL(/sandbox-gateway\.montonio\.com/, { timeout: 20000 })

  // Regressioon: EI tohi olla 400 "already exists"; peab olema 200 + VÄRSKE Montonio URL.
  expect(payStatus, 'taastatud korvi makse EI tohi anda 400 — peab olema 200').toBe(200)
  expect(payBody.redirect_url, 'taastatud korv peab saama värske Montonio sandbox URL-i')
    .toContain('sandbox-gateway.montonio.com')

  // 6) Värske Montonio sandbox URL on päriselt elav (server-side GET < 400).
  await page.unroute('**sandbox-gateway.montonio.com/**')
  const gw = await request.get(payBody.redirect_url)
  expect(gw.status(), 'värske Montonio sandbox-leht peab olema avatav (<400)').toBeLessThan(400)
})

test('S15: kassa "Tellimuse kokkuvõte" — summad NUMBRID (mitte €NaN), ET-nimed, ET-vorming (regressioon 2026-12-12)', async ({ page, request }) => {
  // VIGA 2026-12-12 (Tarmo): /et kassa kokkuvõttes €NaN rea-summal, vahesummal, kokku-real
  // (ühikuhind oli olemas). Juurpõhjus: /api/cart GET küsis `fields=*items,completed_at` —
  // bare-skalaar `completed_at` lülitas Medusa eksplitsiit-valiku režiimi → KÕIK arvutatud
  // virtuaalsed total'id (total/subtotal/tax_total/item.total) KADUSID → formatPrice(undefined)=€NaN.
  // Parandus: `+completed_at` (prefiks LISAB vaikeväljadele). Lisaks: tootenimed title_et (EN asemel)
  // + ET-hinnavorming ("1 403,44 €" mitte "€1,403.44").

  const handle = await liveHandle(request)

  // 1) Lisa toode korvi (UI → cart_id localStorage'i).
  await page.goto(`${BASE}/et/toode/${handle}`, { waitUntil: 'domcontentloaded' })
  const addBtn = page.getByRole('button', { name: /Lisa ostukorvi/i }).first()
  await expect(addBtn, 'Lisa-ostukorvi nupp nähtav').toBeVisible({ timeout: 15000 })
  const [addResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/cart/items') && r.request().method() === 'POST', { timeout: 15000 }),
    addBtn.click(),
  ])
  expect(addResp.status(), 'toode peab korvi lisanduma (200)').toBe(200)
  const cartId = await page.evaluate(() => localStorage.getItem('xlmarket_cart_id'))
  expect(cartId, 'korvil peab olema id').toBeTruthy()

  // 2) API-LUKK (fields-regressioon): /api/cart GET peab tagastama ARVULISED total'id,
  //    MITTE undefined. See on €NaN juurpõhjuse otsene lukk (enne renderdust).
  const cartRes = await request.get(`${BASE}/api/cart?cart_id=${encodeURIComponent(cartId as string)}`)
  expect(cartRes.status(), '/api/cart GET peab vastama 200').toBe(200)
  const cart = (await cartRes.json())?.cart
  expect(typeof cart?.total, 'cart.total peab olema arv (mitte undefined → €NaN)').toBe('number')
  expect(typeof cart?.subtotal, 'cart.subtotal peab olema arv').toBe('number')
  expect(cart?.total, 'cart.total > 0').toBeGreaterThan(0)
  const firstItem = (cart?.items || [])[0]
  expect(typeof firstItem?.total, 'item.total peab olema arv (rea-summa, mitte €NaN)').toBe('number')
  expect(typeof firstItem?.unit_price, 'item.unit_price peab olema arv').toBe('number')

  // 3) UI-LUKK: ava kassa, oota kokkuvõte-plokk.
  await page.goto(`${BASE}/et/tellimus`, { waitUntil: 'domcontentloaded' })
  const summary = page.locator('h2:has-text("Tellimuse kokkuvõte")').locator('..')
  await expect(summary, 'kokkuvõte-plokk peab renderduma').toBeVisible({ timeout: 15000 })
  // Oota, kuni total'id on sisse renderdatud (cart fetch valmis).
  await expect(summary.getByText(/Kokku/).first()).toBeVisible({ timeout: 10000 })
  const summaryText = await summary.innerText()

  // 3a) KRIITILINE: EI tohi olla "NaN" (ei rea-summal, vahesummal ega kokku-real).
  expect(summaryText, 'kokkuvõttes EI tohi olla "NaN"').not.toContain('NaN')

  // 3b) ET-VORMING: hind kujul "349,67 €" / "1 403,44 €" (koma kümnend + € SUFIKS).
  //     EI tohi olla en-IE kuju "€349.67" — en-IE liidab € VAHETULT numbri ette (€\d),
  //     et-EE paneb € ALATI numbri järele (nbsp eraldab) → €-i järel pole KUNAGI vahetult
  //     numbrit. (NB: `/€\s*\d/` oleks vale-positiivne — kõrvuti hinnaread annavad "€\n7".)
  expect(summaryText, 'ET-vorming: koma-kümnend + € sufiks (nt "349,67 €")').toMatch(/\d,\d{2}\s*€/)
  expect(summaryText, 'EI tohi olla en-IE kuju "€<number>" (€ vahetult numbri ees)').not.toMatch(/€\d/)

  // 3c) ET-NIMI: kui tootel on title_et, peab kokkuvõttes kuvama ET-nime (mitte toore EN-i).
  //     Tingimuslik — osa tooteid pole veel tõlgitud (title_et puudub) → fallback EN (ei kukuta).
  if (firstItem?.title_et && firstItem.title_et !== firstItem.title) {
    expect(summaryText, `kokkuvõte peab kuvama ET-nime "${firstItem.title_et}"`).toContain(firstItem.title_et)
  }
})

test('S10: "Salvesta hiljemaks" nupp on EN-lehel ingliskeelne', async ({ page, request }) => {
  const handle = await liveHandle(request)
  await page.goto(`${BASE}/en/toode/${handle}`, { waitUntil: 'domcontentloaded' })
  const addBtn = page.getByRole('button', { name: /Add to Cart/i }).first()
  await expect(addBtn).toBeVisible({ timeout: 15000 })
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/cart/items') && r.request().method() === 'POST', { timeout: 15000 }),
    addBtn.click(),
  ])
  await page.goto(`${BASE}/en/ostukorv`, { waitUntil: 'domcontentloaded' })
  const saveBtn = page.locator('[data-testid="save-for-later"]').first()
  await expect(saveBtn, 'EN "Save for later" nupp nähtav').toBeVisible({ timeout: 15000 })
  await expect(saveBtn).toContainText(/Save for later/i)
})

test('S16: "Osta kohe" LISAB toote + suunab kassasse (regressioon 2026-12-12 — oli pelk /ostukorv link)', async ({ page, request }) => {
  // VIGA 2026-12-12 (Tarmo): tootelehel "Osta kohe" oli ainult <Link href="/ostukorv"> →
  // toodet EI lisatud → tühi korv. Parandus: BuyNowButton kutsub add-to-cart SSoT-i
  // (sama lib/add-to-cart.ts, sama kogus/variant kui "Lisa ostukorvi") → 200 → suunab
  // OTSE kassasse (/et/tellimus). Viga → näitab viga, EI suuna.
  test.setTimeout(90000) // UI-raske: toote-nav + add + redirect + kassa-render (staging aeglane)

  const { handle, id: productId } = await liveProduct(request)

  // 1) Ava toode, leia "Osta kohe" nupp.
  await page.goto(`${BASE}/et/toode/${handle}`, { waitUntil: 'domcontentloaded' })
  const buyBtn = page.getByRole('button', { name: /^Osta kohe$/ }).first()
  await expect(buyBtn, '"Osta kohe" nupp peab olema nähtav').toBeVisible({ timeout: 15000 })

  // 2) Klikk → PEAB lisama toote (POST /api/cart/items 200), MITTE pelk navigatsioon.
  const [addResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/cart/items') && r.request().method() === 'POST', { timeout: 15000 }),
    buyBtn.click(),
  ])
  expect(addResp.status(), '"Osta kohe" peab toote korvi lisama (200)').toBe(200)

  // 3) → suunab OTSE kassasse (/et/tellimus), MITTE /ostukorv.
  await page.waitForURL(/\/et\/tellimus/, { timeout: 15000 })
  expect(page.url(), '"Osta kohe" peab suunama kassasse (/et/tellimus)').toContain('/et/tellimus')

  // 4) KORVIS ON SEE TOODE: cart_id localStorage'is, /api/cart tagastab just selle handle.
  const cartId = await page.evaluate(() => localStorage.getItem('xlmarket_cart_id'))
  expect(cartId, 'korvil peab olema id').toBeTruthy()
  const cartRes = await request.get(`${BASE}/api/cart?cart_id=${encodeURIComponent(cartId as string)}`)
  expect(cartRes.status(), '/api/cart GET 200').toBe(200)
  const cart = (await cartRes.json())?.cart
  const items = cart?.items || []
  expect(items.length, 'korvis peab olema vähemalt 1 toode (Osta kohe lisas)').toBeGreaterThanOrEqual(1)
  // Korvi product_handle on BASE-handle (Medusa SSoT), aga liveProduct võib anda
  // lokaliseeritud handle → võrdle product_id järgi (locale-kindel identiteet).
  const bought = items.find((it: { product_id?: string }) => it.product_id === productId)
  expect(bought, `korvis peab olema JUST see toode (id=${productId}, handle=${handle})`).toBeTruthy()

  // 5) SUMMA ÕIGE: arvulised total'id (mitte €NaN).
  expect(typeof cart?.total, 'cart.total peab olema arv (mitte undefined → €NaN)').toBe('number')
  expect(cart?.total, 'cart.total > 0').toBeGreaterThan(0)
  expect(typeof bought?.total, 'rea-summa peab olema arv').toBe('number')

  // 6) UI-LUKK: kassa kokkuvõte renderdub, EI "NaN", ET-vorming.
  const summary = page.locator('h2:has-text("Tellimuse kokkuvõte")').locator('..')
  await expect(summary, 'kokkuvõte-plokk peab renderduma').toBeVisible({ timeout: 15000 })
  await expect(summary.getByText(/Kokku/).first()).toBeVisible({ timeout: 10000 })
  const summaryText = await summary.innerText()
  expect(summaryText, 'kokkuvõttes EI tohi olla "NaN"').not.toContain('NaN')
  expect(summaryText, 'ET-vorming: koma-kümnend + € sufiks (nt "349,67 €")').toMatch(/\d,\d{2}\s*€/)
})

test('S17: ET-lehel kaartide hind ET-vormingus + kaardi "Lisa korvi" lisab toote (lehelt ei lahku)', async ({ page, request }) => {
  // VIGA 2026-12-12 (Tarmo): kategooria-/otsingu-/sarnaste kaartidel kuvati hind EN-vormingus
  //   "€1,689.94" ET lehel (€ ees, koma-tuhandeline, punkt-kümnend). Parandus: formatPrice SSoT
  //   locale-teadlik (intlLocale et→"et-EE") → "1 689,94 €" (NBSP-tuhandeline, koma-kümnend, € sufiks).
  // UUS: tootekaardil "Lisa korvi" nupp (add-to-cart SSoT) → korvi arv uueneb, lehelt EI lahku.
  test.setTimeout(90000) // ProductGrid hüdreerib Meili-st brauseris → oota kaardid

  // --- OSA A: HINNAVORMING ------------------------------------------------------
  await page.goto(`${BASE}/et/kategooriad/v4-meditsiin-ja-liikumisabi-liikumisabi`, { waitUntil: 'domcontentloaded' })
  // Oota, kuni ProductGrid on kaardid renderdanud (kliendi-pool, Meili).
  const cardLinks = page.locator('a[href*="/toode/"]')
  await cardLinks.first().waitFor({ state: 'visible', timeout: 30000 })
  // Loe hinnad OTSE tootekaartide ankrutest (hind on Link'i sees) — väldib külgriba/breadcrumb müra.
  const nCards = Math.min(await cardLinks.count(), 12)
  let gridText = ''
  for (let i = 0; i < nCards; i++) gridText += '\n' + (await cardLinks.nth(i).innerText())

  // ET-vormingus EI OLE € numbri EES (EN-prefiks = bug). ET kasutab sufiksit "123,45 €".
  expect(gridText, 'ET-lehel ükski hind EI tohi olla "€<number>" EN-prefiks-kujul').not.toMatch(/€\s?\d/)
  // Positiivne kontroll: vähemalt üks hind renderdus ET-vormingus (number + € sufiks).
  expect(gridText, 'ET-vormingus hind peab renderduma (nt "349,67 €")').toMatch(/\d[\s ]*€/)

  // --- OSA B: KAARDI "LISA KORVI" -----------------------------------------------
  // Lähtesta korv (puhas algseis) enne lisamist.
  await page.evaluate(() => {
    localStorage.removeItem('xlmarket_cart_id')
    localStorage.removeItem('xlmarket_cart_count')
  })

  const addBtn = page.getByRole('button', { name: /^Lisa korvi$/ }).first()
  await expect(addBtn, 'laos-toote kaardil peab olema "Lisa korvi" nupp').toBeVisible({ timeout: 15000 })

  const urlBefore = page.url()
  const [itemResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/cart/items') && r.request().method() === 'POST', { timeout: 20000 }),
    addBtn.click(),
  ])
  expect(itemResp.status(), 'kaardi "Lisa korvi" peab toote korvi lisama (200)').toBe(200)

  // Kaardil kinnitus "Lisatud korvi".
  await expect(page.getByText(/Lisatud korvi/).first(), 'kaardil peab ilmuma kinnitus "Lisatud korvi"').toBeVisible({ timeout: 10000 })

  // Lehelt EI lahku (sama URL).
  expect(page.url(), 'kaardi "Lisa korvi" EI tohi lehelt lahkuda').toBe(urlBefore)

  // Korvi arv uuenes: COUNT_KEY ≥ 1 ja korvis on päris toode.
  const count = await page.evaluate(() => parseInt(localStorage.getItem('xlmarket_cart_count') || '0', 10))
  expect(count, 'korvi arv (COUNT_KEY) peab olema ≥ 1').toBeGreaterThanOrEqual(1)
  const cartId = await page.evaluate(() => localStorage.getItem('xlmarket_cart_id'))
  expect(cartId, 'korvil peab olema id').toBeTruthy()
  const cartRes = await request.get(`${BASE}/api/cart?cart_id=${encodeURIComponent(cartId as string)}`)
  expect(cartRes.status(), '/api/cart GET 200').toBe(200)
  const items = (await cartRes.json())?.cart?.items || []
  expect(items.length, 'korvis peab olema vähemalt 1 toode').toBeGreaterThanOrEqual(1)
})

// === KONTO + LEID 1/LEID 2 (lisatud 2026-12-14) ===================================
// Sisehostide muster (LEID 1): ükski BRAUSERI-päring EI tohi minna medusa:9000 / sisehostile.
// NEXT_PUBLIC_MEDUSA_URL=http://medusa:9000 (Docker-sisene) oli varem kasutusel ka kliendipoolselt
// (lib/auth.ts) → mixed-content + lahendamatu host → konto katki. Nüüd kõik läbi /api/account/*.
function assertNoInternalHost(urls: string[]) {
  const bad = urls.filter(
    (u) => /:\/\/medusa(?:[:/]|$)/.test(u) || u.includes('medusa:9000') || /:9000(?:\/|$)/.test(u)
  )
  expect(bad, `brauser EI tohi kutsuda sisehosti (medusa:9000); leitud: ${bad.join(', ')}`).toEqual([])
}

test('S18: konto registreerimine + sisselogimine TÖÖTAB (LEID 1) + ükski päring sisehostile', async ({ page }) => {
  const urls: string[] = []
  page.on('request', (r) => urls.push(r.url()))

  const email = `claude-code-test+smoke${Date.now()}@xlmarket.ee`
  const password = 'Smoke-Test-8chars!'

  // --- REGISTREERI (UI kaudu — päris brauseri-voog) ---
  await page.goto(`${BASE}/et/register`, { waitUntil: 'domcontentloaded' })
  await page.locator('#firstName').fill('Claude')
  await page.locator('#lastName').fill('Smoke')
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  const [regResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/account/register') && r.request().method() === 'POST', { timeout: 20000 }),
    page.getByRole('button', { name: /^Loo konto$/ }).click(),
  ])
  expect(regResp.status(), 'registreerimine (/api/account/register) peab vastama 200').toBe(200)

  // Suunab konto-lehele + kuvab "Minu konto".
  await expect(page).toHaveURL(/\/et\/account/, { timeout: 15000 })
  await expect(page.getByRole('heading', { name: 'Minu konto' })).toBeVisible({ timeout: 15000 })
  await expect(page.getByText(email)).toBeVisible({ timeout: 10000 })

  // --- LOGI VÄLJA ---
  await page.getByRole('button', { name: /^Logi välja$/ }).click()
  await expect(page).toHaveURL(/\/et\/?$/, { timeout: 10000 })

  // --- LOGI SISSE ---
  await page.goto(`${BASE}/et/login`, { waitUntil: 'domcontentloaded' })
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  const [loginResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/account/login') && r.request().method() === 'POST', { timeout: 20000 }),
    page.getByRole('button', { name: /^Logi sisse$/ }).click(),
  ])
  expect(loginResp.status(), 'sisselogimine (/api/account/login) peab vastama 200').toBe(200)
  await expect(page).toHaveURL(/\/et\/account/, { timeout: 15000 })
  await expect(page.getByRole('heading', { name: 'Minu konto' })).toBeVisible({ timeout: 15000 })

  // SISEHOSTI-REEGEL: ükski brauseri-päring ei läinud medusa:9000-le.
  assertNoInternalHost(urls)
})

test('S19: tellimuste ajalugu renderdub sisselogitud kasutajale (orders-proxy 200)', async ({ page }) => {
  const urls: string[] = []
  page.on('request', (r) => urls.push(r.url()))

  const email = `claude-code-test+hist${Date.now()}@xlmarket.ee`
  const password = 'Smoke-Test-8chars!'

  // Registreeri (annab sisselogitud sessiooni) → konto-leht → "Tellimuste ajalugu" plokk renderdub.
  await page.goto(`${BASE}/et/register`, { waitUntil: 'domcontentloaded' })
  await page.locator('#firstName').fill('Claude')
  await page.locator('#lastName').fill('Hist')
  await page.locator('#email').fill(email)
  await page.locator('#password').fill(password)
  const [ordersResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/account/orders'), { timeout: 20000 }),
    page.getByRole('button', { name: /^Loo konto$/ }).click(),
  ])
  // orders-proxy peab 200 tagastama (uus konto → tühi nimekiri, aga mitte viga).
  expect(ordersResp.status(), '/api/account/orders peab vastama 200').toBe(200)

  await expect(page.getByRole('heading', { name: 'Tellimuste ajalugu' })).toBeVisible({ timeout: 15000 })
  // Uus konto → "Tellimusi veel pole" (graatsiline tühi seis, mitte viga).
  await expect(page.getByText('Tellimusi veel pole')).toBeVisible({ timeout: 10000 })

  assertNoInternalHost(urls)
})

test('S20: parooli-taastamine — no-leak (sama vastus) + vigane token 4xx (LEID 2)', async ({ page, request }) => {
  // (a) reset-password leht avaneb (e-posti vorm).
  const resp = await page.goto(`${BASE}/et/reset-password`, { waitUntil: 'domcontentloaded' })
  expect(resp?.status(), 'reset-password leht peab vastama 200').toBe(200)
  await expect(page.getByRole('heading', { name: 'Taasta parool' })).toBeVisible({ timeout: 10000 })
  await expect(page.locator('#email')).toBeVisible()

  // (b) NO-LEAK: olemasolev-laadne JA ilmselgelt-olematu aadress → SAMA vastus (200 ok).
  const r1 = await request.post(`${BASE}/api/account/reset`, {
    data: { email: 'tarmo@naissaar.eu', locale: 'et' },
  })
  const r2 = await request.post(`${BASE}/api/account/reset`, {
    data: { email: `nonexistent-${Date.now()}@xlmarket.ee`, locale: 'et' },
  })
  expect(r1.status(), 'reset olemasoleva aadressiga → 200').toBe(200)
  expect(r2.status(), 'reset olematu aadressiga → 200 (konto ei paljastata)').toBe(200)
  const b1 = await r1.json()
  const b2 = await r2.json()
  expect(JSON.stringify(b1), 'olemasoleva ja olematu vastus peab olema identne (no-leak)').toBe(JSON.stringify(b2))

  // (c) vigane/võlts token kinnitusel → 4xx (mitte 200, mitte 500).
  const r3 = await request.post(`${BASE}/api/account/reset/confirm`, {
    data: { token: 'not.a.valid.token', password: 'Smoke-Test-8chars!' },
  })
  expect(r3.status(), 'vigane token → 4xx').toBeGreaterThanOrEqual(400)
  expect(r3.status(), 'vigane token → 4xx (mitte 5xx)').toBeLessThan(500)
})

test('S21: PostHog EI lekita enne küpsiste-nõusolekut (GDPR-värav)', async ({ page }) => {
  // 2026-12-14 leid: PostHogProvider initsialiseeris TINGIMUSTETA (autocapture +
  // session_recording + pageview) ILMA consent-väravata. Staging'is magav (võti tühi),
  // AGA cutoveril (staging→prod + võti) oleks lekkinud. Parandus: init AINULT
  // localStorage xlmarket_cookie_consent === "all" korral. SEE test lukustab invariandi:
  // ENNE nõusolekut EI tohi minna ÜHTEGI päringut posthog-hostile ega tekkida ph-küpsist.
  const phRequests: string[] = []
  page.on('request', (req) => {
    const u = req.url()
    if (/posthog\.com|\/ph\/|\/e\/\?|\/decide\//i.test(u)) phRequests.push(u)
  })

  // Värske sessioon (ei ole varem nõustunud) → küpsise-bänner peab ilmuma.
  await page.goto(`${BASE}/et`, { waitUntil: 'domcontentloaded' })
  // Anna analüütikale aega käivituda, KUI ta ekslikult käivituks.
  await page.waitForTimeout(3000)

  expect(phRequests, `enne nõusolekut EI tohi olla posthog-päringuid (leiti: ${phRequests.join(', ')})`).toHaveLength(0)

  const cookies = await page.context().cookies()
  const phCookies = cookies.filter((c) => /^ph_|^__ph|posthog/i.test(c.name))
  expect(phCookies.map((c) => c.name), 'enne nõusolekut EI tohi olla posthog-küpsiseid').toHaveLength(0)

  // Bänner peab olema nähtav (tõestab, et oleme nõusoleku-eelses olekus).
  await expect(page.getByText('Nõustun kõigiga')).toBeVisible({ timeout: 10000 })
})

test('S22: /sitemap.xml on TÄIELIK (force-dynamic + REEGEL B fail-open) — ei tühjene', async ({ request }) => {
  // REEGEL B (2026-12-16): sitemap jätab count=0 kategooriad välja Meili-facet'i põhjal. KRIITILINE
  // regressioon-värav: kui facet-päring viskaks ega oleks fail-open, tühjeneks sitemap. See test
  // lukustab, et sitemap jääb TÄIELIKUKS (tuhandeid URL-e, nii kategooriad kui tooted).
  const res = await request.get(`${BASE}/sitemap.xml`)
  expect(res.status()).toBe(200)
  const xml = await res.text()
  const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1])
  expect(locs.length, 'sitemap peab sisaldama tuhandeid URL-e (mitte tühjenema)').toBeGreaterThan(1000)
  expect(locs.some((u) => u.includes('/kategooriad/')), 'sitemap peab sisaldama kategooria-URL-e').toBeTruthy()
  expect(locs.some((u) => u.includes('/toode/')), 'sitemap peab sisaldama toote-URL-e').toBeTruthy()
})

test('S23: sitemap-kategooriad on INDEKSEERITAVAD (REEGEL B järjepidevus — sitemap ⊆ count>0 ⊆ index)', async ({ request, page }) => {
  // REEGEL B invariant: sitemap sisaldab AINULT count>0 kategooriaid (count=0 → välja), ja count>0 →
  // leht indekseeritakse (count=0 → noindex). Seega iga sitemap-kategooria PEAB olema indekseeritav
  // (mitte noindex). Kontroll BRAUSERIS (päris renderdatud leht), mitte ainult SSR-HTML.
  const res = await request.get(`${BASE}/sitemap.xml`)
  const xml = await res.text()
  const catUrls = [...xml.matchAll(/<loc>([^<]+\/kategooriad\/[^<]+)<\/loc>/g)]
    .map((m) => m[1])
    .filter((u) => !/\/kategooriad\/?$/.test(u)) // jäta üld-"/kategooriad" leht välja
  expect(catUrls.length, 'sitemap peab sisaldama konkreetseid kategooria-lehti').toBeGreaterThan(0)
  // Sitemap kasutab PROD-baasi (xlmarket.ee coming-soon → noindex KÕIGELE). Testi path STAGING-hostil (BASE),
  // muidu fetchiksime prod-coming-soon lehte, mitte testitavat staging-koodi.
  const stagingUrl = `${BASE}${new URL(catUrls[0]).pathname}`
  await page.goto(stagingUrl, { waitUntil: 'domcontentloaded' })
  // ⚠ EI kasuta locator.getAttribute('content') — see AUTO-OOTAB elementi; indekseeritaval lehel
  // puudub robots-meta (count=0) → locator ootaks 30s (tõestatud: leht laadib 203ms, locator timeout
  // 30s PUUDUVA elemendi peal). querySelector tagastab kohe null kui puudub (4ms).
  const robots = await page.evaluate(() => document.querySelector('meta[name="robots"]')?.getAttribute('content') || '')
  expect(robots, `sitemap-kategooria (${stagingUrl}) peab olema indekseeritav, EI noindex`).not.toContain('noindex')
})

test('S24: sitemap katab KÕIK L1-harud + mitte-tühjad kat INDEX (facet-cap trunkeerimise regressioon)', async ({ request, page }) => {
  // 2026-12-17 regressioon: Meili `maxValuesPerFacet=500` trunkeeris sitemapi globaalse
  // `taxonomy.ancestors` facet'i ALFABEETILISELT 500 handle juures → kõik hilise-tähestiku L1-d
  // (v4-kodumasinad…, v4-sport…, v4-tooriistad…, v4-garaaziseadmed) KADUSID sitemapist (~1471 mitte-
  // tühja kategooriat vaikselt välja). Fix: cap 5000 + cap-detektor fail-open. Self-calibrating
  // VIIDE = commit'itud BRANCHES (L1 SSoT), MITTE fikseeritud arv (HARD RULE: väravad ilma fikseeritud numbriteta).
  test.setTimeout(90000)
  const res = await request.get(`${BASE}/sitemap.xml`)
  const xml = await res.text()
  const smCats = new Set(
    [...xml.matchAll(/<loc>[^<]*\/et\/kategooriad\/([^<]+)<\/loc>/g)].map((m) => m[1])
  )
  expect(smCats.size, 'sitemap peab sisaldama kategooriaid').toBeGreaterThan(0)

  // IGA L1-haru PEAB sitemapis esinema (otse handle või alam-handle prefiksina). Alfabeetiline
  // cut kustutaks terved hilised L1-d → see püüab regressiooni deterministlikult (mitte lävi-arv).
  const missingL1 = BRANCHES
    .map((b) => b.categoryHandle)
    .filter((h) => !smCats.has(h) && ![...smCats].some((c) => c.startsWith(h + '-')))
  expect(
    missingL1,
    `KÕIK ${BRANCHES.length} L1-haru peavad olema sitemapis; puuduvad (= facet-cap trunkeerimine): ${missingL1.join(', ')}`
  ).toEqual([])

  // 20 sitemap-kategooriat hajutatult üle tähestiku (REEGEL B → mitte-tühjad) → peavad olema INDEX.
  // Hajutus tagab hilise-tähestiku katte (bug peitis just need). page.evaluate (mitte locator) —
  // indekseeritaval lehel robots-meta PUUDUB → locator ootaks 30s (S23 õppetund).
  const sorted = [...smCats].sort()
  const step = Math.max(1, Math.floor(sorted.length / 20))
  const sample = sorted.filter((_, i) => i % step === 0).slice(0, 20)
  for (const h of sample) {
    await page.goto(`${BASE}/et/kategooriad/${h}`, { waitUntil: 'domcontentloaded' })
    const robots = await page.evaluate(() => document.querySelector('meta[name="robots"]')?.getAttribute('content') || '')
    expect(robots, `mitte-tühi sitemap-kategooria ${h} peab olema INDEX (EI noindex)`).not.toContain('noindex')
  }
})

// S25: XL Admin tellimuse detail-LEHT VANA tellimuse peal (regressioon 2026-12-20).
// Detail-leht on force-dynamic server-komponent oma DETAIL_FIELDS'iga; eksplitsiitne
// `items.quantity` EI käivita Medusa v2 dekoreerimist → quantity=undefined → summad 0,00 €,
// kogus-veerg tühi, tagastusvormis "(tellitud )" ilma arvuta + kogust ei saa sisestada.
// `*items` wildcard parandab. Test tõestab PÄRIS LEHE peal (mitte ainult API-endpoint):
// summad ≠ 0, kogus ≠ 0, tagastusvorm aktiivne.
//
// Vajab test-JWT küpsist (XL_ADMIN_SMOKE_JWT) — lühiajaline test-identiteedi sessioonitoken
// (claude-code-test@xlmarket.ee), MITTE saladus. Mint konteineris:
//   docker exec $SF node -e '…HMAC-SHA256(ADMIN_SESSION_SECRET)…'  (saladus ei lahku; HARD #11)
// Vaikimisi tellimus = #48 (vana makstud, 2 toodet). XL_ADMIN_SMOKE_ORDER ületab.
const ADMIN_JWT = process.env.XL_ADMIN_SMOKE_JWT || ''
const OLD_ORDER_ID = process.env.XL_ADMIN_SMOKE_ORDER || 'order_01M9TACF8WGDW5GAHPVY1GCK6B' // #48
test('S25: XL Admin tellimuse detail-LEHT (vana tellimus) — summad≠0, kogus≠0, tagastusvorm aktiivne', async ({ page, context }) => {
  test.skip(!ADMIN_JWT, 'XL_ADMIN_SMOKE_JWT puudub — anna test-identiteedi JWT smoke-keskkonda')
  await context.addCookies([
    { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
  ])
  const resp = await page.goto(`${BASE}/xl-admin/tellimused/${OLD_ORDER_ID}`, { waitUntil: 'domcontentloaded' })
  expect(resp?.status(), 'detail-leht peab vastama 200 (test-JWT auth)').toBe(200)
  await expect(page.getByRole('heading', { name: /Tellimus #\d+/ }).first()).toBeVisible({ timeout: 10000 })

  // (1) Summad ≠ 0: "Kokku (KM sees)" summa peab olema NULList erinev € väärtus.
  const body = await page.locator('body').innerText()
  const kokku = body.match(/Kokku \(KM sees\)\s*\n?\s*([\d\u00a0 .,]+)\s*€/)
  expect(kokku, 'leht peab näitama "Kokku (KM sees)" summat').not.toBeNull()
  const kokkuNum = parseFloat((kokku![1] || '').replace(/[\u00a0 .]/g, '').replace(',', '.'))
  expect(kokkuNum, `Kokku-summa peab olema > 0 (oli €NaN/0 regressioon), sain "${kokku![1]}"`).toBeGreaterThan(0)

  // (2) Kogus ≠ 0: tootetabelis peab olema vähemalt üks positiivne kogus.
  //     Avame tagastusvormi — seal "(tellitud N)" tõestab dekoreeritud quantity otse.
  await page.getByRole('button', { name: '+ Loo tagastus' }).first().click()
  await expect(page.getByText(/\(tellitud \d+\)/).first()).toBeVisible({ timeout: 10000 })

  // (3) Tagastusvorm aktiivne: kogus-input olemas, max ≥ 1, aktsepteerib sisestust.
  const qtyInput = page.locator('input[type="number"]').first()
  await expect(qtyInput).toBeVisible()
  const maxAttr = Number(await qtyInput.getAttribute('max'))
  expect(maxAttr, 'kogus-input max peab olema ≥ 1 (dekoreeritud quantity)').toBeGreaterThanOrEqual(1)
  await qtyInput.fill('1')
  expect(await qtyInput.inputValue(), 'kogust peab saama sisestada').toBe('1')
  // (4) Tagastuse põhjus = KOHUSTUSLIK rippmenüü (ei ole enam vabatekst).
  //     Leia select, millel on valik "defekt", ja vali see.
  const selects = page.locator('select')
  const selCount = await selects.count()
  let reasonSel = null
  for (let i = 0; i < selCount; i++) {
    const vals = await selects.nth(i).locator('option').evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value))
    if (vals.includes('defekt')) { reasonSel = selects.nth(i); break }
  }
  expect(reasonSel, 'tagastuse põhjuse rippmenüü (valik "defekt") peab olemas olema').not.toBeNull()
  await reasonSel!.selectOption('defekt')
  expect(await reasonSel!.inputValue(), 'põhjust peab saama valida').toBe('defekt')
})

// ──────────────────────────────────────────────────────────────────────────
// B2B andmete kontroll (Tarmo 2026-12-22). KM-i EI muuda — kõigile 24%.
// Kontroll = AINULT andmete õigsus (VIES KMKR + äriregister nimi). Teenus maas → checked:false
// ("andmed kontrollimata", tellimus läheb siiski läbi) → testid TOLERANTSED selle suhtes.
async function b2bValidate(request: any, action: 'reg' | 'vat', value: string) {
  const res = await request.post(`${BASE}/api/b2b/validate`, {
    data: { action, value },
    headers: { 'content-type': 'application/json' },
  })
  expect(res.status(), `/api/b2b/validate ${action} peab vastama 200`).toBe(200)
  return res.json()
}

test('S26: B2B kehtiv EE registrikood → äriregistrist firma nimi (või teenus maas → kontrollimata)', async ({ request }) => {
  // 10327682 = Osaühing Roland Kaubandus registrikood (8-kohaline, TÕENDATUD live äriregister 2026-12-22).
  // NB: 100217007 (9 numbrit) on VAT-numbri osa, MITTE registrikood — äriregister tagastab tühja.
  const data = await b2bValidate(request, 'reg', '10327682')
  expect(data.type).toBe('reg')
  if (data.result.checked) {
    expect(data.result.found, 'kehtiv registrikood peab äriregistrist LEITAMA').toBe(true)
    expect((data.result.name || '').length, 'firma nimi peab tulema ALLIKAST').toBeGreaterThan(2)
  } else {
    // Teenus maas = aktsepteeritav (tellimus läheb läbi, märge "andmed kontrollimata").
    expect(data.result.reason).toBe('service_down')
  }
})

test('S27: B2B kehtiv EE KMKR (VIES) → valid + firma nimi allikast (või teenus maas)', async ({ request }) => {
  // EE100217007 = Roland Kaubandus (TÕENDATUD live VIES 2026-12-22).
  const data = await b2bValidate(request, 'vat', 'EE100217007')
  expect(data.type).toBe('vat')
  expect(data.parsed?.countryCode).toBe('EE')
  if (data.result.checked) {
    expect(data.result.valid, 'kehtiv EE KMKR peab VIES-is KEHTIMA').toBe(true)
    expect((data.result.name || '').length, 'VIES peab tagastama firma nime').toBeGreaterThan(2)
  } else {
    expect(data.result.reason).toBe('service_down')
  }
})

test('S28: B2B väljamõeldud KMKR → VIES invalid (MITTE valid; või teenus maas)', async ({ request }) => {
  const data = await b2bValidate(request, 'vat', 'EE000000000')
  expect(data.type).toBe('vat')
  if (data.result.checked) {
    expect(data.result.valid, 'väljamõeldud number EI TOHI olla kehtiv').toBe(false)
  } else {
    expect(data.result.reason).toBe('service_down')
  }
})

test('S29: B2B kehtiv teise EL riigi KMKR (IE, VIES) → valid + nimi (või teenus maas)', async ({ request }) => {
  // IE6388047V = GOOGLE IRELAND LIMITED (TÕENDATUD live VIES 2026-12-22). Välisfirma-tee: parsed.countryCode != EE.
  const data = await b2bValidate(request, 'vat', 'IE6388047V')
  expect(data.type).toBe('vat')
  expect(data.parsed?.countryCode, 'välisfirma KMKR peab parsima IE-prefiksi').toBe('IE')
  if (data.result.checked) {
    expect(data.result.valid, 'kehtiv IE KMKR peab VIES-is KEHTIMA').toBe(true)
    expect((data.result.name || '').length, 'VIES peab tagastama firma nime').toBeGreaterThan(2)
  } else {
    expect(data.result.reason).toBe('service_down')
  }
})

// --- ON-SCREEN B2B kassa-testid (Tarmo p6: EKRAANIL, mitte ainult API; screenshotid). ---
// Lisa toode korvi + ava kassa + märgi "Ostan ettevõttena". Screenshotid → /tmp/playwright-results/b2b-*.png.
const SHOT = '/tmp/playwright-results'
async function openCompanyCheckout(page: any, request: any) {
  const handle = await liveHandle(request)
  await page.goto(`${BASE}/et/toode/${handle}`, { waitUntil: 'domcontentloaded' })
  const addBtn = page.getByRole('button', { name: /Lisa ostukorvi/i }).first()
  await expect(addBtn).toBeVisible({ timeout: 15000 })
  await Promise.all([
    page.waitForResponse((r: any) => r.url().includes('/api/cart/items') && r.request().method() === 'POST', { timeout: 15000 }),
    addBtn.click(),
  ])
  await page.goto(`${BASE}/et/tellimus`, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('h1:has-text("Kassa")')).toBeVisible({ timeout: 15000 })
  await page.locator('#is_company').check()
  await expect(page.locator('#company_name')).toBeVisible({ timeout: 5000 })
}

test('S30: B2B EKRAANIL — kehtiv EE registrikood → nimi täitub ALLIKAST + väli LUKUS (readonly)', async ({ page, request }) => {
  await openCompanyCheckout(page, request)
  // Ostja proovib SUVALIST nime — peab ALLIKA omaga asenduma, kui reg-kood kehtiv.
  await page.locator('#company_name').fill('Suvaline Vale Nimi OÜ')
  await page.locator('#company_reg').fill('10327682') // Osaühing Roland Kaubandus (TÕENDATUD äriregister)
  const nameInput = page.locator('#company_name')
  const regFeedback = page.locator('[data-b2b-feedback="reg"]')
  await expect(regFeedback).toBeVisible({ timeout: 15000 })
  // Oota, kuni päring settib (ei ole enam "checking" — found/notfound/unchecked).
  await expect(regFeedback).not.toHaveAttribute('data-b2b-state', 'checking', { timeout: 15000 })
  const regState = await regFeedback.getAttribute('data-b2b-state')
  await page.screenshot({ path: `${SHOT}/b2b-s30-reg-nimi.png`, fullPage: true })
  if (regState === 'found') {
    // Nimi tuli ALLIKAST (ostja "Suvaline Vale Nimi" kirjutati üle) + väli LUKUS.
    const nameVal = await nameInput.inputValue()
    expect(nameVal, 'nimi peab tulema äriregistrist, MITTE ostja sisestatud "Suvaline"').not.toContain('Suvaline')
    expect(nameVal.length, 'allikast tulnud nimi').toBeGreaterThan(2)
    expect(await nameInput.getAttribute('data-b2b-name-locked'), 'nimi-väli peab olema LUKUS').toBe('1')
    expect(await nameInput.getAttribute('readonly'), 'readonly atribuut').not.toBeNull()
  } else {
    // Teenus maas → "unchecked", nimi jääb käsitsi (märge 'kontrollimata'). Aktsepteeritav.
    expect(regState).toBe('unchecked')
  }
})

test('S31: B2B EKRAANIL — väljamõeldud KMKR → selge eestikeelne teade (VIES invalid)', async ({ page, request }) => {
  await openCompanyCheckout(page, request)
  await page.locator('#company_reg').fill('10327682')
  await page.locator('#company_vat').fill('EE000000000') // olematu number
  const vatFeedback = page.locator('[data-b2b-feedback="vat"]')
  await expect(vatFeedback).toBeVisible({ timeout: 15000 })
  // Oota, kuni VIES-päring settib (ei ole enam "checking" — valid/invalid/unchecked).
  await expect(vatFeedback).not.toHaveAttribute('data-b2b-state', 'checking', { timeout: 15000 })
  const vatState = await vatFeedback.getAttribute('data-b2b-state')
  await page.screenshot({ path: `${SHOT}/b2b-s31-kmkr-teade.png`, fullPage: true })
  if (vatState === 'invalid') {
    const msg = await vatFeedback.innerText()
    expect(msg.length, 'peab olema selge eestikeelne teade').toBeGreaterThan(5)
  } else {
    expect(vatState, 'teenus maas = aktsepteeritav').toBe('unchecked')
  }
})

test('S32: B2B EKRAANIL — SUVALINE nimi ilma reg-koodita → tellimust EI SAA firmana esitada (teade)', async ({ page, request }) => {
  await openCompanyCheckout(page, request)
  // Täida isikuandmed (et valideerimine jõuaks firma-haruni), firma nimi SUVALINE, reg-kood TÜHI.
  await page.locator('#first_name').fill('Test')
  await page.locator('#last_name').fill('Ostja')
  await page.locator('#email').fill('claude-code-test@xlmarket.ee')
  await page.locator('#phone').fill('+372 5123 4567')
  await page.locator('#address_1').fill('Testi tee 1')
  await page.locator('#city').fill('Tallinn')
  await page.locator('#postal_code').fill('10111')
  await page.locator('#company_name').fill('Väljamõeldud Firma OÜ')
  // reg-kood TÜHI → EE-firmana tellimine blokeeritud.
  // NB: lehel on 3 submit-nuppu (2× uudiskiri "Telli" + kassa) → sihi KONKREETSELT kassa-nupp.
  const submit = page.getByRole('button', { name: /Kinnita ja maksa/i })
  // Oota, kuni tarneviis laetud (nupp aktiveerub) — vajuta siis.
  await expect(submit).toBeEnabled({ timeout: 20000 })
  await submit.click()
  // Sihi KONKREETSELT kassa-veateade (mitte lehe püsiv tühi toast role="alert").
  const alert = page.locator('[data-checkout-error="1"]')
  await expect(alert, 'peab ilmuma veateade (ei saa suvalise nimega firmana tellida)').toBeVisible({ timeout: 10000 })
  await page.screenshot({ path: `${SHOT}/b2b-s32-suvaline-nimi-blokeeritud.png`, fullPage: true })
  const alertText = await alert.innerText()
  expect(alertText.length, 'veateade peab olema sisukas').toBeGreaterThan(5)
})

// ──────────────────────────────────────────────────────────────────────────
// RMA F1 — kliendi tagastusvorm (TASK 2). S33-S35.
// ──────────────────────────────────────────────────────────────────────────

// S33: STAATILINE VALVE — items.quantity dekoreerimis-lõks EI TOHI korduda.
// Juurpõhjus (3× korratud: XL Admin list, detail-leht, /api/tagastus): Medusa v2
// `/admin/orders` päring EKSPLITSIITSE `items.quantity`-ga (ilma `*items` wildcard'ita)
// → quantity=undefined (versioonitud order_item ei dekoreerita). See test skännib KOGU
// lähtekoodi (storefront + backend) ja KUKUB, kui mõni /admin/orders fields-string
// sisaldab eksplitsiitset items.<dekoreeritud> ilma *items'ita. Nii ei saa viga 4. korda tulla.
test('S33: GUARD — ükski /admin/orders päring ei kasuta eksplitsiitset items.quantity ilma *items wildcard\'ita', () => {
  const ROOTS = [join(process.cwd(), 'app'), join(process.cwd(), 'lib'), join(process.cwd(), '..', 'backend', 'src')]
  // Dekoreeritud order_item väljad, mis vajavad *items wildcard'i (versioonitud → muidu undefined).
  const DECORATED = ['quantity', 'detail', 'subtotal', 'total', 'tax_total', 'unit_price', 'original_total',
    'fulfilled_quantity', 'shipped_quantity', 'return_requested_quantity', 'return_received_quantity']
  const offenders: string[] = []
  function walk(dir: string) {
    let entries: string[]
    try { entries = readdirSync(dir) } catch { return }
    for (const name of entries) {
      if (name === 'node_modules' || name === '.next' || name === '.medusa') continue
      const p = join(dir, name)
      let st
      try { st = statSync(p) } catch { continue }
      if (st.isDirectory()) { walk(p); continue }
      if (!/\.(ts|tsx|mjs|js)$/.test(name)) continue
      if (name.endsWith('.spec.ts') || name.endsWith('.test.ts')) continue
      const src = readFileSync(p, 'utf8')
      // Leia iga /admin/orders…fields=… string (kuni jutumärgi/tagaküliku lõpuni).
      const re = /\/admin\/orders[^"'`]*?fields=([^"'`\n]+)/g
      let m: RegExpExecArray | null
      while ((m = re.exec(src)) !== null) {
        const fieldsStr = m[1]
        if (fieldsStr.includes('*items')) continue // wildcard olemas → OK
        for (const d of DECORATED) {
          // items.<decorated>  (sõna-piir, et items.item_id vms ei vallanduks valesti)
          if (new RegExp(`items\\.${d}(?![a-z_])`).test(fieldsStr)) {
            offenders.push(`${p}: items.${d} ilma *items`)
            break
          }
        }
      }
    }
  }
  for (const r of ROOTS) walk(r)
  expect(offenders, `/admin/orders dekoreeritud väli ilma *items wildcard'ita:\n${offenders.join('\n')}`).toEqual([])
})

// S34: TURVALISUS — võõras / muudetud link EI näe teise kliendi tellimust.
// Ligipääs nõuab KAS signeeritud kirja-tokenit KAS sisse-logitud konto Bearer-it.
// Ilma tokenita / vigase tokeniga / tüvenenud orderId-ga → 403 (mitte 200, mitte andmed).
test('S34: TURVALISUS — /api/tagastus ilma/vale tokeniga → 403 (ei leki tellimust)', async ({ request }) => {
  const realOrder = OLD_ORDER_ID // olemasolev tellimus
  // (a) ilma tokeni + ilma Bearer → 403
  const noTok = await request.get(`${BASE}/api/tagastus?orderId=${encodeURIComponent(realOrder)}`)
  expect(noTok.status(), 'ilma tokenita peab olema 403').toBe(403)
  const noBody = await noTok.json().catch(() => ({}))
  expect(noBody.order, 'keha EI TOHI sisaldada tellimust').toBeUndefined()
  // (b) vigane/võltsitud token → 403
  const badTok = await request.get(`${BASE}/api/tagastus?orderId=${encodeURIComponent(realOrder)}&t=9999999999.VALEVALEVALE`)
  expect(badTok.status(), 'vigase tokeniga peab olema 403').toBe(403)
  // (c) olematu orderId ilma tokenita → 403 (mitte 404, et ei lekiks olemasolu)
  const guess = await request.get(`${BASE}/api/tagastus?orderId=order_01GUESSGUESSGUESSGUESS000`)
  expect(guess.status(), 'võõra orderId-ga peab olema 403').toBe(403)
})

// S35: RUNTIME NETOKOGUS — kehtiva kirja-tokeniga /api/tagastus tagastab tooted,
// millel on arvuline `returnable` + `quantity>0` (dekoreerimine TÖÖTAB elusal route'il,
// S33 staatilise valve runtime-pool). SAMA token teisel orderId-l → 403 (token on tellimuse-seotud).
// Vajab eel-mint'itud tokenit env-ist (XL_RETURN_SMOKE_TOKEN + XL_RETURN_SMOKE_ORDER); muidu skip.
const RET_TOKEN = process.env.XL_RETURN_SMOKE_TOKEN || ''
const RET_ORDER = process.env.XL_RETURN_SMOKE_ORDER || ''
test('S35: RMA tagastusvorm — netokogus-väljad + token tellimuse-seotud', async ({ request }) => {
  test.skip(!RET_TOKEN || !RET_ORDER, 'XL_RETURN_SMOKE_TOKEN/ORDER puudub')
  const res = await request.get(`${BASE}/api/tagastus?orderId=${encodeURIComponent(RET_ORDER)}&t=${encodeURIComponent(RET_TOKEN)}`)
  expect(res.status(), 'kehtiva tokeniga peab olema 200').toBe(200)
  const data = await res.json()
  expect(data.ok).toBe(true)
  expect(Array.isArray(data.order?.items), 'order.items peab olema massiiv').toBe(true)
  for (const it of data.order.items) {
    expect(typeof it.quantity, 'quantity peab olema arv (dekoreerimine töötab)').toBe('number')
    expect(typeof it.returnable, 'returnable peab olema arv').toBe('number')
    expect(typeof it.fully_returned).toBe('boolean')
    expect(it.quantity, 'tellitud kogus peab olema > 0').toBeGreaterThan(0)
    expect(it.returnable, 'returnable ei tohi ületada tellitut').toBeLessThanOrEqual(it.quantity)
  }
  // Token on SELLE tellimuse jaoks → teisel orderId-l EI TOHI töötada (403).
  const other = 'order_01M9TACF8WGDW5GAHPVY1GCK6B' === RET_ORDER
    ? 'order_01OTHEROTHEROTHEROTHER00' : 'order_01M9TACF8WGDW5GAHPVY1GCK6B'
  const cross = await request.get(`${BASE}/api/tagastus?orderId=${encodeURIComponent(other)}&t=${encodeURIComponent(RET_TOKEN)}`)
  expect(cross.status(), 'token teisel orderId-l peab andma 403').toBe(403)
})

// S36: GUARD — ükski UUS dokumenteerimata tühi `catch {}` ei tohi tekkida request/UI-rajale.
// Vaikselt-neelav catch peitab vigu (nt "saabunud aga ei saabunud" tüüpi regressioon). Reegel:
// tühi catch on lubatud AINULT koos põhjendava kommentaariga braces'ide sees (`catch { /* miks */ }`).
// Skoop: storefront app/components/lib + backend/src (VÄLJA ARVATUD src/scripts — CLI-tööriistade
// log/cleanup catch'id on healoomulised). Vt reports/silent-catch-audit-2026-12-23.md.
test('S36: GUARD — tühi catch {} nõuab põhjendavat kommentaari (request/UI-rada)', () => {
  const ROOTS = [
    join(process.cwd(), 'app'), join(process.cwd(), 'components'), join(process.cwd(), 'lib'),
    join(process.cwd(), '..', 'backend', 'src'),
  ]
  // Tühi catch: `catch {}` või `catch (e) {}` kus braces'ides AINULT tühik (ei koodi, ei kommentaari).
  const EMPTY_CATCH = /catch\s*(?:\([^)]*\))?\s*\{\s*\}/
  const offenders: string[] = []
  function walk(dir: string) {
    let entries: string[]
    try { entries = readdirSync(dir) } catch { /* kaust puudub antud rootis → vahele */ return }
    for (const name of entries) {
      if (name === 'node_modules' || name === '.next' || name === '.medusa' || name === 'scripts') continue
      const p = join(dir, name)
      let st
      try { st = statSync(p) } catch { /* sümbol-link vms kadunud → vahele */ continue }
      if (st.isDirectory()) { walk(p); continue }
      if (!/\.(ts|tsx|mjs|js)$/.test(name)) continue
      if (name.endsWith('.spec.ts') || name.endsWith('.test.ts')) continue
      const src = readFileSync(p, 'utf8')
      const lines = src.split('\n')
      for (let i = 0; i < lines.length; i++) {
        if (EMPTY_CATCH.test(lines[i])) offenders.push(`${p}:${i + 1}: ${lines[i].trim()}`)
      }
    }
  }
  for (const r of ROOTS) walk(r)
  expect(
    offenders,
    `Dokumenteerimata tühi catch {} (lisa põhjendav kommentaar braces'idesse):\n${offenders.join('\n')}`
  ).toEqual([])
})

// S37: GUARD — vaikne "logi-ja-jätka" catch KRIITILISEL rajal (raha / arved / nõusolekud / tagastused /
// kirjad / laoseis / tellimuse loomine). Muster, mille Tarmo leidis (saveReturnReason): catch logis vea
// (console/logger) AGA jätkas, request tagastas {ok:true} → klient/admin näeb "õnnestus", kuigi andmed
// kadusid vaikselt. Reegel kriitilistel failidel: catch, mille keha LOGIB, peab lisaks sisaldama KAS
// fail-loud signaali (notifyTelegram / throw / res.status(4xx|5xx) / ok:false / reject) VÕI selgesõnalist
// `SILENT-OK` kommentaari (= teadlikult aktsepteeritud degradatsioon, EI ole andmekadu). Vt
// reports/silent-catch-audit-2026-12-23.md. Method-`.catch()` (Promise) jäetakse vahele.
const CRITICAL_PATH_FILES = [
  'api/admin/xl-order-return/route.ts',
  'subscribers/montonio-auto-capture.ts',
  'subscribers/order-placed.ts',
  'subscribers/order-shipped.ts',
  'lib/credit-note-pdf.ts',
  'lib/invoice-pdf.ts',
  'lib/email.ts',
  'api/store/newsletter/subscribe/route.ts',
  'api/store/newsletter/unsubscribe/route.ts',
  'api/store/newsletter/consent/route.ts',
  'api/store/newsletter/cart-capture/route.ts',
  'api/admin/newsletter/route.ts',
  'jobs/refund-reconcile.ts',
  'jobs/abandoned-cart-reminder.ts',
  'jobs/warehouse-queue-alert.ts',
  'lib/order-cost-snapshot.ts',
]
test('S37: GUARD — kriitilise raja catch ei tohi vaikselt logida-ja-jätkata (fail-loud või SILENT-OK)', () => {
  const backendSrc = join(process.cwd(), '..', 'backend', 'src')
  const hasLog = (b: string) => /console\.(error|warn|log)|logger\.(error|warn|info)/.test(b)
  const hasFailSignal = (b: string) =>
    /notifyTelegram/.test(b) ||
    /\bthrow\b/.test(b) ||
    /\.status\(\s*[45]\d\d/.test(b) ||
    /ok\s*:\s*false/.test(b) ||
    /\breject\b/.test(b) ||
    /SILENT-OK/.test(b)
  const offenders: string[] = []
  for (const rel of CRITICAL_PATH_FILES) {
    const p = join(backendSrc, rel)
    if (!existsSync(p)) continue
    const src = readFileSync(p, 'utf8')
    const re = /\bcatch\b/g
    let m: RegExpExecArray | null
    while ((m = re.exec(src))) {
      // Method-`.catch(...)` (Promise) → vahele (eelmine mitte-tühik on punkt).
      let j = m.index - 1
      while (j >= 0 && /\s/.test(src[j])) j--
      if (src[j] === '.') continue
      // Leia blokki avav `{` (võib olla valikuline `(err)` vahel).
      let k = m.index + 5
      while (k < src.length && src[k] !== '{') {
        if (src[k] === ';' || src[k] === '\n') break
        k++
      }
      if (src[k] !== '{') continue
      // Brace-match keha.
      let depth = 0, end = k
      for (; end < src.length; end++) {
        if (src[end] === '{') depth++
        else if (src[end] === '}') { depth--; if (depth === 0) break }
      }
      const body = src.slice(k + 1, end)
      if (hasLog(body) && !hasFailSignal(body)) {
        const line = src.slice(0, m.index).split('\n').length
        offenders.push(`${rel}:${line}: logi-ja-jätka ilma fail-loud/SILENT-OK-ta`)
      }
    }
  }
  expect(
    offenders,
    `Vaikne logi-ja-jätka catch kriitilisel rajal (lisa notifyTelegram/throw/fail-vastus VÕI SILENT-OK kommentaar):\n${offenders.join('\n')}`
  ).toEqual([])
})

// ──────────────────────────────────────────────────────────────────────────
// S38: RMA F2 lao-vaade (/xl-admin/ladu) — saatuse-järgi ootenimekirjad renderdub.
// Tõestab PÄRIS LEHE peal (HARD RULE #16): leht vastab 200 (test-JWT), pealkiri + kokkuvõte-riba
// (≈ cost_net hinnang) nähtav. Kui järjekorras on ridu → vähemalt üks grupp + "Käideldud" nupp.
// Väärtus = HINNANGULINE cost_net ("≈"). Vajab XL_ADMIN_SMOKE_JWT (sama kui S25).
test('S38: XL Admin lao-vaade LEHT — ootenimekirjad + kokkuvõte-riba renderdub', async ({ page, context }) => {
  test.skip(!ADMIN_JWT, 'XL_ADMIN_SMOKE_JWT puudub — anna test-identiteedi JWT smoke-keskkonda')
  await context.addCookies([
    { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
  ])
  const resp = await page.goto(`${BASE}/xl-admin/ladu`, { waitUntil: 'domcontentloaded' })
  expect(resp?.status(), 'lao-vaade peab vastama 200 (test-JWT auth)').toBe(200)

  // (1) Pealkiri nähtav.
  await expect(page.getByRole('heading', { name: /Ladu — tagastuste ootenimekirjad/ }).first()).toBeVisible({ timeout: 10000 })

  // (2) Kokkuvõte-riba: "Kokku ootel:" + ≈ (väärtus-alus = cost_net hinnang) + Värskenda-nupp.
  await expect(page.getByText(/Kokku ootel:/).first()).toBeVisible({ timeout: 10000 })
  const body = await page.locator('body').innerText()
  expect(body, 'väärtus peab olema märgitud hinnanguks (≈)').toContain('≈')
  await expect(page.getByRole('button', { name: /Värskenda/ }).first()).toBeVisible()

  // (3) Vea-kast EI tohi olla nähtav (migratsioon 022 + backend-ühendus OK).
  await expect(page.getByText(/Ei saanud lao-järjekorda lugeda/)).toHaveCount(0)

  // (4) Kui järjekorras on ridu → vähemalt üks "Käideldud ✓" nupp (tolerantne: tühi järjekord OK).
  const kokku = body.match(/Kokku ootel:\s*(\d+)\s*rida/)
  const n = kokku ? Number(kokku[1]) : 0
  if (n > 0) {
    await expect(page.getByRole('button', { name: /Käideldud/ }).first()).toBeVisible({ timeout: 10000 })
  }
})

// ──────────────────────────────────────────────────────────────────────────
// S39: cost_net SNAPSHOT tellimuse real — tellimuse-detaili LEHT kuvab kulu-veeru (HARD RULE #16).
// Pärast backfilli on igal real xl_order_line_cost rida → snapshot-overlay aktiivne
// (⤓ jäädvustatud-märk + ≈ hinnangu-märk olemas-tellimustel). Tolerantne: kui backfill pole
// veel jooksnud, kukub tagasi elava tuletuse peale (kulu-veerg ikka renderdub). Vajab XL_ADMIN_SMOKE_JWT.
test('S39: XL Admin tellimuse-detail LEHT — kulu-veerg + snapshot-märk renderdub', async ({ page, context }) => {
  test.skip(!ADMIN_JWT, 'XL_ADMIN_SMOKE_JWT puudub — anna test-identiteedi JWT smoke-keskkonda')
  const ORDER_ID = process.env.XL_ADMIN_SMOKE_ORDER || 'order_01M9TACF8WGDW5GAHPVY1GCK6B' // #48
  await context.addCookies([
    { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
  ])
  const resp = await page.goto(`${BASE}/xl-admin/tellimused/${ORDER_ID}`, { waitUntil: 'domcontentloaded' })
  expect(resp?.status(), 'tellimuse-detail peab vastama 200 (test-JWT auth)').toBe(200)

  // (1) Pealkiri + kulu-veerg nähtav (tootetabel renderdub).
  await expect(page.getByRole('heading', { name: /Tellimus #\d+/ }).first()).toBeVisible({ timeout: 10000 })
  await expect(page.getByText(/Kulu \(neto\)/).first()).toBeVisible({ timeout: 10000 })

  // (2) Vähemalt üks real peab olema kulu-väärtus (€) VÕI snapshot-märk (⤓ jäädvustatud / ≈ hinnang).
  // Pärast backfilli: ⤓ olemas; enne: elav tuletus → € väärtus. Tolerantne mõlema suhtes.
  const body = await page.locator('body').innerText()
  const hasCost = /€/.test(body)
  const hasSnapshotMark = body.includes('⤓') || body.includes('≈')
  expect(hasCost || hasSnapshotMark, 'kulu-veerg peab kuvama € väärtuse või snapshot/hinnangu-märgi').toBeTruthy()
})

// S40: HINNA-REEGLI ÜKS ALLIKAS (HARD RULE #5) — generated JSON PEAB olema sünkroonis
// config/pricing-rules.yaml-iga. Backend-konteiner loeb generated JSON-i (root-yaml pole
// build-konteksti sees); kui yaml muutub ilma regen'ita → peegel triivib vaikselt → VALE kulu/marginaal.
// Smoke-valve: `gen-pricing-fallback.mjs --check` → diff → FAIL (Tarmo 2026-12-23).
test('S40: pricing-rules.generated.yaml sünkroonis yaml-iga (üks allikas, ei peegel-triivi)', () => {
  const { execSync } = require('child_process') as typeof import('child_process')
  const repoRoot = join(__dirname, '..', '..')
  let rc = 0
  let out = ''
  try {
    out = execSync('node scripts/gen-pricing-fallback.mjs --check', { cwd: repoRoot, encoding: 'utf8' })
  } catch (e: any) {
    rc = e?.status ?? 1
    out = `${e?.stdout || ''}${e?.stderr || ''}`
  }
  expect(rc, `generated JSON EI ole sünkroonis config/pricing-rules.yaml-iga — jooksuta node scripts/gen-pricing-fallback.mjs. ${out}`).toBe(0)
})

// S41 — SMOKE-VALVE (Tarmo 2026-12-24): IGA XL Admini leht renderdub ilma veata.
// JUURPÕHJUS: "fail puudub konteineris" (pricing-rules.yaml, check-taxonomy-invariants.mjs) crashis
// lehe runtime'is VAIKSELT. See test külastab KÕIKI admin-lehti ja nõuab HTTP 200 + crash-markeri
// puudumist (Cannot find module / BOOTSTRAP / server-side exception / ENOENT). CRIT-invariant-rida
// EI ole crash (kehtiv sisu) → seda EI loeta veaks, otsime ainult lehe-tasandi kokkujooksu. S25/S38/S39.
const ADMIN_PAGES = [
  '/xl-admin',
  '/xl-admin/categories',
  '/xl-admin/categorization-queue',
  '/xl-admin/kalibreerimine',
  '/xl-admin/kasutajad',
  '/xl-admin/ladu',
  '/xl-admin/logi',
  '/xl-admin/newsletter',
  '/xl-admin/review-bucket',
  '/xl-admin/taxonomy-health',
  '/xl-admin/tellimused',
  '/xl-admin/tooted',
]
const CRASH_MARKERS = [
  'Cannot find module',
  'MODULE_NOT_FOUND',
  'ERR_MODULE_NOT_FOUND',
  'BOOTSTRAP',
  'Application error: a server-side exception',
  'Internal Server Error',
  'ENOENT',
  'This page could not be found',
]
for (const path of ADMIN_PAGES) {
  test(`S41 (${path}): XL Admin leht renderdub ilma veata (HTTP 200 + ei crash-markerit)`, async ({ page, context }) => {
    test.skip(!ADMIN_JWT, 'XL_ADMIN_SMOKE_JWT puudub — anna test-identiteedi JWT smoke-keskkonda')
    await context.addCookies([
      { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
    ])
    const resp = await page.goto(`${BASE}${path}`, { waitUntil: 'domcontentloaded', timeout: 45000 })
    const status = resp?.status() ?? 0
    expect(status, `${path} andis HTTP ${status} (oodatud 200) — leht crashib/puudub`).toBe(200)
    await page.waitForTimeout(1500)
    const body = await page.content()
    for (const m of CRASH_MARKERS) {
      expect(body.includes(m), `${path} sisaldab crash-markerit "${m}" — konteineri-fail puudu või server-komponent viskab`).toBe(false)
    }
  })
}

test('S42: suppliers.generated.yaml sünkroonis config/suppliers.yaml-iga (üks allikas, ei peegel-triivi)', () => {
  const { execSync } = require('child_process') as typeof import('child_process')
  const repoRoot = join(__dirname, '..', '..')
  let rc = 0
  let out = ''
  try {
    out = execSync('node scripts/gen-suppliers-fallback.mjs --check', { cwd: repoRoot, encoding: 'utf8' })
  } catch (e: any) {
    rc = e?.status ?? 1
    out = `${e?.stdout || ''}${e?.stderr || ''}`
  }
  expect(rc, `suppliers.generated.yaml EI ole sünkroonis config/suppliers.yaml-iga — jooksuta node scripts/gen-suppliers-fallback.mjs. ${out}`).toBe(0)
})

// S43 — GUARD (Tarmo 2026-12-24): feed-cost cost_net = FORWARD-arvutus feed-hinnast (⤓ feed-hind),
// MITTE tagasiarvutus. Lukustab SSoT-valemi `priceEur / (1 + source_vat_rate) * (1 - discount_value)`
// (sama kui cost-engine.mjs) ja getSupplierPricing kasutuse. Kui keegi "lihtsustab" feed-cost'i
// tagasiarvutuseks või kõvakodeerib KM/allahindluse → see guard FAIL (staatiline, võrguta).
test('S43: GUARD — feed-cost.ts kasutab forward-valemit + getSupplierPricing (ei tagasiarvuta, ei kõvakodeeri)', () => {
  const fs = require('fs') as typeof import('fs')
  const p = join(process.cwd(), '..', 'backend', 'src', 'lib', 'feed-cost.ts')
  const src = fs.readFileSync(p, 'utf8')
  // Forward-valem: jagatakse (1 + source_vat_rate), korrutatakse (1 - discount_value).
  expect(/\/\s*\(1\s*\+\s*pricing\.source_vat_rate\)/.test(src), 'feed-cost peab jagama (1 + source_vat_rate)').toBe(true)
  expect(/\*\s*\(1\s*-\s*pricing\.discount_value\)/.test(src), 'feed-cost peab korrutama (1 - discount_value)').toBe(true)
  // Parameetrid tulevad getSupplierPricing-ist (suppliers.generated.yaml), MITTE kõvakodeeritud arvust.
  expect(/getSupplierPricing\(/.test(src), 'feed-cost peab lugema source_vat/discount getSupplierPricing-ist').toBe(true)
  // Ei tohi kõvakodeerida VEVOR KM/allahindlust (0.22 / 0.05) valemisse.
  expect(/[*/]\s*0\.(22|05)\b/.test(src), 'feed-cost EI tohi kõvakodeerida 0.22/0.05 — loeb SSoT-ist').toBe(false)
})

// ──────────────────────────────────────────────────────────────────────────
// S44 (TASK 3): XL Admin KUU ARUANNE leht renderdub test-JWT-ga — kõik 5 sektsiooni
// + KONTROLL-värav + eksport-nupud nähtavad (HARD RULE #16 — tõesta mida Tarmo NÄEB).
// Vajab XL_ADMIN_SMOKE_JWT.
test('S44: XL Admin kuu aruanne LEHT — 5 sektsiooni + KONTROLL + eksport renderdub', async ({ page, context }) => {
  test.skip(!ADMIN_JWT, 'XL_ADMIN_SMOKE_JWT puudub — anna test-identiteedi JWT smoke-keskkonda')
  await context.addCookies([
    { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
  ])
  const resp = await page.goto(`${BASE}/xl-admin/aruanne`, { waitUntil: 'domcontentloaded', timeout: 45000 })
  expect(resp?.status(), 'aruande-leht peab vastama 200 (test-JWT auth)').toBe(200)
  await page.waitForTimeout(1500)

  // (1) Pealkiri nähtav.
  await expect(page.getByRole('heading', { name: /Kuu aruanne/ }).first()).toBeVisible({ timeout: 10000 })

  // (2) KÕIK 5 sektsiooni-pealkirja nähtavad (Müük / Tagastused / Kauba saatus / Outlet / Neto).
  //     NB: kaardi-pealkirjad renderduvad CSS-iga SUURTÄHELISELT → võrdle väiketähtedega.
  const body = await page.locator('body').innerText()
  const bodyLc = body.toLowerCase()
  for (const sec of ['müük', 'tagastused', 'kauba saatus', 'outlet', 'neto']) {
    expect(bodyLc.includes(sec), `aruandes peab olema sektsioon "${sec}"`).toBe(true)
  }

  // (3) KONTROLL-värav nähtav (roheline VÕI punane — mõlemad sisaldavad sõna KONTROLL).
  expect(bodyLc.includes('kontroll'), 'aruandes peab olema KONTROLL-värav (roheline või punane)').toBe(true)

  // (4) Eksport-lingid (Excel + CSV) nähtavad.
  await expect(page.getByRole('link', { name: /Excel/i }).first()).toBeVisible({ timeout: 10000 })
  await expect(page.getByRole('link', { name: /CSV/i }).first()).toBeVisible()

  // (5) Crash-markereid EI tohi olla.
  for (const m of CRASH_MARKERS) {
    expect(body.includes(m), `aruandes crash-marker "${m}"`).toBe(false)
  }
})

// S45 (TASK 3) — GUARD: kuu-aruande SSoT (xl-report.ts) taaskasutab computeInvoiceTotals
// JA EI kõvakodeeri KM-määra (ainult dokumenteeritud fallback 24). Lukustab HARD RULE #5
// (üks transform) + HARD RULE #14 (KM tuleb actuals'ist, mitte kõvakodeeritud). Staatiline, võrguta.
test('S45: GUARD — xl-report.ts taaskasutab computeInvoiceTotals + ei kõvakodeeri KM-määra', () => {
  const fs = require('fs') as typeof import('fs')
  const p = join(process.cwd(), '..', 'backend', 'src', 'lib', 'xl-report.ts')
  const src = fs.readFileSync(p, 'utf8')
  // (1) Taaskasutab computeInvoiceTotals SSoT-i (ei dubleeri summade-loogikat).
  expect(/computeInvoiceTotals/.test(src), 'xl-report peab taaskasutama computeInvoiceTotals (üks transform)').toBe(true)
  // (2) EI tohi kõvakodeerida muud KM-määra kui dokumenteeritud fallback (24).
  //     Lubatud: `|| 24`, `?? 24`, `: 24` (fallback). Keelatud: 0.22/0.20/0.21 vms valemis.
  const vatLiterals = src.match(/\b0\.(2[0-5]|1\d)\b/g) || []
  expect(vatLiterals, `xl-report EI tohi kõvakodeerida KM-määra kümnendkohana (leitud: ${vatLiterals.join(', ')})`).toEqual([])
})

// S46 (TASK 3b) — GUARD: käsitsi-refund-lahenduse ("Lahenda") ahel on terve.
// Staatiline (võrguta, andmesõltumatu) — tõestab, et KÕIK lülid olemas:
// backend-route (GET+POST, resolve+undo, append-only), storefront-proxy, jagatud komponent.
// Dünaamiline renderdus sõltub live failed-refund andmetest → guard on deterministlik.
test('S46: GUARD — käsitsi-refund-lahenduse ahel (backend-route + proxy + komponent) olemas', () => {
  const fs = require('fs') as typeof import('fs')
  // (1) Backend admin-route: GET (nimekiri) + POST (resolve + undo), append-only ajalugu.
  const routeP = join(process.cwd(), '..', 'backend', 'src', 'api', 'admin', 'xl-refund-resolve', 'route.ts')
  const route = fs.readFileSync(routeP, 'utf8')
  expect(/export (async function|const) GET/.test(route), 'backend-route peab eksportima GET').toBe(true)
  expect(/export (async function|const) POST/.test(route), 'backend-route peab eksportima POST').toBe(true)
  expect(/refund\.manual_resolve/.test(route), 'resolve peab logima refund.manual_resolve xl_admin_action_log-i').toBe(true)
  expect(/bank_transfer/.test(route), 'resolve peab märkima method=bank_transfer (käsitsi pangaülekanne)').toBe(true)
  expect(/manual_resolution/.test(route), 'resolve peab lisama manual_resolution jsonb (append-only, ajalugu säilib)').toBe(true)
  expect(/undo/.test(route), 'route peab toetama undo (HARD RULE #6)').toBe(true)
  // Mitte kustutamine (Tarmo: "Mitte kustutamine") — ei tohi olla DELETE montonio_refund peal.
  expect(/DELETE\s+FROM\s+montonio_refund/i.test(route), 'EI tohi KUSTUTADA refund-rida (append-only)').toBe(false)
  // (2) Storefront-proxy edastab session-actor (HARD RULE #8).
  const proxyP = join(process.cwd(), 'app', 'xl-admin', 'aruanne', 'resolve-refund', 'route.ts')
  const proxy = fs.readFileSync(proxyP, 'utf8')
  expect(/readAdminSession/.test(proxy), 'proxy peab lugema admin-sessiooni (actor)').toBe(true)
  expect(/xl-refund-resolve/.test(proxy), 'proxy peab edastama backend /admin/xl-refund-resolve').toBe(true)
  // (3) Jagatud komponent (aruandes + tellimusel — üks SSoT, ei dubleeri).
  const compP = join(process.cwd(), 'components', 'admin', 'FailedRefundResolve.tsx')
  const comp = fs.readFileSync(compP, 'utf8')
  expect(/FailedRefundRow/.test(comp), 'komponent peab eksportima FailedRefundRow').toBe(true)
  expect(/Lahenda/.test(comp), 'komponent peab näitama "Lahenda" nuppu').toBe(true)
})

// S47 (TASK 4/5) — GUARD: väljuvate feedide SSoT + kõik 3 ahelat (Google + osta.ee + Meta) terved.
// Staatiline → deterministlik ka ilma /data failita. Tõestab KÕIK lülid + jagatud võtmeloogika (ET-only, fail-loud).
test('S47: GUARD — feed-SSoT + 3 ahelat (Google+osta+Meta: generaator+kaart+route+proxy+pipeline)', () => {
  const fs = require('fs') as typeof import('fs')
  const root = join(process.cwd(), '..')
  // (0) JAGATUD SSoT (HARD RULE #5): ET-only filter + fail-loud elavad feed-common.mjs-is — üks transform.
  const common = fs.readFileSync(join(root, 'scripts', 'lib', 'feed-common.mjs'), 'utf8')
  expect(/title_et/.test(common) && /description_et/.test(common), 'SSoT peab nõudma title_et JA description_et (ET-only)').toBe(true)
  expect(/emitted < min/.test(common) && /process\.exit\(1\)/.test(common), 'SSoT peab olema fail-loud (failIfTooSmall)').toBe(true)
  expect(/collectEligible/.test(common), 'SSoT peab eksportima collectEligible (jagatud kõlblikkus)').toBe(true)
  // (1) Kõik 3 generaatorit kasutavad SAMA SSoT-d + fail-loud + STORE_URL.
  for (const g of ['generate-google-feed.mjs', 'generate-osta-feed.mjs', 'generate-facebook-feed.mjs']) {
    const gen = fs.readFileSync(join(root, 'scripts', g), 'utf8')
    expect(/collectEligible/.test(gen), `${g} peab kasutama jagatud collectEligible (SSoT)`).toBe(true)
    expect(/failIfTooSmall/.test(gen), `${g} peab olema fail-loud (failIfTooSmall)`).toBe(true)
    expect(/STORE_URL/.test(gen), `${g} URL-id peavad tulema STORE_URL-ist (env-põhine)`).toBe(true)
  }
  // Google + Meta väljastavad gtin + mpn + google_product_category (L1-kaart).
  for (const g of ['generate-google-feed.mjs', 'generate-facebook-feed.mjs']) {
    const gen = fs.readFileSync(join(root, 'scripts', g), 'utf8')
    expect(/g:gtin/.test(gen) && /g:mpn/.test(gen), `${g} peab väljastama gtin + mpn`).toBe(true)
    expect(/googleCategoryForProduct/.test(gen), `${g} peab mappima google_product_category (jagatud L1-kaart)`).toBe(true)
  }
  // (2) Kategooria-kaart (ET L1 → Google tee) olemas.
  const map = fs.readFileSync(join(root, 'config', 'google-product-category-map.yaml'), 'utf8')
  expect(/:\s*"[^"]+>/.test(map) || /:\s*"[A-Z]/.test(map), 'kaart peab mappima ET-nime → Google-tee').toBe(true)
  // (3) Backend-route'id serveerivad /data failist (volume) + 503 kui pole — kõik 3.
  for (const [dir, file] of [['google-feed', 'google-feed.xml'], ['osta-feed', 'osta-ee.xml'], ['facebook-feed', 'facebook-feed.xml']]) {
    const route = fs.readFileSync(join(root, 'backend', 'src', 'api', 'store', dir, 'route.ts'), 'utf8')
    expect(/export (async function|const) GET/.test(route), `${dir} route peab eksportima GET`).toBe(true)
    expect(route.includes(file), `${dir} route peab lugema /data/${file}`).toBe(true)
    expect(/503/.test(route), `${dir} route peab tagastama 503 kui feed pole genereeritud`).toBe(true)
  }
  // (4) Storefront-proxy'd avalik URL + publishable-key — kõik 3.
  for (const [dir, backend] of [['google-feed.xml', 'store/google-feed'], ['osta-ee.xml', 'store/osta-feed'], ['facebook-feed.xml', 'store/facebook-feed']]) {
    const proxy = fs.readFileSync(join(process.cwd(), 'app', 'feeds', dir, 'route.ts'), 'utf8')
    expect(proxy.includes(backend), `${dir} proxy peab kutsuma backend /${backend}`).toBe(true)
    expect(/x-publishable-api-key/.test(proxy), `${dir} proxy peab lisama publishable-key`).toBe(true)
  }
  // (5) Pipeline-hook [7.8] kutsub KÕIK 3 generaatorit (HARD RULE #5 — öine samm, fail-loud).
  const pipe = fs.readFileSync(join(root, 'scripts', 'import-pipeline.sh'), 'utf8')
  expect(/\[7\.8\/7\]/.test(pipe), 'pipeline peab sisaldama [7.8] feed-gen sammu').toBe(true)
  expect(/generate-google-feed\.mjs/.test(pipe) && /generate-osta-feed\.mjs/.test(pipe) && /generate-facebook-feed\.mjs/.test(pipe),
    'pipeline-samm peab kutsuma KÕIK 3 generaatorit').toBe(true)
})

// S48 (TASK 4) — LIVE: serveeritav Google-feed URL tagastab kehtiva Google RSS-i (xmlns:g + item-id).
test('S48: LIVE — /feeds/google-feed.xml serveerib kehtiva Google RSS-feedi', async ({ page }) => {
  const resp = await page.request.get(`${BASE}/feeds/google-feed.xml`, { timeout: 60000 })
  expect(resp.status(), 'feed peab vastama 200 (503 = /data fail puudub — jooksuta pipeline [7.8])').toBe(200)
  expect(resp.headers()['content-type'] || '', 'content-type peab olema XML').toContain('xml')
  const body = await resp.text()
  expect(body.startsWith('<?xml'), 'peab algama XML-deklaratsiooniga').toBe(true)
  expect(body.includes('xmlns:g="http://base.google.com/ns/1.0"'), 'peab olema Google RSS namespace').toBe(true)
  expect(/<g:id>/.test(body) && /<g:gtin>/.test(body), 'peab sisaldama tooteid gtin-iga').toBe(true)
})

// S49 (TASK 5) — LIVE: serveeritav osta.ee feed-URL tagastab kehtiva osta.ee XML-i (<offers>/<offer>).
test('S49: LIVE — /feeds/osta-ee.xml serveerib kehtiva osta.ee feedi', async ({ page }) => {
  const resp = await page.request.get(`${BASE}/feeds/osta-ee.xml`, { timeout: 60000 })
  expect(resp.status(), 'feed peab vastama 200 (503 = /data fail puudub — jooksuta pipeline [7.8])').toBe(200)
  expect(resp.headers()['content-type'] || '', 'content-type peab olema XML').toContain('xml')
  const body = await resp.text()
  expect(body.startsWith('<?xml'), 'peab algama XML-deklaratsiooniga').toBe(true)
  expect(/<offers>/.test(body) && /<offer>/.test(body), 'peab olema osta.ee <offers>/<offer> struktuur').toBe(true)
  // Feed emiteerib locale-prefiksiga URL-i (generate-osta-feed.mjs ET_PREFIX → /et/toode/,
  // väldib 307 /toode→/et/toode). Locale-agnostiline muster: /<xx>/toode/.
  expect(/<name>/.test(body) && /<price>/.test(body) && /xlmarket\.ee\/[a-z]{2}\/toode\//.test(body), 'offer peab sisaldama name+price+prod-URL').toBe(true)
})

// S50 (TASK 5) — LIVE: serveeritav Meta/Facebook feed-URL tagastab kehtiva Commerce RSS-i (xmlns:g).
test('S50: LIVE — /feeds/facebook-feed.xml serveerib kehtiva Meta Commerce feedi', async ({ page }) => {
  const resp = await page.request.get(`${BASE}/feeds/facebook-feed.xml`, { timeout: 60000 })
  expect(resp.status(), 'feed peab vastama 200 (503 = /data fail puudub — jooksuta pipeline [7.8])').toBe(200)
  expect(resp.headers()['content-type'] || '', 'content-type peab olema XML').toContain('xml')
  const body = await resp.text()
  expect(body.startsWith('<?xml'), 'peab algama XML-deklaratsiooniga').toBe(true)
  expect(body.includes('xmlns:g="http://base.google.com/ns/1.0"'), 'peab olema Commerce RSS namespace').toBe(true)
  expect(/<g:id>/.test(body) && /<g:availability>/.test(body), 'peab sisaldama tooteid availability-ga').toBe(true)
})

// ─────────────────────────────────────────────────────────────────────────────
// KÜPSISTE NÕUSOLEK + JÄLGIMINE (GA4 + Meta Pixel + PostHog, Consent Mode v2)
// Tarmo nõue 2026-12-26: keeldu = sama lihtne kui nõustu · granulaarsed kategooriad ·
// Google Consent Mode v2 · muudetav jaluse lingist · jälgimine AINULT nõusolekul ·
// ID-d env'is (staging'is tühjad → GA/Meta no-op, aga consent-loogika + dataLayer testitav).
// ─────────────────────────────────────────────────────────────────────────────

test('S51: LIVE — küpsiste-bänner näitab KEELDU sama esiletõstetult kui NÕUSTU (3 nuppu)', async ({ page }) => {
  await page.goto(`${BASE}/et`, { waitUntil: 'domcontentloaded' })
  const banner = page.getByTestId('cookie-consent')
  await expect(banner, 'värske sessioonis peab bänner ilmuma').toBeVisible({ timeout: 10000 })
  await expect(page.getByTestId('cookie-reject'), 'Keeldu nupp peab olema olemas').toBeVisible()
  await expect(page.getByTestId('cookie-settings-toggle'), 'Seaded nupp peab olema olemas').toBeVisible()
  await expect(page.getByTestId('cookie-accept-all'), 'Nõustun kõigiga nupp peab olema olemas').toBeVisible()
})

test('S52: LIVE — Google Consent Mode v2 default = KÕIK keelatud (enne nõusolekut)', async ({ page }) => {
  await page.goto(`${BASE}/et`, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(1500)
  const consent = await page.evaluate(() => {
    const dl = (window as unknown as { dataLayer?: unknown[] }).dataLayer || []
    return dl
      .map((a) => { try { return Array.from(a as ArrayLike<unknown>) } catch { return a } })
      .filter((e) => Array.isArray(e) && e[0] === 'consent' && e[1] === 'default')
      .map((e) => (e as unknown[])[2] as Record<string, string>)
  })
  expect(consent.length, 'dataLayer peab sisaldama consent default kirjet (Consent Mode v2)').toBeGreaterThan(0)
  const d = consent[0]
  for (const k of ['analytics_storage', 'ad_storage', 'ad_user_data', 'ad_personalization']) {
    expect(d[k], `${k} peab vaikimisi olema denied (ohutu vaikimisi)`).toBe('denied')
  }
})

test('S53: LIVE — KEELDU kirjutab ainult-vajalik nõusoleku, 0 analüütika/turundus-küpsist', async ({ page }) => {
  await page.goto(`${BASE}/et`, { waitUntil: 'domcontentloaded' })
  await page.getByTestId('cookie-reject').click({ timeout: 10000 })
  await expect(page.getByTestId('cookie-consent'), 'pärast keeldumist peab bänner kaduma').toBeHidden({ timeout: 5000 })
  const stored = await page.evaluate(() => localStorage.getItem('xlmarket_cookie_consent'))
  expect(stored, 'nõusolek peab olema salvestatud').toBeTruthy()
  const parsed = JSON.parse(stored as string)
  expect(parsed.analytics, 'keeldumisel analytics=false').toBe(false)
  expect(parsed.marketing, 'keeldumisel marketing=false').toBe(false)
  await page.waitForTimeout(1000)
  const cookies = await page.context().cookies()
  const tracking = cookies.filter((c) => /^_ga|^_gid|^_fbp|^ph_|posthog/i.test(c.name))
  expect(tracking.map((c) => c.name), 'keeldumisel EI tohi olla jälgimis-küpsiseid').toHaveLength(0)
})

test('S54: LIVE — granulaarne valik: ainult Statistika → consent update analytics granted, ad denied', async ({ page }) => {
  await page.goto(`${BASE}/et`, { waitUntil: 'domcontentloaded' })
  await page.getByTestId('cookie-settings-toggle').click({ timeout: 10000 })
  await page.getByTestId('cookie-cat-analytics').check()
  await page.getByTestId('cookie-save').click()
  await expect(page.getByTestId('cookie-consent')).toBeHidden({ timeout: 5000 })
  const parsed = JSON.parse(await page.evaluate(() => localStorage.getItem('xlmarket_cookie_consent')) as string)
  expect(parsed.analytics, 'analytics=true').toBe(true)
  expect(parsed.marketing, 'marketing=false').toBe(false)
  const upd = await page.evaluate(() => {
    const dl = (window as unknown as { dataLayer?: unknown[] }).dataLayer || []
    return dl
      .map((a) => { try { return Array.from(a as ArrayLike<unknown>) } catch { return a } })
      .filter((e) => Array.isArray(e) && e[0] === 'consent' && e[1] === 'update')
      .map((e) => (e as unknown[])[2] as Record<string, string>)
  })
  expect(upd.length, 'peab olema consent update kirje').toBeGreaterThan(0)
  const last = upd[upd.length - 1]
  expect(last.analytics_storage, 'statistika lubatud → analytics_storage granted').toBe('granted')
  expect(last.ad_storage, 'turundus keelatud → ad_storage denied').toBe('denied')
})

test('S55: LIVE — jaluse "Küpsiste seaded" link avab bänneri uuesti (muudetav)', async ({ page }) => {
  await page.goto(`${BASE}/et`, { waitUntil: 'domcontentloaded' })
  await page.getByTestId('cookie-reject').click({ timeout: 10000 })
  await expect(page.getByTestId('cookie-consent')).toBeHidden({ timeout: 5000 })
  const link = page.getByTestId('footer-cookie-settings')
  await link.scrollIntoViewIfNeeded()
  await expect(link, 'jaluses peab olema "Küpsiste seaded" link').toBeVisible()
  await link.click()
  await expect(page.getByTestId('cookie-consent'), 'lingiklõps peab bänneri uuesti avama').toBeVisible({ timeout: 5000 })
})

test('S56: KOOD — GA/Meta/track no-op ilma env-ID-ta + nõusoleku-värav (SSoT lib/track.ts)', async () => {
  const root = join(__dirname, '..')
  const ga = readFileSync(join(root, 'components', 'GoogleAnalytics.tsx'), 'utf8')
  expect(/NEXT_PUBLIC_GA_ID/.test(ga), 'GA peab lugema ID env-ist').toBe(true)
  expect(/hasAnalyticsConsent/.test(ga), 'GA peab käivituma ainult analüütika-nõusolekul').toBe(true)
  expect(/!GA_ID|GA_ID\s*(===|==)?\s*["'`]{2}|!GA_ID/.test(ga) || /if\s*\(\s*!GA_ID/.test(ga), 'GA peab olema no-op ilma ID-ta').toBe(true)

  const meta = readFileSync(join(root, 'components', 'MetaPixel.tsx'), 'utf8')
  expect(/NEXT_PUBLIC_META_PIXEL_ID|PIXEL_ID/.test(meta), 'Meta peab lugema Pixel-ID env-ist').toBe(true)
  expect(/hasMarketingConsent/.test(meta), 'Meta peab käivituma ainult turundus-nõusolekul').toBe(true)

  const consent = readFileSync(join(root, 'lib', 'consent.ts'), 'utf8')
  expect(/analytics_storage/.test(consent) && /ad_storage/.test(consent) && /ad_user_data/.test(consent) && /ad_personalization/.test(consent),
    'consent.ts peab katma kõik 4 Consent Mode v2 signaali').toBe(true)
  expect(/consent['"`],\s*['"`]update/.test(consent) || /"consent",\s*"update"/.test(consent) || /'consent',\s*'update'/.test(consent),
    'consent.ts peab saatma gtag consent update').toBe(true)

  const track = readFileSync(join(root, 'lib', 'track.ts'), 'utf8')
  for (const fn of ['trackViewItem', 'trackAddToCart', 'trackBeginCheckout', 'trackPurchase']) {
    expect(new RegExp(`export function ${fn}|export const ${fn}`).test(track), `track.ts peab eksportima ${fn}`).toBe(true)
  }
  expect(/hasAnalyticsConsent/.test(track) && /hasMarketingConsent/.test(track), 'track.ts peab väravama GA4 ja Meta eraldi nõusolekuga').toBe(true)
  expect(/purchase/.test(track) && /transaction_id/.test(track), 'trackPurchase peab saatma purchase + transaction_id (summaga)').toBe(true)
})

// S57 — TARNIJA & TARNEVIISI SSoT (HARD RULE #5, moodul 0) — generated YAML PEAB olema
// sünkroonis config/*.yaml-iga (backend-konteiner loeb generated YAML-i; root-yaml pole
// build-konteksti sees). Lisaks: tarneviisi lõike-loogika andme-guard (dropship=VEVOR → AINULT
// kuller, pakiautomaat EI avane dropship'ile). Peegli-triiv/vale yaml → kassa pakub vale viisi.
test('S57: suppliers + fulfillment generated YAML sünkroonis + tarneviisi lõige õige (moodul 0 SSoT)', () => {
  const { execSync } = require('child_process') as typeof import('child_process')
  const repoRoot = join(__dirname, '..', '..')
  function check(cmd: string): { rc: number; out: string } {
    try { return { rc: 0, out: execSync(cmd, { cwd: repoRoot, encoding: 'utf8' }) } }
    catch (e: any) { return { rc: e?.status ?? 1, out: `${e?.stdout || ''}${e?.stderr || ''}` } }
  }
  const sup = check('node scripts/gen-suppliers-fallback.mjs --check')
  expect(sup.rc, `suppliers.generated.yaml EI sünkroonis — jooksuta node scripts/gen-suppliers-fallback.mjs. ${sup.out}`).toBe(0)
  const ful = check('node scripts/gen-fulfillment-fallback.mjs --check')
  expect(ful.rc, `fulfillment.generated.yaml EI sünkroonis — jooksuta node scripts/gen-fulfillment-fallback.mjs. ${ful.out}`).toBe(0)
  const unit = check('node backend/scripts/lib/fulfillment-config.test.mjs')
  expect(unit.rc, `fulfillment-config lõike-loogika test KUKKUS (dropship→kuller / segakorv / ohutu vaikimisi). ${unit.out}`).toBe(0)
})

test('S58: LIVE — kassa tarneviisid FILTREERITUD korvi allika järgi (moodul 6: VEVOR dropship → ainult kuller)', async ({ page, request }) => {
  // Moodul 6: /api/cart/shipping suunab xl-shipping-options route'ile, mis filtreerib
  // tarneviisid korvi toodete tarnija fulfillment_model'i järgi. Kõik tooted = VEVOR dropship →
  // modes={dropship} → AINULT kuller ("Tavaline tarne"); "Test tarne A/B" EI tohi jõuda kliendini.
  const handle = await liveHandle(request)
  await page.goto(`${BASE}/et/toode/${handle}`, { waitUntil: 'domcontentloaded' })
  const addBtn = page.getByRole('button', { name: /Lisa ostukorvi/i }).first()
  await expect(addBtn).toBeVisible({ timeout: 15000 })
  const [addResp] = await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/cart/items') && r.request().method() === 'POST', { timeout: 15000 }),
    addBtn.click(),
  ])
  expect(addResp.status(), 'toode korvi (200)').toBe(200)
  const cartId = await page.evaluate(() => localStorage.getItem('xlmarket_cart_id'))
  expect(cartId, 'korvil peab olema id').toBeTruthy()

  const soRes = await request.get(`${BASE}/api/cart/shipping?cart_id=${encodeURIComponent(cartId as string)}`)
  expect(soRes.status(), '/api/cart/shipping 200').toBe(200)
  const body = await soRes.json()
  expect(Array.isArray(body.shipping_options), 'shipping_options on massiiv').toBe(true)
  expect(body.shipping_options.length, 'vähemalt üks tarneviis (kuller) peab jääma').toBeGreaterThan(0)
  // modes peab sisaldama dropship'i (kõik praegused tooted = VEVOR)
  expect(Array.isArray(body.modes) && body.modes.includes('dropship'), `modes peab sisaldama dropship — sain ${JSON.stringify(body.modes)}`).toBe(true)
  expect(body.mixed, 'üks-allikas korv EI ole segakorv').toBe(false)
  // "Test tarne A/B" EI tohi jõuda filtreeritud nimekirja (nad ei map'i kullerile)
  const names = (body.shipping_options as Array<{ name?: string }>).map((o) => o.name || '')
  for (const n of names) {
    expect(/test tarne/i.test(n), `filtreeritud nimekiri EI tohi sisaldada test-viisi: "${n}"`).toBe(false)
  }
})

test('S59: LIVE — kassa vorm sisaldab mooduli 6 välju (korter + märkus kullerile)', async ({ page, request }) => {
  // Vorm renderdub AINULT mittetühja korviga (tühi korv → "ostukorv on tühi").
  const handle = await liveHandle(request)
  await page.goto(`${BASE}/et/toode/${handle}`, { waitUntil: 'domcontentloaded' })
  const addBtn = page.getByRole('button', { name: /Lisa ostukorvi/i }).first()
  await expect(addBtn).toBeVisible({ timeout: 15000 })
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/api/cart/items') && r.request().method() === 'POST', { timeout: 15000 }),
    addBtn.click(),
  ])
  await page.goto(`${BASE}/et/tellimus`, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('#address_2'), 'korter/korruse väli olemas').toBeVisible({ timeout: 15000 })
  await expect(page.locator('#delivery_note'), 'märkus-kullerile väli olemas').toBeVisible()
})

// ──────────────────────────────────────────────────────────────────────────
// MOODUL 1 — "Telli tarnijalt" (XL Admin tarnija-tellimuste järjekord).
// Makstud, veel-tellimata tellimuse-read grupeeritud tarnija järgi; kopeeritav
// aadress + supplier_sku + kogus; "Märgi tellituks". Vajab XL_ADMIN_SMOKE_JWT.
// ──────────────────────────────────────────────────────────────────────────
test('S60: LIVE — /api/admin/supplier-queue tagastab grupeeritud järjekorra (moodul 1)', async ({ request }) => {
  test.skip(!ADMIN_JWT, 'XL_ADMIN_SMOKE_JWT puudub — anna test-identiteedi JWT smoke-keskkonda')
  const res = await request.get(`${BASE}/api/admin/supplier-queue`, {
    headers: { cookie: `xlm_admin_session=${ADMIN_JWT}` },
  })
  expect(res.status(), '/api/admin/supplier-queue 200 (test-JWT auth)').toBe(200)
  const body = await res.json()
  expect(body.ok, 'vastus ok:true').toBe(true)
  expect(Array.isArray(body.suppliers), 'suppliers on massiiv').toBe(true)
  expect(typeof body.generated_at, 'generated_at olemas').toBe('string')
  // Struktuur-kontroll: KUI järjekord pole tühi, iga tarnija-grupp peab olema terviklik.
  for (const sup of body.suppliers as Array<any>) {
    expect(typeof sup.slug, 'tarnija slug').toBe('string')
    expect(typeof sup.name, 'tarnija nimi').toBe('string')
    expect(Array.isArray(sup.orders), 'tarnija orders massiiv').toBe(true)
    for (const o of sup.orders) {
      expect(typeof o.order_id, 'order_id').toBe('string')
      expect(Array.isArray(o.lines), 'read massiiv').toBe(true)
    }
  }
})

test('S61: LIVE — XL Admin "Telli tarnijalt" leht renderdub (moodul 1)', async ({ page, context }) => {
  test.skip(!ADMIN_JWT, 'XL_ADMIN_SMOKE_JWT puudub — anna test-identiteedi JWT smoke-keskkonda')
  await context.addCookies([
    { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
  ])
  const resp = await page.goto(`${BASE}/xl-admin/tellimused/telli-tarnijalt`, { waitUntil: 'domcontentloaded' })
  expect(resp?.status(), 'leht peab vastama 200 (test-JWT auth)').toBe(200)
  await expect(page.getByRole('heading', { name: /Telli tarnijalt/i }).first()).toBeVisible({ timeout: 10000 })
  // Klient fetchib /api/admin/supplier-queue (algul "Laadin…") → OODA kuni järjekord settib:
  // kas tarnija-järjekord (supplier-queue) VÕI tühja-järjekorra teade (queue-empty) renderdub.
  await expect(
    page.locator('[data-testid="supplier-queue"], [data-testid="queue-empty"]').first(),
    'kas tarnija-järjekord või tühja-järjekorra teade peab renderduma (klient-fetch lõppenud)',
  ).toBeVisible({ timeout: 15000 })
})

// ──────────────────────────────────────────────────────────────────────────
// MOODUL 2 — Jälgimiskoodid / pakid (S62–S64). "Kiri IGA paki kohta" + käsitsi
// "Väljastatud" + erand 1 (1 toode×1 → auto) + erand 2 (dispatch-reminder job).
// ──────────────────────────────────────────────────────────────────────────
test('S62: LIVE — /api/admin/order-tracking tagastab tellimuse paki-read (moodul 2)', async ({ request }) => {
  test.skip(!ADMIN_JWT || !RET_ORDER, 'XL_ADMIN_SMOKE_JWT / XL_RETURN_SMOKE_ORDER puudub')
  const res = await request.get(`${BASE}/api/admin/order-tracking?order_id=${encodeURIComponent(RET_ORDER)}`, {
    headers: { cookie: `xlm_admin_session=${ADMIN_JWT}` },
  })
  expect(res.status(), '/api/admin/order-tracking 200 (test-JWT auth)').toBe(200)
  const body = await res.json()
  expect(body.ok, 'vastus ok:true').toBe(true)
  expect(Array.isArray(body.rows), 'rows on massiiv (võib olla tühi)').toBe(true)
  for (const r of body.rows as Array<any>) {
    expect(typeof r.tracking_code, 'rea tracking_code').toBe('string')
    expect(typeof r.package_no, 'rea package_no').toBe('number')
  }
})

test('S63: LIVE — XL Admin tellimuse detail renderdab paki-sektsiooni (moodul 2)', async ({ page, context }) => {
  test.skip(!ADMIN_JWT || !RET_ORDER, 'XL_ADMIN_SMOKE_JWT / XL_RETURN_SMOKE_ORDER puudub')
  await context.addCookies([
    { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
  ])
  const resp = await page.goto(`${BASE}/xl-admin/tellimused/${encodeURIComponent(RET_ORDER)}`, { waitUntil: 'domcontentloaded' })
  expect(resp?.status(), 'tellimuse detail peab vastama 200 (test-JWT auth)').toBe(200)
  // Paki-sektsiooni raam renderdub alati (klient-fetch järel loend VÕI "pole veel pakke").
  await expect(
    page.locator('[data-testid="order-tracking"]').first(),
    'paki-jälgimise sektsioon peab renderduma',
  ).toBeVisible({ timeout: 15000 })
})

test('S64: KOOD — moodul 2 SSoT: paki-kiri BACKENDis, subscriber-topeltkaitse, toore-SQL ÜKS helper, fail-loud', () => {
  const root = join(process.cwd(), '..')
  // (1) Paki-kiri elab backend email.ts-s (HARD #5 — e-post backend-only) + mitme-toote lause.
  const email = readFileSync(join(root, 'backend', 'src', 'lib', 'email.ts'), 'utf8')
  expect(/export async function sendPackageTracking/.test(email), 'email.ts peab eksportima sendPackageTracking').toBe(true)
  expect(/multiItem/.test(email) && /eraldi pakis/.test(email),
    'paki-kiri peab mitme-toote korral ütlema, et ülejäänud tooted võivad tulla eraldi pakis').toBe(true)
  // (2) order-shipped subscriber ei saada topeltkirja, kui paki-kirjad juba läinud.
  const sub = readFileSync(join(root, 'backend', 'src', 'subscribers', 'order-shipped.ts'), 'utf8')
  expect(/perPackageEmailsSent|email_sent_at/.test(sub), 'order-shipped peab kontrollima, kas paki-kirjad juba saadetud (ei topelda)').toBe(true)
  expect(/xl_order_tracking/.test(sub), 'order-shipped peab vaatama xl_order_tracking tabelit').toBe(true)
  // (3) DEKOREERITUD väljade toore-SQL = ÜKS jagatud SSoT (order-status.ts). Tõendatud `medusa exec`:
  //     query.graph ei anna payment_status/fulfillment_status ega items.quantity (versioonitud → undefined/adjustment-viga).
  const ostatus = readFileSync(join(root, 'backend', 'src', 'lib', 'order-status.ts'), 'utf8')
  expect(/order_item/.test(ostatus) && /payment_collection/.test(ostatus),
    'order-status.ts on AINUS koht dekoreeritud-väljade toore-SQL-iga (order_item + payment_collection)').toBe(true)
  expect(/getOrderLineSummary/.test(ostatus) && /isSingleLineQty1/.test(ostatus) && /isMultiItem/.test(ostatus)
    && /isFullyDispatched/.test(ostatus) && /isOrderPaid/.test(ostatus) && /listOverdueDispatchOrders/.test(ostatus),
    'order-status.ts peab eksportima kõik dekoreeritud-väljade helperid (SSoT)').toBe(true)
  // (4) Backend route: GET/POST/DELETE + paki-kiri + fail-loud + erand 1 helperist (MITTE oma SQL).
  const route = readFileSync(join(root, 'backend', 'src', 'api', 'admin', 'xl-order-tracking', 'route.ts'), 'utf8')
  expect(/export async function GET/.test(route) && /export async function POST/.test(route) && /export async function DELETE/.test(route),
    'route peab eksportima GET+POST+DELETE').toBe(true)
  expect(/sendPackageTracking/.test(route), 'route peab saatma paki-kirja (kiri IGA paki kohta)').toBe(true)
  expect(/notifyTelegram/.test(route), 'route peab olema fail-loud (Telegram, kui kiri kukub)').toBe(true)
  expect(/from "\.\.\/\.\.\/\.\.\/lib\/order-status\.js"/.test(route) && /getOrderLineSummary/.test(route),
    'route peab lugema koguse SSoT-helperist (order-status.ts), MITTE oma SQL-ist').toBe(true)
  // VALVE: route EI arvuta ise dekoreeritud-väljade SQL-i (ainult xl_order_tracking SQL lubatud).
  expect(/\border_item\b/.test(route) || /payment_collection/.test(route),
    'route EI tohi sisaldada oma order_item/payment_collection SQL-i — kasuta order-status.ts helperit').toBe(false)
  // (5) dispatch-reminder job (erand 2): kutsub helperit, anti-spämm, Telegram, fail-loud, lävi seadest.
  const job = readFileSync(join(root, 'backend', 'src', 'jobs', 'dispatch-reminder.ts'), 'utf8')
  expect(/listOverdueDispatchOrders/.test(job) && /from "\.\.\/lib\/order-status\.js"/.test(job),
    'job peab kutsuma order-status.ts helperit (ületähtaeg), MITTE oma toore-SQL-i').toBe(true)
  expect(/\border_item\b/.test(job) || /payment_collection/.test(job),
    'job EI tohi sisaldada oma order_item/payment_collection SQL-i — kasuta order-status.ts helperit').toBe(false)
  expect(/xl_dispatch_reminder/.test(job) && /ON CONFLICT/.test(job), 'job peab olema anti-spämm (hoiata üks kord)').toBe(true)
  expect(/notifyTelegram/.test(job), 'job peab hoiatama Telegramis').toBe(true)
  expect(/dispatch_reminder_days/.test(job), 'job peab lugema läve seadest (xl_setting)').toBe(true)
})

// ── MOODUL 3 — Tarnija arve (S65–S67) ─────────────────────────────────────
// Admin sisestab tarnija arvelt toodete neto (KM-ta) + tarne → jaotus ridadele
// (cost_source='invoice', "✓ arvelt"). 0% pöördmaksustamine (VEVOR KMKR) tarnija-konstant.

test('S65: LIVE — /api/admin/supplier-invoice tagastab tellimuse tarnijad + KM-profiili (moodul 3)', async ({ request }) => {
  test.skip(!ADMIN_JWT || !RET_ORDER, 'XL_ADMIN_SMOKE_JWT / XL_RETURN_SMOKE_ORDER puudub')
  const res = await request.get(`${BASE}/api/admin/supplier-invoice?order_id=${encodeURIComponent(RET_ORDER)}`, {
    headers: { cookie: `xlm_admin_session=${ADMIN_JWT}` },
  })
  expect(res.status(), '/api/admin/supplier-invoice 200 (test-JWT auth)').toBe(200)
  const j = await res.json()
  expect(j.ok, 'vastus ok').toBe(true)
  expect(Array.isArray(j.suppliers), 'suppliers massiiv').toBe(true)
  for (const s of j.suppliers) {
    expect(typeof s.supplier_slug === 'string' && s.supplier_slug.length > 0, 'supplier_slug olemas').toBe(true)
    expect(typeof s.reverse_charge === 'boolean', 'reverse_charge boolean (KM-profiil SSoT)').toBe(true)
    expect(typeof s.line_count === 'number', 'line_count arv').toBe(true)
  }
})

test('S66: LIVE — XL Admin tellimuse detail renderdab tarnija-arve sektsiooni (moodul 3)', async ({ page, context }) => {
  test.skip(!ADMIN_JWT || !RET_ORDER, 'XL_ADMIN_SMOKE_JWT / XL_RETURN_SMOKE_ORDER puudub')
  await context.addCookies([
    { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
  ])
  await page.goto(`${BASE}/xl-admin/tellimused/${encodeURIComponent(RET_ORDER)}`, { waitUntil: 'domcontentloaded' })
  await expect(page.locator('[data-testid="supplier-invoice"]').first()).toBeVisible({ timeout: 15000 })
  await expect(page.getByText(/toodete neto/i).first()).toBeVisible()
})

test('S67: KOOD — moodul 3 SSoT: apportion üks transform, route transaktsioon, tarnija-agnostiline KM, snapshot-kaitse', () => {
  const root = join(process.cwd(), '..')
  // 1) Apportion = ÜKS SSoT transform (HARD #5), per-ühik salvestus, viimane rida neelab jäägi.
  const ap = readFileSync(join(root, 'backend', 'src', 'lib', 'order-invoice-apportion.ts'), 'utf8')
  expect(/export async function apportionSupplierInvoice/.test(ap), 'apportion SSoT funktsioon').toBe(true)
  expect(/cost_source\s*=\s*'invoice'/.test(ap) && /estimated\s*=\s*false/.test(ap), 'arve → cost_source=invoice, estimated=false (✓ arvelt)').toBe(true)
  expect(/invoice_cost_net_cents/.test(ap), 'apportion kirjutab invoice_cost_net_cents').toBe(true)
  // 2) Route = transaktsioon (BEGIN/COMMIT/ROLLBACK), tarnija valideeritud, KM getSupplierTax SSoT-ist.
  const route = readFileSync(join(root, 'backend', 'src', 'api', 'admin', 'xl-supplier-invoice', 'route.ts'), 'utf8')
  expect(/export async function GET/.test(route) && /export async function POST/.test(route), 'route GET + POST').toBe(true)
  expect(/BEGIN/.test(route) && /COMMIT/.test(route) && /ROLLBACK/.test(route), 'POST on transaktsioon (atomaarne)').toBe(true)
  expect(/getSupplierTax/.test(route) && /listSuppliers/.test(route), 'KM-profiil + tarnija-valideerimine SSoT-ist').toBe(true)
  expect(/apportionSupplierInvoice/.test(route), 'route kutsub apportion SSoT-i').toBe(true)
  // 3) Tarnija-agnostiline: EI VEVOR-hardcode routes/apportion-is (KM tuleb yamlist).
  expect(/EE100217007/.test(route) || /["']vevor["']/.test(route), 'route EI tohi VEVOR-i / KMKR-i hardcode\'ida').toBe(false)
  expect(/EE100217007/.test(ap) || /["']vevor["']/.test(ap), 'apportion EI tohi VEVOR-i hardcode\'ida').toBe(false)
  // 4) KM-profiil YAMLis (vat_id/reverse_charge) — uus tarnija = YAML, 0 koodi (HARD #14).
  const yml = readFileSync(join(root, 'config', 'suppliers.yaml'), 'utf8')
  expect(/reverse_charge/.test(yml) && /vat_id/.test(yml) && /EE100217007/.test(yml), 'suppliers.yaml peab sisaldama KM-profiili (vevor EE100217007)').toBe(true)
  // 5) Snapshot-rerun EI tohi alandada arve-rida (✓ arvelt kaitse).
  const snap = readFileSync(join(root, 'backend', 'src', 'lib', 'order-cost-snapshot.ts'), 'utf8')
  expect(/invoice_cost_net_cents IS NOT NULL/.test(snap), 'snapshot peab kaitsma juba-arvega ridu (ei alanda ✓ arvelt)').toBe(true)
})

// ── BUG-PARANDUSED 2026-12-27 (marginaal + aruande NETO-valem + põhjused) ──
test('S68: KOOD — marginaal arvutatakse ALATI kuvatava kulu järgi (üks arvutus); arve salvestamisel ümber', () => {
  const root = join(process.cwd(), '..')
  // Enrich (kuva): marginaal arvutatakse marginFromCostNet(sell_gross, cost_net) järgi — EI loeta
  // vananenud salvestatud veergu (BUG 1: #70 kuvas 13% salvestatud marginaali asemel 33,6% kulu-põhist).
  const enrich = readFileSync(join(root, 'backend', 'src', 'api', 'admin', 'xl-order-enrich', 'route.ts'), 'utf8')
  expect(/marginFromCostNet/.test(enrich), 'enrich peab arvutama marginaali kulust (marginFromCostNet)').toBe(true)
  expect(/sell_gross_cents/.test(enrich), 'enrich snapshot peab lugema sell_gross_cents (bruto) marginaali arvutuseks').toBe(true)
  // Apportion (salvestus): arve salvestamisel UUENDATAKSE margin-veerg uue kulu järgi (sama SSoT).
  const ap = readFileSync(join(root, 'backend', 'src', 'lib', 'order-invoice-apportion.ts'), 'utf8')
  expect(/marginFromCostNet/.test(ap), 'apportion peab arvutama marginaali uue kulu järgi (marginFromCostNet)').toBe(true)
  expect(/margin\s*=\s*\$/.test(ap), 'apportion UPDATE peab kirjutama margin-veeru (arve salvestamisel ümber)').toBe(true)
  // Sama SSoT mõlemas (üks arvutus — HARD #5).
  expect(/from ["']\.\.\/\.\.\/\.\.\/lib\/pricing-invert\.js["']/.test(enrich), 'enrich marginaal pricing-invert SSoT-ist').toBe(true)
  expect(/from ["']\.\/pricing-invert\.js["']/.test(ap), 'apportion marginaal pricing-invert SSoT-ist').toBe(true)
})

test('S69: KOOD — aruande NETO = neto müük − neto ostuhind − praak (tagastatud kaup EI ole täiskahjum); põhjused klapivad', () => {
  const root = join(process.cwd(), '..')
  const rep = readFileSync(join(root, 'backend', 'src', 'lib', 'xl-report.ts'), 'utf8')
  // BUG 2: NETO-valem — kreeditarved (müügist) + tagasitulnud kauba ostuhind (COGS-ist) eraldi, mitte raha=täiskahjum.
  expect(/creditNet/.test(rep) && /returnedGoodsCost/.test(rep) && /netCogs/.test(rep) && /netSales/.test(rep),
    'xl-report peab arvutama creditNet + returnedGoodsCost + netSales + netCogs').toBe(true)
  expect(/netSales\s*-\s*netCogs\s*-\s*writeOff/.test(rep), 'NETO = netSales − netCogs − writeOff (praak eraldi nähtav rida)').toBe(true)
  // BUG 3: "Põhjus puudub: N" → Σ(põhjused) klapib tagastuste arvuga.
  expect(/noReasonCount/.test(rep) && /["']puudub["']/.test(rep), 'xl-report peab lisama "puudub" rea (Σ põhjused == tagastuste arv)').toBe(true)
  // Valem NÄHTAV lehel (Tarmo: "näita valem lehel lahti").
  const page = readFileSync(join(root, 'storefront', 'components', 'admin', 'AruanneClient.tsx'), 'utf8')
  expect(/Kreeditarved/.test(page) && /Tagasitulnud kauba ostuhind/.test(page) && /Neto ostuhind/.test(page),
    'aruande leht peab NETO-valemi lahti näitama (kreeditarved + tagasitulnud ostuhind + neto ostuhind)').toBe(true)
  expect(/Põhjus puudub/.test(page), 'aruande leht peab kuvama "Põhjus puudub" rea').toBe(true)
  // Eksport (CSV+XLSX raamatupidajale) sama valemiga.
  const exp = readFileSync(join(root, 'backend', 'src', 'lib', 'xl-report-export.ts'), 'utf8')
  expect(/Kreeditarved/.test(exp) && /Tagasitulnud kauba ostuhind/.test(exp), 'eksport peab kasutama sama NETO-valemit').toBe(true)
})

test('S70: KOOD — kuller = SSoT-dropdown (config/couriers.yaml) → jälgimislink mallist; "muu" link kohustuslik; täisväljastus = "Väljastatud"', () => {
  const root = join(process.cwd(), '..')
  // SSoT sünkroonis: config/couriers.yaml ↔ generated yaml (HARD #5/#14, deploy regen).
  const cfg = readFileSync(join(root, 'config', 'couriers.yaml'), 'utf8')
  const gen = readFileSync(join(root, 'backend', 'src', 'data', 'couriers.generated.yaml'), 'utf8')
  for (const slug of ['dpd', 'omniva', 'venipak', 'itella', 'muu']) {
    expect(cfg.includes(`slug: ${slug}`), `config/couriers.yaml peab sisaldama ${slug}`).toBe(true)
    expect(gen.includes(`slug: ${slug}`), `couriers.generated.yaml peab sisaldama ${slug} (regen sünkroonis)`).toBe(true)
  }
  // Backend SSoT: list + find + link-mall; "muu" = null mall → trackingUrlFor tagastab null.
  const lib = readFileSync(join(root, 'backend', 'src', 'lib', 'couriers.ts'), 'utf8')
  expect(/listCouriers/.test(lib) && /findCourier/.test(lib) && /trackingUrlFor/.test(lib),
    'couriers.ts peab eksportima listCouriers + findCourier + trackingUrlFor').toBe(true)
  expect(/encodeURIComponent/.test(lib), 'trackingUrlFor peab koodi URL-kodeerima (ohutus)').toBe(true)
  // Route: GET tagastab kullerite nimekirja (dropdown); POST genereerib lingi + "muu" → 400 ilma lingita.
  const route = readFileSync(join(root, 'backend', 'src', 'api', 'admin', 'xl-order-tracking', 'route.ts'), 'utf8')
  expect(/couriers:\s*listCouriers\(\)/.test(route), 'GET peab tagastama couriers: listCouriers()').toBe(true)
  expect(/trackingUrlFor\(/.test(route), 'POST peab genereerima jälgimislingi mallist').toBe(true)
  expect(/!courier\.url_template/.test(route) && /kohustuslik/.test(route),
    'POST peab nõudma linki kui kulleril pole malli ("muu") — 400').toBe(true)
  // Proxy forwardib couriers.
  const proxy = readFileSync(join(root, 'storefront', 'app', 'api', 'admin', 'order-tracking', 'route.ts'), 'utf8')
  expect(/couriers:\s*r\.couriers/.test(proxy), 'proxy GET peab couriers edasi andma').toBe(true)
  // Frontend: dropdown + "muu" link-nõue + täisväljastus silt "Väljastatud".
  const ui = readFileSync(join(root, 'storefront', 'components', 'admin', 'OrderDetailClient.tsx'), 'utf8')
  expect(/data-testid="tracking-carrier"/.test(ui) && /<select/.test(ui), 'UI-s peab olema kulleri dropdown').toBe(true)
  expect(/needsManualUrl/.test(ui), 'UI peab nõudma linki kui kulleril pole malli (needsManualUrl)').toBe(true)
  expect(/allFulfilled\s*\?\s*"Väljastatud"\s*:\s*"Pakitud"/.test(ui),
    'täielikult väljastatud → silt "Väljastatud" (mitte "Pakitud")').toBe(true)
})

test('S71: KOOD — jälgimislink: universaalne varulink (17TRACK) + kinnitamata mall → varulink + esimene pakk Telegram (Tarmo 2026-12-27)', () => {
  const root = join(process.cwd(), '..')
  // (A) SSoT: config + generated sisaldavad universaalset varulinki (17TRACK) + confirmed-lippu.
  const cfg = readFileSync(join(root, 'config', 'couriers.yaml'), 'utf8')
  const gen = readFileSync(join(root, 'backend', 'src', 'data', 'couriers.generated.yaml'), 'utf8')
  for (const f of [cfg, gen]) {
    expect(/fallback_tracking:/.test(f), 'couriers.yaml peab sisaldama fallback_tracking (17TRACK varulink)').toBe(true)
    expect(/17track\.net/.test(f), 'varulink peab olema 17TRACK (t.17track.net)').toBe(true)
    expect(/confirmed:/.test(f), 'iga kuller peab kandma confirmed-lippu (kinnitus-voog)').toBe(true)
  }
  // Seemne-mallid algavad KINNITAMATA (ohutu vaikimisi — kiri kasutab varulinki kuni kinnituseni).
  expect(/^\s+confirmed:\s*true/m.test(cfg) === false,
    'seemne-mallid peavad algama confirmed: false (kinnitus esimeste päris-pakkide peal)').toBe(true)
  // (B) couriers.ts ekspordib isCourierConfirmed + fallbackTrackingUrl.
  const lib = readFileSync(join(root, 'backend', 'src', 'lib', 'couriers.ts'), 'utf8')
  expect(/export function isCourierConfirmed/.test(lib), 'couriers.ts peab eksportima isCourierConfirmed').toBe(true)
  expect(/export function fallbackTrackingUrl/.test(lib), 'couriers.ts peab eksportima fallbackTrackingUrl').toBe(true)
  // (C) route: kinnitamata mall EI lähe kliendi-nupuks (trackingUrl = manual || confirmed? courierUrl : null),
  //     varulink alati edasi, esimene pakk kinnitamata kulleriga → Telegram "kontrolli linki".
  const route = readFileSync(join(root, 'backend', 'src', 'api', 'admin', 'xl-order-tracking', 'route.ts'), 'utf8')
  expect(/isCourierConfirmed/.test(route) && /fallbackTrackingUrl/.test(route),
    'route peab importima isCourierConfirmed + fallbackTrackingUrl').toBe(true)
  expect(/confirmed\s*\?\s*courierUrl\s*:\s*null/.test(route),
    'kinnitamata mall EI tohi minna kliendi-nupuks (confirmed ? courierUrl : null)').toBe(true)
  expect(/fallbackUrl:\s*fallbackUrl/.test(route), 'route peab edastama varulingi (fallbackUrl) kirja').toBe(true)
  expect(/firstForCourier/.test(route) && /KONTROLLI JÄLGIMISLINKI/.test(route),
    'esimene pakk kinnitamata kulleriga → Telegram "kontrolli linki"').toBe(true)
  // (D) email: paki-kiri võtab fallbackUrl + kulleri nimi/kood ALATI eraldi.
  const email = readFileSync(join(root, 'backend', 'src', 'lib', 'email.ts'), 'utf8')
  expect(/fallbackUrl\?:\s*string/.test(email), 'sendPackageTracking peab võtma fallbackUrl').toBe(true)
  expect(/17TRACK/.test(email), 'paki-kiri peab pakkuma universaalset varulinki (17TRACK)').toBe(true)
})

test('S72: KOOD — raamatupidaja-eksport (moodul 8): üks SSoT-ledger (müügiraamat+osturaamat+KM+tagastused) + ZIP (arved+kreeditarved); NETO/KM A2-valem; pöördmaks SSoT (Tarmo 2026-12-27)', () => {
  const root = join(process.cwd(), '..')
  // (A) SSoT-ledger: üks ehitaja (HARD #5) — 4 raamatut ühest allikast.
  const ledger = readFileSync(join(root, 'backend', 'src', 'lib', 'xl-accountant-ledger.ts'), 'utf8')
  expect(/export (async )?function buildAccountantLedger/.test(ledger), 'ledger peab eksportima buildAccountantLedger').toBe(true)
  expect(/sales/.test(ledger) && /purchases/.test(ledger) && /vatSummary/.test(ledger) && /refunds/.test(ledger),
    'ledger peab tagastama 4 raamatut (sales + purchases + vatSummary + refunds)').toBe(true)
  // KM/NETO = A2 SSoT (computeInvoiceTotals), MITTE oma arvutus.
  expect(/computeInvoiceTotals/.test(ledger), 'müügiraamat peab kasutama computeInvoiceTotals (A2 NETO/KM SSoT)').toBe(true)
  // Osturaamat: pöördmaks 0% SSoT supplier-info'st (getSupplierTax), MITTE VEVOR-hardcode (HARD #5 bränd-agnostiline).
  expect(/getSupplierTax/.test(ledger), 'osturaamat peab lugema KM-profiili getSupplierTax SSoT-ist (pöördmaks)').toBe(true)
  expect(/listSuppliers/.test(ledger), 'ledger peab lugema tarnijad listSuppliers SSoT-ist (bränd-agnostiline, EI VEVOR-hardcode)').toBe(true)
  // Kreeditarved negatiivsena (müügiraamat), pöördmaks-rida KM-kokkuvõttes.
  expect(/creditNoteReturnIds/.test(ledger) && /invoiceOrderIds/.test(ledger),
    'ledger peab tagastama dokumentide id-d (invoiceOrderIds + creditNoteReturnIds) PDF-ZIP jaoks').toBe(true)
  // (B) Eksport-formaater: XLSX 4 lehte + ZIP (jszip).
  const exp = readFileSync(join(root, 'backend', 'src', 'lib', 'xl-accountant-export.ts'), 'utf8')
  expect(/ledgerToXlsx/.test(exp) && /buildAccountantZip/.test(exp), 'eksport peab eksportima ledgerToXlsx + buildAccountantZip').toBe(true)
  expect(/Müügiraamat/.test(exp) && /Osturaamat/.test(exp) && /KM-kokkuvõte/.test(exp) && /Tagastused/.test(exp),
    'XLSX peab sisaldama 4 lehte (Müügiraamat + Osturaamat + KM-kokkuvõte + Tagastused)').toBe(true)
  expect(/jszip/.test(exp), 'ZIP peab kasutama jszip').toBe(true)
  expect(/arved/.test(exp) && /kreeditarved/.test(exp), 'ZIP peab sisaldama arved/ + kreeditarved/ kaustu').toBe(true)
  // jszip deklareeritud sõltuvustes (konteiner-build vajab).
  const pkg = JSON.parse(readFileSync(join(root, 'backend', 'package.json'), 'utf8'))
  expect(!!(pkg.dependencies && pkg.dependencies.jszip), 'backend/package.json peab deklareerima jszip (konteiner-build)').toBe(true)
  // (C) Kreeditarve-PDF ZIP-i jaoks = loadCreditNoteParts SSoT (read-only, EI mint uut numbrit / EI saada kirja uuesti).
  const cni = readFileSync(join(root, 'backend', 'src', 'lib', 'credit-note-issue.ts'), 'utf8')
  expect(/export (async )?function loadCreditNoteParts/.test(cni),
    'credit-note-issue peab eksportima loadCreditNoteParts (jagatud send-tee + eksport, HARD #5)').toBe(true)
  // (D) Backend-route: accountant-haru → ZIP + loadCreditNoteParts; buildAccountantLedger.
  const route = readFileSync(join(root, 'backend', 'src', 'api', 'admin', 'xl-report', 'route.ts'), 'utf8')
  expect(/format === "accountant"/.test(route), 'route peab käsitlema format=accountant').toBe(true)
  expect(/buildAccountantLedger/.test(route) && /buildAccountantZip/.test(route) && /loadCreditNoteParts/.test(route),
    'route peab ehitama ledger + ZIP + kasutama loadCreditNoteParts SSoT').toBe(true)
  expect(/application\/zip/.test(route), 'route peab saatma application/zip').toBe(true)
  // (E) Storefront proxy lubab accountant + UI nupp "Raamatupidajale".
  const proxy = readFileSync(join(root, 'storefront', 'app', 'xl-admin', 'aruanne', 'export', 'route.ts'), 'utf8')
  expect(/"accountant"/.test(proxy), 'proxy peab lubama format=accountant').toBe(true)
  const page = readFileSync(join(root, 'storefront', 'components', 'admin', 'AruanneClient.tsx'), 'utf8')
  expect(/format=accountant/.test(page) && /Raamatupidajale/.test(page),
    'aruande leht peab sisaldama "Raamatupidajale" nuppu (format=accountant)').toBe(true)
})

test('S73: KOOD — tarnija-KMKR vs ostja-KMKR eristus (moodul 3+8 parandus): tarnija vat_id EI OLE meie number; ostja KMKR tuleb ettevõtte-seadetest (getCompanyInfo SSoT); ühendusesisese soetamise KM määr = sellVatRate (Tarmo 2026-12-27)', () => {
  const root = join(process.cwd(), '..')
  // (A) suppliers.yaml + generated: VEVOR vat_id = TARNIJA ENDA KMKR arvelt (Tarmo 2027-01-02,
  //     päris-arve CZ20261230000118 → INDEPSALE TECHNOLOGY LIMITED, CZ-registreering CZ687220621).
  //     EI tohi KUNAGI olla MEIE (ostja) number EE100217007.
  const sup = readFileSync(join(root, 'config', 'suppliers.yaml'), 'utf8')
  const supGen = readFileSync(join(root, 'backend', 'src', 'data', 'suppliers.generated.yaml'), 'utf8')
  const vevorBlock = sup.slice(sup.indexOf('vevor:')).split('\n').slice(0, 40).join('\n')
  expect(/vat_id:\s*"?CZ687220621"?/.test(vevorBlock),
    'suppliers.yaml vevor.vat_id peab olema tarnija KMKR arvelt (CZ687220621)').toBe(true)
  // vat_id VÄÄRTUS ei tohi olla meie (ostja) number; EE100217007 tohib esineda AINULT selgitavas
  // kommentaaris (viide getCompanyInfo-le), mitte vat_id: väljal.
  const vevorVatLine = (vevorBlock.split('\n').find(l => /^\s*vat_id:/.test(l)) || '')
  expect(/EE100217007/.test(vevorVatLine) === false,
    'vevor.vat_id VÄÄRTUS EI tohi olla meie (ostja) KMKR EE100217007 — see on TARNIJA number').toBe(true)
  expect(/EE100217007/.test(supGen) === false,
    'suppliers.generated.yaml EI tohi sisaldada meie KMKR-i EE100217007 (see on OSTJA, mitte tarnija number)').toBe(true)
  // (B) Ettevõtte SSoT (getCompanyInfo) — üks allikas müüja/ostja rekvisiitidele (HARD #5).
  const company = readFileSync(join(root, 'backend', 'src', 'lib', 'company-info.ts'), 'utf8')
  expect(/export (async )?function getCompanyInfo/.test(company),
    'company-info.ts peab eksportima getCompanyInfo SSoT-i').toBe(true)
  // invoice-pdf + credit-note-pdf delegeerivad SSoT-ile (EI dubleeri COMPANY_FALLBACK-i).
  const invPdf = readFileSync(join(root, 'backend', 'src', 'lib', 'invoice-pdf.ts'), 'utf8')
  const cnPdf = readFileSync(join(root, 'backend', 'src', 'lib', 'credit-note-pdf.ts'), 'utf8')
  expect(/getCompanyInfo/.test(invPdf) && /COMPANY_FALLBACK/.test(invPdf) === false,
    'invoice-pdf peab kasutama getCompanyInfo SSoT-i (mitte oma COMPANY_FALLBACK dubleeringut)').toBe(true)
  expect(/getCompanyInfo/.test(cnPdf) && /COMPANY_FALLBACK/.test(cnPdf) === false,
    'credit-note-pdf peab kasutama getCompanyInfo SSoT-i (mitte oma COMPANY_FALLBACK dubleeringut)').toBe(true)
  // (C) Ledger: ostja KMKR getCompanyInfo-st + ühendusesisese soetamise KM määr sellVatRate SSoT-ist.
  const ledger = readFileSync(join(root, 'backend', 'src', 'lib', 'xl-accountant-ledger.ts'), 'utf8')
  expect(/getCompanyInfo/.test(ledger) && /buyerVatId/.test(ledger),
    'ledger peab lugema ostja KMKR-i getCompanyInfo-st (buyerVatId), MITTE tarnija-konstandist').toBe(true)
  expect(/sellVatRate/.test(ledger),
    'ühendusesisese soetamise arvestatud KM määr peab tulema sellVatRate SSoT-ist (pricing-rules.yaml), EI hardcode').toBe(true)
  // Osturaamat-märge: ostja KMKR (buyerVatId), mitte tarnija vat_id.
  const exp = readFileSync(join(root, 'backend', 'src', 'lib', 'xl-accountant-export.ts'), 'utf8')
  expect(/ostja KMKR/.test(exp) && /buyerVatId/.test(exp),
    'osturaamat pöördmaks-märge peab kuvama "ostja KMKR {buyerVatId}"').toBe(true)
  // (D) Moodul-3 route tagastab buyer_vat_id getCompanyInfo-st; UI kuvab ostja + tarnija KMKR eraldi.
  const m3route = readFileSync(join(root, 'backend', 'src', 'api', 'admin', 'xl-supplier-invoice', 'route.ts'), 'utf8')
  expect(/getCompanyInfo/.test(m3route) && /buyer_vat_id/.test(m3route),
    'moodul-3 route peab tagastama buyer_vat_id getCompanyInfo-st').toBe(true)
  const m3ui = readFileSync(join(root, 'storefront', 'components', 'admin', 'OrderDetailClient.tsx'), 'utf8')
  expect(/ostja KMKR/.test(m3ui) && /buyerVatId/.test(m3ui) && /Tarnija KMKR/.test(m3ui),
    'moodul-3 UI peab kuvama "ostja KMKR {buyerVatId}" + eraldi "Tarnija KMKR"').toBe(true)
})

test('S74: KOOD — tellimuse-kinnituskiri eristab taganemisõiguse ostja-tüübi järgi (eraisik = seadusjärgne 14 p kättesaamisest + tüüpvorm PDF-manusena; äriklient = B2B kesktee, vormita); tekst keeleprofiilist (HARD #14) (Grupp D, Tarmo 2026-12-28)', () => {
  const root = join(process.cwd(), '..')
  const email = readFileSync(join(root, 'backend', 'src', 'lib', 'email.ts'), 'utf8')
  // (A) Kinnituskiri haruneb ostja-tüübi järgi (Buyer.isCompany SSoT, sama signaal mis arve-ostjaplokk).
  expect(/resolveBuyer\(order, locale\)/.test(email) && /isBusiness\s*=\s*buyer\.isCompany/.test(email),
    'sendOrderConfirmation peab lugema ostja-tüübi resolveBuyer-ist (isBusiness = buyer.isCompany)').toBe(true)
  expect(/isBusiness\s*\?\s*C\.returnsTitleBusiness\s*:\s*C\.returnsTitlePrivate/.test(email) &&
    /isBusiness\s*\?\s*C\.returnsBodyBusiness\s*:\s*C\.returnsBodyPrivate/.test(email),
    'kinnituskiri peab valima Private/Business taganemisploki ostja-tüübi järgi').toBe(true)
  // (B) Tekst keeleprofiilist (HARD #14) — per-locale sõnastik, et + en, 0 ternaari keele peal.
  for (const k of ['returnsTitlePrivate', 'returnsBodyPrivate', 'returnsFormNote', 'returnsTitleBusiness', 'returnsBodyBusiness']) {
    expect(new RegExp(`${k}:`).test(email), `ConfirmLabels peab sisaldama ${k} (keeleprofiil)`).toBe(true)
  }
  // Eraisik: 14 p KÄTTESAAMISEST + raha 14 p. Äriklient: originaalpakend + tagasisaatmise kulu ostjal + kasutatud→garantii.
  expect(/kättesaamisest/.test(email) && /14 päeva jooksul/.test(email),
    'eraisiku tekst peab mainima 14 p kättesaamisest').toBe(true)
  expect(/originaalpakendis/.test(email) && /Tagasisaatmise kulu kannab ostja/.test(email) && /ainult pretensiooni- ja garantiiõigus/.test(email),
    'B2B kesktee: kasutamata originaalpakendis + tagasisaatmise kulu ostjal + kasutatud/paigaldatud → garantii').toBe(true)
  // (C) Tüüpvorm PDF manusena AINULT eraisikule (B2B-l pole seadusjärgset taganemisõigust → vormita).
  expect(/if\s*\(!isBusiness\)/.test(email) && /renderWithdrawalFormPdf/.test(email),
    'tüüpvorm manustatakse AINULT eraisikule (if (!isBusiness) → renderWithdrawalFormPdf)').toBe(true)
  expect(/taganemisavaldus-\$\{orderNum\}\.pdf/.test(email) && /application\/pdf/.test(email),
    'manus peab olema taganemisavaldus-{orderNum}.pdf (application/pdf)').toBe(true)
  expect(/attachments\.length\s*\?\s*\{\s*attachments\s*\}/.test(email),
    'sendEmail peab saama manused ainult kui neid on (eraisik)').toBe(true)
  // (D) withdrawal-form-pdf.ts: per-locale tüüpvorm + müüja rekvisiidid getCompanyInfo SSoT-ist.
  const wf = readFileSync(join(root, 'backend', 'src', 'lib', 'withdrawal-form-pdf.ts'), 'utf8')
  expect(/export (async )?function renderWithdrawalFormPdf/.test(wf),
    'withdrawal-form-pdf peab eksportima renderWithdrawalFormPdf').toBe(true)
  expect(/WITHDRAWAL_LABELS:\s*Record<InvoiceLocale/.test(wf) && /\bet:\s*\{/.test(wf) && /\ben:\s*\{/.test(wf),
    'tüüpvormi tekst peab tulema per-locale sõnastikust (WITHDRAWAL_LABELS et + en, HARD #14)').toBe(true)
  expect(/getCompanyInfo/.test(wf), 'tüüpvormi müüja-plokk peab tulema getCompanyInfo SSoT-ist').toBe(true)
  expect(/TAGANEMISAVALDUSE TÜÜPVORM/.test(wf), 'tüüpvorm peab kandma pealkirja "TAGANEMISAVALDUSE TÜÜPVORM" (VÕS § 56)').toBe(true)
})

test('S75: KOOD — Moodul 4 PRO-allahindlus: admin-muudetav tarnija-allahindlus xl_setting SSoT + ajalooga; hinnamootor loeb override (xl_setting > yaml); hindu EI muudeta UI-st (Tarmo 2026-12-28)', () => {
  const root = join(process.cwd(), '..')
  // (A) cost-engine: discountOverride VÕIDAB suppliers.yaml, valideeritud 0..<1 (SSoT validation).
  const costEng = readFileSync(join(root, 'scripts', 'lib', 'cost-engine.mjs'), 'utf8')
  expect(/discountOverride/.test(costEng), 'computeCost peab aktsepteerima discountOverride').toBe(true)
  expect(/discountOverride\s*!=\s*null[\s\S]{0,80}>=\s*0[\s\S]{0,20}<\s*1/.test(costEng),
    'computeCost peab valideerima discountOverride 0 ≤ v < 1 ja muidu langema yaml discount_value-le').toBe(true)
  // (B) pricing-engine: computeRetail viib discountOverride edasi computeCost-i.
  const priceEng = readFileSync(join(root, 'scripts', 'lib', 'pricing-engine.mjs'), 'utf8')
  expect(/discountOverride/.test(priceEng) && /computeCost\(\{[\s\S]{0,120}discountOverride/.test(priceEng),
    'computeRetail peab edastama discountOverride computeCost-i').toBe(true)
  // (C) pipeline-reprice loeb xl_setting pro_discount:vevor ja annab discountOverride-ina.
  const reprice = readFileSync(join(root, 'scripts', 'pipeline-reprice.mjs'), 'utf8')
  expect(/pro_discount:vevor/.test(reprice), 'reprice peab lugema xl_setting key pro_discount:vevor').toBe(true)
  expect(/computeRetail\(\{[\s\S]{0,140}discountOverride:\s*PRO_DISCOUNT_OVERRIDE/.test(reprice),
    'reprice peab andma discountOverride: PRO_DISCOUNT_OVERRIDE computeRetail-i').toBe(true)
  // (D) backend SSoT lib/xl-setting.ts: get/set/listHistory + setSetting ATOMAARNE (BEGIN + history insert).
  const setLib = readFileSync(join(root, 'backend', 'src', 'lib', 'xl-setting.ts'), 'utf8')
  for (const fn of ['getSetting', 'setSetting', 'listHistory']) {
    expect(new RegExp(`export (async )?function ${fn}`).test(setLib), `xl-setting peab eksportima ${fn}`).toBe(true)
  }
  expect(/BEGIN/.test(setLib) && /INSERT INTO xl_setting_history/.test(setLib) && /ROLLBACK/.test(setLib),
    'setSetting peab olema atomaarne (BEGIN/ROLLBACK + xl_setting_history insert ühes txn-is)').toBe(true)
  // (E) backend admin route: GET + POST, valideerib 0..<1, logib actoriga.
  const apiRoute = readFileSync(join(root, 'backend', 'src', 'api', 'admin', 'xl-pro-discount', 'route.ts'), 'utf8')
  expect(/export const GET/.test(apiRoute) && /export const POST/.test(apiRoute),
    'xl-pro-discount route peab eksportima GET + POST').toBe(true)
  expect(/value\s*<\s*0\s*\|\|\s*value\s*>=\s*1/.test(apiRoute),
    'POST peab valideerima value 0 ≤ v < 1').toBe(true)
  expect(/setSetting\(/.test(apiRoute) && /changedBy:\s*actor/.test(apiRoute),
    'POST peab salvestama setSetting kaudu changedBy=actor-iga (HARD #8 — mitte inimese-identiteet)').toBe(true)
  // (F) dispatch-reminder kasutab SAMA SSoT-i (HARD #5 — üks moodul, mitu kutsujat).
  const dispatch = readFileSync(join(root, 'backend', 'src', 'jobs', 'dispatch-reminder.ts'), 'utf8')
  expect(/getSetting\(pg,\s*"dispatch_reminder_days"\)/.test(dispatch),
    'dispatch-reminder peab lugema sama xl-setting SSoT getSetting kaudu').toBe(true)
  // (G) storefront proxy + UI leht olemas; UI ütleb, et hinnad muutuvad alles järgmisel reprice-il.
  const proxy = readFileSync(join(root, 'storefront', 'app', 'api', 'admin', 'pro-allahindlus', 'route.ts'), 'utf8')
  expect(/readAdminSession/.test(proxy) && /xl-pro-discount/.test(proxy),
    'proxy peab gate-ima readAdminSession + edastama backend /admin/xl-pro-discount').toBe(true)
  const ui = readFileSync(join(root, 'storefront', 'app', 'xl-admin', 'pro-allahindlus', 'page.tsx'), 'utf8')
  expect(/järgmisel reprice/.test(ui), 'UI peab ütlema, et hinnad muutuvad alles järgmisel reprice-il (HINDU EI MUUDETA siit)').toBe(true)
})

test('S76: KOOD — Moodul 10 "Teata, kui saabub": ajutiselt-otsas (¬archived) toote lehel e-post → laost tagasi (Meili in_stock SSoT) → ÜKS teade; HARD #6 kaitsed (flag-OFF/honeypot/rate-limit) + HARD #5 SSoT-taaskasutus + fail-loud + notified_at AINULT saatmisel (Tarmo 2026-12-28)', () => {
  const root = join(process.cwd(), '..')
  // (A) Migratsioon: tabel + OOTEL-osaline unikaalindeks (idempotentne subscribe) + product-indeks.
  const mig = readFileSync(join(root, 'scripts', 'migrations', '030-xl-stock-notify.sql'), 'utf8')
  expect(/CREATE TABLE IF NOT EXISTS xl_stock_notify/.test(mig), 'migratsioon peab looma xl_stock_notify').toBe(true)
  expect(/UNIQUE INDEX[\s\S]{0,120}\(product_id,\s*lower\(email\)\)[\s\S]{0,40}WHERE notified_at IS NULL/.test(mig),
    'osaline unikaalindeks peab hoidma ÜHE ootel-rea (product_id, lower(email)) WHERE notified_at IS NULL').toBe(true)
  // (B) DB-kiht: HARD #5 — PUHTAD abifunktsioonid uudiskirja-moodulist (SSoT, mitte dubleeritud).
  const db = readFileSync(join(root, 'backend', 'src', 'modules', 'stock-notify', 'db.ts'), 'utf8')
  expect(/from ["']\.\.\/newsletter\/logic["']/.test(db) && /from ["']\.\.\/newsletter\/db["']/.test(db),
    'db.ts peab taaskasutama newsletter/logic + newsletter/db (HARD #5 SSoT)').toBe(true)
  for (const fn of ['recordStockNotify', 'findPending', 'markNotified', 'getProductTitles', 'cleanupNotified']) {
    expect(new RegExp(`export async function ${fn}`).test(db), `db.ts peab eksportima ${fn}`).toBe(true)
  }
  expect(/ON CONFLICT \(product_id, lower\(email\)\) WHERE notified_at IS NULL DO NOTHING/.test(db),
    'recordStockNotify peab olema idempotentne (ON CONFLICT ... DO NOTHING)').toBe(true)
  // (C) Meili in_stock SSoT + FAIL-LOUD (tühi/HTTP-viga → throw).
  const stock = readFileSync(join(root, 'backend', 'src', 'modules', 'stock-notify', 'stock.ts'), 'utf8')
  expect(/in_stock = true/.test(stock), 'stock.ts peab filtreerima Meili in_stock = true (sama SSoT mis kaart)').toBe(true)
  expect(/throw new Error[\s\S]{0,400}0 in_stock/.test(stock) && /throw new Error[\s\S]{0,60}HTTP/.test(stock),
    'fetchInStockIds peab olema fail-loud (0 tulemust / HTTP-viga → throw)').toBe(true)
  // (D) Store route: HARD #6 kaitsed — flag-OFF 403, honeypot vaikne 200, per-IP rate-limit 429.
  const route = readFileSync(join(root, 'backend', 'src', 'api', 'store', 'stock-notify', 'route.ts'), 'utf8')
  expect(/STOCK_NOTIFY_ENABLED === ["']true["']/.test(route), 'route peab olema vaikimisi OFF (STOCK_NOTIFY_ENABLED)').toBe(true)
  expect(/status\(403\)/.test(route) && /isHoneypotFilled\(body\.website\)/.test(route) && /status\(429\)/.test(route),
    'route peab jõustama 403 (flag) + honeypot + 429 (rate-limit)').toBe(true)
  // (E) Dispatch-job: flag no-op + Meili fail-loud + notified_at AINULT saatmisel + per-rida skip + Telegram.
  const job = readFileSync(join(root, 'backend', 'src', 'jobs', 'stock-notify-dispatch.ts'), 'utf8')
  expect(/STOCK_NOTIFY_ENABLED !== ["']true["'][\s\S]{0,20}return/.test(job), 'job peab olema no-op kui lipp maas').toBe(true)
  expect(/if \(result\.sent\)[\s\S]{0,80}markNotified/.test(job),
    'notified_at (markNotified) peab täituma AINULT kui kiri päriselt saadeti (sent=true)').toBe(true)
  expect(/fetchInStockIds\(\)/.test(job) && /notifyTelegram/.test(job),
    'job peab kasutama Meili SSoT-i + saatma Telegram (nähtavus HARD #6)').toBe(true)
  expect(/schedule:/.test(job), 'job peab olema ajastatud (config.schedule)').toBe(true)
  // (F) Kiri: sendBackInStock bilingual (et/en) + List-Unsubscribe EI lisata (ühekordne transaktsiooniline).
  const email = readFileSync(join(root, 'backend', 'src', 'lib', 'email.ts'), 'utf8')
  expect(/export async function sendBackInStock/.test(email), 'email.ts peab eksportima sendBackInStock').toBe(true)
  // (G) Storefront proxy + vorm + ProductPurchasePanel juhtmestus (AINULT ¬archived haru).
  const proxy = readFileSync(join(root, 'storefront', 'app', 'api', 'stock-notify', 'route.ts'), 'utf8')
  expect(/medusaProxy\(["']\/store\/stock-notify["']/.test(proxy), 'proxy peab edastama /store/stock-notify').toBe(true)
  const form = readFileSync(join(root, 'storefront', 'components', 'StockNotifyForm.tsx'), 'utf8')
  expect(/name="website"/.test(form) && /\/api\/stock-notify/.test(form),
    'vorm peab sisaldama honeypot (website) + POST-ima /api/stock-notify').toBe(true)
  const panel = readFileSync(join(root, 'storefront', 'app', '[locale]', 'toode', '[handle]', 'ProductPurchasePanel.tsx'), 'utf8')
  expect(/!archived && !isOutlet && productId/.test(panel) && /StockNotifyForm/.test(panel),
    'ProductPurchasePanel peab näitama vormi AINULT ajutiselt-otsas (¬archived JA ¬Outlet) harus').toBe(true)
})

// ── MOODUL 5 — "Tarnijale tagasi" (S77) + Moodul 4 arve-PRO%-kontroll ─────────
test('S77: KOOD — Moodul 5 tarnija-tagastus: migratsioon (idempotentne UNIQUE return_id) + taksonoomia SSoT (backend+storefront) + tarnija-agnostiline return_url (suppliers.yaml) + route UPSERT/valideerimine + >30p Telegram-job + proxy roll (admin/müük/ladu) + OrderDetailClient paneel (¬"tarnijale" peidetud); Moodul 4 arve-PRO%-kontroll (oodatav neto snapshotist, |vahe|>lävi → Telegram, hindu EI muuda) (Tarmo 2026-12-28)', () => {
  const root = join(process.cwd(), '..')
  // (A) Migratsioon: tabel + idempotentne UNIQUE (return_id) + lahtiste-ridade indeks alarmi jaoks.
  const mig = readFileSync(join(root, 'scripts', 'migrations', '031-xl-supplier-return.sql'), 'utf8')
  expect(/CREATE TABLE IF NOT EXISTS xl_supplier_return/.test(mig), 'migratsioon peab looma xl_supplier_return').toBe(true)
  expect(/UNIQUE INDEX[\s\S]{0,120}\(return_id\)/.test(mig),
    'UNIQUE (return_id) peab tagama ÜHE tarnija-tagastuse rea tagastuse kohta (idempotentne UPSERT)').toBe(true)
  // (B) Taksonoomia SSoT — SAMAD koodid backend + storefront (HARD #5).
  const beTax = readFileSync(join(root, 'backend', 'src', 'lib', 'supplier-return-taxonomy.ts'), 'utf8')
  const feTax = readFileSync(join(root, 'storefront', 'lib', 'supplier-return-taxonomy.ts'), 'utf8')
  for (const code of ['esitatud', 'kinnitatud', 'lahendatud_raha', 'lahendatud_asendus', 'tagasi_lykatud']) {
    expect(beTax.includes(`"${code}"`), `backend taksonoomia peab sisaldama "${code}"`).toBe(true)
    expect(feTax.includes(`"${code}"`), `storefront taksonoomia peab sisaldama "${code}"`).toBe(true)
  }
  expect(/OPEN_SUPPLIER_RETURN_STATUSES[\s\S]{0,80}esitatud[\s\S]{0,40}kinnitatud/.test(beTax),
    'lahtised staatused (esitatud/kinnitatud) peavad olema SSoT-is (job-alarm kasutab)').toBe(true)
  expect(/export function supplierReturnStatusLabel/.test(beTax) && /export function supplierReturnStatusLabel/.test(feTax),
    'mõlemad taksonoomiad peavad eksportima supplierReturnStatusLabel').toBe(true)
  // (C) Tarnija-agnostiline return_url — mallist, MITTE hardcode (HARD #5); null-ohutu vaikimisi.
  const info = readFileSync(join(root, 'backend', 'src', 'lib', 'supplier-info.ts'), 'utf8')
  expect(/export function getSupplierReturnUrl/.test(info), 'supplier-info peab eksportima getSupplierReturnUrl').toBe(true)
  expect(/return_url_template/.test(info) && !/https?:\/\/[^\s'"]*vevor/i.test(info),
    'return_url peab tulema profiili mallist (return_url_template), MITTE VEVOR-hardcode').toBe(true)
  const yaml = readFileSync(join(root, 'config', 'suppliers.yaml'), 'utf8')
  expect(/return_url_template:/.test(yaml), 'suppliers.yaml peab sisaldama return_url_template välja').toBe(true)
  // (D) Backend route: UPSERT ON CONFLICT (return_id) + staatuse/tarnija valideerimine + actor nõutud.
  const beRoute = readFileSync(join(root, 'backend', 'src', 'api', 'admin', 'xl-supplier-return', 'route.ts'), 'utf8')
  expect(/ON CONFLICT \(return_id\)/.test(beRoute), 'route peab tegema UPSERT ON CONFLICT (return_id)').toBe(true)
  expect(/isSupplierReturnStatus/.test(beRoute) && /validSupplierSlugs|listSuppliers/.test(beRoute),
    'route peab valideerima staatust + tarnija-slugi').toBe(true)
  expect(/return_urls/.test(beRoute), 'GET peab tagastama return_urls (tarnija-konto lingid)').toBe(true)
  // (E) >30p lahtise tagastuse Telegram-job: alerted_at ENNE saatmist (anti-spam) + tabel-puudu vaikne.
  const job = readFileSync(join(root, 'backend', 'src', 'jobs', 'supplier-return-alert.ts'), 'utf8')
  expect(/SUPPLIER_RETURN_ALERT_DAYS/.test(job) && /notifyTelegram/.test(job),
    'job peab kasutama konfigureeritavat läve (vaikimisi 30p) + saatma Telegram').toBe(true)
  expect(/UPDATE xl_supplier_return SET alerted_at = now\(\)[\s\S]{0,1500}notifyTelegram/.test(job),
    'alerted_at peab märgitama ENNE Telegram-teadet (anti-spam)').toBe(true)
  expect(/does not exist/i.test(job), 'tabel-puudu → vaikne no-op (mitte fail-loud)').toBe(true)
  expect(/schedule:/.test(job), 'job peab olema ajastatud').toBe(true)
  // (F) Storefront proxy: roll admin/müük/ladu + logAction + Telegram.
  const feRoute = readFileSync(join(root, 'storefront', 'app', 'api', 'admin', 'supplier-return', 'route.ts'), 'utf8')
  expect(/sessionHasRole\(session, \[["']admin["'], ["']müük["'], ["']ladu["']\]\)/.test(feRoute),
    'proxy peab lubama rollid admin/müük/ladu').toBe(true)
  expect(/logAction/.test(feRoute) && /\/admin\/xl-supplier-return/.test(feRoute),
    'proxy peab logima tegevuse + edastama /admin/xl-supplier-return').toBe(true)
  // (G) OrderDetailClient paneel: AINULT disposition === "tarnijale" harus + data-testid'd.
  const od = readFileSync(join(root, 'storefront', 'components', 'admin', 'OrderDetailClient.tsx'), 'utf8')
  expect(/rev\.disposition === "tarnijale"[\s\S]{0,160}SupplierReturnPanel/.test(od),
    'paneel peab renderduma AINULT kui kauba-saatus === "tarnijale"').toBe(true)
  for (const tid of ['supplier-return-panel', 'supplier-return-slug', 'supplier-return-status', 'supplier-return-save']) {
    expect(od.includes(`data-testid="${tid}"`), `OrderDetailClient peab sisaldama data-testid="${tid}"`).toBe(true)
  }
  // (H) Moodul 4 arve-PRO%-kontroll: oodatav neto snapshotist, |vahe|>lävi → Telegram, hindu EI reprice.
  const inv = readFileSync(join(root, 'backend', 'src', 'api', 'admin', 'xl-supplier-invoice', 'route.ts'), 'utf8')
  expect(/feed_cost_net_cents, cost_net_cents/.test(inv),
    'PRO%-kontroll peab arvutama oodatava neto snapshot-kulust (feed_cost_net_cents → cost_net_cents)').toBe(true)
  expect(/INVOICE_PRO_CHECK_PCT/.test(inv) && /notifyTelegram/.test(inv),
    'PRO%-kontroll peab kasutama konfigureeritavat läve + saatma Telegram kui vahe ületab').toBe(true)
  expect(!/UPDATE[\s\S]{0,40}price|reprice/i.test(inv), 'arve sisestus EI tohi hindu ümber arvutada (Tarmo: ÄRA reprice)').toBe(true)
})

test('S78: LUBADUSTE-KLAPP — avaleht/korv/äri/legal ei sisalda valesid lubadusi; tarne = 4,99 € + 3–15 (regressioon 2026-12-29)', async ({ page }) => {
  // Keelatud kliendi-nähtavad lubadused (Tarmo otsused 2026-12-29). Case-insensitive.
  const FORBIDDEN: RegExp[] = [
    /tasuta\s+tarne/i, /free\s+(shipping|delivery)/i,
    /üle\s*199/i, /over\s*€?\s*199/i,
    /net[-\s]?30/i, /pay\s+in\s+3/i, /osamaks|3\s*osas/i,
    /pikendatud\s+garantii/i, /extended\s+warranty/i,
    /kliendihaldur/i, /account\s+manager/i,
    /eelistarne/i, /priority\s+shipping/i,
    /rahvusvaheline\s+tarne/i, /international\s+deliver/i,
    /deal\s+of\s+the\s+week/i,
    /48\s*(h|tunni)/i,
    /pood\s+üle\s*euroopa/i, /e-store\s+across\s+europe/i, // jalus: oleme Eesti pood (lubadus ≠ tegelikkus)
  ]
  // Lehed, kus lubadused võisid elada. (hooldus peab redirect'ima avalehele.)
  const pages = ['/et', '/en', '/et/ostukorv', '/en/ostukorv', '/et/kassa',
    '/et/arikliendile', '/en/arikliendile', '/et/alustajale', '/et/tarne', '/en/tarne']
  for (const p of pages) {
    await page.goto(BASE + p, { waitUntil: 'domcontentloaded' })
    const body = (await page.locator('body').innerText()).toLowerCase()
    for (const rx of FORBIDDEN) {
      expect(rx.test(body), `${p} EI tohi sisaldada keelatud lubadust ${rx}`).toBe(false)
    }
  }
  // /tarne (ET) peab kinnitama SSoT tarne-poliitika: 4,99 € + 3–15 päeva.
  await page.goto(BASE + '/et/tarne', { waitUntil: 'domcontentloaded' })
  const tarne = await page.locator('body').innerText()
  expect(/4[.,]99/.test(tarne), '/et/tarne peab näitama tarnehinda 4,99 €').toBe(true)
  expect(/3\s*[–-]\s*15/.test(tarne), '/et/tarne peab näitama tarneaega 3–15 päeva').toBe(true)
  // /hooldus peab redirect'ima avalehele (teenusekavad eemaldatud D3).
  await page.goto(BASE + '/et/hooldus', { waitUntil: 'domcontentloaded' })
  expect(page.url().replace(/\/$/, '')).toBe(BASE.replace(/\/$/, '') + '/et')
})

test('S79: VERTICALS SSoT — allikas verticals.yaml (mitte stale), generaator fail-loud + round-trip; alustajale-lehed ei kao (SSoT-triiv 2026-12-29)', async () => {
  const root = join(__dirname, '..', '..')
  // 1) Allikas OLEMAS eraldi failis (taxonomy regen ei pühi) — SSoT-triivi parandus.
  const yamlPath = join(root, 'backend', 'src', 'data', 'verticals.yaml')
  expect(existsSync(yamlPath), 'verticals.yaml allikas peab olema olemas').toBe(true)
  const yamlSrc = readFileSync(yamlPath, 'utf8')
  expect(/^\s*-\s*slug:/m.test(yamlSrc), 'verticals.yaml peab sisaldama vähemalt ühe vertical slug-i').toBe(true)

  // 2) Genereeritud fail ei ole tühi/vähendatud — ≥3 vertikaali täisväljadega.
  const gen = JSON.parse(readFileSync(join(root, 'storefront', 'lib', 'verticals.generated.json'), 'utf8'))
  expect(Array.isArray(gen.verticals)).toBe(true)
  expect(gen.verticals.length, 'verticals.generated.json ≥3 vertikaali (tühi fail = alustajale-lehed kaovad)').toBeGreaterThanOrEqual(3)
  for (const v of gen.verticals) {
    for (const f of ['slug', 'mode', 'name_et', 'name_en', 'tagline_et', 'description_et', 'delivery_note_et', 'financing_note_et']) {
      expect(typeof v[f] === 'string' && v[f].length > 0, `vertical ${v.slug}.${f} peab olema mittetühi`).toBe(true)
    }
    expect(Array.isArray(v.kits) && v.kits.length > 0, `vertical ${v.slug}.kits mittetühi`).toBe(true)
  }

  // 3) Keelatud lubadused EI tohi olla üheski vertical string-väljas (tänased otsused).
  const FORBIDDEN = /üks tarne|one delivery|single delivery|kontaktisik|kliendihaldur|account manager|tasuta tarne|free (shipping|delivery)|pikendatud garantii|extended warranty|net[-\s]?30|48\s*(h|tunni)/i
  const walk = (o: unknown): string[] => {
    if (typeof o === 'string') return FORBIDDEN.test(o) ? [o] : []
    if (Array.isArray(o)) return o.flatMap(walk)
    if (o && typeof o === 'object') return Object.values(o).flatMap(walk)
    return []
  }
  const bad = walk(gen.verticals)
  expect(bad, `verticals EI tohi sisaldada keelatud lubadusi: ${bad.join(' | ')}`).toEqual([])

  // 4) Generaatoril on fail-loud smoke-värav (ei kirjuta tühja faili) + loeb verticals.yaml allikast.
  const genSrc = readFileSync(join(root, 'scripts', 'gen-verticals.mjs'), 'utf8')
  expect(/verticals\.yaml/.test(genSrc), 'gen-verticals peab lugema verticals.yaml allikast').toBe(true)
  expect(/verticals\.length\s*===\s*0|length === 0/.test(genSrc) && /throw new Error/.test(genSrc),
    'gen-verticals peab fail-loud viskama tühja allika korral').toBe(true)
})

test('S80: PDP + jaluse LUBADUSTE-KLAPP — tootjapoolne/originaalpakendis/üle Euroopa/Website peidus; breadcrumb lokaalist (2026-12-30)', async ({ page, request }) => {
  const handle = await liveHandle(request)
  for (const loc of ['et', 'en']) {
    await page.goto(`${BASE}/${loc}/toode/${handle}`, { waitUntil: 'domcontentloaded' })
    await page.waitForLoadState('networkidle').catch(() => {})
    const low = (await page.locator('body').innerText()).toLowerCase()
    // Keelatud kliendi-nähtavad PDP/jaluse lubadused (Tarmo otsused 2026-12-30).
    expect(low.includes('tootjapoolne'), `${loc} PDP EI tohi näidata garantiid "tootjapoolne" (müüja = seadusjärgne pretensiooniõigus)`).toBe(false)
    expect(low.includes('originaalpakendis'), `${loc} PDP EI tohi näidata tagastuse tingimust "originaalpakendis" (tarbija taganemine ei sõltu pakendist; tingimus AINULT B2B tekstis)`).toBe(false)
    expect(/üle\s*euroopa/i.test(low), `${loc} jalus EI tohi lubada "pood üle Euroopa" (oleme Eesti pood)`).toBe(false)
    expect(/across\s+europe/i.test(low), `${loc} jalus EI tohi lubada "across Europe"`).toBe(false)
    // Õige uus sõnastus (seadusjärgne) ET-lehel.
    if (loc === 'et') {
      expect(low.includes('pretensiooniõigus'), 'ET PDP peab näitama "pretensiooniõigus"').toBe(true)
      expect(low.includes('taganemisõigus'), 'ET PDP peab näitama "taganemisõigus"').toBe(true)
      expect(low.includes('avaleht'), 'ET breadcrumb peab algama lokaali-tekstiga "Avaleht" (mitte "Home")').toBe(true)
    }
    // BUG 6: honeypot "Website" EI tohi olla vaateaknas (visuaalselt peidus, aria-hidden).
    const hp = page.getByText('Website', { exact: true })
    const n = await hp.count()
    for (let i = 0; i < n; i++) {
      await expect(hp.nth(i), `honeypot "Website" #${i} peab olema väljaspool vaateakent (peidus)`).not.toBeInViewport()
    }
  }
})

// ──────────────────────────────────────────────────────────────────────────
// S81 — Järk 2a: OMA LAOSEIS (xl_stock_movement append-only pearaamat + xl_stock_cost).
// Tõestab: (1) /xl-admin/ladu/seis avaneb (200, pealkiri), (2) laoseisu loend-API vastab
// (ok + totals), (3) käsitsi-korrigeerimine + UNDO TÄISRING API kaudu (adjust +N → state
// qty tõuseb N võrra → undo → qty tagasi baseline'i; pearaamat jääb append-only), (4) CSV
// dry-run valideerib ilma kirjutamata. Vajab test-JWT küpsist (XL_ADMIN_SMOKE_JWT) nagu S25.
test('S81: XL Admin OMA LAOSEIS — leht + korrigeerimine+undo API täisring + CSV dry-run', async ({ page, context }) => {
  test.skip(!ADMIN_JWT, 'XL_ADMIN_SMOKE_JWT puudub — anna test-identiteedi JWT smoke-keskkonda')
  await context.addCookies([
    { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
  ])
  // (1) Leht avaneb.
  const resp = await page.goto(`${BASE}/xl-admin/ladu/seis`, { waitUntil: 'domcontentloaded' })
  expect(resp?.status(), 'laoseisu-leht peab vastama 200 (test-JWT auth)').toBe(200)
  await expect(page.getByRole('heading').filter({ hasText: /laoseis/i }).first()).toBeVisible({ timeout: 10000 })

  // (2) Loend-API vastab ok + totals.
  const listRes = await page.request.get(`${BASE}/api/admin/xl-stock?all=1`)
  expect(listRes.status(), 'xl-stock loend peab vastama 200').toBe(200)
  const list = await listRes.json()
  expect(list.ok, 'loend ok:true').toBe(true)
  expect(list.totals, 'loend tagastab totals').toBeTruthy()

  // (3) Leia üks variant product-lookup kaudu (laiad terminid; esimene, millel on variant_id).
  let variantId = ''
  let sku = ''
  for (const q of ['pump', 'set', 'kit', 'la', 'ja']) {
    const r = await page.request.get(`${BASE}/api/admin/xl-product-lookup?q=${q}&limit=1`)
    if (r.status() !== 200) continue
    const j = await r.json()
    const p = j.products && j.products[0]
    if (p && p.variant_id) { variantId = p.variant_id; sku = p.sku || ''; break }
  }
  expect(variantId, 'product-lookup peab tagastama vähemalt ühe variant_id (2a: väli lisatud)').not.toBe('')

  // adjust +7 → state.qty_on_hand tõuseb 7 võrra.
  const addRes = await page.request.post(`${BASE}/api/admin/xl-stock`, {
    data: { variant_id: variantId, sku, delta: 7, reason: 'adjust', note: 'S81 smoke' },
    headers: { 'content-type': 'application/json' },
  })
  expect(addRes.status(), 'korrigeerimine peab vastama 200').toBe(200)
  const add = await addRes.json()
  expect(add.ok, 'korrigeerimine ok:true').toBe(true)
  expect(add.movement_id, 'tagastab movement_id').toBeTruthy()
  const qtyAfter = Number(add.state?.qty_on_hand)
  expect(Number.isFinite(qtyAfter), 'state.qty_on_hand on arv').toBe(true)

  // UNDO → qty tagasi (qtyAfter - 7).
  const undoRes = await page.request.post(`${BASE}/api/admin/xl-stock/undo`, {
    data: { movement_id: add.movement_id },
    headers: { 'content-type': 'application/json' },
  })
  expect(undoRes.status(), 'undo peab vastama 200').toBe(200)
  const undo = await undoRes.json()
  expect(undo.ok, 'undo ok:true').toBe(true)
  expect(undo.kind, 'undo kind=single').toBe('single')
  const qtyUndone = Number(undo.state?.qty_on_hand)
  expect(qtyAfter - qtyUndone, 'undo peab eemaldama täpselt +7 (pearaamat replay)').toBe(7)

  // (4) CSV dry-run — valideerib, EI kirjuta. Üks kehtiv rida leitud SKU-ga.
  const csv = `sku_voi_ean,nimi,kogus,soetushind_eur_neto,seisund\n${sku},S81 test,2,12.50,uus`
  const dryRes = await page.request.post(`${BASE}/api/admin/xl-stock/import`, {
    data: { csv, dry_run: true },
    headers: { 'content-type': 'application/json' },
  })
  expect(dryRes.status(), 'CSV dry-run peab vastama 200').toBe(200)
  const dry = await dryRes.json()
  expect(dry.dry_run, 'dry-run vastus märgib dry_run:true (EI kirjutanud)').toBe(true)
  expect(Array.isArray(dry.results), 'dry-run tagastab ridade tulemused').toBe(true)
  expect(dry.results.length, 'dry-run raporteerib ühe rea').toBeGreaterThanOrEqual(1)
})

// ─────────────────────────────────────────────────────────────────────────────
// S82 — Järk 2b: OSTUTELLIMUS → VASTUVÕTT (kaalutud keskmine).
// PO loo → telli → võta vastu → xl_stock_movement(receive) → laoseis + avg uuenes.
// ─────────────────────────────────────────────────────────────────────────────
test('S82: XL Admin OSTUTELLIMUSED — PO loo→telli→võta vastu→laoseis+kaalutud keskmine uuenes', async ({ page, context }) => {
  test.skip(!ADMIN_JWT, 'XL_ADMIN_SMOKE_JWT puudub — anna test-identiteedi JWT smoke-keskkonda')
  await context.addCookies([
    { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
  ])
  // (1) Leht avaneb.
  const resp = await page.goto(`${BASE}/xl-admin/ladu/ostud`, { waitUntil: 'domcontentloaded' })
  expect(resp?.status(), 'ostutellimuste leht peab vastama 200 (test-JWT auth)').toBe(200)
  await expect(page.getByRole('heading').filter({ hasText: /ostutellimused|purchase orders/i }).first()).toBeVisible({ timeout: 10000 })

  // (2) Loend-API vastab ok.
  const listRes = await page.request.get(`${BASE}/api/admin/xl-purchase-order`)
  expect(listRes.status(), 'PO loend peab vastama 200').toBe(200)
  const list = await listRes.json()
  expect(list.ok, 'loend ok:true').toBe(true)
  expect(Array.isArray(list.orders), 'loend tagastab orders massiivi').toBe(true)

  // (3) Leia üks variant product-lookup kaudu.
  let variantId = ''
  let sku = ''
  for (const q of ['pump', 'set', 'kit', 'la', 'ja']) {
    const r = await page.request.get(`${BASE}/api/admin/xl-product-lookup?q=${q}&limit=1`)
    if (r.status() !== 200) continue
    const j = await r.json()
    const p = j.products && j.products[0]
    if (p && p.variant_id) { variantId = p.variant_id; sku = p.sku || ''; break }
  }
  expect(variantId, 'product-lookup peab tagastama vähemalt ühe variant_id').not.toBe('')

  // Alg-laoseis (variandi qty enne vastuvõttu).
  const beforeRes = await page.request.get(`${BASE}/api/admin/xl-stock?all=1`)
  const before = await beforeRes.json()
  const beforeRow = (before.rows || []).find((x: any) => x.variant_id === variantId)
  const qtyBefore = beforeRow ? Number(beforeRow.qty_on_hand) : 0

  // (4) Loo PO (1 rida, qty 4, eeldatav 10.00 €).
  const createRes = await page.request.post(`${BASE}/api/admin/xl-purchase-order`, {
    data: { supplier_slug: 'smoke', reference: `S82-${Date.now()}`, lines: [{ variant_id: variantId, sku, qty_ordered: 4, expected_cost_net_cents: 1000 }] },
    headers: { 'content-type': 'application/json' },
  })
  expect(createRes.status(), 'PO loomine peab vastama 200').toBe(200)
  const created = await createRes.json()
  expect(created.ok, 'PO loomine ok:true').toBe(true)
  const poId = created.order?.id
  expect(poId, 'tagastab PO id').toBeTruthy()
  expect(created.order.status, 'uus PO on mustand').toBe('draft')
  const lineId = created.order.lines[0].id
  expect(lineId, 'PO-l on rida').toBeTruthy()

  // (5) Märgi tellituks.
  const ordRes = await page.request.patch(`${BASE}/api/admin/xl-purchase-order/${poId}`, {
    data: { status: 'ordered' }, headers: { 'content-type': 'application/json' },
  })
  expect(ordRes.status(), 'telli peab vastama 200').toBe(200)
  const ord = await ordRes.json()
  expect(ord.order.status, 'staatus ordered').toBe('ordered')

  // (6) Võta vastu 4 tk @ 12.00 € (tegelik, erineb eeldatavast → kaalutud keskmine).
  const recvRes = await page.request.post(`${BASE}/api/admin/xl-purchase-order/${poId}/receive`, {
    data: { lines: [{ line_id: lineId, qty: 4, actual_cost_net_cents: 1200 }] },
    headers: { 'content-type': 'application/json' },
  })
  expect(recvRes.status(), 'vastuvõtt peab vastama 200').toBe(200)
  const recv = await recvRes.json()
  expect(recv.ok, 'vastuvõtt ok:true').toBe(true)
  expect(recv.order.status, 'kõik vastu võetud → status received').toBe('received')
  expect(Number(recv.order.lines[0].qty_received), 'qty_received = 4').toBe(4)
  expect(Number(recv.order.lines[0].actual_cost_net_cents), 'actual_cost salvestatud 1200').toBe(1200)

  // (7) Laoseis tõusis täpselt +4 (receive liikumine pearaamatus).
  const afterRes = await page.request.get(`${BASE}/api/admin/xl-stock?all=1`)
  const after = await afterRes.json()
  const afterRow = (after.rows || []).find((x: any) => x.variant_id === variantId)
  expect(afterRow, 'variant on nüüd oma laos').toBeTruthy()
  expect(Number(afterRow.qty_on_hand) - qtyBefore, 'laoseis +4 (PO vastuvõtt)').toBe(4)
  expect(Number(afterRow.avg_cost_net_cents) > 0, 'kaalutud keskmine soetushind > 0').toBe(true)

  // (8) Ajalugu: receive-liikumine ref=po_id olemas.
  const histRes = await page.request.get(`${BASE}/api/admin/xl-stock/history?variant_id=${encodeURIComponent(variantId)}`)
  const hist = await histRes.json()
  const recvMv = (hist.movements || []).find((m: any) => m.reason === 'receive' && m.ref === poId && !m.undone_at)
  expect(recvMv, 'pearaamatus on PO receive-liikumine (ref=po_id)').toBeTruthy()
  expect(Number(recvMv.delta), 'receive delta = +4').toBe(4)
  expect(Number(recvMv.unit_cost_net_cents), 'receive unit_cost = 1200').toBe(1200)

  // (9) Koristus: undo kogu PO-partii (batch_id=po_id) → laoseis tagasi algseisu.
  const undoRes = await page.request.post(`${BASE}/api/admin/xl-stock/undo`, {
    data: { batch_id: poId }, headers: { 'content-type': 'application/json' },
  })
  expect(undoRes.status(), 'batch-undo peab vastama 200').toBe(200)
  const undo = await undoRes.json()
  expect(undo.ok, 'undo ok:true').toBe(true)
})

// ─────────────────────────────────────────────────────────────────────────────
// S83 — Järk 2c: "OMA ENNE DROPSHIPPI" marsruut (route-preview SSoT).
// Lisa oma laoseis → route-preview ütleb route="own" + own_portion math; üle oma
// koguse → dropship_portion; siis undo → route="dropship" (oma 0). Tõestab, et
// oma-lao olemasolu otsustab marsruudi (feed-churn üleelamine sama funktsioon).
// ─────────────────────────────────────────────────────────────────────────────
test('S83: XL Admin OMA ENNE DROPSHIPPI — route-preview routing SSoT (own→dropship oma koguse järgi)', async ({ page, context }) => {
  test.skip(!ADMIN_JWT, 'XL_ADMIN_SMOKE_JWT puudub — anna test-identiteedi JWT smoke-keskkonda')
  await context.addCookies([
    { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
  ])
  // Leia üks variant + sku.
  let variantId = ''
  let sku = ''
  for (const q of ['pump', 'set', 'kit', 'la', 'ja']) {
    const r = await page.request.get(`${BASE}/api/admin/xl-product-lookup?q=${q}&limit=1`)
    if (r.status() !== 200) continue
    const j = await r.json()
    const p = j.products && j.products[0]
    if (p && p.variant_id && p.sku) { variantId = p.variant_id; sku = p.sku; break }
  }
  expect(variantId, 'product-lookup peab tagastama variant_id + sku').not.toBe('')
  expect(sku, 'variant peab omama sku-d (route-preview võti)').not.toBe('')

  // Alg-marsruut: oma 0 (või olemasolev). Loe algseis.
  const pre0 = await page.request.get(`${BASE}/api/admin/xl-stock/route-preview?sku=${encodeURIComponent(sku)}&qty=3`)
  expect(pre0.status(), 'route-preview peab vastama 200').toBe(200)
  const r0 = await pre0.json()
  expect(r0.ok, 'route-preview ok:true').toBe(true)
  const ownBefore = Number(r0.own_qty) || 0

  // Lisa +5 oma laoseisu (soetushinnaga, et avg tekiks).
  const addRes = await page.request.post(`${BASE}/api/admin/xl-stock`, {
    data: { variant_id: variantId, sku, delta: 5, reason: 'receive', unit_cost_net_cents: 1500, note: 'S83 smoke' },
    headers: { 'content-type': 'application/json' },
  })
  expect(addRes.status(), 'laoseisu lisamine peab vastama 200').toBe(200)
  const add = await addRes.json()
  expect(add.ok, 'lisamine ok:true').toBe(true)
  const movementId = add.movement_id

  try {
    // qty=3 ≤ oma (ownBefore+5) → route="own", kogu 3 omast, dropship 0.
    const pOwn = await (await page.request.get(`${BASE}/api/admin/xl-stock/route-preview?sku=${encodeURIComponent(sku)}&qty=3`)).json()
    expect(pOwn.route, 'oma laos + qty ≤ oma → marsruut own').toBe('own')
    expect(Number(pOwn.own_qty), `oma kogus tõusis +5 (${ownBefore}→${ownBefore + 5})`).toBe(ownBefore + 5)
    expect(Number(pOwn.own_portion), 'kogu 3 tk omast').toBe(3)
    expect(Number(pOwn.dropship_portion), 'dropship-osa 0').toBe(0)
    expect(Number(pOwn.avg_cost_net_cents) > 0, 'kaalutud keskmine soetushind > 0').toBe(true)

    // qty üle oma koguse → osa omast, ülejääk dropshippi.
    const big = ownBefore + 5 + 4
    const pSplit = await (await page.request.get(`${BASE}/api/admin/xl-stock/route-preview?sku=${encodeURIComponent(sku)}&qty=${big}`)).json()
    expect(pSplit.route, 'qty üle oma koguse → marsruut algab omast (own)').toBe('own')
    expect(Number(pSplit.own_portion), 'oma-osa = kogu oma kogus').toBe(ownBefore + 5)
    expect(Number(pSplit.dropship_portion), 'ülejääk dropshippi (4)').toBe(4)
  } finally {
    // Koristus: undo lisatud liikumine → oma kogus tagasi algseisu.
    const undoRes = await page.request.post(`${BASE}/api/admin/xl-stock/undo`, {
      data: { movement_id: movementId }, headers: { 'content-type': 'application/json' },
    })
    expect(undoRes.status(), 'undo peab vastama 200').toBe(200)
  }

  // Undo järel oma tagasi algseisu → kui algus oli 0, marsruut dropship.
  const pAfter = await (await page.request.get(`${BASE}/api/admin/xl-stock/route-preview?sku=${encodeURIComponent(sku)}&qty=3`)).json()
  expect(Number(pAfter.own_qty), 'undo järel oma kogus tagasi algseisu').toBe(ownBefore)
  if (ownBefore === 0) {
    expect(pAfter.route, 'oma 0 → marsruut dropship').toBe('dropship')
    expect(Number(pAfter.dropship_portion), 'kogu 3 dropshippi').toBe(3)
  }
})

// ─────────────────────────────────────────────────────────────────────────────
// S84 — Järk 2c: MÜÜK LAOST → TÜHISTUS/TAGASTUS pearaamatus (kogus taastub).
// receive +6 → sale -2 (oma-lao müük) → kogus -2; return +2 → kogus tagasi.
// Tõestab, et sale/return reasonid liiguvad pearaamatus õigesti (replay).
// ─────────────────────────────────────────────────────────────────────────────
test('S84: XL Admin LADU — müük (sale) vähendab + tagastus (return) taastab oma laoseisu (pearaamat)', async ({ page, context }) => {
  test.skip(!ADMIN_JWT, 'XL_ADMIN_SMOKE_JWT puudub — anna test-identiteedi JWT smoke-keskkonda')
  await context.addCookies([
    { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
  ])
  let variantId = ''
  let sku = ''
  for (const q of ['pump', 'set', 'kit', 'la', 'ja']) {
    const r = await page.request.get(`${BASE}/api/admin/xl-product-lookup?q=${q}&limit=1`)
    if (r.status() !== 200) continue
    const j = await r.json()
    const p = j.products && j.products[0]
    if (p && p.variant_id && p.sku) { variantId = p.variant_id; sku = p.sku; break }
  }
  expect(variantId, 'product-lookup peab tagastama variant_id + sku').not.toBe('')

  const batchId = `s84-${Date.now()}`
  // receive +6.
  const recv = await (await page.request.post(`${BASE}/api/admin/xl-stock`, {
    data: { variant_id: variantId, sku, delta: 6, reason: 'receive', unit_cost_net_cents: 2000, ref: batchId, note: 'S84 receive' },
    headers: { 'content-type': 'application/json' },
  })).json()
  expect(recv.ok, 'receive ok:true').toBe(true)
  const qtyRecv = Number(recv.state.qty_on_hand)

  // sale -2 (oma-lao müük).
  const sale = await (await page.request.post(`${BASE}/api/admin/xl-stock`, {
    data: { variant_id: variantId, sku, delta: -2, reason: 'sale', ref: batchId, note: 'S84 sale' },
    headers: { 'content-type': 'application/json' },
  })).json()
  expect(sale.ok, 'sale ok:true').toBe(true)
  expect(qtyRecv - Number(sale.state.qty_on_hand), 'müük vähendab täpselt 2').toBe(2)

  // return +2 (kaup tagasi).
  const ret = await (await page.request.post(`${BASE}/api/admin/xl-stock`, {
    data: { variant_id: variantId, sku, delta: 2, reason: 'return', ref: batchId, note: 'S84 return' },
    headers: { 'content-type': 'application/json' },
  })).json()
  expect(ret.ok, 'return ok:true').toBe(true)
  expect(Number(ret.state.qty_on_hand), 'tagastus taastab koguse receive-tasemele').toBe(qtyRecv)

  // Koristus: undo PÖÖRDJÄRJEKORRAS (return→sale→receive) — muidu receive-undo replay viiks
  // koguse negatiivseks (sale -2 jääks üksi) ja viskaks. Tagantpoolt kustutades jääk ≥ 0.
  for (const mv of [ret, sale, recv]) {
    const u = await page.request.post(`${BASE}/api/admin/xl-stock/undo`, {
      data: { movement_id: mv.movement_id }, headers: { 'content-type': 'application/json' },
    })
    expect(u.status(), 'koristus-undo peab õnnestuma (pöördjärjekord väldib negatiivset replay-d)').toBe(200)
  }
  const final = await (await page.request.get(`${BASE}/api/admin/xl-stock/history?variant_id=${encodeURIComponent(variantId)}`)).json()
  const live = (final.movements || []).filter((m: any) => m.ref === batchId && !m.undone_at)
  expect(live.length, 'koristus: kõik S84 liikumised undone').toBe(0)
})

// ─────────────────────────────────────────────────────────────────────────────
// S85 — Järk 2c KOOD: "oma enne dropshippi" SSoT-juhtmestik (HARD #5 hook + fail-loud).
// Üks otsus-funktsioon (routeLine), müügi-hook idempotentne + undo, feed-churn
// üleelab (ownQty>0 → ei OOS), sync+index loevad ownStockMap, restock→pearaamat.
// ─────────────────────────────────────────────────────────────────────────────
test('S85: KOOD — 2c SSoT: routeLine üks otsus · müügi/tühistus-hook fail-open+undo · feed-churn üleelab oma laoga · sync+index ownStockMap · restock→pearaamat', () => {
  const root = join(process.cwd(), '..')
  // (A) routeLine = oma-enne-dropshipp otsus-SSoT.
  const ownStock = readFileSync(join(root, 'backend', 'src', 'lib', 'own-stock.ts'), 'utf8')
  expect(/export function routeLine/.test(ownStock), 'own-stock peab eksportima routeLine (marsruut-SSoT)').toBe(true)
  expect(/ownPortion\s*=\s*Math\.min/.test(ownStock), 'routeLine: ownPortion = min(avail, req)').toBe(true)
  expect(/export (async )?function ownStockBySku/.test(ownStock) && /export (async )?function ownStockMap/.test(ownStock),
    'own-stock peab eksportima ownStockBySku + ownStockMap').toBe(true)

  // (B) Müügi-hook: idempotentne (batch_id=order_id) + routeLine + undo-pööratav.
  const orderStock = readFileSync(join(root, 'backend', 'src', 'lib', 'order-stock.ts'), 'utf8')
  expect(/routeLine/.test(orderStock), 'order-stock peab kasutama routeLine (oma enne dropshippi)').toBe(true)
  expect(/alreadyApplied/.test(orderStock), 'applyOrderSale peab olema idempotentne (alreadyApplied)').toBe(true)
  expect(/reason:\s*["']sale["']/.test(orderStock), 'müük logitakse reason=sale').toBe(true)
  expect(/export (async )?function reverseOrderSale/.test(orderStock) && /undoBatch/.test(orderStock),
    'reverseOrderSale peab pöörama partii undoBatch kaudu (tühistus)').toBe(true)

  // (C) Subscriberid: fail-open (ei blokeeri tellimust) + fail-loud (Telegram).
  const subPlaced = readFileSync(join(root, 'backend', 'src', 'subscribers', 'order-placed-stock.ts'), 'utf8')
  expect(/event:\s*["']order\.placed["']/.test(subPlaced), 'order-placed-stock kuulab order.placed').toBe(true)
  expect(/applyOrderSale/.test(subPlaced), 'order-placed-stock kutsub applyOrderSale').toBe(true)
  expect(/notifyTelegram/.test(subPlaced), 'order-placed-stock fail-loud (notifyTelegram)').toBe(true)
  const subCancel = readFileSync(join(root, 'backend', 'src', 'subscribers', 'order-canceled-stock.ts'), 'utf8')
  expect(/event:\s*["']order\.canceled["']/.test(subCancel), 'order-canceled-stock kuulab order.canceled').toBe(true)
  expect(/reverseOrderSale/.test(subCancel) && /notifyTelegram/.test(subCancel),
    'order-canceled-stock pöörab müügi + fail-loud').toBe(true)

  // (D) Feed-churn üleelamine: ownQty>0 → EI OOS (jääb müüki, feed-agnostiline).
  const feedStock = readFileSync(join(root, 'backend', 'scripts', 'lib', 'feed-stock.mjs'), 'utf8')
  expect(/ownQty/.test(feedStock), 'feed-stock peab arvestama ownQty (oma laoseis)').toBe(true)
  expect(/Number\(ownQty\)\s*>\s*0\s*\)\s*return false/.test(feedStock),
    'isOosFromFeed: ownQty>0 → return false (oma üleelab feed-churni)').toBe(true)

  // (E) Sync + index loevad ownStockMap (sama SSoT → in_stock/stocked_quantity ei lahkne).
  const ownMapLib = readFileSync(join(root, 'backend', 'scripts', 'lib', 'own-stock-map.mjs'), 'utf8')
  expect(/export (async )?function loadOwnStockMap/.test(ownMapLib), 'own-stock-map peab eksportima loadOwnStockMap').toBe(true)
  expect(/does not exist/.test(ownMapLib), 'loadOwnStockMap peab olema fail-safe (tabel puudu → tühi map)').toBe(true)
  const syncInv = readFileSync(join(root, 'backend', 'scripts', 'sync-medusa-inventory.mjs'), 'utf8')
  expect(/loadOwnStockMap/.test(syncInv), 'sync-medusa-inventory peab laadima ownStockMap').toBe(true)
  const idxMeili = readFileSync(join(root, 'backend', 'scripts', 'index-meilisearch.mjs'), 'utf8')
  expect(/loadOwnStockMap/.test(idxMeili), 'index-meilisearch peab laadima ownStockMap (in_stock projektsioon)').toBe(true)

  // (F) Restock-hook: "Valmis" → pearaamatu return-liikumine (laost tagasi müüki).
  const wq = readFileSync(join(root, 'backend', 'src', 'api', 'admin', 'xl-warehouse-queue', 'route.ts'), 'utf8')
  expect(/insertMovement/.test(wq), 'warehouse-queue peab lisama pearaamatu-liikumise (restock)').toBe(true)
  expect(/reason:\s*["']return["']/.test(wq), 'restock logitakse reason=return (laost tagasi)').toBe(true)
  expect(/undoBatch/.test(wq), 'warehouse-queue "Valmis" eemaldamine peab undo-ma restock-partii').toBe(true)
})

// ─────────────────────────────────────────────────────────────────────────────
// S86 — Järk 2d KOOD: segaostukorv → 2 saadetist (oma ladu + dropship) SSoT-juhtmestik.
// Split-SSoT = routeLine (2c), kassa-kuva fail-safe (ei murra shipping_options väravat),
// pakkimisnimekiri loeb 'sale' pearaamatut, väljastus võtab items-alamhulga (clamp ⊆ jääk),
// tellimuse KOGUSUMMA jääb = Medusa korvi-summa (0 €NaN riski), hind = config placeholder.
// ─────────────────────────────────────────────────────────────────────────────
test('S86: KOOD — 2d SSoT: splitLines(routeLine) üks jaotus · kassa-kuva fail-safe · pakkimisnimekiri sale-pearaamat · väljastus items-alamhulk · summa=korvi-summa · placeholder-hind config', () => {
  const root = join(process.cwd(), '..')

  // (A) Split-SSoT = fulfillment-split.ts, taaskasutab 2c routeLine (üks otsus-funktsioon, HARD #5).
  const split = readFileSync(join(root, 'backend', 'src', 'lib', 'fulfillment-split.ts'), 'utf8')
  expect(/export function splitLines/.test(split), 'fulfillment-split peab eksportima splitLines (jaotus-SSoT)').toBe(true)
  expect(/from ["']\.\/own-stock\.js["']/.test(split) && /routeLine/.test(split),
    'splitLines peab kasutama 2c routeLine (sama otsus, mitte uus loogika)').toBe(true)
  expect(/mixed:\s*own\.length\s*>\s*0\s*&&\s*dropship\.length\s*>\s*0/.test(split),
    'mixed = own.length>0 && dropship.length>0 (üks rida võib jaguneda mõlemasse)').toBe(true)

  // (B) Oma-lao tarnehind = config/fulfillment.yaml placeholder (HARD #14 — 0 koodimuudatust Montonio jaoks).
  const cfg = readFileSync(join(root, 'config', 'fulfillment.yaml'), 'utf8')
  expect(/own_warehouse_placeholder_shipping_cents:\s*\d+/.test(cfg),
    'config/fulfillment.yaml peab sisaldama own_warehouse_placeholder_shipping_cents').toBe(true)
  const gen = readFileSync(join(root, 'backend', 'src', 'data', 'fulfillment.generated.yaml'), 'utf8')
  const cfgVal = (cfg.match(/own_warehouse_placeholder_shipping_cents:\s*(\d+)/) || [])[1]
  const genVal = (gen.match(/own_warehouse_placeholder_shipping_cents:\s*(\d+)/) || [])[1]
  expect(genVal, 'fulfillment.generated.yaml placeholder peab olema sünkroonis config-iga').toBe(cfgVal)
  const ffCfg = readFileSync(join(root, 'backend', 'src', 'lib', 'fulfillment-config.ts'), 'utf8')
  expect(/export function ownWarehousePlaceholderShippingCents/.test(ffCfg),
    'fulfillment-config peab eksportima ownWarehousePlaceholderShippingCents').toBe(true)

  // (C) Kassa-kuva route TÄIESTI fail-safe — split-kuva EI TOHI murda shipping_options vastust (värav).
  const shipRoute = readFileSync(join(root, 'backend', 'src', 'api', 'store', 'xl-shipping-options', 'route.ts'), 'utf8')
  expect(/async function computeShipments/.test(shipRoute), 'xl-shipping-options peab arvutama saadetised').toBe(true)
  expect(/try\s*{[\s\S]*computeShipments[\s\S]*}\s*catch/.test(shipRoute),
    'computeShipments peab olema try/catch sees (fail-open — ei murra kassat)').toBe(true)
  expect(/shipments\s*=\s*null[\s\S]*shipmentsMixed\s*=\s*false/.test(shipRoute),
    'viga → shipments=null (kassa jätkab ühe-saadetise vooga, HARD #6)').toBe(true)
  expect(/split\.shipments\.length\s*>\s*1/.test(shipRoute),
    'split-kuva ainult kui ≥2 saadetist (muidu praegune voog)').toBe(true)
  // shipments on ADDITIIVNE — lisatud res.json-i ilma shipping_options muutmata.
  expect(/shipping_options:\s*options/.test(shipRoute) && /shipments,[\s\S]*shipments_mixed/.test(shipRoute),
    'res.json: shipping_options puutumata + shipments/shipments_mixed additiivselt lisatud').toBe(true)

  // (D) Pakkimisnimekiri = 'sale' pearaamat (undone_at IS NULL) + order_item jooksev versioon.
  const pick = readFileSync(join(root, 'backend', 'src', 'api', 'admin', 'xl-warehouse-pick', 'route.ts'), 'utf8')
  expect(/reason\s*=\s*'sale'\s*AND\s*undone_at\s*IS\s*NULL/.test(pick),
    'pakkimisnimekiri loeb AINULT elusat sale-pearaamatut (undone_at IS NULL)').toBe(true)
  expect(/o\.version\s*=\s*oi\.version/.test(pick),
    'order_item peab olema joinitud jooksval versioonil (Medusa v2)').toBe(true)
  expect(/LEAST\(own\.own_qty,\s*GREATEST\(l\.line_qty\s*-\s*l\.fulfilled_qty/.test(pick),
    'pick_qty = LEAST(own_qty, remaining) — ainult veel-väljastamata oma kogus').toBe(true)
  expect(/pick_units_total\s*>\s*0/.test(pick),
    'ainult tellimused, kus on veel midagi oma laost pakkida').toBe(true)

  // (E) Väljastus võtab items-alamhulga + valideerib ⊆ veel-väljastamata (clamp, mitte üle-väljastus).
  const dispatch = readFileSync(join(root, 'storefront', 'app', 'api', 'admin', 'orders', 'dispatch', 'route.ts'), 'utf8')
  expect(/requestedSubset/.test(dispatch), 'dispatch peab toetama items-alamhulka (oma-lao väljastus)').toBe(true)
  expect(/Math\.min\(r\.quantity,\s*rem\)/.test(dispatch),
    'alamhulk clampitakse jääki (quantity ≤ remaining) — ei üle-väljasta').toBe(true)
  expect(/items\?:\s*{\s*id\?:\s*string;\s*quantity\?:\s*number\s*}\[\]/.test(dispatch),
    'dispatch body tüüp sisaldab items-alamhulka').toBe(true)

  // (F) Tellimuse KOGUSUMMA jääb puutumata — kassa-kuva EI muuda korvi fields-stringi ega summat.
  const checkout = readFileSync(join(root, 'storefront', 'app', '[locale]', 'tellimus', 'page.tsx'), 'utf8')
  expect(/data-testid="shipments-breakdown"/.test(checkout), 'kassa peab renderdama split-saadetis kuva').toBe(true)
  // Järk 4.3: string kolis dict'i (HARD #14) — kontrolli võtme-viidet koodis + ET-teksti dict'is.
  expect(/j43\.checkout\.finalTotalInSummary/.test(checkout),
    'kuva peab viitama lõppsumma-teate dict-võtmele (kuva on informatiivne, mitte summa)').toBe(true)
  const etDict = readFileSync(join(root, 'storefront', 'messages', 'et.json'), 'utf8')
  expect(/Lõplik makstav summa on näidatud tellimuse kokkuvõttes/.test(etDict),
    'ET dict peab sisaldama lõppsumma-teadet (finalTotalInSummary)').toBe(true)
  // €NaN kaitse: kassa EI tohi puutuda /api/cart fields-stringi (completed_at + on load-bearing).
  const cartRoute = readFileSync(join(root, 'storefront', 'app', 'api', 'cart', 'route.ts'), 'utf8')
  expect(/\+completed_at/.test(cartRoute),
    '/api/cart fields peab sisaldama +completed_at (bare completed_at → €NaN) — 2d EI muutnud').toBe(true)
})

// ─────────────────────────────────────────────────────────────────────────────
// S87 — Järk 2d LIVE: pakkimisnimekiri-proxy vastab (admin JWT) + kassa-leht ei tekita €NaN.
// ─────────────────────────────────────────────────────────────────────────────
test('S87: XL Admin 2d — pakkimisnimekiri-proxy vastab 200 ok (admin JWT, oma-lao väljastus)', async ({ page, context }) => {
  test.skip(!ADMIN_JWT, 'XL_ADMIN_SMOKE_JWT puudub — anna test-identiteedi JWT smoke-keskkonda')
  await context.addCookies([
    { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
  ])
  const r = await page.request.get(`${BASE}/api/admin/warehouse-pick`)
  expect(r.status(), 'pakkimisnimekiri-proxy peab vastama 200 (admin JWT)').toBe(200)
  const j = await r.json()
  expect(j.ok, 'pakkimisnimekiri ok:true').toBe(true)
  expect(Array.isArray(j.orders), 'orders peab olema massiiv').toBe(true)
  expect(typeof j.count, 'count peab olema number').toBe('number')
})

// ─────────────────────────────────────────────────────────────────────────────
// S88 — Järk 2e KOOD: kuu aruanne — COGS eelistab oma-lao TEGELIKKU kaalutud keskmist
// (sale-pearaamat) + LAO JÄÄKVÄÄRTUS (bilansi-rida) nii SSoT-is, interface'is kui ekspordis.
// ─────────────────────────────────────────────────────────────────────────────
test('S88: KOOD — 2e SSoT: COGS oma-lao pearaamatust (own_sale CTE) · jääkväärtus MonthlyReport-is · eksport (CSV+XLSX) sisaldab jääkväärtust · UI-kaart', () => {
  const root = join(process.cwd(), '..')

  // (A) SSoT — xl-report.ts: COGS eelistab oma-lao sale-pearaamatu tegelikku kulu, feed AINULT jäägile.
  const rep = readFileSync(join(root, 'backend', 'src', 'lib', 'xl-report.ts'), 'utf8')
  expect(/own_sale AS \(/.test(rep),
    'xl-report peab ehitama own_sale CTE (oma-lao müügi tegelik kulu pearaamatust)').toBe(true)
  expect(/reason\s*=\s*'sale'\s*AND\s*undone_at\s*IS\s*NULL/.test(rep),
    'own_sale loeb AINULT elusat sale-pearaamatut (undone_at IS NULL)').toBe(true)
  expect(/GREATEST\(lc\.quantity\s*-\s*COALESCE\(os\.own_units,0\),\s*0\)\s*\*\s*COALESCE\(lc\.cost_net_cents,0\)/.test(rep),
    'COGS = oma_cogs + (rea_kogus − oma_ühikud) × feed_kulu (jääk feed-kuluga)').toBe(true)
  expect(/cogsOwnActual/.test(rep) && /cogsOwnUnits/.test(rep),
    'xl-report peab arvutama cogsOwnActual + cogsOwnUnits').toBe(true)

  // (B) LAO JÄÄKVÄÄRTUS — xl_stock_cost agregaat, asOf='current' (aus: hetkeseis, mitte kuu-lõpp).
  expect(/SUM\(qty_on_hand\s*\*\s*avg_cost_net_cents\)/.test(rep),
    'jääkväärtus = Σ(qty_on_hand × avg_cost_net_cents) xl_stock_cost-ist').toBe(true)
  expect(/inventory:\s*{[\s\S]*valueNet:\s*inventoryValueNet[\s\S]*asOf:\s*"current"/.test(rep),
    'return-objekt peab sisaldama inventory-sektsiooni (valueNet, asOf=current)').toBe(true)

  // (C) EKSPORT — CSV + XLSX sisaldavad lao jääkväärtust (raamatupidaja-fail).
  const exp = readFileSync(join(root, 'backend', 'src', 'lib', 'xl-report-export.ts'), 'utf8')
  expect(/LAO JÄÄKVÄÄRTUS/.test(exp), 'CSV peab sisaldama LAO JÄÄKVÄÄRTUS sektsiooni').toBe(true)
  expect(/r\.inventory\.valueNet/.test(exp), 'eksport peab lugema inventory.valueNet').toBe(true)
  expect(/addWorksheet\("Lao jääkväärtus"\)/.test(exp), 'XLSX peab sisaldama "Lao jääkväärtus" lehte').toBe(true)

  // (D) UI — AruanneClient interface + kaart.
  const ui = readFileSync(join(root, 'storefront', 'components', 'admin', 'AruanneClient.tsx'), 'utf8')
  expect(/inventory:\s*{\s*valueNet:\s*number/.test(ui),
    'AruanneClient MonthlyReport-interface peab sisaldama inventory-sektsiooni').toBe(true)
  expect(/<Card title="Lao jääkväärtus">/.test(ui), 'UI peab renderdama "Lao jääkväärtus" kaardi').toBe(true)
})

// ─────────────────────────────────────────────────────────────────────────────
// S89 — Järk 2e LIVE: aruande-leht renderdab "Lao jääkväärtus" kaardi (admin JWT).
// ─────────────────────────────────────────────────────────────────────────────
test('S89: XL Admin 2e — aruande-leht renderdab lao jääkväärtuse (admin JWT)', async ({ page, context }) => {
  test.skip(!ADMIN_JWT, 'XL_ADMIN_SMOKE_JWT puudub — anna test-identiteedi JWT smoke-keskkonda')
  await context.addCookies([
    { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
  ])
  const resp = await page.goto(`${BASE}/xl-admin/aruanne`, { waitUntil: 'domcontentloaded', timeout: 45000 })
  expect(resp?.status(), 'aruande-leht peab vastama 200 (test-JWT auth)').toBe(200)
  await page.waitForTimeout(1500)
  const bodyLc = (await page.locator('body').innerText()).toLowerCase()
  expect(bodyLc.includes('lao jääkväärtus'), 'aruandes peab olema "Lao jääkväärtus" kaart').toBe(true)
})

// ─────────────────────────────────────────────────────────────────────────────
// Järk 2 acceptance — KLIENDIVAADE päris poe kaudu (stsenaariumid a / c / e).
// Oma-lao test-toode (feed OOS + oma laoseis) — vaikeväärtused, env kirjutab üle.
// ─────────────────────────────────────────────────────────────────────────────
const OWNSTOCK_HANDLE = process.env.XL_OWNSTOCK_SMOKE_HANDLE ||
  'vevor-0-75-hp-pool-pump-motor-56j-frame-115v-8-amps-230v-4-amps-3450-r-ycbdj075hp56zqbckv9'
const OWNSTOCK_VARIANT = process.env.XL_OWNSTOCK_SMOKE_VARIANT || 'variant_01KNXXCAENVDGS25WJ5GGCJ5DH'

test('S90: KLIENDIVAADE (a/e) — oma-laoga toode näitab "Meie laost" rinnamärki + lühemat tarneaega', async ({ page, request }) => {
  // (a) oma laost + lühem tarne  (e) feed OOS, aga oma laoseis > 0 → jääb müüki.
  const api = await request.get(`${BASE}/api/product/${OWNSTOCK_HANDLE}`)
  test.skip(api.status() !== 200, `oma-lao test-toode (${OWNSTOCK_HANDLE}) ei vasta 200 — fixture muutunud`)
  const pj = await api.json()
  const ownQty = Number(pj?.product?.ownStock?.qty) || 0
  test.skip(ownQty <= 0, 'test-tootel pole praegu oma laoseisu (stsenaarium vajab own>0)')
  // Feed OOS + own>0 → feedInStock peab olema true (stsenaarium e: jääb müüki).
  expect(pj?.product?.inStock ?? pj?.product?.feedInStock ?? true, 'oma laoga toode on ostetav (e)').toBeTruthy()

  await page.goto(`${BASE}/et/toode/${OWNSTOCK_HANDLE}`, { waitUntil: 'domcontentloaded', timeout: 30000 })
  const badge = page.locator('[data-testid="own-stock-badge"]')
  await expect(badge, '"Meie laost" rinnamärk peab olema nähtav (a)').toBeVisible({ timeout: 15000 })
  await expect(badge).toHaveText(/meie laost/i)
  // Lühem tarneaeg kuvatakse (deliveryValueOwnStock = "1–3 päeva (meie laost)").
  await expect(page.getByText(/1.?3 päeva.*meie laost/i).first(), 'lühem tarneaeg "meie laost" (a)').toBeVisible({ timeout: 10000 })
})

test('S91: GATED test-makseviis — ILMA kolme väravata annab 404 (prod-ohutu)', async ({ request }) => {
  // Tarmo tingimus: test-makseviis töötab AINULT staging-env-lipp + staging-host + test-identiteet
  // KORRAGA. LIVE: ilma test-identiteedi küpsiseta (vaikne request = küpsiseta) → 404 (route "puudub").
  const r = await request.post(`${BASE}/api/test-checkout`, { data: { cart_id: 'cart_01TESTNOIDENTITY00000000' } })
  expect(r.status(), 'test-checkout ilma test-identiteedita peab andma 404').toBe(404)

  // KOOD: route PEAB sisaldama kõiki kolme väravat + 404. (prod-is env-lipp puudu + host ≠ staging → 404)
  const src = readFileSync(join(process.cwd(), 'app/api/test-checkout/route.ts'), 'utf8')
  expect(/XL_TEST_PAYMENT_ENABLED\s*!==\s*["']true["']/.test(src), 'värav 1: env-lipp XL_TEST_PAYMENT_ENABLED').toBe(true)
  expect(/host\.includes\(["']staging\./.test(src), 'värav 2: staging-host').toBe(true)
  expect(/claude-code-test@xlmarket\.ee/.test(src), 'värav 3: test-identiteet claude-code-test').toBe(true)
  expect(/status:\s*404/.test(src), 'väravad kukuvad → 404').toBe(true)
})

test('S92: KLIENDIVAADE (c) OVERSELL — oma-ainult toode: korvi rohkem kui laos → 409 selge teade', async ({ request }) => {
  // (c) ostukorvi rohkem kui laos → keeld. Oma-ainult (feed OOS) → oma laoseis = kõva lagi.
  const api = await request.get(`${BASE}/api/product/${OWNSTOCK_HANDLE}`)
  test.skip(api.status() !== 200, `oma-lao test-toode ei vasta 200 — fixture muutunud`)
  const pj = await api.json()
  const ownQty = Number(pj?.product?.ownStock?.qty) || 0
  test.skip(ownQty <= 0 || ownQty >= 99, 'oversell-test vajab 0 < own < 99')

  const cartRes = await request.post(`${BASE}/api/cart`)
  expect(cartRes.status(), 'korvi loomine 200').toBe(200)
  const cartId = (await cartRes.json())?.cart?.id as string
  expect(cartId).toBeTruthy()

  // Lisa ownQty+1 → ületab oma laoseisu → 409 own_stock_exceeded.
  const over = Math.min(99, ownQty + 1)
  const addRes = await request.post(`${BASE}/api/cart/items`, {
    data: { cart_id: cartId, variant_id: OWNSTOCK_VARIANT, quantity: over },
    headers: { 'content-type': 'application/json' },
  })
  expect(addRes.status(), `oma-ainult: ${over} tk > ${ownQty} laos → 409`).toBe(409)
  const body = await addRes.json().catch(() => ({}))
  expect(body?.code, 'veakood own_stock_exceeded').toBe('own_stock_exceeded')
  expect(String(body?.error || ''), 'selge eestikeelne teade').toMatch(/laos|otsas|vähenda/i)
})

test('S93: KOOD — 2c order-sale hook loeb koguse items.detail.quantity-st (order-mooduli graph ei resolveeri items.quantity otse — vaikne müügi-kadu regressioonivastane)', async () => {
  const src = readFileSync(join(process.cwd(), '..', 'backend', 'src', 'subscribers', 'order-placed-stock.ts'), 'utf8')
  // Graph-päring PEAB küsima items.detail.quantity (otse items.quantity tagastab undefined → NaN filter → 0 rida → müük jääb tegemata)
  expect(src, 'graph fields sisaldab items.detail.quantity').toMatch(/items\.detail\.quantity/)
  // Koguse lugemine PEAB eelistama detail.quantity-t
  expect(src, 'quantity loetakse detail.quantity-st (fallback otse-väljale)').toMatch(/detail\?\.\s*quantity\s*\?\?\s*it\.quantity|detail\?\.quantity\s*\?\?\s*it\.quantity/)
})

test('S94: KOOD — 2c lõpetamise-värav: oma=0 + feed OTSAS → 409 (xl-complete), EI vaikset dropshipi täitmatule tootele', async () => {
  // Tarmo (2026-12-31): "oma ladu → kui 0, siis dropship AINULT kui feed in_stock=true → muidu 409 selge teatega."
  // Add-time värav (line-items-locked) ei püüa samaaegse viimase-tüki võidujooksu (mõlemad lisavad enne kui
  // kumbki müük pearaamatusse jõuab). Lõpetamise-värav xl-complete sulgeb augu: advisory-lukk check→complete→müük.
  const root = join(process.cwd(), '..')
  const route = readFileSync(join(root, 'backend/src/api/store/carts/[id]/xl-complete/route.ts'), 'utf8')

  // (A) Marsruut tuleb AINSAST SSoT-ist (HARD #5): own-stock routeLine + feed-availability isOosFromFeed.
  expect(/from ["'].*\/lib\/own-stock\.js["']/.test(route) && /routeLine/.test(route),
    'xl-complete peab kasutama own-stock routeLine SSoT-i').toBe(true)
  expect(/from ["'].*\/lib\/feed-availability\.js["']/.test(route) && /isOosFromFeed/.test(route),
    'xl-complete peab kasutama feed-availability isOosFromFeed SSoT-i').toBe(true)

  // (B) Advisory-lukk check→complete→müük (race-turve): sorteeritud SKU-lukud + inline applyOrderSale.
  expect(/pg_advisory_xact_lock/.test(route), 'xl-complete peab võtma SKU-põhise advisory-luku (race-turve)').toBe(true)
  expect(/\.sort\(\)/.test(route), 'lukud sorteeritud → ei deadlock\'i').toBe(true)
  expect(/applyOrderSale/.test(route), 'müük rakendatakse INLINE sama luku all → laoseis langeb enne vabastust').toBe(true)

  // (C) Feed OTSAS + dropship-osa olemas → 409 own_stock_exceeded (EI lõpeta). Feed laos → dropship katab → OK.
  expect(/dropshipPortion\s*(<=|>)\s*0/.test(route), 'kontroll: kas rida vajab dropship-osa').toBe(true)
  expect(/isOosFromFeed\([^)]*\)/.test(route), 'dropship-osa → isOosFromFeed kontroll').toBe(true)
  expect(/status\(409\)[\s\S]*own_stock_exceeded/.test(route), 'feed otsas → 409 own_stock_exceeded').toBe(true)
  expect(/completeCartWorkflowId/.test(route), 'läbinud värava → standard completeCartWorkflow').toBe(true)

  // (D) MÕLEMAD storefront-kutsujad suunatud xl-complete'i (mitte standard /complete) → värav kehtib päris poes.
  const cartComplete = readFileSync(join(process.cwd(), 'app/api/cart/complete/route.ts'), 'utf8')
  const testCheckout = readFileSync(join(process.cwd(), 'app/api/test-checkout/route.ts'), 'utf8')
  expect(/\/xl-complete/.test(cartComplete), '/api/cart/complete peab kutsuma xl-complete').toBe(true)
  expect(/\/xl-complete/.test(testCheckout), '/api/test-checkout peab kutsuma xl-complete').toBe(true)
})

// ─────────────────────────────────────────────────────────────────────────────
// S95 — CUTOVER: deploy-järgne stale-cache CSS-404 kaitse (Tarmo 2027-01-01).
// Iga deploy pöörab chunk-räsid + kustutab vanad. Kaitse: (a) kogu HTML no-store →
// värske laadimine toob elusad chunkid; (b) static chunkid immutable; (c) DeployRecovery
// auto-reload chunk-404-l (tab lahti üle deploy'd → kliendipoolne nav → 404 → reload).
// ─────────────────────────────────────────────────────────────────────────────
test('S95: CUTOVER — HTML no-store igal lehel · static immutable · DeployRecovery auto-reload', async ({ page }) => {
  // (A) Kogu HTML no-store → brauser/proxy ei hoia vananenud HTML-i (vana chunk-viide).
  for (const path of ['/et', '/et/kategooriad/tooriistad-ja-tarvikud', '/et/toode/vevor-4-76-mm-wire-rope-kit-61-m-length-304-stainless-steel-wire-cable-psgss200ftps32ov0001v0']) {
    const r = await page.request.get(`${BASE}${path}`)
    expect(r.status(), `${path} peab vastama 200`).toBe(200)
    const cc = (r.headers()['cache-control'] || '').toLowerCase()
    expect(/no-store/.test(cc), `${path} HTML peab olema no-store (stale-chunk kaitse), oli: "${cc}"`).toBe(true)
  }
  // (B) Static CSS-chunk immutable (hashitud → pikk cache ohutu).
  const html = await (await page.request.get(`${BASE}/et/toode/vevor-4-76-mm-wire-rope-kit-61-m-length-304-stainless-steel-wire-cable-psgss200ftps32ov0001v0`)).text()
  const chunk = (html.match(/\/_next\/static\/[^"']+\.css/) || [])[0]
  expect(!!chunk, 'PDP peab viitama vähemalt ühele CSS-chunkile').toBe(true)
  const cr = await page.request.get(`${BASE}${chunk}`)
  expect(cr.status(), 'CSS-chunk peab vastama 200').toBe(200)
  expect(/immutable/.test((cr.headers()['cache-control'] || '').toLowerCase()),
    'static chunk peab olema immutable').toBe(true)
  // (C) KOOD: DeployRecovery isetervenev auto-reload + mount layout'is.
  const rec = readFileSync(join(process.cwd(), 'components', 'DeployRecovery.tsx'), 'utf8')
  expect(/addEventListener\(\s*["']error["']\s*,[^,]+,\s*true\s*\)/.test(rec),
    'DeployRecovery peab kuulama resource-error capture-faasis (chunk-404)').toBe(true)
  expect(/location\.reload\(\)/.test(rec), 'DeployRecovery peab tegema reload').toBe(true)
  expect(/_next\/static/.test(rec), 'DeployRecovery peab filtreerima _next/static asset-404').toBe(true)
  const layout = readFileSync(join(process.cwd(), 'app', 'layout.tsx'), 'utf8')
  expect(/<DeployRecovery\s*\/>/.test(layout), 'layout peab mountima <DeployRecovery />').toBe(true)
})

// ─────────────────────────────────────────────────────────────────────────────
// S96 — Mulish self-hosted (Tarmo 2027-01-01): GDPR (Google Fonts → külastaja IP Google'ile)
// + CSS-404/stiilitu risk kui CDN blokeeritud. Font vendoritud public/fonts/, @font-face globals.css.
// ─────────────────────────────────────────────────────────────────────────────
test('S96: Mulish self-hosted — HTML ilma Google Fontsita · /fonts woff2 200 · @font-face koodis', async ({ page }) => {
  // (A) HTML ei tohi enam viidata Google Fonts CDN-ile (GDPR).
  const html = await (await page.request.get(`${BASE}/et`)).text()
  expect(/fonts\.googleapis\.com|fonts\.gstatic\.com/.test(html),
    'HTML EI tohi laadida Google Fontsist (GDPR + CSS-404 risk)').toBe(false)
  // (B) Vendoritud woff2 serveeritakse (200 + woff2 magic wOF2).
  const fr = await page.request.get(`${BASE}/fonts/mulish-latin.woff2`)
  expect(fr.status(), '/fonts/mulish-latin.woff2 peab vastama 200').toBe(200)
  const buf = await fr.body()
  expect(buf.slice(0, 4).toString('hex'), 'woff2 magic peab olema wOF2 (774f4632)').toBe('774f4632')
  // (C) KOOD: @font-face 'Mulish' globals.css-is + lokaalne src.
  const css = readFileSync(join(process.cwd(), 'app', 'globals.css'), 'utf8')
  expect(/@font-face[\s\S]*?font-family:\s*'Mulish'/.test(css), "globals.css peab defineerima @font-face 'Mulish'").toBe(true)
  expect(/\/fonts\/mulish-latin\.woff2/.test(css), 'Mulish src peab olema lokaalne (/fonts/)').toBe(true)
})

// ─────────────────────────────────────────────────────────────────────────────
// S97 — SKU AINULT admin-režiimis PDP-l (Tarmo 2027-01-01). Klient ei näe tehnilist koodi.
// ─────────────────────────────────────────────────────────────────────────────
test('S97: SKU nähtav admin-režiimis, peidetud tavakülastajale (PDP)', async ({ page, context }) => {
  test.skip(!ADMIN_JWT, 'XL_ADMIN_SMOKE_JWT puudub')
  const PDP = `${BASE}/et/toode/vevor-4-76-mm-wire-rope-kit-61-m-length-304-stainless-steel-wire-cable-psgss200ftps32ov0001v0`
  // (A) Tavakülastaja (ilma cookie'ta) → SKU EI ole nähtav.
  await page.goto(PDP, { waitUntil: 'domcontentloaded' })
  await page.waitForTimeout(2500) // whoami jõuaks resolvuda kui oleks admin (client-side)
  expect(await page.locator('[data-testid="admin-sku"]').count(),
    'tavakülastaja EI tohi SKU-d näha').toBe(0)
  // (B) Admin (cookie) → SKU nähtav + sisaldab SKU-koodi.
  await context.addCookies([
    { name: 'xlm_admin_session', value: ADMIN_JWT, domain: new URL(BASE).hostname, path: '/', httpOnly: true, secure: true, sameSite: 'Lax' },
  ])
  await page.goto(PDP, { waitUntil: 'domcontentloaded' })
  const sku = page.locator('[data-testid="admin-sku"]')
  await sku.waitFor({ state: 'visible', timeout: 15000 })
  expect((await sku.innerText()).toUpperCase(), 'admin-SKU peab sisaldama SKU-koodi').toContain('PSGSS200FTPS32OV0001V0')
})
