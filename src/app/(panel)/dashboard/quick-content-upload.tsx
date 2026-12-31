"use client";

import {
  CheckCircle2,
  Clapperboard,
  CloudUpload,
  ExternalLink,
  File as FileIcon,
  FileVideo,
  Image as ImageIcon,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Button, Field, Input, Select } from "@/components/ui";
import type { ContentType, FileKind } from "@/db/schema";
import { STAGE_LABELS, TYPE_LABELS, formatTimecode } from "@/lib/content";
import { formatBytes, toPersianDigits } from "@/lib/format";
import { extractFilePreview, ResumableUploadTask, type UploadStatus } from "@/lib/resumable-upload";
import { formatEta, formatSpeed, inferMimeType } from "@/lib/upload-helpers";
import { cn, localId } from "@/lib/utils";
import { listProjectContents, quickCreateContent, type ProjectContentOption } from "./actions";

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

const CONTENT_TYPES: readonly ContentType[] = ["reel", "story", "post", "carousel", "video"];
const FILE_KINDS: { value: FileKind; label: string; hint: string }[] = [
  { value: "raw", label: "فایل خام ضبط", hint: "می‌رود به مرحله «ضبط شد»" },
  { value: "edit", label: "نسخه تدوین‌شده", hint: "می‌رود به «بازبینی داخلی»" },
  { value: "cover", label: "کاور / تصویر", hint: "کاور یا فایل همراه" },
];

export function QuickContentUploadButton({
  clients,
  defaultClientId,
  label = "ایجاد محتوا و آپلود فایل",
}: {
  clients: { id: string; name: string }[];
  defaultClientId?: string;
  label?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [clientId, setClientId] = useState(defaultClientId || clients[0]?.id || "");
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [existingContents, setExistingContents] = useState<ProjectContentOption[]>([]);
  const [loadedClientId, setLoadedClientId] = useState<string | null>(null);
  const [selectedContentId, setSelectedContentId] = useState("");
  const [type, setType] = useState<ContentType>("reel");
  const [fileKind, setFileKind] = useState<FileKind>("raw");
  const [title, setTitle] = useState("");
  const [files, setFiles] = useState<QueuedFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ id: string; title: string } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const tasksRef = useRef<Map<string, ResumableUploadTask>>(new Map());
  const revokersRef = useRef<(() => void)[]>([]);

  useEffect(() => {
    const revokers = revokersRef.current;
    return () => {
      for (const r of revokers) r();
    };
  }, []);

  // Load active contents of the chosen project when switching to "attach to existing content"
  useEffect(() => {
    if (!open || mode !== "existing" || !clientId) return;
    let alive = true;
    void listProjectContents(clientId).then((list) => {
      if (!alive) return;
      setExistingContents(list);
      setLoadedClientId(clientId);
      setSelectedContentId((prev) => (list.some((c) => c.id === prev) ? prev : (list[0]?.id ?? "")));
    });
    return () => {
      alive = false;
    };
  }, [open, mode, clientId]);

  const loadingContents = mode === "existing" && Boolean(clientId) && loadedClientId !== clientId;

  const hasActiveUpload = files.some((f) => f.status === "uploading" || f.status === "completing");

  // Lock page scroll while modal is open and allow closing with Escape
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (hasActiveUpload && !window.confirm("آپلود هنوز تمام نشده است. اگر ببندید، با انتخاب دوباره فایل‌ها از ادامه آپلود می‌شوند. بسته شود؟")) {
        return;
      }
      for (const task of tasksRef.current.values()) task.pause();
      tasksRef.current.clear();
      setFiles([]);
      setTitle("");
      setError(null);
      setCreated(null);
      setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, hasActiveUpload]);

  const patchFile = (id: string, patch: Partial<QueuedFile>) =>
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, ...patch } : f)));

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
      // If content is already created, start uploading newly added files immediately
      if (created) {
        startTaskFor(entry, created.id, clientId, fileKind);
      }
    }
  }

  function startTaskFor(entry: QueuedFile, contentId: string, cId: string, kind: FileKind) {
    const task = new ResumableUploadTask(
      entry.file,
      { clientId: cId, contentId, kind },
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

  function removeFile(id: string) {
    const task = tasksRef.current.get(id);
    if (task) {
      void task.cancel();
      tasksRef.current.delete(id);
    }
    setFiles((prev) => prev.filter((f) => f.id !== id));
  }

  async function handleStart() {
    setError(null);
    if (!clientId) {
      setError("اول پروژه / مشتری را انتخاب کنید.");
      return;
    }

    if (mode === "existing") {
      const target = existingContents.find((c) => c.id === selectedContentId);
      if (!target) {
        setError("یک محتوای موجود را انتخاب کنید یا حالت «ساخت محتوای جدید» را بزنید.");
        return;
      }
      if (files.length === 0) {
        setError("حداقل یک فایل برای آپلود انتخاب کنید.");
        return;
      }
      setCreated({ id: target.id, title: target.title });
      for (const entry of files) {
        if (entry.status === "queued") {
          startTaskFor(entry, target.id, clientId, fileKind);
        }
      }
      return;
    }

    setCreating(true);
    try {
      const res = await quickCreateContent({
        clientId,
        type,
        title: title.trim() || undefined,
        firstFileName: files[0]?.file.name,
        fileKind,
        hasFiles: files.length > 0,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setCreated({ id: res.contentId, title: res.title });
      for (const entry of files) {
        if (entry.status === "queued") {
          startTaskFor(entry, res.contentId, clientId, fileKind);
        }
      }
      router.refresh();
    } catch {
      setError("خطا در ثبت محتوا؛ دوباره امتحان کنید.");
    } finally {
      setCreating(false);
    }
  }

  function resetAndClose() {
    const active = files.some((f) => f.status === "uploading" || f.status === "completing");
    if (active && !window.confirm("آپلود هنوز تمام نشده است. اگر ببندید، با انتخاب دوباره فایل‌ها از ادامه آپلود می‌شوند. بسته شود؟")) {
      return;
    }
    for (const task of tasksRef.current.values()) task.pause();
    tasksRef.current.clear();
    setFiles([]);
    setTitle("");
    setError(null);
    setCreated(null);
    setOpen(false);
  }

  const allDone = created !== null && (files.length === 0 || files.every((f) => f.status === "done"));
  const totalBytes = files.reduce((s, f) => s + f.file.size, 0);
  const uploadedBytes = files.reduce((s, f) => s + f.uploadedBytes, 0);
  const overallPct = totalBytes > 0 ? Math.round((uploadedBytes / totalBytes) * 100) : 0;

  const modal =
    open && typeof document !== "undefined"
      ? createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="quick-upload-title"
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm md:p-6"
            onClick={(e) => {
              if (e.target === e.currentTarget) resetAndClose();
            }}
          >
            <div className="flex max-h-[90dvh] w-full max-w-2xl animate-pop flex-col rounded-[28px] border border-border-strong bg-surface-solid p-5 shadow-2xl">
            <div className="flex items-center justify-between gap-2 border-b border-border pb-3">
              <div className="flex items-center gap-2">
                <span className="flex size-9 items-center justify-center rounded-2xl bg-primary/15 text-primary">
                  <Clapperboard className="size-5" />
                </span>
                <div>
                  <h2 id="quick-upload-title" className="text-base font-bold">
                    {created ? `آپلود برای «${created.title}»` : "ایجاد سریع محتوا و آپلود فایل"}
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    پروژه و نوع محتوا را انتخاب کنید و فایل‌ها را بفرستید؛ در صورت قطع اینترنت از ادامه آپلود می‌شود.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={resetAndClose}
                aria-label="بستن"
                className="rounded-full p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto py-4 pe-1">
              {!created && (
                <>
                  {clients.length === 0 ? (
                    <p className="rounded-2xl bg-warning/15 p-3 text-xs text-warning">
                      هنوز پروژه یا مشتری‌ای ثبت نشده است. اول از بخش «مشتریان» یک مشتری اضافه کنید.
                    </p>
                  ) : (
                    <Field label="پروژه / مشتری" htmlFor="qu-client">
                      <Select id="qu-client" value={clientId} onChange={(e) => setClientId(e.target.value)}>
                        {clients.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </Select>
                    </Field>
                  )}

                  {clients.length > 0 && (
                    <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-muted/70 p-1 text-xs">
                      <button
                        type="button"
                        onClick={() => setMode("new")}
                        className={cn(
                          "rounded-xl py-2 font-semibold transition-colors",
                          mode === "new" ? "bg-surface-solid text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        ساخت محتوای جدید
                      </button>
                      <button
                        type="button"
                        onClick={() => setMode("existing")}
                        className={cn(
                          "rounded-xl py-2 font-semibold transition-colors",
                          mode === "existing" ? "bg-surface-solid text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        افزودن به محتوای موجود
                      </button>
                    </div>
                  )}

                  {mode === "existing" ? (
                    <Field label="کدام محتوا از این پروژه؟" htmlFor="qu-existing">
                      {loadingContents ? (
                        <div className="skeleton h-10 rounded-2xl" />
                      ) : existingContents.length === 0 ? (
                        <p className="rounded-2xl bg-muted/60 p-3 text-xs text-muted-foreground">
                          محتوای فعالی برای این پروژه وجود ندارد؛ تب «ساخت محتوای جدید» را انتخاب کنید.
                        </p>
                      ) : (
                        <Select
                          id="qu-existing"
                          value={selectedContentId}
                          onChange={(e) => setSelectedContentId(e.target.value)}
                        >
                          {existingContents.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.title} ({TYPE_LABELS[c.type]} · {STAGE_LABELS[c.stage]})
                            </option>
                          ))}
                        </Select>
                      )}
                    </Field>
                  ) : (
                    <div>
                      <p className="mb-1.5 text-sm font-medium">نوع محتوا</p>
                      <div className="flex flex-wrap gap-2">
                        {CONTENT_TYPES.map((t) => (
                          <button
                            key={t}
                            type="button"
                            onClick={() => setType(t)}
                            className={cn(
                              "rounded-full px-4 py-2 text-xs font-semibold transition-all",
                              type === t
                                ? "bg-primary text-primary-foreground shadow-glow"
                                : "border border-border bg-muted/60 text-muted-foreground hover:text-foreground",
                            )}
                          >
                            {TYPE_LABELS[t]}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <p className="mb-1.5 text-sm font-medium">این فایل‌ها چه هستند؟</p>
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
                              : "border-border bg-muted/40 hover:border-border-strong",
                          )}
                        >
                          <p className="text-xs font-semibold">{k.label}</p>
                          <p className="mt-0.5 text-[11px] text-muted-foreground">{k.hint}</p>
                        </button>
                      ))}
                    </div>
                  </div>

                  {mode === "new" && (
                    <Field label="موضوع یا عنوان (اختیاری)" htmlFor="qu-title">
                      <Input
                        id="qu-title"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="مثلاً: معرفی منوی جدید پاییز (خالی بگذارید از اسم فایل یا نوع محتوا نام‌گذاری می‌شود)"
                      />
                    </Field>
                  )}
                </>
              )}

              {/* Drag & Drop File Picker */}
              <div>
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
                    پشتیبانی از فایل‌های حجیم تا ۵ گیگابایت · آپلود چندتایی موازی و قابل ادامه پس از قطع نت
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
              </div>

              {/* Overall progress when uploading multiple files */}
              {created && files.length > 1 && (
                <div className="rounded-2xl bg-muted/60 px-3.5 py-2.5 text-xs">
                  <div className="mb-1.5 flex justify-between font-medium">
                    <span>پیشرفت کل ({toPersianDigits(files.filter((f) => f.status === "done").length)} از {toPersianDigits(files.length)} فایل)</span>
                    <span>{toPersianDigits(overallPct)}٪</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-muted">
                    <div className="h-full rounded-full bg-primary transition-all duration-200" style={{ width: `${overallPct}%` }} />
                  </div>
                </div>
              )}

              {/* File Preview Cards (Telegram-style) */}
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
                      <li key={it.id} className="rounded-2xl border border-border bg-muted/40 p-3">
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
                                  {it.status === "completing" && <span className="text-primary">· تکمیل و بررسی فایل…</span>}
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

              {allDone && created && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-success/40 bg-success/10 p-3.5 text-sm">
                  <span className="flex items-center gap-2 font-semibold text-success">
                    <CheckCircle2 className="size-4" />
                    {mode === "existing"
                      ? "همه فایل‌ها به این محتوا اضافه شدند ✓"
                      : `محتوا ساخته شد${files.length > 0 ? " و همه فایل‌ها سالم آپلود شدند ✓" : " ✓"}`}
                  </span>
                  <Link
                    href={`/content/${created.id}`}
                    onClick={() => setOpen(false)}
                    className="inline-flex items-center gap-1 rounded-full bg-success px-3.5 py-1.5 text-xs font-semibold text-ink hover:brightness-105"
                  >
                    <ExternalLink className="size-3.5" />
                    باز کردن صفحه محتوا
                  </Link>
                </div>
              )}

              {error && <p className="text-xs text-danger">{error}</p>}
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              {!created ? (
                <Button
                  type="button"
                  disabled={creating || clients.length === 0 || (mode === "existing" && (!selectedContentId || files.length === 0))}
                  onClick={() => void handleStart()}
                >
                  <CloudUpload className="size-4" />
                  {creating
                    ? "در حال ثبت…"
                    : mode === "existing"
                      ? `شروع آپلود (${toPersianDigits(files.length)} فایل)`
                      : files.length > 0
                        ? `ثبت محتوا و شروع آپلود (${toPersianDigits(files.length)} فایل)`
                        : "ثبت محتوا"}
                </Button>
              ) : (
                <Link
                  href={`/content/${created.id}`}
                  onClick={() => setOpen(false)}
                  className="inline-flex h-10 items-center gap-1.5 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground shadow-glow"
                >
                  <ExternalLink className="size-4" />
                  رفتن به صفحه محتوا
                </Link>
              )}
              <Button type="button" variant="ghost" onClick={resetAndClose} className="mr-auto">
                بستن
              </Button>
            </div>
          </div>
        </div>,
        document.body,
      )
      : null;

  return (
    <>
      <Button type="button" onClick={() => setOpen(true)} className="h-10 px-5 text-sm">
        <Plus className="size-4" />
        {label}
      </Button>
      {modal}
    </>
  );
}
