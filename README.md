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
