import "server-only";
import { and, count, eq, gt } from "drizzle-orm";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";

const MAX_PASSWORD_FAILURES = 10;
const FAILURE_WINDOW_MS = 15 * 60_000;

export const TOO_MANY_PASSWORD_ATTEMPTS_MESSAGE = "تلاش‌های ناموفق زیاد بود؛ ۱۵ دقیقه بعد دوباره امتحان کنید";

// Shared by web login and mobile API login so neither surface allows password brute-forcing
export async function tooManyPasswordFailures(phone: string): Promise<boolean> {
  const [row] = await db
    .select({ value: count() })
    .from(schema.auditLog)
    .where(
      and(
        eq(schema.auditLog.action, "login_failed"),
        eq(schema.auditLog.entityId, phone),
        gt(schema.auditLog.createdAt, new Date(Date.now() - FAILURE_WINDOW_MS)),
      ),
    );
  return row.value >= MAX_PASSWORD_FAILURES;
}

export async function recordPasswordFailure(userId: string | null, phone: string, via: "web" | "api"): Promise<void> {
  await audit(userId, "login_failed", "phone", phone, { via });
}
