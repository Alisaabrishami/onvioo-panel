import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import * as z from "zod";
import { db, schema } from "@/db";
import { getCurrentUser } from "@/lib/auth/dal";
import { OpsError } from "@/lib/ops/errors";
import { MAX_UPLOAD, finishUpload } from "@/lib/ops/uploads";
import {
  abortLocalMultipart,
  abortS3Multipart,
  buildObjectKey,
  completeLocalMultipart,
  completeS3Multipart,
  isLocalKey,
  listLocalParts,
  listS3Parts,
  presignS3Part,
  readLocalUploadMeta,
  startLocalMultipart,
  startS3Multipart,
  storageConfigured,
  storageMode,
} from "@/lib/storage";
import { CHUNK_SIZE } from "@/lib/upload-helpers";

const initSchema = z.object({
  action: z.literal("init"),
  name: z.string().trim().min(1).max(255),
  size: z.number().int().positive().max(MAX_UPLOAD),
  mime: z.string().trim().min(1).max(255).default("application/octet-stream"),
  clientId: z.uuid().nullable().optional(),
  contentId: z.uuid().nullable().optional(),
  kind: z.enum(schema.fileKindEnum.enumValues).optional(),
});

const signSchema = z.object({
  action: z.literal("sign"),
  key: z.string().min(1),
  uploadId: z.string().min(1),
  partNumber: z.number().int().min(1).max(10_000),
});

const statusSchema = z.object({
  action: z.literal("status"),
  mode: z.enum(["s3", "local"]),
  key: z.string().min(1),
  uploadId: z.string().min(1),
});

const completeSchema = z.object({
  action: z.literal("complete"),
  mode: z.enum(["s3", "local"]),
  key: z.string().min(1),
  uploadId: z.string().min(1),
  totalParts: z.number().int().min(1).max(10_000),
  parts: z.array(z.object({ partNumber: z.number().int().min(1), etag: z.string().optional() })).default([]),
  name: z.string().trim().min(1).max(255),
  size: z.number().int().positive().max(MAX_UPLOAD),
  mime: z.string().trim().min(1).max(255).default("application/octet-stream"),
  clientId: z.uuid().nullable().optional(),
  contentId: z.uuid().nullable().optional(),
  kind: z.enum(schema.fileKindEnum.enumValues).optional(),
});

const abortSchema = z.object({
  action: z.literal("abort"),
  mode: z.enum(["s3", "local"]),
  key: z.string().min(1),
  uploadId: z.string().min(1),
});

const requestSchema = z.discriminatedUnion("action", [initSchema, signSchema, statusSchema, completeSchema, abortSchema]);

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role === "client") {
    return NextResponse.json({ error: "دسترسی غیرمجاز" }, { status: 401 });
  }
  if (!storageConfigured()) {
    return NextResponse.json({ error: "فضای ذخیره‌سازی تنظیم نشده است" }, { status: 503 });
  }

  const raw = await request.json().catch(() => null);
  const parsed = requestSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json({ error: "درخواست آپلود معتبر نیست" }, { status: 400 });
  }

  try {
    const body = parsed.data;
    if (body.action === "init") {
      let clientId = body.clientId ?? null;
      if (body.contentId) {
        const [content] = await db
          .select({ clientId: schema.contents.clientId })
          .from(schema.contents)
          .where(eq(schema.contents.id, body.contentId));
        if (!content) return NextResponse.json({ error: "محتوا پیدا نشد" }, { status: 404 });
        clientId = content.clientId;
      }
      const mode = storageMode();
      const key = buildObjectKey(body.name, clientId);
      const uploadId = mode === "s3" ? await startS3Multipart(key, body.mime) : await startLocalMultipart(key, user.id);
      return NextResponse.json({ mode, key, uploadId, chunkSize: CHUNK_SIZE });
    }

    if (body.action === "sign") {
      if (isLocalKey(body.key)) return NextResponse.json({ error: "برای آپلود محلی نیاز به لینک S3 نیست" }, { status: 400 });
      const url = await presignS3Part(body.key, body.uploadId, body.partNumber);
      return NextResponse.json({ url });
    }

    if (body.action === "status") {
      if (body.mode === "local") {
        const meta = await readLocalUploadMeta(body.uploadId);
        if (!meta || meta.userId !== user.id || meta.key !== body.key) {
          return NextResponse.json({ exists: false, uploadedParts: [] });
        }
        return NextResponse.json({ exists: true, uploadedParts: await listLocalParts(body.uploadId) });
      }
      try {
        const parts = await listS3Parts(body.key, body.uploadId);
        return NextResponse.json({ exists: true, uploadedParts: parts.map((p) => p.partNumber) });
      } catch {
        return NextResponse.json({ exists: false, uploadedParts: [] });
      }
    }

    if (body.action === "abort") {
      if (body.mode === "local") {
        const meta = await readLocalUploadMeta(body.uploadId);
        if (meta && meta.userId === user.id) await abortLocalMultipart(body.uploadId);
      } else {
        await abortS3Multipart(body.key, body.uploadId);
      }
      return NextResponse.json({ ok: true });
    }

    // action === "complete"
    if (body.mode === "local") {
      const meta = await readLocalUploadMeta(body.uploadId);
      if (!meta || meta.userId !== user.id || meta.key !== body.key) {
        return NextResponse.json({ error: "نشست آپلود پیدا نشد" }, { status: 404 });
      }
      await completeLocalMultipart(body.uploadId, body.totalParts);
    } else {
      await completeS3Multipart(body.key, body.uploadId, body.parts);
    }

    const file = await finishUpload(user, {
      key: body.key,
      name: body.name,
      size: body.size,
      mime: body.mime,
      clientId: body.clientId ?? null,
      contentId: body.contentId ?? null,
      kind: body.kind,
    });
    return NextResponse.json({ ok: true, file: { id: file.id, name: file.name, size: file.size } });
  } catch (error) {
    if (error instanceof OpsError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[upload:multipart]", error);
    return NextResponse.json({ error: "خطا در تکمیل آپلود؛ می‌توانید دوباره ادامه دهید" }, { status: 500 });
  }
}
