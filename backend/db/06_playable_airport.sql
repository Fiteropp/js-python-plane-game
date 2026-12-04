-- Seed migration 06: playable_airport table.
-- Idempotent: rows already present are skipped via WHERE NOT EXISTS,
-- so the file is safe to re-apply against an existing database.
-- Filters airports to medium/large with valid coordinates (no closed, heliport,
-- seaplane_base, or missing-coord rows).
-- Base fuel prices use the tier formula sum(ASCII(char)) % 3 (Balance.md §2):
--   tier 0 -> buy 1.80 / sell 1.20
--   tier 1 -> buy 2.00 / sell 1.30
--   tier 2 -> buy 2.20 / sell 1.40
-- Period dates are anchored to the current day / week start (Monday).

INSERT INTO `playable_airport` (
    `airport_ident`, `fuel_buy_price`, `fuel_sell_price`,
    `fuel_used_today`, `today_date`,
    `fuel_used_week`, `week_start_date`,
    `last_refuel_at`, `is_active`
)
WITH RECURSIVE chars AS (
    SELECT `ident`, 1 AS `pos`, ASCII(SUBSTRING(`ident`, 1, 1)) AS `a`
    FROM `airport`
    WHERE `type` IN ('medium_airport', 'large_airport')
      AND `latitude_deg` IS NOT NULL
      AND `longitude_deg` IS NOT NULL
    UNION ALL
    SELECT `ident`, `pos` + 1, ASCII(SUBSTRING(`ident`, `pos` + 1, 1))
    FROM `chars`
    WHERE `pos` < CHAR_LENGTH(`ident`)
), tier AS (
    SELECT `ident`, MOD(SUM(`a`), 3) AS `t`
    FROM `chars`
    GROUP BY `ident`
)
SELECT
    `ident`,
    CASE `t` WHEN 0 THEN 1.8000 WHEN 1 THEN 2.0000 ELSE 2.2000 END,
    CASE `t` WHEN 0 THEN 1.2000 WHEN 1 THEN 1.3000 ELSE 1.4000 END,
    0.00, CURDATE(),
    0.00, DATE_SUB(CURDATE(), INTERVAL WEEKDAY(CURDATE()) DAY),
    NULL, 1
FROM `tier`
WHERE NOT EXISTS (
    SELECT 1 FROM `playable_airport` p
    WHERE p.`airport_ident` = `tier`.`ident`
);
