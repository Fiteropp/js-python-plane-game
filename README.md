# js-python-plane-game

## Database migrations

The database service currently loads `backend/db` SQL files when its MariaDB
volume is created. The Flyway service runs after MariaDB is healthy and applies
versioned changes from `flyway/migrations` using the `flyway/flyway.toml`
configuration. The initial `V1__migration_smoke_test.sql` creates a small marker
table to demonstrate the migration flow.

Start the stack (including the one-shot Flyway migration) with:

```sh
docker compose up --build
```

Flyway records applied versions in `flyway_schema_history`. To apply a later
migration against an already-running database, run:

```sh
docker compose run --rm flyway
```

Create future migrations as `flyway/migrations/V2__description.sql`, then
increment the version for each new migration. Do not edit a migration after it
has been applied; add a new version instead. Connection credentials come from
`DB_NAME`, `DB_USER`, and `DB_PASSWORD` in the Compose environment.

## Tietokannan migraatiot (suomi)

Tietokantapalvelu lataa `backend/db`-hakemiston SQL-tiedostot, kun MariaDB:n
tietovolyymi luodaan. Flyway-palvelu käynnistyy, kun MariaDB on valmis, ja
suorittaa versionoidut muutokset hakemistosta `flyway/migrations` käyttäen
asetustiedostoa `flyway/flyway.toml`. Alustava
`V1__migration_smoke_test.sql` luo pienen taulun, jolla migraation toiminta
voidaan tarkistaa.

Käynnistä palvelut ja Flyway-migraatio komennolla:

```sh
docker compose up --build
```

Flyway tallentaa suoritetut versiot tauluun `flyway_schema_history`. Suorita
myöhemmin lisätty migraatio käynnissä olevaan tietokantaan komennolla:

```sh
docker compose run --rm flyway
```

Luo seuraavat migraatiot tiedostoina, kuten
`flyway/migrations/V2__kuvaus.sql`, ja kasvata versionumeroa jokaisen uuden
migraation kohdalla. Älä muokkaa jo suoritettua migraatiota, vaan lisää uusi
versio. Yhteystiedot määritetään Composen ympäristömuuttujissa
`DB_NAME`, `DB_USER` ja `DB_PASSWORD`.

## Миграции базы данных (русский)

При создании тома MariaDB сервис базы данных загружает SQL-файлы из каталога
`backend/db`. После готовности MariaDB запускается сервис Flyway и применяет
версионированные изменения из каталога `flyway/migrations`, используя файл
настроек `flyway/flyway.toml`. Начальная миграция
`V1__migration_smoke_test.sql` создаёт небольшую таблицу для проверки работы
миграций.

Запустите сервисы и одноразовую миграцию Flyway командой:

```sh
docker compose up --build
```

Flyway записывает применённые версии в таблицу `flyway_schema_history`. Чтобы
применить новую миграцию к уже запущенной базе данных, выполните:

```sh
docker compose run --rm flyway
```

Создавайте следующие миграции в виде файлов, например
`flyway/migrations/V2__описание.sql`, увеличивая номер версии для каждой новой
миграции. Не изменяйте уже применённую миграцию: вместо этого добавьте новую
версию. Параметры подключения задаются переменными окружения Compose
`DB_NAME`, `DB_USER` и `DB_PASSWORD`.
