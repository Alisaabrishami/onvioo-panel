import { CloudUpload, ShieldCheck } from "lucide-react";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Logo } from "@/components/logo";
import { Badge, Card } from "@/components/ui";
import { TYPE_LABELS } from "@/lib/content";
import { resolveUploadToken } from "@/lib/guest-upload";
import { storageConfigured } from "@/lib/storage";
import { GuestUploadClient } from "./guest-upload-client";

export const metadata: Metadata = { title: "ارسال فایل برای پروژه" };

export default async function GuestUploadPage(props: PageProps<"/upload/[token]">) {
  const { token } = await props.params;
  const target = await resolveUploadToken(token);
  if (!target) notFound();

  return (
    <main className="mx-auto max-w-2xl space-y-6 p-4 md:py-10">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Logo />
          <div>
            <h1 className="text-xl font-bold">
              {target.scope === "content" ? target.contentTitle : `ارسال فایل برای پروژه ${target.clientName}`}
            </h1>
            <p className="text-xs text-muted-foreground">
              {target.scope === "content"
                ? `${target.clientName} · ${TYPE_LABELS[target.contentType]}`
                : "فایل‌های ارسالی مستقیم وارد پوشه همین پروژه می‌شوند"}
            </p>
          </div>
        </div>
        <Badge tone="primary">
          <CloudUpload className="size-3.5" />
          آپلود مستقیم
        </Badge>
      </header>

      {storageConfigured() ? (
        <Card>
          <GuestUploadClient
            token={token}
            scope={target.scope}
            targetLabel={target.contentTitle ?? target.clientName}
          />
        </Card>
      ) : (
        <Card>
          <p className="text-sm text-muted-foreground">
            آپلود فایل در حال حاضر غیرفعال است؛ لطفاً به تیم پروژه اطلاع دهید.
          </p>
        </Card>
      )}

      <p className="flex items-center justify-center gap-1.5 text-center text-xs text-muted-foreground">
        <ShieldCheck className="size-4 text-success" />
        نیازی به ورود یا نصب برنامه نیست · اگر اینترنت قطع شود، آپلود از ادامهٔ همان‌جا وصل می‌شود
      </p>
    </main>
  );
}
