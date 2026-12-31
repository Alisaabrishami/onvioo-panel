import "server-only";
import { and, asc, desc, eq, isNotNull, ne, sql } from "drizzle-orm";
import { db, schema } from "@/db";
import type { ChatPending, ChatPlatform, Role } from "@/db/schema";
import { audit } from "./audit";
import {
  type ChatMessage,
  type InlineButton,
  appLink,
  botApi,
  downloadBotFile,
  editChat,
  linkButton,
  redeemLinkCode,
  sendChat,
} from "./bot";
import { NOT_LINKED, allowed, callback, formatDuration, helpText, menuFor, normalizeCode, parseCommand, shorten, timecodeIn, type BotCommand } from "./bot-text";
import { approveAsClient, ownContent, requestChangesAsClient } from "./client-review";
import { STAGE_LABELS } from "./content";
import { isUuid } from "./data";
import { ANSWER_LABELS } from "./follow-up";
import { type CheckinAnswer, answerCheckin } from "./follow-up-run";
import { formatJalaliDate, formatTime, formatToman, toPersianDigits } from "./format";
import { tehranDay } from "./growth";
import { suggestProductsForStory } from "./instagram-workflow";
import { invoiceLabel } from "./invoices-data";
import { notifyTeam } from "./notify";
import { appUrl } from "./payment";
import { periodLabel } from "./payroll";
import { ensureReviewToken } from "./pipeline";
import { buildObjectKey, storageConfigured, uploadBuffer } from "./storage";
import { clockIn, clockOut, completeTask, todayPlan } from "./team-ops";
import { openStretch } from "./team-data";

// The parts of a Telegram/Bale update the bot reads
export type Update = {
  message?: {
    chat: { id: number | string; type?: string };
    from?: { username?: string };
    text?: string;
    caption?: string;
    voice?: { file_id: string; duration?: number; mime_type?: string };
    audio?: { file_id: string; mime_type?: string };
  };
  callback_query?: {
    id: string;
    from?: { username?: string };
    data?: string;
    message?: { chat: { id: number | string }; message_id: number };
  };
};

type Member = { id: string; name: string; role: Role; clientId: string | null; linkId: string; pending: ChatPending };

async function memberFor(platform: ChatPlatform, chatId: string): Promise<Member | null> {
  const [row] = await db
    .select({
      id: schema.users.id,
      name: schema.users.name,
      role: schema.users.role,
      clientId: schema.users.clientId,
      linkId: schema.chatLinks.id,
      pending: schema.chatLinks.pending,
    })
    .from(schema.chatLinks)
    .innerJoin(schema.users, eq(schema.users.id, schema.chatLinks.userId))
    .where(and(eq(schema.chatLinks.platform, platform), eq(schema.chatLinks.chatId, chatId), eq(schema.users.active, true)));
  return row ?? null;
}

async function setPending(linkId: string, pending: ChatPending) {
  await db.update(schema.chatLinks).set({ pending }).where(eq(schema.chatLinks.id, linkId));
}

export async function handleUpdate(platform: ChatPlatform, update: Update): Promise<void> {
  if (update.callback_query) return handleCallback(platform, update.callback_query);
  const msg = update.message;
  const voiceFileId = msg?.voice?.file_id ?? msg?.audio?.file_id ?? null;
  const voiceMime = msg?.voice?.mime_type ?? msg?.audio?.mime_type ?? "audio/ogg";
  const text = msg?.text ?? msg?.caption ?? "";
  // Private chats only; the team group just receives notifications
  if (!msg || (!text && !voiceFileId) || (msg.chat.type && msg.chat.type !== "private")) return;
  const chatId = String(msg.chat.id);
  const reply = (message: ChatMessage) => sendChat(platform, chatId, message);
  const parsed = text ? parseCommand(text) : null;
  let member = await memberFor(platform, chatId);

  // "/start CODE" from a deep link, or the code typed by hand before connecting
  const code = text ? normalizeCode(parsed?.command === "help" ? parsed.arg : !parsed && !member ? text : "") : null;
  if (code) {
    const userId = await redeemLinkCode(platform, chatId, msg.from?.username ?? null, code);
    if (!userId) return reply({ text: "این کد اتصال درست نیست یا منقضی شده است. از پنل یک کد تازه بگیرید." });
    member = await memberFor(platform, chatId);
    if (!member) return;
    await audit(member.id, "link", "chat", platform);
    return reply({ text: `✅ وصل شد.\n\n${helpText(member.name, member.role)}`, menu: menuFor(member.role) });
  }
  if (!member) return reply({ text: NOT_LINKED });

  if (parsed) {
    if (parsed.command !== "cancel" && member.pending) await setPending(member.linkId, null);
    return runCommand(platform, chatId, member, parsed.command);
  }
  if (member.pending?.kind === "changes") {
    return takeChangeRequest(platform, chatId, member, member.pending.contentId, text, voiceFileId ? { fileId: voiceFileId, mime: voiceMime } : null);
  }
  if (member.pending?.kind === "blocked" && text) return takeBlocker(platform, chatId, member, member.pending.taskId, text);
  return reply({ text: "متوجه نشدم. از دکمه‌های پایین صفحه استفاده کنید یا «راهنما» را بزنید.", menu: menuFor(member.role) });
}

async function runCommand(platform: ChatPlatform, chatId: string, member: Member, command: BotCommand): Promise<void> {
  const reply = (message: ChatMessage) => sendChat(platform, chatId, message);
  if (!allowed(member.role, command)) return reply({ text: "این بخش برای حساب شما نیست.", menu: menuFor(member.role) });
  switch (command) {
    case "help":
      return reply({ text: helpText(member.name, member.role), menu: menuFor(member.role) });
    case "cancel":
      await setPending(member.linkId, null);
      return reply({ text: "لغو شد.", menu: menuFor(member.role) });
    case "unlink":
      await db.delete(schema.chatLinks).where(eq(schema.chatLinks.id, member.linkId));
      await audit(member.id, "unlink", "chat", platform);
      return reply({ text: "اتصال این گفتگو به پنل قطع شد. هر وقت خواستید از پنل دوباره وصل شوید." });
    case "tasks":
      return reply(await taskList(member.id));
    case "today":
      return reply({ text: await todayDigest(member.id), menu: menuFor(member.role) });
    case "clockin":
      return reply(await clockInPrompt(member.id));
    case "clockout":
      return reply({ text: await clockOutNow(member.id), menu: menuFor(member.role) });
    case "review":
      return sendReviewList(platform, chatId, member.clientId!);
    case "products":
      return reply(await productList(member.clientId!));
    case "invoices":
      return reply(await openInvoices(member.clientId!));
    case "reports":
      return reply(await reportList(member.clientId!));
  }
}

async function handleCallback(platform: ChatPlatform, query: NonNullable<Update["callback_query"]>): Promise<void> {
  const answer = (text?: string) => botApi(platform, "answerCallbackQuery", { callback_query_id: query.id, text }).catch(() => {});
  const chatId = query.message ? String(query.message.chat.id) : null;
  const action = query.data ? callback(query.data) : null;
  if (!chatId || !action) return void (await answer());
  const member = await memberFor(platform, chatId);
  if (!member) return void (await answer("این گفتگو به پنل وصل نیست"));
  const messageId = query.message!.message_id;
  const edit = (message: ChatMessage) => editChat(platform, chatId, messageId, message);

  if (action.verb === "td" && member.role !== "client") {
    const done = isUuid(action.id) ? await completeTask(member.id, action.id, "bot") : null;
    await answer(done ? `انجام شد: ${shorten(done.title, 40)}` : "این کار قبلاً بسته شده است");
    return edit(await taskList(member.id));
  }
  // Answers to the assistant's follow-up question
  const checkin = ({ fd: "done", fo: "on_track", fb: "blocked" } as const)[action.verb as "fd" | "fo" | "fb"] as CheckinAnswer | undefined;
  if (checkin && member.role !== "client") {
    const task = isUuid(action.id) ? await answerCheckin(member.id, action.id, checkin, { via: "bot", tellManager: checkin !== "blocked" }) : null;
    if (!task) return void (await answer("این کار بسته شده یا دیگر با شما نیست"));
    await answer(`${ANSWER_LABELS[checkin]}: ${shorten(task.title, 40)}`);
    if (checkin !== "blocked") return sendChat(platform, chatId, { text: `ثبت شد ✓ «${task.title}» · ${ANSWER_LABELS[checkin]}` });
    await setPending(member.linkId, { kind: "blocked", taskId: action.id });
    return sendChat(platform, chatId, { text: `در «${task.title}» چه چیزی مانع کارتان است یا از مدیر چه کمکی لازم دارید؟ بنویسید تا برسانم.\nبرای لغو «انصراف» را بفرستید.` });
  }
  if (action.verb === "ci" && member.role !== "client") {
    const text = await clockInNow(member.id, action.id === "-" ? null : action.id);
    await answer();
    return edit({ text });
  }
  if ((action.verb === "ap" || action.verb === "ch") && member.role === "client" && member.clientId && isUuid(action.id)) {
    const content = await ownContent(action.id, member.clientId);
    if (!content || content.stage !== "client_review") {
      await answer();
      return edit({ text: content ? `«${content.title}» دیگر منتظر بررسی شما نیست (${STAGE_LABELS[content.stage]}).` : "این محتوا پیدا نشد." });
    }
    if (action.verb === "ap") {
      const ok = await approveAsClient({ id: member.id, name: member.name, clientId: member.clientId }, content);
      if (!ok) {
        await answer();
        return edit({ text: `«${content.title}» دیگر منتظر بررسی شما نیست.` });
      }
      await answer("تأیید شد");
      return edit({ text: `✅ «${content.title}» را تأیید کردید. ممنون!` });
    }
    await setPending(member.linkId, { kind: "changes", contentId: content.id });
    await answer();
    return sendChat(platform, chatId, {
      text: `بنویسید یا **ویس بفرستید** که در «${content.title}» چه چیزی باید تغییر کند. اگر درباره لحظه خاصی است، ثانیه‌اش را هم بگویید (مثلاً ۰:۱۵).\nبرای لغو «انصراف» را بفرستید.`,
    });
  }
  if (action.verb === "ps" && member.role === "client" && member.clientId && isUuid(action.id)) {
    const [prod] = await db
      .select()
      .from(schema.clientProducts)
      .where(and(eq(schema.clientProducts.id, action.id), eq(schema.clientProducts.clientId, member.clientId), eq(schema.clientProducts.active, true)));
    if (!prod) return void (await answer("محصول پیدا نشد"));
    const next = !prod.storyRequested;
    await db
      .update(schema.clientProducts)
      .set({ storyRequested: next, storyRequestedAt: next ? new Date() : null, updatedAt: new Date() })
      .where(eq(schema.clientProducts.id, prod.id));
    if (next) {
      await notifyTeam({
        title: `کارفرما محصول «${prod.name}» را برای استوری انتخاب کرد`,
        body: `درخواست از ربات توسط ${member.name}`,
        href: `/clients/${member.clientId}/products`,
      });
    }
    await answer(next ? `برای استوری انتخاب شد: ${shorten(prod.name, 30)}` : "از صف استوری برداشته شد");
    return edit(await productList(member.clientId));
  }
  await answer();
}

// --- Team -------------------------------------------------------------------

async function taskList(userId: string): Promise<ChatMessage> {
  const tasks = await db
    .select({ id: schema.tasks.id, title: schema.tasks.title, dueAt: schema.tasks.dueAt, clientName: schema.clients.name })
    .from(schema.tasks)
    .leftJoin(schema.clients, eq(schema.clients.id, schema.tasks.clientId))
    .where(and(eq(schema.tasks.assigneeId, userId), ne(schema.tasks.status, "done")))
    .orderBy(sql`${schema.tasks.dueAt} asc nulls last`, asc(schema.tasks.createdAt))
    .limit(10);
  if (tasks.length === 0) return { text: "🎉 کار بازی ندارید." };
  const now = new Date();
  const lines = tasks.map((t, i) => {
    const due = t.dueAt ? ` · ${t.dueAt < now ? "⚠️ دیرشده " : "مهلت "}${formatJalaliDate(t.dueAt)}` : "";
    return `${toPersianDigits(i + 1)}. ${t.title}${t.clientName ? ` (${t.clientName})` : ""}${due}`;
  });
  return {
    text: ["📋 کارهای باز شما:", ...lines, "", "برای انجام‌شده کردن، دکمه همان کار را بزنید."].join("\n"),
    buttons: [
      ...tasks.map((t, i): InlineButton[] => [{ text: `✓ ${toPersianDigits(i + 1)}. ${shorten(t.title)}`, data: `td:${t.id}` }]),
      ...[linkButton("همه کارها در پنل", appLink("/tasks"))].filter((r) => r.length),
    ],
  };
}

// Today's plan as one chat message
export async function todayDigest(userId: string, now: Date = new Date()): Promise<string> {
  const { dayStart, tasks, shoots, contents, stretch } = await todayPlan(userId, now);
  const late = (d: Date | null) => (d && d < dayStart ? " ⚠️ دیرشده" : "");
  const parts = ["🗓 برنامه امروز"];
  if (shoots.length) parts.push("", "🎥 ضبط:", ...shoots.map((s) => `• ساعت ${formatTime(s.startsAt)} · ${s.title} (${s.clientName})${s.location ? ` · ${s.location}` : ""}`));
  if (tasks.length) parts.push("", "📋 کارها:", ...tasks.map((t) => `• ${t.title}${late(t.dueAt)}`));
  if (contents.length) parts.push("", "🎬 مهلت محتوا:", ...contents.map((c) => `• ${c.title} · ${STAGE_LABELS[c.stage]}${late(c.dueAt)}`));
  if (parts.length === 1) parts.push("", "برای امروز کار مهلت‌داری ندارید.");
  parts.push("", stretch ? `⏱ از ساعت ${formatTime(stretch.stretch.clockIn)} ورود زده‌اید.` : "⏱ هنوز ورود نزده‌اید.");
  return parts.join("\n");
}

async function clockInPrompt(userId: string): Promise<ChatMessage> {
  const [stretch, clients] = await Promise.all([
    openStretch(userId),
    db
      .select({ id: schema.clients.id, name: schema.clients.name })
      .from(schema.clients)
      .where(eq(schema.clients.status, "active"))
      .orderBy(asc(schema.clients.name))
      .limit(12),
  ]);
  const choices: InlineButton[][] = [];
  for (let i = 0; i < clients.length; i += 2) {
    choices.push(clients.slice(i, i + 2).map((c) => ({ text: shorten(c.name, 24), data: `ci:${c.id}` })));
  }
  choices.push([{ text: "بدون مشتری مشخص", data: "ci:-" }]);
  const text = stretch
    ? `از ساعت ${formatTime(stretch.stretch.clockIn)} ورود زده‌اید${stretch.clientName ? ` (${stretch.clientName})` : ""}.\nاگر روی مشتری دیگری کار می‌کنید، انتخابش کنید:`
    : "روی کار کدام مشتری هستید؟";
  return { text, buttons: choices };
}

async function clockInNow(userId: string, clientId: string | null): Promise<string> {
  if (clientId && !isUuid(clientId)) return "مشتری پیدا نشد";
  const { at, switched, clientName } = await clockIn(userId, clientId);
  const on = clientName ? ` · ${clientName}` : "";
  return switched ? `🔁 از ساعت ${formatTime(at)} روی کار جدید${on}` : `🟢 ورود ثبت شد · ساعت ${formatTime(at)}${on}`;
}

async function clockOutNow(userId: string): Promise<string> {
  const done = await clockOut(userId);
  if (!done) return "ورودی ثبت نشده بود.";
  return `🔴 خروج ثبت شد · ساعت ${formatTime(done.at)}\nکار امروز: ${formatDuration(done.todayMinutes)}. خسته نباشید!`;
}

// --- Clients ---------------------------------------------------------------

async function sendReviewList(platform: ChatPlatform, chatId: string, clientId: string): Promise<void> {
  const waiting = await db
    .select({ id: schema.contents.id, title: schema.contents.title, reviewToken: schema.contents.reviewToken })
    .from(schema.contents)
    .where(and(eq(schema.contents.clientId, clientId), eq(schema.contents.stage, "client_review")))
    .orderBy(asc(schema.contents.updatedAt))
    .limit(5);
  if (waiting.length === 0) return sendChat(platform, chatId, { text: "✨ محتوایی منتظر تأیید شما نیست." });
  // One message per item, so each keeps its own buttons
  for (const c of waiting) {
    const token = c.reviewToken ?? (await ensureReviewToken(c.id));
    const url = appLink(token ? `/review/${token}` : `/portal/content/${c.id}`);
    const open = linkButton("🎬 مشاهده ویدیو و نظر", url);
    await sendChat(platform, chatId, {
      text: [`📝 «${c.title}» منتظر نظر شماست.`, open.length ? null : url].filter(Boolean).join("\n"),
      buttons: [
        [{ text: "✅ تأیید", data: `ap:${c.id}` }, { text: "✏️ اصلاحیه دارم", data: `ch:${c.id}` }],
        ...(open.length ? [open] : []),
      ],
    });
  }
}

async function productList(clientId: string): Promise<ChatMessage> {
  const rows = await db
    .select()
    .from(schema.clientProducts)
    .where(and(eq(schema.clientProducts.clientId, clientId), eq(schema.clientProducts.active, true)))
    .limit(12);
  if (rows.length === 0) {
    return { text: "هنوز محصولی برای پیج شما ثبت نشده است. از پرتال می‌توانید محصولات خود را اضافه کنید." };
  }
  const ranked = suggestProductsForStory(rows);
  const lines = ranked.map(
    (p, i) => `${toPersianDigits(i + 1)}. ${p.storyRequested ? "✅ " : ""}${p.name} — ${p.suggestionReason}`,
  );
  return {
    text: ["🛍 محصولات برای استوری (روی هر محصول بزنید تا برای استوری انتخاب شود):", "", ...lines].join("\n"),
    buttons: [
      ...ranked.slice(0, 8).map((p): InlineButton[] => [
        { text: `${p.storyRequested ? "✅" : "➕"} ${shorten(p.name, 30)}`, data: `ps:${p.id}` },
      ]),
      ...[linkButton("مدیریت محصولات در پنل", appLink("/portal/products"))].filter((r) => r.length),
    ],
  };
}

async function takeChangeRequest(
  platform: ChatPlatform,
  chatId: string,
  member: Member,
  contentId: string,
  text: string,
  voice: { fileId: string; mime: string } | null,
): Promise<void> {
  await setPending(member.linkId, null);
  const content = member.clientId ? await ownContent(contentId, member.clientId) : null;
  if (!content || content.stage !== "client_review") {
    return sendChat(platform, chatId, { text: "این محتوا دیگر منتظر بررسی شما نیست.", menu: menuFor(member.role) });
  }
  let savedVoiceId: string | null = null;
  if (voice && storageConfigured()) {
    try {
      const downloaded = await downloadBotFile(platform, voice.fileId);
      if (downloaded) {
        const name = `bot-voice-${Date.now()}.${downloaded.ext}`;
        const key = buildObjectKey(name, content.clientId);
        const size = await uploadBuffer(downloaded.buffer, key, voice.mime);
        const [f] = await db
          .insert(schema.files)
          .values({
            key,
            name,
            size,
            mime: voice.mime,
            clientId: content.clientId,
            contentId: content.id,
            kind: "other",
            uploadedBy: member.id,
          })
          .returning({ id: schema.files.id });
        savedVoiceId = f.id;
      }
    } catch (error) {
      console.error("[bot] voice upload failed", error);
    }
  }
  const body = text.trim().slice(0, 2000) || (savedVoiceId ? "ویس اصلاحیه کارفرما" : "");
  if (!body && !savedVoiceId) {
    return sendChat(platform, chatId, { text: "پیام یا ویس اصلاحیه را دوباره بفرستید.", menu: menuFor(member.role) });
  }
  const ok = await requestChangesAsClient(
    { id: member.id, name: member.name, clientId: member.clientId! },
    content,
    body,
    timecodeIn(body),
    savedVoiceId,
  );
  if (!ok) return sendChat(platform, chatId, { text: "این محتوا دیگر منتظر بررسی شما نیست.", menu: menuFor(member.role) });
  const kindLabel = savedVoiceId ? "🎙 ویس اصلاحیه" : "✏️ اصلاحیه";
  return sendChat(platform, chatId, { text: `${kindLabel} «${content.title}» برای تیم فرستاده شد. نسخه جدید که آماده شد خبرتان می‌کنیم.`, menu: menuFor(member.role) });
}

async function takeBlocker(platform: ChatPlatform, chatId: string, member: Member, taskId: string, text: string): Promise<void> {
  await setPending(member.linkId, null);
  const task = await answerCheckin(member.id, taskId, "blocked", { note: text, via: "bot" });
  return sendChat(platform, chatId, {
    text: task ? `📨 به مدیر گفتم که در «${task.title}» گیر کرده‌اید.` : "این کار دیگر باز نیست یا با شما نیست.",
    menu: menuFor(member.role),
  });
}

async function openInvoices(clientId: string): Promise<ChatMessage> {
  const invoices = await db
    .select()
    .from(schema.invoices)
    .where(and(eq(schema.invoices.clientId, clientId), eq(schema.invoices.status, "sent")))
    .orderBy(asc(schema.invoices.issuedOn))
    .limit(5);
  if (invoices.length === 0) return { text: "✅ فاکتور پرداخت‌نشده‌ای ندارید." };
  const today = tehranDay();
  const lines = invoices.map((inv) => {
    const due = inv.dueOn ? ` · ${inv.dueOn < today ? "⚠️ سررسید گذشته" : "سررسید"} ${formatJalaliDate(new Date(`${inv.dueOn}T12:00:00Z`))}` : "";
    return `• ${invoiceLabel(inv.number)}: ${inv.title} · ${formatToman(inv.total)}${due}`;
  });
  const pay = invoices.map((inv) => linkButton(`پرداخت ${invoiceLabel(inv.number)}`, `${appUrl()}/pay/${inv.payToken}`)).filter((r) => r.length);
  return {
    text: ["🧾 فاکتورهای باز:", ...lines, ...(pay.length ? [] : ["", ...invoices.map((inv) => `${appUrl()}/pay/${inv.payToken}`)])].join("\n"),
    buttons: pay,
  };
}

async function reportList(clientId: string): Promise<ChatMessage> {
  const reports = await db
    .select({ id: schema.monthlyReports.id, period: schema.monthlyReports.period })
    .from(schema.monthlyReports)
    .where(and(eq(schema.monthlyReports.clientId, clientId), isNotNull(schema.monthlyReports.sharedAt)))
    .orderBy(desc(schema.monthlyReports.period))
    .limit(4);
  if (reports.length === 0) return { text: "هنوز گزارش ماهانه‌ای برای شما فرستاده نشده است." };
  const rows = reports.map((r) => ({ label: `گزارش ${periodLabel(r.period)}`, url: appLink(`/portal/reports/${r.id}`) }));
  const buttons = rows.map((r) => linkButton(r.label, r.url)).filter((b) => b.length);
  return {
    text: ["📊 گزارش‌های ماهانه:", ...rows.map((r) => `• ${r.label}${buttons.length ? "" : `\n${r.url ?? ""}`}`)].join("\n"),
    buttons,
  };
}
