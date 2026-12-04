-- Seed migration 04: plane_upgrade catalog.
-- Idempotent: each insert is skipped when the upgrade code already exists,
-- Each upgrade affects exactly one typed bonus column; other bonuses default to 0.

INSERT INTO `plane_upgrade` (
    `code`, `name`, `description`,
    `cost`, `max_level`,
    `cargo_capacity_bonus`, `fuel_capacity_bonus`,
    `speed_bonus_pct`, `fuel_efficiency_bonus_pct`, `condition_loss_reduction_pct`,
    `active`
)
SELECT
    'extended_cargo_pods', 'Extended Cargo Pods',
    'External under-wing cargo pods that increase available cargo slots.',
    25000.00, 3,
    4, 0.00, 0.00, 0.00, 0.00, 1
WHERE NOT EXISTS (SELECT 1 FROM `plane_upgrade` WHERE `code` = 'extended_cargo_pods');

INSERT INTO `plane_upgrade` (
    `code`, `name`, `description`,
    `cost`, `max_level`,
    `cargo_capacity_bonus`, `fuel_capacity_bonus`,
    `speed_bonus_pct`, `fuel_efficiency_bonus_pct`, `condition_loss_reduction_pct`,
    `active`
)
SELECT
    'auxiliary_fuel_tanks', 'Auxiliary Fuel Tanks',
    'Additional internal fuel tanks extending maximum range.',
    35000.00, 2,
    0, 50.00, 0.00, 0.00, 0.00, 1
WHERE NOT EXISTS (SELECT 1 FROM `plane_upgrade` WHERE `code` = 'auxiliary_fuel_tanks');

INSERT INTO `plane_upgrade` (
    `code`, `name`, `description`,
    `cost`, `max_level`,
    `cargo_capacity_bonus`, `fuel_capacity_bonus`,
    `speed_bonus_pct`, `fuel_efficiency_bonus_pct`, `condition_loss_reduction_pct`,
    `active`
)
SELECT
    'performance_engine_tune', 'Performance Engine Tune',
    'Recalibrated engine management for higher cruise speed.',
    45000.00, 3,
    0, 0.00, 5.00, 0.00, 0.00, 1
WHERE NOT EXISTS (SELECT 1 FROM `plane_upgrade` WHERE `code` = 'performance_engine_tune');

INSERT INTO `plane_upgrade` (
    `code`, `name`, `description`,
    `cost`, `max_level`,
    `cargo_capacity_bonus`, `fuel_capacity_bonus`,
    `speed_bonus_pct`, `fuel_efficiency_bonus_pct`, `condition_loss_reduction_pct`,
    `active`
)
SELECT
    'winglet_aerodynamics', 'Winglet Aerodynamics',
    'Wingtip devices reducing induced drag and fuel burn per kilometre.',
    40000.00, 2,
    0, 0.00, 0.00, 8.00, 0.00, 1
WHERE NOT EXISTS (SELECT 1 FROM `plane_upgrade` WHERE `code` = 'winglet_aerodynamics');

INSERT INTO `plane_upgrade` (
    `code`, `name`, `description`,
    `cost`, `max_level`,
    `cargo_capacity_bonus`, `fuel_capacity_bonus`,
    `speed_bonus_pct`, `fuel_efficiency_bonus_pct`, `condition_loss_reduction_pct`,
    `active`
)
SELECT
    'reinforced_airframe', 'Reinforced Airframe',
    'Structural reinforcement slowing condition loss during flight.',
    30000.00, 3,
    0, 0.00, 0.00, 0.00, 4.00, 1
WHERE NOT EXISTS (SELECT 1 FROM `plane_upgrade` WHERE `code` = 'reinforced_airframe');
