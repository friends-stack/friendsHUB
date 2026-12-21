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
const CYCLES_CACHE_TTL_MS = 60000;
const reportCyclesCache = new WeakMap();

async function getCachedRecentCycles(db) {
  if (db && typeof db === 'object') {
    const cached = reportCyclesCache.get(db);
    if (cached && (Date.now() - cached.ts) < CYCLES_CACHE_TTL_MS) {
      return cached.cycles;
    }
  }
  const cycles = await db.prepare('SELECT id, cycle_name FROM savings_cycles ORDER BY created_at DESC LIMIT 2').all().catch(() => []);
  const clean = Array.isArray(cycles) ? cycles : [];
  if (db && typeof db === 'object') {
    reportCyclesCache.set(db, { ts: Date.now(), cycles: clean });
  }
  return clean;
}

/**
 * Persistent Reply Keyboard Architecture (General Menu Only — NO My Progress, NO duplicate/specific buttons).
 * is_persistent: false preserves the native hide/show chevron button on mobile phones (Android & iOS).
 */
function getMemberPersistentKeyboard() {
  return Markup.keyboard([
    ['📊 My Account', '🧾 Report'],
    ['💰 Friends Savings', '📁 Materials'],
    ['🌐 Open Website', '❓ Help']
  ]).resize().persistent(false);
}

function getAdminPersistentKeyboard() {
  return Markup.keyboard([
    ['📊 My Account', '🧾 Report'],
    ['💰 Friends Savings', '📁 Materials'],
    ['⚙️ Admin Panel', '🌐 Open Website'],
    ['❓ Help']
  ]).resize().persistent(false);
}

function formatPlainAmount(val) {
  return Number(val || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function formatCompactEtb(val) {
  return `ETB ${Number(val || 0).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  })}`;
}

/**
 * Count trailing consecutive missed weekly contributions.
 * Member becomes Inactive if missed >= 3 consecutive closed/missed weeks.
 */
function countConsecutiveMissedWeeks(weeklyRecords = []) {
  if (!Array.isArray(weeklyRecords) || weeklyRecords.length === 0) return 0;
  const sorted = [...weeklyRecords].sort((a, b) => String(a.due_date || '').localeCompare(String(b.due_date || '')));
  let streak = 0;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const rec = sorted[i];
    if (rec.status === 'missed') {
      streak++;
    } else if (rec.status === 'pending' || rec.status === 'partial') {
      // An open in-progress Saturday hasn't closed yet; skip unless already closed
      if (!rec.is_closed) continue;
      break;
    } else {
      break;
    }
  }
  return streak;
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
  const keyboard = isAdmin ? getAdminPersistentKeyboard() : getMemberPersistentKeyboard();

  await ctx.reply(
    `✅ <b>Telegram Account Bound Successfully!</b>\n\n` +
    `👤 <b>Member:</b> ${escapeHtml(member?.name || user.full_name || user.nickname || user.email)}\n` +
    `🆔 <b>Telegram ID:</b> <code>${tgId}</code>\n\n` +
    `Use your menu buttons below (<b>📊 My Account</b>, <b>🧾 Report</b>, <b>💰 Friends Savings</b>, <b>❓ Help</b>) anytime.`,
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
 * 📊 My Account (Merged Balance + Weekly Status, with 3-consecutive-week Inactive rule)
 */
async function handleMyAccount(ctx, { db, bound, keyboard }) {
  if (!(await enforceDmPrivacy(ctx))) return;
  if (!bound?.member) return promptBindFirst(ctx);

  const trackingConfig = await weeklyTracker.getTrackingConfig(db);
  const [summary, txCountRow, cycles] = await Promise.all([
    weeklyTracker.reconcileMemberWeekly({
      db,
      member: bound.member,
      trackingConfig,
      createMissedTransactions: false
    }),
    db.prepare('SELECT COUNT(*) as cnt FROM savings_transactions').get(),
    db.prepare('SELECT id, cycle_name, created_at, snapshot_data FROM savings_cycles ORDER BY created_at DESC').all().catch(() => [])
  ]);

  // Member since date: earliest historical transaction (already computed inside summary) or member.created_at
  let earliestDate = weeklyTracker.toDateStr(bound.member.created_at);
  if (summary.earliest_payment_date && (!earliestDate || summary.earliest_payment_date < earliestDate)) {
    earliestDate = summary.earliest_payment_date;
  }

  let archivedPaid = 0;
  for (const c of (Array.isArray(cycles) ? cycles : [])) {
    if (!c.snapshot_data) continue;
    try {
      const snap = JSON.parse(c.snapshot_data);
      const matched = (snap.members || []).find(
        m => String(m.id) === String(bound.member.id) || (m.name || '').toLowerCase() === (bound.member.name || '').toLowerCase()
      );
      if (matched && Number(matched.total_paid) > 0) {
        archivedPaid += Number(matched.total_paid);
        continue;
      }
      archivedPaid += (snap.history || [])
        .filter(h => h.type === 'payment' && (
          String(h.member_id) === String(bound.member.id) ||
          (h.member_name_snapshot || '').toLowerCase() === (bound.member.name || '').toLowerCase()
        ))
        .reduce((s, h) => s + parseFloat(h.amount || 0), 0);
    } catch (e) { }
  }
  const activePaid = Number(summary.total_paid || 0);
  const lifetimePaid = activePaid + archivedPaid;

  const memberAge = statementGenerator.calculateAgeBreakdown(earliestDate || statementGenerator.CLUB_DEFAULT_START_DATE);

  const consecutiveMissed = countConsecutiveMissedWeeks(summary.weekly_records);
  const activityStatus = (bound.member.status === 'inactive' || consecutiveMissed >= 3) ? 'Inactive' : 'Active';
  const missedCount = Number(summary.missed_weeks_count || 0);
  const missedDatesValue = missedCount > 0 ? String(missedCount) : 'None';

  // Check if active pool is empty right after an archive reset -> surface archived cycle last week cleanly
  const hasActiveCycleData = Number(txCountRow?.cnt || 0) > 0 || (summary.weekly_records || []).length > 0;

  let weekSection = '';
  if (!hasActiveCycleData && Array.isArray(cycles) && cycles.length > 0) {
    const lastCycle = cycles[0];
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
      const lastDate = lastTx ? (lastTx.due_date || weeklyTracker.toDateStr(lastTx.created_at)) : weeklyTracker.toDateStr(lastCycle.created_at);

      weekSection =
        `📆 <b>Archived Cycle (${escapeHtml(lastCycle.cycle_name)} · ${escapeHtml(lastDate || '-')}):</b>\n` +
        `   • <b>Expected :</b> ${formatPlainAmount(lastExpected)}\n` +
        `   · <b>Paid:</b> ${statementGenerator.formatEtb(lastPaid)}\n` +
        `   • <b>Status:</b> ${lastMissed > 0 ? 'Inactive' : 'Active'} (Archived)\n` +
        `🔴 <b>Missed Dates :</b> ${lastMissed > 0 ? '1' : 'None'}`;
    }
  }

  if (!weekSection) {
    weekSection =
      `📆 <b>This Week (Week #${summary.current_saturday_week_no} · Sat ${summary.current_saturday_date}):</b>\n` +
      `   • <b>Expected :</b> ${formatPlainAmount(summary.expected_this_saturday)}\n` +
      `   · <b>Paid:</b> ${statementGenerator.formatEtb(summary.current_saturday_paid)}\n` +
      `   • <b>Status:</b> <b>${activityStatus}</b>\n` +
      `🔴 <b>Missed Dates :</b> ${missedDatesValue}`;
  }

  const text =
    `📊 <b>MY ACCOUNT — ${escapeHtml(bound.member.name)}</b>\n\n` +
    `🟢 <b>ur Total:</b>  ${formatPlainAmount(lifetimePaid)}\n` +
    (archivedPaid > 0
      ? `   • Current Cycle: ${formatPlainAmount(activePaid)} | Archived: ${formatPlainAmount(archivedPaid)}\n`
      : '') +
    `💚 <b>stored Balance:</b>  ${summary.surplus_amount > 0 ? '+' : ''}${formatPlainAmount(summary.surplus_amount)}\n` +
    `🔴 <b>Missed :</b>  ${formatPlainAmount(summary.missed_carry_forward)}\n` +
    `📅 <b>Started Date:</b> ${escapeHtml(earliestDate || 'Active')} (<i>${escapeHtml(memberAge.text)}</i>)\n\n` +
    weekSection;

  return ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
}

/**
 * 🧾 Report (STEP 1 — Format First): ONLY [ 📄 PDF ] [ 📊 CSV ] + [ 🔙 Go Back ]
 */
async function handleReportMenu(ctx, {
  db,
  bound,
  profile,
  targetMemberId = null,
  targetLabel = null,
  backTarget = 'home',
  isEdit = false
}) {
  if (!(await enforceDmPrivacy(ctx))) return;
  if (!bound?.member) return promptBindFirst(ctx);

  const isAdmin = Boolean(profile?.isAdmin);
  let targetKey = String(bound.member.id);
  if (targetMemberId && isAdmin) {
    targetKey = String(targetMemberId);
  }

  const rows = [
    [
      Markup.button.callback('📄 PDF', `rpt_fmt_pdf_${targetKey}_${backTarget}`),
      Markup.button.callback('📊 CSV', `rpt_fmt_csv_${targetKey}_${backTarget}`)
    ],
    [
      Markup.button.callback('🔙 Go Back', `rpt_back_${backTarget}`)
    ]
  ];

  const scopeNote = targetLabel ? `\n\n👤 Scope: <b>${escapeHtml(targetLabel)}</b>` : '';
  const text =
    `🧾 <b>REPORT &amp; FINANCIAL STATEMENTS</b>\n\n` +
    `Choose a format${scopeNote}`;

  if (isEdit && ctx.callbackQuery) {
    try {
      await ctx.editMessageText(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(rows) });
      return;
    } catch (e) { }
  }
  return ctx.reply(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(rows) });
}

/**
 * 🧾 Report (STEP 2 — Timeframe Selection, shown ONLY after format is chosen):
 * [ 📅 Monthly Snapshot ]  [ 📈 Yearly Performance ]
 * [ 🗂️ Complete Archive ]
 * [ 🔙 Go Back ]
 */
async function handleReportTimeframeMenu(ctx, {
  db,
  bound,
  profile,
  format = 'pdf',
  targetKey = null,
  backTarget = 'home',
  isEdit = true
}) {
  if (!(await enforceDmPrivacy(ctx))) return;
  if (!bound?.member) return promptBindFirst(ctx);

  const isAdmin = Boolean(profile?.isAdmin);
  const fmt = format === 'csv' ? 'csv' : 'pdf';
  const resolvedTarget = isAdmin && targetKey ? String(targetKey) : String(bound.member.id);

  let targetName = bound.member.name;
  if (resolvedTarget === 'group') {
    targetName = 'All Friends (Group)';
  } else if (resolvedTarget !== String(bound.member.id) && isAdmin) {
    try {
      const mRow = await db.prepare('SELECT name FROM savings_members WHERE id = ?').get(resolvedTarget);
      if (mRow?.name) targetName = mRow.name;
    } catch (e) { }
  }

  const rows = [
    [
      Markup.button.callback('📅 Monthly Snapshot', `stmt_${fmt}_month_${resolvedTarget}`),
      Markup.button.callback('📈 Yearly Performance', `stmt_${fmt}_year_${resolvedTarget}`)
    ],
    [
      Markup.button.callback('🗂️ Complete Archive', `stmt_${fmt}_full_${resolvedTarget}`)
    ]
  ];

  try {
    const cycles = await getCachedRecentCycles(db);
    for (const c of cycles) {
      const label = (c.cycle_name || `Cycle ${c.id}`).slice(0, 20);
      rows.push([
        Markup.button.callback(`🗄️ ${label} (${fmt.toUpperCase()})`, `stmt_${fmt}_cycle_${resolvedTarget}_${c.id}`)
      ]);
    }
  } catch (e) { }

  if (isAdmin) {
    rows.push([Markup.button.callback('👥 Select Member / Group (Admin)', `stmt_admin_members_${fmt}`)]);
  }

  rows.push([Markup.button.callback('🔙 Go Back', `rpt_step1_${resolvedTarget}_${backTarget}`)]);

  const fmtLabel = fmt === 'csv' ? '📊 CSV' : '📄 PDF';
  const text =
    `🧾 <b>REPORT &amp; FINANCIAL STATEMENTS</b>\n\n` +
    `Format: <b>${fmtLabel}</b>\n` +
    `Scope: <b>${escapeHtml(targetName)}</b>\n` +
    `Choose a timeframe below:`;

  if (isEdit && ctx.callbackQuery) {
    try {
      await ctx.editMessageText(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(rows) });
      return;
    } catch (e) { }
  }
  return ctx.reply(text, { parse_mode: 'HTML', ...Markup.inlineKeyboard(rows) });
}

/**
 * 💰 Friends Savings: Group Pool Overview ONLY (NO individual member data)
 */
async function handleFriendsSavings(ctx, { db, bound, profile, keyboard }) {
  if (!(await enforceDmPrivacy(ctx))) return;
  if (!profile?.canView && !bound?.member) {
    return promptBindFirst(ctx);
  }

  // Fast single-roundtrip parallel aggregates (avoids full statement + per-member reconciliation)
  const [payAgg, invRows, activeMembers, cycleDates] = await Promise.all([
    db.prepare("SELECT COALESCE(SUM(amount), 0) as collected, MIN(created_at) as min_date FROM savings_transactions WHERE type = 'payment'").get(),
    db.prepare("SELECT allocated_amount, profit, projected_profit, status FROM savings_investments WHERE status != 'archived'").all().catch(() => []),
    weeklyTracker.getActiveSavingsMembers(db),
    db.prepare('SELECT snapshot_data FROM savings_cycles ORDER BY created_at ASC LIMIT 2').all().catch(() => [])
  ]);

  let clubStartDate = statementGenerator.CLUB_DEFAULT_START_DATE;
  const minLiveStr = weeklyTracker.toDateStr(payAgg?.min_date);
  if (minLiveStr && minLiveStr < clubStartDate) clubStartDate = minLiveStr;
  for (const c of (Array.isArray(cycleDates) ? cycleDates : [])) {
    if (!c.snapshot_data) continue;
    try {
      const snap = JSON.parse(c.snapshot_data);
      for (const h of (snap.history || [])) {
        const hd = weeklyTracker.toDateStr(h.created_at);
        if (hd && hd < clubStartDate) clubStartDate = hd;
      }
    } catch (e) { }
  }

  const clubAge = statementGenerator.calculateAgeBreakdown(clubStartDate);
  const totalCollected = parseFloat(payAgg?.collected || 0);
  const investments = Array.isArray(invRows) ? invRows : [];
  const moneyAtWork = investments
    .filter(i => i.status === 'active')
    .reduce((s, i) => s + parseFloat(i.allocated_amount || 0), 0);
  const realizedProfit = investments
    .filter(i => i.status === 'completed')
    .reduce((s, i) => s + parseFloat(i.profit || i.projected_profit || 0), 0);
  const availableCapital = Math.max(0, totalCollected + realizedProfit - moneyAtWork);
  const memberCount = activeMembers.length;

  const text =
    `💰 <b>F.R.I.E.N.D.S OVERVIEW</b>\n\n` +
    `📅 <b>Saving Started:</b> ${escapeHtml(clubStartDate)} (<i>${escapeHtml(clubAge.text)}</i>)\n` +
    `👥 <b>Active Members:</b> ${memberCount}\n` +
    `🟢 <b>Total Saving:</b> ${formatCompactEtb(totalCollected)}\n` +
    `🟡 <b>Available :</b> ${formatCompactEtb(availableCapital)}\n` +
    `🔵 <b>Money at Work:</b> ${formatCompactEtb(moneyAtWork)}\n` +
    `📈 <b>Realized Profit:</b> ${formatCompactEtb(realizedProfit)}\n\n` +
    `<i>Keep Going F.R.I.E.N.D.S</i>`;

  return ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
}

// Keep legacy aliases exported cleanly for internal callers
const handleMyBalance = handleMyAccount;
const handleMyStatus = handleMyAccount;
const handleMyProgressMenu = handleReportMenu;

/**
 * Build interactive statement range submenu (DM-only).
 */
async function buildStatementSubmenu({ db, isAdmin = false, selfMemberId, format = 'pdf' }) {
  const fmt = format === 'csv' ? 'csv' : 'pdf';
  const rows = [
    [
      Markup.button.callback('📅 Monthly Snapshot', `stmt_${fmt}_month_${selfMemberId}`),
      Markup.button.callback('📈 Yearly Performance', `stmt_${fmt}_year_${selfMemberId}`)
    ],
    [
      Markup.button.callback('🗂️ Complete Archive', `stmt_${fmt}_full_${selfMemberId}`)
    ]
  ];

  try {
    const cycles = await getCachedRecentCycles(db);
    for (const c of cycles) {
      const label = (c.cycle_name || `Cycle ${c.id}`).slice(0, 22);
      rows.push([
        Markup.button.callback(`🗄️ Archived: ${label} (${fmt.toUpperCase()})`, `stmt_${fmt}_cycle_${selfMemberId}_${c.id}`)
      ]);
    }
  } catch (e) { }

  if (isAdmin) {
    rows.push([Markup.button.callback('👥 Select Member / Group (Admin)', `stmt_admin_members_${fmt}`)]);
  }
  rows.push([Markup.button.callback('🔙 Go Back', `rpt_step1_${selfMemberId}_home`)]);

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
  const fmtKey = isCsv ? 'csv' : 'pdf';
  const effectiveTargetKey = effectiveMemberId === null ? 'group' : String(effectiveMemberId);
  const filename = isCsv ? csvFilename : pdfFilename;
  const buffer = isCsv ? csvBuffer : pdfBuffer;
  const archiveBadge = data.isArchived ? '🗄️ <b>ARCHIVED (READ-ONLY)</b>\n' : '';
  const emptyNote = !data.hasActivity ? '\nℹ️ <i>No activity in this period (zeros reported).</i>' : '';

  const caption =
    `${isCsv ? '📊' : '📄'} <b>${escapeHtml(data.scopeTitle)}</b>\n` +
    archiveBadge +
    `🟢 Period Collected: <b>${statementGenerator.formatEtb(data.summary.total_collected)}</b>\n` +
    `🔴 Missed / Owed: <b>${statementGenerator.formatEtb(data.summary.missed_outstanding)}</b>\n` +
    `📅 Generated: ${data.generatedAt} (EAT)` +
    emptyNote;

  await ctx.replyWithDocument(
    { source: buffer, filename },
    {
      caption,
      parse_mode: 'HTML',
      ...Markup.inlineKeyboard([
        [
          Markup.button.callback('🔙 Go Back', `rpt_fmt_${fmtKey}_${effectiveTargetKey}_home`),
          Markup.button.callback('🔄 Change Format', `rpt_step1_${effectiveTargetKey}_home`)
        ]
      ])
    }
  );

  if (showSubmenu) {
    const submenu = await buildStatementSubmenu({ db, isAdmin, selfMemberId: bound.member.id, format: fmtKey });
    await ctx.reply(
      `📑 <b>Statement Range Options</b>\nChoose another timeframe, archived cycle, or download:`,
      { parse_mode: 'HTML', ...submenu }
    );
  }
}

/**
 * ❓ Help (DM-only, short guide to the 4 general buttons + Admin Panel if admin)
 */
async function handleMemberHelp(ctx, { isAdmin = false, keyboard }) {
  if (!(await enforceDmPrivacy(ctx))) return;
  const text =
    `❓ <b>F.R.I.E.N.D.S BOT GUIDE</b>\n\n` +
    `Use the menu buttons below (no commands needed):\n\n` +
    `• <b>📊 My Account</b> — Your total saved, stored balance, missed amount, active/inactive status &amp; weekly expectation\n` +
    `• <b>🧾 Report</b> — Inline options for This Month, This Year, Full History (PDF &amp; CSV)\n` +
    `• <b>💰 Friends Savings</b> — F.R.I.E.N.D.S overview, pool totals &amp; active members\n` +
    `• <b>📁 Materials</b> — Browse &amp; download all shared PDFs, Word documents &amp; files\n` +
    `• <b>🌐 Open Website</b> — Direct browser links to launch FriendsHUB in Chrome\n` +
    `• <b>❓ Help</b> — Shows this guide and dashboard link` +
    (isAdmin
      ? `\n\n🛡️ <b>⚙️ Admin Panel:</b> Inline hub for Post, Messages, Requests, Admins, Financial Review &amp; Member Reports`
      : '') +
    `\n\n🔒 <i>Private DM-only. To link/re-link your account, generate a one-time code on your Profile Page and paste it here.</i>\n` +
    `🌐 <b>Dashboard:</b> <a href="${DASHBOARD_URL}">${DASHBOARD_URL}</a>`;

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
  formatPlainAmount,
  formatCompactEtb,
  countConsecutiveMissedWeeks,
  enforceDmPrivacy,
  promptBindFirst,
  tryRedeemBindCode,
  handleMyAccount,
  handleMyProgressMenu,
  handleReportMenu,
  handleReportTimeframeMenu,
  handleFriendsSavings,
  handleMyBalance,
  handleMyStatus,
  buildStatementSubmenu,
  handleSendStatement,
  handleMemberHelp
};
