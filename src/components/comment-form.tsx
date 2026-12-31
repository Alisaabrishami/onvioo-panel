"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Button, Input, Textarea } from "@/components/ui";
import { VoiceRecorder, type VoiceUploadHandlers } from "@/components/voice-recorder";
import type { FormState } from "@/lib/forms";

export function CommentForm({
  action,
  allowInternal = false,
  placeholder = "نظر یا اصلاحیه…",
  submitLabel = "ثبت نظر",
  timecodeValue,
  onTimecodeChange,
  voiceUpload,
}: {
  action: (state: FormState, formData: FormData) => Promise<FormState>;
  // Team view: lets a comment be hidden from the client
  allowInternal?: boolean;
  placeholder?: string;
  submitLabel?: string;
  // Controlled timecode synced with the video player when present
  timecodeValue?: string;
  onTimecodeChange?: (value: string) => void;
  voiceUpload?: VoiceUploadHandlers;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [resetCount, setResetCount] = useState(0);
  const [lastState, setLastState] = useState(state);
  const ref = useRef<HTMLFormElement>(null);

  // Reset controlled inputs and remount VoiceRecorder when submission succeeds
  if (state !== lastState) {
    setLastState(state);
    if (state.ok) {
      setResetCount((c) => c + 1);
    }
  }

  useEffect(() => {
    if (state.ok) {
      ref.current?.reset();
      onTimecodeChange?.("");
    }
  }, [state, onTimecodeChange]);
  const e = state.errors ?? {};
  const controlled = timecodeValue !== undefined;

  return (
    <form ref={ref} action={formAction} className="space-y-2.5">
      <Textarea name="body" placeholder={placeholder} defaultValue={state.ok ? "" : state.values?.body} rows={2} aria-label="متن نظر" />
      {e.body && <p className="text-xs text-danger">{e.body[0]}</p>}
      {voiceUpload && <VoiceRecorder key={resetCount} upload={voiceUpload} onBusyChange={setVoiceBusy} />}
      <div className="flex flex-wrap items-center gap-2">
        {controlled ? (
          <Input
            name="timecode"
            placeholder="ثانیه ۰:۱۵"
            value={timecodeValue}
            onChange={(ev) => onTimecodeChange?.(ev.target.value)}
            className="ltr w-28 text-center"
            aria-label="زمان در ویدیو"
          />
        ) : (
          <Input
            name="timecode"
            placeholder="ثانیه ۰:۱۵"
            defaultValue={state.ok ? "" : state.values?.timecode}
            className="ltr w-28 text-center"
            aria-label="زمان در ویدیو"
          />
        )}
        {allowInternal && (
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" name="internal" className="size-3.5" />
            فقط تیم ببیند
          </label>
        )}
        <Button type="submit" disabled={pending || voiceBusy} className="mr-auto">
          {pending ? "در حال ارسال…" : submitLabel}
        </Button>
      </div>
      {e.timecode && <p className="text-xs text-danger">{e.timecode[0]}</p>}
      {state.message && <p className="text-xs text-danger">{state.message}</p>}
    </form>
  );
}
