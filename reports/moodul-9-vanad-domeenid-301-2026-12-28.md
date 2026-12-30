# Moodul 9 — xlmarket.eu → 301 xlmarket.ee (cutover)

> Koostatud 2026-12-28, **uuendatud 2026-12-30** (otsus: .eu = **Variant (b)** — Traefik 301, NS JÄÄB elkdata, DNS-i EI puutu. Varasem Variant (a) Cloudflare NS = TÜHISTATUD. xlmarket.store dekommitud → eemaldatud).
> **Audience: Tarmo.** DNS-i EI muudeta (kogu .eu tsoon jääb elkdata-s puutumata). Veebi-301 = **Claude Code tegi 2026-12-30** (Traefik k33g-boxil).

## 0. Otsus (Tarmo 2026-12-30, variant (b))
- **xlmarket.eu → Traefik 301, NS JÄÄB elkdata, DNS-i EI puutu.** Põhjus: `.eu` A-kirje on juba `65.21.126.235` (= see k33g boks) ja `www` = CNAME → `xlmarket.eu`. Seega Traefik haarab `.eu` päringud otse — **e-posti risk null** (MX/SPF/DKIM/DMARC jäävad elkdata-s muutumatuks).
- **Cloudflare NS-samme EI OLE.** Varasem variant (a) (NS Cloudflare'i) tühistatud — poleks andnud midagi juurde, aga oleks nõudnud kogu tsooni (sh e-post) migreerimist = risk.
- **xlmarket.store** — dekommitud (vana VPS retiring); ei teeninda enam meie brändi → eemaldatud.

## 1. Praegune DNS-seis (tõendatud `dig @1.1.1.1`, 2026-12-30) — EI MUUDETA

| Domeen | A-kirje | NS | MX (e-post) | SPF | DKIM | DMARC |
|---|---|---|---|---|---|---|
| **xlmarket.ee** (301 siht, prod) | Cloudflare proxy (188.114.96.3 / .97.3) | **Cloudflare** (edward/penny.ns) | `10 mail.xlrent.eu` (mailcow) | — | — | — |
| **xlmarket.eu** (301 allikas) | **65.21.126.235** (= SEE k33g boks) | **elkdata** (puutumata) | `10 mh7.elkdata.ee`, `20 mh9.elkdata.ee` | `v=spf1 a mx include:mail.spf.elkdata.ee ~all` | selektor `mail-out._domainkey` (olemas) | `p=none` |
| **www.xlmarket.eu** | CNAME → `xlmarket.eu` → 65.21.126.235 | (elkdata) | — | — | — | — |

**⚠️ SPF sisaldab `a` → .eu A-kirje = meie box tähendab, et SEE server on SPF-mõttes volitatud saatjaks @xlmarket.eu nimel.** Seega: **jälgi, et box EI saadaks kogemata kirju @xlmarket.eu nimel** (meie väljuv post käib eraldi relay kaudu, mitte sellelt boxilt .eu nimel). See fail (301) ei saada ühtegi kirja — ainult veebi-redirect.

## 2. Mis tehtud (Claude Code, 2026-12-30) — Traefik 301

**Fail:** `/data/coolify/proxy/dynamic/xlmarket-eu-redirect.yaml` (git-mirror: `ops/proxy/dynamic/xlmarket-eu-redirect.yaml`).
Traefik `coolify-proxy` (v3.6) loeb file-providerist (`watch=true`) → **restart polnud vaja**.

- **Router** `xleu-https` + `xleu-http`: `Host(xlmarket.eu) || Host(www.xlmarket.eu)` mõlemal entrypointil.
- **TLS:** `certResolver: letsencrypt` (HTTP-01 challenge). **LE-sert väljastatud** — subject `CN=xlmarket.eu`, SAN `xlmarket.eu` + `www.xlmarket.eu`.
- **Middleware** `xleu-to-ee`: `redirectRegex` → `https://xlmarket.ee/${path}`, `permanent: true` (**path säilib**).
- **Dummy-service** `xleu-noop` (`127.0.0.1:1`) — middleware vastab redirektiga enne, teenust ei kontakteerita kunagi.
- **Isoleeritud:** EI puuduta uo28 (xlmarket.ee) ega k33g routereid ega Cloudflare't. **Reversible:** kustuta see fail → Traefik langeb 404-le (endine seis).

**⏱ Nüüd vs cutover — tehtud NÜÜD (ohutum):** .eu tagastas enne 404 (omanikuta) → 301 on parandus; .ee=coming-soon ajal maandub redirect coming-soon'ile (kahjutu); LE-sert valideeritud varakult (cutover'il pole rate-limit-üllatust); cutover-swap (staging.xlmarket.ee → xlmarket.ee) ei puuduta .eu-d → **301 töötab edasi automaatselt, cutover'il pole lisasammu.**

### ⚠ 301 vs 308 — teadlik valik
Traefik v3.6 `redirectRegex permanent:true` tagastab **HTTP 308** (Permanent Redirect), MITTE 301. **308 = 301 püsiv ekvivalent** — Google/Bing konsolideerivad SEO identselt, 308 säilitab lisaks HTTP-meetodi. Kui soovid eksplitsiitselt 301 (nt väliste tööriistade pärast), vajaks väikest redirect-teenust (nginx) dummy asemel — **ütle, kui vaja**; vaikimisi 308 (soovituslik).

## 3. Tõendus (tehtud 2026-12-30)

| Kontroll | Käsk | Tulemus |
|---|---|---|
| **HTTP 301/308 path-säilitav** | `curl -sI http://xlmarket.eu/et/toode/xyz` | ✅ `308` + `Location: https://xlmarket.ee/et/toode/xyz` |
| **HTTPS path-säilitav** | `curl -sI https://xlmarket.eu/et/toode/xyz` | ✅ `308` + `https://xlmarket.ee/et/toode/xyz` |
| **www path-säilitav** | `curl -sI https://www.xlmarket.eu/en/kategooriad/abc` | ✅ `308` + `https://xlmarket.ee/en/kategooriad/abc` |
| **LE-sert** | `openssl s_client -servername xlmarket.eu` | ✅ issuer Let's Encrypt, CN=xlmarket.eu, SAN www+@ |
| **MX muutumatu** (e-post elus) | `dig +short MX xlmarket.eu @1.1.1.1` | ✅ `10 mh7.elkdata.ee`, `20 mh9.elkdata.ee` — MUUTUMATA |
| **SPF muutumatu** | `dig +short TXT xlmarket.eu @1.1.1.1` | ✅ `v=spf1 a mx include:mail.spf.elkdata.ee ~all` |

## 4. URL-ide kaardistus (SEO path-säilitus)
**Tõendatud:** vana pood = sama storefront-koodibaas → URL-struktuur identne (`/{et,en}/toode/{handle}`, `/{et,en}/kategooriad/{handle}`). Handle'id SKU-põhised (stabiilsed). Kategooria-slug-rename'id katab rakenduse-sisene `storefront/lib/slug-redirects.generated.json` (301→301 teine hüpe, aktsepteeritav).
**→ path-säilitav 301/308** (`xlmarket.eu/X → xlmarket.ee/X`), MITTE kõik avalehele. Säilitab SEO.
**Kontrollimata:** iga vana handle resolvub .ee-l → cutover-järgselt spot-check 404-de peale (risk madal, sama repo).

---

**Jäänud (cutover-järgne spot-check):**
1. Pärast cutover'it: `curl` paar päris vana .eu handle'it → kinnita 404-vaba .ee-l.
2. (Valikuline) Kui vaja täpset 301 (mitte 308) → redirect-teenus dummy asemel.
