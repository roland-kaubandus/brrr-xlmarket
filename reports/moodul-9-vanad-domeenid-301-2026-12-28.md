# Moodul 9 — xlmarket.eu → 301 xlmarket.ee (cutover)

> Koostatud 2026-12-28, **uuendatud 2026-12-30** (otsus: .eu = Variant (a) Cloudflare NS; xlmarket.store dekommitud → eemaldatud).
> **Audience: Tarmo** (DNS-muudatused teeb Tarmo registraaris; Claude Code'il Cloudflare/elkdata ligipääsu EI OLE — **tõendatud**).

## 0. Otsus (Tarmo 2026-12-30)
- **xlmarket.eu → Variant (a): NS Cloudflare'i.** E-post jääb **elkdata** (MX/SPF/DKIM/DMARC kirjed kantakse Cloudflare'i üle, mail-marsruut ei muutu).
- **xlmarket.store** — dekommitud (vana VPS retiring); **ei teeninda enam meie brändi** → sellest moodulist eemaldatud. (Ajalooline .store 301-plaan vajadusel sessioonilogides.)

## 1. Praegune DNS-seis (tõendatud `dig @1.1.1.1`, 2026-12-30)

| Domeen | A-kirje | NS | MX (e-post) | SPF | DMARC |
|---|---|---|---|---|---|
| **xlmarket.ee** (301 siht, prod) | Cloudflare proxy (188.114.96.3 / .97.3) | **Cloudflare** (edward/penny.ns) | `10 mail.xlrent.eu` (mailcow) | — | — |
| **xlmarket.eu** (NS vahetub) | **65.21.126.235** (= SEE k33g boks) | **elkdata** (ns.elkdata.ee, ns2.elkdata.ee, ns3.elkdata.net) | `10 mh7.elkdata.ee`, `20 mh9.elkdata.ee` | `v=spf1 a mx include:mail.spf.elkdata.ee ~all` | `v=DMARC1; p=none;` |

**⚠️ xlmarket.eu-l on töötav e-post (elkdata mh7/mh9).** NS-vahetusel peavad MX/SPF/DKIM/DMARC Cloudflare'i üle tulema **ENNE** NS-i aktiveerimist, muidu e-post katkeb.

**Kontrollimata:** DKIM-selektor — levinud selektoritel (`default`, `dkim`, `mail`, `selector1/2`, `s1`, `k1`) EI vastanud `dig`-ile. Kas DKIM on üldse avaldatud või kasutab ebatavalist selektorit — **Tarmo kontrollib elkdata paneelist** (vt samm 2 all).

## 2. Klõps-klõpsult juhis (Variant (a) — Cloudflare NS)

### Samm A — Cloudflare: lisa domeen
1. Logi `dash.cloudflare.com` (sama konto, kus xlmarket.ee juba on).
2. **Add a site / Add domain** → sisesta `xlmarket.eu` → vali **Free** plan → **Continue**.
3. Cloudflare **skännib automaatselt** olemasolevad DNS-kirjed (loeb elkdata tsoonist) → näitab nimekirja.

### Samm B — KONTROLLI imporditud kirjed vs praegune DNS (KÕIGE OLULISEM samm)
Võrdle Cloudflare'i imporditud nimekirja selle tabeliga (tõendatud 2026-12-30). **Iga rida peab olema olemas; kui puudub → lisa käsitsi (Add record):**

| Tüüp | Nimi | Väärtus | Proxy staatus |
|---|---|---|---|
| A | `xlmarket.eu` (@) | `65.21.126.235` | **DNS only (hall pilv)** — mitte proxy, muidu 301 ei toimi ootuspäraselt¹ |
| MX | `xlmarket.eu` (@) | `mh7.elkdata.ee` prio **10** | — |
| MX | `xlmarket.eu` (@) | `mh9.elkdata.ee` prio **20** | — |
| TXT (SPF) | `xlmarket.eu` (@) | `v=spf1 a mx include:mail.spf.elkdata.ee ~all` | — |
| TXT (DMARC) | `_dmarc.xlmarket.eu` | `v=DMARC1; p=none;` | — |
| TXT (DKIM) | `<selektor>._domainkey.xlmarket.eu` | **kontrolli elkdata paneelist** — kui DKIM on, lisa SAMA väärtus | — |

**DKIM:** ava **elkdata juhtpaneel → xlmarket.eu DNS-tsoon** → otsi `_domainkey` TXT-kirje(d). Kui on → kopeeri selektor + väärtus Cloudflare'i (kui skann ei toonud). Kui elkdata-s DKIM-i pole → pole midagi üle kanda (SPF+DMARC jäävad).

¹ **Proxy-märkus:** A-kirje jäta esialgu **DNS only**. (301 teeb meie pool Traefik/Coolify `xlmarket.eu`-le; proxy-oranž pilv lisaks pole vajalik ja segaks serti.) Kui hiljem tahad Cloudflare-proxy 301 Redirect Rule'iga, saab proxy sisse lülitada + Redirect Rule `xlmarket.eu/*` → `https://xlmarket.ee/$1` lisada.

### Samm C — elkdata: ekspordi + vaheta NS
4. **Enne vahetust:** elkdata paneelis **ekspordi/varunda** kogu xlmarket.eu tsoon (screenshot või zone-export) — turvavõrk.
5. Kui Samm B nimekiri on Cloudflare'is täielik → Cloudflare annab 2 NS-i (nt `edward.ns.cloudflare.com` + `penny.ns.cloudflare.com`, sama paar mis .ee-l).
6. **elkdata juhtpaneel → xlmarket.eu → nimeserverid (NS)** → asenda elkdata NS-id Cloudflare'i 2 NS-iga → salvesta.
7. Oota NS-levik (tavaliselt 1–4 h, max 24 h). Cloudflare dashboard näitab "Active", kui levik valmis.

### Samm D — teata mulle
8. Kui NS on Cloudflare'is aktiivne → **ütle mulle** → mina lisan Coolify/Traefik'i `xlmarket.eu` domeeni + **path-säilitava 301** → `xlmarket.ee` + Let's Encrypt serdi. *(Minu samm, mitte sinu.)*

## 3. Mida PÄRAST kontrollin (mina, tõenduseks)

| Kontroll | Käsk | Oodatav |
|---|---|---|
| **NS levinud** | `dig +short NS xlmarket.eu @1.1.1.1` | Cloudflare NS-id (edward/penny) |
| **MX puutumata** (e-post elus) | `dig +short MX xlmarket.eu @1.1.1.1` | `10 mh7.elkdata.ee`, `20 mh9.elkdata.ee` — MUUTUMATA |
| **SPF puutumata** | `dig +short TXT xlmarket.eu @1.1.1.1` | `v=spf1 a mx include:mail.spf.elkdata.ee ~all` |
| **301 toimib (path-säilitav)** | `curl -sI https://xlmarket.eu/et/toode/<handle>` | `301` + `Location: https://xlmarket.ee/et/toode/<handle>` |
| **E-post saabub** | saada test-kiri aadressile xlmarket.eu-s | kohale jõuab (elkdata kaudu, muutumatu) |

## 4. URL-ide kaardistus (SEO path-säilitus)
**Tõendatud:** vana pood = sama storefront-koodibaas → URL-struktuur identne (`/{et,en}/toode/{handle}`, `/{et,en}/kategooriad/{handle}`). Handle'id SKU-põhised (stabiilsed). Kategooria-slug-rename'id katab rakenduse-sisene `storefront/lib/slug-redirects.generated.json` (301→301 teine hüpe, aktsepteeritav).
**→ path-säilitav 301** (`xlmarket.eu/X → xlmarket.ee/X`), MITTE kõik avalehele. Säilitab SEO.
**Kontrollimata:** iga vana handle resolvub .ee-l → cutover-järgselt spot-check 404-de peale (risk madal, sama repo).

---

**Otsustuspunktid sulle (jäänud):**
1. DKIM — kas elkdata-s on `_domainkey` kirje, ja kas Cloudflare-skann tõi selle üle? (kontrolli Samm B).
2. Millal alustad NS-vahetust? (pärast seda teen mina Traefik 301 — Samm D).
