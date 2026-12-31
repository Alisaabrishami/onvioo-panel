"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { requireAdmin, requireTeam } from "@/lib/auth/dal";
import { isUuid } from "@/lib/data";
import { jalaliToIsoDate } from "@/lib/format";
import { DEFAULT_VAULT_CHECKLIST } from "@/lib/instagram-workflow";
import { canEncrypt, open, seal } from "@/lib/secret-box";

export type VaultSecrets = {
  recoveryEmail: string;
  recoveryPhone: string;
  twoFactorNote: string;
  backupCodes: string;
  passwordNote: string;
  accessList: string;
};

const EMPTY_SECRETS: VaultSecrets = {
  recoveryEmail: "",
  recoveryPhone: "",
  twoFactorNote: "",
  backupCodes: "",
  passwordNote: "",
  accessList: "",
};

export async function revealVaultSecrets(
  clientId: string,
): Promise<{ ok: true; secrets: VaultSecrets } | { ok: false; error: string }> {
  const admin = await requireAdmin();
  if (!isUuid(clientId)) return { ok: false, error: "مشتری پیدا نشد" };
  if (!canEncrypt()) return { ok: false, error: "کلید رمزنگاری (TOKEN_SECRET) روی سرور تنظیم نشده است" };

  const [row] = await db.select().from(schema.clientVaults).where(eq(schema.clientVaults.clientId, clientId));
  await audit(admin.id, "view_vault", "client", clientId);
  if (!row?.sealed) return { ok: true, secrets: EMPTY_SECRETS };
  try {
    const parsed = JSON.parse(open(row.sealed)) as Partial<VaultSecrets>;
    return { ok: true, secrets: { ...EMPTY_SECRETS, ...parsed } };
  } catch {
    return { ok: false, error: "بازگشایی اطلاعات ناموفق بود (کلید TOKEN_SECRET ممکن است تغییر کرده باشد)" };
  }
}

export async function saveVaultSecrets(
  clientId: string,
  formData: FormData,
): Promise<{ ok: boolean; message: string }> {
  const admin = await requireAdmin();
  if (!isUuid(clientId)) return { ok: false, message: "مشتری پیدا نشد" };
  if (!canEncrypt()) return { ok: false, message: "برای ذخیره امن اطلاعات، کلید TOKEN_SECRET باید روی سرور تنظیم باشد" };

  const secrets: VaultSecrets = {
    recoveryEmail: String(formData.get("recoveryEmail") ?? "").trim(),
    recoveryPhone: String(formData.get("recoveryPhone") ?? "").trim(),
    twoFactorNote: String(formData.get("twoFactorNote") ?? "").trim(),
    backupCodes: String(formData.get("backupCodes") ?? "").trim(),
    passwordNote: String(formData.get("passwordNote") ?? "").trim(),
    accessList: String(formData.get("accessList") ?? "").trim(),
  };

  const pwdDateRaw = String(formData.get("passwordUpdatedOn") ?? "").trim();
  const passwordUpdatedOn = pwdDateRaw ? jalaliToIsoDate(pwdDateRaw) : null;
  if (pwdDateRaw && !passwordUpdatedOn) {
    return { ok: false, message: "تاریخ آخرین تغییر رمز نامعتبر است (مثلاً ۱۴۰۵/۰۷/۱۵)" };
  }

  const sealed = seal(JSON.stringify(secrets));
  await db
    .insert(schema.clientVaults)
    .values({
      clientId,
      sealed,
      checklist: DEFAULT_VAULT_CHECKLIST,
      passwordUpdatedOn,
      updatedBy: admin.id,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: schema.clientVaults.clientId,
      set: {
        sealed,
        ...(passwordUpdatedOn !== null || !pwdDateRaw ? { passwordUpdatedOn } : {}),
        updatedBy: admin.id,
        updatedAt: new Date(),
      },
    });
  await audit(admin.id, "update_vault", "client", clientId);
  revalidatePath(`/clients/${clientId}/vault`);
  return { ok: true, message: "اطلاعات با رمزنگاری امن ذخیره شد ✓" };
}

export async function toggleVaultCheck(clientId: string, index: number): Promise<void> {
  const user = await requireTeam();
  if (!isUuid(clientId)) return;
  const [row] = await db.select().from(schema.clientVaults).where(eq(schema.clientVaults.clientId, clientId));
  const current = row?.checklist ?? DEFAULT_VAULT_CHECKLIST;
  const lines = current.split("\n");
  const line = lines[index];
  if (line === undefined) return;
  lines[index] = line.startsWith("x ") ? line.slice(2) : `x ${line}`;
  const checklist = lines.join("\n");
  await db
    .insert(schema.clientVaults)
    .values({ clientId, checklist, updatedBy: user.id, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: schema.clientVaults.clientId,
      set: { checklist, updatedBy: user.id, updatedAt: new Date() },
    });
  revalidatePath(`/clients/${clientId}/vault`);
}
