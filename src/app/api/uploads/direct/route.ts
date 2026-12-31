import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db, schema } from "@/db";
import { getCurrentUser } from "@/lib/auth/dal";
import { isLocalKey, uploadBuffer } from "@/lib/storage";

const MAX_DIRECT_BYTES = 50 * 1024 * 1024; // 50 MB for direct single-PUT (voice notes, attachments)
const TOKEN_RE = /^[\w-]{20,40}$/;

// Receives small local uploads (attachments & voice notes) when S3 is not configured
export async function PUT(request: Request) {
  const url = new URL(request.url);
  const key = url.searchParams.get("key") ?? "";
  if (!isLocalKey(key) || key.includes("..")) {
    return NextResponse.json({ error: "کلید فایل معتبر نیست" }, { status: 400 });
  }

  const token = url.searchParams.get("token");
  if (token) {
    if (!TOKEN_RE.test(token)) return NextResponse.json({ error: "لینک معتبر نیست" }, { status: 401 });
    const [content] = await db
      .select({ clientId: schema.contents.clientId })
      .from(schema.contents)
      .where(eq(schema.contents.reviewToken, token));
    if (!content || !key.startsWith(`local/${content.clientId}/`)) {
      return NextResponse.json({ error: "دسترسی غیرمجاز" }, { status: 403 });
    }
  } else {
    const user = await getCurrentUser();
    if (!user) return NextResponse.json({ error: "وارد شوید" }, { status: 401 });
    if (user.role === "client" && (!user.clientId || !key.startsWith(`local/${user.clientId}/`))) {
      return NextResponse.json({ error: "دسترسی غیرمجاز" }, { status: 403 });
    }
  }

  const buf = Buffer.from(await request.arrayBuffer());
  if (buf.byteLength === 0 || buf.byteLength > MAX_DIRECT_BYTES) {
    return NextResponse.json({ error: "حجم فایل مجاز نیست" }, { status: 413 });
  }
  await uploadBuffer(buf, key, request.headers.get("content-type") || "application/octet-stream");
  return NextResponse.json({ ok: true, size: buf.byteLength });
}
