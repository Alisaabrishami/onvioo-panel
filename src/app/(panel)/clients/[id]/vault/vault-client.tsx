"use client";

import { CheckSquare, Eye, EyeOff, Lock, Square } from "lucide-react";
import { useState, useTransition } from "react";
import { Button, Card, Field, Input, Textarea } from "@/components/ui";
import { revealVaultSecrets, saveVaultSecrets, toggleVaultCheck, type VaultSecrets } from "./actions";

export function VaultChecklist({ clientId, text }: { clientId: string; text: string }) {
  const [, startTransition] = useTransition();
  const lines = text.split("\n").filter((l) => l.trim().length > 0);
  return (
    <ul className="space-y-2 text-sm">
      {lines.map((line, i) => {
        const done = line.startsWith("x ");
        const label = done ? line.slice(2) : line;
        return (
          <li key={i}>
            <button
              type="button"
              onClick={() => startTransition(() => toggleVaultCheck(clientId, i))}
              className="flex w-full items-start gap-2.5 rounded-xl p-2 text-start transition-colors hover:bg-muted"
            >
              {done ? (
                <CheckSquare className="mt-0.5 size-4 shrink-0 text-success" />
              ) : (
                <Square className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              )}
              <span className={done ? "text-muted-foreground line-through" : undefined}>{label}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

export function VaultSecretsPanel({
  clientId,
  hasData,
  canEncrypt,
  passwordUpdatedJalali,
}: {
  clientId: string;
  hasData: boolean;
  canEncrypt: boolean;
  passwordUpdatedJalali: string;
}) {
  const [secrets, setSecrets] = useState<VaultSecrets | null>(null);
  const [message, setMessage] = useState<{ ok?: boolean; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  function handleReveal() {
    setMessage(null);
    startTransition(async () => {
      const res = await revealVaultSecrets(clientId);
      if (res.ok) setSecrets(res.secrets);
      else setMessage({ ok: false, text: res.error });
    });
  }

  function handleSubmit(formData: FormData) {
    setMessage(null);
    startTransition(async () => {
      const res = await saveVaultSecrets(clientId, formData);
      setMessage({ ok: res.ok, text: res.message });
    });
  }

  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Lock className="size-4 text-primary" />
          <h2 className="font-semibold">خزانه رمزنگاری‌شده دسترسی‌های پیج</h2>
        </div>
        {secrets ? (
          <Button type="button" variant="outline" onClick={() => setSecrets(null)} className="h-8 px-3 text-xs">
            <EyeOff className="size-3.5" />
            مخفی کردن
          </Button>
        ) : (
          <Button type="button" disabled={pending || !canEncrypt} onClick={handleReveal} className="h-8 px-3 text-xs">
            <Eye className="size-3.5" />
            {hasData ? "نمایش و ویرایش اطلاعات محرمانه" : "ثبت اطلاعات امنیتی پیج"}
          </Button>
        )}
      </div>

      {!canEncrypt && (
        <p className="rounded-2xl bg-warning/15 p-3 text-xs text-warning">
          برای فعال شدن خزانه امن، مقدار `TOKEN_SECRET` باید در فایل `.env` سرور تنظیم شده باشد.
        </p>
      )}

      {!secrets && canEncrypt && (
        <p className="text-xs leading-6 text-muted-foreground">
          اطلاعات بازیابی، کدهای پشتیبان و دسترسی‌های پیج به صورت رمزنگاری‌شده ذخیره می‌شوند. هر بار که مدیر دکمه نمایش را بزند، زمان و نام فرد در تاریخچه زیر ثبت می‌شود.
        </p>
      )}

      {secrets && (
        <form action={handleSubmit} className="grid gap-4 sm:grid-cols-2">
          <Field label="ایمیل بازیابی پیج" htmlFor="v-email">
            <Input id="v-email" name="recoveryEmail" defaultValue={secrets.recoveryEmail} className="ltr text-right" placeholder="owner@gmail.com" />
          </Field>
          <Field label="شماره موبایل بازیابی / 2FA" htmlFor="v-phone">
            <Input id="v-phone" name="recoveryPhone" defaultValue={secrets.recoveryPhone} className="ltr text-right" placeholder="0912..." />
          </Field>
          <Field label="وضعیت تأیید دو مرحله‌ای (2FA)" htmlFor="v-2fa">
            <Input id="v-2fa" name="twoFactorNote" defaultValue={secrets.twoFactorNote} placeholder="مثلاً: Google Authenticator روی گوشی کارفرما" />
          </Field>
          <Field label="تاریخ آخرین تغییر رمز (شمسی)" htmlFor="v-date">
            <Input id="v-date" name="passwordUpdatedOn" defaultValue={passwordUpdatedJalali} className="ltr text-right" placeholder="1405/07/15" />
          </Field>
          <div className="sm:col-span-2">
            <Field label="یادداشت رمز عبور / محل نگهداری" htmlFor="v-pwd">
              <Textarea id="v-pwd" name="passwordNote" defaultValue={secrets.passwordNote} rows={2} placeholder="یادداشت امن یا رمز فعلی" />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="کدهای پشتیبان (Backup Codes)" htmlFor="v-codes">
              <Textarea id="v-codes" name="backupCodes" defaultValue={secrets.backupCodes} rows={3} className="ltr text-right font-mono text-xs" placeholder="1234 5678 ..." />
            </Field>
          </div>
          <div className="sm:col-span-2">
            <Field label="افراد دارای دسترسی به پیج" htmlFor="v-access">
              <Textarea id="v-access" name="accessList" defaultValue={secrets.accessList} rows={2} placeholder="نام افراد تیم یا کارفرما که روی گوشی خود لاگین هستند" />
            </Field>
          </div>
          <div className="flex items-center gap-3 sm:col-span-2">
            <Button type="submit" disabled={pending}>
              {pending ? "در حال ذخیره…" : "ذخیره امن در خزانه"}
            </Button>
          </div>
        </form>
      )}

      {message && <p className={message.ok ? "text-xs font-medium text-success" : "text-xs text-danger"}>{message.text}</p>}
    </Card>
  );
}
