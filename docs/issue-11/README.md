# Issue #11: Game rules and API contract

This directory contains the English and Finnish rule documents and the OpenAPI 3.1 contract supplied for team review.

## Review status

**Draft; team approval is not recorded.** The source documents explicitly request team agreement on the delivery deadline and penalties (D04), the 120-minute return restriction and waiting (D05), and the API request and response formats. Record the reviewers, date, and decision before treating this contract as approved.

## Scope and implementation status

The proposed contract documents game-time progression, delivery offers and settlement, airport return locks, saved game state, request versioning, command retries, errors, and the JavaScript-to-Flask JSON exchange. `openapi.json` is the schema reference for the `/api/v1` proposal.

The current Flask game-session API uses `POST /api/games` and `GET /api/games/<game_id>`. The `/api/v1` routes in these documents are a separate proposed contract and are not implemented by those session endpoints. Keep implementation and contract aligned when the team approves the proposal.

## Documents

- [Game rules and API contract (English)](game-rules-and-api-EN.md)
- [Pelisäännöt ja rajapintasopimus (suomi)](game-rules-and-api-FI.md)
- [OpenAPI 3.1 specification](openapi.json)
