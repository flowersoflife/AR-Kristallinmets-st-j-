# Kristallinmetsästäjä

Kännykällä pellolla pelattava fantasiapeli, jossa sijainti (GPS) ja AR yhdistyvät. Selainpeli (PWA): ei asennusta, avataan linkistä.

Pelaaja luo ympärilleen noin 150 metrin pelialueen, ja pellolle syntyy taikakristalleja. Puhelin vaakatasossa näyttää tutkan; pystyyn nostettuna aukeaa kameranäkymä, jossa kristallit näkyvät valopylväinä oikeissa suunnissa. Lähellä (alle ~12 m) kristallin kerää napauttamalla sitä.

## Vaihesuunnitelma

1. **Päätökset ja repo** – konsepti A + PWA valittu. Julkaisu GitHub Pagesiin (GPS ja WebXR vaativat HTTPS:n).
2. **Runko** ✅ – Vite + TypeScript, GPS + Kalman-tasoitus, simulaatiotila, tutka, kristallien synty, testit.
3. **Kartta ja pelialue** – OSM-tiilikartta tutkan taustalle, pelaajan suunta (kompassi).
4. **AR-kohtaaminen** ✅ – WebXR (Androidin Chrome): kristalli asettuu maahan. Varatila: kamerakuva + kompassi (esim. lumi, iPhone).
5. **Pelikierros** – 10 min ajastin, pisteet, virvatulet, äänet ja värinä.
6. **Peltotesti** – GPS:n heilunta, AR lumella, akun kulutus, etäisyyksien viritys.
7. **Jatko** – riimuloitsut, moninpeli MQTT:llä tai Unity, testin perusteella.

## Kehitys

```bash
npm install
npm run dev      # paikallinen kehityspalvelin
npm test         # logiikan testit (Vitest)
npm run build    # tuotantoversio kansioon dist/
```

Simulaatiotila: lisää osoitteeseen `?sim`. AR:n varatilan voi pakottaa lisäämällä `&ar=fallback`. Liiku nuolinäppäimillä / WASD:lla tai napauta tutkaa, niin pelaaja kävelee sinne.

## Rakenne

- `src/core` – maantiede (etäisyys, suuntima, paikallinen koordinaatisto) ja siemennetty satunnaisuus
- `src/location` – sijaintilähteet (selaimen GPS, simulaatio) ja Kalman-suodatin
- `src/game` – pelialue ja kristallit
- `src/ar` – AR: etsintänäkymä (kaikki kristallit valopylväinä kompassisuunnissa), lähikohtaaminen WebXR:llä ja varatila (kamera + asentoanturi)
- `tests` – Vitest-testit
