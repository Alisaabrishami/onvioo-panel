import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/dal";
import { readLocalUploadMeta, writeLocalPart } from "@/lib/storage";

const MAX_PART_BYTES = 16 * 1024 * 1024; // 16 MB safety ceiling per 8 MB chunk

// Receives one binary chunk of a resumable local upload
export async function PUT(request: Request) {
  const user = await getCurrentUser();
  if (!user || user.role === "client") {
    return NextResponse.json({ error: "دسترسی غیرمجاز" }, { status: 401 });
  }

  const url = new URL(request.url);
  const uploadId = url.searchParams.get("uploadId") ?? "";
  const partNumber = Number.parseInt(url.searchParams.get("partNumber") ?? "", 10);
  if (!uploadId || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10_000) {
    return NextResponse.json({ error: "شماره قطعه نامعتبر است" }, { status: 400 });
  }

  const meta = await readLocalUploadMeta(uploadId);
  if (!meta || meta.userId !== user.id) {
    return NextResponse.json({ error: "نشست آپلود پیدا نشد" }, { status: 404 });
  }

  const buf = Buffer.from(await request.arrayBuffer());
  if (buf.byteLength === 0 || buf.byteLength > MAX_PART_BYTES) {
    return NextResponse.json({ error: "حجم قطعه نامعتبر است" }, { status: 413 });
  }

  await writeLocalPart(uploadId, partNumber, buf);
  return NextResponse.json({ ok: true, partNumber, size: buf.byteLength });
}
