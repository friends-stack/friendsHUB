const { Markup } = require('telegraf');
const weeklyTracker = require('./weeklyTracker');
const statementGenerator = require('./statementGenerator');

const escapeHtml = (str) => {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
};

const DASHBOARD_URL = 'https://friendshub-pewx.onrender.com/private';

/**
 * Persistent Reply Keyboard for Club Members (and shared top rows for Admins).
 * No /commands required — every core action is a button press.
 */
function getMemberPersistentKeyboard() {
  return Markup.keyboard([
    ['💰 My Balance', '📊 My Status'],
    ['📄 My Statement', '⬇ CSV'],
    ['❓ Help']
  ]).resize().persistent(true);
}

function getAdminPersistentKeyboard(isSuperAdmin = false) {
  const buttons = [
    ['💰 My Balance', '📊 My Status'],
    ['📄 My Statement', '⬇ CSV'],
    ['📅 This Month', '📆 This Year', '🗂️ Full History'],
    ['📝 Post', '👥 View Messages', '💰 Check Savings'],
    [...(isSuperAdmin ? ['⚙️ Requests', '🛡️ Manage Admins'] : []), '📊 Financial Summary'],
    ['❓ Help']
  ];
  return Markup.keyboard(buttons).resize().persistent(true);
}

/**
 * Enforce DM-only financial privacy:
 * Refuse group/supergroup/channel requests with "I'll DM you" and never leak amounts in groups.
 */
async function enforceDmPrivacy(ctx) {
  const chatType = ctx.chat?.type;
  if (!chatType || chatType === 'private') return true;

  if (ctx.callbackQuery) {
    await ctx.answerCbQuery("🔒 Privacy notice: Financial data is DM-only. I'll DM you!", { show_alert: true }).catch(() => { });
  } else if (ctx.message) {
    await ctx.reply("🔒 Financial details and statements are private (DM-only). I'll DM you!").catch(() => { });
  }

  const fromId = ctx.from?.id ? String(ctx.from.id) : null;
  if (fromId && /^\d+$/.test(fromId)) {
    ctx.telegram.sendMessage(
      fromId,
      `👋 Hi ${escapeHtml(ctx.from.first_name || 'Friend')}! Please use this private DM chat for your F.R.I.E.N.D.S balances, status, and statements.`
    ).catch(() => { });
  }
  return false;
}

/**
 * Prompt an unbound Telegram user to generate and send a one-time bind code from their Profile Page.
 */
async function promptBindFirst(ctx) {
  return ctx.reply(
    `🔗 <b>Account Not Linked Yet</b>\n\n` +
    `To keep your financial records private, please bind your Telegram account once:\n` +
    `1. Open your <b>Profile Page</b> on the dashboard:\n` +
    `   <a href="${DASHBOARD_URL}">${DASHBOARD_URL}</a>\n` +
    `2. Tap <b>Generate Telegram Bind Code</b>\n` +
    `3. Paste and send that one-time code right here in this private chat\n\n` +
    `<i>No slash commands needed — just paste the code directly.</i>`,
    {
      parse_mode: 'HTML',
      disable_web_page_preview: true,
      ...getMemberPersistentKeyboard()
    }
  );
}

/**
 * Validate and redeem a one-time bind code sent by a user in DM.
 * Stores telegram_id <-> member_id and users.telegram_id atomically.
 */
async function tryRedeemBindCode({ db, ctx, text, logAction = null }) {
  const cleaned = String(text || '').trim().toUpperCase();
  if (!cleaned || cleaned.length < 6 || cleaned.length > 24 || !/^[A-Z0-9-]+$/.test(cleaned)) {
    return { handled: false };
  }

  const codeRow = await db.prepare('SELECT * FROM telegram_bind_codes WHERE UPPER(code) = UPPER(?)').get(cleaned);
  if (!codeRow) {
    return { handled: false };
  }

  if (codeRow.used_at) {
    await ctx.reply(
      `⚠️ <b>Bind Code Already Used</b>\n\nPlease generate a fresh one-time code on your Profile Page and send it here.`,
      { parse_mode: 'HTML', ...getMemberPersistentKeyboard() }
    );
    return { handled: true, bound: false };
  }

  const expiresMs = new Date(codeRow.expires_at).getTime();
  if (!isNaN(expiresMs) && expiresMs < Date.now()) {
    await ctx.reply(
      `⌛ <b>Bind Code Expired</b>\n\nPlease generate a new one-time code on your Profile Page and send it here.`,
      { parse_mode: 'HTML', ...getMemberPersistentKeyboard() }
    );
    return { handled: true, bound: false };
  }

  const tgId = String(ctx.from.id);
  const rawUsername = ctx.from?.username ? ctx.from.username.replace(/^@/, '') : '';
  const cleanUsername = rawUsername ? `@${rawUsername}` : null;
  const firstName = ctx.from?.first_name || '';
  const lastName = ctx.from?.last_name || '';

  const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(codeRow.user_id);
  if (!user) {
    await ctx.reply('⚠️ Associated user account no longer exists.');
    return { handled: true, bound: false };
  }

  let member = codeRow.member_id
    ? await db.prepare('SELECT * FROM savings_members WHERE id = ?').get(codeRow.member_id)
    : null;
  if (!member) {
    member = await weeklyTracker.resolveMemberForUser(db, user);
  }
  if (!member && ['super_admin', 'admin'].includes(user.role)) {
    const memberName = user.full_name || user.nickname || user.email;
    const ins = await db.prepare('INSERT INTO savings_members (name, status, telegram_id) VALUES (?, ?, ?)').run(memberName, 'active', tgId);
    member = await db.prepare('SELECT * FROM savings_members WHERE id = ?').get(ins.lastInsertRowid);
  }

  // Mark code used and clear any stale binding on other member/user rows holding this tgId
  await db.prepare('UPDATE telegram_bind_codes SET used_at = CURRENT_TIMESTAMP WHERE id = ?').run(codeRow.id);
  await db.prepare('UPDATE users SET telegram_id = NULL WHERE telegram_id = ? AND id != ?').run(tgId, user.id);
  await db.prepare('UPDATE users SET telegram_id = ?, telegram_username = COALESCE(?, telegram_username) WHERE id = ?').run(
    tgId,
    cleanUsername,
    user.id
  );

  if (member) {
    await db.prepare('UPDATE savings_members SET telegram_id = NULL WHERE telegram_id = ? AND id != ?').run(tgId, member.id);
    await db.prepare('UPDATE savings_members SET telegram_id = ? WHERE id = ?').run(tgId, member.id);
  }

  const botRole = user.role === 'super_admin' ? 'super_admin' : (user.role === 'admin' ? 'admin' : 'user');
  await db.prepare(`
    INSERT INTO bot_access (telegram_id, first_name, last_name, username, role, user_id, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(telegram_id) DO UPDATE SET
      first_name = COALESCE(NULLIF(excluded.first_name, ''), bot_access.first_name),
      last_name = COALESCE(NULLIF(excluded.last_name, ''), bot_access.last_name),
      username = COALESCE(NULLIF(excluded.username, ''), bot_access.username),
      role = excluded.role,
      user_id = excluded.user_id,
      updated_at = CURRENT_TIMESTAMP
  `).run(tgId, firstName, lastName, rawUsername, botRole, user.id);

  if (logAction) {
    logAction(user.id, 'TG_ACCOUNT_BOUND', `🔗 ${member?.name || user.nickname || user.email} bound Telegram ID ${tgId} via one-time code.`);
  }

  const isAdmin = ['super_admin', 'admin'].includes(botRole);
  const keyboard = isAdmin ? getAdminPersistentKeyboard(botRole === 'super_admin') : getMemberPersistentKeyboard();

  await ctx.reply(
    `✅ <b>Telegram Account Bound Successfully!</b>\n\n` +
    `👤 <b>Member:</b> ${escapeHtml(member?.name || user.full_name || user.nickname || user.email)}\n` +
    `🆔 <b>Telegram ID:</b> <code>${tgId}</code>\n\n` +
    `Use the menu buttons below anytime to view your balance, status, or download PDF &amp; CSV statements.`,
    { parse_mode: 'HTML', ...keyboard }
  );

  return { handled: true, bound: true, user, member };
}

/**
 * Compute lifetime paid including archived cycles if any exist, while also showing active cycle totals.
 */
async function computeMemberLifetimePaid(db, member, activePaid) {
  let archivedPaid = 0;
  try {
    const cycles = await db.prepare('SELECT snapshot_data FROM savings_cycles ORDER BY created_at ASC').all();
    for (const c of cycles) {
      if (!c.snapshot_data) continue;
      const snap = JSON.parse(c.snapshot_data);
      const snapMembers = snap.members || [];
      const matched = snapMembers.find(
        m => String(m.id) === String(member.id) || (m.name || '').toLowerCase() === (member.name || '').toLowerCase()
      );
      if (matched && Number(matched.total_paid) > 0) {
        archivedPaid += Number(matched.total_paid);
        continue;
      }
      // Or sum matching snapshot transactions
      const snapHistory = snap.history || [];
      const histPaid = snapHistory
        .filter(h => h.type === 'payment' && (
          String(h.member_id) === String(member.id) ||
          (h.member_name_snapshot || '').toLowerCase() === (member.name || '').toLowerCase()
        ))
        .reduce((s, h) => s + parseFloat(h.amount || 0), 0);
      archivedPaid += histPaid;
    }
  } catch (e) { }
  return {
    activePaid: Number(activePaid || 0),
    archivedPaid,
    lifetimePaid: Number(activePaid || 0) + archivedPaid
  };
}

/**
 * 💰 My Balance (DM-only, self-scoped)
 */
async function handleMyBalance(ctx, { db, bound, keyboard }) {
  if (!(await enforceDmPrivacy(ctx))) return;
  if (!bound?.member) return promptBindFirst(ctx);

  const trackingConfig = await weeklyTracker.getTrackingConfig(db);
  const summary = await weeklyTracker.reconcileMemberWeekly({
    db,
    member: bound.member,
    trackingConfig,
    createMissedTransactions: false
  });

  // Member since date: earliest historical transaction for this member or member.created_at
  let earliestDate = weeklyTracker.toDateStr(bound.member.created_at);
  try {
    const txMin = await db.prepare(
      "SELECT MIN(created_at) as d FROM savings_transactions WHERE member_id = ? AND type = 'payment'"
    ).get(bound.member.id);
    const txMinStr = weeklyTracker.toDateStr(txMin?.d);
    if (txMinStr && (!earliestDate || txMinStr < earliestDate)) {
      earliestDate = txMinStr;
    }
  } catch (e) { }

  const memberAge = statementGenerator.calculateAgeBreakdown(earliestDate || statementGenerator.CLUB_DEFAULT_START_DATE);
  const { activePaid, archivedPaid, lifetimePaid } = await computeMemberLifetimePaid(db, bound.member, summary.total_paid);

  const text =
    `💰 <b>MY BALANCE — ${escapeHtml(bound.member.name)}</b>\n\n` +
    `🟢 <b>Lifetime Paid:</b> ${statementGenerator.formatEtb(lifetimePaid)}\n` +
    (archivedPaid > 0
      ? `   • Current Cycle: ${statementGenerator.formatEtb(activePaid)}\n   • Archived Cycles: ${statementGenerator.formatEtb(archivedPaid)}\n`
      : '') +
    `💚 <b>Advance Balance:</b> ${summary.surplus_amount > 0 ? '+' : ''}${statementGenerator.formatEtb(summary.surplus_amount)}\n` +
    `🔴 <b>Outstanding / Missed:</b> ${summary.missed_carry_forward > 0 ? '-' : ''}${statementGenerator.formatEtb(summary.missed_carry_forward)}\n` +
    `📅 <b>Member Since:</b> ${escapeHtml(earliestDate || 'Active')} (<i>${escapeHtml(memberAge.text)}</i>)\n` +
    `📆 <b>Weekly Contribution Rate:</b> ${statementGenerator.formatEtb(summary.weekly_rate)}/wk`;

  return ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
}

/**
 * 📊 My Status (DM-only, self-scoped; archived cycle fallback shows last active week)
 */
async function handleMyStatus(ctx, { db, bound, keyboard }) {
  if (!(await enforceDmPrivacy(ctx))) return;
  if (!bound?.member) return promptBindFirst(ctx);

  const nowParts = weeklyTracker.getAddisDateParts();
  const trackingConfig = await weeklyTracker.getTrackingConfig(db);
  const summary = await weeklyTracker.reconcileMemberWeekly({
    db,
    member: bound.member,
    trackingConfig,
    createMissedTransactions: false
  });

  // Check if current cycle is completely empty right after an archive reset -> show last active week from latest archived cycle
  const txCountRow = await db.prepare('SELECT COUNT(*) as cnt FROM savings_transactions').get();
  const hasActiveCycleData = Number(txCountRow?.cnt || 0) > 0 || (summary.weekly_records || []).length > 0;

  if (!hasActiveCycleData) {
    const lastCycle = await db.prepare('SELECT * FROM savings_cycles ORDER BY created_at DESC LIMIT 1').get();
    if (lastCycle?.snapshot_data) {
      let snap = {};
      try { snap = JSON.parse(lastCycle.snapshot_data); } catch (e) { }
      const snapHistory = (snap.history || [])
        .filter(h => String(h.member_id) === String(bound.member.id) || (h.member_name_snapshot || '').toLowerCase() === (bound.member.name || '').toLowerCase())
        .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')));
      const lastTx = snapHistory[0];
      const snapMember = (snap.members || []).find(
        m => String(m.id) === String(bound.member.id) || (m.name || '').toLowerCase() === (bound.member.name || '').toLowerCase()
      );
      const lastPaid = Number(snapMember?.total_paid || 0);
      const lastExpected = Number(snapMember?.total_expected || lastPaid);
      const lastMissed = Math.max(0, lastExpected - lastPaid);
      const lastStatus = lastMissed > 0 ? 'MISSED' : 'PAID';
      const lastDate = lastTx ? (lastTx.due_date || weeklyTracker.toDateStr(lastTx.created_at)) : weeklyTracker.toDateStr(lastCycle.created_at);

      return ctx.reply(
        `📊 <b>MY STATUS — ${escapeHtml(bound.member.name)}</b>\n` +
        `🗄️ <i>[ARCHIVED CYCLE — LAST ACTIVE WEEK]</i>\n\n` +
        `📁 <b>Cycle:</b> ${escapeHtml(lastCycle.cycle_name)}\n` +
        `📅 <b>Last Active Date:</b> ${escapeHtml(lastDate || '-')}\n` +
        `💵 <b>Last Cycle Paid:</b> ${statementGenerator.formatEtb(lastPaid)}\n` +
        `📌 <b>Status:</b> <b>${lastStatus}</b> (Read-Only Archive)\n` +
        `🔴 <b>Outstanding:</b> ${statementGenerator.formatEtb(lastMissed)}`,
        { parse_mode: 'HTML', ...keyboard }
      );
    }
  }

  let statusLabel = 'PAID';
  if (summary.current_saturday_status === 'missed' || summary.missed_carry_forward > 0) {
    statusLabel = summary.current_saturday_paid > 0 ? 'PARTIAL' : 'MISSED';
  } else if (summary.current_saturday_status === 'partial') {
    statusLabel = 'PARTIAL';
  } else if (summary.current_saturday_status === 'pending' || summary.current_saturday_status === 'upcoming') {
    statusLabel = summary.current_saturday_remaining === 0 ? 'PAID' : 'PENDING (Due Sat 11:50 PM EAT)';
  }

  const missedLines = (summary.outstanding_records || []).length > 0
    ? summary.outstanding_records
        .map(r => `   • Sat ${r.due_date} (Week #${r.week_no || '-'}): −${statementGenerator.formatEtb(r.remaining_amount)}`)
        .join('\n')
    : '   • None (up to date)';

  const text =
    `📊 <b>MY WEEKLY STATUS — ${escapeHtml(bound.member.name)}</b>\n\n` +
    `📆 <b>Week #${summary.current_saturday_week_no}</b> (Sat ${summary.current_saturday_date})\n` +
    `💵 <b>This Week Paid / Expected:</b> ${statementGenerator.formatEtb(summary.current_saturday_paid)} / ${statementGenerator.formatEtb(summary.current_saturday_expected)}\n` +
    `💰 <b>Total Expected (Incl. Carried):</b> ${statementGenerator.formatEtb(summary.expected_this_saturday)}\n` +
    `📌 <b>Status:</b> <b>${statusLabel}</b>\n\n` +
    `🔴 <b>Carried Missed Dates (${summary.missed_weeks_count}):</b>\n${missedLines}\n\n` +
    `💚 <b>Advance Balance:</b> ${summary.surplus_amount > 0 ? '+' : ''}${statementGenerator.formatEtb(summary.surplus_amount)}\n` +
    `⏰ <b>Next Cutoff Time:</b> Sat ${summary.current_saturday_date} at <b>11:50 PM EAT</b>`;

  return ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
}

/**
 * Build interactive statement range submenu (DM-only).
 */
async function buildStatementSubmenu({ db, isAdmin = false, selfMemberId }) {
  const rows = [
    [
      Markup.button.callback('📅 This Month (PDF)', `stmt_pdf_month_${selfMemberId}`),
      Markup.button.callback('📆 This Year (PDF)', `stmt_pdf_year_${selfMemberId}`)
    ],
    [
      Markup.button.callback('🗂️ Full History (PDF)', `stmt_pdf_full_${selfMemberId}`),
      Markup.button.callback('⬇ CSV (This Month)', `stmt_csv_month_${selfMemberId}`)
    ],
    [
      Markup.button.callback('⬇ CSV (This Year)', `stmt_csv_year_${selfMemberId}`),
      Markup.button.callback('⬇ CSV (Full History)', `stmt_csv_full_${selfMemberId}`)
    ]
  ];

  try {
    const cycles = await db.prepare('SELECT id, cycle_name FROM savings_cycles ORDER BY created_at DESC LIMIT 3').all();
    for (const c of cycles) {
      const label = (c.cycle_name || `Cycle ${c.id}`).slice(0, 22);
      rows.push([
        Markup.button.callback(`🗄️ Archived: ${label} (PDF)`, `stmt_pdf_cycle_${selfMemberId}_${c.id}`),
        Markup.button.callback(`⬇ CSV`, `stmt_csv_cycle_${selfMemberId}_${c.id}`)
      ]);
    }
  } catch (e) { }

  if (isAdmin) {
    rows.push([Markup.button.callback('👥 Select Another Member (Admin)', 'stmt_admin_members')]);
  }

  return Markup.inlineKeyboard(rows);
}

/**
 * 📄 Send PDF or CSV statement file attachment (DM-only & strictly authorization-checked).
 */
async function handleSendStatement(ctx, {
  db,
  bound,
  profile,
  format = 'pdf',
  rangeType = 'month',
  cycleId = null,
  requestedMemberId = null,
  showSubmenu = false,
  keyboard
}) {
  if (!(await enforceDmPrivacy(ctx))) return;
  if (!bound?.member) return promptBindFirst(ctx);

  const isAdmin = Boolean(profile?.isAdmin);
  let effectiveMemberId = bound.member.id;

  if (requestedMemberId !== null && requestedMemberId !== undefined) {
    if (String(requestedMemberId) === 'group') {
      if (!isAdmin) {
        if (ctx.callbackQuery) {
          await ctx.answerCbQuery('⛔ Members can only download their own statement.', { show_alert: true }).catch(() => { });
        } else {
          await ctx.reply('⛔ Access Denied: You can only download your own statement.', keyboard);
        }
        return;
      }
      effectiveMemberId = null;
    } else if (String(requestedMemberId) !== String(bound.member.id)) {
      if (!isAdmin) {
        if (ctx.callbackQuery) {
          await ctx.answerCbQuery('⛔ Members can only download their own statement.', { show_alert: true }).catch(() => { });
        } else {
          await ctx.reply('⛔ Access Denied: You can only download your own statement.', keyboard);
        }
        return;
      }
      effectiveMemberId = requestedMemberId;
    }
  }

  const { data, pdfFilename, csvFilename, pdfBuffer, csvBuffer } = await statementGenerator.generateStatementFiles(db, {
    memberId: effectiveMemberId,
    rangeType,
    cycleId
  });

  const isCsv = format === 'csv';
  const filename = isCsv ? csvFilename : pdfFilename;
  const buffer = isCsv ? csvBuffer : pdfBuffer;
  const archiveBadge = data.isArchived ? '🗄️ <b>ARCHIVED (READ-ONLY)</b>\n' : '';
  const emptyNote = !data.hasActivity ? '\nℹ️ <i>No activity in this period (zeros reported).</i>' : '';

  const caption =
    `${isCsv ? '⬇' : '📄'} <b>${escapeHtml(data.scopeTitle)}</b>\n` +
    archiveBadge +
    `🟢 Period Collected: <b>${statementGenerator.formatEtb(data.summary.total_collected)}</b>\n` +
    `🔴 Missed / Owed: <b>${statementGenerator.formatEtb(data.summary.missed_outstanding)}</b>\n` +
    `📅 Generated: ${data.generatedAt} (EAT)` +
    emptyNote;

  await ctx.replyWithDocument({ source: buffer, filename }, { caption, parse_mode: 'HTML' });

  if (showSubmenu) {
    const submenu = await buildStatementSubmenu({ db, isAdmin, selfMemberId: bound.member.id });
    await ctx.reply(
      `📑 <b>Statement Range Options</b>\nChoose another timeframe, archived cycle, or Excel CSV download:`,
      { parse_mode: 'HTML', ...submenu }
    );
  }
}

/**
 * ❓ Help (DM-only, lists buttons + link to dashboard)
 */
async function handleMemberHelp(ctx, { isAdmin = false, isSuperAdmin = false, keyboard }) {
  if (!(await enforceDmPrivacy(ctx))) return;
  const text =
    `❓ <b>F.R.I.E.N.D.S BOT HELP &amp; MENU</b>\n\n` +
    `Everything works directly from your persistent menu buttons (no /commands needed):\n\n` +
    `• <b>💰 My Balance</b> — Lifetime paid, advance balance, outstanding debt &amp; member age\n` +
    `• <b>📊 My Status</b> — This week's paid/expected, status, carried missed dates &amp; Saturday 11:50 PM cutoff\n` +
    `• <b>📄 My Statement</b> — Downloads your PDF financial statement + range selector\n` +
    `• <b>⬇ CSV</b> — Downloads your Excel-ready CSV ledger\n` +
    `• <b>❓ Help</b> — Shows this guide &amp; dashboard link\n` +
    (isAdmin
      ? `\n🛡️ <b>Admin Tools:</b> Statements for any member/cycle, <b>📝 Post</b>, <b>👥 View Messages</b>, <b>💰 Check Savings</b>, <b>📊 Financial Summary</b>` +
        (isSuperAdmin ? `, <b>⚙️ Requests</b>, <b>🛡️ Manage Admins</b>` : '')
      : '') +
    `\n\n🌐 <b>Web Dashboard:</b> <a href="${DASHBOARD_URL}">${DASHBOARD_URL}</a>`;

  return ctx.reply(text, {
    parse_mode: 'HTML',
    disable_web_page_preview: true,
    ...keyboard
  });
}

module.exports = {
  escapeHtml,
  DASHBOARD_URL,
  getMemberPersistentKeyboard,
  getAdminPersistentKeyboard,
  enforceDmPrivacy,
  promptBindFirst,
  tryRedeemBindCode,
  handleMyBalance,
  handleMyStatus,
  buildStatementSubmenu,
  handleSendStatement,
  handleMemberHelp
};
