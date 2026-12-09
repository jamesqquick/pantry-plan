-- Deploy the Worker that reads Customer directly before applying this migration.
-- Older Workers still reference these columns and cannot be rolled back to without restoring the schema.
-- Stop before dropping data if an order with legacy details has no owned profile.
CREATE TABLE `OrderCustomerMigrationGuard` (
  `blocked` integer CONSTRAINT `link_legacy_orders_to_customer_profiles_first` CHECK (`blocked` = 0)
);--> statement-breakpoint
INSERT INTO `OrderCustomerMigrationGuard` (`blocked`)
SELECT 1 FROM `Order` AS o
WHERE (trim(coalesce(o.customerName, '')) <> '' OR trim(coalesce(o.customerContact, '')) <> ''
  OR trim(coalesce(o.customerPhone, '')) <> '' OR trim(coalesce(o.customerEmail, '')) <> '')
  AND NOT EXISTS (SELECT 1 FROM `Customer` AS c WHERE c.id = o.customerId AND c.userId = o.userId)
LIMIT 1;--> statement-breakpoint
DROP TABLE `OrderCustomerMigrationGuard`;--> statement-breakpoint
ALTER TABLE `Order` DROP COLUMN `customerName`;--> statement-breakpoint
ALTER TABLE `Order` DROP COLUMN `customerContact`;--> statement-breakpoint
ALTER TABLE `Order` DROP COLUMN `customerPhone`;--> statement-breakpoint
ALTER TABLE `Order` DROP COLUMN `customerEmail`;
