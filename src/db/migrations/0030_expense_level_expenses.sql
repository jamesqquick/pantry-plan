ALTER TABLE `Expense` ADD `categoryId` text REFERENCES `ExpenseCategory`(`id`);--> statement-breakpoint
ALTER TABLE `Expense` ADD `totalMinor` integer;--> statement-breakpoint
UPDATE `Expense`
SET `categoryId` = (
      SELECT `categoryId` FROM `ExpenseItem`
      WHERE `ExpenseItem`.`expenseId` = `Expense`.`id`
      ORDER BY `sortOrder`, `id`
      LIMIT 1
    ),
    `totalMinor` = COALESCE(`businessTotalMinor`, `transactionTotalMinor`);--> statement-breakpoint
DROP TRIGGER IF EXISTS `ExpenseItem_validate_category_insert`;--> statement-breakpoint
DROP TRIGGER IF EXISTS `ExpenseItem_validate_category_update`;--> statement-breakpoint
DROP TABLE `ExpenseItem`;--> statement-breakpoint
ALTER TABLE `Expense` DROP COLUMN `source`;--> statement-breakpoint
ALTER TABLE `Expense` DROP COLUMN `subtotalMinor`;--> statement-breakpoint
ALTER TABLE `Expense` DROP COLUMN `taxMinor`;--> statement-breakpoint
ALTER TABLE `Expense` DROP COLUMN `discountMinor`;--> statement-breakpoint
ALTER TABLE `Expense` DROP COLUMN `feesMinor`;--> statement-breakpoint
ALTER TABLE `Expense` DROP COLUMN `transactionTotalMinor`;--> statement-breakpoint
ALTER TABLE `Expense` DROP COLUMN `businessTotalMinor`;--> statement-breakpoint
ALTER TABLE `Expense` DROP COLUMN `sharedAdjustments`;--> statement-breakpoint
ALTER TABLE `Expense` DROP COLUMN `reportedTotals`;--> statement-breakpoint
CREATE INDEX `Expense_categoryId_idx` ON `Expense` (`categoryId`);--> statement-breakpoint
CREATE TRIGGER `Expense_validate_category_insert`
BEFORE INSERT ON `Expense`
WHEN NEW.`categoryId` IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM `ExpenseCategory` AS category
  WHERE category.id = NEW.categoryId
    AND category.archivedAt IS NULL
    AND (category.userId IS NULL OR category.userId = NEW.userId)
)
BEGIN
  SELECT RAISE(ABORT, 'Expense category is unavailable');
END;--> statement-breakpoint
CREATE TRIGGER `Expense_validate_category_update`
BEFORE UPDATE OF `categoryId`, `userId` ON `Expense`
WHEN NEW.`categoryId` IS NOT NULL
  AND (NEW.`categoryId` IS NOT OLD.`categoryId` OR NEW.`userId` IS NOT OLD.`userId`)
  AND NOT EXISTS (
    SELECT 1 FROM `ExpenseCategory` AS category
    WHERE category.id = NEW.categoryId
      AND category.archivedAt IS NULL
      AND (category.userId IS NULL OR category.userId = NEW.userId)
  )
BEGIN
  SELECT RAISE(ABORT, 'Expense category is unavailable');
END;
