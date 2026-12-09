CREATE TABLE `Expense` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`merchant` text,
	`purchaseDate` text,
	`notes` text,
	`source` text DEFAULT 'manual' NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`currency` text,
	`subtotalMinor` integer,
	`taxMinor` integer,
	`discountMinor` integer,
	`feesMinor` integer,
	`transactionTotalMinor` integer,
	`businessTotalMinor` integer,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `Expense_userId_purchaseDate_idx` ON `Expense` (`userId`,`purchaseDate`);--> statement-breakpoint
CREATE TABLE `ExpenseItem` (
	`id` text PRIMARY KEY NOT NULL,
	`expenseId` text NOT NULL,
	`sortOrder` integer NOT NULL,
	`name` text,
	`quantityMicros` integer,
	`unit` text,
	`unitPriceMicros` integer,
	`lineTotalMinor` integer,
	`isBusiness` integer,
	`createdAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updatedAt` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	FOREIGN KEY (`expenseId`) REFERENCES `Expense`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ExpenseItem_expenseId_sortOrder_idx` ON `ExpenseItem` (`expenseId`,`sortOrder`);