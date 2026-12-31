# Proovijuhend Tarmole — tellimus + ladu läbimäng (staging)

> Eesmärk: teha staging'us üks päris testtellimus ja vaadata, et kogu ladu-ahel töötab —
> **pakkimine (oma ladu)**, **telli tarnijalt (dropship)**, **oma laoseis** ja **aruanne**.
> Kõik toimub staging'us (`staging.xlmarket.ee`), päris raha EI liigu (Montonio sandbox).
> Kestus ~10 min. Lõpus koristan **mina** (ära tee käsitsi).

## Testtooted (korvi lähevad MÕLEMAD — nii saab korraga näha oma-lao ja dropship'i haru)

| Toode | Mida näitab | Oma laoseis praegu |
|---|---|---|
| **0.75 HP Pool Pump Motor** (basseinipumba mootor) | OMA LADU → läheb **Pakkimine**'sse | 6 tk |
| **Aluminum Trailer Ramps** (alumiiniumrambid) | OMA LAOS 0 → läheb **Telli tarnijalt**'sse (dropship) | 0 tk |

---

## Sammud (max 10)

**1. Logi sisse XL Admin'i.**
Ava `https://staging.xlmarket.ee/xl-admin`, kasutaja **tarmo@naissaar.eu**, seejärel sisesta e-postiga tulnud kood.
→ *Peab juhtuma:* pääsed admin'i (üleval menüü: Tellimused · Ladu · Tooted · Aruanne).
→ *Kui sisse ei saa* (kontot pole / kood ei tule): **ütle mulle** — kontot ma ise ei loo (reegel), vaid vaatan, mis allowlistis/koodi-saatmises katki, ja ütlen sulle täpselt, mida parandada.

**2. Ava pood teises aknas ja lisa mõlemad tooted korvi.**
Mine `https://staging.xlmarket.ee`, otsi otsingust **"Pool Pump Motor"** → ava toode → **Lisa korvi**.
Seejärel otsi **"Trailer Ramps"** → ava → **Lisa korvi**.
→ *Peab juhtuma:* korvis on 2 toodet.

**3. Vormista tellimus.**
Ava korv, vajuta rohelist nuppu **"Vormista tellimus"**. Täida andmed — **kasuta e-posti `tarmo@naissaar.eu`** (ainult sellele saadab staging kirju) — ja vali tarneviis.
→ *Peab juhtuma:* jõuad makse-sammu.

**4. Maksa Montonio sandbox'is (testkaart, päris raha ei liigu).**
Vajuta **"Kinnita ja maksa"** → suunatakse Montonio lehele.
Vali **kaardimakse** ja sisesta **testkaart**:

| Väli | Väärtus |
|---|---|
| Kaardinumber | **5577 0000 5577 0004** |
| Aegumine | **03/30** |
| CVC | **737** |

Kinnita makse.
→ *Peab juhtuma:* suunatakse tagasi poodi, tekst **"Tellimus kinnitatud!"**.
> Märkus: testkaardi andmed on Montonio ametlikust sandbox-juhendist. Kui Montonio leht näitab kaardi asemel panga valikut, vali testpank ja vajuta makse-kinnitust ("õnnestus"). *(Montonio sandbox-ekraani täpset nuppu ma ise üle ei testinud — kui see erineb, ütle, ma kontrollin.)*

**5. Kontrolli kinnituskirja.**
→ *Peab juhtuma:* `tarmo@naissaar.eu` postkasti tuleb tellimuse kinnituskiri (staging saadab ainult sulle).

**6. XL Admin → Tellimused.**
→ *Peab juhtuma:* uus tellimus on nimekirja tipus, 2 tooterea ja makstud staatusega.

**7. XL Admin → Ladu → "Pakkimine (oma ladu)".**
→ *Peab juhtuma:* **Pool Pump Motor** ilmub pakkimisnimekirja (tuleb meie laost). Trailer Ramps'i siin EI OLE.
Märgi Pool Pump Motor **pakituks** — nii näed laoseisu muutust järgmises sammus.

**8. XL Admin → Tellimused → "Telli tarnijalt".**
→ *Peab juhtuma:* **Aluminum Trailer Ramps** ilmub tarnija-tellimuse järjekorda (dropship — seda meie laost ei võeta). Pool Pump Motor'it siin EI OLE.

**9. XL Admin → Ladu → "Oma laoseis".**
→ *Peab juhtuma:* **Pool Pump Motor näitab nüüd 5** (oli 6 — üks läks pakitud tellimusega). Trailer Ramps oma laoseisus puudub (0).

**10. XL Admin → Aruanne.**
→ *Peab juhtuma:* jooksva kuu müügis kajastub testtellimuse väärtus (saad eksportida XLSX/CSV).

---

## Koristus (teen mina)

Kui proov tehtud, **kirjuta mulle "proov tehtud"** → ma:
- tühistan testtellimuse,
- taastan Pool Pump Motor oma laoseisu **6-le**,
- kontrollin, et midagi rippuma ei jäänud.

**Palun ära tühista/koristata käsitsi** — nii jääb laoseis täpselt õigeks ja fixtuurid puutumata.
