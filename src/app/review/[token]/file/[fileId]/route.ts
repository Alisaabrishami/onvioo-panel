import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { isUuid } from "@/lib/data";
import { presignDownload, presignView } from "@/lib/storage";

const TOKEN_RE = /^[\w-]{20,40}$/;

// Serves ONLY edit videos and public comment voice files tied to this review token (never raw footage)
export async function GET(request: Request, ctx: RouteContext<"/review/[token]/file/[fileId]">) {
  const { token, fileId } = await ctx.params;
  if (!TOKEN_RE.test(token) || !isUuid(fileId)) return new NextResponse(null, { status: 404 });

  const [content] = await db
    .select({ id: schema.contents.id, clientId: schema.contents.clientId })
    .from(schema.contents)
    .where(eq(schema.contents.reviewToken, token));
  if (!content) return new NextResponse(null, { status: 404 });

  const [file] = await db.select().from(schema.files).where(eq(schema.files.id, fileId));
  if (!file || file.kind === "raw") return new NextResponse(null, { status: 404 });

  const isEditOfContent = file.contentId === content.id && file.kind === "edit";
  let isPublicVoice = false;
  if (!isEditOfContent) {
    const [comment] = await db
      .select({ id: schema.contentComments.id })
      .from(schema.contentComments)
      .where(
        and(
          eq(schema.contentComments.contentId, content.id),
          eq(schema.contentComments.voiceFileId, file.id),
          eq(schema.contentComments.internal, false),
        ),
      );
    isPublicVoice = !!comment;
  }
  if (!isEditOfContent && !isPublicVoice) return new NextResponse(null, { status: 404 });

  const download = new URL(request.url).searchParams.get("download") === "1";
  const target = download ? await presignDownload(file.key, file.name) : await presignView(file.key);
  return NextResponse.redirect(target);
}
