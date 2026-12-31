# Laoseisu import — CSV mall (Järk 2a)

> Täida see fail oma olemasoleva laokauba andmetega. Pärast täitmist annad selle mulle →
> import loeb read, võrdleb tootega, lisab laoseisu. Import ehitatakse koos **undo**-ga
> (iga import = üks `batch_id`, saab täielikult tagasi võtta).

## Veerud

| Veerg | Kohustuslik | Selgitus |
|---|---|---|
| `sku_voi_ean` | jah* | Toote SKU **või** EAN (triipkood). Selle järgi leitakse õige toode. |
| `nimi` | jah*, kui SKU/EAN puudub | Toote nimi. Kui SKU/EAN on täidetud, on `nimi` ainult inimesele loetavuseks (ei kasutata sobitamiseks). |
| `kogus` | jah | Mitu tükki lattu võetakse (täisarv, > 0). |
| `soetushind_eur_neto` | jah | Ühe tüki **soetushind (neto, ilma KM-ita)** eurodes. Koma- või punkt-kümnend mõlemad OK (nt `42,50` või `42.50`). Kaalutud keskmine soetushind arvutatakse automaatselt, kui sama toodet tuleb mitu korda. |
| `seisund` | jah | Üks väärtus: `uus` (täishinnaga müüki), või outlet-aste: `avatud_pakend`, `rikutud_pakend`, `kasutatud`, `kahjustatud`. |

\* Iga rida vajab **kas** `sku_voi_ean` **või** `nimi`. Eelista SKU/EAN — nimi-sobitus on ebatäpsem ja läheb kahtluse korral käsitsi-ülevaatusse.

## Reeglid

- **Esimene rida = päis** (jäta muutmata): `sku_voi_ean,nimi,kogus,soetushind_eur_neto,seisund`.
- Tühja lahtri võib jätta tühjaks (nt `nimi` kui SKU on täidetud).
- Jutumärgid ainult siis, kui väärtuses on koma (nt `"EAN-iga rida, B-partii"`).
- **`seisund=uus`** → toode läheb tavalisse müüki (oma ladu enne dropshippi).
- **Outlet-aste** (avatud_pakend jne) → läheb Outlet-kategooriasse, mitte täishinnaga müüki.

## Mis juhtub pärast importi

1. Iga rida sobitatakse tootega (SKU/EAN → täpne; nimi → fuzzy, kahtlus = ülevaatus).
2. Laoseis lisatakse lattu **Pärnu mnt 211 (Tallinn)**.
3. Soetushind salvestatakse (kaalutud keskmine COGS-i jaoks).
4. Raport: X rida imporditud, Y sobitamata (ülevaatus), `batch_id` + **undo-käsk**.

Mall: [`laoseis-import-mall.csv`](laoseis-import-mall.csv)
