import { and, asc, desc, eq } from "drizzle-orm";
import { Download, FileVideo, File as FileIcon, Trash2, Wand2 } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, PageHeader } from "@/components/ui";
import { db, schema } from "@/db";
import { requireTeam } from "@/lib/auth/dal";
import { STAGE_LABELS, STAGE_TONES, TYPE_LABELS } from "@/lib/content";
import { clientOptions, isUuid, shootOptions, teamOptions } from "@/lib/data";
import { formatBytes, formatJalaliDateTime, jalaliInputValue, toPersianDigits } from "@/lib/format";
import { getSetting } from "@/lib/settings";
import { storageConfigured } from "@/lib/storage";
import { Uploader } from "../../files/uploader";
import { deleteContent, updateContent } from "../actions";
import { ContentForm } from "../content-form";
import { TeamVideoWorkspace } from "./content-review-client";
import { InternalReviewPanel } from "./internal-review-panel";
import { StagePicker } from "./stage-picker";
import { ViralScoreCard } from "@/components/viral-score-card";
import { scoreContentAction } from "../../growth/actions";
import { aiConfigured } from "@/lib/ai";
import type { ViralScore } from "@/lib/growth-ai";

export const metadata: Metadata = { title: "محتوا" };

const KIND_LABELS = { raw: "خام", edit: "تدوین", cover: "کاور", other: "سایر" } as const;

export default async function ContentDetailPage(props: PageProps<"/content/[id]">) {
  const user = await requireTeam();
  const { id } = await props.params;
  if (!isUuid(id)) notFound();

  const [content] = await db
    .select({ content: schema.contents, clientName: schema.clients.name })
    .from(schema.contents)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.contents.clientId))
    .where(eq(schema.contents.id, id));
  if (!content) notFound();
  const c = content.content;

  const [files, comments, events, reviews, reviewSettings, clients, team, shoots, [viral]] = await Promise.all([
    db
      .select({
        id: schema.files.id,
        name: schema.files.name,
        size: schema.files.size,
        mime: schema.files.mime,
        kind: schema.files.kind,
        version: schema.files.version,
        createdAt: schema.files.createdAt,
        uploader: schema.users.name,
      })
      .from(schema.files)
      .leftJoin(schema.users, eq(schema.users.id, schema.files.uploadedBy))
      .where(eq(schema.files.contentId, id))
      .orderBy(desc(schema.files.createdAt)),
    db
      .select({
        id: schema.contentComments.id,
        body: schema.contentComments.body,
        timecode: schema.contentComments.timecode,
        voiceFileId: schema.contentComments.voiceFileId,
        internal: schema.contentComments.internal,
        resolvedAt: schema.contentComments.resolvedAt,
        createdAt: schema.contentComments.createdAt,
        author: schema.users.name,
        role: schema.users.role,
      })
      .from(schema.contentComments)
      .leftJoin(schema.users, eq(schema.users.id, schema.contentComments.userId))
      .where(eq(schema.contentComments.contentId, id))
      .orderBy(asc(schema.contentComments.createdAt)),
    db
      .select({
        id: schema.contentEvents.id,
        fromStage: schema.contentEvents.fromStage,
        toStage: schema.contentEvents.toStage,
        createdAt: schema.contentEvents.createdAt,
        user: schema.users.name,
      })
      .from(schema.contentEvents)
      .leftJoin(schema.users, eq(schema.users.id, schema.contentEvents.userId))
      .where(eq(schema.contentEvents.contentId, id))
      .orderBy(desc(schema.contentEvents.createdAt)),
    db
      .select({
        userId: schema.contentReviews.userId,
        userName: schema.users.name,
        decision: schema.contentReviews.decision,
        note: schema.contentReviews.note,
      })
      .from(schema.contentReviews)
      .innerJoin(schema.users, eq(schema.users.id, schema.contentReviews.userId))
      .where(eq(schema.contentReviews.contentId, id))
      .orderBy(asc(schema.contentReviews.createdAt)),
    getSetting("review"),
    clientOptions(),
    teamOptions(),
    shootOptions(c.shootId),
    db
      .select({ data: schema.insights.data, createdAt: schema.insights.createdAt })
      .from(schema.insights)
      .where(and(eq(schema.insights.contentId, id), eq(schema.insights.kind, "viral_score")))
      .orderBy(desc(schema.insights.createdAt))
      .limit(1),
  ]);

  const due = jalaliInputValue(c.dueAt);
  const publish = jalaliInputValue(c.publishAt);
  const storageReady = storageConfigured();

  // Video sources for the inline pro player: latest edits first, then raw cuts
  const videos = files
    .filter((f) => f.mime.startsWith("video/"))
    .sort((a, b) => (a.kind === "edit" ? -1 : 1) - (b.kind === "edit" ? -1 : 1))
    .map((f) => ({
      id: f.id,
      label: `${KIND_LABELS[f.kind]}${f.version ? ` v${toPersianDigits(f.version)}` : ""} · ${f.name.slice(0, 24)}`,
      src: `/files/${f.id}/download?inline=1`,
      downloadHref: `/files/${f.id}/download`,
    }));

  const threadComments = comments.map((m) => ({
    id: m.id,
    body: m.body,
    timecode: m.timecode,
    voiceSrc: m.voiceFileId ? `/files/${m.voiceFileId}/download?inline=1` : null,
    internal: m.internal,
    resolvedAt: m.resolvedAt ? m.resolvedAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
    author: m.author ?? "کارفرما",
    isClient: m.role === "client" || m.author === null,
  }));

  const filesCard = (
    <Card>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-semibold">فایل‌ها، ویدیوها و آپلود</h2>
        {files.length > 0 && (
          <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs text-muted-foreground">
            {toPersianDigits(files.length)} فایل
          </span>
        )}
      </div>
      {storageReady && (
        <div className={files.length > 0 ? "mb-4 border-b border-border pb-4" : ""}>
          <Uploader fixedClientId={c.clientId} contentId={c.id} defaultKind={files.length === 0 ? "raw" : "edit"} />
        </div>
      )}
      {files.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">
          هنوز فایلی برای این محتوا ثبت نشده است؛ از کادر بالا فایل خام یا نسخه تدوین‌شده را آپلود کنید.
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {files.map((f) => {
            const Icon = f.mime.startsWith("video/") ? FileVideo : FileIcon;
            return (
              <li key={f.id} className="flex items-center gap-3 py-3">
                <Icon className="size-5 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1">
                  <p className="flex items-center gap-2 truncate text-sm font-medium">
                    <Badge tone={f.kind === "edit" ? "primary" : "neutral"}>
                      {KIND_LABELS[f.kind]}
                      {f.version && ` v${toPersianDigits(f.version)}`}
                    </Badge>
                    <span className="truncate">{f.name}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {formatBytes(f.size)} · {formatJalaliDateTime(f.createdAt)}
                    {f.uploader && ` · ${f.uploader}`}
                  </p>
                </div>
                {f.mime.startsWith("video/") && (
                  <Link href={`/content/${c.id}/video/${f.id}`} className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-primary/10" title="زیرنویس و کلیپ‌ساز">
                    <Wand2 className="size-4" />
                    <span className="max-sm:hidden">زیرنویس و کلیپ</span>
                  </Link>
                )}
                <Link href={`/files/${f.id}/download`} prefetch={false} className="rounded-xl p-2 text-muted-foreground hover:bg-muted hover:text-primary" title="دانلود">
                  <Download className="size-4" />
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );

  return (
    <>
      <PageHeader
        title={c.title}
        description={`${content.clientName} · ${TYPE_LABELS[c.type]}`}
        actions={<Badge tone={STAGE_TONES[c.stage]}>{STAGE_LABELS[c.stage]}</Badge>}
      />
      <div className="mb-6">
        <StagePicker contentId={c.id} stage={c.stage} />
      </div>
      <div className="grid gap-6 lg:grid-cols-[1fr_380px] [&>*]:min-w-0">
        <div className="space-y-6">
          {videos.length === 0 && filesCard}
          <TeamVideoWorkspace
            contentId={c.id}
            videos={videos}
            comments={threadComments}
            canUploadVoice={storageReady}
          />
          {videos.length > 0 && filesCard}
          <Card>
            <h2 className="mb-4 font-semibold">جزئیات</h2>
            <ContentForm
              action={updateContent.bind(null, c.id)}
              clients={clients}
              team={team}
              shoots={shoots}
              initial={{
                title: c.title,
                clientId: c.clientId,
                type: c.type,
                assigneeId: c.assigneeId ?? "",
                shootId: c.shootId ?? "",
                dueAt: due.date,
                dueAtTime: due.time === "00:00" ? "" : due.time,
                publishAt: publish.date,
                publishAtTime: publish.time === "00:00" ? "" : publish.time,
                caption: c.caption ?? "",
                hashtags: c.hashtags ?? "",
                notes: c.notes ?? "",
              }}
              submitLabel="ذخیره تغییرات"
            />
          </Card>
        </div>
        <div className="space-y-6">
          <InternalReviewPanel
            contentId={c.id}
            stage={c.stage}
            currentUserId={user.id}
            reviews={reviews}
            requiredApprovals={reviewSettings.requiredApprovals}
            reviewToken={c.reviewToken}
          />
          {c.stage !== "published" && (
            <ViralScoreCard
              score={(viral?.data as ViralScore | undefined) ?? null}
              scoredAt={viral?.createdAt ?? null}
              action={scoreContentAction.bind(null, c.id)}
              enabled={aiConfigured()}
            />
          )}
          <Card>
            <h2 className="mb-3 font-semibold">تاریخچه مراحل</h2>
            <ol className="space-y-2 text-sm">
              {events.map((ev) => (
                <li key={ev.id} className="flex justify-between gap-2">
                  <span>
                    {ev.fromStage ? `${STAGE_LABELS[ev.fromStage]} ← ` : "ثبت در "}
                    <span className="font-medium">{STAGE_LABELS[ev.toStage]}</span>
                    {ev.user && <span className="text-muted-foreground"> · {ev.user}</span>}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">{formatJalaliDateTime(ev.createdAt)}</span>
                </li>
              ))}
            </ol>
          </Card>
          {user.role === "admin" && (
            <form action={deleteContent.bind(null, c.id)}>
              <button type="submit" className="flex items-center gap-2 text-sm text-muted-foreground hover:text-danger">
                <Trash2 className="size-4" />
                حذف این محتوا
              </button>
            </form>
          )}
        </div>
      </div>
    </>
  );
}
