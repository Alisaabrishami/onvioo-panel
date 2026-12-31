import { and, count, desc, eq, gte, inArray, ne, or, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { Plus } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, PageHeader } from "@/components/ui";
import { db, schema } from "@/db";
import { requireTeam } from "@/lib/auth/dal";
import { isOverdue } from "@/lib/content";
import { clientOptions, isUuid, teamOptions } from "@/lib/data";
import { toPersianDigits } from "@/lib/format";
import { getSetting } from "@/lib/settings";
import { saveReviewSettings } from "./actions";
import { Board } from "./board";
import { QuickContentUploadButton } from "../dashboard/quick-content-upload";

export const metadata: Metadata = { title: "محتوا" };

export default async function ContentPage(props: PageProps<"/content">) {
  const user = await requireTeam();
  const sp = await props.searchParams;
  const clientId = isUuid(sp.client) ? sp.client : null;
  const assignee = sp.assignee === "me" ? user.id : isUuid(sp.assignee) ? sp.assignee : null;

  // Published items leave the board two weeks after they go out
  const now = new Date();
  const recent = new Date(now.getTime() - 14 * 24 * 3600 * 1000);
  const filters: SQL[] = [
    or(ne(schema.contents.stage, "published"), gte(schema.contents.updatedAt, recent))!,
  ];
  if (clientId) filters.push(eq(schema.contents.clientId, clientId));
  if (assignee) filters.push(eq(schema.contents.assigneeId, assignee));

  const assigneeUser = alias(schema.users, "assignee");
  const [rows, clients, team, reviewSettings] = await Promise.all([
    db
      .select({
        id: schema.contents.id,
        title: schema.contents.title,
        type: schema.contents.type,
        stage: schema.contents.stage,
        dueAt: schema.contents.dueAt,
        publishAt: schema.contents.publishAt,
        clientName: schema.clients.name,
        assigneeName: assigneeUser.name,
        comments: count(schema.contentComments.id),
      })
      .from(schema.contents)
      .innerJoin(schema.clients, eq(schema.clients.id, schema.contents.clientId))
      .leftJoin(assigneeUser, eq(assigneeUser.id, schema.contents.assigneeId))
      .leftJoin(schema.contentComments, eq(schema.contentComments.contentId, schema.contents.id))
      .where(and(...filters))
      .groupBy(schema.contents.id, schema.clients.name, assigneeUser.name)
      .orderBy(desc(schema.contents.updatedAt)),
    clientOptions(),
    teamOptions(),
    getSetting("review"),
  ]);

  const reviewIds = rows.filter((r) => r.stage === "internal_review").map((r) => r.id);
  const approvedByContent = new Map<string, number>();
  if (reviewIds.length > 0) {
    const revRows = await db
      .select({ contentId: schema.contentReviews.contentId, n: count(schema.contentReviews.id) })
      .from(schema.contentReviews)
      .where(and(inArray(schema.contentReviews.contentId, reviewIds), eq(schema.contentReviews.decision, "approved")))
      .groupBy(schema.contentReviews.contentId);
    for (const r of revRows) approvedByContent.set(r.contentId, r.n);
  }

  return (
    <>
      <PageHeader
        title="محتوا"
        description="مسیر هر ریلز و استوری از ایده تا انتشار؛ کارت‌ها را بین ستون‌ها بکشید"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <QuickContentUploadButton clients={clients} defaultClientId={clientId ?? undefined} />
            <Link
              href="/content/new"
              className="inline-flex h-10 items-center gap-1.5 rounded-full border border-border bg-surface-raised/60 px-4 text-sm font-medium text-foreground transition-colors hover:border-border-strong hover:bg-muted"
            >
              <Plus className="size-4" />
              فرم کامل محتوا
            </Link>
          </div>
        }
      />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-sm">
        <form className="flex flex-wrap gap-2">
          <select name="client" defaultValue={clientId ?? ""} className="h-9 rounded-full border border-border bg-muted px-3 [&>option]:bg-surface-solid" aria-label="مشتری">
            <option value="">همه مشتری‌ها</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <select name="assignee" defaultValue={sp.assignee === "me" ? "me" : (assignee ?? "")} className="h-9 rounded-full border border-border bg-muted px-3 [&>option]:bg-surface-solid" aria-label="مسئول">
            <option value="">همه اعضای تیم</option>
            <option value="me">فقط کارهای من</option>
            {team.map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </select>
          <button type="submit" className="h-9 rounded-full border border-border px-3.5 hover:bg-muted">اعمال فیلتر</button>
          {(clientId || assignee) && (
            <Link href="/content" className="flex h-9 items-center px-2 text-muted-foreground hover:text-primary">حذف فیلتر</Link>
          )}
        </form>
        {user.role === "admin" && (
          <form action={saveReviewSettings} className="flex items-center gap-2 rounded-full border border-border bg-muted/60 px-3 py-1 text-xs">
            <span className="text-muted-foreground">تعداد داور تأیید داخلی:</span>
            <select
              name="requiredApprovals"
              defaultValue={String(reviewSettings.requiredApprovals)}
              className="rounded-full bg-surface px-2 py-0.5 font-semibold"
              aria-label="تعداد داوران لازم"
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>{toPersianDigits(n)} نفر</option>
              ))}
            </select>
            <button type="submit" className="rounded-full bg-primary px-2.5 py-0.5 font-medium text-primary-foreground">
              ذخیره
            </button>
          </form>
        )}
      </div>
      {rows.length === 0 && !clientId && !assignee ? (
        <EmptyState>هنوز محتوایی ثبت نشده است. با «محتوای جدید» اولین ایده را اضافه کنید.</EmptyState>
      ) : (
        <Board
          items={rows.map((r) => ({
            ...r,
            late: isOverdue(r.dueAt, now),
            approvedReviews: approvedByContent.get(r.id) ?? 0,
            requiredReviews: reviewSettings.requiredApprovals,
          }))}
        />
      )}
    </>
  );
}
