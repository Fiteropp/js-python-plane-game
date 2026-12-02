# js-python-plane-game

## Database migrations

The Flyway service runs after MariaDB is healthy and applies the numbered SQL
files from `backend/db` using the `flyway/flyway.toml` configuration. The
current migrations are `01_airports_db_dump.sql` and
`02_schema_rebuild.sql`.

Start the stack (including the one-shot Flyway migration) with:

```sh
docker compose up --build
```

Flyway records applied versions in `flyway_schema_history`. To apply a later
migration against an already-running database, run:

```sh
docker compose run --rm flyway
```

Create future migrations in `backend/db` with the same numbered naming pattern,
such as `03_description.sql`. Do not edit a migration after it has been applied;
add a new version instead. Connection credentials come from `DB_NAME`,
`DB_USER`, and `DB_PASSWORD` in the Compose environment.

## Tietokannan migraatiot (suomi)

Flyway-palvelu käynnistyy, kun MariaDB on valmis, ja suorittaa numeroidut
SQL-tiedostot hakemistosta `backend/db` käyttäen asetustiedostoa
`flyway/flyway.toml`. Nykyiset migraatiot ovat
`01_airports_db_dump.sql` ja `02_schema_rebuild.sql`.

Käynnistä palvelut ja Flyway-migraatio komennolla:

```sh
docker compose up --build
```

Flyway tallentaa suoritetut versiot tauluun `flyway_schema_history`. Suorita
myöhemmin lisätty migraatio käynnissä olevaan tietokantaan komennolla:

```sh
docker compose run --rm flyway
```

Luo seuraavat migraatiot `backend/db`-hakemistoon samalla numeroidulla
nimeämistavalla, esimerkiksi `03_kuvaus.sql`. Älä muokkaa jo suoritettua
migraatiota, vaan lisää uusi versio. Yhteystiedot määritetään Composen
ympäristömuuttujissa `DB_NAME`, `DB_USER` ja `DB_PASSWORD`.

## Миграции базы данных (русский)

После готовности MariaDB запускается сервис Flyway и применяет нумерованные
SQL-файлы из каталога `backend/db`, используя настройки из
`flyway/flyway.toml`. Текущие миграции: `01_airports_db_dump.sql` и
`02_schema_rebuild.sql`.

Запустите сервисы и одноразовую миграцию Flyway командой:

```sh
docker compose up --build
```

Flyway записывает применённые версии в таблицу `flyway_schema_history`. Чтобы
применить новую миграцию к уже запущенной базе данных, выполните:

```sh
docker compose run --rm flyway
```

Создавайте следующие миграции в каталоге `backend/db` с той же нумерацией,
например `03_описание.sql`. Не изменяйте уже применённую миграцию: добавьте
новую версию. Параметры подключения задаются переменными окружения Compose
`DB_NAME`, `DB_USER` и `DB_PASSWORD`.
