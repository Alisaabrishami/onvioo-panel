"use client";

import { CheckCircle2, Copy, ExternalLink, RotateCcw, Users } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { Badge, Button, Card, Input } from "@/components/ui";
import type { ContentStage, ReviewDecision } from "@/db/schema";
import { toPersianDigits } from "@/lib/format";
import { generateReviewLink, submitInternalReview } from "../actions";

export type ReviewRow = {
  userId: string;
  userName: string;
  decision: ReviewDecision;
  note: string | null;
};

export function InternalReviewPanel({
  contentId,
  stage,
  currentUserId,
  reviews,
  requiredApprovals,
  reviewToken,
}: {
  contentId: string;
  stage: ContentStage;
  currentUserId: string;
  reviews: ReviewRow[];
  requiredApprovals: number;
  reviewToken: string | null;
}) {
  const [note, setNote] = useState("");
  const [showChangesBox, setShowChangesBox] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [token, setToken] = useState(reviewToken);
  const [copied, setCopied] = useState(false);
  const [pending, startTransition] = useTransition();

  const approvedCount = reviews.filter((r) => r.decision === "approved").length;
  const myVote = reviews.find((r) => r.userId === currentUserId);

  function vote(decision: "approved" | "changes") {
    setStatusMsg(null);
    startTransition(async () => {
      const res = await submitInternalReview(contentId, decision, note);
      setStatusMsg(res.message ?? (res.ok ? "ثبت شد" : "ثبت نشد"));
      if (res.ok) {
        setNote("");
        setShowChangesBox(false);
      }
    });
  }

  function copyMagicLink() {
    startTransition(async () => {
      let current = token;
      if (!current) {
        const res = await generateReviewLink(contentId);
        if (!res.ok || !res.token) return;
        current = res.token;
        setToken(current);
      }
      const url = `${window.location.origin}/review/${current}`;
      try {
        await navigator.clipboard.writeText(url);
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
      } catch {
        setStatusMsg(`لینک ارسال به کارفرما: ${url}`);
      }
    });
  }

  return (
    <Card className="space-y-4 border-primary/25">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Users className="size-4 text-primary" />
          <h2 className="font-semibold">داوری داخلی تیم و ارسال به کارفرما</h2>
        </div>
        <Badge tone={approvedCount >= requiredApprovals ? "success" : "warning"}>
          {toPersianDigits(approvedCount)} از {toPersianDigits(requiredApprovals)} تأیید
        </Badge>
      </div>

      <p className="text-xs leading-5 text-muted-foreground">
        وقتی {toPersianDigits(requiredApprovals)} نفر از تیم این ویدیو را تأیید کنند، سیستم خودش آن را به مرحله «منتظر تأیید مشتری» می‌برد و لینک مشاهده را در تلگرام/بله برای کارفرما می‌فرستد.
      </p>

      {reviews.length > 0 && (
        <ul className="space-y-1.5 text-xs">
          {reviews.map((r) => (
            <li key={r.userId} className="flex items-center justify-between rounded-xl bg-muted/60 px-3 py-2">
              <span className="font-medium">{r.userName}</span>
              <Badge tone={r.decision === "approved" ? "success" : "danger"}>
                {r.decision === "approved" ? "تأیید کرد ✓" : "نیاز به اصلاح"}
              </Badge>
            </li>
          ))}
        </ul>
      )}

      {stage === "internal_review" && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={pending || myVote?.decision === "approved"}
              onClick={() => vote("approved")}
              className="bg-success hover:bg-success/90"
            >
              <CheckCircle2 className="size-4" />
              {myVote?.decision === "approved" ? "شما تأیید کرده‌اید ✓" : "تأیید من ✓"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending}
              onClick={() => setShowChangesBox((v) => !v)}
            >
              <RotateCcw className="size-4" />
              برگشت برای اصلاح
            </Button>
          </div>
          {showChangesBox && (
            <div className="space-y-2 rounded-2xl border border-border p-3">
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="بنویسید چه چیزی باید اصلاح شود…"
                aria-label="دلیل برگشت برای اصلاح"
              />
              <Button type="button" variant="danger" disabled={pending} onClick={() => vote("changes")}>
                ثبت و برگشت به تدوین
              </Button>
            </div>
          )}
        </div>
      )}

      <div className="border-t border-border pt-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" disabled={pending} onClick={copyMagicLink}>
            <Copy className="size-3.5" />
            {copied ? "لینک کپی شد ✓" : "کپی لینک مشاهده کارفرما (بدون ورود)"}
          </Button>
          {token && (
            <Link
              href={`/review/${token}`}
              target="_blank"
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
            >
              <ExternalLink className="size-3.5" />
              پیش‌نمایش لینک
            </Link>
          )}
        </div>
      </div>

      {statusMsg && <p className="text-xs font-medium text-primary">{statusMsg}</p>}
    </Card>
  );
}
