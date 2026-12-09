CREATE TABLE `McpOrderRequest` (
	`userId` text NOT NULL,
	`requestId` text NOT NULL,
	`requestHash` text NOT NULL,
	`orderId` text NOT NULL,
	PRIMARY KEY(`userId`, `requestId`),
	FOREIGN KEY (`userId`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `Order_userId_createdAt_id_idx` ON `Order` (`userId`,`createdAt`,`id`);--> statement-breakpoint
-- Let the running Worker define the client's scopes, including during rollback.
UPDATE `oauthClient`
SET `scopes` = NULL
WHERE `clientId` = 'quick-pantry-chatgpt';
--> statement-breakpoint
-- Existing grants and tokens still need consent for the new resource scopes.
UPDATE `oauthResource`
SET `allowedScopes` = (
  SELECT json_group_array(value) FROM (
    SELECT value FROM json_each(`oauthResource`.`allowedScopes`)
    UNION SELECT 'orders:read'
    UNION SELECT 'orders:write'
  )
)
WHERE `allowedScopes` IS NOT NULL AND `identifier` LIKE '%/mcp' AND `identifier` IN (
  SELECT `resourceId` FROM `oauthClientResource` WHERE `clientId` = 'quick-pantry-chatgpt'
);
