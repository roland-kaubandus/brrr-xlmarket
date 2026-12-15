# EN-master allika-vastuolu & fabrikatsioon — erandite nimekiri

> Loodud 2026-12-15. Tarmo direktiiv: "Allika sise-vastuolu (koonused, PV Box): eemalda
> vastuoluline mõõt tekstist + signaal erandite nimekirja — mitte fail flip'i jaoks."
>
> Need 2 toodet olid re-audit 50 (seed `dims-reaudit-2026-12-15`, Opus-4.8,
> `reports/en-master-review-2026-12-15T18-26-00.json`) ainsad `fail`-verdiktid.
> Kumbki EI OLE addMetric-garble (meie-tekitatud teisendusviga) — Variant 3 parandas
> mõlemad meie-garble juhtumid (hot box, kruustang). Käsitlus: eemalda vastuoluline/
> väljamõeldud mõõt tekstist, signaal siia. Flip'i EI blokeeri.

---

## 1. KOONUSED (allika SISE-vastuolu) — `prod_01KNXXAKC3ZNTT5YYNZ5VRBJBV`

**Tüüp:** allika enda sisemine vastuolu (NB: *mitte* fabrikatsioon).

**Tõend:** toores VEVOR-allikas ütleb sõna-sõnalt `28 in/73 cm Height`. Aga **28 in = 71.1 cm ≠ 73 cm** — allikas ise on vastuoluline (28 in ja 73 cm ei klapi). GEN võttis ausalt `28in` (title_base), addMetric teisendas korrektselt → `71.1 cm (28in)`, mis paljastas allika enda sisemise vea. Keha tekst kandis 730 mm (= 73 cm).

**Otsus:** imperiaal pealkirjast välja (HARD RULE #14). Eemaldasin mõõdu pealkirjast täielikult; keha 730 mm jääb autoriteetseks.
- title_en_base: `28in PVC...` → `PVC Traffic Safety Cones with Reflective Collars, 12-Pack`
- title_en_clean (remetric): `71.1 cm (28in) PVC...` → `PVC Traffic Safety Cones with Reflective Collars, 12-Pack`

---

## 2. PV COMBINER BOX (GEN-FABRIKATSIOON) — `prod_01KNXXEJBD2J7E4CG2ZBKBJG5W`

**Tüüp:** GEN-mudeli fabrikatsioon (NB: *mitte* allika sise-vastuolu, nagu algne kohtunik oletas).

**Tõend:** toores VEVOR-allikas sisaldab AINULT `200 x 200 x 100 mm` (= 20×20×10 cm). Mõõdud `25 × 26 × 17 cm` EI ESINE kusagil allikas / specs-is / toor-feedis — **GEN-mudel mõtles need välja** (ja dims-reconcile peegeldas hallutsineeritud proosa struktuursesse `metadata.dimensions`-välja, mistõttu need näiliselt "klappisid" omavahel). See oli re-audit 50 ainus `invented_claims` (1/50).

**Otsus:** eemaldasin väljamõeldud mõõdu-klausli tekstist (EI asendanud allika 20×20×10 cm-ga — "eemalda vastuoluline mõõt", ei fabritseeri uut). Kaal 1.86 kg (specs-ist, õige) jääb.
- description_en_base: `...weighs 1.86 kg and measures 25 x 26 x 17 cm.` → `...weighs 1.86 kg.`
- description_en_clean (remetric): sama eemaldus.
- **⚠️ LAHTINE SIGNAAL (laiem klass):** struktuurne `metadata.dimensions = {25,26,17 cm}` on endiselt hallutsineeritud väärtus (eraldi kuvamistee dims-reconcile'ist, EI ole EN-master flip'i osa). Vajab eraldi parandust (null või allika 20×20×10). **Laiem risk:** GEN võib mõõte välja mõelda; ALLIKA-värav püüab ainult addMetric'i *lisatud* teisendusi, MITTE GEN-proosa vaba-teksti arve. Soovitus: eraldi GEN-fabrikatsiooni-skänn (proosa mõõt ∉ allikas) enne laia kasutust.

---

## Undo
- base-edit: käsitsi (vt `git log` / scratchpad `fix-conflict-base.mjs`)
- remetric clean: `node scripts/en-master-undo.mjs --file reports/en-master-remetric-undo-2026-12-15T18-32-23.json`
