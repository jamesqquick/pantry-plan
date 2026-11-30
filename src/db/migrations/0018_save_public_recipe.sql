ALTER TABLE `Recipe` ADD `savedFromPublicSlug` text;--> statement-breakpoint
CREATE UNIQUE INDEX `Recipe_userId_savedFromPublicSlug_key` ON `Recipe` (`userId`,`savedFromPublicSlug`);