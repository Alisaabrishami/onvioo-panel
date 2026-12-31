"use client";

import { Mic, Square, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatTimecode } from "@/lib/content";
import { putWithProgress } from "@/lib/put-upload";
import { cn } from "@/lib/utils";

export type VoiceUploadHandlers = {
  start: (input: { name: string; size: number; mime: string }) => Promise<{ ok: true; key: string; uploadUrl: string } | { ok: false; error: string }>;
  finish: (input: { name: string; size: number; mime: string; key: string }) => Promise<{ ok: true; id: string } | { ok: false; error: string }>;
};

function pickAudioMime(): string {
  if (typeof MediaRecorder === "undefined") return "audio/webm";
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]) {
    if (MediaRecorder.isTypeSupported(m)) return m;
  }
  return "";
}

export function VoiceRecorder({
  upload,
  onBusyChange,
}: {
  upload: VoiceUploadHandlers;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [recording, setRecording] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileId, setFileId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
      recorderRef.current?.stream.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function uploadBlob(blob: Blob, fileName: string) {
    setUploading(true);
    setError(null);
    onBusyChange?.(true);
    try {
      const mime = blob.type || "audio/webm";
      const file = new File([blob], fileName, { type: mime });
      const ticket = await upload.start({ name: file.name, size: file.size, mime });
      if (!ticket.ok) {
        setError(ticket.error);
        return;
      }
      await putWithProgress(ticket.uploadUrl, file, () => {});
      const done = await upload.finish({ name: file.name, size: file.size, mime, key: ticket.key });
      if (!done.ok) {
        setError(done.error);
        return;
      }
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return URL.createObjectURL(blob);
      });
      setFileId(done.id);
    } catch {
      setError("آپلود ویس ناموفق بود؛ دوباره امتحان کنید");
    } finally {
      setUploading(false);
      onBusyChange?.(false);
    }
  }

  async function startRecording() {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("ضبط مستقیم در مرورگر روی این آدرس فعال نیست (نیاز به HTTPS)؛ می‌توانید فایل صوتی انتخاب کنید.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = pickAudioMime();
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      chunksRef.current = [];
      rec.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const type = rec.mimeType || "audio/webm";
        const ext = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const blob = new Blob(chunksRef.current, { type });
        if (blob.size > 0) {
          void uploadBlob(blob, `voice-${Date.now()}.${ext}`);
        }
      };
      recorderRef.current = rec;
      rec.start();
      setRecording(true);
      setSeconds(0);
      timerRef.current = setInterval(() => setSeconds((s) => s + 1), 1000);
    } catch {
      setError("دسترسی میکروفون داده نشد؛ از دکمه فایل صوتی هم می‌توانید استفاده کنید.");
    }
  }

  function stopRecording() {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    setRecording(false);
    recorderRef.current?.stop();
  }

  function clearVoice() {
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setFileId(null);
    setSeconds(0);
    setError(null);
  }

  return (
    <div className="space-y-1.5">
      {fileId && <input type="hidden" name="voiceFileId" value={fileId} />}
      {fileId && previewUrl ? (
        <div className="flex items-center gap-2 rounded-2xl border border-primary/30 bg-primary/10 px-3 py-2">
          <audio src={previewUrl} controls className="h-8 flex-1" />
          <button
            type="button"
            onClick={clearVoice}
            className="rounded-full p-1.5 text-muted-foreground hover:bg-muted hover:text-danger"
            title="حذف ویس"
          >
            <Trash2 className="size-4" />
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          {recording ? (
            <button
              type="button"
              onClick={stopRecording}
              className="inline-flex items-center gap-1.5 rounded-full bg-danger px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Square className="size-3 fill-current" />
              توقف ضبط ({formatTimecode(seconds)})
            </button>
          ) : (
            <button
              type="button"
              disabled={uploading}
              onClick={startRecording}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary hover:text-primary",
                uploading && "opacity-50",
              )}
            >
              <Mic className="size-3.5" />
              {uploading ? "در حال ذخیره ویس…" : "ضبط ویس"}
            </button>
          )}
          {!recording && (
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
              title="انتخاب فایل صوتی از گوشی یا سیستم"
            >
              <Upload className="size-3.5" />
              فایل صوتی
            </button>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void uploadBlob(f, f.name);
              e.target.value = "";
            }}
          />
        </div>
      )}
      {error && <p className="text-xs text-danger">{error}</p>}
    </div>
  );
}
