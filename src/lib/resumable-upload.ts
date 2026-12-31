"use client";

import type { FileKind } from "@/db/schema";
import { CHUNK_SIZE, MAX_PARALLEL_PARTS, inferMimeType, planChunks, uploadFingerprint } from "./upload-helpers";

export type UploadStatus = "queued" | "uploading" | "paused" | "offline" | "completing" | "done" | "error" | "cancelled";

export type UploadSnapshot = {
  status: UploadStatus;
  progress: number;
  uploadedBytes: number;
  totalBytes: number;
  speedBps: number;
  resumed: boolean;
  error?: string;
  fileId?: string;
};

export type ResumableTarget = {
  clientId?: string | null;
  contentId?: string | null;
  kind?: FileKind;
  // Set when uploading through a public shareable multi-uploader link (/upload/[token])
  guest?: {
    token: string;
    uploaderName: string;
  };
};

type SavedSession = {
  mode: "s3" | "local";
  key: string;
  uploadId: string;
  chunkSize: number;
};

// Extracts a crisp local thumbnail and video duration right in the browser before upload finishes
export function extractFilePreview(file: File): Promise<{ thumbUrl: string | null; durationSec: number | null; revoke?: () => void }> {
  const mime = inferMimeType(file.name, file.type);
  if (mime.startsWith("image/")) {
    const url = URL.createObjectURL(file);
    return Promise.resolve({ thumbUrl: url, durationSec: null, revoke: () => URL.revokeObjectURL(url) });
  }
  if (!mime.startsWith("video/")) {
    return Promise.resolve({ thumbUrl: null, durationSec: null });
  }
  return new Promise((resolve) => {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    let settled = false;

    const finish = (thumbUrl: string | null, durationSec: number | null) => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(objectUrl);
      video.removeAttribute("src");
      video.load();
      resolve({ thumbUrl, durationSec });
    };

    const timer = setTimeout(() => finish(null, Number.isFinite(video.duration) ? Math.round(video.duration) : null), 4500);

    video.onloadedmetadata = () => {
      const dur = Number.isFinite(video.duration) ? Math.round(video.duration) : null;
      const seekTime = dur && dur > 2 ? Math.min(1.5, dur / 4) : 0;
      try {
        video.currentTime = seekTime;
      } catch {
        clearTimeout(timer);
        finish(null, dur);
      }
    };

    video.onseeked = () => {
      clearTimeout(timer);
      const dur = Number.isFinite(video.duration) ? Math.round(video.duration) : null;
      try {
        const w = 240;
        const h = video.videoWidth > 0 ? Math.max(120, Math.round((video.videoHeight / video.videoWidth) * w)) : 240;
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(video, 0, 0, w, h);
          finish(canvas.toDataURL("image/jpeg", 0.72), dur);
          return;
        }
      } catch {}
      finish(null, dur);
    };

    video.onerror = () => {
      clearTimeout(timer);
      finish(null, null);
    };

    video.src = objectUrl;
  });
}

function readSaved(fp: string): SavedSession | null {
  try {
    const raw = localStorage.getItem(fp);
    return raw ? (JSON.parse(raw) as SavedSession) : null;
  } catch {
    return null;
  }
}

function writeSaved(fp: string, s: SavedSession) {
  try {
    localStorage.setItem(fp, JSON.stringify(s));
  } catch {}
}

function clearSaved(fp: string) {
  try {
    localStorage.removeItem(fp);
  } catch {}
}

async function postJson<T>(url: string, payload: Record<string, unknown>): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error || `خطای ${res.status}`);
  return data;
}

function putChunk(
  url: string,
  blob: Blob,
  contentType: string | null,
  onProgress: (loaded: number) => void,
  registerXhr: (xhr: XMLHttpRequest) => void,
): Promise<{ etag?: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    registerXhr(xhr);
    xhr.open("PUT", url);
    if (contentType) xhr.setRequestHeader("Content-Type", contentType);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        const etag = xhr.getResponseHeader("etag") ?? xhr.getResponseHeader("ETag") ?? undefined;
        resolve({ etag });
      } else {
        reject(new Error(`HTTP ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error("network"));
    xhr.onabort = () => reject(new Error("aborted"));
    xhr.send(blob);
  });
}

// Telegram-style resumable parallel multipart uploader: survives network drops, pauses, and reloads
export class ResumableUploadTask {
  private session: SavedSession | null = null;
  private fingerprint: string;
  private status: UploadStatus = "queued";
  private completedParts = new Map<number, string | undefined>();
  private inFlightLoaded = new Map<number, number>();
  private activeXhrs = new Set<XMLHttpRequest>();
  private chunkSize = CHUNK_SIZE;
  private resumed = false;
  private paused = false;
  private cancelled = false;
  private speedBps = 0;
  private lastSampleTime = 0;
  private lastSampleBytes = 0;
  private onlineListener: (() => void) | null = null;
  private offlineListener: (() => void) | null = null;

  constructor(
    public readonly file: File,
    private target: ResumableTarget,
    private onUpdate: (snap: UploadSnapshot) => void,
  ) {
    const scope = target.guest
      ? `guest:${target.guest.token.slice(0, 12)}:${target.kind ?? "raw"}`
      : `${target.contentId ?? target.clientId ?? "general"}:${target.kind ?? "other"}`;
    this.fingerprint = uploadFingerprint(file, scope);
  }

  private multipartEndpoint(): string {
    return this.target.guest ? "/api/uploads/guest/multipart" : "/api/uploads/multipart";
  }

  private guestFields(): Record<string, unknown> {
    return this.target.guest
      ? { token: this.target.guest.token, uploaderName: this.target.guest.uploaderName }
      : {};
  }

  private totalUploadedBytes(): number {
    const parts = planChunks(this.file.size, this.chunkSize);
    let total = 0;
    for (const p of parts) {
      if (this.completedParts.has(p.partNumber)) total += p.size;
      else total += Math.min(p.size, this.inFlightLoaded.get(p.partNumber) ?? 0);
    }
    return Math.min(this.file.size, total);
  }

  private emit(extra?: { error?: string; fileId?: string }) {
    const uploadedBytes = this.status === "done" ? this.file.size : this.totalUploadedBytes();
    const now = performance.now();
    if (this.status === "uploading") {
      if (this.lastSampleTime === 0) {
        this.lastSampleTime = now;
        this.lastSampleBytes = uploadedBytes;
      } else if (now - this.lastSampleTime >= 500) {
        const deltaBytes = Math.max(0, uploadedBytes - this.lastSampleBytes);
        const deltaSec = (now - this.lastSampleTime) / 1000;
        const instant = deltaSec > 0 ? deltaBytes / deltaSec : 0;
        this.speedBps = this.speedBps > 0 ? this.speedBps * 0.65 + instant * 0.35 : instant;
        this.lastSampleTime = now;
        this.lastSampleBytes = uploadedBytes;
      }
    } else {
      this.speedBps = 0;
      this.lastSampleTime = 0;
    }

    const progress = this.file.size > 0 ? Math.min(1, uploadedBytes / this.file.size) : 1;
    this.onUpdate({
      status: this.status,
      progress,
      uploadedBytes,
      totalBytes: this.file.size,
      speedBps: this.speedBps,
      resumed: this.resumed,
      ...extra,
    });
  }

  private attachNetworkWatchers() {
    if (this.onlineListener || typeof window === "undefined") return;
    this.offlineListener = () => {
      if (this.status === "uploading") {
        this.abortInFlight();
        this.status = "offline";
        this.emit({ error: "اینترنت قطع شد؛ به محض وصل شدن خودکار ادامه می‌دهد" });
      }
    };
    this.onlineListener = () => {
      if (this.status === "offline" && !this.paused && !this.cancelled) {
        void this.run();
      }
    };
    window.addEventListener("offline", this.offlineListener);
    window.addEventListener("online", this.onlineListener);
  }

  private detachNetworkWatchers() {
    if (typeof window === "undefined") return;
    if (this.onlineListener) window.removeEventListener("online", this.onlineListener);
    if (this.offlineListener) window.removeEventListener("offline", this.offlineListener);
    this.onlineListener = null;
    this.offlineListener = null;
  }

  private abortInFlight() {
    for (const xhr of this.activeXhrs) xhr.abort();
    this.activeXhrs.clear();
    this.inFlightLoaded.clear();
  }

  start() {
    this.paused = false;
    this.cancelled = false;
    this.attachNetworkWatchers();
    void this.run();
  }

  pause() {
    if (this.status !== "uploading" && this.status !== "offline") return;
    this.paused = true;
    this.abortInFlight();
    this.status = "paused";
    this.emit();
  }

  resume() {
    if (this.cancelled || this.status === "done") return;
    this.paused = false;
    this.attachNetworkWatchers();
    void this.run();
  }

  async cancel() {
    this.cancelled = true;
    this.paused = true;
    this.abortInFlight();
    this.detachNetworkWatchers();
    clearSaved(this.fingerprint);
    const s = this.session;
    this.status = "cancelled";
    this.emit();
    if (s) {
      await postJson(this.multipartEndpoint(), {
        ...this.guestFields(),
        action: "abort",
        mode: s.mode,
        key: s.key,
        uploadId: s.uploadId,
      }).catch(() => {});
    }
  }

  private async ensureSession(): Promise<SavedSession> {
    if (this.session) return this.session;

    const cached = readSaved(this.fingerprint);
    if (cached) {
      const st = await postJson<{ exists: boolean; uploadedParts: number[] }>(this.multipartEndpoint(), {
        ...this.guestFields(),
        action: "status",
        mode: cached.mode,
        key: cached.key,
        uploadId: cached.uploadId,
      }).catch(() => ({ exists: false, uploadedParts: [] }));
      if (st.exists) {
        this.session = cached;
        this.chunkSize = cached.chunkSize;
        for (const p of st.uploadedParts) this.completedParts.set(p, undefined);
        if (st.uploadedParts.length > 0) this.resumed = true;
        return cached;
      }
      clearSaved(this.fingerprint);
    }

    const init = await postJson<SavedSession>(this.multipartEndpoint(), {
      ...this.guestFields(),
      action: "init",
      name: this.file.name,
      size: this.file.size,
      mime: inferMimeType(this.file.name, this.file.type),
      clientId: this.target.clientId ?? null,
      contentId: this.target.contentId ?? null,
      kind: this.target.kind,
    });
    this.session = init;
    this.chunkSize = init.chunkSize;
    writeSaved(this.fingerprint, init);
    return init;
  }

  private async uploadSinglePart(session: SavedSession, partNumber: number, start: number, end: number) {
    const slice = this.file.slice(start, end);
    const maxRetries = 5;
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      if (this.paused || this.cancelled) throw new Error("aborted");
      if (typeof navigator !== "undefined" && !navigator.onLine) throw new Error("offline");
      try {
        let targetUrl: string;
        let contentType: string | null = null;
        if (session.mode === "s3") {
          const signed = await postJson<{ url: string }>(this.multipartEndpoint(), {
            ...this.guestFields(),
            action: "sign",
            key: session.key,
            uploadId: session.uploadId,
            partNumber,
          });
          targetUrl = signed.url;
        } else {
          targetUrl = this.target.guest
            ? `/api/uploads/guest/part?token=${encodeURIComponent(this.target.guest.token)}&uploadId=${encodeURIComponent(session.uploadId)}&partNumber=${partNumber}`
            : `/api/uploads/part?uploadId=${encodeURIComponent(session.uploadId)}&partNumber=${partNumber}`;
          contentType = "application/octet-stream";
        }
        const res = await putChunk(
          targetUrl,
          slice,
          contentType,
          (loaded) => {
            this.inFlightLoaded.set(partNumber, loaded);
            this.emit();
          },
          (xhr) => {
            this.activeXhrs.add(xhr);
            xhr.addEventListener("loadend", () => this.activeXhrs.delete(xhr));
          },
        );
        this.inFlightLoaded.delete(partNumber);
        this.completedParts.set(partNumber, res.etag);
        this.emit();
        return;
      } catch (err) {
        this.inFlightLoaded.delete(partNumber);
        if (this.paused || this.cancelled) throw new Error("aborted");
        if (typeof navigator !== "undefined" && !navigator.onLine) throw new Error("offline");
        if (attempt === maxRetries - 1) throw err;
        await new Promise((r) => setTimeout(r, Math.min(8000, 1000 * 2 ** attempt)));
      }
    }
  }

  private async run() {
    if (this.paused || this.cancelled || this.status === "done") return;
    if (this.file.size <= 0) {
      this.status = "error";
      this.emit({ error: "فایل خالی است (حجم صفر بایت)" });
      return;
    }
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      this.status = "offline";
      this.emit({ error: "اینترنت قطع است؛ به محض وصل شدن ادامه می‌دهد" });
      return;
    }

    this.status = "uploading";
    this.emit();

    try {
      const session = await this.ensureSession();
      const parts = planChunks(this.file.size, this.chunkSize);
      const pending = parts.filter((p) => !this.completedParts.has(p.partNumber));

      let cursor = 0;
      const worker = async () => {
        while (cursor < pending.length) {
          if (this.paused || this.cancelled) return;
          const next = pending[cursor++];
          await this.uploadSinglePart(session, next.partNumber, next.start, next.end);
        }
      };

      const concurrency = Math.min(MAX_PARALLEL_PARTS, Math.max(1, pending.length));
      await Promise.all(Array.from({ length: concurrency }, () => worker()));

      if (this.paused || this.cancelled) return;

      this.status = "completing";
      this.emit();

      const completed = await postJson<{ ok: true; file: { id: string } }>(this.multipartEndpoint(), {
        ...this.guestFields(),
        action: "complete",
        mode: session.mode,
        key: session.key,
        uploadId: session.uploadId,
        totalParts: parts.length,
        parts: parts.map((p) => ({ partNumber: p.partNumber, etag: this.completedParts.get(p.partNumber) })),
        name: this.file.name,
        size: this.file.size,
        mime: inferMimeType(this.file.name, this.file.type),
        clientId: this.target.clientId ?? null,
        contentId: this.target.contentId ?? null,
        kind: this.target.kind,
      });

      clearSaved(this.fingerprint);
      this.detachNetworkWatchers();
      this.status = "done";
      this.emit({ fileId: completed.file.id });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      if (this.cancelled || this.paused || msg === "aborted") return;
      if (msg === "offline" || msg === "network" || (typeof navigator !== "undefined" && !navigator.onLine)) {
        this.status = "offline";
        this.emit({ error: "اینترنت قطع شد؛ به محض وصل شدن خودکار ادامه می‌دهد (تکه‌های قبلی حفظ شدند)" });
        return;
      }
      this.status = "error";
      this.emit({ error: msg || "آپلود متوقف شد؛ با زدن «ادامه» از همین‌جا ادامه پیدا می‌کند" });
    }
  }
}
