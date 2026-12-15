ALTER TABLE `Recipe` ADD `titleSearchKey` text;--> statement-breakpoint
CREATE INDEX `Recipe_userId_updatedAt_id_idx` ON `Recipe` (`userId`,`updatedAt`,`id`);--> statement-breakpoint
CREATE INDEX `Recipe_missingTitleSearchKey_idx` ON `Recipe` (`userId`,`id`) WHERE "Recipe"."titleSearchKey" is null;