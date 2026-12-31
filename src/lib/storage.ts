import "server-only";
import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// Any S3-compatible store works: ArvanCloud, ParsPack, MinIO, AWS.
// When S3 is not configured yet, uploads fall back to local disk storage (/app/uploads)
// so uploading and video review work immediately out of the box.
let client: S3Client | null = null;

function s3(): S3Client {
  if (!client) {
    client = new S3Client({
      endpoint: process.env.S3_ENDPOINT,
      region: process.env.S3_REGION ?? "default",
      forcePathStyle: true,
      // Checksums only where S3 demands them: many S3-compatible stores do not
      // understand the SDK's default aws-chunked uploads and save the framing
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY ?? "",
        secretAccessKey: process.env.S3_SECRET_KEY ?? "",
      },
    });
  }
  return client;
}

function bucket(): string {
  const name = process.env.S3_BUCKET;
  if (!name) throw new Error("S3_BUCKET is not set");
  return name;
}

export function isS3Configured(): boolean {
  return Boolean(process.env.S3_ENDPOINT && process.env.S3_BUCKET && process.env.S3_ACCESS_KEY);
}

export function storageMode(): "s3" | "local" {
  return isS3Configured() ? "s3" : "local";
}

// Always available: uses S3 when configured, otherwise persistent local disk storage
export function storageConfigured(): boolean {
  return isS3Configured() || process.env.UPLOAD_LOCAL !== "0";
}

export function isLocalKey(key: string): boolean {
  return key.startsWith("local/");
}

function localRoot(): string {
  return path.resolve(process.env.UPLOAD_DIR || path.join(process.cwd(), "uploads"));
}

export function localFilePath(key: string): string {
  const rel = key.replace(/^local\//, "");
  if (!rel || rel.includes("..") || path.isAbsolute(rel)) {
    throw new Error("Invalid local file key");
  }
  const root = localRoot();
  const full = path.resolve(root, rel);
  if (!full.startsWith(`${root}${path.sep}`)) {
    throw new Error("Path outside upload directory");
  }
  return full;
}

export function buildObjectKey(fileName: string, clientId?: string | null): string {
  const safe = fileName.replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(-120) || "file";
  const month = new Date().toISOString().slice(0, 7);
  const prefix = storageMode() === "local" ? "local/" : "";
  return `${prefix}${clientId ?? "general"}/${month}/${randomUUID()}-${safe}`;
}

// ---------- Single-request presigned helpers (S3) ----------

export function presignUpload(key: string, mime: string): Promise<string> {
  return getSignedUrl(
    s3(),
    new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: mime }),
    { expiresIn: 60 * 60 },
  );
}

export function presignDownload(key: string, fileName: string): Promise<string> {
  return getSignedUrl(
    s3(),
    new GetObjectCommand({
      Bucket: bucket(),
      Key: key,
      ResponseContentDisposition: `attachment; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    }),
    { expiresIn: 10 * 60 },
  );
}

// For a <video> on the page: plays in the browser instead of downloading
export function presignView(key: string): Promise<string> {
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn: 60 * 60 });
}

// ---------- Resumable Multipart Upload (S3) ----------

export async function startS3Multipart(key: string, mime: string): Promise<string> {
  const res = await s3().send(new CreateMultipartUploadCommand({ Bucket: bucket(), Key: key, ContentType: mime }));
  if (!res.UploadId) throw new Error("Failed to initiate multipart upload");
  return res.UploadId;
}

export function presignS3Part(key: string, uploadId: string, partNumber: number): Promise<string> {
  return getSignedUrl(
    s3(),
    new UploadPartCommand({ Bucket: bucket(), Key: key, UploadId: uploadId, PartNumber: partNumber }),
    { expiresIn: 60 * 60 },
  );
}

export async function listS3Parts(key: string, uploadId: string): Promise<{ partNumber: number; etag: string }[]> {
  const out: { partNumber: number; etag: string }[] = [];
  let marker: string | undefined;
  for (let i = 0; i < 20; i++) {
    const res = await s3().send(
      new ListPartsCommand({ Bucket: bucket(), Key: key, UploadId: uploadId, PartNumberMarker: marker }),
    );
    for (const p of res.Parts ?? []) {
      if (p.PartNumber && p.ETag) out.push({ partNumber: p.PartNumber, etag: p.ETag });
    }
    if (!res.IsTruncated || !res.NextPartNumberMarker) break;
    marker = res.NextPartNumberMarker;
  }
  return out.sort((a, b) => a.partNumber - b.partNumber);
}

export async function completeS3Multipart(
  key: string,
  uploadId: string,
  clientParts: { partNumber: number; etag?: string }[],
): Promise<void> {
  // Prefer server-verified ETags from ListParts so missing CORS ExposeHeaders never breaks completion
  const listed = await listS3Parts(key, uploadId);
  const etagByPart = new Map(listed.map((p) => [p.partNumber, p.etag]));
  const parts = clientParts
    .map((p) => ({
      PartNumber: p.partNumber,
      ETag: etagByPart.get(p.partNumber) ?? p.etag,
    }))
    .filter((p): p is { PartNumber: number; ETag: string } => Boolean(p.ETag))
    .sort((a, b) => a.PartNumber - b.PartNumber);

  if (parts.length !== clientParts.length) {
    throw new Error("بعضی تکه‌های فایل هنوز کامل آپلود نشده‌اند");
  }
  await s3().send(
    new CompleteMultipartUploadCommand({
      Bucket: bucket(),
      Key: key,
      UploadId: uploadId,
      MultipartUpload: { Parts: parts },
    }),
  );
}

export async function abortS3Multipart(key: string, uploadId: string): Promise<void> {
  await s3()
    .send(new AbortMultipartUploadCommand({ Bucket: bucket(), Key: key, UploadId: uploadId }))
    .catch(() => {});
}

// ---------- Resumable Chunked Upload (Local disk fallback) ----------

function chunkDir(uploadId: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(uploadId)) throw new Error("Invalid uploadId");
  return path.join(localRoot(), ".chunks", uploadId);
}

function partFileName(partNumber: number): string {
  return `part-${String(partNumber).padStart(5, "0")}`;
}

export async function startLocalMultipart(key: string, userId: string): Promise<string> {
  const uploadId = randomUUID();
  const dir = chunkDir(uploadId);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, "meta.json"), JSON.stringify({ key, userId, createdAt: Date.now() }));
  return uploadId;
}

export async function readLocalUploadMeta(uploadId: string): Promise<{ key: string; userId: string } | null> {
  try {
    const raw = await readFile(path.join(chunkDir(uploadId), "meta.json"), "utf8");
    return JSON.parse(raw) as { key: string; userId: string };
  } catch {
    return null;
  }
}

export async function writeLocalPart(uploadId: string, partNumber: number, data: Buffer): Promise<number> {
  const dir = chunkDir(uploadId);
  const tmp = path.join(dir, `${partFileName(partNumber)}.tmp-${randomUUID().slice(0, 8)}`);
  const final = path.join(dir, partFileName(partNumber));
  await writeFile(tmp, data);
  await rename(tmp, final);
  return data.byteLength;
}

export async function listLocalParts(uploadId: string): Promise<number[]> {
  try {
    const names = await readdir(chunkDir(uploadId));
    return names
      .map((n) => /^part-(\d{5})$/.exec(n))
      .filter((m): m is RegExpExecArray => Boolean(m))
      .map((m) => Number.parseInt(m[1], 10))
      .sort((a, b) => a - b);
  } catch {
    return [];
  }
}

export async function completeLocalMultipart(uploadId: string, totalParts: number): Promise<{ key: string; size: number }> {
  const meta = await readLocalUploadMeta(uploadId);
  if (!meta) throw new Error("نشست آپلود پیدا نشد");
  const dir = chunkDir(uploadId);
  const dest = localFilePath(meta.key);
  await mkdir(path.dirname(dest), { recursive: true });
  const tmpDest = `${dest}.tmp-${randomUUID().slice(0, 8)}`;

  const out = createWriteStream(tmpDest);
  let totalBytes = 0;
  try {
    for (let i = 1; i <= totalParts; i++) {
      const p = path.join(dir, partFileName(i));
      const info = await stat(p);
      totalBytes += info.size;
      await new Promise<void>((resolve, reject) => {
        const rs = createReadStream(p);
        rs.on("error", reject);
        rs.on("end", resolve);
        rs.pipe(out, { end: false });
      });
    }
    await new Promise<void>((resolve, reject) => {
      out.on("error", reject);
      out.end(() => resolve());
    });
    await rename(tmpDest, dest);
  } catch (err) {
    out.destroy();
    await rm(tmpDest, { force: true }).catch(() => {});
    throw err;
  }
  await rm(dir, { recursive: true, force: true }).catch(() => {});
  return { key: meta.key, size: totalBytes };
}

export async function abortLocalMultipart(uploadId: string): Promise<void> {
  await rm(chunkDir(uploadId), { recursive: true, force: true }).catch(() => {});
}

// Deletes abandoned local upload chunks older than maxAgeHours so VPS disk never fills up
export async function pruneStaleLocalChunks(maxAgeHours = 48): Promise<number> {
  const root = path.join(localRoot(), ".chunks");
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return 0;
  }
  const cutoff = Date.now() - maxAgeHours * 3600_000;
  let removed = 0;
  for (const name of entries) {
    const dir = path.join(root, name);
    try {
      const info = await stat(dir);
      if (info.mtimeMs < cutoff) {
        await rm(dir, { recursive: true, force: true });
        removed++;
      }
    } catch {}
  }
  return removed;
}

// ---------- Object stat / read / write (transparently supports S3 & local) ----------

export async function storedSize(key: string): Promise<number | null> {
  if (isLocalKey(key)) {
    try {
      const info = await stat(localFilePath(key));
      return info.size;
    } catch {
      return null;
    }
  }
  try {
    const res = await s3().send(new HeadObjectCommand({ Bucket: bucket(), Key: key }));
    return res.ContentLength ?? null;
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
    if (status === 404 || status === 403) return null;
    throw error;
  }
}

export async function downloadToFile(key: string, destPath: string): Promise<void> {
  if (isLocalKey(key)) {
    await copyFile(localFilePath(key), destPath);
    return;
  }
  const res = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  if (!res.Body) throw new Error(`Empty object ${key}`);
  await pipeline(res.Body as Readable, createWriteStream(destPath));
}

export async function uploadFile(srcPath: string, key: string, mime: string): Promise<number> {
  const { size } = await stat(srcPath);
  if (isLocalKey(key)) {
    const dest = localFilePath(key);
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(srcPath, dest);
    return size;
  }
  await s3().send(
    new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: mime, ContentLength: size, Body: createReadStream(srcPath) }),
  );
  return size;
}

export async function uploadBuffer(buf: Buffer, key: string, mime: string): Promise<number> {
  if (isLocalKey(key)) {
    const dest = localFilePath(key);
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, buf);
    return buf.byteLength;
  }
  await s3().send(
    new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: mime, ContentLength: buf.byteLength, Body: buf }),
  );
  return buf.byteLength;
}
