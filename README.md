# js-python-plane-game

## Game session API

Create a session with `POST /api/games`. The JSON body may include a `username`
of up to 40 characters. Retrieve its current state with
`GET /api/games/<game_id>`. A malformed session ID returns `400`, and a valid
but unknown ID returns `404`.

New sessions start at EFHK with EUR 10,000, zero reputation, a full fuel tank,
100% aircraft condition, no active delivery, and active status. The API
registers EFHK and the starter Cessna 172 in the catalog when needed. Responses
include the session ID, location, money, reputation, fuel and capacity,
aircraft details and condition, active delivery, and status.

Example response:

```json
{
  "id": "f7f6d8fb-8c11-4b52-a0fd-0638f186eaa5",
  "name": "New game",
  "location": { "ident": "EFHK", "name": "Helsinki Vantaa Airport" },
  "money": 10000.0,
  "reputation": 0,
  "fuel": 180.0,
  "fuel_capacity": 180.0,
  "aircraft": { "name": "Cessna 172", "model": "starter-c172" },
  "aircraft_condition": 100.0,
  "active_delivery": null,
  "status": "active"
}
```

## Proposed game rules and API contract

The team-review draft for game time, delivery deadlines, airport return
restrictions, and the JavaScript-to-Flask API is in
[docs/issue-11](docs/issue-11/README.md). The `/api/v1` contract there is a
proposal and is not the same as the currently implemented `/api/games` session
endpoints; team approval is still pending.
