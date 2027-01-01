import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchProductPrefix, productHandleRedirectPath } from './redirect-match.ts'
import { locales } from './locales.ts'

const LOCALES = locales
const PREFIX = '/toode/'
const MAP: Record<string, string> = {
  'vevor-old-combo-abc001v0': 'vevor-new-variant-abc001v0',
  'another-old-handle': 'another-new-handle',
}

test('matchProductPrefix parses locale/base/handle/rest', () => {
  assert.deepEqual(matchProductPrefix('/et/toode/some-handle', LOCALES, PREFIX), {
    locale: 'et',
    base: '/et/toode/',
    handle: 'some-handle',
    rest: '',
  })
})

test('matchProductPrefix keeps trailing rest', () => {
  const m = matchProductPrefix('/en/toode/some-handle/extra', LOCALES, PREFIX)
  assert.equal(m?.handle, 'some-handle')
  assert.equal(m?.rest, '/extra')
  assert.equal(m?.base, '/en/toode/')
})

test('matchProductPrefix returns null for non-product path', () => {
  assert.equal(matchProductPrefix('/et/kategooriad/foo', LOCALES, PREFIX), null)
  assert.equal(matchProductPrefix('/toode/no-locale', LOCALES, PREFIX), null)
})

test('productHandleRedirectPath rewrites a renamed handle (et)', () => {
  assert.equal(
    productHandleRedirectPath('/et/toode/vevor-old-combo-abc001v0', LOCALES, PREFIX, MAP),
    '/et/toode/vevor-new-variant-abc001v0',
  )
})

test('productHandleRedirectPath rewrites a renamed handle (en)', () => {
  assert.equal(
    productHandleRedirectPath('/en/toode/another-old-handle', LOCALES, PREFIX, MAP),
    '/en/toode/another-new-handle',
  )
})

test('productHandleRedirectPath preserves trailing path', () => {
  assert.equal(
    productHandleRedirectPath('/et/toode/another-old-handle/reviews', LOCALES, PREFIX, MAP),
    '/et/toode/another-new-handle/reviews',
  )
})

test('productHandleRedirectPath returns null for unknown handle', () => {
  assert.equal(productHandleRedirectPath('/et/toode/live-handle', LOCALES, PREFIX, MAP), null)
})

test('productHandleRedirectPath returns null for non-product URL', () => {
  assert.equal(productHandleRedirectPath('/et/kategooriad/vevor-old-combo-abc001v0', LOCALES, PREFIX, MAP), null)
})

test('productHandleRedirectPath returns null when map is empty (0 reslugs → no-op)', () => {
  assert.equal(productHandleRedirectPath('/et/toode/vevor-old-combo-abc001v0', LOCALES, PREFIX, {}), null)
})
