import changelogData from "../../public/changelog.json";

export type VersionEntry = {
  version: string;
  date: string;
  changes: string[];
};

export const CHANGELOG_VERSIONS: readonly VersionEntry[] = changelogData.versions;
export const APP_VERSION: string = CHANGELOG_VERSIONS[0]?.version ?? "1.0.0";
export const BUILD_SHA: string = (process.env.NEXT_PUBLIC_BUILD_SHA ?? "").slice(0, 7);
export const BUILD_TIME: string = process.env.NEXT_PUBLIC_BUILD_TIME ?? "";

function parseParts(v: string): number[] {
  return v
    .trim()
    .replace(/^v/i, "")
    .split(".")
    .map((p) => {
      const n = Number.parseInt(p, 10);
      return Number.isFinite(n) ? n : 0;
    });
}

// Returns > 0 if a > b, < 0 if a < b, 0 if equal
export function compareVersions(a: string, b: string): number {
  const pa = parseParts(a);
  const pb = parseParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

// True when the server is running a newer version or a newer build commit
export function isUpdateAvailable(
  current: { version: string; buildSha?: string },
  remote: { version: string; buildSha?: string },
): boolean {
  const cmp = compareVersions(remote.version, current.version);
  if (cmp > 0) return true;
  if (cmp < 0) return false;
  return Boolean(current.buildSha && remote.buildSha && current.buildSha !== remote.buildSha);
}

// Entries in changelog strictly newer than the version loaded in the browser
export function newerVersions(versions: readonly VersionEntry[], currentVersion: string): VersionEntry[] {
  return versions.filter((entry) => compareVersions(entry.version, currentVersion) > 0);
}
