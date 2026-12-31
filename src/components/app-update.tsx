"use client";

import { CheckCircle2, Info, RefreshCw, Sparkles, X } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Badge, Button } from "@/components/ui";
import { formatIsoDate, formatJalaliDateTime, toPersianDigits } from "@/lib/format";
import {
  APP_VERSION,
  BUILD_SHA,
  BUILD_TIME,
  CHANGELOG_VERSIONS,
  compareVersions,
  isUpdateAvailable,
  newerVersions,
  type VersionEntry,
} from "@/lib/version";
import { cn } from "@/lib/utils";

type RemoteInfo = {
  version: string;
  buildSha?: string;
  buildTime?: string;
  versions: VersionEntry[];
};

type UpdateContextValue = {
  currentVersion: string;
  availableVersion: string | null;
  openChangelog: () => void;
};

const UpdateContext = createContext<UpdateContextValue>({
  currentVersion: APP_VERSION,
  availableVersion: null,
  openChangelog: () => {},
});

const SEEN_VERSION_KEY = "onvioo.seen_version";
const CHECK_INTERVAL_MS = 15 * 60_000;
const VISIBILITY_COOLDOWN_MS = 60_000;
const SNOOZE_MS = 60 * 60_000;

async function applyReload() {
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {}
  window.location.reload();
}

export function AppUpdateProvider({ children }: { children: React.ReactNode }) {
  const [remote, setRemote] = useState<RemoteInfo | null>(null);
  const [barVisible, setBarVisible] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkStatus, setCheckStatus] = useState<string | null>(null);
  const [reloading, setReloading] = useState(false);
  const [justUpdatedFrom, setJustUpdatedFrom] = useState<string | null>(null);

  const lastCheckedRef = useRef<number>(0);
  const snoozeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const hasUpdate = remote ? isUpdateAvailable({ version: APP_VERSION, buildSha: BUILD_SHA }, remote) : false;
  const availableVersion = hasUpdate && remote ? remote.version : null;

  const checkForUpdates = useCallback(async (manual = false) => {
    if (manual) {
      setChecking(true);
      setCheckStatus("در حال بررسی نسخه جدید…");
    }
    lastCheckedRef.current = Date.now();
    try {
      const res = await fetch(`/api/version?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) throw new Error("failed");
      const data = (await res.json()) as RemoteInfo;
      const updateReady = isUpdateAvailable({ version: APP_VERSION, buildSha: BUILD_SHA }, data);
      if (updateReady) {
        setRemote(data);
        if (!manual) setBarVisible(true);
        setCheckStatus(`نسخه جدید ${toPersianDigits(data.version)} آماده است.`);
      } else if (manual) {
        setCheckStatus("روی آخرین نسخه هستید ✓");
      }
    } catch {
      if (manual) setCheckStatus("بررسی ناموفق بود؛ اتصال اینترنت را چک کنید.");
    } finally {
      if (manual) setChecking(false);
    }
  }, []);

  // Periodic background check (every 15 min) + when returning to the tab (after 1 min)
  useEffect(() => {
    const interval = setInterval(() => {
      void checkForUpdates(false);
    }, CHECK_INTERVAL_MS);

    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastCheckedRef.current > VISIBILITY_COOLDOWN_MS) {
        void checkForUpdates(false);
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    // Show a brief "updated to version X" toast if the user just arrived on a newer version
    const toastTimer = setTimeout(() => {
      try {
        const seen = localStorage.getItem(SEEN_VERSION_KEY);
        if (seen && compareVersions(APP_VERSION, seen) > 0) {
          setJustUpdatedFrom(seen);
        }
        localStorage.setItem(SEEN_VERSION_KEY, APP_VERSION);
      } catch {}
    }, 450);

    return () => {
      clearInterval(interval);
      clearTimeout(toastTimer);
      if (snoozeTimerRef.current) clearTimeout(snoozeTimerRef.current);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [checkForUpdates]);

  // Close dialog with Escape key
  useEffect(() => {
    if (!dialogOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDialogOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [dialogOpen]);

  function snoozeBar() {
    setBarVisible(false);
    if (snoozeTimerRef.current) clearTimeout(snoozeTimerRef.current);
    snoozeTimerRef.current = setTimeout(() => setBarVisible(true), SNOOZE_MS);
  }

  function triggerReload() {
    setReloading(true);
    void applyReload();
  }

  const openChangelog = useCallback(() => {
    setCheckStatus(null);
    setJustUpdatedFrom(null);
    setDialogOpen(true);
  }, []);

  const allVersions = remote?.versions?.length ? remote.versions : CHANGELOG_VERSIONS;
  const freshEntries = hasUpdate ? newerVersions(allVersions, APP_VERSION) : [];
  const olderEntries = hasUpdate ? allVersions.slice(freshEntries.length) : allVersions;
  const builtAtLabel = BUILD_TIME && !Number.isNaN(Date.parse(BUILD_TIME)) ? formatJalaliDateTime(new Date(BUILD_TIME)) : null;

  return (
    <UpdateContext.Provider value={{ currentVersion: APP_VERSION, availableVersion, openChangelog }}>
      {children}

      {/* Floating update banner when a newer build is live on the server */}
      {hasUpdate && barVisible && !dialogOpen && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-x-3 bottom-3 z-40 mx-auto max-w-2xl animate-rise print:hidden md:bottom-5"
        >
          <div className="glass rounded-3xl border border-primary/40 p-4 shadow-2xl">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                  <Sparkles className="size-4" />
                </span>
                <div>
                  <p className="text-sm font-bold">
                    نسخه جدید آماده است (نسخه {toPersianDigits(remote?.version ?? APP_VERSION)})
                  </p>
                  <p className="text-xs text-muted-foreground">
                    برای اعمال امکانات جدید «بروزرسانی الان» را بزنید.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={snoozeBar}
                aria-label="بستن موقت"
                className="rounded-full p-1 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>

            {freshEntries.length > 0 && (
              <ul className="mt-2.5 space-y-1 rounded-2xl bg-muted/60 px-3 py-2 text-xs leading-5">
                {freshEntries[0].changes.slice(0, 3).map((ch, idx) => (
                  <li key={idx}>• {ch}</li>
                ))}
              </ul>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button type="button" disabled={reloading} onClick={triggerReload} className="h-9 px-4 text-xs">
                <RefreshCw className={cn("size-3.5", reloading && "animate-spin")} />
                {reloading ? "در حال بروزرسانی…" : "بروزرسانی الان"}
              </Button>
              <Button type="button" variant="outline" onClick={openChangelog} className="h-9 px-3.5 text-xs">
                دیدن همه تغییرات
              </Button>
              <button
                type="button"
                onClick={snoozeBar}
                className="mr-auto text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                بعداً (یادآوری ۱ ساعت بعد)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Brief toast right after updating to a new version */}
      {justUpdatedFrom && !barVisible && !dialogOpen && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-4 z-40 max-w-sm animate-rise print:hidden"
        >
          <div className="glass flex items-center gap-2.5 rounded-full border border-success/40 py-2 pr-4 pl-2 text-xs shadow-card">
            <CheckCircle2 className="size-4 shrink-0 text-success" />
            <span>
              پنل به <strong>نسخه {toPersianDigits(APP_VERSION)}</strong> بروزرسانی شد
            </span>
            <button
              type="button"
              onClick={openChangelog}
              className="rounded-full bg-primary/15 px-2.5 py-1 font-semibold text-primary hover:bg-primary/25"
            >
              تغییرات
            </button>
            <button
              type="button"
              onClick={() => setJustUpdatedFrom(null)}
              aria-label="بستن"
              className="rounded-full p-1 text-muted-foreground hover:bg-muted"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Interactive Changelog & Update Modal (portaled to body so it always sits above cards) */}
      {dialogOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="changelog-title"
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm print:hidden"
            onClick={(e) => {
              if (e.target === e.currentTarget) setDialogOpen(false);
            }}
          >
            <div className="flex max-h-[85dvh] w-full max-w-xl animate-pop flex-col rounded-[28px] border border-border-strong bg-surface-solid p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-border pb-3">
              <div>
                <h2 id="changelog-title" className="flex items-center gap-2 text-base font-bold">
                  <Sparkles className="size-4 text-primary" />
                  نسخه‌ها و بروزرسانی پنل Onvioo
                </h2>
                <p className="mt-1 text-xs text-muted-foreground">
                  نسخه فعلی:{" "}
                  <span className="font-semibold text-foreground">{toPersianDigits(APP_VERSION)}</span>
                  {BUILD_SHA && (
                    <>
                      {" · "}کد ساخت: <span className="ltr font-mono">{BUILD_SHA}</span>
                    </>
                  )}
                  {builtAtLabel && <> · {builtAtLabel}</>}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDialogOpen(false)}
                aria-label="بستن"
                className="rounded-full p-1.5 text-muted-foreground hover:bg-muted"
              >
                <X className="size-4" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto py-4 pe-1">
              {hasUpdate && remote && (
                <div className="rounded-2xl border border-primary/40 bg-primary/10 p-3.5 text-sm">
                  <p className="font-semibold text-primary">
                    نسخه جدید ({toPersianDigits(remote.version)}) روی سرور آماده است!
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    برای دریافت امکانات و اصلاحات جدید روی دکمه «بروزرسانی الان» پایین بزنید.
                  </p>
                </div>
              )}

              {freshEntries.length > 0 && (
                <section className="space-y-2.5">
                  <h3 className="text-xs font-bold text-primary">تغییرات نسخه جدید</h3>
                  {freshEntries.map((entry) => (
                    <VersionCard key={entry.version} entry={entry} highlight />
                  ))}
                </section>
              )}

              <section className="space-y-2.5">
                {freshEntries.length > 0 && <h3 className="text-xs font-bold text-muted-foreground">نسخه‌های قبلی</h3>}
                {olderEntries.map((entry) => (
                  <VersionCard
                    key={entry.version}
                    entry={entry}
                    isCurrent={!hasUpdate && entry.version === APP_VERSION}
                  />
                ))}
              </section>
            </div>

            <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
              {hasUpdate && (
                <Button type="button" disabled={reloading} onClick={triggerReload} className="h-9 px-4 text-xs">
                  <RefreshCw className={cn("size-3.5", reloading && "animate-spin")} />
                  {reloading ? "در حال بروزرسانی…" : "بروزرسانی الان"}
                </Button>
              )}
              <Button
                type="button"
                variant={hasUpdate ? "outline" : "primary"}
                disabled={checking}
                onClick={() => void checkForUpdates(true)}
                className="h-9 px-4 text-xs"
              >
                <RefreshCw className={cn("size-3.5", checking && "animate-spin")} />
                {checking ? "در حال بررسی…" : "بررسی بروزرسانی"}
              </Button>
              {checkStatus && <span className="text-xs text-muted-foreground">{checkStatus}</span>}
              <Button type="button" variant="ghost" onClick={() => setDialogOpen(false)} className="mr-auto h-9 px-3 text-xs">
                بستن
              </Button>
            </div>
          </div>
        </div>,
          document.body,
        )}
    </UpdateContext.Provider>
  );
}

function VersionCard({
  entry,
  highlight = false,
  isCurrent = false,
}: {
  entry: VersionEntry;
  highlight?: boolean;
  isCurrent?: boolean;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border p-3.5 text-xs",
        highlight ? "border-primary/40 bg-primary/5" : "border-border bg-muted/40",
      )}
    >
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold">نسخه {toPersianDigits(entry.version)}</span>
          {highlight && <Badge tone="primary">جدید</Badge>}
          {isCurrent && <Badge tone="success">نسخه فعلی</Badge>}
        </div>
        <span className="text-muted-foreground">{formatIsoDate(entry.date)}</span>
      </div>
      <ul className="space-y-1.5 leading-6 text-foreground/90">
        {entry.changes.map((line, i) => (
          <li key={i} className="flex items-start gap-1.5">
            <span className="mt-2 size-1.5 shrink-0 rounded-full bg-primary/70" />
            <span>{line}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

// Compact pill/button shown in the panel sidebar, mobile header, and client portal
export function VersionButton({ compact = false, className }: { compact?: boolean; className?: string }) {
  const { currentVersion, availableVersion, openChangelog } = useContext(UpdateContext);
  const hasNew = Boolean(availableVersion);

  return (
    <button
      type="button"
      onClick={openChangelog}
      title={hasNew ? `بروزرسانی به نسخه ${toPersianDigits(availableVersion!)}` : `تغییرات نسخه‌ها (نسخه ${toPersianDigits(currentVersion)})`}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-full text-xs font-medium transition-colors",
        hasNew
          ? "bg-coral/20 text-coral hover:bg-coral/30"
          : "text-muted-foreground hover:bg-muted hover:text-foreground",
        compact ? "h-8 px-2.5" : "w-full justify-between px-3.5 py-1.5",
        className,
      )}
    >
      <span className="inline-flex items-center gap-1.5">
        {hasNew ? <RefreshCw className="size-3.5" /> : <Info className="size-3.5" />}
        {compact ? (
          <span>{hasNew ? `نسخه ${toPersianDigits(availableVersion!)}` : `v${toPersianDigits(currentVersion)}`}</span>
        ) : (
          <span>{hasNew ? "بروزرسانی آماده است" : "تغییرات نسخه‌ها"}</span>
        )}
      </span>
      {!compact && (
        <span className={cn("rounded-full px-2 py-0.5 text-[11px]", hasNew ? "bg-coral font-bold text-ink" : "bg-muted")}>
          نسخه {toPersianDigits(availableVersion ?? currentVersion)}
        </span>
      )}
      {compact && hasNew && <span className="size-2 animate-pulse rounded-full bg-coral" />}
    </button>
  );
}
