import { describe, expect, it } from "vitest";
import {
  DEFAULT_VAULT_CHECKLIST,
  computeQuotaProgress,
  passwordNeedsRotation,
  reviewProgress,
  suggestProductsForStory,
  vaultChecklistStats,
} from "./instagram-workflow";

describe("3-person internal review", () => {
  it("becomes ready for client only when required approvals are met with no changes requested", () => {
    expect(
      reviewProgress(
        [
          { userId: "u1", decision: "approved" },
          { userId: "u2", decision: "approved" },
        ],
        3,
      ),
    ).toEqual({ approved: 2, changes: 0, required: 3, readyForClient: false });

    expect(
      reviewProgress(
        [
          { userId: "u1", decision: "approved" },
          { userId: "u2", decision: "approved" },
          { userId: "u3", decision: "approved" },
        ],
        3,
      ),
    ).toEqual({ approved: 3, changes: 0, required: 3, readyForClient: true });

    expect(
      reviewProgress(
        [
          { userId: "u1", decision: "approved" },
          { userId: "u2", decision: "approved" },
          { userId: "u3", decision: "approved" },
          { userId: "u4", decision: "changes" },
        ],
        3,
      ).readyForClient,
    ).toBe(false);
  });
});

describe("product story suggestions", () => {
  const now = new Date("2026-10-20T12:00:00Z");

  it("ranks client-requested products first, then stale/high-priority products, skipping archived", () => {
    const ranked = suggestProductsForStory(
      [
        { id: "1", name: "تازه تبلیغ‌شده", priority: 1, active: true, storyRequested: false, storyNote: null, storyRequestedAt: null, lastPromotedAt: new Date("2026-10-19T12:00:00Z") },
        { id: "2", name: "قدیمی ویژه", priority: 3, active: true, storyRequested: false, storyNote: null, storyRequestedAt: null, lastPromotedAt: null },
        { id: "3", name: "درخواست کارفرما", priority: 1, active: true, storyRequested: true, storyNote: "تخفیف ۲۰٪", storyRequestedAt: now, lastPromotedAt: now },
        { id: "4", name: "آرشیو", priority: 3, active: false, storyRequested: true, storyNote: null, storyRequestedAt: null, lastPromotedAt: null },
      ],
      now,
    );
    expect(ranked.map((p) => p.id)).toEqual(["3", "2", "1"]);
    expect(ranked[0].suggestionReason).toContain("تخفیف ۲۰٪");
    expect(ranked[1].suggestionReason).toContain("تا الان استوری نشده");
  });
});

describe("monthly quota progress", () => {
  it("tracks published, in-progress, and remaining targets", () => {
    const q = computeQuotaProgress(
      { reels: 12, stories: 30, shoots: 2 },
      { reelsPublished: 6, reelsInProgress: 3, storiesPublished: 10, storiesInProgress: 5, shootsCount: 1 },
    );
    expect(q.hasTargets).toBe(true);
    expect(q.reels.remaining).toBe(3);
    expect(q.stories.remaining).toBe(15);
    expect(q.shoots.remaining).toBe(1);
  });
});

describe("page security vault helpers", () => {
  it("counts checked checklist items and flags stale passwords", () => {
    const lines = DEFAULT_VAULT_CHECKLIST.split("\n");
    expect(vaultChecklistStats(DEFAULT_VAULT_CHECKLIST)).toEqual({ done: 0, total: lines.length });
    const ticked = [`x ${lines[0]}`, `x ${lines[1]}`, ...lines.slice(2)].join("\n");
    expect(vaultChecklistStats(ticked)).toEqual({ done: 2, total: lines.length });

    const now = new Date("2026-10-20T00:00:00Z");
    expect(passwordNeedsRotation(null, now)).toBe(true);
    expect(passwordNeedsRotation("2026-09-01", now)).toBe(false);
    expect(passwordNeedsRotation("2026-05-01", now)).toBe(true);
  });
});
