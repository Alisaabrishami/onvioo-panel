import "server-only";
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { NextResponse } from "next/server";
import { isLocalKey, localFilePath, presignDownload, presignView } from "./storage";

type FileInfo = { key: string; name: string; mime: string };

// Serves a stored file: redirects to presigned S3 URL, or streams local files with HTTP Range support (for smooth video seeking)
export async function serveStoredFile(request: Request, file: FileInfo, inline: boolean): Promise<Response> {
  if (!isLocalKey(file.key)) {
    const target = inline ? await presignView(file.key) : await presignDownload(file.key, file.name);
    return NextResponse.redirect(target);
  }

  let filePath: string;
  let size: number;
  try {
    filePath = localFilePath(file.key);
    size = (await stat(filePath)).size;
  } catch {
    return new NextResponse(null, { status: 404 });
  }

  const baseHeaders: Record<string, string> = {
    "content-type": file.mime || "application/octet-stream",
    "accept-ranges": "bytes",
    "cache-control": "private, max-age=3600",
    ...(inline
      ? {}
      : { "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}` }),
  };

  const rangeHeader = request.headers.get("range");
  if (rangeHeader) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (m) {
      const start = m[1] ? Number.parseInt(m[1], 10) : Math.max(0, size - Number.parseInt(m[2], 10));
      const end = m[2] ? Math.min(size - 1, Number.parseInt(m[2], 10)) : size - 1;
      if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && start <= end && end < size) {
        const stream = createReadStream(filePath, { start, end });
        return new Response(Readable.toWeb(stream) as ReadableStream, {
          status: 206,
          headers: {
            ...baseHeaders,
            "content-range": `bytes ${start}-${end}/${size}`,
            "content-length": String(end - start + 1),
          },
        });
      }
      return new NextResponse(null, { status: 416, headers: { "content-range": `bytes */${size}` } });
    }
  }

  const stream = createReadStream(filePath);
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 200,
    headers: { ...baseHeaders, "content-length": String(size) },
  });
}
