import { describe, expect, it } from "vitest";
import { isValidUploadToken, normalizeUploaderName } from "./guest-upload-helpers";

describe("guest multi-uploader helpers", () => {
  it("validates shareable upload tokens strictly", () => {
    expect(isValidUploadToken("abc123_XYZ-0123456789abcdefgh")).toBe(true);
    expect(isValidUploadToken("short")).toBe(false);
    expect(isValidUploadToken("contains spaces or / slashes 1234567890")).toBe(false);
    expect(isValidUploadToken("../etc/passwd0123456789")).toBe(false);
  });

  it("normalizes collaborator display names safely", () => {
    expect(normalizeUploaderName("  رضا   دوربین ۲  ")).toBe("رضا دوربین ۲");
    expect(normalizeUploaderName("ا")).toBeNull();
    expect(normalizeUploaderName("   ")).toBeNull();
    expect(normalizeUploaderName("a".repeat(90))?.length).toBe(60);
  });
});
