import { env } from "cloudflare:workers";
import { getBooleanFlag } from "@/lib/feature-flags";

async function evaluateExpenseAccess(user: App.Locals["user"]): Promise<boolean> {
  if (!user?.emailVerified) return false;
  const email = user.email.trim().toLowerCase();
  if (!email) return false;

  try {
    return await getBooleanFlag(env.FLAGS, "expense-tracking", false, { email });
  } catch {
    return false;
  }
}

export function hasExpenseAccess(locals: App.Locals): Promise<boolean> {
  return (locals.expenseAccess ??= evaluateExpenseAccess(locals.user));
}
