import type { Metadata } from "next";
import { Card, PageHeader } from "@/components/ui";
import { requireTeam } from "@/lib/auth/dal";
import { clientOptions, isUuid, shootOptions, teamOptions } from "@/lib/data";
import { NewContentClient } from "./new-content-client";

export const metadata: Metadata = { title: "محتوای جدید" };

export default async function NewContentPage(props: PageProps<"/content/new">) {
  await requireTeam();
  const sp = await props.searchParams;
  const [clients, team, shoots] = await Promise.all([clientOptions(), teamOptions(), shootOptions()]);
  const shootId = isUuid(sp.shoot) ? sp.shoot : "";
  const clientId = isUuid(sp.client) ? sp.client : "";

  return (
    <>
      <PageHeader title="محتوای جدید" description="ایده و جزئیات را ثبت کنید و در صورت نیاز همان‌جا فایل‌ها را آپلود کنید" />
      <Card className="max-w-3xl">
        <NewContentClient
          clients={clients}
          team={team}
          shoots={shoots}
          initialClientId={clientId}
          initialShootId={shootId}
        />
      </Card>
    </>
  );
}
