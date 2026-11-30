
-- What this migration does:
--   1. Drops the legacy goal_reached, goal and old game tables.
--   2. Narrows airport.ident from VARCHAR(40) to VARCHAR(8).
--   3. Creates player_account, playable_airport, plane_model and the new game
--      table.
--   4. Creates plane, item, plane_upgrade, plane_upgrade_installed, delivery,
--      delivery_item, plane_inventory, plane_maintenance, airport_visit,
--      airport_access, fuel_trade, item_trade and action_log.

SET NAMES utf8mb4;

-- ---------------------------------------------------------------------------
-- 1. Drop the legacy tables.
-- ---------------------------------------------------------------------------

-- goal_reached must go before game and goal because it references both.
DROP TABLE IF EXISTS `goal_reached`;
DROP TABLE IF EXISTS `goal`;

-- Only drop `game` if it is still the legacy table. This keeps the script
-- re-runnable: after the new game table exists, a second run must not drop it.
SET @legacy_game_exists := (
    SELECT COUNT(*)
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'game'
      AND COLUMN_NAME = 'co2_consumed'
);
SET @drop_legacy_game_sql := IF(@legacy_game_exists > 0, 'DROP TABLE `game`', 'DO 0');
PREPARE stmt FROM @drop_legacy_game_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- 2. Tighten airport.ident.
-- ---------------------------------------------------------------------------

SET @airport_ident_len := (
    SELECT CHARACTER_MAXIMUM_LENGTH
    FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE()
      AND TABLE_NAME = 'airport'
      AND COLUMN_NAME = 'ident'
);
SET @alter_airport_ident_sql := IF(
    @airport_ident_len IS NOT NULL AND @airport_ident_len > 8,
    'ALTER TABLE `airport` MODIFY COLUMN `ident` VARCHAR(8) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL',
    'DO 0'
);
PREPARE stmt FROM @alter_airport_ident_sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------------
-- 3. Accounts, playable airports and the plane catalog.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `player_account` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `username` VARCHAR(40) NOT NULL,
    `display_name` VARCHAR(80) NULL,
    `secret_key_hash` VARCHAR(255) NOT NULL,
    `secret_key_prefix` VARCHAR(16) NULL,
    `is_active` TINYINT(1) NOT NULL DEFAULT 1,
    `is_local` TINYINT(1) NOT NULL DEFAULT 0,
    `failed_login_count` INT UNSIGNED NOT NULL DEFAULT 0,
    `locked_until` TIMESTAMP NULL DEFAULT NULL,
    `last_login_at` TIMESTAMP NULL DEFAULT NULL,
    `secret_key_rotated_at` TIMESTAMP NULL DEFAULT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_player_account_username` (`username`),
    KEY `idx_player_account_last_login` (`last_login_at`),
    CONSTRAINT `chk_player_account_username_len`
        CHECK (CHAR_LENGTH(`username`) BETWEEN 3 AND 40),
    CONSTRAINT `chk_player_account_is_active`
        CHECK (`is_active` IN (0, 1)),
    CONSTRAINT `chk_player_account_is_local`
        CHECK (`is_local` IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Per-airport fuel pricing. `fuel_used_today` and `fuel_used_week` are global
-- across game sessions. Reset them lazily: when a price is read or a trade is
-- made, lock only that airport row, compare `today_date` / `week_start_date`
-- with the current period, and reset that row if needed. Never bulk-update all
-- airports on a schedule.
CREATE TABLE IF NOT EXISTS `playable_airport` (
    `airport_ident` VARCHAR(8) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `fuel_buy_price` DECIMAL(10, 4) NOT NULL,
    `fuel_sell_price` DECIMAL(10, 4) NOT NULL,
    `fuel_used_today` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    `today_date` DATE NOT NULL,
    `fuel_used_week` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    `week_start_date` DATE NOT NULL,
    `last_refuel_at` DATETIME NULL,
    `is_active` TINYINT(1) NOT NULL DEFAULT 1,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`airport_ident`),
    KEY `idx_playable_airport_active` (`is_active`),
    CONSTRAINT `fk_playable_airport_airport`
        FOREIGN KEY (`airport_ident`) REFERENCES `airport` (`ident`)
        ON DELETE CASCADE,
    CONSTRAINT `chk_playable_airport_prices`
        CHECK (`fuel_buy_price` >= 0 AND `fuel_sell_price` >= 0),
    CONSTRAINT `chk_playable_airport_usage`
        CHECK (`fuel_used_today` >= 0 AND `fuel_used_week` >= 0),
    CONSTRAINT `chk_playable_airport_active`
        CHECK (`is_active` IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `plane_model` (
    `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(40) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `manufacturer` VARCHAR(80) NULL,
    `description` VARCHAR(255) NULL,
    `base_cargo_capacity` INT UNSIGNED NOT NULL,
    `base_fuel_capacity` DECIMAL(10, 2) NOT NULL,
    `base_speed_kmh` DECIMAL(8, 2) NOT NULL,
    `base_fuel_burn_per_km` DECIMAL(10, 4) NOT NULL,
    `base_condition_pct` DECIMAL(5, 2) NOT NULL DEFAULT 100.00,
    `purchase_price` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    `repair_cost_per_point` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    `maintenance_interval_game_time` INT UNSIGNED NULL,
    `upgrade_slots` INT UNSIGNED NOT NULL DEFAULT 0,
    `active` TINYINT(1) NOT NULL DEFAULT 1,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_plane_model_code` (`code`),
    KEY `idx_plane_model_active` (`active`),
    CONSTRAINT `chk_plane_model_cargo`
        CHECK (`base_cargo_capacity` >= 0),
    CONSTRAINT `chk_plane_model_fuel`
        CHECK (`base_fuel_capacity` >= 0),
    CONSTRAINT `chk_plane_model_speed`
        CHECK (`base_speed_kmh` > 0),
    CONSTRAINT `chk_plane_model_burn`
        CHECK (`base_fuel_burn_per_km` >= 0),
    CONSTRAINT `chk_plane_model_condition`
        CHECK (`base_condition_pct` BETWEEN 0 AND 100),
    CONSTRAINT `chk_plane_model_purchase_price`
        CHECK (`purchase_price` >= 0),
    CONSTRAINT `chk_plane_model_repair_cost`
        CHECK (`repair_cost_per_point` >= 0),
    CONSTRAINT `chk_plane_model_upgrade_slots`
        CHECK (`upgrade_slots` >= 0),
    CONSTRAINT `chk_plane_model_active`
        CHECK (`active` IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 4. The new game session table.
--
-- Fuel, fuel capacity, cargo capacity and aircraft condition live on `plane`,
-- not here: one game owns exactly one plane in v1.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `game` (
    `id` VARCHAR(40) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `user_id` BIGINT UNSIGNED NOT NULL,
    `name` VARCHAR(40) NOT NULL,
    `location` VARCHAR(8) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `money` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    `cumulative_income` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    `reputation` INT NOT NULL DEFAULT 0,
    `game_time` INT UNSIGNED NOT NULL DEFAULT 0,
    `status` VARCHAR(20) NOT NULL DEFAULT 'active',
    `end_reason` VARCHAR(255) NULL,
    `state_version` INT UNSIGNED NOT NULL DEFAULT 1,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_game_user` (`user_id`),
    KEY `idx_game_location` (`location`),
    CONSTRAINT `fk_game_account`
        FOREIGN KEY (`user_id`) REFERENCES `player_account` (`id`)
        ON DELETE CASCADE,
    CONSTRAINT `fk_game_location`
        FOREIGN KEY (`location`) REFERENCES `airport` (`ident`)
        ON DELETE RESTRICT,
    CONSTRAINT `chk_game_status`
        CHECK (`status` IN ('active', 'won', 'lost')),
    CONSTRAINT `chk_game_game_time`
        CHECK (`game_time` >= 0),
    CONSTRAINT `chk_game_state_version`
        CHECK (`state_version` >= 1),
    CONSTRAINT `chk_game_cumulative_income`
        CHECK (`cumulative_income` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 5. The owned plane. One plane per game in v1; the unique key enforces it.
--
-- Effective stats are copied from plane_model and recalculated by the service
-- when an upgrade is installed. `condition_pct` is applied separately as a
-- performance factor; the healthy effective stats stay here.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `plane` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `game_id` VARCHAR(40) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `model_id` INT UNSIGNED NOT NULL,
    `name` VARCHAR(80) NULL,
    `condition_pct` DECIMAL(5, 2) NOT NULL DEFAULT 100.00,
    `fuel` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    `cargo_capacity` INT UNSIGNED NOT NULL,
    `fuel_capacity` DECIMAL(10, 2) NOT NULL,
    `speed_kmh` DECIMAL(8, 2) NOT NULL,
    `fuel_burn_per_km` DECIMAL(10, 4) NOT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'active',
    `total_flight_time` INT UNSIGNED NOT NULL DEFAULT 0,
    `total_distance_km` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    `last_maintenance_game_time` INT UNSIGNED NULL,
    `last_maintenance_condition_pct` DECIMAL(5, 2) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_plane_game` (`game_id`),
    KEY `idx_plane_model` (`model_id`),
    KEY `idx_plane_status` (`status`),
    CONSTRAINT `fk_plane_game`
        FOREIGN KEY (`game_id`) REFERENCES `game` (`id`)
        ON DELETE CASCADE,
    CONSTRAINT `fk_plane_model`
        FOREIGN KEY (`model_id`) REFERENCES `plane_model` (`id`)
        ON DELETE RESTRICT,
    CONSTRAINT `chk_plane_condition`
        CHECK (`condition_pct` BETWEEN 0 AND 100),
    CONSTRAINT `chk_plane_fuel`
        CHECK (`fuel` >= 0),
    CONSTRAINT `chk_plane_fuel_fits_tank`
        CHECK (`fuel` <= `fuel_capacity`),
    CONSTRAINT `chk_plane_cargo_capacity`
        CHECK (`cargo_capacity` >= 0),
    CONSTRAINT `chk_plane_fuel_capacity`
        CHECK (`fuel_capacity` >= 0),
    CONSTRAINT `chk_plane_speed`
        CHECK (`speed_kmh` > 0),
    CONSTRAINT `chk_plane_fuel_burn`
        CHECK (`fuel_burn_per_km` >= 0),
    CONSTRAINT `chk_plane_status`
        CHECK (`status` IN ('active', 'maintenance', 'destroyed')),
    CONSTRAINT `chk_plane_total_flight_time`
        CHECK (`total_flight_time` >= 0),
    CONSTRAINT `chk_plane_total_distance`
        CHECK (`total_distance_km` >= 0),
    CONSTRAINT `chk_plane_last_maintenance_condition`
        CHECK (`last_maintenance_condition_pct` IS NULL
               OR `last_maintenance_condition_pct` BETWEEN 0 AND 100)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 6. Item catalog / delivery pool.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `item` (
    `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(40) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `description` VARCHAR(255) NULL,
    `icon` VARCHAR(80) NOT NULL,
    `category` VARCHAR(40) NULL,
    `weight_kg` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    `cargo_size` INT UNSIGNED NOT NULL DEFAULT 1,
    `base_price` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    `pool_weight` INT UNSIGNED NOT NULL DEFAULT 100,
    `active` TINYINT(1) NOT NULL DEFAULT 1,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_item_code` (`code`),
    KEY `idx_item_pool` (`active`, `pool_weight`),
    KEY `idx_item_name` (`name`),
    CONSTRAINT `chk_item_weight`
        CHECK (`weight_kg` >= 0),
    CONSTRAINT `chk_item_cargo_size`
        CHECK (`cargo_size` > 0),
    CONSTRAINT `chk_item_base_price`
        CHECK (`base_price` >= 0),
    CONSTRAINT `chk_item_pool_weight`
        CHECK (`pool_weight` >= 0),
    CONSTRAINT `chk_item_active`
        CHECK (`active` IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 7. Plane upgrades.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `plane_upgrade` (
    `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
    `code` VARCHAR(40) NOT NULL,
    `name` VARCHAR(80) NOT NULL,
    `description` VARCHAR(255) NULL,
    `cost` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    `max_level` INT UNSIGNED NOT NULL DEFAULT 1,
    `cargo_capacity_bonus` INT NOT NULL DEFAULT 0,
    `fuel_capacity_bonus` DECIMAL(10, 2) NOT NULL DEFAULT 0.00,
    `speed_bonus_pct` DECIMAL(5, 2) NOT NULL DEFAULT 0.00,
    `fuel_efficiency_bonus_pct` DECIMAL(5, 2) NOT NULL DEFAULT 0.00,
    `condition_loss_reduction_pct` DECIMAL(5, 2) NOT NULL DEFAULT 0.00,
    `active` TINYINT(1) NOT NULL DEFAULT 1,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_plane_upgrade_code` (`code`),
    KEY `idx_plane_upgrade_active` (`active`),
    CONSTRAINT `chk_plane_upgrade_cost`
        CHECK (`cost` >= 0),
    CONSTRAINT `chk_plane_upgrade_max_level`
        CHECK (`max_level` >= 1),
    CONSTRAINT `chk_plane_upgrade_active`
        CHECK (`active` IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `plane_upgrade_installed` (
    `plane_id` BIGINT UNSIGNED NOT NULL,
    `upgrade_id` INT UNSIGNED NOT NULL,
    `level` INT UNSIGNED NOT NULL DEFAULT 1,
    `installed_at_game_time` INT UNSIGNED NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`plane_id`, `upgrade_id`),
    KEY `idx_plane_upgrade_installed_upgrade` (`upgrade_id`),
    CONSTRAINT `fk_plane_upgrade_installed_plane`
        FOREIGN KEY (`plane_id`) REFERENCES `plane` (`id`)
        ON DELETE CASCADE,
    CONSTRAINT `fk_plane_upgrade_installed_upgrade`
        FOREIGN KEY (`upgrade_id`) REFERENCES `plane_upgrade` (`id`)
        ON DELETE RESTRICT,
    CONSTRAINT `chk_plane_upgrade_installed_level`
        CHECK (`level` >= 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 8. Deliveries and their manifests.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `delivery` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `game_id` VARCHAR(40) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `plane_id` BIGINT UNSIGNED NOT NULL,
    `origin_ident` VARCHAR(8) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `destination_ident` VARCHAR(8) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `status` VARCHAR(20) NOT NULL DEFAULT 'offered',
    `outcome` VARCHAR(20) NULL,
    `reward_money` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    `reward_reputation` INT NOT NULL DEFAULT 0,
    `penalty_money` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    `penalty_reputation` INT NOT NULL DEFAULT 0,
    `time_limit` INT UNSIGNED NOT NULL,
    `offered_at_game_time` INT UNSIGNED NOT NULL,
    `deadline_game_time` INT UNSIGNED NULL,
    `accepted_at_game_time` INT UNSIGNED NULL,
    `completed_at_game_time` INT UNSIGNED NULL,
    `penalty_applied` TINYINT(1) NOT NULL DEFAULT 0,
    PRIMARY KEY (`id`),
    KEY `idx_delivery_game_status` (`game_id`, `status`),
    KEY `idx_delivery_plane_status` (`plane_id`, `status`),
    KEY `idx_delivery_game_deadline` (`game_id`, `deadline_game_time`),
    KEY `idx_delivery_origin` (`origin_ident`),
    KEY `idx_delivery_destination` (`destination_ident`),
    CONSTRAINT `fk_delivery_game`
        FOREIGN KEY (`game_id`) REFERENCES `game` (`id`)
        ON DELETE CASCADE,
    CONSTRAINT `fk_delivery_plane`
        FOREIGN KEY (`plane_id`) REFERENCES `plane` (`id`)
        ON DELETE CASCADE,
    CONSTRAINT `fk_delivery_origin`
        FOREIGN KEY (`origin_ident`) REFERENCES `airport` (`ident`)
        ON DELETE RESTRICT,
    CONSTRAINT `fk_delivery_destination`
        FOREIGN KEY (`destination_ident`) REFERENCES `airport` (`ident`)
        ON DELETE RESTRICT,
    CONSTRAINT `chk_delivery_status`
        CHECK (`status` IN ('offered', 'active', 'completed', 'failed', 'expired')),
    CONSTRAINT `chk_delivery_outcome`
        CHECK (`outcome` IS NULL OR `outcome` IN ('on_time', 'late')),
    CONSTRAINT `chk_delivery_reward_money`
        CHECK (`reward_money` >= 0),
    CONSTRAINT `chk_delivery_reward_reputation`
        CHECK (`reward_reputation` >= 0),
    CONSTRAINT `chk_delivery_penalty_money`
        CHECK (`penalty_money` >= 0),
    CONSTRAINT `chk_delivery_penalty_reputation`
        CHECK (`penalty_reputation` >= 0),
    CONSTRAINT `chk_delivery_time_limit`
        CHECK (`time_limit` > 0),
    CONSTRAINT `chk_delivery_offered_at`
        CHECK (`offered_at_game_time` >= 0),
    CONSTRAINT `chk_delivery_deadline_order`
        CHECK (`deadline_game_time` IS NULL OR `deadline_game_time` >= `offered_at_game_time`),
    CONSTRAINT `chk_delivery_accepted_order`
        CHECK (`accepted_at_game_time` IS NULL OR `accepted_at_game_time` >= `offered_at_game_time`),
    CONSTRAINT `chk_delivery_completed_order`
        CHECK (`completed_at_game_time` IS NULL
               OR (`accepted_at_game_time` IS NOT NULL
                   AND `completed_at_game_time` >= `accepted_at_game_time`)),
    CONSTRAINT `chk_delivery_penalty_applied`
        CHECK (`penalty_applied` IN (0, 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `delivery_item` (
    `delivery_id` BIGINT UNSIGNED NOT NULL,
    `item_id` INT UNSIGNED NOT NULL,
    `quantity` INT UNSIGNED NOT NULL,
    `unit_price` DECIMAL(10, 2) NOT NULL,
    PRIMARY KEY (`delivery_id`, `item_id`),
    KEY `idx_delivery_item_item` (`item_id`),
    CONSTRAINT `fk_delivery_item_delivery`
        FOREIGN KEY (`delivery_id`) REFERENCES `delivery` (`id`)
        ON DELETE CASCADE,
    CONSTRAINT `fk_delivery_item_item`
        FOREIGN KEY (`item_id`) REFERENCES `item` (`id`)
        ON DELETE RESTRICT,
    CONSTRAINT `chk_delivery_item_quantity`
        CHECK (`quantity` > 0),
    CONSTRAINT `chk_delivery_item_unit_price`
        CHECK (`unit_price` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 9. The plane's hold.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `plane_inventory` (
    `plane_id` BIGINT UNSIGNED NOT NULL,
    `item_id` INT UNSIGNED NOT NULL,
    `quantity` INT UNSIGNED NOT NULL,
    PRIMARY KEY (`plane_id`, `item_id`),
    KEY `idx_plane_inventory_item` (`item_id`),
    CONSTRAINT `fk_plane_inventory_plane`
        FOREIGN KEY (`plane_id`) REFERENCES `plane` (`id`)
        ON DELETE CASCADE,
    CONSTRAINT `fk_plane_inventory_item`
        FOREIGN KEY (`item_id`) REFERENCES `item` (`id`)
        ON DELETE RESTRICT,
    CONSTRAINT `chk_plane_inventory_quantity`
        CHECK (`quantity` > 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 10. Maintenance history.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `plane_maintenance` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `plane_id` BIGINT UNSIGNED NOT NULL,
    `airport_ident` VARCHAR(8) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `game_time` INT UNSIGNED NOT NULL,
    `maintenance_type` VARCHAR(20) NOT NULL,
    `condition_before` DECIMAL(5, 2) NOT NULL,
    `condition_after` DECIMAL(5, 2) NOT NULL,
    `cost` DECIMAL(12, 2) NOT NULL DEFAULT 0.00,
    `notes` VARCHAR(255) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    KEY `idx_plane_maintenance_plane_time` (`plane_id`, `game_time`),
    KEY `idx_plane_maintenance_airport` (`airport_ident`),
    CONSTRAINT `fk_plane_maintenance_plane`
        FOREIGN KEY (`plane_id`) REFERENCES `plane` (`id`)
        ON DELETE CASCADE,
    CONSTRAINT `fk_plane_maintenance_airport`
        FOREIGN KEY (`airport_ident`) REFERENCES `airport` (`ident`)
        ON DELETE RESTRICT,
    CONSTRAINT `chk_plane_maintenance_type`
        CHECK (`maintenance_type` IN ('repair', 'service', 'inspection')),
    CONSTRAINT `chk_plane_maintenance_condition_before`
        CHECK (`condition_before` BETWEEN 0 AND 100),
    CONSTRAINT `chk_plane_maintenance_condition_after`
        CHECK (`condition_after` BETWEEN 0 AND 100),
    CONSTRAINT `chk_plane_maintenance_condition_order`
        CHECK (`condition_after` >= `condition_before`),
    CONSTRAINT `chk_plane_maintenance_cost`
        CHECK (`cost` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 11. Airport history and access.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `airport_visit` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `game_id` VARCHAR(40) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `airport_ident` VARCHAR(8) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `sequence_no` INT UNSIGNED NOT NULL,
    `arrived_at_game_time` INT UNSIGNED NOT NULL,
    `departed_at_game_time` INT UNSIGNED NULL,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_airport_visit_game_sequence` (`game_id`, `sequence_no`),
    KEY `idx_airport_visit_game_airport` (`game_id`, `airport_ident`),
    KEY `idx_airport_visit_airport` (`airport_ident`),
    CONSTRAINT `fk_airport_visit_game`
        FOREIGN KEY (`game_id`) REFERENCES `game` (`id`)
        ON DELETE CASCADE,
    CONSTRAINT `fk_airport_visit_airport`
        FOREIGN KEY (`airport_ident`) REFERENCES `airport` (`ident`)
        ON DELETE RESTRICT,
    CONSTRAINT `chk_airport_visit_departure`
        CHECK (`departed_at_game_time` IS NULL
               OR `departed_at_game_time` >= `arrived_at_game_time`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `airport_access` (
    `game_id` VARCHAR(40) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `airport_ident` VARCHAR(8) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `is_locked` TINYINT(1) NOT NULL DEFAULT 1,
    `locked_until_game_time` INT UNSIGNED NULL,
    `unlock_at_visit_seq` INT UNSIGNED NULL,
    `lock_reason` VARCHAR(255) NULL,
    PRIMARY KEY (`game_id`, `airport_ident`),
    KEY `idx_airport_access_airport` (`airport_ident`),
    CONSTRAINT `fk_airport_access_game`
        FOREIGN KEY (`game_id`) REFERENCES `game` (`id`)
        ON DELETE CASCADE,
    CONSTRAINT `fk_airport_access_airport`
        FOREIGN KEY (`airport_ident`) REFERENCES `airport` (`ident`)
        ON DELETE RESTRICT,
    CONSTRAINT `chk_airport_access_locked`
        CHECK (`is_locked` IN (0, 1)),
    CONSTRAINT `chk_airport_access_locked_until`
        CHECK (`locked_until_game_time` IS NULL OR `locked_until_game_time` >= 0),
    CONSTRAINT `chk_airport_access_unlock_seq`
        CHECK (`unlock_at_visit_seq` IS NULL OR `unlock_at_visit_seq` >= 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------------
-- 12. Fuel and item trades, and the idempotent action log.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS `fuel_trade` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `game_id` VARCHAR(40) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `airport_ident` VARCHAR(8) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `direction` VARCHAR(4) NOT NULL,
    `quantity` DECIMAL(10, 2) NOT NULL,
    `unit_price` DECIMAL(10, 4) NOT NULL,
    `total_price` DECIMAL(12, 2) NOT NULL,
    `game_time` INT UNSIGNED NOT NULL,
    `result` VARCHAR(20) NOT NULL DEFAULT 'applied',
    PRIMARY KEY (`id`),
    KEY `idx_fuel_trade_game_time` (`game_id`, `game_time`),
    KEY `idx_fuel_trade_airport` (`airport_ident`),
    CONSTRAINT `fk_fuel_trade_game`
        FOREIGN KEY (`game_id`) REFERENCES `game` (`id`)
        ON DELETE CASCADE,
    CONSTRAINT `fk_fuel_trade_airport`
        FOREIGN KEY (`airport_ident`) REFERENCES `airport` (`ident`)
        ON DELETE RESTRICT,
    CONSTRAINT `chk_fuel_trade_direction`
        CHECK (`direction` IN ('buy', 'sell')),
    CONSTRAINT `chk_fuel_trade_quantity`
        CHECK (`quantity` > 0),
    CONSTRAINT `chk_fuel_trade_unit_price`
        CHECK (`unit_price` >= 0),
    CONSTRAINT `chk_fuel_trade_total_price`
        CHECK (`total_price` >= 0),
    CONSTRAINT `chk_fuel_trade_result`
        CHECK (`result` IN ('applied', 'rejected'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `item_trade` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `game_id` VARCHAR(40) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `plane_id` BIGINT UNSIGNED NOT NULL,
    `airport_ident` VARCHAR(8) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `item_id` INT UNSIGNED NOT NULL,
    `direction` VARCHAR(4) NOT NULL,
    `quantity` INT UNSIGNED NOT NULL,
    `unit_price` DECIMAL(10, 2) NOT NULL,
    `total_price` DECIMAL(12, 2) NOT NULL,
    `game_time` INT UNSIGNED NOT NULL,
    `result` VARCHAR(20) NOT NULL DEFAULT 'applied',
    PRIMARY KEY (`id`),
    KEY `idx_item_trade_game_time` (`game_id`, `game_time`),
    KEY `idx_item_trade_plane_time` (`plane_id`, `game_time`),
    KEY `idx_item_trade_airport` (`airport_ident`),
    KEY `idx_item_trade_item` (`item_id`),
    CONSTRAINT `fk_item_trade_game`
        FOREIGN KEY (`game_id`) REFERENCES `game` (`id`)
        ON DELETE CASCADE,
    CONSTRAINT `fk_item_trade_plane`
        FOREIGN KEY (`plane_id`) REFERENCES `plane` (`id`)
        ON DELETE CASCADE,
    CONSTRAINT `fk_item_trade_airport`
        FOREIGN KEY (`airport_ident`) REFERENCES `airport` (`ident`)
        ON DELETE RESTRICT,
    CONSTRAINT `fk_item_trade_item`
        FOREIGN KEY (`item_id`) REFERENCES `item` (`id`)
        ON DELETE RESTRICT,
    CONSTRAINT `chk_item_trade_direction`
        CHECK (`direction` IN ('buy', 'sell')),
    CONSTRAINT `chk_item_trade_quantity`
        CHECK (`quantity` > 0),
    CONSTRAINT `chk_item_trade_unit_price`
        CHECK (`unit_price` >= 0),
    CONSTRAINT `chk_item_trade_total_price`
        CHECK (`total_price` >= 0),
    CONSTRAINT `chk_item_trade_result`
        CHECK (`result` IN ('applied', 'rejected'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `action_log` (
    `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    `game_id` VARCHAR(40) CHARACTER SET latin1 COLLATE latin1_swedish_ci NOT NULL,
    `command_id` VARCHAR(64) NOT NULL,
    `command_type` VARCHAR(40) NOT NULL,
    `request_payload` JSON NULL,
    `response_payload` JSON NOT NULL,
    `log_message` VARCHAR(255) NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`),
    UNIQUE KEY `uq_action_log_game_command` (`game_id`, `command_id`),
    KEY `idx_action_log_game_created` (`game_id`, `created_at`),
    CONSTRAINT `fk_action_log_game`
        FOREIGN KEY (`game_id`) REFERENCES `game` (`id`)
        ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
