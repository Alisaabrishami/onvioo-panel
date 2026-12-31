import { and, eq } from "drizzle-orm";
import { ArrowRight, Clapperboard, Sparkles, Trash2, Video } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Badge, Button, Card, EmptyState, Field, Input, PageHeader, Select, Textarea } from "@/components/ui";
import { db, schema } from "@/db";
import { requireTeam } from "@/lib/auth/dal";
import { isUuid } from "@/lib/data";
import { formatJalaliDate } from "@/lib/format";
import { PRODUCT_PRIORITY_LABELS, suggestProductsForStory } from "@/lib/instagram-workflow";
import { addClientProduct, archiveClientProduct, promoteProductToBoard, toggleProductStory } from "./actions";

export const metadata: Metadata = { title: "محصولات و صف استوری" };

export default async function ClientProductsPage(props: PageProps<"/clients/[id]/products">) {
  await requireTeam();
  const { id } = await props.params;
  if (!isUuid(id)) notFound();

  const [client] = await db.select().from(schema.clients).where(eq(schema.clients.id, id));
  if (!client) notFound();

  const rows = await db
    .select()
    .from(schema.clientProducts)
    .where(and(eq(schema.clientProducts.clientId, id), eq(schema.clientProducts.active, true)));

  const ranked = suggestProductsForStory(rows);

  return (
    <>
      <PageHeader
        title={`محصولات و صف استوری · ${client.name}`}
        description="کارفرما یا تیم محصولاتی که باید استوری یا ریلز شوند را انتخاب می‌کنند؛ سیستم هم پیشنهاد می‌دهد."
        actions={
          <Link href={`/clients/${id}`} className="inline-flex items-center gap-1 rounded-full border border-border px-3.5 py-1.5 text-sm hover:bg-muted">
            <ArrowRight className="size-4" />
            صفحه مشتری
          </Link>
        }
      />

      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-3">
          {ranked.length === 0 ? (
            <EmptyState>هنوز محصولی ثبت نشده است. از فرم کنار اولین محصول کارفرما را اضافه کنید.</EmptyState>
          ) : (
            ranked.map((p) => (
              <Card key={p.id} className={p.storyRequested ? "border-primary/50 bg-primary/5" : undefined}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-semibold">{p.name}</h3>
                      <Badge tone={p.priority === 3 ? "warning" : "neutral"}>{PRODUCT_PRIORITY_LABELS[p.priority] ?? "مهم"}</Badge>
                      {p.storyRequested && <Badge tone="primary">در صف استوری</Badge>}
                    </div>
                    <p className="mt-1 flex items-center gap-1 text-xs text-primary">
                      <Sparkles className="size-3.5" />
                      {p.suggestionReason}
                    </p>
                    {p.price && <p className="mt-1 text-xs text-muted-foreground">قیمت / پیشنهاد: {p.price}</p>}
                    {p.description && <p className="mt-1 whitespace-pre-line text-xs text-muted-foreground">{p.description}</p>}
                    {p.lastPromotedAt && (
                      <p className="mt-1 text-[11px] text-muted-foreground">آخرین انتشار: {formatJalaliDate(p.lastPromotedAt)}</p>
                    )}
                  </div>
                  <form action={archiveClientProduct.bind(null, id, p.id)}>
                    <button type="submit" className="rounded-full p-1.5 text-muted-foreground hover:bg-muted hover:text-danger" title="حذف محصول">
                      <Trash2 className="size-4" />
                    </button>
                  </form>
                </div>

                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
                  <form action={promoteProductToBoard.bind(null, id, p.id, "story")}>
                    <Button type="submit" className="h-8 px-3 text-xs">
                      <Clapperboard className="size-3.5" />
                      ساخت کارت استوری در بورد
                    </Button>
                  </form>
                  <form action={promoteProductToBoard.bind(null, id, p.id, "reel")}>
                    <Button type="submit" variant="outline" className="h-8 px-3 text-xs">
                      <Video className="size-3.5" />
                      ساخت ریلز در بورد
                    </Button>
                  </form>
                  <form action={toggleProductStory.bind(null, id, p.id, !p.storyRequested)} className="mr-auto">
                    <button type="submit" className="text-xs text-muted-foreground hover:text-primary hover:underline">
                      {p.storyRequested ? "برداشتن از صف" : "گذاشتن در صف استوری"}
                    </button>
                  </form>
                </div>
              </Card>
            ))
          )}
        </div>

        <Card className="h-fit">
          <h2 className="mb-4 font-semibold">افزودن محصول / خدمت جدید</h2>
          <form action={addClientProduct.bind(null, id)} className="space-y-3">
            <Field label="نام محصول یا خدمت" htmlFor="p-name">
              <Input id="p-name" name="name" required placeholder="مثلاً: لاته فندقی ویژه" />
            </Field>
            <Field label="قیمت یا پیشنهاد فروش (اختیاری)" htmlFor="p-price">
              <Input id="p-price" name="price" placeholder="مثلاً: ۲۰٪ تخفیف تا آخر هفته" />
            </Field>
            <Field label="اولویت تبلیغ" htmlFor="p-priority">
              <Select id="p-priority" name="priority" defaultValue="2">
                <option value="3">ویژه (پیشنهاد اول)</option>
                <option value="2">مهم</option>
                <option value="1">عادی</option>
              </Select>
            </Field>
            <Field label="توضیح یا نکته برای استوری (اختیاری)" htmlFor="p-desc">
              <Textarea id="p-desc" name="description" rows={3} placeholder="ویژگی مهم یا زاویه پیشنهادی…" />
            </Field>
            <Button type="submit" className="w-full">ثبت محصول</Button>
          </form>
        </Card>
      </div>
    </>
  );
}
