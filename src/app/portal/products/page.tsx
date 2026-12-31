import { and, eq } from "drizzle-orm";
import { CheckCircle2, Sparkles } from "lucide-react";
import type { Metadata } from "next";
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, Textarea } from "@/components/ui";
import { db, schema } from "@/db";
import { requireClient } from "@/lib/auth/dal";
import { suggestProductsForStory } from "@/lib/instagram-workflow";
import { addPortalProduct, togglePortalProductStory } from "./actions";

export const metadata: Metadata = { title: "محصولات استوری" };

export default async function PortalProductsPage() {
  const user = await requireClient();
  const rows = await db
    .select()
    .from(schema.clientProducts)
    .where(and(eq(schema.clientProducts.clientId, user.clientId), eq(schema.clientProducts.active, true)));

  const ranked = suggestProductsForStory(rows);

  return (
    <>
      <PageHeader
        title="محصولات و انتخاب استوری"
        description="انتخاب کنید کدام محصول‌ها این هفته استوری یا تبلیغ شوند تا تیم مستقیم در برنامه بگذارد."
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-3">
          {ranked.length === 0 ? (
            <EmptyState>هنوز محصولی ثبت نشده است. از فرم کنار محصولات مهم خود را اضافه کنید.</EmptyState>
          ) : (
            ranked.map((p) => (
              <Card key={p.id} className={p.storyRequested ? "border-primary/50 bg-primary/5" : undefined}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-semibold">{p.name}</h3>
                  {p.storyRequested && <Badge tone="primary">در صف استوری تیم ✓</Badge>}
                </div>
                <p className="mt-1 flex items-center gap-1 text-xs text-primary">
                  <Sparkles className="size-3.5" />
                  {p.suggestionReason}
                </p>
                {p.price && <p className="mt-1 text-xs text-muted-foreground">قیمت / پیشنهاد: {p.price}</p>}
                {p.description && <p className="mt-1 whitespace-pre-line text-xs text-muted-foreground">{p.description}</p>}

                <form action={togglePortalProductStory.bind(null, p.id, !p.storyRequested)} className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
                  {!p.storyRequested && (
                    <Input
                      name="storyNote"
                      placeholder="نکته کوتاه (مثلاً: تخفیف ۲۰٪ تا جمعه)"
                      className="h-9 flex-1 text-xs"
                      aria-label="نکته برای استوری"
                    />
                  )}
                  <Button type="submit" variant={p.storyRequested ? "outline" : "primary"} className="h-9 px-3.5 text-xs">
                    <CheckCircle2 className="size-3.5" />
                    {p.storyRequested ? "لغو انتخاب" : "این هفته استوری شود"}
                  </Button>
                </form>
              </Card>
            ))
          )}
        </div>

        <Card className="h-fit">
          <h2 className="mb-4 font-semibold">معرفی محصول جدید</h2>
          <form action={addPortalProduct} className="space-y-3">
            <Field label="نام محصول یا خدمت" htmlFor="pp-name">
              <Input id="pp-name" name="name" required placeholder="نام محصول" />
            </Field>
            <Field label="قیمت یا تخفیف (اختیاری)" htmlFor="pp-price">
              <Input id="pp-price" name="price" placeholder="مثلاً: ۴۵۰ هزار تومان" />
            </Field>
            <Field label="توضیح کوتاه (اختیاری)" htmlFor="pp-desc">
              <Textarea id="pp-desc" name="description" rows={2} placeholder="چه نکته‌ای در استوری گفته شود؟" />
            </Field>
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" name="storyRequested" defaultChecked className="size-4" />
              همین هفته در صف استوری قرار بگیرد
            </label>
            <Button type="submit" className="w-full">ثبت محصول</Button>
          </form>
        </Card>
      </div>
    </>
  );
}
