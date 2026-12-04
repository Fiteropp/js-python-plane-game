-- Seed migration 03: plane_model catalog.
-- Idempotent: each insert is skipped when the model code already exists,
-- so the file is safe to re-apply against an existing database.
-- The starter model is required by game creation (Balance.md §1).
-- Extra models use real aircraft names but are placeholder balance values

INSERT INTO `plane_model` (
    `code`, `name`, `manufacturer`, `description`,
    `base_cargo_capacity`, `base_fuel_capacity`, `base_speed_kmh`,
    `base_fuel_burn_per_km`, `base_condition_pct`, `purchase_price`,
    `repair_cost_per_point`, `maintenance_interval_game_time`,
    `upgrade_slots`, `active`
)
SELECT
    'starter', 'Cessna 172 Skyhawk', 'Cessna', 'Free starter aircraft provided to every new run.',
    10, 200.00, 300.00, 0.1000, 100.00, 0.00, 10.00, NULL, 0, 1
WHERE NOT EXISTS (SELECT 1 FROM `plane_model` WHERE `code` = 'starter');

INSERT INTO `plane_model` (
    `code`, `name`, `manufacturer`, `description`,
    `base_cargo_capacity`, `base_fuel_capacity`, `base_speed_kmh`,
    `base_fuel_burn_per_km`, `base_condition_pct`, `purchase_price`,
    `repair_cost_per_point`, `maintenance_interval_game_time`,
    `upgrade_slots`, `active`
)
SELECT
    'cessna182', 'Cessna 182 Skylane', 'Cessna', 'Single-engine piston aircraft with retractable tricycle gear; higher payload and range than the starter.',
    8, 220.00, 260.00, 0.1100, 100.00, 180000.00, 12.00, NULL, 2, 1
WHERE NOT EXISTS (SELECT 1 FROM `plane_model` WHERE `code` = 'cessna182');

INSERT INTO `plane_model` (
    `code`, `name`, `manufacturer`, `description`,
    `base_cargo_capacity`, `base_fuel_capacity`, `base_speed_kmh`,
    `base_fuel_burn_per_km`, `base_condition_pct`, `purchase_price`,
    `repair_cost_per_point`, `maintenance_interval_game_time`,
    `upgrade_slots`, `active`
)
SELECT
    'beechbaron58', 'Beechcraft Baron 58', 'Beechcraft', 'Light twin-engine piston aircraft; higher speed and capacity at greater fuel cost.',
    12, 320.00, 340.00, 0.1600, 100.00, 700000.00, 15.00, NULL, 4, 1
WHERE NOT EXISTS (SELECT 1 FROM `plane_model` WHERE `code` = 'beechbaron58');

INSERT INTO `plane_model` (
    `code`, `name`, `manufacturer`, `description`,
    `base_cargo_capacity`, `base_fuel_capacity`, `base_speed_kmh`,
    `base_fuel_burn_per_km`, `base_condition_pct`, `purchase_price`,
    `repair_cost_per_point`, `maintenance_interval_game_time`,
    `upgrade_slots`, `active`
)
SELECT
    'pipermalibu', 'Piper Malibu Mirage', 'Piper', 'Pressurized single-engine turboprop conversion; fast cruising with a smaller hold.',
    6, 200.00, 400.00, 0.1400, 100.00, 900000.00, 13.00, NULL, 2, 1
WHERE NOT EXISTS (SELECT 1 FROM `plane_model` WHERE `code` = 'pipermalibu');
