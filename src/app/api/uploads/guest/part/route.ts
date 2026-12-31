import { NextResponse } from "next/server";
import { resolveUploadToken } from "@/lib/guest-upload";
import { readLocalUploadMeta, writeLocalPart } from "@/lib/storage";

const MAX_PART_BYTES = 16 * 1024 * 1024;

// Receives one binary chunk for a public shareable multi-uploader session
export async function PUT(request: Request) {
  const url = new URL(request.url);
  const token = url.searchParams.get("token") ?? "";
  const uploadId = url.searchParams.get("uploadId") ?? "";
  const partNumber = Number.parseInt(url.searchParams.get("partNumber") ?? "", 10);

  if (!token || !uploadId || !Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10_000) {
    return NextResponse.json({ error: "درخواست نامعتبر است" }, { status: 400 });
  }

  const target = await resolveUploadToken(token);
  if (!target) {
    return NextResponse.json({ error: "این لینک آپلود معتبر نیست یا غیرفعال شده است" }, { status: 403 });
  }

  const meta = await readLocalUploadMeta(uploadId);
  if (!meta || meta.userId !== target.tokenHash) {
    return NextResponse.json({ error: "نشست آپلود پیدا نشد" }, { status: 404 });
  }

  const buf = Buffer.from(await request.arrayBuffer());
  if (buf.byteLength === 0 || buf.byteLength > MAX_PART_BYTES) {
    return NextResponse.json({ error: "حجم قطعه نامعتبر است" }, { status: 413 });
  }

  await writeLocalPart(uploadId, partNumber, buf);
  return NextResponse.json({ ok: true, partNumber, size: buf.byteLength });
}
