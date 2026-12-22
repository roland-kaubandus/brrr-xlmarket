# Scaleway Object Storage — Outlet-fotod + kliendi RMA-fotod (juhis Tarmole)

> Koostatud 2026-12-22. Eesmärk: püsiv foto-salvestus (ei kao Coolify redeploy't),
> **eraldi projekt + IAM-võti, mis EI näe backup-bucketit**, avalik Outlet + **privaatne RMA**.
>
> **Märgend:** ✅ **tõendatud** (Scaleway dokumentatsioonist / koodist 2026-12-22) · ⚠️ **kontrollimata**
> (Scaleway konsooli nupud/sõnastus võivad muutuda — tee loogika järgi; väärtused tõestan testiga lõpus).

---

## 0. Miks + arhitektuur (✅ tõendatud)

- Praegu lähevad üleslaetud pildid konteineri **lokaalsesse kettasse** → **iga redeploy hävitab** need
  (Coolify loob konteineri uuesti). Scaleway Object Storage (S3-ühilduv) = **püsiv**.
- **Isolatsioon:** Scaleway IAM-poliitika **projekti-skoop** piirab võtme ühele projektile, ja
  õigused kehtivad **kõigile selle projekti bucketitele**. ✅ Seega: **backup-bucket peab olema
  TEISES projektis** — siis uus meedia-võti seda **ei näe**.
- **Public vs private** = **bucket-tasandi** nähtavus/ACL (mitte IAM). ✅ Outlet-bucket = avalik,
  RMA-bucket = privaatne (isikuandmed: aadressisildid, näod, kodu → ainult ajutine allkirjastatud link).

**Lõppskeem:**
```
Projekt "xlmarket-media"  (UUS, eraldi backup-projektist)
 ├─ bucket  xlmarket-outlet   → AVALIK  (Outlet-tootefotod, otse-URL)
 └─ bucket  xlmarket-rma      → PRIVAATNE (kliendi RMA-fotod, allkirjastatud link)
IAM application "xlmarket-media-app"  → poliitika skoop AINULT projekt "xlmarket-media"
 └─ API-võti (access key + secret key)  → näeb neid 2 bucketit, EI NÄE backup-bucketit
```

---

## 1. Loo eraldi projekt (⚠️ konsooli-sammud, loogika ✅)

1. Scaleway konsool → ülal projekti-valija → **Create project** → nimi `xlmarket-media`.
2. **Kontrolli:** backup-bucket on mõnes TEISES projektis (nt `default` või `xlmarket-backup`).
   Kui backup on praegu samas projektis, kuhu paned media — isolatsioon EI tööta. Hoia eraldi.

## 2. Loo 2 bucketit projektis `xlmarket-media`

1. Vali projekt `xlmarket-media` → **Object Storage → Create bucket**.
2. Bucket **`xlmarket-outlet`**, region **Warsaw (`pl-waw`)** (lähim Eestile) → nähtavus **Public**.
3. Bucket **`xlmarket-rma`**, sama region `pl-waw` → nähtavus **Private** (vaikimisi; ÄRA tee avalikuks).

> ✅ Endpoint on region-põhine: `https://s3.pl-waw.scw.cloud` (Varssavi). Pariis = `fr-par`,
> Amsterdam = `nl-ams`. Mõlemad bucketid peavad olema **samas regioonis** (üks endpoint).

## 3. Loo IAM application + poliitika (projekti-skoop)

1. Konsool → **Identity and Access Management (IAM) → Applications → Create application** →
   nimi `xlmarket-media-app`.
2. **Policies → Create policy** → nimi `xlmarket-media-policy` → principal = see application.
3. Lisa **rule**: **Scope = Project** → vali **AINULT `xlmarket-media`** (MITTE Organization, MITTE backup-projekt).
   Permission set = **ObjectStorageFullAccess** (lugemine + kirjutamine media-projektis).
4. Salvesta. ✅ NB: õiguste rakendumine võib võtta **kuni 5 min**.

> ✅ Oluline: API-võtme "preferred project" on ainult **vaikeväärtus** — tegeliku ligipääsu piirab
> **poliitika skoop**. Seepärast on samm 3 (projekti-skoop) see, mis backup-bucketi välja lukustab.

## 4. Loo API-võti (SALAJANE — sa sisestad ise)

1. Application `xlmarket-media-app` → **API keys → Generate API key** → preferred project `xlmarket-media`.
2. Kuvatakse **Access key** ja **Secret key**. **Secret key'd näidatakse AINULT korra** → kopeeri kohe.
3. ⚠️ **Ära kleebi võtmeid kuhugi logisse/vestlusse.** Lähevad ainult Coolify'sse (samm 5).

## 5. Sisesta muutujad Coolify's (staging `brrr-xlmarket-staging`)

Coolify → rakendus **brrr-xlmarket-staging** (storefront) → **Environment Variables** → lisa 6 muutujat:

| Muutuja | Väärtus | Salajane? |
|---|---|---|
| `SCW_S3_ENDPOINT` | `https://s3.pl-waw.scw.cloud` | ei |
| `SCW_S3_REGION` | `pl-waw` | ei |
| `SCW_S3_BUCKET_PUBLIC` | `xlmarket-outlet` | ei |
| `SCW_S3_BUCKET_PRIVATE` | `xlmarket-rma` | ei |
| `SCW_ACCESS_KEY` | *(sinu access key)* | **JAH — märgi locked/secret** |
| `SCW_SECRET_KEY` | *(sinu secret key)* | **JAH — märgi locked/secret** |

> Need 4 mitte-salajast võin **mina ette täita** Coolify API kaudu, kui kinnitad regiooni + bucket-nimed.
> 2 salajast (`SCW_ACCESS_KEY`, `SCW_SECRET_KEY`) sisestad **ainult sina** (HARD RULE #11/#12).
> Pärast sisestamist: **Redeploy** (et konteiner loeks uued env'id).

## 6. Testi (pärast redeploy't)

Mõlemad testid teen **mina** admin-tööriistaga `/api/admin/storage-selftest` (ei puuduta kliendi-andmeid,
laeb genereeritud test-pildi). Sina pead andma ainult **backup-bucketi nime** isolatsiooni-testiks.

**Test 1 — upload püsib redeploy üle (✅ tõestab püsivuse):**
1. `POST /api/admin/storage-selftest {keep:true}` → laeb test-objekti mõlemasse bucketisse.
2. Coolify **Redeploy**.
3. `POST /api/admin/storage-selftest {keep:true}` uuesti → vastuses `public_existed_before:true`
   ja `private_existed_before:true` = objekt **elas redeploy üle** ✅.

**Test 2 — võti EI näe backup-bucketit (✅ tõestab isolatsiooni):**
1. `POST /api/admin/storage-selftest {probeBucket:"<backup-bucketi-nimi>"}`.
2. Vastuses `probe.accessible` peab olema **`false`** (code `AccessDenied` / `NoSuchBucket`) = isolatsioon OK ✅.
   Kui `accessible:true` → poliitika skoop on liiga lai (samm 3 vale projekt) → paranda.

**Lisaks kontrollin:** public test-URL avaneb brauseris; private objekt otse-URL-iga = AccessDenied,
AINULT allkirjastatud link (5 min) avab.

---

## Mida kood juba teeb (✅ ehitatud 2026-12-22, commit all)

- `storefront/lib/object-storage.ts` — SSoT: `putImage(public|private)`, `getPrivateSignedUrl` (5 min),
  `processImage` (resize + **re-encode webp → EEMALDAB EXIF/GPS**), `probeBucketAccess`, `objectExists`.
- `storefront/lib/upload-guard.ts` — ainult-pildid MIME, suuruse-cap (8 MB), **rate-limit** (spämm).
- `storefront/app/api/admin/storage-selftest/route.ts` — ÜL.1 testi-tööriist (admin-only).
- **Tagasilangus:** kui `SCW_*` puudub → `isObjectStorageConfigured()=false` → olemas-voog (lokaalne) jätkub,
  midagi ei katke. Kui võtmed sisestatud → lülitub Scaleway peale.

**Kliendi RMA-upload (ÜL.2)** kasutab **SAMA SSoT-i** `visibility:"private"` → RMA-bucket, allkirjastatud
link XL Adminis. Outlet-fotod `visibility:"public"`. Üks helper, kaks kutsujat (HARD RULE #5).
