import { and, asc, desc, eq } from "drizzle-orm";
import { Download } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Logo } from "@/components/logo";
import { Badge, Card } from "@/components/ui";
import { db, schema } from "@/db";
import { TYPE_LABELS } from "@/lib/content";
import { toPersianDigits } from "@/lib/format";
import { storageConfigured } from "@/lib/storage";
import { CLIENT_STAGE_LABELS, StageProgress } from "@/app/portal/content/progress";
import { MagicReviewClient } from "./review-client";

export const metadata: Metadata = { title: "بررسی و تأیید محتوا" };

export default async function MagicReviewPage(props: PageProps<"/review/[token]">) {
  const { token } = await props.params;
  if (!/^[\w-]{20,40}$/.test(token)) notFound();

  const [row] = await db
    .select({ content: schema.contents, clientName: schema.clients.name })
    .from(schema.contents)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.contents.clientId))
    .where(eq(schema.contents.reviewToken, token));
  if (!row || row.content.stage === "idea") notFound();

  const c = row.content;
  const [edits, comments] = await Promise.all([
    db
      .select({ id: schema.files.id, name: schema.files.name, mime: schema.files.mime, version: schema.files.version })
      .from(schema.files)
      .where(and(eq(schema.files.contentId, c.id), eq(schema.files.kind, "edit")))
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
      .where(and(eq(schema.contentComments.contentId, c.id), eq(schema.contentComments.internal, false)))
      .orderBy(asc(schema.contentComments.createdAt)),
  ]);

  const latest = edits[0];
  const reviewing = c.stage === "client_review";
  const videos = edits
    .filter((f) => f.mime.startsWith("video/"))
    .map((f) => ({
      id: f.id,
      label: `نسخه ${toPersianDigits(f.version ?? 1)}`,
      src: `/review/${token}/file/${f.id}`,
      downloadHref: `/review/${token}/file/${f.id}?download=1`,
    }));

  const threadComments = comments.map((m) => ({
    id: m.id,
    body: m.body,
    timecode: m.timecode,
    voiceSrc: m.voiceFileId ? `/review/${token}/file/${m.voiceFileId}` : null,
    resolvedAt: m.resolvedAt ? m.resolvedAt.toISOString() : null,
    createdAt: m.createdAt.toISOString(),
    author: m.role === "client" || !m.author ? row.clientName : "تیم Onvioo",
    isClient: m.role === "client" || !m.author,
  }));

  return (
    <main className="mx-auto max-w-3xl space-y-6 p-4 md:py-10">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Logo />
          <div>
            <h1 className="text-xl font-bold">{c.title}</h1>
            <p className="text-xs text-muted-foreground">
              {row.clientName} · {TYPE_LABELS[c.type]}
            </p>
          </div>
        </div>
        <Badge tone={reviewing ? "warning" : c.stage === "ready" || c.stage === "published" ? "success" : "neutral"}>
          {CLIENT_STAGE_LABELS[c.stage]}
        </Badge>
      </header>

      <Card>
        <StageProgress stage={c.stage} />
        {latest && (
          <div className="mt-3 flex justify-end">
            <Link
              href={`/review/${token}/file/${latest.id}?download=1`}
              prefetch={false}
              className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
            >
              <Download className="size-3.5" />
              دانلود ویدیو
            </Link>
          </div>
        )}
      </Card>

      <MagicReviewClient
        token={token}
        videos={videos}
        comments={threadComments}
        reviewing={reviewing}
        canUploadVoice={storageConfigured()}
      />

      {c.caption && (
        <Card>
          <h2 className="mb-2 font-semibold">کپشن پیشنهادی</h2>
          <p className="whitespace-pre-line text-sm leading-7">{c.caption}</p>
          {c.hashtags && <p className="mt-2 text-sm text-primary">{c.hashtags}</p>}
        </Card>
      )}
    </main>
  );
}
