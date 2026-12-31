"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db, schema } from "@/db";
import { audit } from "@/lib/audit";
import { requireTeam } from "@/lib/auth/dal";
import { isUuid } from "@/lib/data";

export async function addClientProduct(clientId: string, formData: FormData): Promise<void> {
  const user = await requireTeam();
  if (!isUuid(clientId)) return;
  const name = String(formData.get("name") ?? "").trim();
  if (name.length < 2) return;
  const price = String(formData.get("price") ?? "").trim() || null;
  const description = String(formData.get("description") ?? "").trim() || null;
  const priority = Math.max(1, Math.min(3, Number(formData.get("priority")) || 2));
  const [prod] = await db
    .insert(schema.clientProducts)
    .values({ clientId, name, price, description, priority, createdBy: user.id })
    .returning({ id: schema.clientProducts.id });
  await audit(user.id, "create", "product", prod.id, { clientId, name });
  revalidatePath(`/clients/${clientId}/products`);
  revalidatePath("/portal/products");
}

export async function toggleProductStory(clientId: string, productId: string, requested: boolean, formData?: FormData): Promise<void> {
  await requireTeam();
  if (!isUuid(clientId) || !isUuid(productId)) return;
  const storyNote = formData ? String(formData.get("storyNote") ?? "").trim() || null : undefined;
  await db
    .update(schema.clientProducts)
    .set({
      storyRequested: requested,
      storyRequestedAt: requested ? new Date() : null,
      ...(storyNote !== undefined ? { storyNote } : {}),
      updatedAt: new Date(),
    })
    .where(and(eq(schema.clientProducts.id, productId), eq(schema.clientProducts.clientId, clientId)));
  revalidatePath(`/clients/${clientId}/products`);
  revalidatePath(`/clients/${clientId}`);
  revalidatePath("/portal/products");
}

export async function promoteProductToBoard(clientId: string, productId: string, type: "story" | "reel"): Promise<void> {
  const user = await requireTeam();
  if (!isUuid(clientId) || !isUuid(productId)) return;
  const [prod] = await db
    .select()
    .from(schema.clientProducts)
    .where(and(eq(schema.clientProducts.id, productId), eq(schema.clientProducts.clientId, clientId)));
  if (!prod) return;

  const title = `${type === "story" ? "استوری" : "ریلز"}: ${prod.name}`;
  const notes = [prod.storyNote, prod.price ? `قیمت/پیشنهاد: ${prod.price}` : null, prod.description].filter(Boolean).join("\n") || null;

  const [content] = await db
    .insert(schema.contents)
    .values({
      clientId,
      productId: prod.id,
      title,
      type,
      stage: "idea",
      notes,
      createdBy: user.id,
    })
    .returning({ id: schema.contents.id });

  await db.insert(schema.contentEvents).values({ contentId: content.id, userId: user.id, toStage: "idea" });
  await db
    .update(schema.clientProducts)
    .set({ storyRequested: false, storyNote: null, lastPromotedAt: new Date(), updatedAt: new Date() })
    .where(eq(schema.clientProducts.id, prod.id));

  await audit(user.id, "promote_product", "content", content.id, { productId: prod.id, type });
  revalidatePath(`/clients/${clientId}/products`);
  revalidatePath("/content");
  redirect(`/content/${content.id}`);
}

export async function archiveClientProduct(clientId: string, productId: string): Promise<void> {
  const user = await requireTeam();
  if (!isUuid(clientId) || !isUuid(productId)) return;
  await db
    .update(schema.clientProducts)
    .set({ active: false, storyRequested: false, updatedAt: new Date() })
    .where(and(eq(schema.clientProducts.id, productId), eq(schema.clientProducts.clientId, clientId)));
  await audit(user.id, "archive", "product", productId, { clientId });
  revalidatePath(`/clients/${clientId}/products`);
  revalidatePath("/portal/products");
}
