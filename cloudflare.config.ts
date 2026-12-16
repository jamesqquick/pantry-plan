import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { bindings, defineConfig } from "cf/config";
import { productionDatabaseId, requireIsolatedDatabaseId, sharedPreviewDatabaseId } from "./scripts/preview-database.mjs";

export default defineConfig((ctx) => {
	if (ctx.isPreview) {
		const previewAuthUrl = process.env.PREVIEW_AUTH_URL;
		if (!previewAuthUrl) {
			throw new Error("PREVIEW_AUTH_URL must be the stable Worker Preview origin.");
		}
		const databaseId = process.env.PREVIEW_D1_DATABASE_ID;
		const previewDatabaseId = process.env.PREVIEW_D1_REQUIRED === "true" || databaseId !== undefined
			? requireIsolatedDatabaseId(databaseId)
			: undefined;

		return {
			accountId: "4426cbeacb457b1ca1b865d6c36ced0d",
			worker: {
				name: "pantry-plan",
				compatibilityDate: "2026-04-20",
				compatibilityFlags: [
					"nodejs_compat",
					"global_fetch_strictly_public",
					"assets_navigation_has_no_effect",
				],
				entrypoint: "@astrojs/cloudflare/entrypoints/server",
				observability: {
					enabled: true,
					logs: {
						enabled: true,
						invocationLogs: false,
					},
				},
				assets: {
					notFoundHandling: "404-page",
				},
				env: {
					AUTH_URL: bindings.text(previewAuthUrl),
					DB: previewDatabaseId ? bindings.d1({ id: previewDatabaseId }) : bindings.d1({
						name: "pantry-plan-chatgpt-preview",
						id: sharedPreviewDatabaseId,
					}),
					SESSION: bindings.kv({
						id: "6ab671e2da2d452d85eb1d83ce28dcd0",
					}),
					FLAGS: bindings.flagship({
						id: "fd4d7b82-85af-49f7-ba1e-b5f535cc4bff",
						dev: {
							remote: true,
						},
					}),
					RECIPE_PHOTOS: bindings.r2({
						name: "quickpantry-recipe-photos-preview",
					}),
					EXPENSE_RECEIPTS: bindings.r2({
						name: "quickpantry-expense-receipts-preview",
					}),
					AI: bindings.ai({}),
					IMAGES: bindings.images({}),
					AI_RATE_LIMIT: bindings.rateLimit({
						namespace: "2001",
						simple: {
							limit: 5,
							period: 60,
						},
					}),
					PASSWORD_RESET_RATE_LIMIT: bindings.rateLimit({
						namespace: "2002",
						simple: {
							limit: 5,
							period: 60,
						},
					}),
					ASSETS: bindings.assets(),
				},
			},
		};
	}

	const local = ctx.mode === "development";
	const localVarsFile = existsSync(".dev.vars.development") ? ".dev.vars.development" : ".dev.vars";
	const localVars = local && existsSync(localVarsFile)
		? parseEnv(readFileSync(localVarsFile, "utf8"))
		: {};
	const productionSearchInstance = "quickpantry-recipes";
	const searchInstance = local
		? localVars.AI_SEARCH_INSTANCE || "quickpantry-recipes-dev"
		: productionSearchInstance;
	if (local && searchInstance === productionSearchInstance) {
		throw new Error("Local development must use a non-production AI Search instance.");
	}

	return {
		accountId: "4426cbeacb457b1ca1b865d6c36ced0d",
		worker: {
			name: "pantry-plan",
			compatibilityDate: "2026-04-20",
			compatibilityFlags: [
				"nodejs_compat",
				"global_fetch_strictly_public",
				"assets_navigation_has_no_effect",
			],
			entrypoint: "@astrojs/cloudflare/entrypoints/server",
			domains: ["quickpantry.app"],
			workersDev: true,
			previewUrls: true,
			observability: {
				enabled: true,
				logs: {
					enabled: true,
					invocationLogs: false,
				},
			},
			assets: {
				notFoundHandling: "404-page",
			},
			env: {
				AUTH_URL: bindings.text(local ? localVars.AUTH_URL || "http://localhost:4321" : "https://quickpantry.app"),
				AUTH_SECRET: local && bindings.secret(),
				GOOGLE_CLIENT_ID: local && bindings.secret(),
				GOOGLE_CLIENT_SECRET: local && bindings.secret(),
				AI_SEARCH_INSTANCE: bindings.text(searchInstance),
				AI_SEARCH: bindings.aiSearchNamespace({
					namespace: "default",
					dev: {
						remote: true,
					},
				}),
				DB: bindings.d1({
					name: "pantry-plan",
					id: productionDatabaseId,
				}),
				SESSION: bindings.kv({
					id: "6705a745ec3347798a39f72a5b8bcc78",
				}),
				FLAGS: bindings.flagship({
					id: "fd4d7b82-85af-49f7-ba1e-b5f535cc4bff",
					dev: {
						remote: true,
					},
				}),
				RECIPE_PHOTOS: bindings.r2({
					name: "quickpantry-recipe-photos",
				}),
				EXPENSE_RECEIPTS: bindings.r2({
					name: "quickpantry-expense-receipts",
				}),
				EMAIL: bindings.sendEmail({
					allowedSenderAddresses: [
						"noreply@quickpantry.app",
					],
					dev: {
						remote: true,
					},
				}),
				AI: bindings.ai({}),
				AI_RATE_LIMIT: bindings.rateLimit({
					namespace: "1001",
					simple: {
						limit: 5,
						period: 60,
					},
				}),
				PASSWORD_RESET_RATE_LIMIT: bindings.rateLimit({
					namespace: "1002",
					simple: {
						limit: 5,
						period: 60,
					},
				}),
				ASSETS: bindings.assets(),
			},
		},
	};
});
