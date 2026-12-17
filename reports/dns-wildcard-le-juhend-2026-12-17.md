# DNS wildcard + Let's Encrypt — samm-sammult (Cloudflare), Tarmole

> Juhend, et Sa saaksid ise Cloudflare'is teha. Kirjutatud **tegeliku DNS-seisu** järgi (dig 2026-12-17), mitte vananenud juuli-mälu järgi.

## Praegune seis (juba olemas — EI pea uuesti tegema)

NS = **Cloudflare** (`penny.ns.cloudflare.com`, `edward.ns.cloudflare.com`) → kõik DNS Cloudflare'i dashboardis.

| Kirje | Praegu | Pilv | Tähendus |
|---|---|---|---|
| `*.xlmarket.ee` (wildcard) | → `65.21.126.235` | 🔘 hall (DNS only) | **✅ JUBA OLEMAS** — iga alam-domeen resolvib boxile |
| `staging.xlmarket.ee` | → `65.21.126.235` | 🔘 hall | staging live (k33g) |
| `xlmarket.ee` (apex) | → Cloudflare-IP (104.21.11.249 / 172.67.150.206) | 🟠 oranž (proxied) | **praegu uo28 coming-soon** |
| `www.xlmarket.ee` | → Cloudflare-IP | 🟠 oranž | proxied |
| `xlmarket.eu` | → `65.21.126.235` | 🔘 hall | otse boxile (ei serveeri midagi olulist) |

**Järeldus:** wildcard on juba tehtud. Põhitöö on **apex (`xlmarket.ee`) ümber-suunamine uo28 → k33g + LE cert**, ja see on **cutover'i-hetke** töö (muudab live coming-soon lehte).

---

## ENNE cutover'it (ohutu — EI riku live coming-soon lehte)

Need sammud ei puuduta apexit, nii et uo28 coming-soon jääb tööle.

1. **Kontrolli wildcard** (Cloudflare → `xlmarket.ee` zoon → **DNS → Records**): peab olema `A  *  65.21.126.235`. Kui on → midagi teha pole. (Praegu ON.)
2. **SSL-režiim** (Cloudflare → **SSL/TLS → Overview**): vaata, kas on **Full (strict)**. Kui on, siis apex-cutover ajal peab origin (Coolify) omama kehtivat LE-serti. Variandid cutover-hetkel all.
3. **TTL**: proxitud (oranž) kirjetel on TTL "Auto" (CF ~300s) → tagasipööramine on kiire, midagi teha pole. Hallidel kirjetel (kui mõni muutub) sea TTL **Auto** või madal.

**Mida mitte teha enne:** ÄRA muuda apex (`xlmarket.ee`) kirjet ega eemalda domeeni uo28-lt enne cutover-hetke — see lööks coming-soon lehe maha enne, kui k33g on valmis serveerima.

---

## CUTOVER'I HETKEL (järjekorras)

> Põhimõte: k33g peab saama `xlmarket.ee` LE-serti ja seda serveerima; uo28 peab domeeni loovutama. Mõlemad on samal boxil sama Coolify-proxy taga → domeeni-"omanik" vahetub Coolify app-ide vahel.

### Samm 1 — vabasta apex LE-väljastuseks (Cloudflare)
`xlmarket.ee` on praegu **proxied (oranž)**. Et Coolify/Traefik saaks HTTP-01 LE-serti väljastada, lülita apex ja www **ajutiselt DNS-only (hall)**:
- Cloudflare → **DNS → Records** → `xlmarket.ee` (A) → kliki oranž pilv → muutu **halliks** (DNS only).
- Sama `www.xlmarket.ee`.
- Nüüd resolvib `xlmarket.ee` otse `65.21.126.235` (box).

### Samm 2 — Coolify: liiguta domeen uo28 → k33g
- uo28 app (`uo28ovobnflauslqjgxeohl0`) → **eemalda** domeen `xlmarket.ee` (+ `www`). *(uo28 write = nõuab Sinu luba, HARD RULE #12.)*
- k33g app (`k33g510dw19uyjau3ca7dqpi`) → **lisa** domeen `https://xlmarket.ee` (+ `www`). Coolify/Traefik väljastab **LE-serti automaatselt** (apex nüüd hall → HTTP-01 jõuab boxile).
- Oota, kuni Coolify näitab cert = issued (tavaliselt < 1–2 min).

### Samm 3 — taasta proxy (valikuline, soovituslik)
Kui LE-cert väljastatud ja `https://xlmarket.ee` töötab otse:
- Lülita apex + www Cloudflare'is **tagasi oranžiks (proxied)** (DDoS/cache/edge-cert).
- SSL-režiim **Full (strict)** töötab nüüd, sest originil on kehtiv LE-cert.
- (Kui jätad halliks, töötab ka — siis serveerib otse box, ilma CF-edge-cache'ita.)

### Samm 4 — `.eu → .ee` 301
- Cloudflare `xlmarket.eu` zoon → **Rules → Redirect Rules** → uus reegel: kõik `*xlmarket.eu/*` → `https://xlmarket.ee/$2` (või lihtne apex→apex), **301 (permanent)**.
- Alternatiiv: jäta `.eu` A-kirje boxile ja lisa storefront/proxy tasandil 301 — aga CF Redirect Rule on lihtsaim ja ei koorma boxi.

---

## Kontroll (cutover järel)
- `dig +short A xlmarket.ee` → kas box (hall faasis) või CF-IP (oranž faasis) ootuspärane.
- Brauser: `https://xlmarket.ee` → **roheline lukk** (kehtiv cert, mitte self-signed), pood laeb (mitte coming-soon).
- `https://xlmarket.eu` → 301 → `https://xlmarket.ee`.
- Claude Code jooksutab smoke 23/23 prod-domeeni vastu (HARD RULE #13).

## Rollback (kui midagi katki)
- Cloudflare: apex `xlmarket.ee` → lisa tagasi uo28 (Coolify) + taasta proxy. TTL madal → levib minutitega.
- VÕI Coolify: eemalda `xlmarket.ee` k33g-lt, lisa tagasi uo28-le → coming-soon tagasi.

## Kokkuvõte — kes teeb mida
| Samm | Kes | Millal |
|---|---|---|
| Wildcard (juba olemas) | — | tehtud |
| SSL-režiim + TTL kontroll | Tarmo (Cloudflare) | enne |
| Apex hall → LE → oranž | Tarmo (Cloudflare) | cutover-hetk |
| Domeeni swap uo28→k33g | Claude Code (k33g) + **Tarmo luba** (uo28) | cutover-hetk |
| `.eu→.ee` 301 | Tarmo (Cloudflare Redirect Rule) | cutover-hetk |
| Smoke 23/23 | Claude Code | cutover järel |
