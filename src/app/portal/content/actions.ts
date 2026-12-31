"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { requireClient } from "@/lib/auth/dal";
import { parseTimecode } from "@/lib/content";
import { isUuid } from "@/lib/data";
import type { FormState } from "@/lib/forms";
import { notifyTeam } from "@/lib/notify";
import { OpsError } from "@/lib/ops/errors";
import { finishUpload, startUpload } from "@/lib/ops/uploads";
import { approveAsClient, ownContent, requestChangesAsClient } from "@/lib/client-review";

function readComment(formData: FormData) {
  const body = String(formData.get("body") ?? "").trim();
  const timecodeText = String(formData.get("timecode") ?? "");
  const rawVoice = String(formData.get("voiceFileId") ?? "").trim();
  const voiceFileId = rawVoice && isUuid(rawVoice) ? rawVoice : null;
  return { body, timecodeText, timecode: parseTimecode(timecodeText), voiceFileId };
}

async function validClientVoice(voiceFileId: string | null, clientId: string): Promise<string | null> {
  if (!voiceFileId) return null;
  const [f] = await db
    .select({ id: schema.files.id })
    .from(schema.files)
    .where(and(eq(schema.files.id, voiceFileId), eq(schema.files.clientId, clientId)));
  return f ? f.id : null;
}

export async function startPortalVoice(
  input: { name: string; size: number; mime: string },
): Promise<{ ok: true; key: string; uploadUrl: string } | { ok: false; error: string }> {
  const user = await requireClient();
  try {
    const res = await startUpload(user, input);
    return { ok: true, key: res.key, uploadUrl: res.uploadUrl };
  } catch (error) {
    if (error instanceof OpsError) return { ok: false, error: error.message };
    throw error;
  }
}

export async function finishPortalVoice(
  input: { name: string; size: number; mime: string; key: string },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const user = await requireClient();
  try {
    const file = await finishUpload(user, input);
    return { ok: true, id: file.id };
  } catch (error) {
    if (error instanceof OpsError) return { ok: false, error: error.message };
    throw error;
  }
}

export async function approveContent(contentId: string): Promise<{ ok: boolean }> {
  const user = await requireClient();
  const content = isUuid(contentId) ? await ownContent(contentId, user.clientId) : null;
  if (!content || content.stage !== "client_review") return { ok: false };
  const ok = await approveAsClient(user, content);
  return { ok };
}

// Sends the content back to editing with the client's notes/voice as a comment
export async function requestChanges(contentId: string, _: FormState, formData: FormData): Promise<FormState> {
  const user = await requireClient();
  const content = isUuid(contentId) ? await ownContent(contentId, user.clientId) : null;
  if (!content || content.stage !== "client_review") return { message: "این محتوا دیگر منتظر بررسی شما نیست" };
  const { body, timecode, timecodeText, voiceFileId } = readComment(formData);
  const values = { body, timecode: timecodeText };
  const validVoice = await validClientVoice(voiceFileId, user.clientId);
  if (!body && !validVoice) return { errors: { body: ["بنویسید یا ویس بفرستید که چه چیزی تغییر کند"] }, values };
  if (timecode === undefined) return { errors: { timecode: ["زمان را مثل ۱:۰۵ بنویسید"] }, values };

  const ok = await requestChangesAsClient(user, content, body || "ویس اصلاحیه کارفرما", timecode, validVoice);
  if (!ok) return { message: "این محتوا دیگر منتظر بررسی شما نیست" };
  return { ok: true };
}

export async function addClientComment(contentId: string, _: FormState, formData: FormData): Promise<FormState> {
  const user = await requireClient();
  const content = isUuid(contentId) ? await ownContent(contentId, user.clientId) : null;
  if (!content) return { message: "محتوا پیدا نشد" };
  const { body, timecode, timecodeText, voiceFileId } = readComment(formData);
  const values = { body, timecode: timecodeText };
  const validVoice = await validClientVoice(voiceFileId, user.clientId);
  if (!body && !validVoice) return { errors: { body: ["متن پیام یا ویس را ثبت کنید"] }, values };
  if (timecode === undefined) return { errors: { timecode: ["زمان را مثل ۱:۰۵ بنویسید"] }, values };

  await db
    .insert(schema.contentComments)
    .values({ contentId: content.id, userId: user.id, body: body || "ویس", timecode, voiceFileId: validVoice });
  await notifyTeam(
    { title: `پیام مشتری روی «${content.title}»`, body: body || "ویس جدید", href: `/content/${content.id}` },
    [content.assigneeId],
  );
  revalidatePath(`/portal/content/${content.id}`);
  revalidatePath(`/content/${content.id}`);
  return { ok: true };
}
