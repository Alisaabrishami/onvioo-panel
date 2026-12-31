import "server-only";
import type { schema } from "@/db";
import { appUrl } from "@/lib/payment";
import { isLocalKey, isS3Configured, presignDownload, presignView } from "@/lib/storage";

type FileRow = typeof schema.files.$inferSelect;

// A file with short-lived links: viewUrl plays or shows it, downloadUrl saves it
export async function fileView(file: FileRow, withLinks = true) {
  const { key, ...rest } = file;
  if (!withLinks) return { ...rest, viewUrl: null, downloadUrl: null };
  if (isLocalKey(key)) {
    const base = appUrl();
    return {
      ...rest,
      viewUrl: `${base}/files/${file.id}/download?inline=1`,
      downloadUrl: `${base}/files/${file.id}/download`,
    };
  }
  const links = isS3Configured();
  return {
    ...rest,
    viewUrl: links ? await presignView(key) : null,
    downloadUrl: links ? await presignDownload(key, file.name) : null,
  };
}
