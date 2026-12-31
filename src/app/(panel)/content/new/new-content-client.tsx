"use client";

import {
  CheckCircle2,
  CloudUpload,
  ExternalLink,
  File as FileIcon,
  FileVideo,
  Image as ImageIcon,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  WifiOff,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { JalaliDateField } from "@/components/jalali-date-field";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import type { FileKind } from "@/db/schema";
import { TYPE_LABELS, formatTimecode } from "@/lib/content";
import { formatBytes, toPersianDigits } from "@/lib/format";
import { extractFilePreview, ResumableUploadTask, type UploadStatus } from "@/lib/resumable-upload";
import { formatEta, formatSpeed, inferMimeType } from "@/lib/upload-helpers";
import { cn, localId } from "@/lib/utils";
import { createContentForUpload } from "../actions";

type Option = { id: string; name: string };

type QueuedFile = {
  id: string;
  file: File;
  thumbUrl: string | null;
  durationSec: number | null;
  status: UploadStatus;
  progress: number;
  uploadedBytes: number;
  speedBps: number;
  resumed: boolean;
  error?: string;
};

const FILE_KINDS: { value: FileKind; label: string; hint: string }[] = [
  { value: "raw", label: "فایل خام ضبط", hint: "مرحله «ضبط شد»" },
  { value: "edit", label: "نسخه تدوین‌شده", hint: "مرحله «بازبینی داخلی»" },
  { value: "cover", label: "کاور / تصویر", hint: "کاور یا فایل همراه" },
];

export function NewContentClient({
  clients,
  team,
  shoots,
  initialClientId,
  initialShootId,
}: {
  clients: Option[];
  team: Option[];
  shoots: Option[];
  initialClientId: string;
  initialShootId: string;
}) {
  const router = useRouter();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const tasksRef = useRef<Map<string, ResumableUploadTask>>(new Map());
  const revokersRef = useRef<(() => void)[]>([]);

  const [fileKind, setFileKind] = useState<FileKind>("raw");
  const [files, setFiles] = useState<QueuedFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [created, setCreated] = useState<{ id: string; clientId: string; title: string } | null>(null);

  useEffect(() => {
    const revokers = revokersRef.current;
    return () => {
      for (const r of revokers) r();
    };
  }, []);

  const patchFile = (id: string, patch: Partial<QueuedFile>) =>
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));

  function startTaskFor(entry: QueuedFile, contentId: string, clientId: string, kind: FileKind) {
    const task = new ResumableUploadTask(
      entry.file,
      { clientId, contentId, kind },
      (snap) => {
        patchFile(entry.id, {
          status: snap.status,
          progress: snap.progress,
          uploadedBytes: snap.uploadedBytes,
          speedBps: snap.speedBps,
          resumed: snap.resumed,
          error: snap.error,
        });
        if (snap.status === "done") router.refresh();
      },
    );
    tasksRef.current.set(entry.id, task);
    task.start();
  }

  function addFiles(list: FileList | null) {
    if (!list) return;
    for (const file of Array.from(list)) {
      const id = localId();
      const entry: QueuedFile = {
        id,
        file,
        thumbUrl: null,
        durationSec: null,
        status: "queued",
        progress: 0,
        uploadedBytes: 0,
        speedBps: 0,
        resumed: false,
      };
      setFiles((prev) => [...prev, entry]);
      void extractFilePreview(file).then(({ thumbUrl, durationSec, revoke }) => {
        if (revoke) revokersRef.current.push(revoke);
        patchFile(id, { thumbUrl, durationSec });
      });
      if (created) {
        startTaskFor(entry, created.id, created.clientId, fileKind);
      }
    }
  }

  function removeFile(id: string) {
    const task = tasksRef.current.get(id);
    if (task) {
      void task.cancel();
      tasksRef.current.delete(id);
    }
    setFiles((prev) => prev.filter((f) => f.id !== id));
  }

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrors({});
    setMessage(null);
    setSubmitting(true);
    try {
      const formData = new FormData(e.currentTarget);
      formData.set("hasFiles", files.length > 0 ? "1" : "0");
      formData.set("fileKind", fileKind);
      if (files[0]) formData.set("firstFileName", files[0].file.name);

      const res = await createContentForUpload(formData);
      if (!res.ok) {
        setErrors(res.errors ?? {});
        setMessage(res.message ?? "لطفاً فیلدهای مشخص‌شده را بررسی کنید.");
        return;
      }

      if (files.length === 0) {
        router.push(`/content/${res.contentId}`);
        return;
      }

      setCreated({ id: res.contentId, clientId: res.clientId, title: res.title });
      for (const entry of files) {
        if (entry.status === "queued") {
          startTaskFor(entry, res.contentId, res.clientId, fileKind);
        }
      }
    } catch {
      setMessage("خطا در ثبت محتوا؛ دوباره امتحان کنید.");
    } finally {
      setSubmitting(false);
    }
  }

  const allDone = created !== null && files.every((f) => f.status === "done");

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="grid gap-4 sm:grid-cols-2">
      {!created && (
        <>
          <div className="sm:col-span-2">
            <Field label="عنوان" htmlFor="title" error={errors.title}>
              <Input
                id="title"
                name="title"
                placeholder="مثلاً ریلز معرفی منوی پاییزه (اگر فایل انتخاب کنید، اختیاری است)"
                required={files.length === 0}
              />
            </Field>
          </div>
          <Field label="مشتری" htmlFor="clientId" error={errors.clientId}>
            <Select id="clientId" name="clientId" defaultValue={initialClientId || clients[0]?.id || ""} required>
              <option value="">انتخاب کنید</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="نوع" htmlFor="type" error={errors.type}>
            <Select id="type" name="type" defaultValue="reel">
              {Object.entries(TYPE_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="مسئول (تدوینگر)" htmlFor="assigneeId" error={errors.assigneeId}>
            <Select id="assigneeId" name="assigneeId" defaultValue="">
              <option value="">بدون مسئول</option>
              {team.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="جلسه ضبط" htmlFor="shootId" error={errors.shootId}>
            <Select id="shootId" name="shootId" defaultValue={initialShootId}>
              <option value="">بدون جلسه ضبط</option>
              {shoots.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="مهلت مرحله فعلی" htmlFor="dueAt" error={errors.dueAt}>
            <JalaliDateField id="dueAt" name="dueAt" withTime />
          </Field>
          <Field label="زمان انتشار" htmlFor="publishAt" error={errors.publishAt}>
            <JalaliDateField id="publishAt" name="publishAt" withTime />
          </Field>
          <div className="sm:col-span-2">
            <Field label="کپشن" htmlFor="caption" error={errors.caption}>
              <Textarea id="caption" name="caption" rows={3} />
            </Field>
          </div>
          <Field label="هشتگ‌ها" htmlFor="hashtags" error={errors.hashtags}>
            <Input id="hashtags" name="hashtags" placeholder="#کافه #تهران" />
          </Field>
          <Field label="یادداشت داخلی" htmlFor="notes" error={errors.notes}>
            <Input id="notes" name="notes" />
          </Field>
        </>
      )}

      {/* Resumable file uploader right inside /content/new */}
      <div className="space-y-3 rounded-2xl border border-border bg-muted/30 p-4 sm:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold">
              {created ? `آپلود فایل‌های «${created.title}»` : "فایل‌های ویدیو یا تصویر (اختیاری)"}
            </p>
            <p className="text-xs text-muted-foreground">
              می‌توانید فایل خام ضبط یا نسخه تدوین‌شده را همین‌جا انتخاب کنید تا هم‌زمان آپلود شود.
            </p>
          </div>
        </div>

        {!created && (
          <div className="grid gap-2 sm:grid-cols-3">
            {FILE_KINDS.map((k) => (
              <button
                key={k.value}
                type="button"
                onClick={() => setFileKind(k.value)}
                className={cn(
                  "rounded-2xl border p-2.5 text-start transition-colors",
                  fileKind === k.value
                    ? "border-primary bg-primary/10"
                    : "border-border bg-surface/60 hover:border-border-strong",
                )}
              >
                <p className="text-xs font-semibold">{k.label}</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">{k.hint}</p>
              </button>
            ))}
          </div>
        )}

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            addFiles(e.dataTransfer.files);
          }}
          className={cn(
            "flex w-full flex-col items-center gap-1.5 rounded-2xl border-2 border-dashed border-border p-5 text-center text-sm transition-colors hover:border-primary hover:bg-primary/5",
            dragging && "border-primary bg-primary/10",
          )}
        >
          <CloudUpload className="size-7 text-primary" />
          <span className="font-semibold">
            {files.length > 0 ? "افزودن فایل‌های بیشتر" : "فایل‌های ویدیو یا عکس را بکشید اینجا یا کلیک کنید"}
          </span>
          <span className="text-xs text-muted-foreground">
            آپلود سریع و تکه‌تکه تا ۵ گیگابایت · با قابلیت ادامه خودکار در صورت قطع اینترنت
          </span>
        </button>
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = "";
          }}
        />

        {files.length > 0 && (
          <ul className="space-y-2.5">
            {files.map((it) => {
              const pct = Math.round(it.progress * 100);
              const remaining = Math.max(0, it.file.size - it.uploadedBytes);
              const eta = it.status === "uploading" ? formatEta(remaining, it.speedBps) : "";
              const mime = inferMimeType(it.file.name, it.file.type);
              const isVideo = mime.startsWith("video/");
              const isImage = mime.startsWith("image/");
              return (
                <li key={it.id} className="rounded-2xl border border-border bg-surface/60 p-3">
                  <div className="flex items-start gap-3">
                    <div className="relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-black/25">
                      {it.thumbUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={it.thumbUrl} alt={it.file.name} className="size-full object-cover" />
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
                        <p className="truncate text-xs font-semibold">{it.file.name}</p>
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
                              onClick={() => removeFile(it.id)}
                              className="rounded-full p-1 text-muted-foreground hover:text-danger"
                              title="حذف"
                            >
                              <Trash2 className="size-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {it.status === "queued" ? (
                        <p className="mt-1.5 text-[11px] text-muted-foreground">
                          آماده آپلود · {formatBytes(it.file.size)}
                        </p>
                      ) : (
                        <>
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
                          <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[11px] text-muted-foreground">
                            <span>
                              {formatBytes(it.uploadedBytes)} از {formatBytes(it.file.size)}
                            </span>
                            {it.status === "uploading" && it.speedBps > 0 && (
                              <>
                                <span>· {formatSpeed(it.speedBps)}</span>
                                {eta && <span>· {eta}</span>}
                              </>
                            )}
                            {it.status === "completing" && <span className="text-primary">· در حال تکمیل…</span>}
                            {it.status === "done" && <span className="text-success">· کامل شد ✓</span>}
                          </div>
                          {it.error && (
                            <p className={cn("mt-1 flex items-center gap-1 text-[11px]", it.status === "offline" ? "text-warning" : "text-danger")}>
                              {it.status === "offline" && <WifiOff className="size-3 shrink-0" />}
                              {it.error}
                            </p>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {allDone && created && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-success/40 bg-success/10 p-3.5 text-sm sm:col-span-2">
          <span className="flex items-center gap-2 font-semibold text-success">
            <CheckCircle2 className="size-4" />
            محتوا ثبت شد و همه فایل‌ها سالم آپلود شدند ✓
          </span>
          <Link
            href={`/content/${created.id}`}
            className="inline-flex items-center gap-1 rounded-full bg-success px-4 py-1.5 text-xs font-semibold text-ink hover:brightness-105"
          >
            <ExternalLink className="size-3.5" />
            باز کردن صفحه محتوا
          </Link>
        </div>
      )}

      {message && <p className="text-xs text-danger sm:col-span-2">{message}</p>}

      <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
        {!created ? (
          <Button type="submit" disabled={submitting}>
            <CloudUpload className="size-4" />
            {submitting
              ? "در حال ثبت…"
              : files.length > 0
                ? `ثبت محتوا و شروع آپلود (${toPersianDigits(files.length)} فایل)`
                : "ثبت محتوا"}
          </Button>
        ) : (
          <Link
            href={`/content/${created.id}`}
            className="inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-glow"
          >
            <ExternalLink className="size-4" />
            رفتن به صفحه محتوا
          </Link>
        )}
      </div>
    </form>
  );
}
