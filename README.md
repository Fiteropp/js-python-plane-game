# Plane Survival

A browser game about flying cargo planes between real-world airports. Pick a plane, take delivery jobs, manage fuel and wear, upgrade your aircraft, and build a reputation. Accounts and saves persist in a MariaDB database, with a public leaderboard for money, reputation, and deliveries.

## Features

- **Real-world map** — Leaflet map with airport markers and staying routes between airports.
- **Flight simulation** — routes calculate distance, fuel burn, and plane condition from the plane's stats.
- **Deliveries & jobs** — accept cargo deliveries, earn money, and complete them by landing at the destination.
- **Aircraft upgrades** — upgrade speed, cargo capacity, fuel efficiency, and related stats.
- **Game history** — review past actions and deliveries for the current save.
- **Accounts** — claim a pilot username, protected by an Argon2-hashed access key, with recovery and key rotation.
- **Leaderboards** — rank pilots by money, reputation, or completed deliveries.
  
## Stack

| Layer | Tech |
| --- | --- |
| Frontend | HTML, CSS, vanilla JavaScript, Leaflet + MarkerCluster |
| Backend | Python 3.12+, Flask, Gunicorn, PyMySQL |
| Database | MariaDB 11 |
| Tooling | uv, Docker Compose, Adminer |

## Project structure

```
backend/
  app.py            Flask app factory and routes
  config.py         Environment-based config (DB_*)
  routes/           API blueprints: account, games, airports, leaderboard, health
  services/         Game logic: flights, deliveries, actions, upgrades, visits
  flight_fuel_calc/ Fuel and distance calculations
  db/               SQL schema and seed data (run on empty DB)
  tests/            Python unittest suite
frontend/
  index.html        App shell
  app.js, map.js, routes.js, ...   Game UI and logic
  sw.js             Service worker / PWA cache
  tests/            Playwright browser tests
docs/presentation/  Schema diagram and presentation assets
```

## Getting started

### Docker (easiest)

```sh
docker compose up --build
```

- App: http://localhost:5000
- Adminer (DB UI): http://localhost:8080
- Database: MariaDB on port `3307`, initialised automatically from `backend/db/*.sql`

DB credentials default to `dev` / `devpassword` / `myapp` and can be overridden with `DB_USER`, `DB_PASSWORD`, `DB_NAME`, and `DB_ROOT_PASSWORD`.

### Local development

```sh
uv sync                 # or: pip install -r requirements.txt
docker compose up db    # start just the database
python backend/app.py   # dev server with auto-reload on :5000
```

The backend serves the frontend as static files, so open the app at `http://localhost:5000/`.

## API overview

All endpoints are prefixed with `/api`.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Health check |
| `POST` | `/api/account/register_username` | Create a pilot account |
| `POST` | `/api/account/verify_key` | Verify an access key |
| `GET` | `/api/account/me` | Current account info |
| `POST` | `/api/account/rotate_key`, `/recover` | Rotate or recover a key |
| `POST` | `/api/v1/games` | Start a new game |
| `GET` | `/api/v1/games` / `/games/<id>` | List or load saves |
| `POST` | `/api/v1/games/<id>/commands` | Send a game command |
| `DELETE` | `/api/v1/games/<id>` | Delete a save |
| `GET` | `/api/v1/games/<id>/deliveries`, `/upgrades`, `/visits`, `/history` | Save data |
| `GET` | `/api/airports` | Airport list |
| `GET` | `/api/v1/games/<id>/routes` | Available routes |
| `GET` | `/api/leaderboard` | Rankings (`sort=money\|reputation\|deliveries`) |
| `GET` | `/flight_distance/<from>/<to>` | Distance and fuel calculation |

Game commands include `fly`, `refuel`, `trade_fuel`, `service`/`repair`, `wait`, `accept_delivery`, and `buy_upgrade`.

### Leaderboard notes

Each column shows a pilot's best value across all their saves; the `sort` category only decides the ordering. Anonymous and inactive saves are excluded, and a delivery counts once when its status is `completed`. Use `limit` (1–50, default 5) and zero-based `offset` to page. An optional bearer key lets a pilot see their own rank even when it's off the current page.

## Testing

```sh
# Backend (needs a test MariaDB; tests skip without it)
TEST_DB_PORT=3306 python -m unittest discover backend/tests

# Frontend (needs Playwright + a Chromium install)
node frontend/tests/menu.cjs
```

## Deployment

The `Dockerfile` runs `backend/scripts/init_db.sh` (idempotent schema setup) and then Gunicorn bound to `$PORT` on `0.0.0.0`, suitable for platforms such as Railway.

## License

See [LICENSE](LICENSE).
