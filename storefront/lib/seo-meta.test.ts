// Jooksuta: node --test --experimental-strip-types lib/seo-meta.test.ts
// Testib SEO meta SSoT-i (lib/seo-meta.ts) — kategooria + toote generateMetadata
// jagatud transform. P5 (2026-12-14): meta-description >160 tähte (Google kärbib) +
// kategooria title topelt-saba "— XLmarket | XLmarket". See test lukustab käitumise.
import { test } from "node:test"
import assert from "node:assert/strict"
import { stripHtml, truncateAtSentence, metaDescription, clampTitle, META_DESC_MAX } from "./seo-meta.ts"

test("stripHtml: eemaldab märgendid + normaliseerib tühiku", () => {
  assert.equal(stripHtml("<p>Tere  <b>maailm</b></p>"), "Tere maailm")
  assert.equal(stripHtml("rida1\n\nrida2"), "rida1 rida2")
})

test("truncateAtSentence: lühike tekst jääb puutumata", () => {
  assert.equal(truncateAtSentence("Lühike lause.", 155), "Lühike lause.")
})

test("truncateAtSentence: eelistab LAUSE-piiri (. ) akna sees (1. lause ≥70)", () => {
  const txt = "Esimene lause on siin ja see on piisavalt pikk et ületada seitsekümmend tähemärki kindlasti. Teine lause on omakorda väga pikk ja läheb kindlasti kaugelt üle saja viiekümne viie tähemärgi piiri, nii et jääb tulemusest välja."
  const out = truncateAtSentence(txt, 155)
  assert.equal(out, "Esimene lause on siin ja see on piisavalt pikk et ületada seitsekümmend tähemärki kindlasti.")
  assert.ok(out.length <= 155)
})

test("truncateAtSentence: lühike 1. lause + mahtuv 2. lause → kaasab MÕLEMAD (Tarmo <70)", () => {
  // 1. lause "Lühike algus." = 13 tähte (<70) → ei peatu seal; 2. lause mahub ≤155 → kaasa.
  const txt = "Lühike algus. Siit leiad kvaliteetsed abivahendid igapäevaseks liikumiseks kodus ja väljas. Kolmas lause läheb aga kaugelt üle saja viiekümne viie tähemärgi piiri."
  const out = truncateAtSentence(txt, 155)
  assert.equal(out, "Lühike algus. Siit leiad kvaliteetsed abivahendid igapäevaseks liikumiseks kodus ja väljas.")
  assert.ok(out.length >= 70 && out.length <= 155)
})

test("truncateAtSentence: lühike 1. lause + 2. lause EI mahu → sõna-täidis, EI stub (Tarmo <70)", () => {
  // 1. lause "Liikumisabi." = 12 (<70); 2. lause ulatub üle 155 → ei tagasta 12-täht stubi,
  // vaid täidab sõna-ohutult + ellips.
  const txt = "Liikumisabi. Siit leiad lai valik kvaliteetseid abivahendeid mis toetavad iseseisvat ja turvalist liikumist nii kodus kui väljas ning sobivad eakatele ja taastujatele."
  const out = truncateAtSentence(txt, 155)
  assert.ok(out.length >= 70, `liiga lühike stub: ${out.length}`)
  assert.ok(out.length <= 156)
  assert.ok(out.endsWith("…"))
  assert.ok(!/\s$/.test(out.slice(0, -1)))
})

test("truncateAtSentence: lausepiirita → sõna-piir + ellips, EI lõika keset sõna", () => {
  const txt = "Liikumisabi kategoorias leiad abivahendid mis toetavad iseseisvat ja turvalist liikumist kodus ja väljas ning aitavad säilitada mobiilsust pikaajaliselt ka rasketes oludes"
  const out = truncateAtSentence(txt, 155)
  assert.ok(out.length <= 156, `pikkus ${out.length}`)
  assert.ok(out.endsWith("…"))
  assert.ok(!/\s$/.test(out.slice(0, -1)), "ei tohi olla rippuvat tühikut enne ellipsit")
  // viimane täht enne ellipsit pole kirjavahemärk
  assert.ok(!/[.,;:!?–—-]…$/.test(out))
})

test("metaDescription: kärbib KIRJELDUSE lause-piiril (Variant 1)", () => {
  const txt = "Esimene lause on siin ja see on piisavalt pikk et ületada seitsekümmend tähemärki kindlasti. Teine lause on omakorda väga pikk ja läheb kindlasti kaugelt üle saja viiekümne viie tähemärgi piiri, nii et jääb tulemusest välja."
  const out = metaDescription(txt, "fb")
  assert.equal(out, "Esimene lause on siin ja see on piisavalt pikk et ületada seitsekümmend tähemärki kindlasti.")
  assert.ok(out.length <= META_DESC_MAX)
})

test("metaDescription: pikk kirjeldus → kärbitud ≤155", () => {
  const longDesc = "A".repeat(300)
  const out = metaDescription(longDesc, "fb")
  assert.ok(out.length <= META_DESC_MAX + 1)
})

test("metaDescription: kirjeldus puudub → fallback", () => {
  assert.equal(metaDescription("", "fallback-tekst"), "fallback-tekst")
  assert.equal(metaDescription(undefined, "fallback-tekst"), "fallback-tekst")
  assert.equal(metaDescription("   ", "fallback-tekst"), "fallback-tekst")
})

test("metaDescription: strip HTML kirjeldusest", () => {
  assert.equal(metaDescription("<b>Lühike kirjeldus siin.</b>", "fb"), "Lühike kirjeldus siin.")
})

test("clampTitle: lühike nimi jääb puutumata (template lisab saba)", () => {
  assert.equal(clampTitle("Liikumisabi"), "Liikumisabi")
})

test("clampTitle: EI lisa brändi (väldib topelt-saba) — tagastab ainult nime", () => {
  // Enne: kategooria tagastas "Liikumisabi — XLmarket" + template "%s | XLmarket"
  // → "Liikumisabi — XLmarket | XLmarket". clampTitle tagastab ainult nime.
  const out = clampTitle("Liikumisabi")
  assert.ok(!out.includes("XLmarket"))
})

test("clampTitle: pikk nimi kärbitakse nii et nimi+' | XLmarket' ≤ 60", () => {
  const longName = "Väga pikk kategooria nimi mis kindlasti ületab kuuekümne tähemärgi piiri koos saidinimega"
  const out = clampTitle(longName)
  assert.ok((out + " | XLmarket").length <= 60, `renderdatud title ${(out + " | XLmarket").length}`)
  assert.ok(out.endsWith("…"))
})
