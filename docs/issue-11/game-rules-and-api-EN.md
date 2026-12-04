# Plane Survival — Game Rules and API Contract

Issue #11 · Backend · For team review
Rules dated 1 December 2026. Wording updated 3 December.

These are the rules for game time, deliveries and airport returns, followed by the requests between JavaScript and Flask. The browser asks for a preview before an action and receives the saved state afterwards. The server handles all game calculations.

Commit `6bfe33b` already has `GET /api/health`. The `/api/v1` endpoints below still need to be implemented.

Resource balance #10 (its source document is not included here) · [JSON schemas and examples in OpenAPI](openapi.json)

## 1. Game time and delivery deadlines (D04)

A new game starts at `game_time = 0`. We count whole game minutes and add the duration once for each successful action. The clock stops while the player is idle. Closing the browser or loading a save with Continue does not advance it either.

| Action | Change to `game_time` |
|---|---:|
| Flight | `ceil(30 + 60 × d / speed)` minutes. `d` is the distance in km from #10. Departure speed is 300 km/h at condition ≥ 50% and 240 km/h at condition strictly between 0% and 50%. |
| Repair by any valid positive number of percentage points | 60 minutes |
| `wait` command | The requested whole number of minutes, from 1 to 120 inclusive. Waiting on the ground is free. |
| Accepting, cancelling or settling a delivery, buying or selling fuel | 0 minutes |
| Reading state, previewing a flight, rejecting a command or replaying a confirmed command | 0 additional minutes |

The player can take one delivery at a time. When they accept it, the server fixes the deadline and reward:

- `deadline_game_time = accepted_at_game_time + quoted_flight_minutes + 60`. Use the direct flight time at the aircraft's condition when the offer is accepted, plus one hour.
- `reward_money = round2(250 + 1.5 × direct_distance_km)`. Round to two decimal places, with ties rounded up.

The deadline and full reward stay fixed after acceptance. Repairs, waiting and detours use up the time left for delivery.

| What happened | What the server records |
|---|---|
| Aircraft reached the destination with `game_time <= deadline_game_time` | `completed / on_time`, full payment and +10 reputation. |
| Game time first exceeded the deadline of an active delivery | −10 reputation once, `penalty_applied = true`. The delivery stays active, including on landing at another airport. |
| Aircraft delivered the cargo after the deadline | `completed / late`, half of the full reward rounded with `round2`. If the flight itself crossed the deadline, apply the penalty first. |
| Player cancelled an active delivery | `failed`, release the cargo, no payment. Deduct 10 reputation only if the penalty has not yet been applied. |
| Aircraft was destroyed | The game is lost, the active delivery becomes `failed`, and there is no payment or additional penalty. |

Reputation stays between 0 and 100. Landing at another airport does not cancel the delivery.

The flight command pays for the delivery on arrival. After payment, check whether the player can keep flying given their fuel, then check the victory conditions in #10. If the aircraft is destroyed, the game is lost and no delivery payment is made. Whenever a game ends, any open delivery becomes `failed` without an extra penalty.

### When offers change

Generate offers when a game is created and at the end of each successful command. Unaccepted offers from the previous version expire without penalty. If the game is active and the player has no delivery, create one offer for each open direct route of 50–800 km.

Only include routes where the aircraft survives normal wear and can take off. The player must have enough fuel, or be able to afford enough whole litres without exceeding tank capacity. Check availability again after a repair.

Reading the same state version returns the same offer IDs. Accepting one offer removes the others. The delivery deadline starts from acceptance.

## 2. Airport return restrictions and waiting (D05)

After leaving airport A at minute `t`, the player cannot depart on a return flight to A until `t + 120`. The restriction belongs to that game. Check it before the return flight: reject the command if `game_time < locked_until_game_time`. At the exact unlock minute, departure is allowed. The return flight's duration does not affect this check.

Each new departure from A restarts the 120 minutes. Starting a game at EFHK does not create a lock.

For example: leave EFHK at minute 0 and reach EETN at minute 51. EFHK opens in another 69 minutes. The player can fly somewhere else or use `wait(69)` and depart for EFHK at minute 120.

Waiting costs no money, fuel or aircraft condition, but the delivery deadline keeps getting closer.

If every destination is temporarily locked, show the unlock times in `routes` and keep `wait` available. A temporary lock alone does not cause defeat. The fuel check must include locked routes and an affordable repair to 50% under #10. If the airport has no routes at all in the game data, return `DATASET_INVALID`.

Store visits in `airport_visit` and unlock times in `airport_access.locked_until_game_time`. Leave `unlock_at_visit_seq` as `NULL`. Continue restores the saved game clock and the locks tied to it.

## 3. Requests to Flask

JavaScript calls Flask over HTTP on the same origin. Data is JSON in UTF-8. Gameplay requests need `Authorization: Bearer <player-key>`. Requests with a body also need `Content-Type: application/json`.

The key belongs to an active player account created during project setup. The server uses it to identify the owner of the save.

The browser sends the chosen action and displays the response. Flask checks fuel use, prices, rewards, route access and the new game time.

To keep the table short, `G` means `/api/v1/games/{game_id}`. Game and command IDs are lowercase UUID v4 strings. Delivery IDs are SQL BIGINT values sent as strings in JSON, for example `"41"`. Return empty lists as `[]`.

| Request | What to send | Response |
|---|---|---|
| `GET /api/health` | No key or body, existing route | `200 {"status":"ok","database":"connected"}`. The existing route returns `503 {"status":"error","detail":"…"}` if the database is unavailable. |
| `GET /api/v1/games` | Player key | `200 {games}`. The player's own saves, most recently updated first, ascending `game_id` as the tie-breaker. |
| `PUT G` | New UUID in the path, `{"name":"Northern Run"}`. Name length 1–40 characters with at least one non-whitespace character. | `201 {state}`, version 1. Repeating the same owner, UUID and exact name returns `200` and the current state. A different name for the owner's existing UUID yields `409 GAME_ID_IN_USE`. |
| `GET G` | Saved game UUID | `200 {state}`. Continue loads the last committed version. |
| `GET G/routes` | Current game | `200 {state_version,routes}`. All direct routes in the game data, including temporarily locked ones. Each entry contains distance, fuel, wear, minutes, `would_destroy`, unlock time and the `blocked_by` list. |
| `GET G/offers` | Current game | `200 {state_version,offers}`. Each offer gives its ID, origin, destination, cash and reputation rewards, direct flight time and time limit. |
| `POST G/commands` | `{command_id,expected_version,type,params}` | `200 {state,receipt}`. Full state and the result of one confirmed command. |
| `GET G/history` | `after_version` ≥ 0 (default 0), `limit` 1–100 (default 20) | `200 {state_version,receipts,next_after_version}`. Versions strictly above the cursor, in ascending order. The next cursor is the last returned version, or `null` at the end. |

A new game uses the starting values from #10 and records the first visit to EFHK. History starts empty; entries appear after successful gameplay commands. These commands are saved automatically.

Continue also restores the active delivery and airport timers. After the game ends, state and history can still be read, while route and offer lists are empty.

| `type` | Example of required `params` | What the server does |
|---|---|---|
| `accept_delivery` | `{"delivery_id":"41"}` | Check that the offer is current and the slot is free, then fix the deadline. |
| `cancel_delivery` | `{"delivery_id":"41"}` | Cancel this specific active delivery. |
| `fly` | `{"destination_ident":"EETN"}` | Check route, lock and fuel, fly, and settle any delivery due on arrival. |
| `trade_fuel` | `{"direction":"buy","litres":10}` | `buy` or `sell` a positive whole number of litres at local `state.market` prices. |
| `repair` | `{"points":"1.51"}` | Positive two-place decimal string, up to `100.00`. The repair must fit the missing condition and available funds. |
| `wait` | `{"minutes":69}` | Advance the clock by 1–120 minutes and check the delivery deadline and airport timers. |

In `routes`, an empty `blocked_by` means the flight is available. If both restrictions apply, return `AIRPORT_LOCKED` first, then `INSUFFICIENT_FUEL`. The flag `would_destroy = true` warns that normal wear will destroy the aircraft. The player can still choose that flight under #10.

Route and offer lists must match the state version shown on screen.

## 4. State, versions and retries

The main fields in `state` are `game_id`, `name`, `state_version`, `game_time`, `location_ident`, `status` and `end_reason`. Player resources are `money`, `cumulative_income` and `reputation`. In `plane`, return fuel, tank capacity, aircraft condition and status, and the repair price per percentage point. In `market`, return local prices per litre.

Send money, litres and percentages as strings with two decimal places, and fuel prices with four. Use a decimal point. Minutes, versions and reputation are JSON integers.

When there is no delivery, `active_delivery` is `null`. Otherwise it holds the delivery and airport IDs, agreed reward, acceptance time, deadline as an absolute game minute and `penalty_applied` flag. Keep only current locks and their unlock minutes in `airport_access`.

While the game is active, `end_reason = null`. Victory reasons: `money` or `reputation`. Defeat reasons: `aircraft_destroyed` or `cannot_refuel`. If both victory targets are reached together, record `money`.

In `receipt`, return the command ID and type, resulting version and time. The `changes` object gives resource changes and minutes spent. Money and condition changes can be negative; reputation changes must account for the 0–100 limits.

The `events` array lists events in processing order: `delivery_overdue`, `delivery_completed`, `delivery_failed` or `game_ended`. Return an empty array when there are none. A full response is shown below.

### Lost responses and two browser tabs

The client keeps one UUID and the original request body for each action. In a transaction, Flask checks the owner and locks the game row, then looks up `(game_id, command_id)` in `action_log`.

If the command exists and the parsed JSON body matches, including `expected_version`, return the saved `200` response. This also applies after later moves or the end of the game. JSON key order does not matter. If the ID matches but the body differs, return `COMMAND_ID_REUSED`.

For a new ID, check `expected_version`, whether the game is active and whether the action is allowed.

Each successful command adds 1 to `state_version`, even if it takes no game time. Save changes to the game, aircraft, delivery, visits, fuel trade or repair together with the command response in one transaction. If matching creation requests arrive together, create the game once and return it for the repeat. Reads, rejected requests and retries do not add a version.

After a connection failure or `503 STORAGE_UNAVAILABLE`, retry the original body with the original ID. The server may have saved the action even if its acknowledgement was lost. The client applies the response once and keeps the newest version on screen. On `STALE_STATE`, reload the state and preview. A new player choice gets a new ID.

## 5. Errors

Gameplay errors use `{"error":{"code":"…","message":"…","details":{}}}`. The interface chooses its translated message using `code`; the server supplies an explanation in `message`.

Reject extra fields, missing parameters and incorrect types. Validation errors do not change game resources.

| HTTP | Error code and response data |
|---:|---|
| 400 / 415 | `INVALID_JSON` for malformed JSON. `UNSUPPORTED_MEDIA_TYPE` for the wrong body content type. |
| 401 / 404 | `UNAUTHENTICATED` for a missing or invalid key. `GAME_NOT_FOUND` for an unknown game or another owner's game, `DELIVERY_NOT_FOUND` for an unknown or foreign delivery, `AIRPORT_NOT_FOUND` for an unknown airport. |
| 409 | `STALE_STATE` returns expected and current versions. `COMMAND_ID_REUSED` identifies conflicting input. `GAME_ID_IN_USE` applies to creation. `GAME_FINISHED` returns the final status and reason. |
| 409 | `AIRPORT_LOCKED` returns the airport, current minute, unlock minute and remaining wait. `INSUFFICIENT_FUEL` and `INSUFFICIENT_FUNDS` return required and available amounts. `TANK_CAPACITY` returns current fuel, capacity and requested litres. `REPAIR_LIMIT` returns the maximum repair points. |
| 409 | `DELIVERY_ACTIVE`: the player already has a delivery. `OFFER_UNAVAILABLE`: the offer is no longer available. `DELIVERY_NOT_ACTIVE`: the specified delivery cannot be cancelled. |
| 422 | `INVALID_INPUT` identifies the field (`details.field`). `ROUTE_UNAVAILABLE` means the airport exists but there is no playable leg to it from the current airport, including a flight to itself. |
| 503 | `STORAGE_UNAVAILABLE` on a storage failure. `DATASET_INVALID` on missing or invalid starter or route data. |

## 6. Example: a delivery from Helsinki to Tallinn

At minute 0, the player takes delivery `"41"` from EFHK to EETN in `Northern Run`. The version changes from 1 to 2. The distance is 100.77 km, the flight takes 51 minutes, and delivery is due by minute 111 inclusive.

Send the flight request to `POST G/commands`:

```json
{
  "command_id": "d61ea0cb-5042-43fa-b915-20f0db712002",
  "expected_version": 2,
  "type": "fly",
  "params": {"destination_ident": "EETN"}
}
```

Flask returns `200`. On landing at minute 51, the player receives 401.16 credits and +10 reputation. The return lock for EFHK remains in `airport_access`:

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

If the player now sends `fly` to EFHK with a fresh ID and `expected_version = 3`, Flask returns `409`. The game stays at version 3.

```json
{
  "error": {
    "code": "AIRPORT_LOCKED",
    "message": "Return to this airport is temporarily locked.",
    "details": {"destination_ident": "EFHK", "game_time": 51, "locked_until_game_time": 120, "remaining_minutes": 69}
  }
}
```

To wait for EFHK to open, send `wait` with `{"minutes":69}` and version 3. After success, the version is 4, time is 120 and `airport_access` is empty. Other request bodies, responses and field types are in [OpenAPI](openapi.json).

A JavaScript call can look like this. The calling code keeps `command` until acknowledgement and checks the version before updating the screen.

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

### What to check once the game is implemented

| Scenario | Expected result |
|---|---|
| Two otherwise identical 300 km deliveries, accepted at minute 0, flight time 90. Wait 60 or 61 minutes before flying. | Arrival at 150 pays 700.00 and +10. Arrival at 151 pays 350.00 and applies −10 exactly once. |
| The deadline passes during a repair, a wait or a flight to a different airport. The player then delivers or cancels. | One penalty on first crossing the deadline. Late delivery pays half. Cancellation pays 0. |
| Leave EFHK at 0. Attempt to fly back at 119 and 120, including after Continue. | At 119, `AIRPORT_LOCKED` with 1 minute left. At 120 the airport is open. Another game has independent locks. |
| After landing, the only route in the game data is temporarily locked and there is sufficient fuel for it. | The game stays active. The player can wait for it to open. If the data contains no routes at all, return `DATASET_INVALID`. |
| Replay a successful `fly` after a lost response, then send another command with an old version. | The replay returns the same result and there is one payment. A fresh ID with the old version yields `STALE_STATE`. |
| Land with an empty tank and a paying delivery, or take the same flight with wear that reduces condition to zero. | For a surviving aircraft, payment is credited before the refuelling check. Destruction ends the game without payment. |
| Repeat reads, load the player's save and request another owner's save. | Version, time, delivery and locks restore exactly. The other owner's save returns `404`. |

The OpenAPI 3.1 schema and all 59 request and response examples have been checked. The on-time and late EFHK → EETN calculations match balance #10. Run the checks in the table against the working game.

This is still a proposal for the team. We need to agree on the deadline and penalty (D04), the 120-minute return restriction and waiting (D05), and the request and response formats. After review, add the reviewer's name, date and a link to the decision here.
