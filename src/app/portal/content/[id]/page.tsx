import { and, asc, desc, eq, ne } from "drizzle-orm";
import { CalendarClock, Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Card, PageHeader } from "@/components/ui";
import { db, schema } from "@/db";
import { requireClient } from "@/lib/auth/dal";
import { TYPE_LABELS } from "@/lib/content";
import { isUuid } from "@/lib/data";
import { formatJalaliLong, formatTime, toPersianDigits } from "@/lib/format";
import { storageConfigured } from "@/lib/storage";
import { CLIENT_STAGE_LABELS, StageProgress } from "../progress";
import { PortalVideoReview } from "./portal-review-client";

export const metadata: Metadata = { title: "محتوا" };

export default async function PortalContentDetail(props: PageProps<"/portal/content/[id]">) {
  const user = await requireClient();
  const { id } = await props.params;
  if (!isUuid(id)) notFound();

  const [content] = await db
    .select()
    .from(schema.contents)
    .where(and(eq(schema.contents.id, id), eq(schema.contents.clientId, user.clientId), ne(schema.contents.stage, "idea")));
  if (!content) notFound();

  const [edits, comments] = await Promise.all([
    db
      .select({ id: schema.files.id, name: schema.files.name, mime: schema.files.mime, version: schema.files.version, createdAt: schema.files.createdAt })
      .from(schema.files)
      .where(and(eq(schema.files.contentId, id), eq(schema.files.kind, "edit")))
      .orderBy(desc(schema.files.version)),
    db
      .select({
        id: schema.contentComments.id,
        body: schema.contentComments.body,
        timecode: schema.contentComments.timecode,
        voiceFileId: schema.contentComments.voiceFileId,
        resolvedAt: schema.contentComments.resolvedAt,
        createdAt: schema.contentComments.createdAt,
        author: schema.users.name,
        role: schema.users.role,
      })
      .from(schema.contentComments)
      .leftJoin(schema.users, eq(schema.users.id, schema.contentComments.userId))
      .where(and(eq(schema.contentComments.contentId, id), eq(schema.contentComments.internal, false)))
      .orderBy(asc(schema.contentComments.createdAt)),
  ]);
  const latest = edits[0];
  const reviewing = content.stage === "client_review";
  const videos = edits
    .filter((f) => f.mime.startsWith("video/"))
    .map((f) => ({
      id: f.id,
      label: `نسخه ${toPersianDigits(f.version ?? 1)}`,
      src: `/files/${f.id}/download?inline=1`,
      downloadHref: `/files/${f.id}/download`,
    }));

  const threadComments = comments.map((m) => ({
    id: m.id,
    body: m.body,
    timecode: m.timecode,
    voiceSrc: m.voiceFileId ? `/files/${m.voiceFileId}/download?inline=1` : null,
    resolvedAt: m.resolvedAt ? m.resolvedAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
    author: m.role === "client" ? (m.author ?? "شما") : "تیم Onvioo",
    isClient: m.role === "client" || m.author === null,
  }));

  return (
    <>
      <PageHeader
        title={content.title}
        description={TYPE_LABELS[content.type]}
        actions={
          <Badge tone={reviewing ? "warning" : content.stage === "published" ? "success" : "neutral"}>
            {CLIENT_STAGE_LABELS[content.stage]}
          </Badge>
        }
      />
      <Card className="mb-6">
        <StageProgress stage={content.stage} />
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
          {content.publishAt && (
            <p className="flex items-center gap-2">
              <CalendarClock className="size-4" />
              زمان انتشار: {formatJalaliLong(content.publishAt)} ساعت {formatTime(content.publishAt)}
            </p>
          )}
          {latest && (
            <Link href={`/files/${latest.id}/download`} prefetch={false} className="inline-flex items-center gap-1 text-primary hover:underline">
              <Download className="size-4" />
              دانلود نسخه {toPersianDigits(latest.version ?? 1)}
            </Link>
          )}
        </div>
      </Card>

      <div className="space-y-6">
        {videos.length === 0 && (
          <Card className="text-sm text-muted-foreground">نسخه تدوین‌شده هنوز آماده نشده است.</Card>
        )}
        <PortalVideoReview
          contentId={content.id}
          videos={videos}
          comments={threadComments}
          reviewing={reviewing}
          canUploadVoice={storageConfigured()}
        />
        {content.caption && (
          <Card>
            <h2 className="mb-2 font-semibold">کپشن</h2>
            <p className="whitespace-pre-line text-sm leading-7">{content.caption}</p>
            {content.hashtags && <p className="mt-2 text-sm text-primary">{content.hashtags}</p>}
          </Card>
        )}
      </div>
    </>
  );
}
