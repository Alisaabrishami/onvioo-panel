import "server-only";
import { lookup } from "node:dns/promises";
import { connect } from "node:tls";
import { and, desc, eq, inArray, lt } from "drizzle-orm";
import { db, schema } from "@/db";
import { formatJalaliDateTime } from "./format";
import { type CheckResult, daysUntil, describeError, isPrivateIp, normalizeUrl, shouldRefreshSsl, transition } from "./monitor";
import { notifyTeam } from "./notify";

const TIMEOUT_MS = 15_000;
const MAX_REDIRECTS = 5;

async function assertPublicUrl(rawUrl: string): Promise<URL> {
  const normalized = normalizeUrl(rawUrl);
  if (!normalized) throw new Error("آدرس مجاز نیست");
  const u = new URL(normalized);
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (isPrivateIp(host)) throw new Error("آدرس داخلی مجاز نیست");
  const records = await lookup(host, { all: true });
  if (records.length === 0 || records.some((r) => isPrivateIp(r.address))) {
    throw new Error("آدرس داخلی مجاز نیست");
  }
  return u;
}

export async function checkUrl(url: string, keyword: string | null): Promise<CheckResult> {
  const started = performance.now();
  try {
    let current = (await assertPublicUrl(url)).toString();
    let res: Response | null = null;
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      res = await fetch(current, {
        redirect: "manual",
        headers: { "user-agent": "OnviooMonitor/1.0 (+uptime check)", accept: "text/html,*/*" },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        await res.body?.cancel().catch(() => {});
        if (!loc) break;
        if (hop === MAX_REDIRECTS) return { ok: false, status: res.status, ms: Math.round(performance.now() - started), error: "ریدایرکت بیش از حد" };
        const nextUrl = new URL(loc, current).toString();
        current = (await assertPublicUrl(nextUrl)).toString();
        continue;
      }
      break;
    }
    if (!res) return { ok: false, status: null, ms: null, error: "پاسخی دریافت نشد" };
    const body = keyword ? await res.text() : (await res.arrayBuffer(), "");
    const ms = Math.round(performance.now() - started);
    if (res.status >= 400) return { ok: false, status: res.status, ms, error: `خطای ${res.status}` };
    if (keyword && !body.includes(keyword)) return { ok: false, status: res.status, ms, error: `عبارت «${keyword}» در صفحه نبود` };
    return { ok: true, status: res.status, ms, error: null };
  } catch (error) {
    return { ok: false, status: null, ms: null, error: describeError(error) };
  }
}

// Expiry date of the certificate the site presents, or null when it can't be read
export async function sslExpiry(url: string): Promise<Date | null> {
  let u: URL;
  try {
    u = await assertPublicUrl(url);
  } catch {
    return null;
  }
  if (u.protocol !== "https:") return null;
  return new Promise((resolve) => {
    const socket = connect({ host: u.hostname, port: Number(u.port || 443), servername: u.hostname, rejectUnauthorized: false, timeout: 10_000 }, () => {
      const cert = socket.getPeerCertificate();
      socket.end();
      resolve(cert?.valid_to ? new Date(cert.valid_to) : null);
    });
    socket.on("error", () => resolve(null));
    socket.on("timeout", () => {
      socket.destroy();
      resolve(null);
    });
  });
}

type Monitor = typeof schema.monitors.$inferSelect;

async function runOne(m: Monitor, clientName: string) {
  const result = await checkUrl(m.url, m.keyword);
  const now = new Date();
  await db.insert(schema.monitorChecks).values({ monitorId: m.id, at: now, ...result });
  const recent = await db
    .select({ ok: schema.monitorChecks.ok })
    .from(schema.monitorChecks)
    .where(eq(schema.monitorChecks.monitorId, m.id))
    .orderBy(desc(schema.monitorChecks.at))
    .limit(2);
  const change = transition(m.up, recent);
  const patch: Partial<Monitor> = { lastCheckedAt: now, lastMs: result.ms };
  if (shouldRefreshSsl(m.lastCheckedAt, m.sslExpiresAt, now)) {
    const exp = await sslExpiry(m.url);
    if (exp) patch.sslExpiresAt = exp;
  }
  const host = new URL(m.url).hostname;
  if (change === "down") {
    patch.up = false;
    patch.downSince = now;
    await notifyTeam({ title: `🔴 سایت ${host} از دسترس خارج شد`, body: `${clientName} · ${result.error ?? ""}`, href: "/monitoring" });
  } else if (change === "up") {
    const minutes = m.downSince ? Math.round((now.getTime() - m.downSince.getTime()) / 60000) : null;
    patch.up = true;
    patch.downSince = null;
    await notifyTeam({ title: `🟢 سایت ${host} دوباره در دسترس است`, body: `${clientName}${minutes != null ? ` · قطعی ${minutes} دقیقه از ${m.downSince ? formatJalaliDateTime(m.downSince) : ""}` : ""}`, href: "/monitoring" });
  } else if (m.up === null && result.ok) {
    patch.up = true;
  }
  const sslDays = daysUntil(patch.sslExpiresAt ?? m.sslExpiresAt, now);
  if (sslDays != null && sslDays <= 14 && (!m.sslWarnedAt || now.getTime() - m.sslWarnedAt.getTime() > 7 * 86400_000)) {
    patch.sslWarnedAt = now;
    await notifyTeam({ title: `گواهی SSL سایت ${host} ${sslDays <= 0 ? "منقضی شده" : `${sslDays} روز دیگر منقضی می‌شود`}`, body: clientName, href: "/monitoring" });
  }
  await db.update(schema.monitors).set(patch).where(eq(schema.monitors.id, m.id));
  return { id: m.id, ...result, change };
}

export async function runMonitors(ids?: string[]) {
  const rows = await db
    .select({ monitor: schema.monitors, clientName: schema.clients.name })
    .from(schema.monitors)
    .innerJoin(schema.clients, eq(schema.clients.id, schema.monitors.clientId))
    .where(and(eq(schema.monitors.active, true), ids ? inArray(schema.monitors.id, ids) : undefined));
  // A few at a time so one slow site does not hold up the rest
  const out = [];
  for (let i = 0; i < rows.length; i += 5) {
    out.push(...(await Promise.all(rows.slice(i, i + 5).map((r) => runOne(r.monitor, r.clientName)))));
  }
  return out;
}

export async function pruneChecks(days = 31) {
  await db.delete(schema.monitorChecks).where(lt(schema.monitorChecks.at, new Date(Date.now() - days * 86400_000)));
}

