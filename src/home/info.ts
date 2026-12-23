/** Sisäpelikokoelman esittely valikkoon. Omassa tiedostossaan, jotta valikko ei lataa pelejä. */
export const HOME_INFO = {
  id: 'home',
  title: 'Neljän seinän sisällä',
  tagline: 'Kuusi strategiapeliä, joiden kenttä on oma huoneesi huonekaluineen',
  how: [
    'Kierrä huone kerran puhelin kädessä ja katso hyllyjä noin metrin päästä. Puhelin mittaa lattian, seinät, sohvan ja hyllyt, ja ensi kerralla se tunnistaa huoneen vilkaisusta.',
    'Valitse peli. Viholliset murtautuvat oikeista seinistä läpi, kylät nousevat hyllyille ja kissat vaanivat sohvan takana.',
    'Kaikki kuusi peliä toimivat samalla mittauksella. Tähdillä ansaitset kultaisia patsaita omalle hyllyllesi.',
  ],
  accent: '#ffc23d',
};

/** Kaverin hyökkäys: toinen puolustaa oikeaa huonettaan, toinen hyökkää omalta puhelimeltaan. */
export const RAID_INFO = {
  id: 'raid',
  title: 'Hyökkää kaverin taloon',
  tagline: 'Hänen oikea huoneensa on sinun nukkekotisi. Murra seinä!',
  how: [
    'Kaverisi puolustaa kotonaan: hän avaa pelin, mittaa huoneensa ja näkee hiidet omilla lattioillaan.',
    'Sinä näet hänen huoneensa nukkekotina, jota voit kiertää. Napauta seinää, niin siihen murtuu reikä.',
    'Lähetä joukot sisään sieltä, minne hän ei katso. Aikaa on kolme minuuttia.',
  ],
  defend: [
    'Lähetä kaverille kutsu. Hän hyökkää omalta puhelimeltaan, missä tahansa hän onkin.',
    'Mittaa huoneesi. Sen muoto näkyy kaverille nukkekotina, ja hän näkee myös, missä seisot ja mihin katsot.',
    'Pidä kotiliesi palamassa kolme minuuttia: heitä lumipalloja, sijoita tonttuja ja muuraa reiät umpeen.',
  ],
  accent: '#b48cff',
};
