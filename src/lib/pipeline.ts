import "server-only";
import { randomBytes } from "node:crypto";
import { and, asc, eq, isNotNull, ne } from "drizzle-orm";
import { db, schema } from "@/db";
import type { ContentStage } from "@/db/schema";
import { type InlineButton, appLink, linkButton } from "./bot";
import { REVIEW_TASK_KEY, autoTaskFor } from "./content";
import { notifyClient, notifyUsers } from "./notify";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export const newReviewToken = () => randomBytes(18).toString("base64url");

export async function ensureReviewToken(contentId: string): Promise<string | null> {
  const [row] = await db
    .select({ id: schema.contents.id, reviewToken: schema.contents.reviewToken })
    .from(schema.contents)
    .where(eq(schema.contents.id, contentId));
  if (!row) return null;
  if (row.reviewToken) return row.reviewToken;
  const token = newReviewToken();
  await db.update(schema.contents).set({ reviewToken: token }).where(eq(schema.contents.id, contentId));
  return token;
}

// Moves content to a stage, records the change and keeps the pipeline's
// automatic tasks in step. Returns false when the content does not exist
// or (when opts.from is given) is no longer in the expected stage.
export async function moveContentStage(
  contentId: string,
  to: ContentStage,
  userId: string | null,
  opts?: { from?: ContentStage },
): Promise<boolean> {
  const moved = await db.transaction(async (tx) => {
    const [content] = await tx
      .select()
      .from(schema.contents)
      .where(eq(schema.contents.id, contentId))
      .for("update");
    if (!content) return null;
    if (opts?.from && content.stage !== opts.from) return null;
    if (content.stage === to) return { content, reviewToken: content.reviewToken, task: null, changed: false };

    const reviewToken = to === "client_review" && !content.reviewToken ? newReviewToken() : content.reviewToken;
    await tx
      .update(schema.contents)
      .set({ stage: to, reviewToken, updatedAt: new Date() })
      .where(eq(schema.contents.id, contentId));
    await tx
      .insert(schema.contentEvents)
      .values({ contentId, userId, fromStage: content.stage, toStage: to });

    // Going back to editing starts a fresh internal-review round for the next cut
    if (to === "editing" && (content.stage === "internal_review" || content.stage === "client_review")) {
      await tx.delete(schema.contentReviews).where(eq(schema.contentReviews.contentId, contentId));
    }

    await closeStageTasks(tx, contentId);
    const auto = autoTaskFor(to, content.stage, content.title);
    let task: { title: string; assigneeId: string | null } | null = null;
    if (auto) {
      const assigneeId = auto.key === REVIEW_TASK_KEY ? await reviewerId(tx, content.assigneeId) : content.assigneeId;
      await tx.insert(schema.tasks).values({
        title: auto.title,
        autoKey: auto.key,
        contentId,
        clientId: content.clientId,
        assigneeId,
        dueAt: content.dueAt,
        createdBy: userId,
      });
      task = { title: auto.title, assigneeId };
    }
    return { content, reviewToken, task, changed: true };
  });
  if (!moved) return false;
  if (!moved.changed) return true;

  const { content, reviewToken, task } = moved;
  if (task) await notifyUsers([task.assigneeId], { title: `کار جدید: ${task.title}`, href: "/tasks" }, userId ?? undefined);
  if (to === "client_review") {
    const magicHref = reviewToken ? `/review/${reviewToken}` : `/portal/content/${content.id}`;
    const magicUrl = appLink(magicHref);
    await notifyClient(
      content.clientId,
      {
        title: `«${content.title}» آماده بررسی شماست`,
        body: magicUrl && !magicUrl.startsWith("https://") ? `مشاهده ویدیو: ${magicUrl}` : undefined,
        href: magicHref,
        buttons: reviewButtons(content.id, magicUrl),
      },
      { sms: true },
    );
  } else if (to === "published") {
    await notifyClient(content.clientId, { title: `«${content.title}» منتشر شد`, href: `/portal/content/${content.id}` });
  }
  return true;
}

// Bale/Telegram buttons; callback data stays under the 64-byte limit: a two-letter verb and a uuid
export function reviewButtons(contentId: string, reviewUrl?: string | null): InlineButton[][] {
  const rows: InlineButton[][] = [
    [{ text: "✅ تأیید", data: `ap:${contentId}` }, { text: "✏️ اصلاحیه دارم", data: `ch:${contentId}` }],
  ];
  const watch = linkButton("🎬 مشاهده ویدیو و نظر", reviewUrl);
  if (watch.length) rows.push(watch);
  return rows;
}

// The longest-standing active admin reviews; with no admin the editor does
async function reviewerId(tx: Tx, fallback: string | null): Promise<string | null> {
  const [admin] = await tx
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(and(eq(schema.users.role, "admin"), eq(schema.users.active, true)))
    .orderBy(asc(schema.users.createdAt))
    .limit(1);
  return admin?.id ?? fallback;
}

async function closeStageTasks(tx: Tx, contentId: string) {
  await tx
    .update(schema.tasks)
    .set({ status: "done", completedAt: new Date() })
    .where(
      and(
        eq(schema.tasks.contentId, contentId),
        ne(schema.tasks.status, "done"),
        // Only tasks the pipeline opened; hand-made tasks stay as they are
        isNotNull(schema.tasks.autoKey),
      ),
    );
}
