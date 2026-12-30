# GRAB-BAG — "pärast launch'i" checklist (64 kõrge-kindlusega L3)

**Koostatud:** 2026-12-30 · **Allikas:** `reports/grabbag-judge-taisnimekiri.md` (claude-opus-4-8, 2026-12-28)

## Skoop ja põhimõte

- **Täis-GRAB nimekiri:** 160 L3 (🔴 kõrge 74 · 🟠 kesk 84 · 🟡 madal 2).
- **ENNE cutover'it (eraldi, GO ootel):** 🔴 **tipp-10 toodete arvu järgi = 320 toodet** (Raamaturiiulid, Kaugjuhitavad mänguasjad, Trummikomplektid, Mütsi/kruusipressid, Pillitarvikud, Lihalõikurid, Keelpillid, Veini/siidripressid, Mullaharimine, Tasakaalumänguasjad).
- **SEE checklist = ülejäänud 64 🔴 kõrge** (74 − 10). Tehakse **pärast launch'i** partiidena.
- **🟠 kesk (84) + 🟡 madal (2) EI OLE siin** — madalam kindlus, LLM mittedeterministlik → inimene vaatab üle hiljem, mitte auto-planeeritud. (Grab-bag = WARN, mitte FAIL — KATEGOORIA-PAIGUTUSE metoodika.)

## Metoodika igal split'il (KATEGOORIA-PAIGUTUSE reeglid, kohustuslik)

Iga rida läbib: **SAMM 0** (kaardista terve tüübi-pere üle kõigi mainide) → **DUP-värav** (kas siht-L3 juba olemas?) → **VARIANT vs ERI TÜÜP** (väljund otsustab) → uue L3 **täielikkus-värav** (pilt + ET/EN nimi + slug + SEO + nav + Meili) → `inv-taxonomy` → `lock-harness pre/post` → `merge-judge` (üle-fragmenteerimise revert-kaitse) → **4-sammu deploy** → Telegram + undo (`classifier-undo <batch>`). **Jääk-L3 rekursiivne re-judge, kuni CLEAN.**

## Partiide ajakava

> **Kuupäevad ankurdatakse cutover-kuupäeva järgi** (praegu kinnitamata — **kontrollimata**). "Launch" = xlmarket.ee cutover-päev. Partii = ~1 nädal. Maini kaupa grupeeritud, et terve teema saaks korraga tehtud.

### Partii 1 — Launch + 1 nädal · Tööriistad ja tarvikud + Ladu (11)
1. Padrunvõtmete komplektid (pcat_t3f_1_3) · n=24 — crowfoot vs socket sets
2. Betoonisilurid ja -hõõrutid (pcat_1screed) · n=24 — silurid vs power trowel-hõõrutid
3. Survepesuri voolikud ja otsakud (pcat_1surv1) · n=17 — voolikud/poolid vs vardad/püstol
4. Poltide ja mutrite komplektid (pcat_t3f_1_17) · n=14 — kinnituskomplektid vs keermekontrollijad
5. Keskkonna- ja õhukvaliteedi-mõõturid (pcat_11env) · n=11 — EMF | õhk+CO2 | temp/IR | radoon
6. Akupuurvasarad (pcat_t3f_3_6) · n=10 — puurvasarad vs löökmutrikeerajad
7. Toru-keermestajad ja -lõikurid (pcat_t3g_15_1) · n=12 — lõikurid vs keermestajad
8. Poleerimismasinad (pcat_t3f_2_6) · n=9 — põranda/auto/ehte/betoon
9. Külmaaine-manomeetrid ja laadimiskaalud (pcat_es_10x1_17) · n=8 — manomeetrid vs kaalud
10. Puuri- ja kruvikeerajaotsikute komplektid (pcat_t3f_9_16) · n=8 — puuri/kruvi vs mutrikeeraja
11. Pakkimis- ja sidumismasinad (pcat_1pack) · n=19 — sidumismasinad vs teibidosaatorid vs klammerdaja

### Partii 2 — Launch + 2 nädalat · Sport ja vaba aeg + Suurköögiseadmed (11)
12. Jalgpalli viske- ja treeningvõrgud (pcat_sp12o4) · n=22 — throwing nets vs rebounders
13. Jalgpalliväravad (pcat_el_12x1_3) · n=20 — soccer vs lacrosse vs hockey
14. Tennise pallimasinad ja -korvid (pcat_el_12x1_24) · n=18 — hopperid vs masinad vs savikettaheitjad
15. Lauamängud ja malekomplektid (pcat_el_12x1_31) · n=12 — malekomplektid vs mängulauad (mööbel)
16. Ronimisköied (pcat_el_12x1_21) · n=10 — dünaamiline vs arboristi vs utiliitköis
17. Muru- ja õuemängud (pcat_el_12x1_17) · n=9 — Bocce vs Cornhole
18. Joogamatid ja treeningmatid (pcat_el_12x3_7) · n=9 — joogamatid vs headstand bench
19. Treeningmanekeenid ja -kilbid (pcat_el_12x1_37) · n=8 — manekeenid vs savituvi-wobbler
20. Golfi löögi- ja puttimismatid (pcat_12gmat) · n=8 — hitting vs putting
21. Konserveerimistarvikud (pcat_ks_5x2_10) · n=10 — fermentatsioon vs vesivann-konserveerimine
22. Fritüüriõli filtreerimistarvikud (pcat_ks_5x2_25) · n=8 — filterpaber vs filtreerimismasin

### Partii 3 — Launch + 3 nädalat · Meditsiin + Tervis/hooldus/ilu (10)
23. Haiglavoodid ja madratsid (pcat_f4_16x2_1) · n=14 — voodid vs madratsid
24. Kõndimiskepid ja -raamid (pcat_f4_16x1_4) · n=14 — walkerid vs kargud vs kepid
25. Vee kvaliteedi mõõturid (pcat_t3f_14_3) · n=13 — mõõteseadmed vs kalibratsioonilahused
26. Elektrilised liikumisskuutrid (pcat_f4_16x1_3) · n=13 — skuutrid vs tagakorvid (tarvik)
27. Inkontinentsitooted (pcat_f4_16x2_4) · n=12 — kehal kantavad vs voodialused
28. Meditsiinilised simulatsioonivahendid (pcat_f4_16x2_5) · n=9 — mannekeenid vs flebotoomia-kitid
29. Juuksehooldus- ja stiiliseadmed (pcat_f4_15x1_5) · n=21 — kuivatus/sirgendus/lokkimine/aurutus
30. Salongimööbel (pcat_f4_15x3_2) · n=11 — istmed vs tööjaamad vs kärud
31. Rinnapumbad ja -tarvikud (pcat_15rinp) · n=10 — pumbad vs kotid
32. Beebitoolid ja -lamamistoolid (pcat_f4_15x2_5) · n=8 — beebikiiged vs söögitoolid

### Partii 4 — Launch + 4 nädalat · Reklaami/trüki + Peoinventar + Muusika + Hobi (10)
33. Lasertorud ja toiteplokid (pcat_f4_13x1_2) · n=19 — CO2 torud vs toiteplokid
34. Nööbi- ja märgitarvikud ning toorikud (pcat_e2_buttonbadgesuppliesandbl) · n=17 — toorikud vs vormid
35. Stantsimis- ja reljeefpressimismasinad (pcat_f4_13xtex_14) · n=14 — masinad vs dies/kulumaterjal
36. Nahalõikus- ja pressimismasinad (pcat_f4_13x1_16) · n=14 — masinad vs cutting plates
37. Kuumpressi tarvikud ja töölauad (pcat_f4_13xtex_3) · n=10 — lauad vs vinüülirullide kärud
38. Peomängud (pcat_sp20pg) · n=11 — beer pong lauad vs täispuhutavad märklauad
39. Sädeme- ja suitsuefektimasinad (pcat_mu_2_3) · n=11 — Cold Spark vs LED Par valgustid
40. Vaht- ja lumemasinad (pcat_12peo) · n=10 — vahumasinad vs lumemasinad
41. Vinüülplaatide hoiustamine (pcat_mu_2_2) · n=18 — meediakapid vs plaadimängija-alused
42. Küünla- ja seebivalmistus (pcat_25kynal) · n=8 — seebilõikurid vs vahasulatajad

### Partii 5 — Launch + 5 nädalat · Mööbel + Aed + Ehitus + Büroo (11)
43. Laste toolid ja istmed (pcat_mv_6x7_6) · n=21 — sensoortoolid vs wobble vs kõrged söögitoolid
44. Köögiriiulid ja -kapid (pcat_mv_6x2_8) · n=15 — sahvrikapid vs bakers rack'id
45. Lauasahtlid ja -alused (pcat_mv_6x3_10) · n=10 — väljatõmbesahtlid vs klaviatuurialused
46. Väravad ja väravakomplektid (pcat_es_9x4_8) · n=13 — väravad vs nurgaklambrid (tarvik)
47. Muruharjad ja pühkijad (pcat_t3a_5_9) · n=12 — harjad vs varuosad (kulumaterjal)
48. Rehad (pcat_t3a_1_8) · n=11 — landscape/rock rehad vs lehtede rehad
49. Vaibaalused ja aluskatted (pcat_es_9x1_3) · n=23 — vaibaalused vs põranda-aluskatted
50. Tee- ja sõidutee märgistused (pcat_t3a_6_5) · n=19 — fiiberpost-markerid vs solaartuled
51. Kipsplaaditöö tarvikud (pcat_es_9x11_6) · n=9 — võrklint (kulumaterjal) vs stilts (tööriist)
52. Raamatu- ja raamatukogukärud (pcat_21bookcart) · n=17 — kärud vs redelid
53. Raha- ja mündiloendusmasinad (pcat_mv_6x3_12) · n=11 — rahalugejad vs mündisorteerijad

### Partii 6 — Launch + 6 nädalat · Auto + Garaaž + Kodumasinad + muud (11)
54. Heitgaasi- ja väljalaskesüsteemid (pcat_ag2_3x4_7) · n=18 — torustik/otsikud/manifold/cutout
55. Vintsi trossid ja taasteplokid (pcat_ag2_3x1_13) · n=14 — snatch block'id vs trossid
56. Veoauto kasti tarvikud (pcat_a3k) · n=11 — headache rack/lastisahtel/rattapadi/matt
57. Garaažiukse osad ja vedrud (pcat_ag2_2_uks) · n=22 — tihendid vs väändevedrud
58. Induktsioonkuumutid (pcat_ag2_2x1_19) · n=12 — seadmed vs poolid (kulumaterjal)
59. Toidukuivatid ja külmkuivatid (pcat_ks_4x1_4) · n=13 — toidukuivatid vs vaakum-külmkuivatid
60. Elektrilised soojendustekid ja -madratsikaitsed (pcat_4heat) · n=10 — jalasoojendajad vs tekid
61. Akvaariumifiltrid (pcat_lp_5_3) · n=17 — kanisterfiltrid vs filtrisüdamikud
62. Elektrikarjused ja tarvikud (pcat_ag_2_1) · n=10 — energizerid vs traat/lint
63. Kaminarestid ja puuhoidjad (pcat_10kamgrate) · n=10 — restid vs puuhoidjad
64. Mängumajad ja telgid (pcat_el_12x2_10) · n=21 — sisetelgid vs õues puidust mängumajad

## Kokku

| Partii | Nädal | Mainid | L3 |
|--------|-------|--------|----|
| 1 | Launch +1 | Tööriistad + Ladu | 11 |
| 2 | Launch +2 | Sport + Suurköök | 11 |
| 3 | Launch +3 | Meditsiin + Tervis/ilu | 10 |
| 4 | Launch +4 | Reklaami/trüki + Peo + Muusika + Hobi | 10 |
| 5 | Launch +5 | Mööbel + Aed + Ehitus + Büroo | 11 |
| 6 | Launch +6 | Auto + Garaaž + Kodumasinad + muud | 11 |
| **Σ** | | | **64** |

**Järgmine samm:** cutover-kuupäev kinnitatud → asenda "Launch +N" tegelike kuupäevadega. Partii 1 algab esimesel launch-järgsel nädalal.
