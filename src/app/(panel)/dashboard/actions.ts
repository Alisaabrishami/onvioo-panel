"use server";

import { revalidatePath } from "next/cache";
import * as z from "zod";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { requireTeam } from "@/lib/auth/dal";
import { defaultContentTitle } from "@/lib/upload-helpers";

const quickSchema = z.object({
  clientId: z.uuid({ error: "مشتری / پروژه را انتخاب کنید" }),
  type: z.enum(schema.contentTypeEnum.enumValues),
  title: z.string().trim().max(120).optional(),
  firstFileName: z.string().trim().max(255).optional(),
  fileKind: z.enum(schema.fileKindEnum.enumValues).default("raw"),
  hasFiles: z.boolean().default(false),
});

export async function quickCreateContent(
  input: z.input<typeof quickSchema>,
): Promise<{ ok: true; contentId: string; title: string } | { ok: false; error: string }> {
  const user = await requireTeam();
  const parsed = quickSchema.safeParse(input);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? "اطلاعات واردشده معتبر نیست" };
  }

  const { clientId, type, fileKind, hasFiles, firstFileName } = parsed.data;
  const title = parsed.data.title && parsed.data.title.length >= 2 ? parsed.data.title : defaultContentTitle(type, firstFileName);
  const stage = !hasFiles ? "idea" : fileKind === "edit" ? "internal_review" : "shot";

  const [content] = await db
    .insert(schema.contents)
    .values({
      clientId,
      type,
      title,
      stage,
      assigneeId: user.id,
      createdBy: user.id,
    })
    .returning({ id: schema.contents.id, title: schema.contents.title, stage: schema.contents.stage });

  await db.insert(schema.contentEvents).values({ contentId: content.id, userId: user.id, toStage: content.stage });
  await audit(user.id, "create", "content", content.id, { title: content.title, via: "quick_dashboard" });
  revalidatePath("/dashboard");
  revalidatePath("/content");
  return { ok: true, contentId: content.id, title: content.title };
}
