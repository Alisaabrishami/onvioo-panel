"use client";

import {
  CheckCircle2,
  CloudUpload,
  File as FileIcon,
  FileVideo,
  Image as ImageIcon,
  Pause,
  Play,
  RefreshCw,
  User,
  WifiOff,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Field, Input } from "@/components/ui";
import type { FileKind } from "@/db/schema";
import { formatTimecode } from "@/lib/content";
import { formatBytes, toPersianDigits } from "@/lib/format";
import { normalizeUploaderName } from "@/lib/guest-upload-helpers";
import { extractFilePreview, ResumableUploadTask, type UploadStatus } from "@/lib/resumable-upload";
import { formatEta, formatSpeed, inferMimeType } from "@/lib/upload-helpers";
import { cn, localId } from "@/lib/utils";

type UploadItem = {
  id: string;
  name: string;
  size: number;
  mime: string;
  status: UploadStatus;
  progress: number;
  uploadedBytes: number;
  speedBps: number;
  resumed: boolean;
  error?: string;
  thumbUrl: string | null;
  durationSec: number | null;
};

const NAME_STORAGE_KEY = "onvioo.guest_uploader_name";

const KINDS: { value: FileKind; label: string; hint: string }[] = [
  { value: "raw", label: "فایل خام ضبط", hint: "ویدیو یا عکس خام دوربین" },
  { value: "edit", label: "نسخه تدوین‌شده", hint: "خروجی ادیت و تدوین" },
  { value: "cover", label: "کاور / تصویر", hint: "کاور ریلز یا طرح گرافیکی" },
  { value: "other", label: "سایر فایل‌ها", hint: "موسیقی، متن یا فایل همراه" },
];

export function GuestUploadClient({
  token,
  scope,
  targetLabel,
}: {
  token: string;
  scope: "content" | "client";
  targetLabel: string;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const tasksRef = useRef<Map<string, ResumableUploadTask>>(new Map());
  const revokersRef = useRef<(() => void)[]>([]);

  const [uploaderName, setUploaderName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [kind, setKind] = useState<FileKind>(scope === "content" ? "raw" : "other");
  const [items, setItems] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      try {
        const saved = localStorage.getItem(NAME_STORAGE_KEY);
        if (saved) setUploaderName(saved);
      } catch {}
    }, 0);
    const revokers = revokersRef.current;
    return () => {
      clearTimeout(timer);
      for (const r of revokers) r();
    };
  }, []);

  const patchItem = (id: string, patch: Partial<UploadItem>) =>
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));

  function enqueueFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    const cleanName = normalizeUploaderName(uploaderName);
    if (!cleanName) {
      setNameError("اول نام خود را بنویسید تا مشخص شود این فایل‌ها را چه کسی فرستاده است.");
      return;
    }
    setNameError(null);
    try {
      localStorage.setItem(NAME_STORAGE_KEY, cleanName);
    } catch {}

    for (const file of Array.from(list)) {
      const id = localId();
      const mime = inferMimeType(file.name, file.type);
      const entry: UploadItem = {
        id,
        name: file.name,
        size: file.size,
        mime,
        status: "uploading",
        progress: 0,
        uploadedBytes: 0,
        speedBps: 0,
        resumed: false,
        thumbUrl: null,
        durationSec: null,
      };
      setItems((prev) => [entry, ...prev]);

      void extractFilePreview(file).then(({ thumbUrl, durationSec, revoke }) => {
        if (revoke) revokersRef.current.push(revoke);
        patchItem(id, { thumbUrl, durationSec });
      });

      const task = new ResumableUploadTask(
        file,
        { kind, guest: { token, uploaderName: cleanName } },
        (snap) => {
          patchItem(id, {
            status: snap.status,
            progress: snap.progress,
            uploadedBytes: snap.uploadedBytes,
            speedBps: snap.speedBps,
            resumed: snap.resumed,
            error: snap.error,
          });
        },
      );
      tasksRef.current.set(id, task);
      task.start();
    }
  }

  function removeItem(id: string) {
    const task = tasksRef.current.get(id);
    if (task) {
      void task.cancel();
      tasksRef.current.delete(id);
    }
    setItems((prev) => prev.filter((it) => it.id !== id));
  }

  const doneCount = items.filter((i) => i.status === "done").length;

  return (
    <div className="space-y-5">
      <Field label="نام شما (یا نقش شما در این پروژه)" htmlFor="guest-uploader-name" error={nameError ?? undefined}>
        <div className="relative">
          <User className="pointer-events-none absolute top-1/2 right-3.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="guest-uploader-name"
            value={uploaderName}
            onChange={(e) => {
              setUploaderName(e.target.value);
              if (nameError) setNameError(null);
            }}
            placeholder="مثلاً: رضا (دوربین ۲) یا سارا تدوینگر"
            className="pr-10"
          />
        </div>
      </Field>

      <div>
        <p className="mb-1.5 text-sm font-medium">نوع فایل‌هایی که می‌فرستید</p>
        <div className="grid gap-2 sm:grid-cols-2">
          {KINDS.map((k) => (
            <button
              key={k.value}
              type="button"
              onClick={() => setKind(k.value)}
              className={cn(
                "rounded-2xl border p-2.5 text-start transition-colors",
                kind === k.value
                  ? "border-primary bg-primary/10"
                  : "border-border bg-muted/40 hover:border-border-strong",
              )}
            >
              <p className="text-xs font-semibold">{k.label}</p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">{k.hint}</p>
            </button>
          ))}
        </div>
      </div>

      <div>
        <button
          type="button"
          onClick={() => {
            if (!normalizeUploaderName(uploaderName)) {
              setNameError("اول نام خود را بالا بنویسید تا فایل‌ها به نام شما ثبت شود.");
              return;
            }
            inputRef.current?.click();
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            enqueueFiles(e.dataTransfer.files);
          }}
          className={cn(
            "flex w-full flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-border p-7 text-center text-sm transition-colors hover:border-primary hover:bg-primary/5",
            dragging && "border-primary bg-primary/10",
          )}
        >
          <CloudUpload className="size-9 text-primary" />
          <span className="font-semibold">فایل‌های خود را بکشید اینجا یا کلیک کنید</span>
          <span className="text-xs text-muted-foreground">
            ارسال مستقیم برای «{targetLabel}» · تا ۵ گیگابایت برای هر فایل · قابل ادامه پس از قطع اینترنت
          </span>
        </button>
        <input
          ref={inputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            enqueueFiles(e.target.files);
            e.target.value = "";
          }}
        />
      </div>

      {doneCount > 0 && (
        <div className="flex items-center gap-2 rounded-2xl border border-success/40 bg-success/10 px-4 py-3 text-xs font-semibold text-success">
          <CheckCircle2 className="size-4 shrink-0" />
          {toPersianDigits(doneCount)} فایل با موفقیت ثبت شد و به تیم پروژه اطلاع داده شد ✓
        </div>
      )}

      {items.length > 0 && (
        <ul className="space-y-2.5">
          {items.map((it) => {
            const pct = Math.round(it.progress * 100);
            const remaining = Math.max(0, it.size - it.uploadedBytes);
            const eta = it.status === "uploading" ? formatEta(remaining, it.speedBps) : "";
            const isVideo = it.mime.startsWith("video/");
            const isImage = it.mime.startsWith("image/");
            return (
              <li key={it.id} className="rounded-2xl border border-border bg-muted/40 p-3 text-sm">
                <div className="flex items-start gap-3">
                  <div className="relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-black/25">
                    {it.thumbUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={it.thumbUrl} alt={it.name} className="size-full object-cover" />
                    ) : isVideo ? (
                      <FileVideo className="size-6 text-primary" />
                    ) : isImage ? (
                      <ImageIcon className="size-6 text-primary" />
                    ) : (
                      <FileIcon className="size-6 text-muted-foreground" />
                    )}
                    {it.durationSec !== null && (
                      <span className="ltr absolute right-1 bottom-1 rounded bg-black/75 px-1 text-[10px] font-medium text-white">
                        {formatTimecode(it.durationSec)}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-semibold">{it.name}</p>
                      <div className="flex shrink-0 items-center gap-1">
                        {it.status === "uploading" && (
                          <button
                            type="button"
                            onClick={() => tasksRef.current.get(it.id)?.pause()}
                            className="rounded-full p-1 text-muted-foreground hover:bg-muted"
                            title="توقف موقت"
                          >
                            <Pause className="size-3.5" />
                          </button>
                        )}
                        {(it.status === "paused" || it.status === "error" || it.status === "offline") && (
                          <button
                            type="button"
                            onClick={() => tasksRef.current.get(it.id)?.resume()}
                            className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary"
                          >
                            {it.status === "error" ? <RefreshCw className="size-3" /> : <Play className="size-3" />}
                            ادامه
                          </button>
                        )}
                        {it.status !== "done" && (
                          <button
                            type="button"
                            onClick={() => removeItem(it.id)}
                            className="rounded-full p-1 text-muted-foreground hover:text-danger"
                            title="لغو"
                          >
                            <X className="size-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="mt-2 flex items-center gap-2">
                      <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn(
                            "h-full rounded-full transition-all duration-200",
                            it.status === "done"
                              ? "bg-success"
                              : it.status === "error"
                                ? "bg-danger"
                                : it.status === "paused" || it.status === "offline"
                                  ? "bg-warning"
                                  : "bg-primary",
                          )}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="w-10 text-left text-xs font-semibold">
                        {it.status === "done" ? <CheckCircle2 className="mr-auto size-4 text-success" /> : `${toPersianDigits(pct)}٪`}
                      </span>
                    </div>

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                      <span>
                        {formatBytes(it.uploadedBytes)} از {formatBytes(it.size)}
                      </span>
                      {it.resumed && it.status !== "done" && <span className="text-primary">· ادامه از قبل</span>}
                      {it.status === "uploading" && it.speedBps > 0 && (
                        <>
                          <span>· {formatSpeed(it.speedBps)}</span>
                          {eta && <span>· {eta}</span>}
                        </>
                      )}
                      {it.status === "completing" && <span className="text-primary">· در حال ثبت نهایی…</span>}
                      {it.status === "done" && <span className="text-success">· سالم رسید ✓</span>}
                    </div>

                    {it.error && (
                      <p className={cn("mt-1 flex items-center gap-1 text-[11px]", it.status === "offline" ? "text-warning" : "text-danger")}>
                        {it.status === "offline" && <WifiOff className="size-3 shrink-0" />}
                        {it.error}
                      </p>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
