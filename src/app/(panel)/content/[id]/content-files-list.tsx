"use client";

import { Download, File as FileIcon, FileVideo, Link2, User, Wand2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui";
import type { FileKind } from "@/db/schema";
import { formatBytes, formatJalaliDateTime, toPersianDigits } from "@/lib/format";
import { cn } from "@/lib/utils";

export type ContentFileItem = {
  id: string;
  name: string;
  size: number;
  mime: string;
  kind: FileKind;
  version: number | null;
  createdAt: string;
  uploaderLabel: string | null;
  isGuestUpload: boolean;
};

const KIND_LABELS: Record<FileKind, string> = {
  raw: "خام",
  edit: "تدوین",
  cover: "کاور",
  other: "سایر",
};

export function ContentFilesList({ contentId, files }: { contentId: string; files: ContentFileItem[] }) {
  const [selectedUploader, setSelectedUploader] = useState<string>("all");

  if (files.length === 0) {
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        هنوز فایلی برای این محتوا ثبت نشده است؛ از کادر بالا فایل خام یا نسخه تدوین‌شده را آپلود کنید یا لینک آپلود را برای همکاران بفرستید.
      </p>
    );
  }

  // Group counts per uploader so teams can filter when 2+ people upload for the same content
  const uploaderCounts = new Map<string, number>();
  for (const f of files) {
    const key = f.uploaderLabel || "نامشخص";
    uploaderCounts.set(key, (uploaderCounts.get(key) ?? 0) + 1);
  }
  const uploaders = [...uploaderCounts.entries()];
  const showFilter = uploaders.length >= 2;
  const visible =
    selectedUploader === "all"
      ? files
      : files.filter((f) => (f.uploaderLabel || "نامشخص") === selectedUploader);

  return (
    <div>
      {showFilter && (
        <div className="mb-3 flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedUploader("all")}
            className={cn(
              "inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors",
              selectedUploader === "all"
                ? "bg-primary text-primary-foreground"
                : "bg-muted text-muted-foreground hover:text-foreground",
            )}
          >
            همه ({toPersianDigits(files.length)})
          </button>
          {uploaders.map(([name, count]) => (
            <button
              key={name}
              type="button"
              onClick={() => setSelectedUploader(name)}
              className={cn(
                "inline-flex items-center gap-1 rounded-full px-3 py-1 text-xs font-medium transition-colors",
                selectedUploader === name
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted text-muted-foreground hover:text-foreground",
              )}
            >
              <User className="size-3" />
              {name} ({toPersianDigits(count)})
            </button>
          ))}
        </div>
      )}

      <ul className="divide-y divide-border">
        {visible.map((f) => {
          const Icon = f.mime.startsWith("video/") ? FileVideo : FileIcon;
          return (
            <li key={f.id} className="flex items-center gap-3 py-3">
              <Icon className="size-5 shrink-0 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium">
                  <Badge tone={f.kind === "edit" ? "primary" : "neutral"}>
                    {KIND_LABELS[f.kind]}
                    {f.version && ` v${toPersianDigits(f.version)}`}
                  </Badge>
                  <span className="truncate">{f.name}</span>
                </p>
                <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-muted-foreground">
                  <span>{formatBytes(f.size)}</span>
                  <span>· {formatJalaliDateTime(new Date(f.createdAt))}</span>
                  {f.uploaderLabel && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] font-medium text-foreground">
                      {f.isGuestUpload ? <Link2 className="size-3 text-primary" /> : <User className="size-3 text-muted-foreground" />}
                      {f.uploaderLabel}
                    </span>
                  )}
                </p>
              </div>
              {f.mime.startsWith("video/") && (
                <Link
                  href={`/content/${contentId}/video/${f.id}`}
                  className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs font-medium text-primary hover:bg-primary/10"
                  title="زیرنویس و کلیپ‌ساز"
                >
                  <Wand2 className="size-4" />
                  <span className="max-sm:hidden">زیرنویس و کلیپ</span>
                </Link>
              )}
              <Link
                href={`/files/${f.id}/download`}
                prefetch={false}
                className="rounded-xl p-2 text-muted-foreground hover:bg-muted hover:text-primary"
                title="دانلود"
              >
                <Download className="size-4" />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
