# GDPR-päringud + tootetagasikutsumine — mallid (ET/EN) + admin-juhend · 2026-12-19

> Tarmo tellimus (item 5): GDPR-päringu + tagasikutsumise protsess — mallid ET/EN + admin-juhend. Staatiline sisu (LLM ei vaja). Keeleprofiil: tekst ET+EN, kuvatav/saadetav keeleprofiili järgi (HARD RULE #14).

---

## OSA 1 — GDPR ANDMESUBJEKTI PÄRINGUD (DSAR)

**Õiguslik alus:** EL 2016/679 (GDPR) art 15–21 + Eesti IKS. Vastamise tähtaeg: **1 kuu** (põhjendatult pikendatav +2 kuud). Vastutav töötleja: XLmarket (OÜ nimi + reg-nr + aadress lisada enne launchi).

### Päringu-tüübid + admin-tegevus

| Õigus (art) | Klient palub | Admin teeb |
|---|---|---|
| Ligipääs (15) | "mis andmeid minust on?" | Ekspordi kliendi tellimused + konto + nõusolekud → PDF/CSV |
| Parandamine (16) | vale andmed | Paranda admin konto-vaates |
| Kustutamine (17) | "kustuta mind" | **Pseudonümiseeri** (EI kustuta arveid — raamatupidamise säilitus 7 a, seadus > kustutusõigus); eemalda turundus-nõusolek, isikuandmed kontolt |
| Töötlemise piiramine (18) | peata töötlemine | Märgi konto "piiratud", peata turundus |
| Ülekandmine (20) | masinloetav koopia | Ekspordi JSON/CSV |
| Vastuväide (21) | peata turundus | Tühista `newsletter_consent` (vt [[uudiskiri-nousolek-plaan]]) |

> **KRIITILINE erand:** arveid + tehingu-andmeid EI kustutata kustutuspäringul — raamatupidamisseadus (7 a säilitus) on ülimuslik. Kustutus = pseudonümiseerimine (nimi/e-post/aadress → "kustutatud klient"), tehingu-kirje jääb.

### Mall — vastus ligipääsu-päringule (ET)

> Tere [nimi],
>
> Kinnitame Teie andmepäringu kättesaamist [kuupäev]. GDPR art 15 alusel saadame Teie kohta säilitatavad isikuandmed: konto (nimi, e-post, aadress), tellimuste ajalugu, antud nõusolekud. Vt lisatud fail.
>
> Vastutav töötleja: XLmarket, [reg-nr], [aadress]. Küsimused: [privaatsus-e-post].
>
> Lugupidamisega, XLmarket

### Mall — EN (access response)

> Hello [name],
> We confirm receipt of your data request on [date]. Under GDPR Art. 15 we enclose the personal data we hold about you: account (name, email, address), order history, consents given. See attached file.
> Controller: XLmarket, [reg-no], [address]. Questions: [privacy-email].
> Kind regards, XLmarket

### Mall — kustutus-vastus (ET, lühend)

> Oleme Teie konto pseudonümiseerinud ja turundusnõusoleku tühistanud. Pange tähele: seadusest tulenevalt (raamatupidamisseadus, 7 a) peame säilitama Teie tehtud ostude arved — need ei sisalda enam Teiega seostatavaid isikuandmeid peale seadusega nõutava. (EN: We have pseudonymised your account and withdrawn marketing consent; invoices are retained 7 years as legally required.)

---

## OSA 2 — TOOTETAGASIKUTSUMINE (RECALL)

**Õiguslik alus:** EL 2023/988 (GPSR) — ohtliku toote korral kohustus teavitada kliente + ametit (TTJA / Safety Gate). Säilita müüdud-toodete + ostjate seos (tellimuste andmebaas annab selle).

### Admin-protsess (samm-sammult)

1. **Tuvasta** mõjutatud toode (SKU / `supplier_sku` + partii, kui teada) + oht.
2. **Leia ostjad:** admin → tellimused, filtreeri SKU järgi → e-postide nimekiri.
3. **Teavita TTJA** (Tarbijakaitse ja Tehnilise Järelevalve Amet) + vajadusel Safety Gate, kui oht tõsine.
4. **Saada klientidele** tagasikutsumise-kiri (mall all) — ET+EN keeleprofiili järgi.
5. **Peata müük:** märgi toode OOS / eemalda feedist (admin või `supplier_sku` blokeering).
6. **Paku lahendus:** tagastus+täisraha / asendus / parandus (seo RMA-vooga, F3).
7. **Dokumenteeri:** kuupäev, mõjutatud SKU-d, teavitatud klientide arv, ameti-viide → `reports/recall-<kuupäev>.md`.

### Mall — tagasikutsumise-kiri (ET)

> **OLULINE OHUTUSTEADE — toote tagasikutsumine**
>
> Tere [nimi],
> Olete meilt ostnud toote **[toote nimi, SKU]** (tellimus [nr], [kuupäev]). Oleme tuvastanud ohutusprobleemi: **[kirjeldus]**.
>
> **Palun lõpetage toote kasutamine kohe.** Pakume: täielik raha tagastus / tasuta asendus / parandus — valige [link / vastake kirjale].
> Tagastuse korraldame tasuta. Küsimused: [tugi-e-post / telefon].
>
> Vabandame ebamugavuse pärast. Teie ohutus on meie prioriteet.
> XLmarket

### Mall — EN (recall notice)

> **IMPORTANT SAFETY NOTICE — Product recall**
> Hello [name],
> You purchased **[product name, SKU]** from us (order [no], [date]). We identified a safety issue: **[description]**.
> **Please stop using the product immediately.** We offer: full refund / free replacement / repair — choose via [link / reply]. Return is free of charge. Questions: [support].
> We apologise for the inconvenience. Your safety is our priority.
> XLmarket

---

## RAKENDUS

- **Mallid → storefront/backend keeleprofiil** (`config/locales/{et,en}.json` või `messages/*.json`) kui kuvatakse poes; e-kirja-mallid → backend e-posti-mall (nagu olemasolev invoice/credit-note). Launch'iks piisab **staatilisest dokumendist + admin-juhendist** (käsitsi saatmine), automatiseerimine hiljem.
- **GPSR tootelehe-väljad** (tootja + EL vastutav isik + hoiatused) = eraldi töö (su item 4), tarnija-SSoT-st — vt `suppliers.yaml` `gpsr.*` (tarnija-küsimustik plokk 5).
- **Juriidika enne launchi:** vastutava töötleja rekvisiidid (OÜ nimi/reg-nr/aadress) + privaatsus-e-post + TTJA kontakt sisesta mallidesse.

*Koostatud: 2026-12-19. Staatiline, LLM ei kasutatud.*
