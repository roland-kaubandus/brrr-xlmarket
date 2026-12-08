# §6 Otseturundus — MUSTAND ülevaatuseks (Pakett 1, single opt-in)

> **Staatus: EI OLE RAKENDATUD.** Ootab Tarmo kinnitust. Rakendamisel muudetakse ATOMAARSELT
> nii fallback-JSON (`legal-privacy.et.json` + `legal-privacy.json`) kui DB (CMS sync) — drift-värav
> nõuab fallback == DB. `effective_date` → **8. detsember 2026 / 8 December 2026**.

**Miks muuta:** jalus läks double opt-in → **single opt-in** (aadressi sisestus = nõusolek, kinnituskirja
asemel **tervituskiri**, ei nõua klõpsu). §6 lause "kinnitad liitumise e-kirja lingilt" ei kehti enam.

Muudetakse **ainult ühte lauset** ("Kuidas nõusolekut anda"). Ülejäänud §6 jääb muutmata.

---

## ET — `legal-privacy.et.json` → §6 → "Kuidas nõusolekut anda"

**ENNE:**
> **Kuidas nõusolekut anda:** lisad kassas linnukese vastavasse kasti (märkimata vaikimisi) või täidad veebilehe uudiskirja-vormi ja kinnitad liitumise e-kirja lingilt.

**PÄRAST:**
> **Kuidas nõusolekut anda:** lisad kassas linnukese vastavasse kasti (märkimata vaikimisi) või sisestad oma e-posti aadressi veebilehe uudiskirja-vormi.

---

## EN — `legal-privacy.json` → §6 → "How to give consent"

**ENNE:**
> **How to give consent:** tick the relevant box at checkout (unticked by default) or fill in the newsletter form on the website and confirm your subscription via the link in a confirmation email.

**PÄRAST:**
> **How to give consent:** tick the relevant box at checkout (unticked by default) or enter your email address in the newsletter form on the website.

---

**Puutumata jääb** (juba õige ka single opt-in juures): õiguslik alus (nõusolek, GDPR art 6 lg 1 p a),
"Mida salvestame tõendamiseks" (allikas kassa/vorm, consent-teksti versioon, IP/UA), loobumine (ühe
klikiga jaluse-link), säilitamine, jagamine.

> **NB — Pakett 2 (hiljem):** kui ehitame ostja soft opt-in'i (ESS §103¹) + ostukorvi-meeldetuletuse,
> tuleb §6-sse eraldi LISADA õigustatud huvi alusel kaks lõiku (soft opt-in + max 2 meeldetuletust).
> See on ERALDI §6-mustand Paketi 2 juures — mitte selles mustandis.
