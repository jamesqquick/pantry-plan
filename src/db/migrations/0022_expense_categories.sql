CREATE TABLE `ExpenseCategory` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text,
	`name` text NOT NULL,
	`normalizedName` text NOT NULL,
	`archivedAt` integer,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ExpenseCategory_userId_normalizedName_key` ON `ExpenseCategory` (`userId`,`normalizedName`);--> statement-breakpoint
CREATE UNIQUE INDEX `ExpenseCategory_default_normalizedName_key` ON `ExpenseCategory` (`normalizedName`) WHERE "ExpenseCategory"."userId" is null;--> statement-breakpoint
ALTER TABLE `ExpenseItem` ADD `categoryId` text REFERENCES ExpenseCategory(id);--> statement-breakpoint
CREATE INDEX `ExpenseItem_categoryId_idx` ON `ExpenseItem` (`categoryId`);
--> statement-breakpoint
INSERT INTO `ExpenseCategory` (`id`, `name`, `normalizedName`) VALUES
  ('default-ingredients', 'Ingredients', 'ingredients'),
  ('default-packaging', 'Packaging', 'packaging'),
  ('default-equipment', 'Equipment', 'equipment'),
  ('default-supplies', 'Supplies', 'supplies'),
  ('default-shipping-and-delivery', 'Shipping and delivery', 'shipping and delivery'),
  ('default-marketing', 'Marketing', 'marketing'),
  ('default-software-and-subscriptions', 'Software and subscriptions', 'software and subscriptions'),
  ('default-licenses-and-permits', 'Licenses and permits', 'licenses and permits'),
  ('default-utilities', 'Utilities', 'utilities'),
  ('default-other', 'Other', 'other')
ON CONFLICT (`id`) DO NOTHING;
--> statement-breakpoint
-- Recreate both assignment triggers if a later migration rebuilds ExpenseItem.
CREATE TRIGGER `ExpenseItem_validate_category_insert`
BEFORE INSERT ON `ExpenseItem`
WHEN NEW.categoryId IS NOT NULL AND NOT EXISTS (
  SELECT 1 FROM `ExpenseCategory` AS category
  JOIN `Expense` AS expense ON expense.id = NEW.expenseId
  WHERE category.id = NEW.categoryId
    AND category.archivedAt IS NULL
    AND (category.userId IS NULL OR category.userId = expense.userId)
)
BEGIN
  SELECT RAISE(ABORT, 'Expense category is unavailable');
END;
--> statement-breakpoint
CREATE TRIGGER `ExpenseItem_validate_category_update`
BEFORE UPDATE OF categoryId, expenseId ON `ExpenseItem`
WHEN NEW.categoryId IS NOT NULL
  AND (NEW.categoryId IS NOT OLD.categoryId OR NEW.expenseId IS NOT OLD.expenseId)
  AND NOT EXISTS (
    SELECT 1 FROM `ExpenseCategory` AS category
    JOIN `Expense` AS expense ON expense.id = NEW.expenseId
    WHERE category.id = NEW.categoryId
      AND category.archivedAt IS NULL
      AND (category.userId IS NULL OR category.userId = expense.userId)
  )
BEGIN
  SELECT RAISE(ABORT, 'Expense category is unavailable');
END;
