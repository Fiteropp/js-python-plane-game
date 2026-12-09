# js-python-plane-game

## Leaderboard

`GET /api/leaderboard` returns public rankings from MariaDB. Use `sort=money`,
`sort=reputation`, or `sort=deliveries`. The default is money. Use `limit`
(1 to 50, default 5) and a zero-based `offset` (default 0) to page through results.

Each active, claimed pilot account gets one row. Active, won, and lost saves
are all eligible. Anonymous local saves and inactive accounts are excluded.
The best save for the selected category supplies every statistic on that row.
Equal scores use the save ID to choose a pilot’s save and the account ID to
order pilots consistently. A delivery counts once when its persisted status is
`completed`, including late completions.

The response contains `sort`, `offset`, `limit`, `entries`, `current_player`,
and `next_offset`. Rows contain rank, display name, money, reputation, completed
deliveries, and a current-player flag. An optional bearer key identifies the
viewer so their actual rank can be returned even when it falls outside the
requested page. Responses are marked `private, no-store`.
