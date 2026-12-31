import { describe, expect, it } from "vitest";
import pkg from "../../package.json";
import { APP_VERSION, CHANGELOG_VERSIONS, compareVersions, isUpdateAvailable, newerVersions } from "./version";

describe("versioning", () => {
  it("compares semantic versions numerically, not alphabetically", () => {
    expect(compareVersions("1.10.0", "1.2.9")).toBeGreaterThan(0);
    expect(compareVersions("1.2.0", "1.2.0")).toBe(0);
    expect(compareVersions("1.1.9", "1.2.0")).toBeLessThan(0);
    expect(compareVersions("v2.0.0", "1.99.99")).toBeGreaterThan(0);
  });

  it("detects newer version or newer build commit", () => {
    expect(isUpdateAvailable({ version: "1.1.0" }, { version: "1.2.0" })).toBe(true);
    expect(isUpdateAvailable({ version: "1.2.0" }, { version: "1.2.0" })).toBe(false);
    expect(isUpdateAvailable({ version: "1.2.0", buildSha: "abc1234" }, { version: "1.2.0", buildSha: "def5678" })).toBe(true);
    expect(isUpdateAvailable({ version: "1.2.0", buildSha: "abc1234" }, { version: "1.2.0", buildSha: "abc1234" })).toBe(false);
    expect(isUpdateAvailable({ version: "1.3.0" }, { version: "1.2.0" })).toBe(false);
  });

  it("filters changelog entries newer than the loaded version", () => {
    const sample = [
      { version: "1.3.0", date: "2027-01-02", changes: ["c"] },
      { version: "1.2.0", date: "2027-01-01", changes: ["b"] },
      { version: "1.1.0", date: "2026-12-31", changes: ["a"] },
    ];
    expect(newerVersions(sample, "1.1.0").map((v) => v.version)).toEqual(["1.3.0", "1.2.0"]);
    expect(newerVersions(sample, "1.3.0")).toEqual([]);
  });

  it("keeps changelog.json sorted newest-first and synced with package.json", () => {
    expect(CHANGELOG_VERSIONS.length).toBeGreaterThan(0);
    expect(APP_VERSION).toBe(pkg.version);
    for (let i = 1; i < CHANGELOG_VERSIONS.length; i++) {
      expect(compareVersions(CHANGELOG_VERSIONS[i - 1].version, CHANGELOG_VERSIONS[i].version)).toBeGreaterThan(0);
    }
  });
});
