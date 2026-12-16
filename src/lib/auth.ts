import { betterAuth, type BetterAuthOptions } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { createDb, type Db } from "@/db";
import * as schema from "@/db/schema";
import { sendPasswordResetEmail } from "@/lib/email";
import { createOAuthPlugins } from "@/lib/oauth";
import { hashPassword, verifyPassword } from "./password";

export { hashPassword, verifyPassword } from "./password";

const PASSWORD_RESET_TOKEN_TTL = 60 * 60;

/**
 * Build the shared Better Auth options. The same options are passed to
 * every factory invocation; only the database binding changes per-request.
 */
type WaitUntil = (promise: Promise<unknown>) => void;
type AuthEnv = Pick<Cloudflare.Env, "DB" | "AUTH_URL" | "AUTH_SECRET" | "EMAIL" | "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET">;

function buildOptions(db: Db, env: AuthEnv, waitUntil?: WaitUntil) {
  // Trust the configured base URL plus the local dev port.
  // Production must set AUTH_URL to the deployed origin
  // (e.g. https://quickpantry.app).
  const trustedOrigins = [
    env.AUTH_URL,
    "http://localhost:4321",
    "http://127.0.0.1:4321",
  ].filter(Boolean);

  return {
    baseURL: env.AUTH_URL,
    secret: env.AUTH_SECRET,
    trustedOrigins,
    database: drizzleAdapter(db, {
      provider: "sqlite",
      schema,
    }),
    plugins: [...createOAuthPlugins(env.AUTH_URL, db)],
    // The provider's raw consent deletion does not revoke issued tokens. Profile uses an atomic disconnect instead.
    disabledPaths: ["/oauth2/delete-consent", "/oauth2/update-consent"],
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      autoSignIn: true,
      resetPasswordTokenExpiresIn: PASSWORD_RESET_TOKEN_TTL,
      revokeSessionsOnPasswordReset: true,
      password: { hash: hashPassword, verify: verifyPassword },
      sendResetPassword: async ({ user, url }) => {
        if (!env.EMAIL) return;
        const send = sendPasswordResetEmail(env.EMAIL, user.email, url).catch((error) => {
          console.error("Password reset email failed", error);
        });

        if (waitUntil) {
          waitUntil(send);
        } else {
          void send;
        }

        return;
      },
    },
    socialProviders: {
      google: {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
      },
    },
    account: {
      accountLinking: {
        trustedProviders: ["google"],
        disableImplicitLinking: true,
        allowDifferentEmails: false,
      },
    },
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "USER",
          // role is app-managed; don't let clients set it on signup
          input: false,
        },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30, // 30 days (seconds)
      updateAge: 60 * 60 * 24, // refresh session rolling window after 1 day
    },
  } satisfies BetterAuthOptions;
}

export function createAuth(env: AuthEnv, waitUntil?: WaitUntil) {
  const db = createDb(env.DB);
  return betterAuth(buildOptions(db, env, waitUntil));
}

export type Auth = ReturnType<typeof createAuth>;
