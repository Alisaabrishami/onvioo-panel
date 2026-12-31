import { describe, expect, it } from "vitest";
import { defaultContentTitle, formatEta, formatSpeed, inferMimeType, planChunks, uploadFingerprint } from "./upload-helpers";

describe("resumable upload helpers", () => {
  it("splits files into accurate byte ranges", () => {
    expect(planChunks(0, 100)).toEqual([]);
    expect(planChunks(50, 100)).toEqual([{ partNumber: 1, start: 0, end: 50, size: 50 }]);
    expect(planChunks(250, 100)).toEqual([
      { partNumber: 1, start: 0, end: 100, size: 100 },
      { partNumber: 2, start: 100, end: 200, size: 100 },
      { partNumber: 3, start: 200, end: 250, size: 50 },
    ]);
  });

  it("formats speed and ETA in Persian", () => {
    expect(formatSpeed(2.5 * 1024 * 1024)).toBe("۲.۵ مگابایت/ثانیه");
    expect(formatSpeed(512 * 1024)).toBe("۵۱۲ کیلوبایت/ثانیه");
    expect(formatEta(1000, 100)).toBe("۱۰ ثانیه مانده");
    expect(formatEta(150 * 100, 100)).toBe("۲ دقیقه و ۳۰ ثانیه مانده");
  });

  it("generates stable fingerprints and smart default titles", () => {
    const fp = uploadFingerprint({ name: "reel.mp4", size: 1024, lastModified: 999 }, "c1:raw");
    expect(fp).toContain("reel.mp4");
    expect(defaultContentTitle("reel", "معرفی-محصول-جدید.mp4")).toBe("معرفی محصول جدید");
    expect(defaultContentTitle("story", "VID_20261231.mp4")).toBe("استوری جدید");
    expect(defaultContentTitle("reel", null)).toBe("ریلز جدید");
  });

  it("infers MIME types when browser leaves File.type empty", () => {
    expect(inferMimeType("clip.MOV", "")).toBe("video/quicktime");
    expect(inferMimeType("reel.mkv", "application/octet-stream")).toBe("video/x-matroska");
    expect(inferMimeType("cover.png", "image/png")).toBe("image/png");
    expect(inferMimeType("archive.unknown", "")).toBe("application/octet-stream");
  });
});
