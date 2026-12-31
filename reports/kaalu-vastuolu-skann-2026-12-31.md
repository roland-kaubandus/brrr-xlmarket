# Kaalu-vastuolu skänn — 2026-12-31

**Read-only skänn** (ei muutnud ühtegi toodet). Võrdleb struktuurset `metadata.specs.kaal.v` vs kirjelduses mainitud "Net Weight: … kg".

## Kokkuvõte

| Mõõdik | Arv |
|---|---|
| Tooteid spec-kaalu JA 'Net Weight' kirjeldusega | 7505 |
| Võrreldud (kirjeldusest kg loetav) | 6781 |
| **Vastuolu** (spec vs kirjeldus erineb >10% või >0,5 kg) | **131 (1.9%)** |
| Räpane spec-väärtus (ühik sees, nt '16.75 lb') | 4 |

## Juurpõhjus (muster)

Struktuurne `kaal.v` on sageli **tiitlist valesti püütud** — püüti suurim number, mis on tihti **max-koormus / tootmisvõimsus**, mitte netokaal. Näited:
- Elektriline haagise-käru: spec `1633 kg` = max haagisekaal tiitlist; tegelik netokaal `43,5 kg`.
- Kommerts-jäämasinad (12 tk): spec ≈ jäätootmisvõimsus (lbs→kg); tegelik netokaal ~25–45 kg.
- Mänguköök: spec `25 kg` vs netokaal `6,5 kg` (juba märgitud sisu-backfilli QC-märkmetes 2026-08-25).

**Tagajärg:** laokaalust/tarnekaalust sõltuvad funktsioonid (weight-surcharge, tarnehind, metric-et pealkiri) saavad vale sisendi. 131 toodet = 1,9% net-weight-kirjeldusega korpusest.

## Soovitus (EI tehtud — vajab GO)

- **Räpased 4** (ühik spec-väärtuses) → trivi-fix: parsida number + teisendada lbs→kg (feed-hook + backfill, HARD #5).
- **131 vastuolu** → eelista kirjelduse 'Net Weight' väärtust spec-i asemel, VÕI märgi spec ebausaldusväärseks ja ära kasuta kaalu-sõltuvates arvutustes ilma kinnituseta. Otsus Tarmole (võib olla ärikriitiline tarnehinnale).

## Täisnimekiri (131 vastuolu, suurima suhtelise erinevuse järjekorras)

| # | spec kg | kirjeldus kg | handle |
|---|---|---|---|
| 1 | 1633 | 43.5 | `vevor-electric-trailer-dolly-1633-kg-max-trailer-weight-272-kg-max-ton-wxddqyczlk36mhh10001v2` |
| 2 | 22.6 | 1.9 | `vevor-empty-sandbags-50-packs-40-x-66-cm-heavy-duty-sand-bags-sacks-wi-jbxsd16inch2an6cx001v0` |
| 3 | 164 | 24 | `vevor-1100w-electric-fruit-apple-crusher-sus304-freestanding-crushing-xgsnjld1100wndu32001v2` |
| 4 | 18.14 | 3.4 | `vevor-automatic-chicken-feeder-waterer-set-19-l-18-14-kg-rain-proof-ha-wsqtz5gal45l69mhi001v0` |
| 5 | 25 | 6.5 | `vevor-mud-kitchen-outdoor-mud-kitchen-for-kids-wood-outdoor-play-kitch-ncfjdk315inceau1j001v0` |
| 6 | 15.2 | 4.46 | `vevor-brochure-display-rack-4-tier-magazine-literature-display-stand-w-wjzsxldsdzjl4wa05001v0` |
| 7 | 85 | 25.6 | `vevor-power-cage-squat-rack-multifunctional-power-rack-bench-press-equ-lgxsdjbdaqg04rfa1001v0` |
| 8 | 120 | 36.5 | `vevor-commercial-ice-maker-300-lbs-day-ice-maker-machine-180-lbs-large-zhsku00000000000143` |
| 9 | 123 | 39.5 | `vevor-commercial-ice-maker-360-lbs-day-ice-maker-machine-180-lbs-large-zhsku00000000000144` |
| 10 | 125.1 | 41.6 | `vevor-commercial-ice-maker-440-lbs-day-ice-maker-machine-180-lbs-large-zhsku00000000000146` |
| 11 | 126 | 42.5 | `vevor-commercial-ice-maker-550-lbs-day-ice-maker-machine-180-lbs-large-zhsku00000000000148` |
| 12 | 126 | 42.5 | `vevor-commercial-ice-maker-400-lbs-day-ice-maker-machine-180-lbs-large-zhsku00000000000145` |
| 13 | 128 | 44.5 | `vevor-commercial-ice-maker-500-lbs-day-ice-maker-machine-180-lbs-large-zhsku00000000000147` |
| 14 | 133 | 49 | `vevor-far-infrared-wooden-sauna-room-home-sauna-spa-for-2-person-low-e-yhwmzsnf2rtsm1k2ev2` |
| 15 | 67.4 | 25.8 | `vevor-commercial-ice-maker-machine-450lbs-24h-ice-making-machine-with-zhsku00000000000114` |
| 16 | 60.9 | 25.4 | `vevor-commercial-ice-maker-machine-181-4-kg-24h-ice-making-machine-wit-zhsku00000000000183` |
| 17 | 60.9 | 25.4 | `vevor-commercial-ice-maker-machine-181-4-kg-24h-ice-making-machine-wit-zhsku00000000000184` |
| 18 | 60.9 | 25.4 | `vevor-commercial-ice-maker-machine-249-5-kg-24h-ice-making-machine-wit-zhsku00000000000185` |
| 19 | 60.9 | 25.4 | `vevor-commercial-ice-maker-machine-249-5-kg-24h-ice-making-machine-wit-zhsku00000000000186` |
| 20 | 35.8 | 15.6 | `vevor-magnetic-lid-lifter-dolly-600-kg-pulling-capacity-steel-dolly-wi-ycxpdtczh132wkowy001v0` |
| 21 | 4.2 | 1.9 | `vevor-salt-water-chlorinator-system-pool-chlorination-cell-fits-for-ha-ylscxt25000g8pj99v9` |
| 22 | 45.72 | 20.74 | `vevor-modular-interlocking-cushion-55-pack-30-x-30-cm-splicing-drainag-hzxsjdd1212yjt8w2v0` |
| 23 | 16.75 | 7.6 | `vevor-lawn-mower-tires-with-rim-13x5-6-tubeless-tractor-tires-2-pack-t-gcjlzzxlg13xlcxlgv0` |
| 24 | 45.4 | 20.8 | `vevor-5-tier-double-sided-rolling-bin-storage-rack-68-plastic-bins-dua-kydwlj202842f6rb2001v0` |
| 25 | 3.7 | 1.7 | `vevor-salt-water-chlorinator-system-pool-chlorination-cell-fits-for-ha-ylscxt15000gymnagv9` |
| 26 | 37 | 18 | `vevor-magnetic-rowing-machine-16-level-quiet-resistance-adjustable-fol-hcjczlxklyappu96w001v9` |
| 27 | 8.5 | 4.23 | `vevor-brochure-display-rack-narrow-6-tier-magazine-literature-display-wjzsxldsdzjls32si001v0` |
| 28 | 0 | 34 | `vevor-low-profile-floor-jack-3-ton-capacity-steel-racing-floor-jack-wi-dbqjdtz3tdgburle2001v0` |
| 29 | 0 | 5.3 | `vevor-mud-kitchen-outdoor-mud-kitchen-for-kids-wood-outdoor-play-kitch-ncfjdk30inchgpzx8001v0` |
| 30 | 2.48 | 1.24 | `vevor-ice-cooled-condiment-serving-container-6-compartments-chilled-se-lzdwfwqslsl6h47dq002v0` |
| 31 | 0 | 14 | `vevor-mud-kitchen-outdoor-mud-kitchen-for-kids-wood-outdoor-play-kitch-ncfjdk45inchnefde001v0` |
| 32 | 0 | 7.8 | `vevor-mud-kitchen-outdoor-mud-kitchen-for-kids-wood-outdoor-play-kitch-ncfzhk23inchql46k001v0` |
| 33 | 0 | 1.8 | `vevor-aerial-yoga-hammock-136-07-kg-load-aerial-silk-yoga-swing-with-n-ggdc2815mcshuqj1c001v0` |
| 34 | 1.44 | 44 | `vevor-men-s-military-tactical-boots-203-mm-combat-hiking-work-boots-li-zszx8inchhsmkm9kh001v0` |
| 35 | 4.11 | 2.1 | `vevor-shopping-baskets-4-pcs-21l-stackable-pe-plastic-grocery-baskets-dsbdgwl4pcshw85hm001v0` |
| 36 | 1.66 | 13.85 | `vevor-wood-slat-acoustic-panels-8-pcs-96-x-6-inch-wpc-accent-wooden-wa-wpcbtqbhxml95gdn0v0` |
| 37 | 1.66 | 13.85 | `vevor-wood-slat-acoustic-panels-8-pcs-96-x-6-inch-wpc-accent-wooden-wa-wpcbtqbyghl9earn5v0` |
| 38 | 1.66 | 13.85 | `vevor-wood-slat-acoustic-panels-8-pcs-96-x-6-inch-wpc-accent-wooden-wa-wpcbtqbygbl92kp7ev0` |
| 39 | 1.66 | 13.85 | `vevor-wood-slat-acoustic-panels-8-pcs-96-x-6-inch-wpc-accent-wooden-wa-wpcbtqbsyml9uwnp1v0` |
| 40 | 1.66 | 13.85 | `vevor-wood-slat-acoustic-panels-8-pcs-96-x-6-inch-wpc-accent-wooden-wa-wpcbtqbblml9c3272v0` |
| 41 | 1.66 | 13.85 | `vevor-wood-slat-acoustic-panels-8-pcs-96-x-6-inch-wpc-accent-wooden-wa-wpcbtqbhhtmlc85qhv0` |
| 42 | 2.9 | 17.4 | `vevor-6-pack-folding-chairs-foldable-plastic-chairs-with-heavy-duty-me-jszdysljs6bzvwq75001v0` |
| 43 | 0.335 | 2 | `vevor-washable-underpads-34-x-36-inch-reusable-bed-pads-super-absorben-zfxdz6pcszxkt90lkv0` |
| 44 | 0.68 | 4 | `vevor-tree-climbing-spikes-set-height-adjustable-tree-climbing-gear-wi-xpszzzhkqmfh3m41q002v0` |
| 45 | 15 | 8.25 | `vevor-mud-kitchen-outdoor-mud-kitchen-for-kids-wood-outdoor-play-kitch-ncfjdk30inch4ir3y001v0` |
| 46 | 30 | 16.78 | `vevor-magnetic-rowing-machine-16-level-quiet-resistance-adjustable-fol-hcjczjcklyap6fwn8001v9` |
| 47 | 0.51 | 2.2 | `vevor-pool-cue-4-pieces-pool-stick-1473-2mm-canadian-maple-wood-billia-mstqgmsgfm58wzgez001v0` |
| 48 | 0.538 | 2.18 | `vevor-pool-cue-1447-8mm-jointed-snooker-cue-snooker-cues-stick-with-ex-snkgsnkgblm5e09i0001v0` |
| 49 | 3.4 | 13.6 | `vevor-4-pack-folding-chairs-foldable-leather-chairs-with-heavy-duty-me-jszdypgjs4bzll6up001v0` |
| 50 | 3.4 | 13.6 | `vevor-4-pack-folding-chairs-foldable-leather-chairs-with-heavy-duty-me-jszdypgjs4bzvqh4w001v0` |
| 51 | 2.9 | 11.6 | `vevor-4-pack-folding-chairs-foldable-plastic-chairs-with-heavy-duty-me-jszdysljs4bzebn6x001v0` |
| 52 | 45 | 25.9 | `vevor-medical-exam-table-wooden-framed-medical-examination-bed-physica-jctjctsgkkmzmzb6x001v0` |
| 53 | 11.34 | 6.54 | `vevor-dog-ramp-for-cars-160-x-43-2-cm-folding-pet-ramps-for-medium-lar-jshwzdscwaqp39zkl001v0` |
| 54 | 0.538 | 1.84 | `vevor-pool-cue-1447-8mm-jointed-snooker-cue-snooker-cues-stick-with-ex-snkgsnkgblm573ux5001v0` |
| 55 | 45.3592 | 26.6 | `vevor-jeep-tube-doors-4-door-compatible-with-2018-2026-jeep-wrangler-j-jpc4mcxbbhcsnbu5j001v0` |
| 56 | 62 | 36.5 | `vevor-commercial-ice-maker-machine-300lbs-24h-ice-making-machine-with-zhsku00000000000111` |
| 57 | 42.5 | 25.8 | `vevor-commercial-ice-maker-machine-400lbs-24h-ice-making-machine-with-zhsku00000000000113` |
| 58 | 42.5 | 25.8 | `vevor-commercial-ice-maker-machine-550lbs-24h-ice-making-machine-with-zhsku00000000000116` |
| 59 | 21.4 | 13 | `vevor-electric-hydraulic-rebar-bender-1500w-portable-rebar-bending-mac-stgjwqjxdysd22m11v2` |
| 60 | 22.94 | 14 | `vevor-electric-hydraulic-rebar-bender-1500w-portable-rebar-bending-mac-stgjwqjxdysd25m11v2` |
| 61 | 13.6 | 35.4 | `vevor-7-tier-rolling-bin-storage-rack-26-organizer-bins-bin-rack-stora-kydwlj144856z2tcr001v0` |
| 62 | 11.73 | 7.3 | `vevor-electric-hydraulic-rebar-cutter-1000w-portable-rebar-cutter-cutt-gjqdjqx16mmlanfzxv2` |
| 63 | 4.1 | 10.3 | `vevor-shopping-baskets-20-pcs-21l-stackable-pe-plastic-grocery-baskets-dsbdgwl20pcsqd1ut001v0` |
| 64 | 20 | 12.5 | `vevor-electric-hydraulic-rebar-bender-1500w-portable-rebar-bending-mac-stsddgjwqj20yztk6v2` |
| 65 | 70 | 44.5 | `vevor-commercial-ice-maker-machine-500lbs-24h-ice-making-machine-with-zhsku00000000000115` |
| 66 | 14 | 9 | `vevor-electric-hydraulic-rebar-cutter-1000w-portable-rebar-cutter-cutt-gjqdjqx20mmlnzlynv2` |
| 67 | 20 | 12.9 | `vevor-shopping-baskets-12-pcs-22l-stackable-metal-grocery-baskets-with-dsbdgwl12pcs3hzt0001v0` |
| 68 | 0.83 | 1.84 | `vevor-914mm-linear-shower-drain-offset-with-tile-insert-cover-brushed-xxpsgbxgysczdjth1v0` |
| 69 | 14.4 | 9.3 | `vevor-electric-hydraulic-rebar-cutter-1500w-portable-rebar-cutter-cutt-gjqdjqx22mml1acn8v2` |
| 70 | 3.58 | 7.9 | `vevor-25-ft-7-62-m-6awg-16-mm-premium-electrical-power-cable-extension-bxsdyxsoowdlnpkff001v8` |
| 71 | 5.76 | 12.7 | `vevor-racing-wheel-stand-adjustable-foldable-simulator-stand-for-logit-xxzjxxfgcg00ehkmt001v0` |
| 72 | 0.626 | 1.38 | `vevor-610mm-linear-shower-drain-offset-with-tile-insert-cover-brushed-xxpsgbxgysczyzv0uv0` |
| 73 | 12.8 | 28.2 | `vevor-portable-diesel-tank-220l-capacity-10-gpm-flow-rate-fuel-tank-wi-cyxcy58galxk2q372001v9` |
| 74 | 0.73 | 1.6 | `vevor-610mm-linear-shower-drain-with-square-pattern-grate-brushed-304-xxpsgbxghsckfxqt9v0` |
| 75 | 12.34 | 8 | `vevor-electric-hydraulic-rebar-cutter-1000w-portable-rebar-cutter-cutt-gjqdjztxhws17iqprv2` |
| 76 | 39.5 | 25.8 | `vevor-commercial-ice-maker-machine-360lbs-24h-ice-making-machine-with-zhsku00000000000112` |
| 77 | 45.4 | 29.7 | `vevor-jeep-tube-doors-4-door-compatible-with-2007-2018-jeep-wrangler-j-jpc4mcxjeepwlpma2001v0` |
| 78 | 4.2 | 8.4 | `vevor-2-pack-sound-dampening-blankets-2438-x-2032-mm-extra-large-sound-dcbyt96x80in2ufby001v0` |
| 79 | 8.2 | 5.5 | `vevor-led-grow-light-300w-full-spectrum-dimmable-high-yield-samsung-2b-lzbzwsz320w23dgh5v2` |
| 80 | 15 | 10.1 | `vevor-mud-kitchen-outdoor-mud-kitchen-for-kids-wood-outdoor-play-kitch-ncftpk315incxmvgf001v0` |
| 81 | 18 | 34 | `vevor-8-tier-rolling-bin-storage-rack-26-organizer-bins-bin-rack-stora-kydwlj143663rt5s1001v0` |
| 82 | 52.35 | 35.75 | `vevor-power-trowel-610-mm-concrete-finishing-machine-with-float-pan-5-rydlmd22inchjqpiq001v0` |
| 83 | 33.6 | 23 | `vevor-electric-hydraulic-rebar-bender-2000w-portable-rebar-bending-mac-stsddgjwqj323lw7zv2` |
| 84 | 15 | 10.3 | `vevor-wall-safe-3-tier-hidden-wall-mounted-safe-with-password-key-q235-bgbxj4145625le5k9001v9` |
| 85 | 5.75 | 4 | `vevor-electric-rebar-cutter-1100w-portable-rebar-cutter-cutting-up-to-ddgjqgj1100wrosksv2` |
| 86 | 108.5 | 75.5 | `vevor-far-infrared-wooden-sauna-room-home-sauna-spa-for-2-person-low-e-yhwmzsnf2rtsr6juxv2` |
| 87 | 84 | 58.9 | `vevor-commercial-slushy-ice-machine-3-x-15-l-slushy-ice-machine-800-w-sy45l800w220val8qv2` |
| 88 | 1.5 | 2.6 | `vevor-stadium-seat-folding-bleacher-chair-with-back-support-and-thick-bxtygzy1pcslujqui001v0` |
| 89 | 1.5 | 2.6 | `vevor-stadium-seat-folding-bleacher-seat-with-back-support-thick-cushi-bxtygzy2pcslv1mcq001v0` |
| 90 | 64 | 45 | `vevor-slush-frozen-drink-machine-2x15l-tank-commercial-margarita-machi-sy15l800w220vf2ryv2` |
| 91 | 22.53 | 16 | `vevor-electric-hydraulic-rebar-cutter-2000w-portable-rebar-cutter-cutt-gjqdjqx25mmla0c7xv2` |
| 92 | 4.99 | 3.55 | `vevor-pool-storage-bin-c-rolling-pool-float-storage-organizer-with-sid-yccwkslzj473ktrpu001v0` |
| 93 | 26.3 | 18.8 | `vevor-electric-hydraulic-rebar-cutter-2000w-portable-rebar-cutter-cutt-gjqdjlhjqx28h1fblv2` |
| 94 | 4.09 | 6.8 | `vevor-shopping-baskets-12-pcs-21l-stackable-pe-plastic-grocery-baskets-dsbdgwl12pcstcuj7001v0` |
| 95 | 18.15 | 13 | `vevor-electric-hydraulic-rebar-cutter-1000w-portable-rebar-cutter-cutt-gjqdjztxsts2pdzwav2` |
| 96 | 18.1 | 29.75 | `vevor-7-tier-rolling-bin-storage-rack-22-organizer-bins-bin-rack-stora-kydwlj143656kaoel001v0` |
| 97 | 18.1 | 29.75 | `vevor-7-tier-rolling-bin-storage-rack-24-organizer-bins-bin-rack-stora-kydwlj1436568uzva001v0` |
| 98 | 10 | 7.2 | `vevor-commercial-deep-fryer-12l-electric-fryer-5000w-twin-basket-yb-82-yb-82dzl000000001v2` |
| 99 | 44.06 | 32 | `vevor-patio-gazebo-for-6-8-person-10-x-10-ft-backyard-gazebo-with-mosq-tyltzz10x10ftv427v0` |
| 100 | 30.6 | 22.59 | `vevor-pool-safety-cover-13x23-ft-in-ground-pool-cover-charcoal-pvc-poo-yycm4x7mwyms00001v0` |
| 101 | 20.2 | 15 | `vevor-electric-hydraulic-rebar-cutter-1350w-portable-rebar-cutter-cutt-gjqdjztxsts2wk961v2` |
| 102 | 36.29 | 27.1 | `vevor-power-cage-squat-rack-multifunctional-power-rack-home-gym-streng-lgxsdjdaqg0045gq4001v0` |
| 103 | 4.11 | 6.2 | `vevor-shopping-baskets-12-pcs-21l-stackable-pe-plastic-grocery-baskets-dsbdgwl12pcszbuya001v0` |
| 104 | 13.6 | 20.4 | `vevor-7-tier-rolling-bin-storage-rack-24-small-bins-bin-rack-storage-s-kydwlj7c1424otgjl001v0` |
| 105 | 88.5 | 67 | `vevor-far-infrared-wooden-sauna-room-home-sauna-spa-for-1-to-2-person-yhwmzsnf12rt6y80mv2` |
| 106 | 9.07 | 6.9 | `vevor-oval-storage-ottoman-bench-foldable-teddy-fleece-end-of-bed-benc-bywszykzdk40bi0go001v0` |
| 107 | 32.6 | 25 | `vevor-electric-hydraulic-rebar-cutter-2300w-portable-rebar-cutter-cutt-gjqdjlhjqx32xkkr0v2` |
| 108 | 45.4 | 35 | `vevor-jeep-tube-doors-4-door-compatible-with-2018-2026-jeep-wrangler-j-jpc4mcxwxbztjnfym001v0` |
| 109 | 23.3 | 18 | `vevor-gas-concrete-power-screed-6ft-8ft-11ft-aluminum-board-straight-e-dlshntfz135hwz9bsv0` |
| 110 | 4 | 3.1 | `vevor-led-grow-light-150w-full-spectrum-dimmable-high-yield-samsung-2b-lzb150w21220vn9ehv2` |
| 111 | 3.2 | 4.5 | `vevor-kick-scooter-for-kids-ages-8-teens-adults-2-wheel-toddler-scoote-jthbc2l8inchmejzi001v0` |
| 112 | 3.2 | 4.5 | `vevor-kick-scooter-for-kids-ages-8-teens-adults-2-wheel-toddler-scoote-jthbc2l8inchdq0i0001v0` |
| 113 | 31.33 | 24.5 | `vevor-electric-hydraulic-rebar-cutter-1700w-portable-rebar-cutter-cutt-gjqdjztxsts2nkvyjv2` |
| 114 | 18.1 | 24.1 | `vevor-7-tier-rolling-bin-storage-rack-18-organizer-bins-bin-rack-stora-kydwlj7c1427fd0f5001v0` |
| 115 | 2.5 | 3.26 | `vevor-tree-climbing-spikes-set-height-adjustable-tree-climbing-gear-wi-xpszzzhkjcksujvzx002v0` |
| 116 | 3.5 | 4.5 | `vevor-kick-scooter-for-kids-ages-8-teens-adults-2-wheel-toddler-scoote-jthbc2l8inchnrf07001v0` |
| 117 | 5 | 4.1 | `vevor-led-grow-light-200w-full-spectrum-dimmable-high-yield-samsung-2b-lzbzwsz210w22pvc8v2` |
| 118 | 3.6 | 3 | `vevor-4-to-4-5-inch-radon-mitigation-fan-system-quiet-260-cfm-radon-mi-dfsdj4inch26wnzbvv2` |
| 119 | 3.6 | 3 | `vevor-4-to-4-5-inch-radon-mitigation-fan-system-quiet-190-cfm-radon-mi-dfsdj4inch19vrdptv2` |
| 120 | 6 | 5 | `shampoo-bowl-black-abs-plastic-salon-and-spa-hair-sink-beauty-schsfxabsslxfp001v0` |
| 121 | 13.6 | 17 | `vevor-5-tier-rolling-bin-storage-rack-12-organizer-bins-bin-rack-stora-kydwlj5c1427v8rw0001v0` |
| 122 | 3.6 | 4.5 | `vevor-kick-scooter-for-kids-ages-8-teens-adults-2-wheel-toddler-scoote-jthbc2l8inchn9aoi001v0` |
| 123 | 22.6 | 19.2 | `vevor-empty-sandbags-500-packs-40-x-66-cm-heavy-duty-sand-bags-sacks-w-jbxsd14inch2b7230001v0` |
| 124 | 15 | 12.8 | `vevor-coffee-table-modern-faux-marble-coffee-table-2-tier-rectangle-ce-jskfzkfssntmtdtkl001v0` |
| 125 | 4.2 | 3.6 | `vevor-4-to-4-5-inch-radon-fan-installation-kit-quiet-260cfm-radon-miti-dfstj4inch26m7keav2` |
| 126 | 4.2 | 3.6 | `vevor-4-to-4-5-inch-radon-fan-installation-kit-quiet-190cfm-radon-miti-dfstj4inch19vk5ckv2` |
| 127 | 4.2 | 3.6 | `vevor-4-to-3-5-inch-radon-fan-installation-kit-quiet-260cfm-radon-miti-dfstj4inch267v2hbv2` |
| 128 | 5.67 | 6.7 | `vevor-end-table-2-tier-square-side-table-with-open-storage-shelves-mod-tybzfxtmkfs2tsd5g001v0` |
| 129 | 4.6 | 4 | `vevor-6-to-4-5-inch-radon-fan-installation-kit-quiet-380cfm-radon-miti-dfstj6inch38v4lndv2` |
| 130 | 4.7 | 4.1 | `vevor-3-pcs-drop-over-cable-cover-ramp-100-x-13-x-2-cm-907-kg-axle-loa-xkcdlbhqrsxxjydbdv0` |
| 131 | 3.2 | 3.74 | `vevor-pex-pipe-expander-tool-kit-manual-tubing-expansion-tool-for-9-52-pqgkgqsdggkgqhsok001v0` |

## Räpased spec-väärtused (4)

| spec_raw | handle |
|---|---|
| `16.75 lb` | `vevor-lawn-mower-tires-with-rim-13x5-6-tubeless-tractor-tires-2-pack-t-gcjlzzxlg13xlcxlgv0` |
| `45.72 lbs` | `vevor-modular-interlocking-cushion-55-pack-30-x-30-cm-splicing-drainag-hzxsjdd1212yjt8w2v0` |
| `23,21 kg` | `vevor-modular-interlocking-cushion-55-pack-30-x-30-cm-splicing-drainag-hzxsjdd1212ymi824v0` |
| `21,1 kg` | `vevor-modular-interlocking-cushion-50-pack-30-x-30-cm-splicing-drainag-hzxsjdd1212yaa9j2v0` |
