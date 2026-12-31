import { and, asc, count, eq, gte } from "drizzle-orm";
import { ShieldCheck, ShoppingBag } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProgressBar } from "@/components/progress-bar";
import { Badge, Card, PageHeader } from "@/components/ui";
import { UploadLinkCard } from "@/components/upload-link-card";
import { db, schema } from "@/db";
import { requireTeam } from "@/lib/auth/dal";
import { formatJalaliDate, startOfJalaliMonth, toPersianDigits } from "@/lib/format";
import { computeQuotaProgress } from "@/lib/instagram-workflow";
import { storageConfigured } from "@/lib/storage";
import { FileList } from "../../files/file-list";
import { Uploader } from "../../files/uploader";
import { createClientUploadLink, disableClientUploadLink, removePortalUser, updateClient } from "../actions";
import { ClientForm } from "../client-form";
import { CLIENT_STATUS_LABELS, CLIENT_STATUS_TONES } from "../labels";
import { PortalUserForm } from "./portal-user-form";

export const metadata: Metadata = { title: "مشتری" };

export default async function ClientPage(props: PageProps<"/clients/[id]">) {
  const user = await requireTeam();
  const { id } = await props.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const [client] = await db.select().from(schema.clients).where(eq(schema.clients.id, id));
  if (!client) notFound();

  const monthStart = startOfJalaliMonth();
  const [portalUsers, monthContents, [monthShoots], [storyReqCount]] = await Promise.all([
    db
      .select({ id: schema.users.id, name: schema.users.name, phone: schema.users.phone })
      .from(schema.users)
      .where(and(eq(schema.users.clientId, id), eq(schema.users.role, "client")))
      .orderBy(asc(schema.users.createdAt)),
    db
      .select({ type: schema.contents.type, stage: schema.contents.stage })
      .from(schema.contents)
      .where(and(eq(schema.contents.clientId, id), gte(schema.contents.createdAt, monthStart))),
    db
      .select({ n: count() })
      .from(schema.shoots)
      .where(and(eq(schema.shoots.clientId, id), gte(schema.shoots.startsAt, monthStart))),
    db
      .select({ n: count() })
      .from(schema.clientProducts)
      .where(and(eq(schema.clientProducts.clientId, id), eq(schema.clientProducts.active, true), eq(schema.clientProducts.storyRequested, true))),
  ]);

  const quota = computeQuotaProgress(
    { reels: client.monthlyReels, stories: client.monthlyStories, shoots: client.monthlyShoots },
    {
      reelsPublished: monthContents.filter((c) => c.type === "reel" && c.stage === "published").length,
      reelsInProgress: monthContents.filter((c) => c.type === "reel" && c.stage !== "published").length,
      storiesPublished: monthContents.filter((c) => c.type === "story" && c.stage === "published").length,
      storiesInProgress: monthContents.filter((c) => c.type === "story" && c.stage !== "published").length,
      shootsCount: monthShoots?.n ?? 0,
    },
  );

  const isAdmin = user.role === "admin";

  return (
    <>
      <PageHeader
        title={client.name}
        description={`ثبت‌شده در ${formatJalaliDate(client.createdAt)}`}
        actions={<Badge tone={CLIENT_STATUS_TONES[client.status]}>{CLIENT_STATUS_LABELS[client.status]}</Badge>}
      />
      <div className="mb-6 flex flex-wrap gap-2 text-sm">
        <Link href={`/content?client=${client.id}`} className="rounded-full border border-border px-3.5 py-1.5 hover:bg-muted">محتواها</Link>
        <Link href={`/clients/${client.id}/products`} className="inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3.5 py-1.5 font-medium text-primary hover:bg-primary/15">
          <ShoppingBag className="size-3.5" />
          محصولات و صف استوری
          {(storyReqCount?.n ?? 0) > 0 && (
            <span className="rounded-full bg-coral px-1.5 text-[11px] font-bold text-ink">{toPersianDigits(storyReqCount.n)}</span>
          )}
        </Link>
        <Link href={`/clients/${client.id}/vault`} className="inline-flex items-center gap-1.5 rounded-full border border-border px-3.5 py-1.5 hover:bg-muted">
          <ShieldCheck className="size-3.5 text-success" />
          امنیت و دسترسی پیج
        </Link>
        <Link href={`/calendar?client=${client.id}`} className="rounded-full border border-border px-3.5 py-1.5 hover:bg-muted">تقویم</Link>
        <Link href={`/projects/new?client=${client.id}`} className="rounded-full border border-border px-3.5 py-1.5 hover:bg-muted">+ پروژه سایت</Link>
        {isAdmin && (
          <Link href={`/contracts/new?client=${client.id}`} className="rounded-full border border-border px-3.5 py-1.5 hover:bg-muted">+ قرارداد</Link>
        )}
      </div>

      {quota.hasTargets && (
        <Card className="mb-6">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold">سهمیه ماه جاری پکیج اینستاگرام</h2>
            <Link href={`/content/new?client=${client.id}`} className="text-xs text-primary hover:underline">+ افزودن محتوا</Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            {quota.reels.target > 0 && (
              <div className="space-y-1.5 rounded-2xl bg-muted/50 p-3">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold">ریلز</span>
                  <span>
                    {toPersianDigits(quota.reels.done)} منتشر · {toPersianDigits(quota.reels.inProgress)} در جریان · از {toPersianDigits(quota.reels.target)}
                  </span>
                </div>
                <ProgressBar value={quota.reels.percent} />
                <p className="text-[11px] text-muted-foreground">
                  {quota.reels.remaining > 0 ? `${toPersianDigits(quota.reels.remaining)} ریلز دیگر مانده` : "سهمیه این ماه تکمیل است ✓"}
                </p>
              </div>
            )}
            {quota.stories.target > 0 && (
              <div className="space-y-1.5 rounded-2xl bg-muted/50 p-3">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold">استوری</span>
                  <span>
                    {toPersianDigits(quota.stories.done)} منتشر · {toPersianDigits(quota.stories.inProgress)} در جریان · از {toPersianDigits(quota.stories.target)}
                  </span>
                </div>
                <ProgressBar value={quota.stories.percent} />
                <p className="text-[11px] text-muted-foreground">
                  {quota.stories.remaining > 0 ? `${toPersianDigits(quota.stories.remaining)} استوری دیگر مانده` : "سهمیه این ماه تکمیل است ✓"}
                </p>
              </div>
            )}
            {quota.shoots.target > 0 && (
              <div className="space-y-1.5 rounded-2xl bg-muted/50 p-3">
                <div className="flex justify-between text-xs">
                  <span className="font-semibold">جلسه ضبط</span>
                  <span>
                    {toPersianDigits(quota.shoots.done)} از {toPersianDigits(quota.shoots.target)}
                  </span>
                </div>
                <ProgressBar value={quota.shoots.percent} />
                <p className="text-[11px] text-muted-foreground">
                  {quota.shoots.remaining > 0 ? `${toPersianDigits(quota.shoots.remaining)} جلسه ضبط دیگر مانده` : "جلسات این ماه برنامه‌ریزی شد ✓"}
                </p>
              </div>
            )}
          </div>
        </Card>
      )}

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          {isAdmin ? (
            <Card>
              <h2 className="mb-4 font-semibold">اطلاعات مشتری</h2>
              <ClientForm action={updateClient.bind(null, client.id)} initial={client} submitLabel="ذخیره تغییرات" />
            </Card>
          ) : (
            <Card className="space-y-2 text-sm">
              <h2 className="mb-2 font-semibold">اطلاعات مشتری</h2>
              {client.brand && <p>برند: {client.brand}</p>}
              {client.instagram && <p>اینستاگرام: <span className="ltr">@{client.instagram}</span></p>}
              {client.phone && <p>تلفن: <span className="ltr">{client.phone}</span></p>}
              {client.notes && <p className="whitespace-pre-line text-muted-foreground">{client.notes}</p>}
            </Card>
          )}
          <Card>
            <h2 className="mb-1 font-semibold">فایل‌های این مشتری</h2>
            <FileList clientId={client.id} />
          </Card>
        </div>
        <div className="space-y-6">
          {storageConfigured() && (
            <Card className="space-y-4">
              <h2 className="font-semibold">آپلود برای {client.name}</h2>
              <Uploader fixedClientId={client.id} />
              <UploadLinkCard
                initialToken={client.uploadToken}
                description="این لینک را برای فیلم‌بردارها، عکاس‌ها یا کارفرما بفرستید تا مستقیم در پوشه همین پروژه آپلود کنند"
                onCreate={createClientUploadLink.bind(null, client.id)}
                onDisable={disableClientUploadLink.bind(null, client.id)}
              />
            </Card>
          )}
          <Card>
            <h2 className="mb-1 font-semibold">دسترسی پرتال مشتری</h2>
            <p className="mb-4 text-xs text-muted-foreground">
              این افراد با کد پیامکی وارد پرتال مشتری می‌شوند.
            </p>
            {portalUsers.length > 0 && (
              <ul className="mb-4 divide-y divide-border text-sm">
                {portalUsers.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-2 py-2">
                    <div>
                      <p className="font-medium">{p.name}</p>
                      <p className="ltr text-xs text-muted-foreground">{p.phone}</p>
                    </div>
                    {isAdmin && (
                      <form action={removePortalUser.bind(null, client.id, p.id)}>
                        <button type="submit" className="text-xs text-danger hover:underline">
                          حذف دسترسی
                        </button>
                      </form>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {isAdmin && <PortalUserForm clientId={client.id} />}
          </Card>
        </div>
      </div>
    </>
  );
}
