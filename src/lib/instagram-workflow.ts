import type { ReviewDecision } from "@/db/schema";
import { toPersianDigits } from "./format";

// ---------- 3-person internal review ----------

export type ReviewVote = { userId: string; decision: ReviewDecision };

export function reviewProgress(
  votes: ReviewVote[],
  requiredApprovals: number,
  reviewerIds: readonly string[] = [],
) {
  const required = Math.max(1, Math.min(10, Math.floor(requiredApprovals) || 3));
  const eligible = reviewerIds.length > 0 ? new Set(reviewerIds) : null;
  const scoped = eligible ? votes.filter((v) => eligible.has(v.userId)) : votes;
  const approvedIds = new Set(scoped.filter((v) => v.decision === "approved").map((v) => v.userId));
  const changesIds = new Set(scoped.filter((v) => v.decision === "changes").map((v) => v.userId));
  const target = eligible ? Math.min(required, eligible.size) : required;
  return {
    approved: approvedIds.size,
    changes: changesIds.size,
    required: target,
    readyForClient: approvedIds.size >= target && changesIds.size === 0,
  };
}

// ---------- Client product catalog & story suggestions ----------

export type ProductCandidate = {
  id: string;
  name: string;
  priority: number;
  active: boolean;
  storyRequested: boolean;
  storyNote: string | null;
  storyRequestedAt: Date | null;
  lastPromotedAt: Date | null;
};

export type SuggestedProduct<T extends ProductCandidate> = T & {
  daysSincePromoted: number | null;
  suggestionReason: string;
};

export const PRODUCT_PRIORITY_LABELS: Record<number, string> = {
  1: "عادی",
  2: "مهم",
  3: "ویژه",
};

const DAY_MS = 86_400_000;

// Ranks active products for upcoming stories: client-requested first, then high priority & staleness
export function suggestProductsForStory<T extends ProductCandidate>(
  products: T[],
  now: Date = new Date(),
): SuggestedProduct<T>[] {
  const score = (p: T) => {
    const days = p.lastPromotedAt ? Math.max(0, Math.floor((now.getTime() - p.lastPromotedAt.getTime()) / DAY_MS)) : null;
    const requestedBoost = p.storyRequested ? 10_000 : 0;
    const staleScore = days === null ? 60 : Math.min(days, 90);
    return requestedBoost + p.priority * 25 + staleScore;
  };

  return products
    .filter((p) => p.active)
    .map((p) => {
      const daysSincePromoted = p.lastPromotedAt
        ? Math.max(0, Math.floor((now.getTime() - p.lastPromotedAt.getTime()) / DAY_MS))
        : null;
      let suggestionReason: string;
      if (p.storyRequested) {
        suggestionReason = p.storyNote ? `انتخاب‌شده برای استوری · ${p.storyNote}` : "انتخاب‌شده برای استوری";
      } else if (daysSincePromoted === null) {
        suggestionReason = "تا الان استوری نشده (پیشنهاد بالا)";
      } else if (daysSincePromoted >= 14) {
        suggestionReason = `${toPersianDigits(daysSincePromoted)} روز است استوری نشده`;
      } else if (p.priority >= 3) {
        suggestionReason = "محصول ویژه";
      } else {
        suggestionReason = `${toPersianDigits(daysSincePromoted)} روز پیش استوری شده`;
      }
      return { ...p, daysSincePromoted, suggestionReason };
    })
    .sort((a, b) => score(b) - score(a));
}

// ---------- Monthly package quota tracker ----------

export type QuotaTargets = { reels: number; stories: number; shoots: number };
export type QuotaCounts = {
  reelsPublished: number;
  reelsInProgress: number;
  storiesPublished: number;
  storiesInProgress: number;
  shootsCount: number;
};

export type QuotaMetric = {
  target: number;
  done: number;
  inProgress: number;
  remaining: number;
  percent: number;
};

function metric(target: number, done: number, inProgress: number): QuotaMetric {
  const safeTarget = Math.max(0, target);
  const remaining = Math.max(0, safeTarget - done - inProgress);
  const percent = safeTarget > 0 ? Math.min(100, Math.round(((done + inProgress * 0.5) / safeTarget) * 100)) : 0;
  return { target: safeTarget, done, inProgress, remaining, percent };
}

export function computeQuotaProgress(targets: QuotaTargets, counts: QuotaCounts) {
  return {
    reels: metric(targets.reels, counts.reelsPublished, counts.reelsInProgress),
    stories: metric(targets.stories, counts.storiesPublished, counts.storiesInProgress),
    shoots: metric(targets.shoots, counts.shootsCount, 0),
    hasTargets: targets.reels > 0 || targets.stories > 0 || targets.shoots > 0,
  };
}

// ---------- Instagram page security vault ----------

export const DEFAULT_VAULT_CHECKLIST = [
  "تأیید دو مرحله‌ای (2FA) با اپ احراز هویت فعال است",
  "ایمیل بازیابی اصلی متعلق به کارفرما و تأیید شده است",
  "شماره موبایل پشتیبان روی پیج ثبت شده است",
  "کدهای پشتیبان (Backup Codes) در خزانه ذخیره شده‌اند",
  "دسترسی ادمین‌های قبلی یا افراد متفرقه بررسی و حذف شده است",
].join("\n");

export function vaultChecklistStats(text: string | null | undefined): { done: number; total: number } {
  const lines = (text ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
  const done = lines.filter((l) => l.startsWith("x ")).length;
  return { done, total: lines.length };
}

export function passwordNeedsRotation(updatedOn: string | null, now: Date = new Date(), maxDays = 90): boolean {
  if (!updatedOn) return true;
  const t = Date.parse(`${updatedOn}T00:00:00Z`);
  if (Number.isNaN(t)) return true;
  return Math.floor((now.getTime() - t) / DAY_MS) >= maxDays;
}
