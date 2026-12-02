CREATE TABLE `ExpenseCreateRequest` (
	`userId` text NOT NULL,
	`requestId` text NOT NULL,
	`requestHash` text NOT NULL,
	`expenseId` text NOT NULL,
	PRIMARY KEY(`userId`, `requestId`),
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `Expense` ADD `revision` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `Expense` ADD `sharedAdjustments` text;--> statement-breakpoint
ALTER TABLE `Expense` ADD `reportedTotals` text;--> statement-breakpoint
ALTER TABLE `ExpenseItem` ADD `adjustments` text;--> statement-breakpoint
ALTER TABLE `ExpenseItem` ADD `allocatedTotalMinor` integer;--> statement-breakpoint
ALTER TABLE `ExpenseItem` ADD `reportedLineTotalMinor` integer;--> statement-breakpoint
UPDATE `ExpenseItem` SET `reportedLineTotalMinor` = `lineTotalMinor` WHERE `lineTotalMinor` IS NOT NULL;
