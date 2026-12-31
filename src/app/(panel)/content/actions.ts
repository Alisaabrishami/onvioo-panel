"use server";

import { and, eq, isNotNull, ne } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as z from "zod";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { requireAdmin, requireTeam } from "@/lib/auth/dal";
import { type FormState, invalid, jalaliField, optionalJalali, optionalText, optionalUuid } from "@/lib/forms";
import { isUuid } from "@/lib/data";
import { reviewProgress } from "@/lib/instagram-workflow";
import { OpsError } from "@/lib/ops/errors";
import { finishUpload, startUpload } from "@/lib/ops/uploads";
import { ensureReviewToken, moveContentStage } from "@/lib/pipeline";
import { REVIEW_TASK_KEY, parseTimecode } from "@/lib/content";
import { notifyClient, notifyTeam } from "@/lib/notify";
import { getSetting, setSetting } from "@/lib/settings";
import { ensureContentUploadToken, revokeContentUploadToken } from "@/lib/guest-upload";
import { defaultContentTitle } from "@/lib/upload-helpers";

const contentSchema = z.object({
  title: z.string().trim().min(2, { error: "عنوان محتوا را وارد کنید" }),
  clientId: z.uuid({ error: "مشتری را انتخاب کنید" }),
  type: z.enum(schema.contentTypeEnum.enumValues),
  assigneeId: optionalUuid,
  shootId: optionalUuid,
  dueAt: optionalJalali,
  publishAt: optionalJalali,
  caption: optionalText,
  hashtags: optionalText,
  notes: optionalText,
});

function readContentForm(formData: FormData) {
  return contentSchema.safeParse({
    title: formData.get("title") ?? "",
    clientId: formData.get("clientId") ?? "",
    type: formData.get("type") ?? "reel",
    assigneeId: formData.get("assigneeId") ?? "",
    shootId: formData.get("shootId") ?? "",
    dueAt: jalaliField(formData, "dueAt"),
    publishAt: jalaliField(formData, "publishAt"),
    caption: formData.get("caption") ?? "",
    hashtags: formData.get("hashtags") ?? "",
    notes: formData.get("notes") ?? "",
  });
}

function revalidateContent(id?: string) {
  revalidatePath("/content");
  revalidatePath("/calendar");
  revalidatePath("/tasks");
  if (id) revalidatePath(`/content/${id}`);
}

export async function createContent(_: FormState, formData: FormData): Promise<FormState> {
  const user = await requireTeam();
  const parsed = readContentForm(formData);
  if (!parsed.success) return invalid(parsed.error, formData);

  const [content] = await db
    .insert(schema.contents)
    .values({ ...parsed.data, createdBy: user.id })
    .returning({ id: schema.contents.id, stage: schema.contents.stage });
  await db.insert(schema.contentEvents).values({ contentId: content.id, userId: user.id, toStage: content.stage });
  await audit(user.id, "create", "content", content.id, { title: parsed.data.title });
  revalidateContent();
  redirect(`/content/${content.id}`);
}

export type CreateContentUploadResult =
  | { ok: true; contentId: string; clientId: string; title: string }
  | { ok: false; errors?: Record<string, string[]>; message?: string };

// Creates content from /content/new without redirecting so selected files can upload immediately in-place
export async function createContentForUpload(formData: FormData): Promise<CreateContentUploadResult> {
  const user = await requireTeam();
  const typeRaw = String(formData.get("type") ?? "reel");
  const typeVal = (schema.contentTypeEnum.enumValues.includes(typeRaw as schema.ContentType)
    ? typeRaw
    : "reel") as schema.ContentType;
  const rawTitle = String(formData.get("title") ?? "").trim();
  const firstFileName = String(formData.get("firstFileName") ?? "").trim();
  if (!rawTitle && firstFileName) {
    formData.set("title", defaultContentTitle(typeVal, firstFileName));
  }

  const parsed = readContentForm(formData);
  if (!parsed.success) {
    const { fieldErrors } = z.flattenError(parsed.error);
    return { ok: false, errors: fieldErrors };
  }

  const hasFiles = formData.get("hasFiles") === "1";
  const fileKind = String(formData.get("fileKind") ?? "raw");
  const initialStage: schema.ContentStage = !hasFiles ? "idea" : fileKind === "edit" ? "internal_review" : "shot";

  const [content] = await db
    .insert(schema.contents)
    .values({ ...parsed.data, stage: initialStage, createdBy: user.id })
    .returning({ id: schema.contents.id, stage: schema.contents.stage, clientId: schema.contents.clientId, title: schema.contents.title });
  await db.insert(schema.contentEvents).values({ contentId: content.id, userId: user.id, toStage: content.stage });
  await audit(user.id, "create", "content", content.id, { title: content.title, hasFiles });
  revalidateContent(content.id);
  revalidatePath("/dashboard");
  return { ok: true, contentId: content.id, clientId: content.clientId, title: content.title };
}

export async function updateContent(contentId: string, _: FormState, formData: FormData): Promise<FormState> {
  const user = await requireTeam();
  if (!isUuid(contentId)) return { message: "محتوا پیدا نشد" };
  const parsed = readContentForm(formData);
  if (!parsed.success) return invalid(parsed.error, formData);

  await db.transaction(async (tx) => {
    await tx
      .update(schema.contents)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(schema.contents.id, contentId));
    const openAuto = and(
      eq(schema.tasks.contentId, contentId),
      isNotNull(schema.tasks.autoKey),
      ne(schema.tasks.status, "done"),
    );
    await tx
      .update(schema.tasks)
      .set({ dueAt: parsed.data.dueAt, clientId: parsed.data.clientId })
      .where(openAuto);
    // The open pipeline task follows the content to its new editor; review stays with the reviewer
    await tx
      .update(schema.tasks)
      .set({ assigneeId: parsed.data.assigneeId })
      .where(and(openAuto, ne(schema.tasks.autoKey, REVIEW_TASK_KEY)));
  });
  await audit(user.id, "update", "content", contentId, { title: parsed.data.title });
  revalidateContent(contentId);
  return { ok: true, message: "ذخیره شد" };
}

export async function moveStage(contentId: string, stage: string): Promise<{ ok: boolean }> {
  const user = await requireTeam();
  const parsed = z.enum(schema.contentStageEnum.enumValues).safeParse(stage);
  if (!isUuid(contentId) || !parsed.success) return { ok: false };
  const ok = await moveContentStage(contentId, parsed.data, user.id);
  if (ok) {
    await audit(user.id, "move", "content", contentId, { stage: parsed.data });
    revalidateContent(contentId);
  }
  return { ok };
}

export async function addComment(contentId: string, _: FormState, formData: FormData): Promise<FormState> {
  const user = await requireTeam();
  if (!isUuid(contentId)) return { message: "محتوا پیدا نشد" };
  const body = String(formData.get("body") ?? "").trim();
  const rawVoice = String(formData.get("voiceFileId") ?? "").trim();
  const voiceFileId = rawVoice && isUuid(rawVoice) ? rawVoice : null;
  const timecode = parseTimecode(String(formData.get("timecode") ?? ""));
  const values = { body, timecode: String(formData.get("timecode") ?? "") };
  if (!body && !voiceFileId) return { errors: { body: ["متن نظر یا ویس را ثبت کنید"] }, values };
  if (body.length > 4000) return { errors: { body: ["متن نظر خیلی طولانی است"] }, values };
  if (timecode === undefined) return { errors: { timecode: ["زمان را مثل ۱:۰۵ بنویسید"] }, values };

  const [content] = await db
    .select({ clientId: schema.contents.clientId, title: schema.contents.title, stage: schema.contents.stage })
    .from(schema.contents)
    .where(eq(schema.contents.id, contentId));
  if (!content) return { message: "محتوا پیدا نشد" };

  if (voiceFileId) {
    const [vf] = await db
      .select({ id: schema.files.id })
      .from(schema.files)
      .where(and(eq(schema.files.id, voiceFileId), eq(schema.files.contentId, contentId)));
    if (!vf) return { message: "فایل ویس پیدا نشد" };
  }

  const internal = formData.get("internal") === "on";
  await db
    .insert(schema.contentComments)
    .values({ contentId, userId: user.id, body: body || (voiceFileId ? "ویس" : ""), timecode, voiceFileId, internal });
  // Clients cannot see items in the "idea" stage, so avoid sending them a dead portal link
  if (!internal && content.stage !== "idea") {
    await notifyClient(content.clientId, {
      title: `${voiceFileId ? "ویس" : "نظر"} جدید روی «${content.title}»`,
      body: body || "پیام صوتی جدید ثبت شد",
      href: `/portal/content/${contentId}`,
    });
  }
  revalidatePath(`/content/${contentId}`);
  return { ok: true };
}

export async function toggleCommentResolved(contentId: string, commentId: string, resolved: boolean): Promise<void> {
  const user = await requireTeam();
  if (!isUuid(contentId) || !isUuid(commentId)) return;
  await db
    .update(schema.contentComments)
    .set({ resolvedAt: resolved ? new Date() : null, resolvedBy: resolved ? user.id : null })
    .where(and(eq(schema.contentComments.id, commentId), eq(schema.contentComments.contentId, contentId)));
  revalidatePath(`/content/${contentId}`);
}

export async function startContentVoice(
  contentId: string,
  input: { name: string; size: number; mime: string },
): Promise<{ ok: true; key: string; uploadUrl: string } | { ok: false; error: string }> {
  const user = await requireTeam();
  if (!isUuid(contentId)) return { ok: false, error: "محتوا پیدا نشد" };
  try {
    const res = await startUpload(user, { ...input, contentId, kind: "other" });
    return { ok: true, key: res.key, uploadUrl: res.uploadUrl };
  } catch (error) {
    if (error instanceof OpsError) return { ok: false, error: error.message };
    throw error;
  }
}

export async function finishContentVoice(
  contentId: string,
  input: { name: string; size: number; mime: string; key: string },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const user = await requireTeam();
  if (!isUuid(contentId)) return { ok: false, error: "محتوا پیدا نشد" };
  try {
    const file = await finishUpload(user, { ...input, contentId, kind: "other" });
    return { ok: true, id: file.id };
  } catch (error) {
    if (error instanceof OpsError) return { ok: false, error: error.message };
    throw error;
  }
}

// Team reviewer votes during internal_review; once quorum (default 3) approves, auto-sends to client_review
export async function submitInternalReview(
  contentId: string,
  decision: "approved" | "changes",
  note?: string,
): Promise<{ ok: boolean; sentToClient?: boolean; message?: string }> {
  const user = await requireTeam();
  if (!isUuid(contentId)) return { ok: false, message: "محتوا پیدا نشد" };
  const [content] = await db.select().from(schema.contents).where(eq(schema.contents.id, contentId));
  if (!content) return { ok: false, message: "محتوا پیدا نشد" };

  const settings = await getSetting("review");
  if (settings.reviewerIds.length > 0 && !settings.reviewerIds.includes(user.id) && user.role !== "admin") {
    return { ok: false, message: "شما در لیست داوران این بخش نیستید" };
  }

  const trimmed = note?.trim().slice(0, 2000) || null;
  if (decision === "changes") {
    await db
      .insert(schema.contentReviews)
      .values({ contentId, userId: user.id, decision: "changes", note: trimmed })
      .onConflictDoUpdate({
        target: [schema.contentReviews.contentId, schema.contentReviews.userId],
        set: { decision: "changes", note: trimmed, updatedAt: new Date() },
      });
    if (trimmed) {
      await db.insert(schema.contentComments).values({
        contentId,
        userId: user.id,
        body: `نیاز به اصلاح در داوری داخلی: ${trimmed}`,
        internal: true,
      });
    }
    await moveContentStage(contentId, "editing", user.id);
    await audit(user.id, "internal_review_changes", "content", contentId, { note: trimmed });
    revalidateContent(contentId);
    return { ok: true, sentToClient: false, message: "برای اصلاح به مرحله تدوین برگشت" };
  }

  await db
    .insert(schema.contentReviews)
    .values({ contentId, userId: user.id, decision: "approved", note: trimmed })
    .onConflictDoUpdate({
      target: [schema.contentReviews.contentId, schema.contentReviews.userId],
      set: { decision: "approved", note: trimmed, updatedAt: new Date() },
    });
  await audit(user.id, "internal_review_approve", "content", contentId);

  const votes = await db
    .select({ userId: schema.contentReviews.userId, decision: schema.contentReviews.decision })
    .from(schema.contentReviews)
    .where(eq(schema.contentReviews.contentId, contentId));
  const progress = reviewProgress(votes, settings.requiredApprovals, settings.reviewerIds);

  if (progress.readyForClient && content.stage === "internal_review") {
    await moveContentStage(contentId, "client_review", user.id, { from: "internal_review" });
    await notifyTeam(
      {
        title: `داوری داخلی «${content.title}» کامل شد و برای کارفرما ارسال شد`,
        body: `${progress.approved} تأیید کامل شد`,
        href: `/content/${contentId}`,
      },
      [content.assigneeId],
      user.id,
    );
    revalidateContent(contentId);
    return { ok: true, sentToClient: true, message: "تأیید کامل شد و خودکار برای کارفرما در تلگرام/بله و پرتال ارسال شد" };
  }

  revalidateContent(contentId);
  return { ok: true, sentToClient: false, message: "تأیید شما ثبت شد" };
}

export async function generateReviewLink(contentId: string): Promise<{ ok: boolean; token?: string }> {
  await requireTeam();
  if (!isUuid(contentId)) return { ok: false };
  const token = await ensureReviewToken(contentId);
  if (!token) return { ok: false };
  revalidatePath(`/content/${contentId}`);
  return { ok: true, token };
}

export async function createContentUploadLink(
  contentId: string,
  regenerate = false,
): Promise<{ ok: boolean; token?: string }> {
  const user = await requireTeam();
  if (!isUuid(contentId)) return { ok: false };
  const token = await ensureContentUploadToken(contentId, regenerate);
  if (!token) return { ok: false };
  await audit(user.id, regenerate ? "regenerate_upload_link" : "create_upload_link", "content", contentId);
  revalidatePath(`/content/${contentId}`);
  return { ok: true, token };
}

export async function disableContentUploadLink(contentId: string): Promise<{ ok: boolean }> {
  const user = await requireTeam();
  if (!isUuid(contentId)) return { ok: false };
  await revokeContentUploadToken(contentId);
  await audit(user.id, "revoke_upload_link", "content", contentId);
  revalidatePath(`/content/${contentId}`);
  return { ok: true };
}

export async function saveReviewSettings(formData: FormData): Promise<void> {
  await requireAdmin();
  const count = Math.max(1, Math.min(5, Number(formData.get("requiredApprovals")) || 3));
  const reviewerIds = formData
    .getAll("reviewerIds")
    .map(String)
    .filter((id) => isUuid(id));
  await setSetting("review", { requiredApprovals: count, reviewerIds });
  revalidatePath("/content");
}

export async function deleteContent(contentId: string): Promise<void> {
  const user = await requireTeam();
  if (user.role !== "admin" || !isUuid(contentId)) return;
  await db.delete(schema.contents).where(eq(schema.contents.id, contentId));
  await audit(user.id, "delete", "content", contentId);
  revalidateContent();
  redirect("/content");
}
