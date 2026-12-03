# Plane Survival — käyttöliittymän tilat

**Tehtävä #9 · Frontend · Versio 1.1 · 3. joulukuuta 2026**

Ennen lentopäätöstä pelaaja näkee kohteen, kulutuksen ja lennon seuraukset. Komennon jälkeen hän näkee sijaintinsa, resurssien muutokset ja käytettävissä olevat toiminnot. Tämä määrittely kuvaa näkymien rakenteen, ohjainten tilat ja siirtymät käyttöliittymän toteutusta varten.

[Avaa napsauteltava luonnos](screen-states.html) · [Resurssitasapaino #10](https://github.com/Fiteropp/js-python-plane-game/issues/10) · [Säännöt ja rajapinta #11](https://github.com/Fiteropp/js-python-plane-game/issues/11)

Yläpalkissa voi valita kieleksi englannin tai suomen. Oletuskieli on englanti. **Skenaariot** avaa esimerkkitilanteet. **Pelaa** vie tavalliseen tallennusvalikkoon. Kahden lentoaseman luonnos säilyttää pelin välilehden muistissa sivun uudelleenlataukseen asti. Varsinaisessa pelissä tallennus ja tarkistukset kuuluvat Flaskille tehtävien #10 ja #11 mukaisesti.

## Asettelu ja siirtymät

Suunnitelma noudattaa projektin tekijän luonnosten Pelaa-painiketta, tallennusvalintaa, resurssipaneelin yläpuolista karttaa, tapahtumalokia ja valikon Jatka peliä / Päävalikko -toimintoja. Pelitavoitteet, toimitukset ja polttoainekauppa tulevat määrittelystä v0.7. Tulostaulu, vaikeusasteet, tallennusten poisto ja esinekauppa ovat tämän tehtävän ulkopuolella.

Pelaa → tallennettu tai uusi peli → lentoasemakartta. Kohteen valinta, lennon tiedot, rahtitarjous, lentoonlähtö ja tieto saapumisesta näkyvät samalla karttanäkymällä. Pelin päättyessä avataan tulos. Kartalta pääsee polttoainekauppaan, huoltoon, odottamaan ja tapahtumalokiin.

Leveässä näkymässä kartta on vasemmalla, resurssit ja maapalvelut sen alla ja lentopaneeli oikealla. Loki on alimpana. Enintään 720 pikselin leveydessä järjestys on tiivis kartta, lentopaneeli, resurssit, maapalvelut ja loki. Käytä hiilenharmaita pintoja, hillittyä merikarttaa ja ensisijaisessa toiminnossa meripihkan sävyä. Kirjoita varoitukset ja virheet myös tekstinä. Näytä lentoaseman tunnus, vaikka sijainti tai nimi puuttuisi.

## Näkymät ja ohjainten toiminta

### 1. Päävalikko ja tallennukset

Päävalikko näyttää pelin nimen, tavoitteen ja ensisijaisen **Pelaa**-painikkeen. Pelaa avaa omistajan tallennukset. Latauksen aikana näytetään lataustila. Onnistuneen tyhjän vastauksen yhteydessä näkyvät ”Tallennuksia ei vielä ole” ja **Uusi peli**. Lukuvirheessä näytetään virhe ja **Yritä latausta uudelleen**. Nämä ovat kolme eri tilaa.

Rivillä näkyvät pelin nimi, lentoasema, peliminuutti ja tila. **Jatka** lataa aktiivisen pelin pyynnöllä `GET G`. **Näytä tulos** lataa päättyneen pelin. Kokonainen pelitila määrää avattavan näkymän. **Uusi peli** avaa nimikentän. Nimeen sallitaan 1–40 merkkiä, joista vähintään yksi on muu kuin tyhjämerkki. Hyväksytty syöte avaa **Aloita peli** -painikkeen, joka kutsuu `PUT G`:tä uudella UUID:lla. **Takaisin** palaa luetteloon. Uusi peli säilyttää aiemmat tallennukset.

### 2. Pelinäkymä ja loki

Otsikossa näkyvät nykyinen lentoasema, tallennus, peliminuutti ja voittotavoitteet. Kartan alla näkyvät polttoaine ja säiliön tilavuus, koneen kunto, rahat sekä maine asteikolla 0–100. **Hyväksy toimitus** muuttaa tarjouksen aktiiviseksi samassa lentopaneelissa. Ensimmäisen reitin seuraava painike on **Lennä Tallinnaan**. Laskeutuminen siirtää konemerkin ja näyttää maksun sekä maineen muutoksen kartan vieressä.

Kartta osoittaa nykyisen lentoaseman ja kohteet. Toisen lentoaseman valinta avaa sen ennakkotiedot. Resurssien alla näkyvät kahden viimeisimmän vahvistetun toiminnon peliminuutti, tapahtumat ja muutokset. **Avaa loki** näyttää historian versiojärjestyksessä vanhimmasta uusimpaan. **Näytä lisää** jatkaa kursorista `next_after_version`. Tyhjällä lokilla on oma ilmoitus. **Pelivalikko** avaa valinnat **Jatka peliä** ja **Päävalikko**. Siirtyminen ja lukeminen eivät kuluta peliaikaa. Jatkaminen palauttaa vahvistetun pelin, toimituksen ja paluurajoitukset.

### 3. Lentoaseman valinta ja lähtö

Kohde valitaan karttamerkistä tai lentopaneelin luettelosta. Valitse ainoa lähtöreitti valmiiksi tai aktiivisen toimituksen kohde, jos se on luettelossa. Jos kohteita on useita eikä valintaa ole, pyydä valitsemaan kohde. Näytä lentoaika, polttoaineen tarve ja kuluminen painikkeiden yläpuolella. **Lennon ennakkotiedot** avaa etäisyyden, saapumisminuutin ja resurssit lennon jälkeen. Näytä rajoitukset, puutteet ja määräaikavaroitukset myös tietojen ollessa suljettuina. Kohteen valinta ei kuluta peliaikaa. Lähtö lähettää oman komennon.

| Tila | Painike ja seuraava vaihe |
|---|---|
| Kohdetta ei ole valittu | Estä **Lennä** ja ohjaa valitsemaan rivi tai karttamerkki. |
| `AIRPORT_LOCKED` | Näytä avautumisminuutti ja jäljellä oleva odotusaika. Aikaisin saapumisaika on avautumisminuutti lisättynä lennon kestolla. **Odota N min** lähettää komennon `wait` ja päivittää ennakkotiedot. |
| `INSUFFICIENT_FUEL` | Näytä tarvittavat ja käytettävissä olevat litrat sekä siirtymä polttoainekauppaan. Jos molemmat esteet toteutuvat, näytä molemmat, paluurajoitus ensin. |
| `would_destroy = true` | Kerro koneen tuhoutumisesta ja tappiosta. Dialogin **Takaisin** säilyttää pelin tilan. Vain **Lennä riskistä huolimatta** vahvistaa lennon. Tarjoa myös korjausmahdollisuus. |
| Reittejä ei ole | Selitä aktiivisen pelin puuttuvat reittitiedot ja tarjoa päivitystä. Lopputilassa avaa tulos. Jos kaikkia reittejä koskee tilapäinen paluurajoitus, tarjoa odottamista. |

### 4. Toimituspaneeli

Nykyinen lentoasema ja valittu kohde määrittävät reitin. Näytä siihen sopivan rahtitarjouksen palkkio, mainepisteet ja määräaika heti painikkeiden yläpuolella. **Hyväksy toimitus** lähettää tarjouksen tunnuksen kerran. Kartta, kohdevalinta ja vierityskohta säilyvät, kun toimitus aktivoituu. **Lennä ilman rahtia** ohittaa tarjouksen ja käynnistää lennon. Jos lähtö on estynyt, näytä syy ja tarvittava odotus-, tankkaus- tai korjaustoiminto.

Kohde pysyy valittuna hyväksymisen jälkeen. Kun `game_time = deadline_game_time`, näytä ”Aikaa jäljellä 0 min”. Tehtävä on myöhässä vasta määräajan ylityttyä. Kun `penalty_applied` on asetettu, näytä annettu rangaistus ja puolitettu palkkio. **Peruuta toimitus** avaa seuraukset kertovan vahvistuksen. Peruutuksesta vähennetään enintään 10 mainepistettä, jos rangaistusta ei vielä annettu. Jo annettua rangaistusta ei vähennetä uudelleen. Palvelin päättää toimituksen kohteessa automaattisesti. Näytä `delivery_completed` ja maksettu palkkio lokissa kerran.

### 5. Polttoainekauppa

Näytä lentoasema, käytettävissä olevat rahat, polttoaineen määrä, säiliön tilavuus sekä paikalliset osto- ja myyntihinnat. Pelaaja valitsee **Osta** tai **Myy** ja syöttää positiivisen kokonaislukumäärän litroja. Näytä litrahinta neljän ja kaupan kokonaishinta kahden desimaalin tarkkuudella sekä kaupan jälkeinen saldo ja polttoainemäärä. Suunnan tai määrän vaihtaminen päivittää vain esikatselun.

Poista vahvistuspainike käytöstä, jos kenttä on tyhjä tai määrä on nolla, negatiivinen tai desimaaliluku. Jos ostoa ei voi tehdä, näytä tarvittava summa ja saldo tai säiliössä jäljellä oleva tila. Jos myynti estyy, näytä käytettävissä oleva polttoainemäärä. Säilytä syöte korjaamista varten. Vahvistus lähettää `trade_fuel`-komennon kerran. EFHK:n alkutilanteessa 10 litran osto hintaan 2,0000 jättää saldoksi 980,00 krediittiä ja säiliöön 110,00 l. Samasta alkutilanteesta 10 litran myynti hintaan 1,3000 jättää saldoksi 1 013,00 krediittiä ja säiliöön 90,00 l. Pelikello pysyy molemmissa tapauksissa nollassa.

### 6. Voitto ja tappio

Näytä pelin päätyttyä tulos ja syy, tallennuksen nimi, lentoasema, peliminuutti, neljä lopullista resurssiarvoa sekä mahdollinen viimeisin lokimerkintä. **Avaa loki** avaa historian, josta pääsee takaisin tulokseen. **Uusi peli** avaa nimikentän. **Päävalikko** vie aloitusnäkymään. Tallennuslistassa päättyneen pelin painike on **Näytä tulos**. Pelikomentoja ei voi enää antaa.

| `status / end_reason` | Tulosviesti |
|---|---|
| `won / money` | Voitto. Nykyinen saldo saavutti 5 000 krediittiä. |
| `won / reputation` | Voitto. Maine nousi 100 pisteeseen. |
| `lost / aircraft_destroyed` | Tappio. Lentokone tuhoutui. |
| `lost / cannot_refuel` | Tappio. Käytettävissä olevilla varoilla ja polttoaineella ei päästä yhdellekään reitille, vaikka mahdollinen korjaus ja tankkaus otetaan huomioon. Pelkkä tilapäinen paluukielto ei päätä peliä. |

### Korjaus ja odotus

Näkymä avataan pelinäkymästä. Korjausmäärän alaraja on 0,01 prosenttiyksikköä ja yläraja täydestä kunnosta puuttuva määrä. Näytä hinta kentän `plane.repair_cost_per_point` mukaan (10,00 pistettä kohti), kunto korjauksen jälkeen ja uusi peliminuutti (+60). Jos kone on täysin kunnossa, rahat eivät riitä tai määrä ylittää rajan, kerro syy painikkeen vieressä. Odotusajaksi hyväksytään 1–120 kokonaista minuuttia. Näytä peliminuutti odotuksen jälkeen. Varoita kummassakin toiminnossa, jos toimituksen määräaika ylittyisi. Odottaminen päivittää reitit. Lähtö vaatii erillisen painalluksen.

## Näkymien kytkentä rajapintaan

`G = /api/v1/games/{game_id}`. Käytä tunnistautumisessa saatua pelaajan istuntoa. Rahamäärät, litrat ja kunto välitetään merkkijonoina, joissa desimaalierotin on piste. Litrahinnoissa on neljä desimaalia. Muotoile luvut kielen mukaan vasta näytettäessä. Jos käyttöliittymän lentoasemaluettelosta puuttuu nimi tai sijainti, näytä ICAO-tunnus ja pidä valintaluettelo käytettävissä.

| Näkymä tai toiminto | Luku tai kirjoitus |
|---|---|
| Tallennukset | `GET /api/v1/games` → `games[]`. Luo peli pyynnöllä `PUT G` ja rungolla `{"name":"Northern Run"}`. Jos vastaus katoaa, toista pyyntö samalla UUID-tunnuksella ja täsmälleen samalla nimellä. |
| Peli, jatkaminen, tulos | `GET G` → `state`. Käytä kenttiä `location_ident`, `game_time`, `money`, `reputation`, `plane`, `market`, `active_delivery`, `airport_access`, `status` ja `end_reason`. |
| Lentoaseman valinta | `GET G/routes` → `routes[]`. Lähetä valitulle riville `fly {"destination_ident":"EETN"}`. |
| Toimitukset | `GET G/offers` → `offers[]`. Komennot `accept_delivery` ja `cancel_delivery` saavat parametrin `{"delivery_id":"41"}`. Käytä peruutukseen aktiivisen toimituksen tunnusta. |
| Polttoaine | `trade_fuel {"direction":"buy","litres":10}`. Käytä myydessä arvoa `sell`. |
| Huolto | `repair {"points":"1.51"}` tai `wait {"minutes":69}`. |
| Loki | `GET G/history?after_version=0&limit=20` → `receipts[]` ja `next_after_version`. Käytä seuraavan sivun hakemiseen palautettua kohdistinta. Piilota lisälataus, kun arvo on `null`. |

Jokainen vahvistus lähettää pyynnön `POST G/commands`. Kentät ovat `command_id` (uusi UUID v4), `expected_version` (näytettävä versio), `type` ja `params`. Säilytä vahvistetut resurssit näkyvissä, ilmoita komennon lähetyksestä ja estä uudet komennot vastaukseen asti. Käytä onnistuneen vastauksen tilaa `state` ja näytä `receipt.changes` ja `receipt.events`. Päivitä reitit ja tarjoukset. Salli luettelosta valittu toiminto vain, kun sen `state_version` vastaa näkyvän pelitilan versiota.

## Estyneet toiminnot ja virheet

Valitse lyhyt suomenkielinen tai muun valitun kielen mukainen viesti kentän `error.code` perusteella. Hae kentän nimi, summat, versiot ja minuutit kohteesta `error.details`. Näytä syötevirhe kentän vieressä ja toimintovirhe kyseisessä paneelissa. Jos yhteys tai käyttöoikeus katkeaa, näytä ilmoitus ja toiminto tilanteen korjaamiseksi. Osoita latauksen olevan käynnissä. Tyhjällä tulosjoukolla on oma viestinsä. Jos luku epäonnistuu, pidä viimeksi vahvistetut arvot näkyvissä ja kerro niiden olevan viimeisin tunnettu tila.

| HTTP | Koodi | Käyttöliittymän toiminta |
|---|---|---|
| 400 / 415 | `INVALID_JSON`, `UNSUPPORTED_MEDIA_TYPE` | Näytä tekninen virhe ja säilytä syöte. Tarkista käyttöliittymän JSON-koodaus ja sisältötyyppi ennen uutta pyyntöä. |
| 401 | `UNAUTHENTICATED` | Keskeytä komennot. Tarjoa kirjautumista ja lataa sen jälkeen pelaajan tallennukset uudelleen. |
| 404 | `GAME_NOT_FOUND` | Kerro, ettei tallennus ole käytettävissä. Palaa päivitettyyn tallennuslistaan. |
| 404 / 422 | `AIRPORT_NOT_FOUND`, `ROUTE_UNAVAILABLE` | Poista vanha valinta, päivitä reitit ja tarjoa toista lentoasemaa. |
| 404 / 409 | `DELIVERY_NOT_FOUND`, `DELIVERY_NOT_ACTIVE`, `OFFER_UNAVAILABLE`, `DELIVERY_ACTIVE` | Päivitä pelitila ja tarjoukset. Jos paikka on varattu, avaa aktiivinen toimitus. Jos valinta on poistunut, näytä tuore luettelo tai tyhjän luettelon viesti. |
| 409 | `AIRPORT_LOCKED`, `INSUFFICIENT_FUEL` | Näytä avautumisminuutti ja odotusaika tai tarvittavat ja käytettävissä olevat litrat. Tarjoa odotusta tai tankkausta. |
| 409 | `INSUFFICIENT_FUNDS`, `TANK_CAPACITY`, `REPAIR_LIMIT` | Näytä hinta ja saldo, säiliön vapaa tila tai suurin sallittu korjaus. Säilytä syötetty arvo muokkausta varten. |
| 422 | `INVALID_INPUT` | Osoita `details.field`, näytä sallittu muoto tai vaihteluväli ja siirrä kohdistus kenttään. |
| 409 | `STALE_STATE` | Kerro, että pelitila muuttui. Lataa tila, reitit ja tarjoukset uudelleen. Näytä uusi arvio ja odota uutta vahvistusta uudella tunnuksella. |
| 409 | `GAME_FINISHED` | Lataa lopputila, näytä tulos ja tarjoa pääsy lokiin. |
| 409 | `GAME_ID_IN_USE`, `COMMAND_ID_REUSED` | Jos pelitunnus on jo käytössä, päivitä tallennukset ja tarjoa aiemman pelin avaamista tai uuden pelin luontia. Jos komentotunnus on jo käytössä eri sisällöllä, päivitä tila ja loki. Anna uusi tunnus vain uudelle vahvistetulle toiminnolle. |
| 503 | `STORAGE_UNAVAILABLE` | Tarjoa epäonnistuneen luvun uusimista. Jos kirjoituksen tulos jäi epäselväksi, tarjoa alkuperäisen tapahtuman tarkistusta alla kuvatulla tavalla. |
| 503 | `DATASET_INVALID` | Kerro, että pelin lähtötiedoissa on virhe. Tarjoa paluuta valikkoon ja uutta yritystä tietojen korjaamisen jälkeen. |

**Kirjoituspyynnön vastaus katosi.** Kerro, että toiminnon tulos on vielä epäselvä. Säilytä alkuperäinen UUID ja pyynnön runko asiakassovelluksessa myös sivun uudelleenlatauksen yli. **Tarkista tapahtuma** toistaa saman pyynnön alkuperäisine `expected_version`-arvoineen. Jos kyse on pelin luonnista, toista alkuperäinen `PUT G`. Tunnista lokin kaksoiskappaleet pelin ja tulosversion tai komennon tunnuksen perusteella. Jos palautettu versio on vanhempi, pidä uudempi näkyvissä. Estä uuden oston, korjauksen tai lennon lähetys, kunnes aiemman pyynnön tulos selviää.

## Näppäimistö ja palaute

Kaikkia toimintoja voi käyttää näppäimistöllä. Lentoasemaluettelo toimii karttamerkkien vaihtoehtona. Siirrä kohdistus siirryttäessä uuden näkymän otsikkoon. Varoitusikkunassa kohdista ensin turvalliseen vaihtoehtoon. Esc sulkee ikkunan ja palauttaa kohdistuksen sen avanneeseen painikkeeseen. Anna kentille pysyvät nimikkeet ja yhdistä virheviesti oikeaan kenttään. Käytä värin lisäksi tekstiä, joka kertoo syyn ja seuraavan mahdollisen toimen. Ilmoita latauksesta ja onnistumisesta määrityksellä `role="status"` ja virheistä määrityksellä `role="alert"`. Näytä tilapäisen eston aikana näkyvä tilailmaisin.

## Käyttöliittymän hyväksymistapaukset

- [ ] Luo peli tyhjästä tallennuslistasta, palaa valikkoon ja jatka tallennusta. Aika, resurssit ja hyväksytty toimitus säilyvät. Päättynyt tallennus avaa tuloksen.
- [ ] Hyväksy EFHK → EETN ja lähde heti. Minuutilla 51 odotetut arvot ovat 1 401,16 krediittiä, 84,92 l, kunto 98,49 % ja maine 30. Loki näyttää yhden 401,16 krediitin palkkion.
- [ ] Valitse saapumisen jälkeen EFHK. Lähtö on estetty minuuttiin 120 asti. Odota 69 minuuttia. Lentopainike aktivoituu ja kone pysyy EETN:ssä.
- [ ] Hyväksy sama tarjous kahdessa uudessa pelissä ja odota ennen lähtöä 60 tai 61 minuuttia. Saapuminen minuutilla 111 tuottaa 401,16 krediittiä ja +10 mainepistettä. Minuutilla 112 palkkio on 200,58 ja maineesta vähennetään enintään 10 pistettä yhden kerran.
- [ ] Kokeile kaupassa tyhjää kenttää, nollaa, desimaalimäärää, liian kallista ostoa, säiliön ylitystä ja liian suurta myyntiä. Kokeile onnistunutta kauppaa ja kadonnutta vastausta. Tarkistus tuottaa yhden kaupan ja yhden lokimerkinnän.
- [ ] Avaa koneen tuhoava lento. Sulje vahvistus Esc-näppäimellä ja tarkista, että tila säilyi. Hyväksy sitten koneen menetys. Tarkista kummatkin voittosyyt ja kummatkin tappiosyyt sekä siirtymät lokiin ja uuteen peliin.
- [ ] Vaihda kieltä, avaa samat tilat kapealla näytöllä ja valitse lentoasema näppäimistöllä. Tarkista lataus, tyhjä lista, lukuvirhe, vanhentunut versio ja tunnistautumista vaativa tila erikseen.
- [ ] Hyväksy tarjous kartalla ja lennä kahdella painalluksella. Tarkista, että kartta pysyy paikallaan, maksu näkyy sen vieressä ja kielenvaihto säilyttää pelin.
