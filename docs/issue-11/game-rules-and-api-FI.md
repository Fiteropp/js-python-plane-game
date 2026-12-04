# Plane Survival — pelisäännöt ja rajapintasopimus

Tehtävä #11 · Backend · Tiimin arvioitavaksi
Säännöt 1. joulukuuta 2026. Tekstiä muokattu 3. joulukuuta.

Tässä ovat peliajan, toimitusten ja paluulentojen säännöt sekä JavaScriptin ja Flaskin väliset pyynnöt. Selain pyytää laskelman ennen toimintoa ja saa tallennetun pelitilan sen jälkeen. Palvelin tekee kaikki pelin laskelmat.

Kommitissa `6bfe33b` on jo `GET /api/health`. Alla kuvatut `/api/v1`-rajapinnat pitää vielä toteuttaa.

Tehtävän #10 resurssitasapaino (lähdedokumentti ei sisälly tähän kansioon) · [JSON-skeemat ja esimerkit OpenAPI-tiedostossa](openapi.json)

## 1. Peliaika ja toimitusten määräajat (D04)

Uusi peli alkaa arvosta `game_time = 0`. Aika lasketaan kokonaisina peliminuutteina. Onnistuneen toiminnon kesto lisätään kelloon kerran. Kun pelaaja ei tee mitään, kello pysähtyy. Myöskään selaimen sulkeminen tai tallennuksen lataaminen Continue-toiminnolla ei muuta aikaa.

| Toiminto | Muutos kenttään `game_time` |
|---|---:|
| Lento | `ceil(30 + 60 × d / speed)` minuuttia. `d` on tehtävän #10 mukainen etäisyys kilometreinä. Lähtönopeus on 300 km/h, kun kunto on vähintään 50 %, ja 240 km/h, kun kunto on yli 0 % mutta alle 50 %. |
| Korjaus millä tahansa sallitulla positiivisella prosenttiyksikkömäärällä | 60 minuuttia |
| `wait`-komento | Pyydetty kokonaismäärä minuutteja väliltä 1–120. Odottaminen maassa on ilmaista. |
| Toimituksen hyväksyminen, peruuttaminen tai palkkion maksaminen, polttoaineen osto tai myynti | 0 minuuttia |
| Tilan lukeminen, lennon ennakkolaskenta, komennon hylkäys tai vahvistetun komennon toisto | 0 lisäminuuttia |

Pelaajalla voi olla yksi toimitus kerrallaan. Kun hän hyväksyy sen, palvelin lukitsee määräajan ja palkkion:

- `deadline_game_time = accepted_at_game_time + quoted_flight_minutes + 60`. Lasketaan suoran lennon kesto koneen senhetkisellä kunnolla ja lisätään tunti.
- `reward_money = round2(250 + 1.5 × direct_distance_km)`. Pyöristetään kahteen desimaaliin, tasan puolikas ylöspäin.

Määräaika ja täysi palkkio eivät muutu hyväksymisen jälkeen. Korjaus, odotus ja kiertoreitit vievät toimitukseen varattua aikaa.

| Tapahtuma | Mitä palvelin tallentaa |
|---|---|
| Kone saapuu kohteeseen, kun `game_time <= deadline_game_time` | `completed / on_time`, täysi palkkio ja +10 mainepistettä. |
| Peliaika ylittää aktiivisen tehtävän määräajan ensimmäisen kerran | −10 mainepistettä kerran, `penalty_applied = true`. Tehtävä pysyy aktiivisena myös silloin, kun kone laskeutuu muulle lentoasemalle. |
| Kone toimittaa rahdin määräajan jälkeen | `completed / late`, puolet täydestä palkkiosta pyöristettynä funktiolla `round2`. Jos määräaika ylittyi tällä lennolla, palvelin vähentää ensin mainepisteet myöhästymisestä. |
| Pelaaja peruuttaa aktiivisen tehtävän | `failed`, rahtitila vapautuu eikä palkkiota makseta. Vähennä 10 mainepistettä vain, jos rangaistusta ei ole vielä sovellettu. |
| Lentokone tuhoutuu | Pelikerta päättyy tappioon. Aktiivisen tehtävän tilaksi tulee `failed`. Palkkiota tai lisärangaistusta ei anneta. |

Maine pysyy välillä 0–100. Laskeutuminen toiselle lentoasemalle ei peruuta toimitusta.

Lentokomento maksaa palkkion kohteeseen saavuttaessa. Maksun jälkeen tarkistetaan, voiko pelaaja jatkaa lentämistä polttoaineen puolesta, ja sitten tehtävän #10 voittoehdot. Jos kone tuhoutuu, peli päättyy tappioon eikä toimituksesta makseta. Pelin päättyessä avoimen toimituksen tilaksi tulee `failed` ilman lisärangaistusta.

### Milloin tarjoukset vaihtuvat

Tarjoukset päivitetään uuden pelin alussa ja jokaisen onnistuneen komennon lopuksi. Edellisen version hyväksymättömät tarjoukset poistuvat ilman rangaistusta. Jos peli on aktiivinen eikä pelaajalla ole toimitusta, luodaan yksi tarjous jokaiselle avoimelle 50–800 km:n suoralle reitille.

Mukaan otetaan vain lennot, joiden tavallisesta kulumisesta kone selviää ja joille se pystyy lähtemään. Polttoainetta pitää olla tarpeeksi, tai pelaajan pitää voida ostaa riittävä määrä kokonaisia litroja. Rahojen ja säiliön tilan on riitettävä ostoon. Korjauksen jälkeen saatavuus tarkistetaan uudelleen.

Saman tilaversion lukeminen palauttaa samat tarjoustunnisteet. Kun pelaaja hyväksyy yhden tarjouksen, muut poistuvat. Määräaika lasketaan hyväksymisestä.

## 2. Paluurajoitus ja odottaminen (D05)

Kun kone lähtee lentoasemalta A minuutilla `t`, paluulennolle A:han saa lähteä aikaisintaan minuutilla `t + 120`. Rajoitus koskee vain kyseistä peliä. Se tarkistetaan ennen paluulennon lähtöä: jos `game_time < locked_until_game_time`, komento hylätään. Täsmälleen avautumisminuutilla lähtö on sallittu. Paluulennon kesto ei vaikuta tarkistukseen.

Jokainen uusi lähtö A:sta aloittaa 120 minuutin jakson uudelleen. Pelin aloittaminen EFHK:ssa ei aseta rajoitusta.

Esimerkiksi: lähtö EFHK:sta minuutilla 0 ja saapuminen EETN:ään minuutilla 51. EFHK avautuu 69 minuutin kuluttua. Pelaaja voi lentää muualle tai käyttää komentoa `wait(69)` ja lähteä takaisin minuutilla 120.

Odottaminen ei kuluta rahaa, polttoainetta eikä koneen kuntoa, mutta toimituksen määräaika lähestyy.

Jos kaikki kohteet ovat tilapäisesti suljettuja, `routes` näyttää avautumisajat ja `wait` pysyy käytössä. Pelkkä paluurajoitus ei aiheuta tappiota. Polttoainetta tarkistettaessa huomioidaan myös suljetut reitit ja tehtävän #10 mukainen korjaus 50 %:n kuntoon, jos siihen on varaa. Jos pelin tiedoissa ei ole lentoasemalta yhtään reittiä, palautetaan `DATASET_INVALID`.

Käynnit tallennetaan tauluun `airport_visit` ja avautumisajat kenttään `airport_access.locked_until_game_time`. Kenttä `unlock_at_visit_seq` jätetään arvoon `NULL`. Continue palauttaa tallennetun peliajan ja siihen sidotut rajoitukset.

## 3. Pyynnöt Flaskille

JavaScript kutsuu Flaskia HTTP:n kautta samasta originista. Tiedot ovat UTF-8-koodattua JSONia. Pelipyyntöihin tarvitaan `Authorization: Bearer <player-key>` ja rungollisiin pyyntöihin lisäksi `Content-Type: application/json`.

Avain kuuluu aktiiviselle pelaajatilille, joka on luotu projektin käyttöönotossa. Palvelin tunnistaa tallennuksen omistajan avaimesta.

Selain lähettää valitun toiminnon ja näyttää vastauksen. Flask tarkistaa polttoaineen kulutuksen, hinnat, palkkiot, reitin saatavuuden ja uuden peliajan.

Taulukon lyhenne `G` tarkoittaa polkua `/api/v1/games/{game_id}`. Pelien ja komentojen tunnisteet ovat pienin kirjaimin kirjoitettuja UUID v4 -merkkijonoja. Toimitusten tunnisteet tallennetaan SQL BIGINT -arvoina ja lähetetään JSONissa merkkijonoina, esimerkiksi `"41"`. Tyhjät listat palautetaan muodossa `[]`.

| Pyyntö | Mitä lähetetään | Vastaus |
|---|---|---|
| `GET /api/health` | Nykyinen rajapinta, ei avainta eikä runkoa | `200 {"status":"ok","database":"connected"}`. Tietokannan ollessa poissa käytöstä nykyinen versio palauttaa `503 {"status":"error","detail":"…"}`. |
| `GET /api/v1/games` | Pelaajan avain | `200 {games}`. Pelaajan omat tallennukset viimeisimmästä päivityksestä alkaen. Saman päivitysajan tallennukset järjestetään nousevasti kentän `game_id` mukaan. |
| `PUT G` | Uusi UUID polussa, `{"name":"Northern Run"}`. Nimi on 1–40 merkkiä pitkä ja sisältää vähintään yhden muun merkin kuin tyhjämerkin. | `201 {state}`, versio 1. Pyyntö samalla omistajalla, UUID:lla ja täsmälleen samalla nimellä palauttaa `200` sekä nykytilan. Eri nimi omalle olemassa olevalle UUID:lle antaa `409 GAME_ID_IN_USE`. |
| `GET G` | Tallennuksen UUID | `200 {state}`. Continue lataa viimeksi vahvistetun version. |
| `GET G/routes` | Nykyinen pelikerta | `200 {state_version,routes}`. Kaikki reittiverkon suorat yhteydet, myös tilapäisesti suljetut. Reitillä on etäisyys, kulutus, kuluminen, minuutit, `would_destroy`, avautumisaika ja `blocked_by`-luettelo. |
| `GET G/offers` | Nykyinen pelikerta | `200 {state_version,offers}`. Tarjouksessa on tunniste, lähtöpaikka, kohde, raha- ja mainepalkkio, suoran lennon kesto sekä aikaraja. |
| `POST G/commands` | `{command_id,expected_version,type,params}` | `200 {state,receipt}`. Koko pelitila ja yhden vahvistetun komennon tulos. |
| `GET G/history` | `after_version` ≥ 0 (oletus 0), `limit` 1–100 (oletus 20) | `200 {state_version,receipts,next_after_version}`. Sivulla ovat kursoria suuremmat versiot nousevassa järjestyksessä. Seuraava kursori on sivun viimeisen tietueen versio tai lopussa `null`. |

Uusi peli saa tehtävän #10 alkuarvot ja ensimmäisen käynnin EFHK:ssa. Historia on aluksi tyhjä. Merkinnät syntyvät onnistuneista pelikomennoista, jotka tallennetaan automaattisesti.

Continue palauttaa myös aktiivisen toimituksen ja lentoasemien ajastimet. Pelin päätyttyä tilaa ja historiaa voi edelleen lukea, mutta reitti- ja tarjouslistat ovat tyhjät.

| `type` | Esimerkki pakollisesta `params`-objektista | Mitä palvelin tekee |
|---|---|---|
| `accept_delivery` | `{"delivery_id":"41"}` | Tarkista tarjouksen voimassaolo ja vapaa tehtäväpaikka, sitten vahvista määräaika. |
| `cancel_delivery` | `{"delivery_id":"41"}` | Peruuta juuri tämä aktiivinen tehtävä. |
| `fly` | `{"destination_ident":"EETN"}` | Tarkista reitti, paluurajoitus ja polttoaine, lennä ja käsittele kohteeseen saapuva toimitus. |
| `trade_fuel` | `{"direction":"buy","litres":10}` | Osta (`buy`) tai myy (`sell`) positiivinen määrä kokonaisia litroja paikallisilla `state.market`-hinnoilla. |
| `repair` | `{"points":"1.51"}` | Positiivinen kahden desimaalin merkkijono, enintään `100.00`. Korjauksen tulee mahtua puuttuvaan kuntoon ja pelaajan varojen on riitettävä. |
| `wait` | `{"minutes":69}` | Siirrä kelloa 1–120 minuutilla ja tarkista toimituksen määräaika sekä lentoasemien ajastimet. |

Vastauksen `routes` tyhjä `blocked_by` tarkoittaa, että lennolle voi lähteä. Jos molemmat rajoitukset ovat voimassa, järjestys on `AIRPORT_LOCKED`, sitten `INSUFFICIENT_FUEL`. Arvo `would_destroy = true` varoittaa, että tavallinen kuluminen tuhoaa koneen. Tehtävän #10 mukaan pelaaja saa silti valita lennon.

Reitti- ja tarjouslistojen on vastattava näytöllä olevan pelitilan versiota.

## 4. Pelitila, versiot ja pyynnön toistaminen

Objektin `state` pääkentät ovat `game_id`, `name`, `state_version`, `game_time`, `location_ident`, `status` ja `end_reason`. Pelaajan resurssit ovat `money`, `cumulative_income` ja `reputation`. Objekti `plane` sisältää polttoaineen, säiliön tilavuuden, koneen kunnon ja tilan sekä korjaushinnan prosenttiyksikköä kohden. Paikalliset litrahinnat ovat objektissa `market`.

Rahat, litrat ja prosentit lähetetään kahden desimaalin merkkijonoina, polttoainehinnat neljän. Desimaalierotin on piste. Minuutit, versio ja maine ovat JSON-kokonaislukuja.

Kun toimitusta ei ole, `active_delivery` on `null`. Muuten se sisältää toimituksen ja lentoasemien tunnisteet, sovitun palkkion, hyväksymisajan, määräajan peliajan lukemana ja tiedon `penalty_applied`. Objektiin `airport_access` jätetään vain voimassa olevat rajoitukset ja niiden avautumisminuutit.

Pelin ollessa aktiivinen `end_reason = null`. Voiton syy on `money` tai `reputation`, tappion syy `aircraft_destroyed` tai `cannot_refuel`. Jos molemmat voittotavoitteet täyttyvät samalla kertaa, kirjataan `money`.

Objekti `receipt` sisältää komennon tunnisteen ja tyypin sekä lopullisen version ja ajan. Objektissa `changes` ovat resurssien muutokset ja käytetyt minuutit. Rahamäärän ja kunnon muutokset voivat olla negatiivisia. Maineen muutos huomioi rajat 0–100.

Lista `events` sisältää tapahtumat käsittelyjärjestyksessä: `delivery_overdue`, `delivery_completed`, `delivery_failed` tai `game_ended`. Jos tapahtumia ei ole, palautetaan tyhjä lista. Alla on esimerkki koko vastauksesta.

### Kadonnut vastaus tai kaksi välilehteä

Selain säilyttää yhtä toimintoa varten yhden UUID:n ja alkuperäisen pyyntörungon. Transaktiossa Flask tarkistaa omistajan ja lukitsee pelin rivin. Sen jälkeen se etsii avainta `(game_id, command_id)` taulusta `action_log`.

Jos komento löytyy ja jäsennetty JSON-runko on sama, myös `expected_version`, palautetaan tallennettu `200`-vastaus. Tämä toimii myös myöhempien siirtojen tai pelin päättymisen jälkeen. JSON-kenttien järjestyksellä ei ole väliä. Sama tunniste eri rungolla antaa virheen `COMMAND_ID_REUSED`.

Uudelle tunnisteelle tarkistetaan `expected_version`, onko peli aktiivinen ja onko toiminto sallittu.

Jokainen onnistunut komento kasvattaa arvoa `state_version` yhdellä, vaikka peliaikaa ei kuluisi. Pelin, koneen, toimituksen, käyntien, polttoainekaupan tai korjauksen muutokset ja komennon vastaus tallennetaan samassa transaktiossa. Jos sama peli yritetään luoda samanaikaisesti samoilla tiedoilla, luodaan se kerran ja palautetaan jo luotu peli toistopyynnölle. Lukeminen, hylätyt pyynnöt ja toistot eivät kasvata versiota.

Yhteyskatkon tai virheen `503 STORAGE_UNAVAILABLE` jälkeen selain lähettää saman rungon samalla tunnisteella. Palvelin on voinut tallentaa toiminnon, vaikka kuittaus katosi. Selain käsittelee vastauksen kerran ja pitää uusimman version näytöllä. Virheen `STALE_STATE` jälkeen ladataan tila ja laskelma uudelleen. Pelaajan uusi valinta saa uuden tunnisteen.

## 5. Virheet

Pelivirheen muoto on `{"error":{"code":"…","message":"…","details":{}}}`. Käyttöliittymä valitsee käännetyn viestin arvon `code` perusteella. Palvelin antaa selityksen kentässä `message`.

Ylimääräiset kentät, puuttuvat parametrit ja väärät tietotyypit hylätään. Tarkistusvirheet eivät muuta pelin resursseja.

| HTTP | Virhekoodi ja vastauksen tiedot |
|---:|---|
| 400 / 415 | `INVALID_JSON` virheelliselle JSONille. `UNSUPPORTED_MEDIA_TYPE` väärälle rungon sisältötyypille. |
| 401 / 404 | `UNAUTHENTICATED` puuttuvalle tai kelpaamattomalle avaimelle. `GAME_NOT_FOUND` tuntemattomalle tai toisen pelaajan pelikerralle, `DELIVERY_NOT_FOUND` tuntemattomalle tai vieraalle toimitukselle, `AIRPORT_NOT_FOUND` tuntemattomalle lentoasemalle. |
| 409 | `STALE_STATE` palauttaa odotetun ja nykyisen version. `COMMAND_ID_REUSED` kertoo ristiriitaisesta komennon sisällöstä. `GAME_ID_IN_USE` koskee pelin luontia. `GAME_FINISHED` palauttaa lopputilan ja päättymissyyn. |
| 409 | `AIRPORT_LOCKED` palauttaa lentoaseman, nykyisen minuutin, avautumisminuutin ja jäljellä olevan odotusajan. `INSUFFICIENT_FUEL` ja `INSUFFICIENT_FUNDS` palauttavat tarvittavan ja käytettävissä olevan määrän. `TANK_CAPACITY` palauttaa nykyisen polttoainemäärän, tilavuuden ja pyydetyt litrat. `REPAIR_LIMIT` palauttaa suurimman mahdollisen korjausmäärän. |
| 409 | `DELIVERY_ACTIVE`: pelaajalla on jo aktiivinen toimitus. `OFFER_UNAVAILABLE`: tarjous ei ole enää saatavilla. `DELIVERY_NOT_ACTIVE`: ilmoitettua toimitusta ei voi peruuttaa. |
| 422 | `INVALID_INPUT` nimeää kentän (`details.field`). `ROUTE_UNAVAILABLE` tarkoittaa tunnettua lentoasemaa, jolle nykyiseltä asemalta ei ole sallittua reittiä. Tämä koskee myös lentoa samalle lentoasemalle. |
| 503 | `STORAGE_UNAVAILABLE` tallennusvirheelle. `DATASET_INVALID` virheellisille tai puuttuville aloitus- tai reittitiedoille. |

## 6. Esimerkki: toimitus Helsingistä Tallinnaan

Minuutilla 0 pelaaja ottaa toimituksen `"41"` EFHK:sta EETN:ään pelissä `Northern Run`. Versio vaihtuu yhdestä kahteen. Matka on 100,77 km, lento kestää 51 minuuttia ja toimituksen pitää olla perillä viimeistään minuutilla 111.

Lentopyyntö osoitteeseen `POST G/commands`:

```json
{
  "command_id": "d61ea0cb-5042-43fa-b915-20f0db712002",
  "expected_version": 2,
  "type": "fly",
  "params": {"destination_ident": "EETN"}
}
```

Flask palauttaa vastauksen `200`. Minuutilla 51 pelaaja saa 401,16 krediittiä ja +10 mainepistettä. EFHK:n paluurajoitus jää kenttään `airport_access`:

```json
{
  "state": {
    "game_id": "bf1bd8ee-2f13-40a3-890a-d09a6983c20a",
    "name": "Northern Run",
    "state_version": 3,
    "game_time": 51,
    "location_ident": "EETN",
    "status": "active",
    "end_reason": null,
    "money": "1401.16",
    "cumulative_income": "401.16",
    "reputation": 30,
    "plane": {
      "status": "active",
      "fuel": "84.92",
      "fuel_capacity": "200.00",
      "condition_pct": "98.49",
      "repair_cost_per_point": "10.00"
    },
    "market": {"buy_price": "1.8000", "sell_price": "1.2000"},
    "active_delivery": null,
    "airport_access": [{"airport_ident": "EFHK", "locked_until_game_time": 120}]
  },
  "receipt": {
    "command_id": "d61ea0cb-5042-43fa-b915-20f0db712002",
    "type": "fly",
    "state_version": 3,
    "game_time": 51,
    "changes": {"money": "401.16", "fuel": "-15.08", "condition_pct": "-1.51", "reputation": 10, "game_time": 51},
    "events": [
      {
        "type": "delivery_completed",
        "delivery_id": "41",
        "outcome": "on_time",
        "paid_money": "401.16",
        "reputation_delta": 10
      }
    ]
  }
}
```

Jos pelaaja lähettää nyt `fly`-komennon EFHK:hon uudella tunnisteella ja arvolla `expected_version = 3`, Flask palauttaa virheen `409`. Pelin versio pysyy arvossa 3.

```json
{
  "error": {
    "code": "AIRPORT_LOCKED",
    "message": "Return to this airport is temporarily locked.",
    "details": {"destination_ident": "EFHK", "game_time": 51, "locked_until_game_time": 120, "remaining_minutes": 69}
  }
}
```

Avautumista voi odottaa komennolla `wait`, parametreilla `{"minutes":69}` ja versiolla 3. Onnistumisen jälkeen versio on 4, aika 120 ja `airport_access` tyhjä. Muut pyyntörungot, vastaukset ja kenttien tyypit ovat [OpenAPI-tiedostossa](openapi.json).

JavaScript-kutsu voi näyttää tältä. Kutsuva koodi säilyttää objektin `command` kuittaukseen asti ja tarkistaa version ennen näytön päivittämistä.

```js
async function sendCommand(gameId, playerKey, command) {
  const response = await fetch(`/api/v1/games/${gameId}/commands`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${playerKey}`,
      "Content-Type": "application/json",
      "Accept": "application/json"
    },
    body: JSON.stringify(command)
  });
  const result = await response.json();
  if (!response.ok) {
    throw Object.assign(new Error(result.error.message), result.error, { status: response.status });
  }
  return result;
}
```

### Mitä tarkistetaan, kun peli on toteutettu

| Tilanne | Odotettu tulos |
|---|---|
| Kaksi muuten samanlaista 300 km:n toimitusta hyväksytään minuutilla 0. Lento kestää 90 minuuttia. Ennen lentoa odotetaan 60 tai 61 minuuttia. | Saapuminen minuutilla 150 antaa 700,00 ja +10. Saapuminen minuutilla 151 antaa 350,00 ja vähentää 10 mainepistettä täsmälleen kerran. |
| Määräaika ylittyy korjauksen, odotuksen tai toiselle lentoasemalle lentämisen aikana. Pelaaja toimittaa rahdin tai peruuttaa tehtävän. | Yksi rangaistus määräajan ensimmäisestä ylityksestä. Myöhästyneestä toimituksesta maksetaan puolet ja peruutuksesta 0. |
| Lähtö EFHK:sta tapahtui minuutilla 0. Yritä lähteä takaisin minuuteilla 119 ja 120, myös Continue-toiminnon jälkeen. | Minuutilla 119 tulee `AIRPORT_LOCKED` ja jäljellä on 1 minuutti. Minuutilla 120 lentoasema on avoin. Toisen pelikerran rajoitukset ovat erilliset. |
| Laskeutumisen jälkeen pelin tietojen ainoa reitti on tilapäisesti suljettu ja siihen riittää polttoainetta. | Peli pysyy aktiivisena. Pelaaja voi odottaa reitin avautumista. Jos tiedoissa ei ole yhtään reittiä, palautetaan `DATASET_INVALID`. |
| Onnistunut `fly` toistetaan vastauksen kadottua. Sitten lähetetään uusi komento vanhalla versiolla. | Toisto palauttaa saman vastauksen ja palkkio maksetaan kerran. Uusi tunniste vanhalla versiolla antaa `STALE_STATE`. |
| Kone laskeutuu tyhjällä säiliöllä ja toimitus tuo maksun, tai koneen kunto laskee samalla lennolla nollaan. | Selviytyneen koneen palkkio lisätään ennen tankkausmahdollisuuden tarkistusta. Tuhoutuminen päättää pelin tappioon ilman maksua. |
| Toista lukupyyntö, avaa oma tallennus ja yritä avata toisen pelaajan tallennus. | Versio, aika, tehtävä ja rajoitukset palautuvat täsmälleen tallennettuina. Toisen pelaajan tallennus antaa `404`. |

OpenAPI 3.1 -skeema ja kaikki 59 pyyntö- ja vastausesimerkkiä on tarkistettu. EFHK → EETN -toimituksen laskelmat ajoissa ja myöhässä vastaavat tehtävän #10 tasapainoa. Taulukon tilanteet pitää tarkistaa toimivassa pelissä.

Tämä on vielä ehdotus tiimille. Sovittavana ovat määräaika ja rangaistus (D04), 120 minuutin paluurajoitus ja odotus (D05) sekä pyyntöjen ja vastausten muodot. Arvioinnin jälkeen tähän lisätään tarkistajan nimi, päivämäärä ja linkki päätökseen.
