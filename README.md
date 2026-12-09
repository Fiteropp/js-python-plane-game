# js-python-plane-game

## Leaderboard

`GET /api/leaderboard` returns public rankings from MariaDB. Use `sort=money`,
`sort=reputation`, or `sort=deliveries`. The default is money. Use `limit`
(1 to 50, default 5) and a zero-based `offset` (default 0) to page through results.

Each active, claimed pilot account gets one row. Active, won, and lost saves
are all eligible. Anonymous local saves and inactive accounts are excluded.
Each column reports the pilot’s best value across all their saves (highest
money, highest reputation, and most completed deliveries), so a pilot’s
reputation shows even when their richest save has none. The `sort` category
decides the ranking order only. Ties are broken by account ID so order is
stable. A delivery counts once when its persisted status is `completed`,
including late completions.

The response contains `sort`, `offset`, `limit`, `entries`, `current_player`,
and `next_offset`. Rows contain rank, display name, money, reputation, completed
deliveries, and a current-player flag. An optional bearer key identifies the
viewer so their actual rank can be returned even when it falls outside the
requested page. Responses are marked `private, no-store`.
