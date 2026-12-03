# Plane Survival — Screen States

**Issue #9 · Frontend · Version 1.1 · 3 December 2026**

Before pressing Fly, the player should see the destination, resource cost and consequences of the flight. After a command they should know where they are, what changed and which action they can take next. This specification defines the layout, control states and transitions for the frontend.

[Open the interactive prototype](screen-states.html) · [Resource balance #10](https://github.com/Fiteropp/js-python-plane-game/issues/10) · [Rules and API #11](https://github.com/Fiteropp/js-python-plane-game/issues/11)

The header offers English and Suomi. The prototype starts in English. Open **Scenarios** to inspect a particular game situation. Play follows the ordinary menu and save flow. The two-airport prototype keeps the current game in tab memory until reload. Production persistence and validation belong to Flask under the proposed contracts #10 and #11.

## Layout and navigation

The design follows the project owner's Play entry point, save selection, map above the resource panel, event log and Resume / Main menu controls. The game adds the goals, deliveries and fuel market from v0.7. Leaderboards, difficulty selection, save deletion and item trading are outside the scope of this issue.

Play → saved game or new game → airport map. The destination picker, flight estimate, cargo offer, departure and arrival receipt share this map. At a terminal status open the result. Fuel trading, repairs, waiting and the full log remain accessible from the map.

On desktop the map occupies the left column, with resources and ground services underneath. The flight panel sits beside it and the log follows below. At 720 px and narrower, show the compact map, flight panel, resources, ground services and log in that order. Use charcoal panels, a muted maritime chart and amber for the primary action. Give warnings and errors explicit text. Keep airport identifiers readable if coordinates or names are unavailable.

## Screens and control behaviour

### 1. Main menu and saved games

The main menu shows the game title, objective and primary **Play** button. Play opens the owner's saves. While fetching, show a loading status. A successful empty list shows “No saves yet” and **New game**. A failed read shows an explanation and **Retry loading**. These are three distinct states.

Each row shows the game name, airport, game minute and status. **Continue** loads `GET G` for an active game. **View result** loads a finished game. The full state determines the destination screen. **New game** opens a name field accepting 1–40 characters with at least one non-space character. Valid input enables **Start game**, which calls `PUT G` with a fresh UUID. **Back** returns to the list. Starting a new game preserves existing saves.

### 2. Game screen and log

The header identifies the current airport, save, game minute and victory targets. Below the map show fuel / capacity, aircraft condition, current cash and reputation / 100. In the flight panel, **Accept delivery** changes the offer to an active delivery in place. The next primary button for the first route reads **Fly to Tallinn**. Landing updates the airport marker and shows the payment and reputation change beside the map.

The map marks the current airport and destinations. Selecting another airport opens its preview. The log below the resources shows the two latest confirmed actions with game minute, events and changes. **Open log** shows history in ascending version order. **Load more** advances using `next_after_version`. Empty history gets its own message. **Game menu** opens a dialog with **Resume** and **Main menu**. Navigation and reads do not advance time. Continue restores the committed game, delivery and airport locks.

### 3. Airport selection and departure

Select a map marker or use the destination list in the same flight panel. Preselect the only outbound route when one is available, or the active delivery destination if present in the list. With multiple destinations and no current choice, prompt for a selection. Show time, fuel and wear above the buttons. **Flight preview** expands distance, arrival minute and resources after landing. Show locks, shortages and deadline warnings even when the preview is collapsed. Selecting a destination is free. Departure sends a separate command.

| State | Button and next step |
|---|---|
| No selection | Disable **Fly** and prompt for a list row or map marker. |
| `AIRPORT_LOCKED` | Show the unlock minute and remaining wait. The earliest arrival is the unlock minute plus flight duration. **Wait N min** sends `wait` and refreshes the preview. |
| `INSUFFICIENT_FUEL` | Show required and available litres. Offer a link to fuel trading. If both blocks apply, show both, lock first. |
| `would_destroy = true` | Explain aircraft loss and defeat. **Go back** in the dialog preserves the game. Only **Fly despite risk** submits the flight. Provide access to repairs. |
| No routes | For an active game, explain the missing route data and offer a refresh. A terminal state opens the result. If all routes are temporarily locked, offer waiting. |

### 4. Delivery panel

The current airport and selected destination identify the leg. Show the matching cargo offer with its payment, reputation and time limit directly above the action buttons. **Accept delivery** sends the selected offer ID once. Keep the same map, destination and scroll position while it becomes active. **Fly without cargo** lets the player decline the offer and depart. If the route is blocked, show the reason and the relevant wait, fuel or repair action before departure.

The destination stays selected after accepting. At `game_time = deadline_game_time` show “0 min remaining”. Only a later time is overdue. With `penalty_applied` set, show that the penalty has applied and display the half payment. **Cancel delivery** opens a confirmation explaining the consequences. Cancellation costs up to 10 reputation until the penalty has applied. An existing penalty is never deducted twice. The server completes the delivery automatically at its destination. Show `delivery_completed` and the actual payment once in the log.

### 5. Fuel trading

The panel shows the airport, available cash, fuel and tank capacity, and both local prices per litre. The player chooses **Buy** or **Sell** and enters a positive whole number of litres. Preview the unit price to four decimal places, the transaction total to two, and the resulting cash and fuel. Changing direction or editing the quantity only updates the preview.

Disable confirmation for a blank, zero, fractional or negative quantity. For a blocked purchase, show the required cash and available balance or the space left in the tank. For a blocked sale, show the fuel on hand. Preserve the quantity for correction. Confirming submits `trade_fuel` once. From the EFHK starting state, buying 10 L at 2.0000 leaves 980.00 credits and 110.00 L. Selling 10 L at 1.3000 from that same starting state leaves 1,013.00 credits and 90.00 L. Both trades keep the game clock at zero.

### 6. Victory and defeat

For a finished game, show the outcome and reason, save name, airport, game minute, all four final resources and the latest log entry if present. **Open log** opens history and offers a return to the result. **New game** opens the name form. **Main menu** goes to the start screen. The save list offers **View result** for this game. Gameplay commands are unavailable.

| `status / end_reason` | Result message |
|---|---|
| `won / money` | Victory. The current balance reached 5,000 credits. |
| `won / reputation` | Victory. Reputation reached 100. |
| `lost / aircraft_destroyed` | Defeat. The aircraft was destroyed. |
| `lost / cannot_refuel` | Defeat. No route can be fuelled with the available resources, including affordable repair and refuelling options. A temporary airport lock alone does not end the game. |

### Repairs and waiting

Open this panel from the game screen. Repair accepts 0.01 percentage points up to the amount missing from 100%. Show the cost at `plane.repair_cost_per_point` (10.00 per point), the resulting condition and the new game minute (+60). When the aircraft is fully repaired, the price exceeds the balance or the amount exceeds the limit, explain the reason beside the control. Wait accepts 1–120 whole minutes. Preview the resulting game minute. Warn if either action would cross the delivery deadline. Waiting refreshes routes. Departure requires a separate click.

## Connecting screens to the API

`G = /api/v1/games/{game_id}`. Use the player session provided by the authentication flow. Money, litres and condition travel as decimal strings with a point. Unit prices have four decimal places. Localise numbers for display. If the frontend airport catalogue lacks a name or coordinates, keep the ICAO code and the fully operable selection list.

| Screen or action | Read or write |
|---|---|
| Saves | `GET /api/v1/games` → `games[]`. Create with `PUT G` and `{"name":"Northern Run"}`. After a lost response, retry with the same UUID and exact name. |
| Game, resume, result | `GET G` → `state`. Read `location_ident`, `game_time`, `money`, `reputation`, `plane`, `market`, `active_delivery`, `airport_access`, `status` and `end_reason`. |
| Airport selection | `GET G/routes` → `routes[]`. Submit `fly {"destination_ident":"EETN"}` for the selected row. |
| Deliveries | `GET G/offers` → `offers[]`. `accept_delivery` and `cancel_delivery` take `{"delivery_id":"41"}`. Cancel using the active delivery ID. |
| Fuel | `trade_fuel {"direction":"buy","litres":10}`. Use `sell` for a sale. |
| Services | `repair {"points":"1.51"}` or `wait {"minutes":69}`. |
| Log | `GET G/history?after_version=0&limit=20` → `receipts[]` and `next_after_version`. Pass the returned cursor for the next page. Hide Load more when it is `null`. |

Every confirmation sends `POST G/commands` with `command_id` (a fresh UUID v4), `expected_version` (the displayed version), `type` and `params`. While waiting, keep the confirmed resources visible, announce “Submitting…” and block further commands. On success apply `state` and display `receipt.changes` and `receipt.events`. Refresh routes and offers. Enable an action from a list only when its `state_version` matches the displayed game version.

## Unavailable actions and errors

Choose a short localised message using `error.code`. Use `error.details` for the field, amounts, versions or minutes. Put validation beside its field and action errors in the affected panel. On loss of connection or access show an alert with a recovery action. Show a loading indicator while fetching. A successful empty collection has its own message. If a read fails, keep the last confirmed values visible and identify them as the last known state.

| HTTP | Code | Interface response |
|---|---|---|
| 400 / 415 | `INVALID_JSON`, `UNSUPPORTED_MEDIA_TYPE` | Show a technical error and retain the input. Check client JSON encoding and the content type before retrying. |
| 401 | `UNAUTHENTICATED` | Pause commands. Offer sign-in, then reload that player’s saves. |
| 404 | `GAME_NOT_FOUND` | Explain that the save is unavailable. Return to the refreshed save list. |
| 404 / 422 | `AIRPORT_NOT_FOUND`, `ROUTE_UNAVAILABLE` | Clear the old selection, reload routes and offer another airport. |
| 404 / 409 | `DELIVERY_NOT_FOUND`, `DELIVERY_NOT_ACTIVE`, `OFFER_UNAVAILABLE`, `DELIVERY_ACTIVE` | Refresh state and offers. Show the active delivery for an occupied slot. If the selection has disappeared, show the updated list or its empty state. |
| 409 | `AIRPORT_LOCKED`, `INSUFFICIENT_FUEL` | Show the unlock minute and wait time, or required and available litres. Offer waiting or fuel trading. |
| 409 | `INSUFFICIENT_FUNDS`, `TANK_CAPACITY`, `REPAIR_LIMIT` | Show cost and balance, remaining tank space, or maximum repair. Keep the entered value so the player can edit it. |
| 422 | `INVALID_INPUT` | Identify `details.field`, show an accepted format or range and focus that input. |
| 409 | `STALE_STATE` | Explain that the game changed. Reload state, routes and offers. Show a new preview and wait for a fresh confirmation with a new ID. |
| 409 | `GAME_FINISHED` | Load the terminal state and show the result with access to the log. |
| 409 | `GAME_ID_IN_USE`, `COMMAND_ID_REUSED` | For a game ID conflict, reload saves and offer to open the existing save or explicitly start a new one. For a command ID conflict, reload state and history. Give a new ID only to a newly confirmed action. |
| 503 | `STORAGE_UNAVAILABLE` | Offer a read retry after a failed read. If a write outcome is uncertain, offer to check the original operation as described below. |
| 503 | `DATASET_INVALID` | Explain that game data is unavailable. Offer a return to the menu and a retry after the data is corrected. |

**The response to a write was lost.** Say that the outcome is unknown. Retain the original UUID and body on the client so recovery survives a reload. **Check transaction** replays the exact request, including `expected_version`. For creation, replay the original `PUT G`. Deduplicate the log by game and resulting version or command ID. If the replay returns an older version, keep the newer one on screen. Until reconciled, prevent a second purchase, repair or departure from being submitted as a new action.

## Keyboard and feedback

Every action is keyboard accessible. The airport list provides an alternative to map markers. On navigation, focus the screen heading. In a warning dialog, initially focus the safe action. Escape closes the dialog and restores focus to its trigger. Give inputs persistent labels and associate errors with the affected field. Pair colour with an explanation and a next step. Announce loading and success using `role="status"` and errors using `role="alert"`. Show a visible indicator while controls are temporarily blocked.

## Frontend acceptance walkthrough

- [ ] With no saves, create a game, leave via the menu and continue. Time, resources and the accepted delivery persist. A completed save opens its result.
- [ ] Accept EFHK → EETN and depart immediately. At minute 51 expect 1,401.16 credits, 84.92 L, 98.49% condition and 30 reputation. The log credits 401.16 once.
- [ ] After that arrival select EFHK. Departure is blocked until minute 120. Wait 69 minutes. Fly becomes available and the aircraft stays in EETN.
- [ ] In two fresh games, accept the same offer and wait 60 or 61 minutes before flying. Arrival at minute 111 pays 401.16 and grants +10 reputation. Arrival at 112 pays 200.58 with one reputation penalty of up to 10.
- [ ] At the market try blank, zero, fractional, unaffordable, over-capacity and oversell quantities. Check a valid trade and a lost response. Recovery yields one trade and one log entry.
- [ ] Open a fatal flight. Dismiss the confirmation with Escape and check that state is unchanged. Then confirm the loss of the aircraft. Inspect both victory and both defeat reasons, the log and the new game action.
- [ ] Change language, inspect the same states at a narrow width, and select an airport using the keyboard. Check loading, empty, failed read, stale version and authentication states separately.
- [ ] From the airport map accept the offer and fly in two presses. Verify that the map stays mounted, the payment appears beside it and switching English / Suomi preserves the game.
