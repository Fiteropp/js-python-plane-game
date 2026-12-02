-- Harmless test migration proving that Flyway can reach the MariaDB database.
CREATE TABLE IF NOT EXISTS `flyway_migration_smoke_test` (
    `id` TINYINT UNSIGNED NOT NULL,
    `message` VARCHAR(100) NOT NULL,
    `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO `flyway_migration_smoke_test` (`id`, `message`)
VALUES (1, 'Flyway migrations are working');
