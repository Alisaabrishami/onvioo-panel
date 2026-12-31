import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, max } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { formatBytes } from "./format";
import { isValidUploadToken, normalizeUploaderName } from "./guest-upload-helpers";
import { notifyTeam } from "./notify";
import { OpsError } from "./ops/errors";
import { MAX_UPLOAD } from "./ops/uploads";
import { isLocalKey, storedSize } from "./storage";

export type GuestUploadTarget =
  | {
      scope: "content";
      clientId: string;
      clientName: string;
      contentId: string;
      contentTitle: string;
      contentType: schema.ContentType;
      assigneeId: string | null;
      tokenHash: string;
    }
  | {
      scope: "client";
      clientId: string;
      clientName: string;
      contentId: null;
      contentTitle: null;
      contentType: null;
      assigneeId: null;
      tokenHash: string;
    };

export function hashUploadToken(token: string): string {
  return `guest:${createHash("sha256").update(token).digest("hex").slice(0, 24)}`;
}

export function newUploadToken(): string {
  return randomBytes(24).toString("base64url");
}

// Resolves a shareable upload link token to either a specific content item or a whole project/client
export async function resolveUploadToken(token: string): Promise<GuestUploadTarget | null> {
  if (!isValidUploadToken(token)) return null;

  const [contentRow] = await db
    .select({
      contentId: schema.contents.id,
      contentTitle: schema.contents.title,
      contentType: schema.contents.type,
      assigneeId: schema.contents.assigneeId,
      clientId: schema.clients.id,
      clientName: schema.clients.name,
    })
    .from(schema.contents)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.contents.clientId))
    .where(eq(schema.contents.uploadToken, token));

  if (contentRow) {
    return {
      scope: "content",
      clientId: contentRow.clientId,
      clientName: contentRow.clientName,
      contentId: contentRow.contentId,
      contentTitle: contentRow.contentTitle,
      contentType: contentRow.contentType,
      assigneeId: contentRow.assigneeId,
      tokenHash: hashUploadToken(token),
    };
  }

  const [clientRow] = await db
    .select({ id: schema.clients.id, name: schema.clients.name })
    .from(schema.clients)
    .where(eq(schema.clients.uploadToken, token));

  if (clientRow) {
    return {
      scope: "client",
      clientId: clientRow.id,
      clientName: clientRow.name,
      contentId: null,
      contentTitle: null,
      contentType: null,
      assigneeId: null,
      tokenHash: hashUploadToken(token),
    };
  }

  return null;
}

export async function ensureContentUploadToken(contentId: string, regenerate = false): Promise<string | null> {
  const [row] = await db
    .select({ uploadToken: schema.contents.uploadToken })
    .from(schema.contents)
    .where(eq(schema.contents.id, contentId));
  if (!row) return null;
  if (row.uploadToken && !regenerate) return row.uploadToken;

  const token = newUploadToken();
  await db.update(schema.contents).set({ uploadToken: token }).where(eq(schema.contents.id, contentId));
  return token;
}

export async function revokeContentUploadToken(contentId: string): Promise<void> {
  await db.update(schema.contents).set({ uploadToken: null }).where(eq(schema.contents.id, contentId));
}

export async function ensureClientUploadToken(clientId: string, regenerate = false): Promise<string | null> {
  const [row] = await db
    .select({ uploadToken: schema.clients.uploadToken })
    .from(schema.clients)
    .where(eq(schema.clients.id, clientId));
  if (!row) return null;
  if (row.uploadToken && !regenerate) return row.uploadToken;

  const token = newUploadToken();
  await db.update(schema.clients).set({ uploadToken: token }).where(eq(schema.clients.id, clientId));
  return token;
}

export async function revokeClientUploadToken(clientId: string): Promise<void> {
  await db.update(schema.clients).set({ uploadToken: null }).where(eq(schema.clients.id, clientId));
}

// Registers a completed guest upload atomically and notifies the agency team
export async function finishGuestUpload(
  target: GuestUploadTarget,
  input: {
    key: string;
    name: string;
    size: number;
    mime: string;
    kind?: schema.FileKind;
    uploaderName: string;
  },
) {
  const uploaderName = normalizeUploaderName(input.uploaderName);
  if (!uploaderName) throw new OpsError("invalid", "لطفاً نام خود را وارد کنید", 400);
  if (input.size <= 0 || input.size > MAX_UPLOAD) {
    throw new OpsError("invalid", "حجم فایل معتبر نیست", 400);
  }

  const folder = `${isLocalKey(input.key) ? "local/" : ""}${target.clientId}/`;
  if (!input.key.startsWith(folder) || input.key.includes("..")) {
    throw new OpsError("invalid", "کلید فایل معتبر نیست", 400);
  }

  const [existing] = await db.select({ id: schema.files.id }).from(schema.files).where(eq(schema.files.key, input.key));
  if (existing) throw new OpsError("conflict", "این فایل قبلاً ثبت شده است", 409);

  const actualSize = await storedSize(input.key);
  if (actualSize === null) {
    throw new OpsError("not_uploaded", "فایل هنوز کامل ذخیره نشده است؛ دوباره ادامه دهید", 409);
  }

  const kind: schema.FileKind = input.kind ?? (target.contentId ? "raw" : "other");

  const file = await db.transaction(async (tx) => {
    let version: number | null = null;
    if (target.contentId && kind === "edit") {
      await tx.select({ id: schema.contents.id }).from(schema.contents).where(eq(schema.contents.id, target.contentId)).for("update");
      const [row] = await tx
        .select({ max: max(schema.files.version) })
        .from(schema.files)
        .where(and(eq(schema.files.contentId, target.contentId), eq(schema.files.kind, "edit")));
      version = (row?.max ?? 0) + 1;
    }

    const [inserted] = await tx
      .insert(schema.files)
      .values({
        key: input.key,
        name: input.name,
        mime: input.mime,
        size: actualSize,
        clientId: target.clientId,
        contentId: target.contentId,
        kind,
        version,
        uploadedBy: null,
        uploaderName,
      })
      .returning();
    return inserted;
  });

  await notifyTeam(
    {
      title: `${uploaderName} فایل جدید برای «${target.contentTitle ?? target.clientName}» آپلود کرد`,
      body: `${input.name} (${formatBytes(actualSize)})`,
      href: target.contentId ? `/content/${target.contentId}` : `/clients/${target.clientId}`,
    },
    target.assigneeId ? [target.assigneeId] : [],
  );

  revalidatePath("/files");
  revalidatePath("/dashboard");
  revalidatePath(`/clients/${target.clientId}`);
  if (target.contentId) revalidatePath(`/content/${target.contentId}`);

  return file;
}
