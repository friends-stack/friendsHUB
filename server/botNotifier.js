const fs = require('fs');
const path = require('path');
const { Markup } = require('telegraf');

// In-memory cache for deduplication and visit debouncing
const recentNotifications = new Map(); // key -> timestamp
const visitCooldowns = new Map(); // ip/userId -> timestamp
const paymentSchedules = new Map(); // schedKey -> { memberName, amount, n, saturdays, originalText, schedKey }

const DEDUPE_WINDOW_MS = 10000; // 10 seconds dedupe window for identical messages
const VISIT_COOLDOWN_MS = 5 * 60 * 1000; // 5 minutes visit notification cooldown

const escapeHtml = (str) => {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
};

const getAddisTime = () => {
  return new Date().toLocaleTimeString('en-US', {
    timeZone: 'Africa/Addis_Ababa',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
};

const getAddisDate = () => {
  return new Date().toLocaleDateString('en-US', {
    timeZone: 'Africa/Addis_Ababa',
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
};

/**
 * Calculate n consecutive Saturdays starting from the nearest upcoming Saturday (or today if Saturday)
 */
const getConsecutiveSaturdays = (startDate, count) => {
  const d = new Date(startDate || Date.now());
  const addisStr = d.toLocaleDateString('en-US', { timeZone: 'Africa/Addis_Ababa' });
  const localD = new Date(addisStr);
  const currentDay = localD.getDay(); // 0 = Sun, 6 = Sat
  const daysUntilSaturday = (6 - currentDay + 7) % 7;
  localD.setDate(localD.getDate() + daysUntilSaturday);

  const saturdays = [];
  for (let i = 0; i < count; i++) {
    const sat = new Date(localD);
    sat.setDate(localD.getDate() + i * 7);
    saturdays.push(
      sat.toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      })
    );
  }
  return saturdays;
};

const getPaymentSchedule = (key) => paymentSchedules.get(key);

/**
 * Fetch partitioned Admin and Super Admin Telegram Chat IDs.
 */
const getSeparatedRecipients = async (db) => {
  const superAdminRecipients = new Set();
  const adminRecipients = new Set();

  if (process.env.ADMIN_CHAT_ID && process.env.ADMIN_CHAT_ID !== 'YOUR_CHAT_ID') {
    const rawId = process.env.ADMIN_CHAT_ID.toString().trim();
    if (/^-?\d+$/.test(rawId)) {
      superAdminRecipients.add(rawId);
    }
  }

  try {
    const superRows = await db.prepare(`
      SELECT telegram_id FROM bot_access WHERE role = 'super_admin' AND telegram_id IS NOT NULL
      UNION
      SELECT telegram_id FROM users WHERE role = 'super_admin' AND telegram_id IS NOT NULL
    `).all();

    if (Array.isArray(superRows)) {
      for (const row of superRows) {
        if (!row || !row.telegram_id) continue;
        const tid = row.telegram_id.toString().trim();
        if (/^-?\d+$/.test(tid)) {
          superAdminRecipients.add(tid);
        }
      }
    }

    const adminRows = await db.prepare(`
      SELECT telegram_id FROM bot_access WHERE role = 'admin' AND telegram_id IS NOT NULL
      UNION
      SELECT telegram_id FROM users WHERE role = 'admin' AND telegram_id IS NOT NULL
    `).all();

    if (Array.isArray(adminRows)) {
      for (const row of adminRows) {
        if (!row || !row.telegram_id) continue;
        const tid = row.telegram_id.toString().trim();
        if (/^-?\d+$/.test(tid) && !superAdminRecipients.has(tid)) {
          adminRecipients.add(tid);
        }
      }
    }
  } catch (err) {
    console.error('⚠️ [botNotifier] Failed to load partitioned admin recipients from DB:', err.message);
  }

  return {
    superAdminRecipients: Array.from(superAdminRecipients),
    adminRecipients: Array.from(adminRecipients),
    allRecipients: Array.from(new Set([...superAdminRecipients, ...adminRecipients]))
  };
};

/**
 * Fetch all registered Admin and Super Admin Telegram Chat IDs.
 */
const getAdminRecipients = async (db) => {
  const { allRecipients } = await getSeparatedRecipients(db);
  return allRecipients;
};

/**
 * Calculate accurate financial totals grouped by category from underlying payment records.
 */
const calculateFinancialTotals = async (db) => {
  try {
    const [membersRows, txAggRows, weeklyAggRows, invRows] = await Promise.all([
      db.prepare('SELECT id, name FROM savings_members ORDER BY id ASC').all().catch(() => []),
      db.prepare(
        'SELECT member_id, type, COALESCE(SUM(amount::numeric), 0) as total, COUNT(*) as count FROM savings_transactions GROUP BY member_id, type'
      ).all().catch(() => []),
      db.prepare(
        "SELECT member_id, status, COALESCE(SUM(expected_amount::numeric - COALESCE(paid_amount::numeric, 0)), 0) as debt, COALESCE(SUM(expected_amount::numeric), 0) as exp FROM savings_weekly_records GROUP BY member_id, status"
      ).all().catch(() => null),
      db.prepare('SELECT allocated_amount, profit, projected_profit, status FROM savings_investments').all().catch(() => [])
    ]);

    const members = Array.isArray(membersRows) ? membersRows : [];
    const investments = Array.isArray(invRows) ? invRows : [];

    let totalReceived = 0;
    let paymentsCount = 0;
    const paidByMember = new Map();
    const fallbackExpByMember = new Map();

    for (const r of (Array.isArray(txAggRows) ? txAggRows : [])) {
      const mKey = String(r.member_id);
      const amt = parseFloat(r.total || 0);
      const cnt = parseInt(r.count || 0, 10);
      if (r.type === 'payment') {
        totalReceived += amt;
        paymentsCount += cnt;
        paidByMember.set(mKey, (paidByMember.get(mKey) || 0) + amt);
      } else if (r.type === 'missed' || r.type === 'expected') {
        fallbackExpByMember.set(mKey, (fallbackExpByMember.get(mKey) || 0) + amt);
      }
    }

    const weeklyMissedByMember = new Map();
    const hasWeeklyRows = Array.isArray(weeklyAggRows);
    if (hasWeeklyRows) {
      for (const w of weeklyAggRows) {
        if (w.status === 'missed') {
          const mKey = String(w.member_id);
          weeklyMissedByMember.set(mKey, {
            debt: Math.max(0, parseFloat(w.debt || 0)),
            exp: parseFloat(w.exp || 0)
          });
        }
      }
    }

    let totalOutstandingMissed = 0;
    const memberDebts = [];

    for (const m of members) {
      const mKey = String(m.id);
      const paid = paidByMember.get(mKey) || 0;
      let debt = 0;
      let expected = 0;
      if (hasWeeklyRows) {
        const w = weeklyMissedByMember.get(mKey);
        debt = w ? w.debt : 0;
        expected = w ? w.exp : 0;
      } else {
        expected = fallbackExpByMember.get(mKey) || 0;
        debt = Math.max(0, expected - paid);
      }

      totalOutstandingMissed += debt;
      memberDebts.push({
        id: m.id,
        name: m.name,
        paid,
        expected,
        debt
      });
    }

    const moneyAtWork = investments
      .filter((i) => i.status === 'active')
      .reduce((s, i) => s + parseFloat(i.allocated_amount || 0), 0);

    const completedProfits = investments
      .filter((i) => i.status === 'completed')
      .reduce((s, i) => s + parseFloat(i.profit || i.projected_profit || 0), 0);

    const completedCapital = investments
      .filter((i) => i.status === 'completed')
      .reduce((s, i) => s + parseFloat(i.allocated_amount || 0), 0);

    const remainingMoney = Math.max(0, (totalReceived + completedProfits) - moneyAtWork);

    return {
      totalReceived,
      paymentsCount,
      totalOutstandingMissed,
      moneyAtWork,
      completedProfits,
      completedCapital,
      remainingMoney,
      memberDebts,
      membersCount: members.length
    };
  } catch (err) {
    console.error('⚠️ [botNotifier] Error calculating financial totals:', err.message);
    return {
      totalReceived: 0,
      paymentsCount: 0,
      totalOutstandingMissed: 0,
      moneyAtWork: 0,
      completedProfits: 0,
      completedCapital: 0,
      remainingMoney: 0,
      memberDebts: [],
      membersCount: 0
    };
  }
};

/**
 * Calculate member's individual debt.
 */
const calculateMemberMissed = async (db, memberId) => {
  if (!memberId) return 0;
  try {
    try {
      const wRow = await db.prepare(
        "SELECT COALESCE(SUM(expected_amount::numeric - COALESCE(paid_amount::numeric, 0)), 0) as debt FROM savings_weekly_records WHERE member_id = ? AND status = 'missed'"
      ).get(memberId);
      if (wRow && wRow.debt !== undefined && wRow.debt !== null) {
        return Math.max(0, parseFloat(wRow.debt || 0));
      }
    } catch (wErr) { }

    const pRow = await db.prepare(
      "SELECT COALESCE(SUM(amount::numeric), 0) as t FROM savings_transactions WHERE member_id = ? AND type = 'payment'"
    ).get(memberId);
    const expRow = await db.prepare(
      "SELECT COALESCE(SUM(amount::numeric), 0) as t FROM savings_transactions WHERE member_id = ? AND type IN ('missed', 'expected')"
    ).get(memberId);

    const paid = parseFloat(pRow?.t || 0);
    const expected = parseFloat(expRow?.t || 0);
    return Math.max(0, expected - paid);
  } catch (err) {
    return 0;
  }
};

/**
 * Centralized function to deliver an HTML message to all Admins and Super Admin.
 * Handles deduplication, parallel async delivery, and catches errors gracefully.
 */
const sendToAllAdmins = async (bot, db, htmlMessage, extraOptions = {}) => {
  if (!bot) return { deliveredCount: 0, failedCount: 0 };

  const recipients = await getAdminRecipients(db);
  if (recipients.length === 0) {
    console.warn('⚠️ [botNotifier] No admin recipients available for notification.');
    return { deliveredCount: 0, failedCount: 0 };
  }

  // Deduplication check
  const dedupeKey = `${recipients.sort().join(',')}:${htmlMessage.substring(0, 100)}`;
  const now = Date.now();
  if (recentNotifications.has(dedupeKey)) {
    const lastSent = recentNotifications.get(dedupeKey);
    if (now - lastSent < DEDUPE_WINDOW_MS) {
      return { deliveredCount: 0, failedCount: 0, deduplicated: true };
    }
  }
  recentNotifications.set(dedupeKey, now);

  // Clean old entries in cache
  if (recentNotifications.size > 200) {
    for (const [k, v] of recentNotifications.entries()) {
      if (now - v > DEDUPE_WINDOW_MS * 2) recentNotifications.delete(k);
    }
  }

  let deliveredCount = 0;
  let failedCount = 0;

  const results = await Promise.allSettled(
    recipients.map(async (chatId) => {
      try {
        await bot.telegram.sendMessage(chatId, htmlMessage, {
          parse_mode: 'HTML',
          ...extraOptions
        });
        return { chatId, success: true };
      } catch (err) {
        console.warn(`⚠️ [botNotifier] Failed to deliver bot alert to ${chatId}:`, err.message);
        throw err;
      }
    })
  );

  for (const r of results) {
    if (r.status === 'fulfilled') deliveredCount++;
    else failedCount++;
  }

  return { deliveredCount, failedCount };
};

/**
 * Send Photo with caption to all Admins and Super Admin.
 */
const sendPhotoToAllAdmins = async (bot, db, photoSource, caption, extraOptions = {}) => {
  if (!bot) return;
  const recipients = await getAdminRecipients(db);

  await Promise.allSettled(
    recipients.map(async (chatId) => {
      try {
        await bot.telegram.sendPhoto(chatId, photoSource, {
          caption,
          parse_mode: 'HTML',
          ...extraOptions
        });
      } catch (err) {
        console.warn(`⚠️ [botNotifier] Failed to send photo to ${chatId}:`, err.message);
        // Fallback to text message
        bot.telegram.sendMessage(chatId, caption, { parse_mode: 'HTML' }).catch(() => { });
      }
    })
  );
};

/**
 * Send Document with caption to all Admins and Super Admin.
 */
const sendDocumentToAllAdmins = async (bot, db, docSource, filename, caption, extraOptions = {}) => {
  if (!bot) return;
  const recipients = await getAdminRecipients(db);

  await Promise.allSettled(
    recipients.map(async (chatId) => {
      try {
        await bot.telegram.sendDocument(chatId, docSource, {
          caption,
          filename,
          parse_mode: 'HTML',
          ...extraOptions
        });
      } catch (err) {
        console.warn(`⚠️ [botNotifier] Failed to send document to ${chatId}:`, err.message);
        bot.telegram.sendMessage(chatId, caption, { parse_mode: 'HTML' }).catch(() => { });
      }
    })
  );
};

/**
 * Fetch all approved bot recipients (Super Admin, Admins, and approved Members),
 * excluding any user marked as rejected or pending.
 */
const getApprovedMemberRecipients = async (db) => {
  const { allRecipients } = await getSeparatedRecipients(db);
  const recipientSet = new Set(allRecipients);
  const blockedIds = new Set();

  try {
    const rejectedRows = await db.prepare(
      "SELECT telegram_id FROM bot_access WHERE role IN ('rejected', 'pending') AND telegram_id IS NOT NULL"
    ).all();
    if (Array.isArray(rejectedRows)) {
      for (const row of rejectedRows) {
        if (row?.telegram_id) blockedIds.add(String(row.telegram_id).trim());
      }
    }

    const memberRows = await db.prepare(`
      SELECT telegram_id FROM bot_access WHERE role IN ('super_admin', 'admin', 'user') AND telegram_id IS NOT NULL
      UNION
      SELECT telegram_id FROM users WHERE role IN ('super_admin', 'admin', 'authorized') AND telegram_id IS NOT NULL
    `).all();
    if (Array.isArray(memberRows)) {
      for (const row of memberRows) {
        if (!row?.telegram_id) continue;
        const tid = String(row.telegram_id).trim();
        if (/^-?\d+$/.test(tid) && !blockedIds.has(tid)) {
          recipientSet.add(tid);
        }
      }
    }

    try {
      const boundMemberRows = await db.prepare(
        "SELECT telegram_id FROM savings_members WHERE telegram_id IS NOT NULL AND (status IS NULL OR (status != 'deleted' AND status != 'inactive'))"
      ).all();
      if (Array.isArray(boundMemberRows)) {
        for (const row of boundMemberRows) {
          if (!row?.telegram_id) continue;
          const tid = String(row.telegram_id).trim();
          if (/^-?\d+$/.test(tid) && !blockedIds.has(tid)) {
            recipientSet.add(tid);
          }
        }
      }
    } catch (smErr) { }
  } catch (err) {
    console.warn('⚠️ [botNotifier] Failed to load approved bot member recipients:', err.message);
  }

  return Array.from(recipientSet);
};

/**
 * Strip timestamp prefix (`1797...-`) so shared documents keep their original clean filename.
 */
const extractCleanFilename = (rawFilename, fallback = 'document') => {
  const base = (rawFilename || fallback || 'document').split('/').pop().split('?')[0];
  const hyphenIndex = base.indexOf('-');
  if (hyphenIndex !== -1 && /^\d+/.test(base.slice(0, hyphenIndex))) {
    const stripped = base.substring(hyphenIndex + 1);
    return stripped || base;
  }
  return base || fallback || 'document';
};

/**
 * Resolve a media/document URL into a reusable Telegram InputFile (`Buffer` or absolute URL).
 * Reads from local `uploadsDir` first, falls back to DB `file_storage`, then normalizes relative `/uploads/` URLs.
 */
const resolveTelegramFileSource = async ({ db, mediaUrl, uploadsDir, fallbackFilename = 'document' }) => {
  if (!mediaUrl) return null;
  const rawFilename = mediaUrl.split('/').pop().split('?')[0];
  const cleanFilename = extractCleanFilename(rawFilename, fallbackFilename);
  const filePath = uploadsDir ? path.join(uploadsDir, rawFilename) : null;

  if (filePath && fs.existsSync(filePath)) {
    return {
      source: fs.readFileSync(filePath),
      filename: cleanFilename
    };
  }

  if (db) {
    try {
      const storageRow = await db.prepare(
        'SELECT data, mime_type FROM file_storage WHERE path = ? OR path = ?'
      ).get(rawFilename, `/uploads/${rawFilename}`);
      if (storageRow && storageRow.data) {
        return {
          source: Buffer.from(storageRow.data, 'base64'),
          filename: cleanFilename,
          mimeType: storageRow.mime_type || undefined
        };
      }
    } catch (e) { }
  }

  const baseUrl = (process.env.WEBSITE_URL || 'https://friendshub-pewx.onrender.com').replace(/\/$/, '');
  const fullUrl = mediaUrl.startsWith('/') ? `${baseUrl}${mediaUrl}` : mediaUrl;
  return {
    url: fullUrl,
    filename: cleanFilename
  };
};

/**
 * Send Photo or Document to an explicit list of Telegram recipient IDs using independent Buffer copies.
 */
const sendMediaToRecipients = async (bot, recipients, mediaKind, resolvedSource, caption, extraOptions = {}) => {
  if (!bot || !Array.isArray(recipients) || recipients.length === 0) {
    return { deliveredCount: 0, failedCount: 0 };
  }

  const uniqueRecipients = Array.from(new Set(recipients.map((id) => String(id).trim()).filter((id) => /^-?\d+$/.test(id))));
  let deliveredCount = 0;
  let failedCount = 0;

  const results = await Promise.allSettled(
    uniqueRecipients.map(async (chatId) => {
      // Create a fresh Buffer view per recipient so multi-recipient fan-out never races on a consumed stream
      const inputFile = resolvedSource.source
        ? { source: Buffer.from(resolvedSource.source), filename: resolvedSource.filename }
        : { url: resolvedSource.url, filename: resolvedSource.filename };

      if (mediaKind === 'photo') {
        await bot.telegram.sendPhoto(chatId, inputFile, {
          caption,
          parse_mode: 'HTML',
          ...extraOptions
        });
      } else {
        await bot.telegram.sendDocument(chatId, inputFile, {
          caption,
          parse_mode: 'HTML',
          ...extraOptions
        });
      }
      return { chatId, success: true };
    })
  );

  for (const r of results) {
    if (r.status === 'fulfilled') deliveredCount++;
    else failedCount++;
  }

  return { deliveredCount, failedCount };
};

/**
 * Send a Document attachment to specific recipients (or all approved members if `recipients` omitted).
 */
const sendDocumentToRecipients = async (bot, db, docSource, filename, caption, extraOptions = {}, recipients = null) => {
  const targetRecipients = Array.isArray(recipients) ? recipients : await getApprovedMemberRecipients(db);
  const normalizedSource = Buffer.isBuffer(docSource)
    ? { source: docSource, filename: filename || 'document' }
    : docSource && docSource.source
      ? { source: docSource.source, filename: docSource.filename || filename || 'document' }
      : { url: docSource?.url || docSource, filename: docSource?.filename || filename || 'document' };

  return sendMediaToRecipients(bot, targetRecipients, 'document', normalizedSource, caption, extraOptions);
};

/**
 * 1. WEBSITE VISITS NOTIFICATION
 * SUPER_ADMIN:
 * 🌐 WEBSITE VISIT
 * 👤 Visitor: Ermias Gesgis
 * 🛡️ Role: SUPER_ADMIN
 * 📱 Telegram: @Orthopia_EG
 * 📅 Nov 20, 2026 | ⏰ 06:23 PM
 *
 * ADMIN:
 * 🌐 WEBSITE VISIT
 * 👤 Visitor: Ermias Gesgis
 * 📱 Telegram: @Orthopia_EG
 * 📅 Nov 20, 2026 | ⏰ 06:23 PM
 */
const notifyWebsiteVisit = async ({ bot, db, user, ip, path: reqPath }) => {
  if (!bot) return;

  // Incomplete info: unauthenticated guest / external visitor notifications are suppressed
  if (!user) {
    return;
  }

  const key = `user_${user.id}`;
  const now = Date.now();
  if (visitCooldowns.has(key)) {
    const lastVisit = visitCooldowns.get(key);
    if (now - lastVisit < VISIT_COOLDOWN_MS) {
      return; // Suppress high-frequency spam within cooldown window
    }
  }
  visitCooldowns.set(key, now);

  const time = getAddisTime();
  const date = getAddisDate();

  const visitorName = user.full_name || user.nickname || user.email || 'Member';
  const role = (user.role || 'MEMBER').toUpperCase();
  const telegram = user.telegram_username ? `@${user.telegram_username.replace(/^@/, '')}` : (user.telegram_id ? `ID: ${user.telegram_id}` : 'Not linked');

  const superAdminText =
    `🌐 <b>WEBSITE VISIT</b>\n\n` +
    `👤 <b>Visitor:</b> ${escapeHtml(visitorName)}\n` +
    `🛡️ <b>Role:</b> ${escapeHtml(role)}\n` +
    `📱 <b>Telegram:</b> ${escapeHtml(telegram)}\n` +
    `📅 ${date} | ⏰ ${time}`;

  const adminText =
    `🌐 <b>WEBSITE VISIT</b>\n\n` +
    `👤 <b>Visitor:</b> ${escapeHtml(visitorName)}\n` +
    `📱 <b>Telegram:</b> ${escapeHtml(telegram)}\n` +
    `📅 ${date} | ⏰ ${time}`;

  const { superAdminRecipients, adminRecipients } = await getSeparatedRecipients(db);

  await Promise.allSettled([
    ...superAdminRecipients.map((chatId) =>
      bot.telegram.sendMessage(chatId, superAdminText, { parse_mode: 'HTML' }).catch(() => { })
    ),
    ...adminRecipients.map((chatId) =>
      bot.telegram.sendMessage(chatId, adminText, { parse_mode: 'HTML' }).catch(() => { })
    )
  ]);
};

/**
 * LOGIN ATTEMPT NOTIFICATION (When an unauthenticated visitor attempts login with an email)
 * 🔐 LOGIN ATTEMPT
 * 📧 Attempted Email: ethio68@gmail.com
 * 📅 Nov 22, 2026 | ⏰ 04:57 AM
 */
const notifyLoginAttempt = async ({ bot, db, email, ip }) => {
  if (!bot || !email) return;

  const cleanEmail = String(email).trim().toLowerCase();
  const key = `login_attempt_${cleanEmail}`;
  const now = Date.now();
  if (visitCooldowns.has(key)) {
    const lastVisit = visitCooldowns.get(key);
    if (now - lastVisit < 15000) {
      return; // 15-second cooldown per email
    }
  }
  visitCooldowns.set(key, now);

  const time = getAddisTime();
  const date = getAddisDate();

  const text =
    `🔐 <b>LOGIN ATTEMPT</b>\n\n` +
    `📧 <b>Attempted Email:</b> ${escapeHtml(cleanEmail)}\n` +
    `📅 ${date} | ⏰ ${time}`;

  const recipients = await getAdminRecipients(db);
  await Promise.allSettled(
    recipients.map((chatId) =>
      bot.telegram.sendMessage(chatId, text, { parse_mode: 'HTML' }).catch(() => { })
    )
  );
};

const getShortDisplayName = (u) => {
  if (!u) return 'Member';
  if (u.nickname && String(u.nickname).trim()) return String(u.nickname).trim();
  if (u.full_name && String(u.full_name).trim()) return String(u.full_name).trim().split(/\s+/)[0];
  if (u.email && String(u.email).trim()) return String(u.email).trim().split('@')[0];
  return 'Member';
};

/**
 * 2. NEW CHATS NOTIFICATION (with Reply header & inline Reply button)
 */
const notifyNewChat = async ({ bot, db, sender, content, mediaUrl, mediaType, receiverId, replyToId = null, messageId = null, uploadsDir, via = 'Live Chat', excludeTgId = null }) => {
  if (!bot) return;

  const time = getAddisTime();
  const date = getAddisDate();
  const fromDisplay = sender?.email || sender?.nickname || sender?.full_name || 'Member';
  const viaDisplay = via || (receiverId ? 'Private Message' : 'Live Chat');

  let headerLine = `💬 <b>NEW CHAT MESSAGE</b>`;
  let replyPreviewLine = null;

  if (replyToId && db) {
    try {
      const parentMsg = await db.prepare(
        `SELECT m.sender_id, m.content, m.media_type, u.nickname, u.full_name, u.email
         FROM messages m
         LEFT JOIN users u ON (
           m.sender_id = u.id
           OR (m.sender_id = 4 AND (u.id = 1 OR u.email = 'ermiasgesgis@gmail.com'))
           OR (m.sender_id = 5 AND (u.id = 12 OR u.email = 'teshomeneri8@gmail.com'))
           OR (m.sender_id = 6 AND (u.id = 10 OR u.email = 'dirshageb@gmail.com'))
         )
         WHERE m.id = ?`
      ).get(replyToId);

      const replierName = getShortDisplayName(sender);
      let targetName = 'Member';
      if (parentMsg) {
        if (Number(parentMsg.sender_id) === 0 || parentMsg.media_type === 'announcement') {
          targetName = 'System';
        } else {
          targetName = getShortDisplayName(parentMsg);
        }
        if (parentMsg.content && String(parentMsg.content).trim()) {
          const rawPrev = String(parentMsg.content).trim();
          replyPreviewLine = `↪️ <b>Replying to:</b> "${escapeHtml(rawPrev.length > 70 ? `${rawPrev.slice(0, 67)}...` : rawPrev)}"`;
        } else if (parentMsg.media_type && parentMsg.media_type !== 'text') {
          replyPreviewLine = `↪️ <b>Replying to:</b> [${escapeHtml(parentMsg.media_type)} attachment]`;
        }
      }
      headerLine = `↩️ <b>${escapeHtml(replierName)} replied to ${escapeHtml(targetName)}'s msg</b>`;
    } catch (e) { }
  }

  const resolved = mediaUrl
    ? await resolveTelegramFileSource({ db, mediaUrl, uploadsDir })
    : null;

  const captionLines = [
    headerLine,
    ``,
    `👤 <b>From:</b> ${escapeHtml(fromDisplay)}`,
    `📍 <b>Via:</b> ${escapeHtml(viaDisplay)}`,
    `📅 ${date} | ⏰ ${time}`
  ];

  if (replyPreviewLine) {
    captionLines.push(replyPreviewLine);
  }

  if (resolved && mediaType !== 'image') {
    captionLines.push(`📄 <b>File:</b> <code>${escapeHtml(resolved.filename)}</code>`);
  }

  if (content && String(content).trim()) {
    captionLines.push(`💭 <b>Message:</b> "${escapeHtml(String(content).trim())}"`);
  } else if (!resolved || mediaType === 'image') {
    captionLines.push(`💭 <b>Message:</b> "${escapeHtml(content || '(Media attachment)')}"`);
  }

  const caption = captionLines.join('\n');
  const replyMarkup = (messageId !== null && messageId !== undefined)
    ? Markup.inlineKeyboard([[Markup.button.callback('↩️ Reply', `reply_msg_${messageId}`)]])
    : {};

  if (mediaUrl) {
    const excludeSet = new Set(
      excludeTgId ? [String(excludeTgId).trim()] : []
    );
    const recipients = (await getAdminRecipients(db)).filter((id) => !excludeSet.has(String(id).trim()));
    if (recipients.length === 0) return;

    if (mediaType === 'image') {
      await sendMediaToRecipients(bot, recipients, 'photo', resolved, caption, replyMarkup);
      return;
    } else {
      await sendMediaToRecipients(bot, recipients, 'document', resolved, caption, replyMarkup);
      return;
    }
  }

  await sendToAllAdmins(bot, db, caption, replyMarkup);
};

/**
 * 3. MESSAGE UPDATE NOTIFICATION RULES
 * Person performing the update       Recipients
 * SUPER_ADMIN + CLERK                SUPER_ADMIN + ADMIN
 * SUPER_ADMIN without CLERK          SUPER_ADMIN only
 * ADMIN + CLERK                      SUPER_ADMIN + ADMIN
 * Ordinary user                      No administrative update
 */
const notifyMessageUpdate = async ({ bot, db, editorUser, newContent, oldContent }) => {
  if (!bot || !editorUser) return;

  let clerkId = null;
  try {
    const clerkSetting = await db.prepare("SELECT value FROM system_settings WHERE key = 'clerk_id'").get();
    if (clerkSetting && clerkSetting.value) {
      clerkId = parseInt(clerkSetting.value, 10);
    }
  } catch (e) { }

  const isClerk = (clerkId !== null && editorUser.id === clerkId) || editorUser.role === 'clerk';
  const role = (editorUser.role || '').toLowerCase();
  const isSuperAdmin = role === 'super_admin';
  const isAdmin = role === 'admin';

  let targetAudience = null; // 'all' | 'super_only' | null
  let roleTitle = '';

  if (isSuperAdmin && isClerk) {
    targetAudience = 'all';
    roleTitle = 'SUPER_ADMIN + CLERK';
  } else if (isSuperAdmin && !isClerk) {
    targetAudience = 'super_only';
    roleTitle = 'SUPER_ADMIN';
  } else if (isAdmin && isClerk) {
    targetAudience = 'all';
    roleTitle = 'ADMIN + CLERK';
  } else if (isAdmin && !isClerk) {
    targetAudience = 'super_only';
    roleTitle = 'ADMIN';
  } else {
    // Ordinary user -> No administrative update
    return;
  }

  const time = getAddisTime();
  const date = getAddisDate();
  const editorDisplay = editorUser.email || editorUser.nickname || editorUser.full_name || 'User';

  const text =
    `✏️ <b>MESSAGE UPDATED</b>\n\n` +
    `👤 <b>Editor:</b> ${escapeHtml(editorDisplay)}\n` +
    `🛡️ <b>Role:</b> <code>${escapeHtml(roleTitle)}</code>\n` +
    `📅 ${date} | ⏰ ${time}\n` +
    `💭 <b>Updated Message:</b> "${escapeHtml(newContent)}"` +
    (oldContent ? `\n📝 <b>Original:</b> "${escapeHtml(oldContent)}"` : '');

  const { superAdminRecipients, adminRecipients } = await getSeparatedRecipients(db);

  if (targetAudience === 'all') {
    const recipients = Array.from(new Set([...superAdminRecipients, ...adminRecipients]));
    await Promise.allSettled(
      recipients.map((chatId) =>
        bot.telegram.sendMessage(chatId, text, { parse_mode: 'HTML' }).catch(() => { })
      )
    );
  } else if (targetAudience === 'super_only') {
    await Promise.allSettled(
      superAdminRecipients.map((chatId) =>
        bot.telegram.sendMessage(chatId, text, { parse_mode: 'HTML' }).catch(() => { })
      )
    );
  }
};

/**
 * 3. NEW MEDIA NOTIFICATION
 */
const notifyNewMedia = async ({ bot, db, uploader, title, caption: mediaCaption, mediaUrl, mediaType, category, uploadsDir }) => {
  if (!bot) return;

  const time = getAddisTime();
  const date = getAddisDate();
  const uploaderName = uploader?.nickname || uploader?.full_name || uploader?.email || 'Platform Admin';
  const categoryLabel = category || 'Gallery';

  const notificationCaption =
    `🖼️ <b>NEW MEDIA POSTED</b>\n\n` +
    `📁 <b>Category:</b> <b>${escapeHtml(categoryLabel)}</b>\n` +
    `👤 <b>Posted by:</b> ${escapeHtml(uploaderName)}\n` +
    `🏷️ <b>Title:</b> <b>${escapeHtml(title || 'Community Photo')}</b>\n` +
    (mediaCaption ? `📝 <b>Caption:</b> "${escapeHtml(mediaCaption)}"\n` : '') +
    `📅 <b>Date:</b> ${date} | ⏰ <b>Time:</b> ${time}`;

  if (mediaUrl) {
    const resolved = await resolveTelegramFileSource({ db, mediaUrl, uploadsDir });
    const isImage = mediaType === 'image' || (!mediaType && /\.(jpg|jpeg|png|gif|webp)$/i.test(resolved?.filename || mediaUrl));
    const recipients = await getAdminRecipients(db);
    await sendMediaToRecipients(bot, recipients, isImage ? 'photo' : 'document', resolved, notificationCaption);
    return;
  }

  await sendToAllAdmins(bot, db, notificationCaption);
};

/**
 * 4. NEW PAYMENTS NOTIFICATION WITH ACCURATE FINANCIAL SUMMARY
 */
const notifyNewPayment = async ({ bot, db, memberName, amount, type, clerkName, notes, memberId }) => {
  if (!bot) return;

  const totals = await calculateFinancialTotals(db);
  const memberMissed = memberId ? await calculateMemberMissed(db, memberId) : 0;
  const time = getAddisTime();
  const date = getAddisDate();

  const formattedAmount = Number(amount || 0).toLocaleString();
  const formattedTotalReceived = Number(totals.totalReceived).toLocaleString();
  const formattedMemberMissed = Number(memberMissed).toLocaleString();
  const formattedTotalMissed = Number(totals.totalOutstandingMissed).toLocaleString();
  const formattedRemainingMoney = Number(totals.remainingMoney).toLocaleString();
  const formattedMoneyAtWork = Number(totals.moneyAtWork).toLocaleString();

  // Determine weekly amount to calculate covered weeks n
  let weeklyAmount = 300;
  try {
    const cfg = await db.prepare('SELECT weekly_amount FROM savings_config ORDER BY effective_date DESC, id DESC LIMIT 1').get();
    if (cfg && cfg.weekly_amount) {
      weeklyAmount = parseFloat(cfg.weekly_amount) || 300;
    }
  } catch (e) { }

  const n = Math.max(1, Math.round(Number(amount || 0) / weeklyAmount));
  const saturdays = getConsecutiveSaturdays(Date.now(), n);

  const message =
    `💰 <b>PAYMENT RECEIVED</b>\n\n` +
    `👤 <b>Member:</b> <b>${escapeHtml(memberName)}</b>\n` +
    `💵 <b>Amount:</b> <b>ETB ${formattedAmount}</b>\n` +
    `📂 <b>Category:</b> Weekly Savings\n` +
    `✍️ <b>Clerk:</b> ${escapeHtml(clerkName || 'Admin')}\n` +
    `📝 <b>Notes:</b> <i>"${escapeHtml(notes || 'Weekly savings payment')}"</i>\n` +
    `📅 ${date} | ⏰ ${time}\n\n` +
    `📊 <b>FINANCIAL SUMMARY (WEEKLY SAVINGS)</b>\n` +
    `• 🟢 <b>Total Money Received:</b> ETB ${formattedTotalReceived}\n` +
    `• 👤 <b>Member's Remaining Missed:</b> ETB ${formattedMemberMissed}\n` +
    `• ⚠️ <b>Total Outstanding Missed:</b> ETB ${formattedTotalMissed}\n` +
    `• 🟡 <b>Available Working Capital for the team:</b> ETB ${formattedRemainingMoney} (Cash & Bank)\n` +
    `• 🔵 <b>Active Investments:</b> ETB ${formattedMoneyAtWork}`;

  const schedKey = `s_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
  paymentSchedules.set(schedKey, {
    memberName,
    amount: formattedAmount,
    n,
    saturdays,
    originalText: message,
    schedKey
  });

  if (paymentSchedules.size > 200) {
    const oldestKey = paymentSchedules.keys().next().value;
    paymentSchedules.delete(oldestKey);
  }

  const keyboard = Markup.inlineKeyboard([
    [Markup.button.callback(`📅 View ${n}-Week Schedule`, `view_sched_${schedKey}`)]
  ]);

  await sendToAllAdmins(bot, db, message, keyboard);
};

/**
 * 5. MISSED PAYMENTS NOTIFICATION WITH ACCURATE OUTSTANDING TOTALS
 */
const notifyMissedPayment = async ({ bot, db, memberName, amount, clerkName, notes, memberId }) => {
  if (!bot) return;

  const totals = await calculateFinancialTotals(db);
  const memberMissed = memberId ? await calculateMemberMissed(db, memberId) : 0;
  const time = getAddisTime();
  const date = getAddisDate();

  const formattedAmount = Number(amount || 0).toLocaleString();
  const formattedMemberMissed = Number(memberMissed).toLocaleString();
  const formattedTotalMissed = Number(totals.totalOutstandingMissed).toLocaleString();
  const formattedTotalReceived = Number(totals.totalReceived).toLocaleString();
  const formattedRemainingMoney = Number(totals.remainingMoney).toLocaleString();

  const message =
    `⚠️ <b>MISSED PAYMENT RECORDED</b>\n\n` +
    `👤 <b>Member:</b> <b>${escapeHtml(memberName)}</b>\n` +
    `💵 <b>Missed Amount:</b> <b>ETB ${formattedAmount}</b>\n` +
    `📂 <b>Payment Category:</b> <b>Missed / Overdue Savings</b> (<code>saving_missed</code>)\n` +
    `✍️ <b>Recorded by:</b> ${escapeHtml(clerkName || 'Clerk / System')}\n` +
    (notes ? `📝 <b>Notes:</b> <i>"${escapeHtml(notes)}"</i>\n` : '') +
    `📅 <b>Date:</b> ${date} | ⏰ <b>Time:</b> ${time}\n\n` +
    `━━━━━━━━━━━━━━━━━━━━━━━━\n` +
    `📊 <b>FINANCIAL SUMMARY (MISSED PAYMENTS)</b>\n` +
    `• ⚠️ <b>Member's Total Missed:</b> ETB ${formattedMemberMissed}\n` +
    `• 🔴 <b>Total Outstanding Money:</b> ETB ${formattedTotalMissed}\n` +
    `• 🟢 <b>Total Money Received to Date:</b> ETB ${formattedTotalReceived}\n` +
    `• 🟡 <b>Available Working Capital:</b> ETB ${formattedRemainingMoney}\n` +
    `━━━━━━━━━━━━━━━━━━━━━━━━\n` +
    `<i>Delivered automatically to all platform administrators.</i>`;

  await sendToAllAdmins(bot, db, message);
};

/**
 * 6. FINANCIAL SUMMARIES GROUPED BY PAYMENT CATEGORY
 */
const formatFinancialSummaryText = (totals) => {
  const fmt = (n) => Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
  const formattedReceived = fmt(totals.totalReceived);
  const formattedMissed = fmt(totals.totalOutstandingMissed);
  const formattedWorkingCapital = fmt(totals.remainingMoney);
  const formattedMoneyAtWork = fmt(totals.moneyAtWork);
  const formattedProfits = fmt(totals.completedProfits);

  let text =
    `📊 <b>FINANCIAL REVIEW</b>\n\n` +
    `📁 <b>PART 1: WEEKLY REPORT</b>\n` +
    `• 🟢 <b>Received:</b> ETB ${formattedReceived}\n` +
    `• <b>Number of payment:</b> ${totals.paymentsCount}\n` +
    `• 🔴 <b>Missed  :</b> ETB ${formattedMissed}\n` +
    `• 👥 <b>Tracked Members:</b> ${totals.membersCount}\n\n` +
    `📁 <b>PART 2: BUSINESS REPORT</b>\n` +
    `• 🔵 <b>Money at Work:</b> ETB ${formattedMoneyAtWork}\n` +
    `• 📈 <b>Profits:</b> ETB ${formattedProfits}\n\n` +
    `📁 <b>PART 3: CASH &amp; WORKING CAPITAL</b>\n` +
    `• 🟡 <b>Available :</b> ETB ${formattedWorkingCapital}\n\n` +
    `━━━━━━━━━━━━━━━━━━━━━━━━\n` +
    `👥 <b>INDIVIDUAL MEMBER</b>\n`;

  if (totals.memberDebts && totals.memberDebts.length > 0) {
    totals.memberDebts.forEach((m, idx) => {
      const statusIcon = m.debt > 0 ? '⚠️' : '✅';
      text +=
        `${idx + 1}. <b>${escapeHtml(m.name)}:</b>\n` +
        `   • Paid: ETB ${fmt(m.paid)}\n` +
        `   • Missed Debt: ETB ${fmt(m.debt)} ${statusIcon}\n`;
    });
  } else {
    text += `<i>No member transactions recorded yet.</i>\n`;
  }

  text += `\n<i>Verified by the clerk</i>`;
  return text;
};

module.exports = {
  getAdminRecipients,
  getApprovedMemberRecipients,
  getSeparatedRecipients,
  resolveTelegramFileSource,
  extractCleanFilename,
  calculateFinancialTotals,
  calculateMemberMissed,
  getConsecutiveSaturdays,
  getPaymentSchedule,
  sendToAllAdmins,
  sendPhotoToAllAdmins,
  sendDocumentToAllAdmins,
  sendDocumentToRecipients,
  notifyWebsiteVisit,
  notifyLoginAttempt,
  notifyNewChat,
  notifyMessageUpdate,
  notifyNewMedia,
  notifyNewPayment,
  notifyMissedPayment,
  formatFinancialSummaryText
};
