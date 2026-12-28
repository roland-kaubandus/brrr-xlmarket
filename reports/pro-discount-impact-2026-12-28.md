# PRO-allahindluse hinnamõju — VEVOR

- **Analüüsi kuupäev:** 2026-12-28 11:06
- **Tarnija:** vevor · yaml discount_value = **5.00%** (praegune)
- **Feed:** vevor-571-container.xlsx (allikas container-fresh, 0.3p vana), 14375 SKU hinnaga
- **Kataloog:** staatus=published, 20272 toodet hinnaga DB-s, neist feedis = 14317
- **Stsenaariumid:** 2.00% · 5.00%

> **READ-ONLY** — see analüüs EI MUUDA hindu. Valem: MAP ÷(1+0.22) ×(1−allahindlus) = kulu → ×markup = neto → ×1.24 = bruto.
> Marginaal% = 1 − 1/markup (sõltub astmest; allahindlus mõjutab astet band_variable=cost_net lähedal piiridele).

## Kokkuvõte (kogu kataloog)

| Allahindlus | Σ kulu (neto) | Σ kasum HOIAME HINNA | Σ kasum REPRICE | Σ hind REPRICE | hinna-muutus vs praegu |
|---|--:|--:|--:|--:|--:|
| **2.00%** | 2 136 751,14 € | 319 955,27 € | 393 928,17 € | 3 138 046,06 € | +3.01 pp |
| **5.00%** (praegune) | 2 071 340,42 € | 385 365,99 € | 385 341,35 € | 3 046 288,19 € | -0.00 pp |

- **Σ praegune bruto (poes):** 3 046 315,95 €
- **HOIAME HINNA** = kasum, kui PRO-tase on see, aga me EI muuda poe-hinda (marginaal-erosioon/võit praeguse hinna peal).
- **REPRICE** = kui arvutame hinnad selle allahindlusega ümber (marginaal taastub astme järgi, kliendi-hind muutub).

## Astmete kaupa — allahindlus 2.00%

| Aste (rule_id) | markup | marginaal% | tooteid | Σ kulu | Σ hind (reprice) |
|---|--:|--:|--:|--:|--:|
| tier-100-300 | 1.15 | 13.04% | 3852 | 626 601,15 € | 893 532,95 € |
| tier-300-800 | 1.15 | 13.04% | 1115 | 509 333,00 € | 726 308,92 € |
| tier-800-plus | 1.15 | 13.04% | 376 | 506 190,96 € | 721 828,40 € |
| tier-40-100 | 1.28 | 21.88% | 6402 | 420 186,79 € | 666 922,46 € |
| tier-15-40 | 1.40 | 28.57% | 2504 | 73 526,74 € | 127 642,98 € |
| tier-0-15 | 1.60 | 37.50% | 68 | 912,50 € | 1810,35 € |

## Astmete kaupa — allahindlus 5.00% (praegune)

| Aste (rule_id) | markup | marginaal% | tooteid | Σ kulu | Σ hind (reprice) |
|---|--:|--:|--:|--:|--:|
| tier-100-300 | 1.15 | 13.04% | 3729 | 608 696,19 € | 868 000,69 € |
| tier-300-800 | 1.15 | 13.04% | 1069 | 491 027,81 € | 700 205,68 € |
| tier-800-plus | 1.15 | 13.04% | 354 | 473 332,48 € | 674 972,24 € |
| tier-40-100 | 1.28 | 21.88% | 6384 | 417 920,72 € | 663 324,39 € |
| tier-15-40 | 1.40 | 28.57% | 2698 | 79 257,40 € | 137 591,20 € |
| tier-0-15 | 1.60 | 37.50% | 83 | 1105,82 € | 2193,99 € |

## Vahe: 2.00% → 5.00%

- **Kulu-vahe (Σ neto):** −65 410,72 € (odavam 5.00% juures)
- **Kasumi-vahe HOIAME HINNA:** 65 410,72 € — nii palju kasumit VÕIDAME, kui PRO-tase on 5.00% aga hinda ei muuda.
- **Hinna-vahe REPRICE:** −91 757,87 € Σ bruto — kui reprice'ime 5.00% juurde, kliendi-hinnad LANGEVAD kokku nii palju.

