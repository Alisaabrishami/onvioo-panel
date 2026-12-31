import { toPersianDigits } from "./format";
import type { ContentType } from "@/db/schema";

export const CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB per part (safe for S3 min 5 MB + fast resume on Iran lines)
export const MAX_PARALLEL_PARTS = 3;

export type ChunkPlan = { partNumber: number; start: number; end: number; size: number };

export function planChunks(fileSize: number, chunkSize = CHUNK_SIZE): ChunkPlan[] {
  if (fileSize <= 0) return [];
  const total = Math.ceil(fileSize / chunkSize);
  const parts: ChunkPlan[] = [];
  for (let i = 0; i < total; i++) {
    const start = i * chunkSize;
    const end = Math.min(fileSize, start + chunkSize);
    parts.push({ partNumber: i + 1, start, end, size: end - start });
  }
  return parts;
}

export function formatSpeed(bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0) return "—";
  if (bytesPerSec >= 1024 * 1024) {
    return `${toPersianDigits((bytesPerSec / (1024 * 1024)).toFixed(1))} مگابایت/ثانیه`;
  }
  return `${toPersianDigits(Math.round(bytesPerSec / 1024))} کیلوبایت/ثانیه`;
}

export function formatEta(remainingBytes: number, bytesPerSec: number): string {
  if (!Number.isFinite(bytesPerSec) || bytesPerSec <= 0 || remainingBytes <= 0) return "";
  const secs = Math.ceil(remainingBytes / bytesPerSec);
  if (secs < 60) return `${toPersianDigits(secs)} ثانیه مانده`;
  const mins = Math.floor(secs / 60);
  const rem = secs % 60;
  if (mins < 60) {
    return rem > 0 ? `${toPersianDigits(mins)} دقیقه و ${toPersianDigits(rem)} ثانیه مانده` : `${toPersianDigits(mins)} دقیقه مانده`;
  }
  const hrs = Math.floor(mins / 60);
  return `حدود ${toPersianDigits(hrs)} ساعت مانده`;
}

export function uploadFingerprint(
  file: { name: string; size: number; lastModified: number },
  scope: string,
): string {
  return `onvioo.up:${scope}:${file.name}:${file.size}:${file.lastModified}`;
}

const TYPE_TITLE: Record<ContentType, string> = {
  reel: "ریلز",
  story: "استوری",
  post: "پست",
  carousel: "اسلاید",
  video: "ویدیو",
};

// Auto-generates a clean Persian title when the user creates content quickly without typing a topic
export function defaultContentTitle(type: ContentType, firstFileName?: string | null): string {
  if (firstFileName) {
    const cleaned = firstFileName
      .replace(/\.[^.]+$/, "")
      .replace(/[_-]+/g, " ")
      .trim();
    if (cleaned.length >= 2 && !/^(img|vid|mov|dsc|pxl|whatsapp|telegram)\s*\d+$/i.test(cleaned)) {
      return cleaned.slice(0, 80);
    }
  }
  return `${TYPE_TITLE[type]} جدید`;
}
