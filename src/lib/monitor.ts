// Pure helpers for site monitoring

export type CheckResult = { ok: boolean; status: number | null; ms: number | null; error: string | null };

export function uptime(checks: { ok: boolean }[]): number | null {
  if (checks.length === 0) return null;
  return checks.filter((c) => c.ok).length / checks.length;
}

function ipv4Parts(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n >= 0 && n <= 255) ? parts : null;
}

function isPrivateIpv4(parts: number[]): boolean {
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a >= 224
  );
}

// Reject loopback, private LAN, link-local (cloud metadata), multicast and reserved IPs
export function isPrivateIp(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, "").toLowerCase();
  const v4 = ipv4Parts(clean);
  if (v4) return isPrivateIpv4(v4);
  if (!clean.includes(":")) return false;
  if (clean === "::" || clean === "::1") return true;
  if (clean.startsWith("::ffff:")) {
    const tail = clean.slice(7);
    const mappedV4 = ipv4Parts(tail);
    if (mappedV4) return isPrivateIpv4(mappedV4);
    const hex = /^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(tail);
    if (hex) {
      const hi = parseInt(hex[1], 16);
      const lo = parseInt(hex[2], 16);
      return isPrivateIpv4([hi >> 8, hi & 0xff, lo >> 8, lo & 0xff]);
    }
    return true;
  }
  // Unique local (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
  return /^(fc|fd|fe[89ab]|ff)/i.test(clean);
}

const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal", ".home.arpa"];

export function normalizeUrl(input: string): string | null {
  let t = input.trim();
  if (!t) return null;
  if (!/^https?:\/\//i.test(t)) t = `https://${t}`;
  try {
    const u = new URL(t);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    if (u.username || u.password) return null;
    const host = u.hostname.toLowerCase();
    if (!host || /\s/.test(host)) return null;
    if (host === "localhost" || BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) return null;
    const bare = host.replace(/^\[|\]$/g, "");
    if (isPrivateIp(bare)) return null;
    if (!bare.includes(".") && !bare.includes(":")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

// Certificates change rarely; re-read whenever the hour rolls over (a 5-minute
// cron updates lastCheckedAt every run, so checking elapsed > 1h would never fire)
export function shouldRefreshSsl(lastCheckedAt: Date | null, sslExpiresAt: Date | null, now: Date = new Date()): boolean {
  if (!sslExpiresAt || !lastCheckedAt) return true;
  return Math.floor(now.getTime() / 3600_000) !== Math.floor(lastCheckedAt.getTime() / 3600_000);
}

// A site is called down after two failed checks in a row, so one slow answer does not page anyone
export function transition(prevUp: boolean | null, recent: { ok: boolean }[]): "down" | "up" | null {
  const [last, before] = recent;
  if (!last) return null;
  if (last.ok) return prevUp === false ? "up" : null;
  if (prevUp !== false && before && !before.ok) return "down";
  return null;
}

export function daysUntil(date: Date | null, now: Date = new Date()): number | null {
  return date ? Math.floor((date.getTime() - now.getTime()) / 86400000) : null;
}

export function describeError(error: unknown): string {
  const e = error as { name?: string; cause?: { code?: string }; message?: string };
  const code = e?.cause?.code;
  if (e?.name === "TimeoutError" || e?.name === "AbortError") return "پاسخ نداد (بیش از ۱۵ ثانیه)";
  if (code === "ENOTFOUND") return "دامنه پیدا نشد";
  if (code === "ECONNREFUSED") return "سرور اتصال را رد کرد";
  if (code?.startsWith("CERT_") || code === "DEPTH_ZERO_SELF_SIGNED_CERT" || code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE") return "گواهی SSL نامعتبر";
  return e?.message?.slice(0, 120) ?? "خطای نامشخص";
}
