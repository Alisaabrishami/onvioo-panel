"use client";

import { CheckCircle2, Circle, Clock, FastForward, Mic, Pause, Play, Rewind } from "lucide-react";
import { useRef, useState, useTransition } from "react";
import { CommentForm } from "@/components/comment-form";
import { Badge, Card } from "@/components/ui";
import type { VoiceUploadHandlers } from "@/components/voice-recorder";
import { formatTimecode } from "@/lib/content";
import { formatJalaliDateTime, toPersianDigits } from "@/lib/format";
import type { FormState } from "@/lib/forms";
import { cn } from "@/lib/utils";

export type VideoSource = {
  id: string;
  label: string;
  src: string;
  downloadHref?: string;
};

export type ThreadComment = {
  id: string;
  body: string;
  timecode: number | null;
  voiceSrc: string | null;
  internal?: boolean;
  resolvedAt: string | null;
  createdAt: string;
  author: string;
  isClient: boolean;
};

const SPEEDS = [0.75, 1, 1.25, 1.5] as const;

export function VideoReviewWorkspace({
  videos,
  comments,
  addCommentAction,
  toggleResolvedAction,
  allowInternal = false,
  voiceUpload,
  commentPlaceholder = "مثلاً: ثانیه ۱۵ لوگو کمی بزرگ‌تر شود…",
  submitLabel = "ثبت نظر",
  showCommentForm = true,
}: {
  videos: VideoSource[];
  comments: ThreadComment[];
  addCommentAction?: (state: FormState, formData: FormData) => Promise<FormState>;
  toggleResolvedAction?: (commentId: string, resolved: boolean) => Promise<void>;
  allowInternal?: boolean;
  voiceUpload?: VoiceUploadHandlers;
  commentPlaceholder?: string;
  submitLabel?: string;
  showCommentForm?: boolean;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [selectedId, setSelectedId] = useState(videos[0]?.id ?? "");
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [speed, setSpeed] = useState<number>(1);
  const [timecodeInput, setTimecodeInput] = useState("");
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const currentVideo = videos.find((v) => v.id === selectedId) ?? videos[0] ?? null;

  function seekTo(sec: number) {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(sec, duration || sec));
    void v.play().catch(() => {});
  }

  function togglePlay() {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) void v.play().catch(() => {});
    else v.pause();
  }

  function skip(delta: number) {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(v.currentTime + delta, duration || v.currentTime + delta));
  }

  function changeSpeed(next: number) {
    setSpeed(next);
    if (videoRef.current) videoRef.current.playbackRate = next;
  }

  function pinCurrentSecond() {
    const v = videoRef.current;
    const sec = Math.floor(v ? v.currentTime : currentTime);
    if (v && !v.paused) v.pause();
    const mm = Math.floor(sec / 60);
    const ss = String(sec % 60).padStart(2, "0");
    setTimecodeInput(`${mm}:${ss}`);
  }

  const timedComments = comments.filter((c) => c.timecode !== null);
  const unresolvedCount = comments.filter((c) => !c.resolvedAt).length;
  const visibleComments = onlyOpen ? comments.filter((c) => !c.resolvedAt) : comments;

  return (
    <div className="space-y-4">
      {currentVideo && (
        <Card className="p-3 sm:p-4">
          {videos.length > 1 && (
            <div className="mb-3 flex flex-wrap items-center gap-1.5">
              {videos.map((v) => (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(v.id);
                    setPlaying(false);
                    setCurrentTime(0);
                    setDuration(0);
                  }}
                  className={cn(
                    "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                    v.id === currentVideo.id ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground hover:text-foreground",
                  )}
                >
                  {v.label}
                </button>
              ))}
            </div>
          )}

          <div className="relative overflow-hidden rounded-2xl bg-black">
            <video
              key={currentVideo.id}
              ref={videoRef}
              src={currentVideo.src}
              controls
              playsInline
              preload="metadata"
              onPlay={() => setPlaying(true)}
              onPause={() => setPlaying(false)}
              onLoadedMetadata={(e) => setDuration(e.currentTarget.duration || 0)}
              onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
              className="mx-auto max-h-[65vh] w-full"
            />
          </div>

          {duration > 0 && timedComments.length > 0 && (
            <div className="mt-3">
              <div className="relative h-5 w-full rounded-full bg-muted/80 px-2">
                {timedComments.map((c) => {
                  const pct = Math.min(98, Math.max(2, ((c.timecode ?? 0) / duration) * 100));
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => seekTo(c.timecode ?? 0)}
                      style={{ left: `${pct}%` }}
                      title={`${formatTimecode(c.timecode ?? 0)} — ${c.body || "ویس"}`}
                      className={cn(
                        "absolute top-1/2 -translate-x-1/2 -translate-y-1/2 size-3 rounded-full ring-2 ring-surface transition-transform hover:scale-150",
                        c.resolvedAt ? "bg-success/70" : c.voiceSrc ? "bg-coral" : "bg-primary",
                      )}
                    />
                  );
                })}
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                روی هر نقطه رنگی کلیک کنید تا ویدیو دقیقاً به همان ثانیه برود.
              </p>
            </div>
          )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={togglePlay}
              className="inline-flex items-center gap-1 rounded-full bg-muted px-3 py-1.5 text-xs font-medium hover:bg-border-strong"
            >
              {playing ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
              {playing ? "توقف" : "پخش"}
            </button>
            <button
              type="button"
              onClick={() => skip(-5)}
              className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1.5 text-xs hover:bg-border-strong"
              title="۵ ثانیه عقب"
            >
              <Rewind className="size-3.5" />
              ۵-
            </button>
            <button
              type="button"
              onClick={() => skip(5)}
              className="inline-flex items-center gap-1 rounded-full bg-muted px-2.5 py-1.5 text-xs hover:bg-border-strong"
              title="۵ ثانیه جلو"
            >
              ۵+
              <FastForward className="size-3.5" />
            </button>
            <div className="flex items-center rounded-full bg-muted p-0.5 text-[11px]">
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => changeSpeed(s)}
                  className={cn("ltr rounded-full px-2 py-0.5 font-medium", speed === s ? "bg-primary text-primary-foreground" : "text-muted-foreground")}
                >
                  {s}x
                </button>
              ))}
            </div>
            {showCommentForm && addCommentAction && (
              <button
                type="button"
                onClick={pinCurrentSecond}
                className="mr-auto inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-3.5 py-1.5 text-xs font-semibold text-primary hover:bg-primary/25"
              >
                <Clock className="size-3.5" />
                ثبت نظر در ثانیه {formatTimecode(Math.floor(currentTime))}
              </button>
            )}
          </div>
        </Card>
      )}

      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">
            نظرها، ویس‌ها و اصلاحیه‌ها
            {comments.length > 0 && (
              <span className="mr-2 rounded-full bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">
                {toPersianDigits(comments.length)}
              </span>
            )}
          </h2>
          {toggleResolvedAction && comments.length > 0 && (
            <div className="flex items-center gap-1 rounded-full bg-muted p-0.5 text-xs">
              <button
                type="button"
                onClick={() => setOnlyOpen(false)}
                className={cn("rounded-full px-2.5 py-1", !onlyOpen ? "bg-surface font-medium shadow-sm" : "text-muted-foreground")}
              >
                همه
              </button>
              <button
                type="button"
                onClick={() => setOnlyOpen(true)}
                className={cn("rounded-full px-2.5 py-1", onlyOpen ? "bg-surface font-medium shadow-sm" : "text-muted-foreground")}
              >
                باز ({toPersianDigits(unresolvedCount)})
              </button>
            </div>
          )}
        </div>

        {visibleComments.length > 0 ? (
          <ul className="mb-4 space-y-2.5">
            {visibleComments.map((m) => (
              <li
                key={m.id}
                className={cn(
                  "rounded-2xl p-3 text-sm transition-opacity",
                  m.isClient ? "bg-primary/10" : "bg-muted/60",
                  m.resolvedAt && "opacity-60",
                )}
              >
                <div className="mb-1.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span className="flex flex-wrap items-center gap-1 font-medium text-foreground">
                    {m.author}
                    {m.isClient && <Badge tone="primary">کارفرما</Badge>}
                    {m.internal && <Badge>داخلی</Badge>}
                    {m.voiceSrc && (
                      <Badge tone="warning">
                        <Mic className="size-3" />
                        ویس
                      </Badge>
                    )}
                    {m.resolvedAt && <Badge tone="success">حل شد</Badge>}
                  </span>
                  <div className="flex items-center gap-2">
                    <span>{formatJalaliDateTime(new Date(m.createdAt))}</span>
                    {toggleResolvedAction && (
                      <button
                        type="button"
                        disabled={pendingId === m.id}
                        onClick={() => {
                          setPendingId(m.id);
                          startTransition(async () => {
                            await toggleResolvedAction(m.id, !m.resolvedAt);
                            setPendingId(null);
                          });
                        }}
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors",
                          m.resolvedAt
                            ? "bg-success/15 text-success hover:bg-success/25"
                            : "bg-surface text-muted-foreground hover:text-success",
                        )}
                        title={m.resolvedAt ? "برگرداندن به حالت باز" : "علامت زدن به عنوان انجام‌شده"}
                      >
                        {m.resolvedAt ? <CheckCircle2 className="size-3.5" /> : <Circle className="size-3.5" />}
                        {m.resolvedAt ? "انجام شد" : "حل شد؟"}
                      </button>
                    )}
                  </div>
                </div>

                {m.timecode !== null && (
                  <button
                    type="button"
                    onClick={() => seekTo(m.timecode!)}
                    className="ltr mb-1.5 inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-xs font-semibold text-primary hover:bg-primary/25"
                    title="پرش به این ثانیه از ویدیو"
                  >
                    ▶ {formatTimecode(m.timecode)}
                  </button>
                )}

                {m.body && <p className={cn("whitespace-pre-line leading-6", m.resolvedAt && "line-through")}>{m.body}</p>}
                {m.voiceSrc && <audio src={m.voiceSrc} controls preload="none" className="mt-2 h-9 w-full" />}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mb-4 text-xs text-muted-foreground">
            {onlyOpen ? "همه اصلاحیه‌ها انجام شده‌اند ✓" : "هنوز نظر یا ویسی ثبت نشده است."}
          </p>
        )}

        {showCommentForm && addCommentAction && (
          <CommentForm
            action={addCommentAction}
            allowInternal={allowInternal}
            placeholder={commentPlaceholder}
            submitLabel={submitLabel}
            timecodeValue={timecodeInput}
            onTimecodeChange={setTimecodeInput}
            voiceUpload={voiceUpload}
          />
        )}
      </Card>
    </div>
  );
}
