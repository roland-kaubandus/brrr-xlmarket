# TERVE AHELA TEST — tellimus → tarnija → pakid → kirjad → arve → "✓ arvelt"

> Staging (`staging.xlmarket.ee`). Testib moodulid 1 (Telli tarnijalt) + 2 (jälgimiskoodid/pakid + kirjad) + 3 (tarnija arve) ühe tellimuse peal, algusest lõpuni.
> Koostatud 2026-12-27. Moodulid deployed, smoke 78/78 roheline.

---

## ENNE TESTI — e-posti värav (ma teen seda, kui annad GO)

Praegu staging: **`EMAIL_DISABLED=true`** → ükski kiri EI lähe (kill-switch sees). Et kirju testida:

1. **Mina keeran `EMAIL_DISABLED=false`** (allowlist jääb `tarmo@naissaar.eu` → kirjad lähevad AINULT sulle). Logitakse + Telegram.
2. Sina teed testi (sammud 1–8 all).
3. **Pärast testi keeran `EMAIL_DISABLED=true` tagasi.** Logitakse + Telegram.

> Ilma selle lülituseta töötab kõik muu, aga sammude 4–5 kirju sa postkastis ei näe.

---

## SAMM 1 — Tee testtellimus (pood)

1. Ava `https://staging.xlmarket.ee`, lisa korvi **üks VEVOR-toode** (dropship). *(Mitme-toote kirja testiks lisa 2 eri toodet — vt SAMM 4 märkus.)*
2. Kassa → täida aadress (sinu e-post `tarmo@naissaar.eu`), vali **kuller** (VEVOR-il on ainult kuller), maksa (staging test-makse).
3. Jäta meelde tellimuse **number (#…)** — leiad kinnituskirjast või admini tellimuste nimekirjast.

## SAMM 2 — "Telli tarnijalt" (moodul 1)

1. XL Admin: `https://staging.xlmarket.ee/xl-admin/tellimused/telli-tarnijalt`
2. Leia oma tellimus — näed tarnija (VEVOR), toote SKU, koguse, tarneaadressi.
3. Telli toode päriselt VEVOR-i lehel (test: ei pea), kirjuta VEVOR-i **tellimuse nr** lahtrisse.
4. Vajuta **"Märgi tellituks"**. → rida märgitakse tellituks (ordered_at salvestub).

## SAMM 3 — Ava tellimuse detail

- `https://staging.xlmarket.ee/xl-admin/tellimused/<tellimuse-id>` (vajuta nimekirjas tellimusele).
- Näed: tooteread + tarnija + kulu (**⤓ feed-hind** praegu — pole veel arvelt), sektsioonid **"Jälgimiskoodid / pakid"** ja **"Tarnija arve"**.

## SAMM 4 — Lisa jälgimiskoodid / pakid (moodul 2) → KIRJAD

1. Sektsioon **"Jälgimiskoodid / pakid"** → sisesta esimene jälgimiskood (+ valikuline kuller, link), vajuta **"Lisa pakk + saada kiri"**.
   - → klient (sina) saab **paki-kirja**. Vaata postkasti `tarmo@naissaar.eu`.
2. Lisa **teine** jälgimiskood samamoodi → **teine paki-kiri**.
   - **Märkus:** kui tellimuses on >1 toode, sisaldab kiri lauset *"ülejäänud tooted võivad tulla eraldi pakis"*.
   - **Erand (1 toode × kogus 1):** esimene kood märgib tellimuse automaatselt väljastatuks — siis SAMM 5 vahele.

## SAMM 5 — Märgi täielikult väljastatuks (moodul 2)

- Ülal **"Märgi täielikult väljastatuks"** (kui pole juba auto-väljastatud).
- → tellimuse olek = väljastatud; väljastus-meeldetuletus (kui makstud+X päeva mitte-väljastatud) ei tule enam.

## SAMM 6 — Sisesta tarnija arve (moodul 3)

1. Sektsioon **"Tarnija arve"** → näed tarnija (VEVOR) + teadet **"Pöördmaksustamine 0% — KMKR EE100217007"**.
2. Sisesta:
   - **Arve nr** (valikuline),
   - **Tooted neto €** = VEVOR arve toodete summa **KM-ta** (nt `120.00`),
   - **Tarne €** = VEVOR tarne **KM-ta** (nt `15.00`).
3. Vajuta **"Salvesta arve"**. → teade "X rida märgitud ✓ arvelt".
4. **Laadi leht uuesti** → tooteridade kulu-veerus on nüüd **✓** (roheline, "Tegelik ostuhind arvelt") ⤓ asemel.

## SAMM 7 — Kontrolli aruannet (moodul 3 tulem)

- `https://staging.xlmarket.ee/xl-admin/aruanne`
- Selle tellimuse kulu/marginaal arvutatakse nüüd **tegelikust ostuhinnast ("✓ arvelt")**, mitte feed-hinnangust.

## SAMM 8 — Lõpeta

- Ütle mulle "test tehtud" → **keeran `EMAIL_DISABLED=true` tagasi** (logi + Telegram).

---

### Mida test tõestab
| Moodul | Samm | Tõend |
|---|---|---|
| 1 Telli tarnijalt | 2 | "Märgi tellituks" + VEVOR-tellimuse nr |
| 2 Pakid + kirjad | 4–5 | iga pakk = eraldi kiri; mitme-toote lause; väljastus |
| 3 Tarnija arve | 6–7 | neto+tarne → "✓ arvelt" → aruanne tegelikust ostuhinnast |
| KM | 6 | 0% pöördmaksustamine, KMKR EE100217007 (suppliers.yaml SSoT) |
