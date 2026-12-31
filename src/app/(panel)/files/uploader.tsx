"use client";

import { CheckCircle2, CloudUpload, File as FileIcon, FileVideo, Image as ImageIcon, Pause, Play, RefreshCw, WifiOff, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui";
import type { FileKind } from "@/db/schema";
import { formatTimecode } from "@/lib/content";
import { formatBytes, toPersianDigits } from "@/lib/format";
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

const KIND_LABELS: Record<FileKind, string> = {
  raw: "فایل خام ضبط‌شده",
  edit: "نسخه تدوین‌شده",
  cover: "کاور",
  other: "سایر",
};

export function Uploader({
  clients,
  fixedClientId,
  contentId,
  defaultKind = "edit",
  hideKindPicker = false,
  onAllComplete,
}: {
  clients?: { id: string; name: string }[];
  fixedClientId?: string;
  contentId?: string;
  defaultKind?: FileKind;
  hideKindPicker?: boolean;
  onAllComplete?: () => void;
}) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const tasksRef = useRef<Map<string, ResumableUploadTask>>(new Map());
  const doneIdsRef = useRef<Set<string>>(new Set());
  const revokersRef = useRef<(() => void)[]>([]);
  const [clientId, setClientId] = useState(fixedClientId ?? "");
  const [kind, setKind] = useState<FileKind>(defaultKind);
  const [items, setItems] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    const revokers = revokersRef.current;
    return () => {
      for (const r of revokers) r();
    };
  }, []);

  const patchItem = (id: string, patch: Partial<UploadItem>) =>
    setItems((prev) => prev.map((it) => (it.id === id ? { ...it, ...patch } : it)));

  function enqueueFile(file: File) {
    const id = localId();
    const initial: UploadItem = {
      id,
      name: file.name,
      size: file.size,
      mime: inferMimeType(file.name, file.type),
      status: "uploading",
      progress: 0,
      uploadedBytes: 0,
      speedBps: 0,
      resumed: false,
      thumbUrl: null,
      durationSec: null,
    };
    setItems((prev) => [initial, ...prev]);

    void extractFilePreview(file).then(({ thumbUrl, durationSec, revoke }) => {
      if (revoke) revokersRef.current.push(revoke);
      patchItem(id, { thumbUrl, durationSec });
    });

    const task = new ResumableUploadTask(
      file,
      {
        clientId: fixedClientId ?? (clientId || null),
        contentId: contentId ?? null,
        kind: contentId ? kind : undefined,
      },
      (snap) => {
        patchItem(id, {
          status: snap.status,
          progress: snap.progress,
          uploadedBytes: snap.uploadedBytes,
          speedBps: snap.speedBps,
          resumed: snap.resumed,
          error: snap.error,
        });
        if (snap.status === "done") {
          doneIdsRef.current.add(id);
          router.refresh();
          const allDone = [...tasksRef.current.keys()].every((k) => doneIdsRef.current.has(k));
          if (allDone) onAllComplete?.();
        }
      },
    );
    tasksRef.current.set(id, task);
    task.start();
  }

  function handleFiles(list: FileList | null) {
    if (list) Array.from(list).forEach(enqueueFile);
  }

  function removeItem(id: string) {
    const task = tasksRef.current.get(id);
    if (task) {
      void task.cancel();
      tasksRef.current.delete(id);
    }
    doneIdsRef.current.delete(id);
    setItems((prev) => prev.filter((it) => it.id !== id));
  }

  return (
    <div className="space-y-3">
      {contentId && !hideKindPicker && (
        <Select value={kind} onChange={(e) => setKind(e.target.value as FileKind)} aria-label="نوع فایل">
          {Object.entries(KIND_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </Select>
      )}
      {clients && !fixedClientId && (
        <Select value={clientId} onChange={(e) => setClientId(e.target.value)} aria-label="مشتری">
          <option value="">بدون مشتری (فایل عمومی)</option>
          {clients.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
      )}
      <button
        type="button"
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        className={cn(
          "flex w-full flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-border p-6 text-center text-sm text-muted-foreground transition-colors hover:border-primary hover:text-primary",
          dragging && "border-primary bg-primary/5 text-primary",
        )}
      >
        <CloudUpload className="size-8" />
        <span className="font-medium text-foreground">ریلز، استوری یا فایل‌های خود را اینجا بکشید یا انتخاب کنید</span>
        <span className="text-xs text-muted-foreground">
          آپلود تکه‌تکه و سریع (تا ۵ گیگابایت) · در صورت قطع اینترنت از ادامه خودش آپلود می‌شود
        </span>
      </button>
      <input
        ref={inputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          handleFiles(e.target.files);
          e.target.value = "";
        }}
      />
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
                  {/* Instant local thumbnail preview */}
                  <div className="relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-black/20">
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
                            className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                            title="توقف موقت"
                          >
                            <Pause className="size-3.5" />
                          </button>
                        )}
                        {(it.status === "paused" || it.status === "error" || it.status === "offline") && (
                          <button
                            type="button"
                            onClick={() => tasksRef.current.get(it.id)?.resume()}
                            className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary hover:bg-primary/25"
                            title="ادامه آپلود"
                          >
                            {it.status === "error" ? <RefreshCw className="size-3" /> : <Play className="size-3" />}
                            ادامه
                          </button>
                        )}
                        {it.status !== "done" && (
                          <button
                            type="button"
                            onClick={() => removeItem(it.id)}
                            className="rounded-full p-1 text-muted-foreground hover:bg-muted hover:text-danger"
                            title="لغو آپلود"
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

                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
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
                      {it.status === "completing" && <span className="text-primary">· در حال تکمیل و بررسی سلامت فایل…</span>}
                      {it.status === "paused" && <span className="text-warning">· متوقف شده (تکه‌های قبلی محفوظ است)</span>}
                      {it.status === "done" && <span className="text-success">· آپلود کامل و سالم ثبت شد ✓</span>}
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
