"use client";

import { Check, Copy, Link2, RefreshCw, ShieldOff, Users } from "lucide-react";
import { useState, useTransition } from "react";

// Works on both HTTPS and plain-HTTP test servers where navigator.clipboard may be unavailable
function copyText(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => fallbackCopy(text));
  }
  return Promise.resolve(fallbackCopy(text));
}

function fallbackCopy(text: string): boolean {
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function UploadLinkCard({
  initialToken,
  description,
  onCreate,
  onDisable,
}: {
  initialToken: string | null;
  description: string;
  onCreate: (regenerate?: boolean) => Promise<{ ok: boolean; token?: string }>;
  onDisable: () => Promise<{ ok: boolean }>;
}) {
  const [token, setToken] = useState<string | null>(initialToken);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  function fullUrl(t: string): string {
    if (typeof window === "undefined") return `/upload/${t}`;
    return `${window.location.origin}/upload/${t}`;
  }

  function handleGenerate(regenerate = false) {
    startTransition(async () => {
      const res = await onCreate(regenerate);
      if (res.ok && res.token) {
        setToken(res.token);
        const ok = await copyText(fullUrl(res.token));
        if (ok) {
          setCopied(true);
          setTimeout(() => setCopied(false), 2500);
        }
      }
    });
  }

  async function handleCopy() {
    if (!token) return;
    const ok = await copyText(fullUrl(token));
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  }

  function handleDisable() {
    if (!window.confirm("با غیرفعال کردن این لینک، افرادی که لینک قبلی را دارند دیگر نمی‌توانند فایل بفرستند. ادامه؟")) {
      return;
    }
    startTransition(async () => {
      const res = await onDisable();
      if (res.ok) setToken(null);
    });
  }

  return (
    <div className="rounded-2xl border border-border bg-muted/40 p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex size-7 shrink-0 items-center justify-center rounded-xl bg-primary/15 text-primary">
            <Users className="size-4" />
          </span>
          <div>
            <p className="font-semibold text-foreground">آپلود چندنفره (لینک ارسال برای دیگران)</p>
            <p className="text-[11px] text-muted-foreground">{description}</p>
          </div>
        </div>
        {!token && (
          <button
            type="button"
            disabled={pending}
            onClick={() => handleGenerate(false)}
            className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-3 py-1.5 font-semibold text-primary transition-colors hover:bg-primary/25 disabled:opacity-50"
          >
            <Link2 className="size-3.5" />
            {pending ? "در حال ساخت…" : "ساخت و کپی لینک آپلود"}
          </button>
        )}
      </div>

      {token && (
        <div className="mt-3 space-y-2">
          <div className="flex items-center gap-2">
            <input
              type="text"
              readOnly
              value={fullUrl(token)}
              onFocus={(e) => e.currentTarget.select()}
              className="ltr min-w-0 flex-1 rounded-xl border border-border bg-surface-solid px-2.5 py-1.5 font-mono text-[11px] text-foreground outline-none"
            />
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-primary px-3 py-1.5 font-semibold text-primary-foreground hover:brightness-105"
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied ? "کپی شد" : "کپی"}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
            <span>هر کسی این لینک را داشته باشد، بدون نیاز به رمز و با نوشتن اسم خودش می‌تواند فایل بفرستد.</span>
            <div className="mr-auto flex items-center gap-2">
              <button
                type="button"
                disabled={pending}
                onClick={() => handleGenerate(true)}
                className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                title="لینک جدید بساز و قبلی را باطل کن"
              >
                <RefreshCw className="size-3" />
                تغییر لینک
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={handleDisable}
                className="inline-flex items-center gap-1 text-danger/80 hover:text-danger"
              >
                <ShieldOff className="size-3" />
                غیرفعال کردن
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
