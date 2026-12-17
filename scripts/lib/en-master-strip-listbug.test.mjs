import { stripListBug } from './en-master-strip-listbug.mjs';
let fails = 0;
function t(name, got, want) {
  const ok = got === want;
  console.log(`${ok ? '✓' : '✗'} ${name}`);
  if (!ok) { console.log(`   got : ${JSON.stringify(got)}`); console.log(`   want: ${JSON.stringify(want)}`); fails++; }
}

// 1. Klassikaline koma-loend "and" lõpuga
t('koma-loend and', stripListBug('Plyo Box, 12, 18, 24, and 76.2 cm (30 inches), 4-Piece').out,
  'Plyo Box, 12, 18, 24, and 30 inches, 4-Piece');

// 2. Slash-loend
t('slash-loend', stripListBug('Blade Set 7/10/14/16/40.6 cm (24 in)').out,
  'Blade Set 7/10/14/16/24 in');

// 3. "or" lõpuga
t('koma-loend or', stripListBug('available in 18.5, 21.3, or 56.6 cm (22.3 inches)').out,
  'available in 18.5, 21.3, or 22.3 inches');

// 4. ÜKSIK teisendus — EI puutu (pole loend-prefiksit)
t('üksik teisendus puutumata', stripListBug('The unit is 76.2 cm (30 inches) tall').out,
  'The unit is 76.2 cm (30 inches) tall');

// 5. Koma-kümnend EI tohi vallanduda ("0,6 cm" pole loend)
t('koma-kümnend kaitstud', stripListBug('fitted with 0,6 cm (0,25 inch) connectors').out,
  'fitted with 0,6 cm (0,25 inch) connectors');

// 6. Legit loend ILMA teisenduseta — EI puutu (pole "cm (")
t('imperiaal-loend puutumata', stripListBug('sizes 12, 18, 24, and 30 inches').out,
  'sizes 12, 18, 24, and 30 inches');

// 7. Sulus POLE imperiaal-ühikut (nt mitte-loend-bug) — EI puutu
t('sulg ilma imperiaal-ühikuta', stripListBug('rated 10, 20, 30.5 cm (foo bar)').out,
  'rated 10, 20, 30.5 cm (foo bar)');

// 8. mm ühik
t('mm loend', stripListBug('thickness 2, 4, 6, 203.2 mm (8 in) options').out,
  'thickness 2, 4, 6, 8 in options');

// 9. hits loendur
t('hits=0 kui pole', stripListBug('nothing here').hits, 0);
t('hits=1 kui üks', stripListBug('12, 18, 76.2 cm (30 in)').hits, 1);

// 9b. VALE-POSITIIV kaitse: 1-prefiksiline (mudeli-number, mitte mõõdu-loend) — EI puutu
t('mudeli-number FP kaitstud', stripListBug('Hubcaps for 2017-2023 Model 3, 45.7 cm (18 in)').out,
  'Hubcaps for 2017-2023 Model 3, 45.7 cm (18 in)');
t('1-prefiks üldiselt puutumata', stripListBug('width 40, 76.2 cm (30 in)').out,
  'width 40, 76.2 cm (30 in)');

// 10. Idempotentne (STRIP(STRIP(x)) === STRIP(x))
{
  const once = stripListBug('12, 18, 24, and 76.2 cm (30 inches)').out;
  const twice = stripListBug(once).out;
  t('idempotentne', twice, once);
}

console.log(fails === 0 ? '\n✅ KÕIK LÄBIS' : `\n❌ ${fails} FAIL`);
process.exit(fails === 0 ? 0 : 1);
