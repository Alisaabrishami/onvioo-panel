"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { approveAsClient, requestChangesAsClient } from "@/lib/client-review";
import { parseTimecode } from "@/lib/content";
import { isUuid } from "@/lib/data";
import type { FormState } from "@/lib/forms";
import { notifyTeam } from "@/lib/notify";
import { buildObjectKey, isLocalKey, presignUpload, storageConfigured, storageMode, storedSize } from "@/lib/storage";

const TOKEN_RE = /^[\w-]{20,40}$/;
const MAX_VOICE_BYTES = 25 * 1024 * 1024;

async function contentByToken(token: string) {
  if (!TOKEN_RE.test(token)) return null;
  const [row] = await db
    .select({ content: schema.contents, clientName: schema.clients.name })
    .from(schema.contents)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.contents.clientId))
    .where(eq(schema.contents.reviewToken, token));
  return row ?? null;
}

export async function startMagicVoice(
  token: string,
  input: { name: string; size: number; mime: string },
): Promise<{ ok: true; key: string; uploadUrl: string } | { ok: false; error: string }> {
  const row = await contentByToken(token);
  if (!row) return { ok: false, error: "لینک معتبر نیست" };
  if (!storageConfigured()) return { ok: false, error: "فضای ذخیره‌سازی تنظیم نشده است" };
  if (input.size <= 0 || input.size > MAX_VOICE_BYTES) return { ok: false, error: "حجم فایل صوتی نباید بیشتر از ۲۵ مگابایت باشد" };
  const key = buildObjectKey(input.name || "voice.webm", row.content.clientId);
  const uploadUrl =
    storageMode() === "local"
      ? `/api/uploads/direct?key=${encodeURIComponent(key)}&token=${encodeURIComponent(token)}`
      : await presignUpload(key, input.mime || "audio/webm");
  return { ok: true, key, uploadUrl };
}

export async function finishMagicVoice(
  token: string,
  input: { name: string; size: number; mime: string; key: string },
): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  const row = await contentByToken(token);
  if (!row) return { ok: false, error: "لینک معتبر نیست" };
  const folder = `${isLocalKey(input.key) ? "local/" : ""}${row.content.clientId}/`;
  if (!input.key.startsWith(folder) || input.key.includes("..")) return { ok: false, error: "کلید فایل معتبر نیست" };
  const size = await storedSize(input.key);
  if (size === null || size > MAX_VOICE_BYTES) return { ok: false, error: "فایل ذخیره نشد؛ دوباره امتحان کنید" };
  const [file] = await db
    .insert(schema.files)
    .values({
      key: input.key,
      name: input.name.slice(0, 200) || "voice.webm",
      size,
      mime: input.mime || "audio/webm",
      clientId: row.content.clientId,
      contentId: row.content.id,
      kind: "other",
      uploadedBy: null,
    })
    .returning({ id: schema.files.id });
  return { ok: true, id: file.id };
}

export async function approveByToken(token: string): Promise<{ ok: boolean }> {
  const row = await contentByToken(token);
  if (!row || row.content.stage !== "client_review") return { ok: false };
  const ok = await approveAsClient({ id: null, name: row.clientName, clientId: row.content.clientId }, row.content);
  return { ok };
}

async function resolveVoice(voiceId: string | null, contentId: string): Promise<string | null> {
  if (!voiceId || !isUuid(voiceId)) return null;
  const [f] = await db
    .select({ id: schema.files.id })
    .from(schema.files)
    .where(and(eq(schema.files.id, voiceId), eq(schema.files.contentId, contentId)));
  return f ? f.id : null;
}

export async function requestChangesByToken(token: string, _: FormState, formData: FormData): Promise<FormState> {
  const row = await contentByToken(token);
  if (!row || row.content.stage !== "client_review") return { message: "این محتوا دیگر منتظر بررسی شما نیست" };
  const body = String(formData.get("body") ?? "").trim();
  const timecodeText = String(formData.get("timecode") ?? "");
  const timecode = parseTimecode(timecodeText);
  const voiceFileId = await resolveVoice(String(formData.get("voiceFileId") ?? "").trim() || null, row.content.id);
  const values = { body, timecode: timecodeText };
  if (!body && !voiceFileId) return { errors: { body: ["متن یا ویس اصلاحیه را ثبت کنید"] }, values };
  if (timecode === undefined) return { errors: { timecode: ["زمان را مثل ۱:۰۵ بنویسید"] }, values };

  const ok = await requestChangesAsClient(
    { id: null, name: row.clientName, clientId: row.content.clientId },
    row.content,
    body || "ویس اصلاحیه کارفرما",
    timecode,
    voiceFileId,
  );
  if (!ok) return { message: "این محتوا دیگر منتظر بررسی شما نیست" };
  return { ok: true };
}

export async function addCommentByToken(token: string, _: FormState, formData: FormData): Promise<FormState> {
  const row = await contentByToken(token);
  if (!row) return { message: "لینک معتبر نیست" };
  const body = String(formData.get("body") ?? "").trim();
  const timecodeText = String(formData.get("timecode") ?? "");
  const timecode = parseTimecode(timecodeText);
  const voiceFileId = await resolveVoice(String(formData.get("voiceFileId") ?? "").trim() || null, row.content.id);
  const values = { body, timecode: timecodeText };
  if (!body && !voiceFileId) return { errors: { body: ["متن پیام یا ویس را ثبت کنید"] }, values };
  if (timecode === undefined) return { errors: { timecode: ["زمان را مثل ۱:۰۵ بنویسید"] }, values };

  await db
    .insert(schema.contentComments)
    .values({ contentId: row.content.id, userId: null, body: body || "ویس کارفرما", timecode, voiceFileId });
  await notifyTeam(
    { title: `پیام کارفرما (${row.clientName}) روی «${row.content.title}»`, body: body || "ویس جدید", href: `/content/${row.content.id}` },
    [row.content.assigneeId],
  );
  revalidatePath(`/review/${token}`);
  revalidatePath(`/content/${row.content.id}`);
  return { ok: true };
}
