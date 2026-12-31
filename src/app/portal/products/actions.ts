"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { db, schema } from "@/db";
import { requireClient } from "@/lib/auth/dal";
import { isUuid } from "@/lib/data";
import { notifyTeam } from "@/lib/notify";

export async function addPortalProduct(formData: FormData): Promise<void> {
  const user = await requireClient();
  const name = String(formData.get("name") ?? "").trim();
  if (name.length < 2) return;
  const price = String(formData.get("price") ?? "").trim() || null;
  const description = String(formData.get("description") ?? "").trim() || null;
  const storyRequested = formData.get("storyRequested") === "on";
  const storyNote = String(formData.get("storyNote") ?? "").trim() || null;

  await db.insert(schema.clientProducts).values({
    clientId: user.clientId,
    name,
    price,
    description,
    priority: 2,
    storyRequested,
    storyNote,
    storyRequestedAt: storyRequested ? new Date() : null,
    createdBy: user.id,
  });

  if (storyRequested) {
    await notifyTeam({
      title: `کارفرما محصول «${name}» را برای استوری اضافه کرد`,
      body: storyNote ?? undefined,
      href: `/clients/${user.clientId}/products`,
    });
  }
  revalidatePath("/portal/products");
  revalidatePath(`/clients/${user.clientId}/products`);
}

export async function togglePortalProductStory(productId: string, requested: boolean, formData: FormData): Promise<void> {
  const user = await requireClient();
  if (!isUuid(productId)) return;
  const [prod] = await db
    .select()
    .from(schema.clientProducts)
    .where(and(eq(schema.clientProducts.id, productId), eq(schema.clientProducts.clientId, user.clientId), eq(schema.clientProducts.active, true)));
  if (!prod) return;

  const storyNote = String(formData.get("storyNote") ?? "").trim() || null;
  await db
    .update(schema.clientProducts)
    .set({
      storyRequested: requested,
      storyNote: requested ? storyNote : null,
      storyRequestedAt: requested ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(eq(schema.clientProducts.id, prod.id));

  if (requested) {
    await notifyTeam({
      title: `کارفرما محصول «${prod.name}» را برای استوری انتخاب کرد`,
      body: storyNote ?? `انتخاب توسط ${user.name}`,
      href: `/clients/${user.clientId}/products`,
    });
  }
  revalidatePath("/portal/products");
  revalidatePath(`/clients/${user.clientId}/products`);
}
