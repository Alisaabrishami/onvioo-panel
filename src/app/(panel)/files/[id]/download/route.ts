import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/dal";
import { isUuid } from "@/lib/data";
import { serveStoredFile } from "@/lib/file-response";
import { OpsError } from "@/lib/ops/errors";
import { visibleFile } from "@/lib/ops/uploads";

export async function GET(request: Request, ctx: RouteContext<"/files/[id]/download">) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.redirect(new URL("/login", request.url));

  const { id } = await ctx.params;
  if (!isUuid(id)) return new NextResponse(null, { status: 404 });

  let file: Awaited<ReturnType<typeof visibleFile>>;
  try {
    file = await visibleFile(user, id);
  } catch (error) {
    if (error instanceof OpsError) return new NextResponse(null, { status: error.status });
    throw error;
  }

  const inline = new URL(request.url).searchParams.get("inline") === "1";
  return serveStoredFile(request, file, inline);
}
