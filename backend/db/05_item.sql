-- Seed migration 05: item catalog (delivery pool).
-- Idempotent: each insert is skipped when the item code already exists,
-- so the file is safe to re-apply against an existing database.
-- Cargo capacity is checked as SUM(item.cargo_size * quantity) <= plane.cargo_capacity;
-- weight_kg is flight data, not a second capacity limit.

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'documents', 'Confidential Documents',
    'Time-sensitive paperwork requiring discreet transport.',
    'documents', 'documents',
    0.10, 1, 50.00, 100, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'documents');

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'medical_kit', 'Medical Supplies',
    'First-aid kits and pharmaceuticals for remote clinics.',
    'medical', 'medical',
    2.50, 2, 120.00, 80, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'medical_kit');

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'electronics', 'Consumer Electronics',
    'Laptops, tablets, and handheld devices.',
    'electronics', 'electronics',
    1.50, 2, 300.00, 90, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'electronics');

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'machine_parts', 'Spare Machine Parts',
    'Industrial replacement components for aircraft and factories.',
    'parts', 'parts',
    5.00, 3, 450.00, 70, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'machine_parts');

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'food_crates', 'Perishable Food Crates',
    'Temperature-sensitive produce with short shelf life.',
    'food', 'food',
    10.00, 4, 200.00, 60, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'food_crates');

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'luxury_goods', 'Luxury Goods',
    'High-value personal items and designer merchandise.',
    'luxury', 'luxury',
    0.50, 1, 800.00, 40, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'luxury_goods');

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'art_piece', 'Artwork',
    'Paintings and sculptures requiring careful handling.',
    'art', 'art',
    3.00, 3, 1500.00, 20, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'art_piece');

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'textiles', 'Textiles',
    'Fabric rolls and finished garments.',
    'textiles', 'textiles',
    4.00, 3, 180.00, 75, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'textiles');

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'chemicals', 'Industrial Chemicals',
    'Specialty chemical compounds in sealed containers.',
    'chemicals', 'chemicals',
    6.00, 3, 550.00, 50, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'chemicals');

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'machinery', 'Industrial Machinery',
    'Heavy production equipment and tooling.',
    'machinery', 'machinery',
    50.00, 8, 3000.00, 15, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'machinery');

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'furniture', 'Furniture',
    'Chairs, tables, and shelving units.',
    'furniture', 'furniture',
    25.00, 5, 900.00, 45, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'furniture');

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'books', 'Books',
    'Technical manuals and paperbacks.',
    'books', 'media',
    1.00, 1, 40.00, 110, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'books');

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'clothing', 'Apparel',
    'Seasonal clothing and footwear.',
    'clothing', 'apparel',
    2.00, 2, 150.00, 95, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'clothing');

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'metal_scrap', 'Metal Scrap',
    'Recyclable scrap metal in bundled form.',
    'scrap', 'scrap',
    15.00, 4, 80.00, 120, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'metal_scrap');

INSERT INTO `item` (
    `code`, `name`, `description`, `icon`, `category`,
    `weight_kg`, `cargo_size`, `base_price`, `pool_weight`, `active`
)
SELECT
    'fuel_barrels', 'Fuel Barrels',
    'Standard 200-litre fuel barrels for resupply.',
    'fuel', 'fuel',
    20.00, 4, 250.00, 85, 1
WHERE NOT EXISTS (SELECT 1 FROM `item` WHERE `code` = 'fuel_barrels');
