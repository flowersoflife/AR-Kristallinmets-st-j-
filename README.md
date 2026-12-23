# Kristallinmetsästäjä

Kännykällä pellolla pelattava fantasiapeli, jossa sijainti (GPS) ja AR yhdistyvät. Selainpeli (PWA): ei asennusta, avataan linkistä.

Pelaaja luo ympärilleen noin 150 metrin pelialueen, ja pellolle syntyy taikakristalleja. Puhelin vaakatasossa näyttää tutkan; pystyyn nostettuna aukeaa kameranäkymä, jossa kristallit näkyvät valopylväinä oikeissa suunnissa. Lähellä (alle ~10 m) tulee näkyviin "Kerää kristalli" -nappi; kameranäkymässä kristallia voi myös napauttaa. Tutkan taustalla on OpenStreetMap-kartta.

## Uudet pelit (pelivalikko)

Peli aukeaa valikkoon. Jokaisen pelin voi pelata ulkona GPS:llä tai kokeilla sisällä ruudun ohjaimella.

- **Taikakylä** – kokeilu: kartan rakennukset korvataan samankokoisilla fantasiarakennuksilla. Pohjat tulevat OpenStreetMapista (OpenFreeMapin vektoritiilet). **Kohdista**-tilassa rakennuksen nurkka vedetään oikean talon nurkkaan, mikä korjaa GPS:n, kompassin ja korkeuden; nipistys säätää kameran kuvakulmaa.
- **Hallan lohikäärme** – toimintapeli: tähtää ja ammu, väistä jääiskut kävelemällä, hae nuolia tulien luota.
- **Tähtiseppä** – kävele pudonneen tähden luo ja piirrä tähtikuva kääntämällä puhelinta. Eläimet heräävät eloon.
- **Virvatulten piiritys** – kävelyreitti piirtää valomuurin; suljettu kehä vangitsee sisällä olevat virvatulet.
- **Uponnut pelto** – valokuvasafari merenpohjaksi muuttuneella pellolla, happi täytetään kuplalähteillä.

## Pöytäpelit

Peli rakentuu oikean pöydän päälle. Androidin Chromessa pöytä tunnistetaan (WebXR `plane-detection`, varalla `hit-test`), ja ankkuri pitää pelin paikallaan. Ilman WebXR:ää lauta asetetaan käsin kameranäkymään, ja tietokoneella pelataan mallipöydällä. Osoite `?poyta=siege|marble|tower` avaa pelin aloituksen suoraan.

- **Reunan yli** (`siege`) – hiidet kiipeävät pöydän oikean reunan yli, linnaa puolustetaan torneilla ja salamalla
- **Kuilun kuula** (`marble`) – pöytään aukeaa kuilu, jonka päällä kallistellaan kuulalabyrinttia
- **Torni kattoon** (`tower`) – kerrosten pinoaminen oikeaan huoneeseen

Koodi on kansiossa `src/table`: `place.ts` etsii pöydän, `fit.ts` sovittaa laudan pöydän reunoihin, `kit.ts` sisältää varjot ja pöydän peiton, `game.ts` pelien yhteisen rajapinnan. Säännöt ovat erillään grafiikasta ja testattu: `siegeRules.ts`, `labyrinth.ts`, `stack.ts`.

## Seinien takana (sisäpeli)

Huoneen seinät ja katto muutetaan tiilimuuriksi ja lattia kivilaatoiksi, joiden reiät paljastavat taivasmaailman. Koodi on kansiossa `src/room`:

- `view.ts` – WebXR-näkymä (Androidin Chrome, `plane-detection`) ja varatila ilman WebXR:ää (kamera + asentoanturi, paikallaan seisten)
- `scan.ts` – huoneen mittaus: automaattinen tunnistus tai kulmien merkintä käsin
- `depth.ts` – seinät syvyyskuvasta (tasaiset seinät, joita tasojen tunnistus ei löydä)
- `geom.ts` – tasoista seiniksi, seinistä huoneeksi, osumat (testattu)
- `walls.ts` – murtuvat pinnat: ehjä tiili kirjoittaa syvyyden, joten toinen maailma näkyy vain rei'istä
- `world.ts`, `game.ts` – taivasmaailma ja pelin kulku

Kokeilutila "Käsiohjaus ja lasitila" (rasti pelin aloituksessa):

- `hand/` – käsi tunnistetaan puhelimessa omassa säikeessään (MediaPipe Hand Landmarker, malli `public/models`), tähtäys sormien väliin, laukaus nipistyksellä. Paketti on lukittu versioon 0.10.32, koska uudemmat lähettävät käyttötietoja Googlelle.
- `feed.ts` – kamerakuva tekstuurina: AR-tilassa WebXR `camera-access`, varatilassa video
- `glasses.ts` – kuva erikseen kummallekin silmälle Cardboard-tyyppistä koteloa varten; ilman kättä ampuu katse

Ilman kameraa (tietokone) peli käyttää mallihuonetta; `?skannaa` pakottaa mittauksen myös silloin.

## Neljän seinän sisällä (kuusi strategiapeliä omassa huoneessa)

Huone mitataan kerran kiertämällä se puhelin kädessä, ja sen jälkeen samassa AR-istunnossa voi pelata mitä tahansa kuudesta pelistä. Pelikenttä on oikea huone: seinät, lattia ja huonekalujen tasot. Osoite `?koti` avaa kokoelman, `?koti=liesi` suoraan yhden pelin. Ilman WebXR:ää pelataan mallihuoneessa (neljä erilaista). Mitatun huoneen muoto tallentuu puhelimen omaan tietokantaan, ja seuraavalla kerralla puhelin tunnistaa huoneen muutaman sekunnin vilkaisusta (`scan/known.ts`, `scan/memory.ts`). Jokaisesta tasosta saa pisteet ja ennätyksen, ja "Haasta kaveri" antaa kaverin yrittää samaa tasoa samalla puhelimella. Tähdistä ansaitsee pronssi-, hopea- ja kultapatsaita, jotka seisovat huoneen oikealla hyllyllä tai pöydällä (`prizes.ts`, `trophies.ts`, paikan etsii `scan/row.ts`).

- **Muurinmurtajat** (`liesi`) – viholliset murtautuvat oikeista seinistä läpi, ja kotiliettä puolustetaan huonekaluille sijoitetuilla tontuilla
- **Hyllyjen herrat** (`hyllyt`) – kylät nousevat hyllyille, pöydille ja sohvalle; väki liitää alas nopeasti ja nousee ylös hitaasti
- **Kevät ja Halla** (`kevat`) – huoneen pinnat vallataan kukilla ennen kuin jää ehtii ne peittää
- **Linnasota** (`linna`) – katapulttitaistelu huonekalulta toiselle fysiikkamoottorilla
- **Valon verkko** (`valo`) – vuoropohjainen aluevaltaus: kolme toisensa näkevää prismaa valaisee kolmion, ja huonekalut katkaisevat säteet
- **Hiirenhiljaa** (`hiiri`) – hiiviskely omalla keholla: kissojen lyhdyt näkevät puhelimen, ja huonekalut antavat suojan

**Kaveri hyökkää** (Muurinmurtajat): toinen puolustaa oikeaa huonettaan AR:ssä, ja toinen näkee sen omalla puhelimellaan nukkekotina, murtaa seiniin reikiä ja lähettää joukkoja sinne, minne puolustaja ei katso. Hyökkääjä ei tarvitse AR:ää. Kutsulinkki on `?hyokkaa=KOODI`, puolustajan suora linkki `?puolusta`. Huoneen muoto, puolustajan paikka ja katseen suunta kulkevat julkisen MQTT-välittäjän kautta salattuina koodista johdetulla avaimella, eikä koodi näy välittäjälle. Kamerakuva ei lähde puhelimesta. Kahden välilehden kokeilu ilman verkkoa: lisää molempiin osoitteisiin `&valittaja=tama`.

Koodi on kansiossa `src/home`:

- `scan/` – huoneen mittaus: syvyyskuvat yhdistetään tilavuudeksi omassa säikeessään (`worker.ts`, `build.ts`), tulos on `Home` (`home.ts`): pinnat, näkyvyys, reitit ja osumat. `rooms.ts` sisältää mallihuoneet.
- `calibrate.ts` – mittauksen näkymä; nurkat voi merkitä myös käsin
- `engine/` – yhteinen moottori: näkymä ja valaistus (`stage.ts`, `skin.ts` valaisee ja varjostaa huoneen oikeat pinnat), mallit (`toys.ts`, kaikki yhdellä piirtokutsulla), hahmojen liikkeet (`puppet.ts`), tehosteet, musiikki, värinä (`haptics.ts`, kulkee äänitehosteiden mukana) ja käyttöliittymä. `breach.ts` tekee seiniin reiät ja `yard.ts` linnojen fysiikan (Rapier, ladataan vasta Linnasodassa).
- `games/` – pelit. Jokaisella on `bot(dt, taito)`, jolla vaikeus on viritetty.
- `raid/` – kaverin hyökkäys: säännöt ja viestit (`rules.ts`), salattu yhteys (`secret.ts`, `link.ts`), huone pieneksi paketiksi (`room.ts`), talon puoli (`host.ts`, laskee kaiken) ja hyökkääjän nukkekoti (`doll.ts`, `orbit.ts`, `attack.ts`)

3D-mallit syntyvät koodista: `tools/art/build.py` (Blenderin Python-moduuli) kirjoittaa tiedoston `public/home/toys.bin`. Kuvakkeet piirtää `tools/art/icons.mjs` ja kansikuvat kuvataan peleistä työkalulla `tools/art/cards.mjs`. `tools/art/play.html?manual` avaa pelin testille, joka askeltaa kelloa itse.

## Taikapallot (tarkka moninpeli)

Kaksi tai useampi pelaaja ampuu toisiaan taikapalloilla. Osuma ratkeaa kamerakuvasta, ei GPS:stä. Linkki `?pallot=KOODI` avaa pelin aloituksen. Koodi on kansiossa `src/bolt`:

- `detect/` – ihmisten tunnistus puhelimessa omassa säikeessään (EfficientDet-Lite0, `public/models/person_detector.tflite`). Kuvasta leikataan kohteen ympäriltä neliö, jotta kaukainenkin ihminen erottuu. Kamerakuva ei lähde puhelimesta.
- `aim.ts` – seuranta, osuman laskenta, pelaajan tunnistus ja kuvakulman tarkentuminen (testattu). Pallo osuu, jos ihminen on pallon kohdalla sillä hetkellä, kun pallo saapuu hänen etäisyydelleen.
- `match.ts` – säännöt ja viestit (testattu). Ampujan puhelin ratkaisee osuman, osuman saaneen puhelin elämät ja kilven.
- `avatar.ts`, `editor.ts` – oma hahmo: kuusi lajia, värit, päähine ja varuste. Hahmo tallentuu puhelimeen ja piirtyy muiden kuvassa pelaajan päälle.
- `bugs.ts` – apuötököiden mallit.
- `game.ts` – näkymä ja ohjaus.

Loitsut kuluttavat manaa (enintään 100, palautuu 8/s). Hinnat ja vahingot ovat `match.ts`:n `BOLT`-taulukossa. Pallo 8, iso pallo 24, jääpallo 18 (vie manaa ja pysäyttää sen palautumisen), kilpi 20 ja parannus 35.

Apuötököitä voi olla kolme kerralla: tulikärpänen (35) ampuu, kivikuoriainen (35) ottaa osumat omistajansa puolesta ja hämähäkki (30) juoksee puremaan. Omistajan puhelin päättää ötökän elämistä. Jokainen puhelin laskee ötökän paikan omistajan ja kohteen väliseltä linjalta, joten yhteistä koordinaatistoa ei tarvita. Kärpäsen ammuksen väistää astumalla sivulle yli 0,7 m.

GPS ja kompassi vain kertovat, kuka kuvassa näkyvä ihminen on. Kolmen tai useamman pelissä **Kuka?** opettaa pelaajan vaatteiden värit kaikille.

Merkkikohdistus on valinnainen (`&merkit=1` tai `2`, Androidin Chrome). Pelaajat katsovat alussa samoja maassa olevia merkkejä, jotka tulostetaan tiedostosta `public/merkit.pdf` (tekijä `tools/merkit.py`). WebXR seuraa sen jälkeen puhelimen liikettä, ja puhelimet lähettävät paikkansa merkin suhteen. Paikka kertoo, kuka kuvassa on, ja ratkaisee osuman silloin, kun kamera ei näe kohdetta. Nimilapussa näkyy, montako senttiä merkki ja kamera ovat eri mieltä. **Kohdista** korjaa ajelehtimisen kesken pelin. Koodi: `marker/tag.ts` (merkin kulmat kuvasta), `marker/solve.ts` (paikka ja suunta), `marker/align.ts` (näkymä).

Tunnistus mitattiin 120 COCO-valokuvalla: 45 kuvapisteen korkuinen ihminen löytyi 84 %:ssa ja 60 pisteen 92 %:ssa kuvista, ja sivusuunnan virhe oli mediaanina noin 2 % ihmisen korkeudesta. 1080p-kameralla 60 pistettä vastaa laskennallisesti noin 40 metriä.

## Loitsukaksintaistelu (moninpeli)

Paina **⚔ Kaksintaistelu**, anna velhollesi nimi ja sama pelikoodi kuin kavereilla (tai luo uusi ja jaa linkki `?peli=KOODI`). Sijainnit jaetaan julkisen MQTT-välittäjän kautta (HiveMQ, varalla EMQX), ilman omaa palvelinta. Muut pelaajat näkyvät tutkalla ja kamerassa velhoina. Nosta puhelin pystyyn, tähtää ristikolla velhoon (ristikko muuttuu vihreäksi) ja paina **🔥 Loitsu**. Osuma vie 25 elämää; nollassa kaadut ja palaat 6 s päästä.

Testaus yhdellä koneella: `?sim&simrand&broker=ws://localhost:8888` kahdessa välilehdessä ja paikallinen MQTT-välittäjä (esim. aedes + websocket).

## Vaihesuunnitelma

1. **Päätökset ja repo** – konsepti A + PWA valittu. Julkaisu GitHub Pagesiin (GPS ja WebXR vaativat HTTPS:n).
2. **Runko** ✅ – Vite + TypeScript, GPS + Kalman-tasoitus, simulaatiotila, tutka, kristallien synty, testit.
3. **Kartta ja pelialue** ✅ – OSM-tiilikartta tutkan taustalle, pelaajan suunta (kompassi).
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
- `src/ar` – etsintänäkymä: kamerakuva, kristallit valopylväinä kompassisuunnissa (gyro + hitaasti korjaava kompassi)
- `src/map` – OpenStreetMap-tiilikartta tutkan taustalle
- `src/map/buildings.ts` – rakennusten pohjat vektoritiilistä; `src/games/architecture.ts` rakentaa niistä mallit ja `src/game/alignment.ts` ratkaisee kohdistuksen
- `src/duel` – kaksintaistelu: säännöt (`rules.ts`, testattu), MQTT-yhteys (`net.ts`), pelitila (`game.ts`) ja kameranäkymän kerros (`finderDuel.ts`)
- `src/games` – uudet pelit: `stage.ts` (kamera, sijainti, kartta, silmukka), `fx.ts` (varjostimet ja hiukkaset), `serpent.ts` (lohikäärme ja merihirviö), `sealife.ts`, `animals.ts`, `audio.ts` (syntetisoidut äänet) sekä pelit `dragon`, `stars`, `wisps` ja `deep`. Kaikki grafiikka luodaan koodissa. `&manual` pysäyttää silmukan, jolloin testi voi askeltaa peliä kutsulla `stage.step(dt)`.
- `tests` – Vitest-testit
