CREATE TABLE `Customer` (
	`id` text PRIMARY KEY NOT NULL,
	`userId` text NOT NULL,
	`name` text NOT NULL,
	`searchName` text NOT NULL,
	`phone` text,
	`phoneDigits` text,
	`email` text,
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `Customer_userId_searchName_id_idx` ON `Customer` (`userId`,`searchName`,`id`);--> statement-breakpoint
ALTER TABLE `Order` ADD `customerId` text REFERENCES `Customer`(`id`) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE `Order` ADD `customerPhone` text;--> statement-breakpoint
ALTER TABLE `Order` ADD `customerEmail` text;--> statement-breakpoint
CREATE INDEX `Order_customerId_idx` ON `Order` (`customerId`);
--> statement-breakpoint
-- Better Auth only inserts configured resources. Update existing Quick Pantry MCP resources without changing grants or tokens.
UPDATE `oauthResource`
SET `allowedScopes` = (
  SELECT json_group_array(value) FROM (
    SELECT value FROM json_each(`oauthResource`.`allowedScopes`)
    UNION SELECT 'customers:read'
    UNION SELECT 'customers:write'
  )
)
WHERE `allowedScopes` IS NOT NULL AND `identifier` LIKE '%/mcp' AND `identifier` IN (
  SELECT `resourceId` FROM `oauthClientResource` WHERE `clientId` = 'quick-pantry-chatgpt'
);
