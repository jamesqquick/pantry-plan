CREATE TABLE `ExpenseReceipt` (
	`expenseId` text PRIMARY KEY NOT NULL,
	`storageKey` text NOT NULL,
	`contentType` text NOT NULL,
	`size` integer NOT NULL,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`expenseId`) REFERENCES `Expense`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `ExpenseReceipt_storageKey_unique` ON `ExpenseReceipt` (`storageKey`);--> statement-breakpoint
CREATE TABLE `ExpenseReceiptCleanup` (
	`storageKey` text PRIMARY KEY NOT NULL,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `ExpenseReceiptSweep` (
	`id` text PRIMARY KEY NOT NULL,
	`cursor` text
);
--> statement-breakpoint
INSERT INTO `ExpenseReceiptSweep` (`id`, `cursor`) VALUES ('expense-receipts', NULL);
--> statement-breakpoint
CREATE TRIGGER `ExpenseReceipt_enqueue_cleanup_delete`
AFTER DELETE ON `ExpenseReceipt`
BEGIN
  INSERT OR IGNORE INTO `ExpenseReceiptCleanup` (`storageKey`) VALUES (OLD.`storageKey`);
END;
--> statement-breakpoint
CREATE TRIGGER `ExpenseReceipt_enqueue_cleanup_update`
AFTER UPDATE OF `storageKey` ON `ExpenseReceipt`
WHEN OLD.`storageKey` <> NEW.`storageKey`
BEGIN
  INSERT OR IGNORE INTO `ExpenseReceiptCleanup` (`storageKey`) VALUES (OLD.`storageKey`);
END;
