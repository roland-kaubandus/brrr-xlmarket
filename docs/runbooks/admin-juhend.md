# Admin-juhend — XLmarket (kes pääseb kuhu, mida kus teha)

> Viimati uuendatud: 2026-12-19. Allikas: kood (`storefront/lib/admin-session.ts`,
> `storefront/lib/medusa-admin.ts`, `backend/medusa-config.ts`) + staging-DB (read-only).
> **Saladuste väärtusi EI kuvata (HARD RULE #11).**

---

## 1. Kaks eraldi admin-süsteemi (ERINEVAD loginid, ERINEVAD süsteemid)

| Admin | Aadress (staging) | Aadress (prod) | Kasutaja | Keel | Mida seal teed |
|---|---|---|---|---|---|
| **XL Admin** — *Tarmo + töötajate igapäevatöö* | `https://staging.xlmarket.ee/xl-admin` | `https://xlmarket.ee/xl-admin` | **tarmo@naissaar.eu** + salvestatud kood (töötajatele tulevad oma kontod + rollid) | Eesti | Taksonoomia (health, review-bucket, kategooriad, kalibreerimine), uudiskiri — ja (tulekul) **tellimused + tagastused (RMA), kasutajad + rollid**. Igapäevane töö, **mobiilis kasutatav**. |
| **Medusa admin** — *tehniline / spetsialist* | `https://staging-api.xlmarket.ee/app` | *(cutoveril määratakse)* | **tarmo@xlmarket.eu** (eraldi konto) | Inglise | Medusa süsteemne konfiguratsioon. **Tavapäraselt EI kasuta.** |

**Lühidalt:** `/xl-admin` = **Tarmo JA töötajate** igapäevane tööriist (eesti keeles, lihtne, mobiilis). `/app` = tehniline Medusa paneel (inglise, ainult hädaolukord / spetsialist / arendus).

### Rollid (tulekul — KOONDKÄSK B.5, sest töötajad tulevad)

| Roll | Mida näeb/teeb |
|---|---|
| **admin** | Kõik (sh kasutajate haldus, raha tagastus, taksonoomia). |
| **ladu** | Väljastamine, tagastuse vastuvõtt (linnukesed: saabus/vastab/seisukord). |
| **müük / klienditeenindus** | Tellimused, kliendid, RMA ülevaade. |

**Iga tegevus logitakse** (kes · millal · mis) — eriti **raha tagastus**.

---

## 2. Kuidas XL Admin autendib (tõendatud koodist)

- **Oma autentimine, Medusast sõltumatu.** Login kontrollib e-posti+koodi env-väärtuste vastu
  (`TARMO_ADMIN_EMAIL` = tarmo@naissaar.eu, `TARMO_ADMIN_PASS` = salvestatud kood). **Praegu üks
  env-allowlist konto;** töötajate kontod + rollid (admin/ladu/müük) tulevad B.5 raames
  (siis liigub autentimine env-ist DB-rolli-põhiseks, iga tegevus logitakse).
- Edukal loginil tekib allkirjastatud sessiooni-küpsis `xlm_admin_session` (7 päeva).
- Kõik `/xl-admin/*` lehed on värava taga — ilma sessioonita suunab `/admin-login` peale.
- **Taustal** (kui XL Admin loeb/kirjutab Medusa andmeid — tooted, tellimused) kasutab ta
  **teenuskontot** `xl-admin-service@xlmarket.ee`, MITTE sinu isiklikku kontot.

## 3. Miks Medusa admini kasutaja on teine e-post (tarmo@xlmarket.eu)?

- Medusa `/app` on **eraldi süsteem** oma natiivse emailpass-autentimisega (DB-põhine).
- Sinu Medusa-kasutaja `tarmo@xlmarket.eu` loodi **2026-03-28** seemne-skriptiga, kus kõik
  seon-/teenuskontod said `@xlmarket.eu` konventsiooni (admin@xlmarket.eu, xl-import@xlmarket.eu jt).
- **Staging-DB-s EI ole `tarmo@naissaar.eu` Medusa-kasutajat** (kontrollitud). naissaar.eu on
  AINULT XL Admini login, xlmarket.eu AINULT Medusa /app login — kaks eri maailma.

---

## 4. Otsused (Tarmo, 2026-12-19)

- **Tellimused + tagastused (RMA: lao-vaade, väljastamine, vastuvõtt, raha tagastus, kreeditarve)
  ehitatakse XL Admini**, eesti keeles, lihtsalt. Medusa admin = tehniline / hädaolukord.
- **Medusa /app parandati** (baked backend-URL, vt all), AGA **Tarmole isiklikku Medusa-kasutajat
  praegu ei looda** — XL Admin on su ainus login.
- #49 reaalne klõps-test tehakse **XL Admini kaudu**, kui RMA F0 seal valmis.

---

## 5. Medusa /app parandus (2026-12-19) — miks "Failed to fetch"

**Juurpõhjus (tõendatud):** `backend/medusa-config.ts` küpsetas admin-SPA-sse build-ajal
vaikeväärtuse `https://xlmarket.ee` (külmutatud prod), sest `backend/Dockerfile` ei andnud
`MEDUSA_BACKEND_URL`-i buildi ette ja compose medusa-teenusel polnud `build.args`. Staging-api-lt
serveeritud `/app` kutsus seetõttu prod-domeeni → auth-endpoint 405 → iga login "Failed to fetch".

**Parandus:** `ARG MEDUSA_BACKEND_URL` Dockerfile'i + `build.args` compose'i (medusa + worker) +
Coolify k33g env `MEDUSA_ADMIN_PUBLIC_URL=https://staging-api.xlmarket.ee`. Prod (uo28) default
jääb `https://xlmarket.ee` → cutoveril ohutu. Sama risk prodis oli olemas → nüüd per-keskkond.

---

## 6. Vaultwardeni xlmarket-kirjed (mis mille jaoks)

> **NB (HARD RULE #16):** ma ei näe Vaultwardeni sisu. Allpool on seotus **koodi/env-i järgi**;
> read "kontrollimata" tähistavad kirjet, mille täpset sisu peab **Tarmo kinnitama**. Väärtusi ei kuva.

| Vaultwardeni kirje | Mis see on | Kes/mis kasutab | Tarmo ise? |
|---|---|---|---|
| **xlmarket-admin-credentials** | *Kontrollimata* — tõenäoliselt Medusa /app isiklik login (seda proovisid /app-is). | Medusa /app | Hädaolukord/tehniline — kinnita sisu |
| **MEDUSA_ADMIN** = `xl-admin-service@xlmarket.ee` | **Teenuskonto**, mille kaudu XL Admin backend Medusa API-t kutsub. | XL Admin (taust) | **Teenuskonto — ÄRA kasuta/muuda** |
| **Medusa xlmarket.ee SMTP** | SMTP relay (väljuv e-post mailcow'st). | Medusa e-posti saatmine | Tehniline — ära muuda |
| **xlmarket-staging-secrets / coolify-api** | Coolify API token (deploy-automaatika). | deploy-skriptid + Claude Code | Tehniline — ära muuda |
| **xlmarket staging-grabjudge** | LLM-võti grab-bag/klassifikaatori judge'ile. | taksonoomia-skriptid | Tehniline — ära muuda |

**Reegel:** sinu AINUS isiklik login = **XL Admin (tarmo@naissaar.eu)**. Kõik muu ülal on
tehniline/teenus — ära kasuta ega muuda ilma põhjuseta.
