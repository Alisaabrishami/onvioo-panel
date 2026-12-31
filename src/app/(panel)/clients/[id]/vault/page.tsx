import { and, desc, eq, inArray } from "drizzle-orm";
import { ArrowRight, ShieldAlert, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, PageHeader } from "@/components/ui";
import { db, schema } from "@/db";
import { requireTeam } from "@/lib/auth/dal";
import { isUuid } from "@/lib/data";
import { formatJalaliDateTime, isoDateToJalali, toPersianDigits } from "@/lib/format";
import { DEFAULT_VAULT_CHECKLIST, passwordNeedsRotation, vaultChecklistStats } from "@/lib/instagram-workflow";
import { canEncrypt } from "@/lib/secret-box";
import { VaultChecklist, VaultSecretsPanel } from "./vault-client";

export const metadata: Metadata = { title: "امنیت و دسترسی پیج" };

export default async function ClientVaultPage(props: PageProps<"/clients/[id]/vault">) {
  const user = await requireTeam();
  const { id } = await props.params;
  if (!isUuid(id)) notFound();

  const [client] = await db.select().from(schema.clients).where(eq(schema.clients.id, id));
  if (!client) notFound();

  const [[vault], logs] = await Promise.all([
    db.select().from(schema.clientVaults).where(eq(schema.clientVaults.clientId, id)),
    db
      .select({
        id: schema.auditLog.id,
        action: schema.auditLog.action,
        createdAt: schema.auditLog.createdAt,
        userName: schema.users.name,
      })
      .from(schema.auditLog)
      .leftJoin(schema.users, eq(schema.users.id, schema.auditLog.userId))
      .where(
        and(
          eq(schema.auditLog.entity, "client"),
          eq(schema.auditLog.entityId, id),
          inArray(schema.auditLog.action, ["view_vault", "update_vault"]),
        ),
      )
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(8),
  ]);

  const checklist = vault?.checklist ?? DEFAULT_VAULT_CHECKLIST;
  const stats = vaultChecklistStats(checklist);
  const needsRotation = passwordNeedsRotation(vault?.passwordUpdatedOn ?? null);
  const passwordUpdatedJalali = vault?.passwordUpdatedOn ? isoDateToJalali(vault.passwordUpdatedOn) : "";

  return (
    <>
      <PageHeader
        title={`امنیت پیج اینستاگرام · ${client.name}`}
        description={client.instagram ? `@${client.instagram}` : "چک‌لیست امنیت و خزانه رمزنگاری‌شده"}
        actions={
          <Link href={`/clients/${id}`} className="inline-flex items-center gap-1 rounded-full border border-border px-3.5 py-1.5 text-sm hover:bg-muted">
            <ArrowRight className="size-4" />
            صفحه مشتری
          </Link>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          {user.role === "admin" ? (
            <VaultSecretsPanel
              clientId={id}
              hasData={Boolean(vault?.sealed)}
              canEncrypt={canEncrypt()}
              passwordUpdatedJalali={passwordUpdatedJalali}
            />
          ) : (
            <Card className="text-sm text-muted-foreground">
              اطلاعات محرمانه خزانه فقط برای مدیر نمایش داده می‌شود؛ چک‌لیست امنیت پیج در کنار قابل بررسی است.
            </Card>
          )}

          {user.role === "admin" && logs.length > 0 && (
            <Card>
              <h2 className="mb-3 font-semibold">تاریخچه مشاهده و تغییر خزانه</h2>
              <ul className="divide-y divide-border text-xs">
                {logs.map((l) => (
                  <li key={l.id} className="flex items-center justify-between gap-2 py-2">
                    <span>
                      <span className="font-medium">{l.userName ?? "مدیر"}</span>
                      {" · "}
                      {l.action === "view_vault" ? "مشاهده اطلاعات محرمانه" : "به‌روزرسانی اطلاعات خزانه"}
                    </span>
                    <span className="text-muted-foreground">{formatJalaliDateTime(l.createdAt)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="flex items-center gap-1.5 font-semibold">
                <ShieldCheck className="size-4 text-success" />
                چک‌لیست امنیت پیج
              </h2>
              <Badge tone={stats.done === stats.total ? "success" : "warning"}>
                {toPersianDigits(stats.done)} از {toPersianDigits(stats.total)}
              </Badge>
            </div>
            <VaultChecklist clientId={id} text={checklist} />
          </Card>

          <Card className={needsRotation ? "border-warning/50 bg-warning/5" : undefined}>
            <div className="flex items-start gap-2.5 text-sm">
              {needsRotation ? (
                <ShieldAlert className="mt-0.5 size-5 shrink-0 text-warning" />
              ) : (
                <ShieldCheck className="mt-0.5 size-5 shrink-0 text-success" />
              )}
              <div>
                <p className="font-semibold">وضعیت تغییر دوره‌ای رمز</p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  {vault?.passwordUpdatedOn
                    ? `آخرین تغییر رمز: ${passwordUpdatedJalali}${needsRotation ? " — بیش از ۹۰ روز گذشته؛ پیشنهاد می‌شود رمز پیج عوض شود." : " — در وضعیت امن است ✓"}`
                    : "تاریخ آخرین تغییر رمز هنوز ثبت نشده است."}
                </p>
              </div>
            </div>
          </Card>
        </div>
      </div>
    </>
  );
}
