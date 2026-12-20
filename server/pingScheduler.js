const weeklyTracker = require('./weeklyTracker');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function formatNum(amount) {
  return Number(amount || 0).toLocaleString('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  });
}

function buildPingMessage(pingType, { dueThisWeek, carriedMissed, totalDue }) {
  const x = formatNum(dueThisWeek);
  const y = formatNum(carriedMissed);
  const z = formatNum(totalDue);

  if (pingType === '1100') {
    return `🚨 FINAL REMINDER — 50 min left. Still owing: ETB ${z}. After 11:50 PM this counts as MISSED.`;
  }
  return `⏰ Reminder: you haven't paid this week. Due: ETB ${x} · Carried missed: ETB ${y} · Total: ETB ${z} · Auto-check 11:50 PM.`;
}

/**
 * Check if the current pool has been archived with no active weekly tracking yet.
 */
async function isCycleArchivedState(db) {
  const txCnt = await db.prepare('SELECT COUNT(*) as c FROM savings_transactions').get();
  const wkCnt = await db.prepare('SELECT COUNT(*) as c FROM savings_weekly_records').get();
  const cycCnt = await db.prepare('SELECT COUNT(*) as c FROM savings_cycles').get();
  const hasActiveActivity = Number(txCnt?.c || 0) > 0 || Number(wkCnt?.c || 0) > 0;
  return !hasActiveActivity && Number(cycCnt?.c || 0) > 0;
}

/**
 * Dispatch pre-deadline Saturday ping ('1030' or '1100') for unpaid members.
 * Re-queries payment status right before each send, respects opt-out/closed/archived checks,
 * retries 2x with exponential backoff, and persists ping_log(saturday_date, member_id, type).
 */
async function runPreDeadlinePings({
  db,
  bot,
  pingType = '1030',
  now = new Date(),
  isPostgres = false,
  logAction = null,
  retryDelaysMs = [2000, 5000]
} = {}) {
  if (!db || !bot) {
    return { skippedReason: 'missing_db_or_bot', sent: [], skipped: [], failed: [] };
  }

  await weeklyTracker.ensureWeeklyTrackingSchema(db, { isPostgres, now });
  const nowParts = weeklyTracker.getAddisDateParts(now);

  // Strict guard: only send Saturday pre-deadline pings on Saturday before 11:50 PM EAT
  if (nowParts.weekday !== 6) {
    return { skippedReason: 'not_saturday', sent: [], skipped: [], failed: [] };
  }
  if (nowParts.minutesOfDay >= (weeklyTracker.CUTOFF_HOUR * 60 + weeklyTracker.CUTOFF_MINUTE)) {
    return { skippedReason: 'week_closed_past_cutoff', sent: [], skipped: [], failed: [] };
  }

  if (await isCycleArchivedState(db)) {
    return { skippedReason: 'cycle_archived', sent: [], skipped: [], failed: [] };
  }

  const trackingConfig = await weeklyTracker.getTrackingConfig(db, now);
  if (nowParts.dateStr < trackingConfig.startSat) {
    return { skippedReason: 'before_tracking_start', sent: [], skipped: [], failed: [] };
  }

  const saturdayDate = nowParts.dateStr;
  const activeMembers = await weeklyTracker.getActiveSavingsMembers(db);
  const boundRows = await db.prepare("SELECT * FROM savings_members WHERE (status IS NULL OR (status != 'deleted' AND status != 'inactive')) AND telegram_id IS NOT NULL").all();
  const seenMemberIds = new Set(activeMembers.map(m => String(m.id)));
  const candidateMembers = [...activeMembers];
  for (const bm of boundRows) {
    if (!seenMemberIds.has(String(bm.id))) {
      candidateMembers.push(bm);
      seenMemberIds.add(String(bm.id));
    }
  }
  const sent = [];
  const skipped = [];
  const failed = [];

  for (const candidate of candidateMembers) {
    // 1. Check ping_log first (skip already sent)
    const alreadyLogged = await db.prepare(
      "SELECT id, status FROM ping_log WHERE saturday_date = ? AND member_id = ? AND type = ? AND status = 'sent'"
    ).get(saturdayDate, candidate.id, pingType);
    if (alreadyLogged) {
      skipped.push({ member_id: candidate.id, reason: 'already_sent' });
      continue;
    }

    // 2. Re-query member & fresh payment status AT SEND TIME (not batch time!)
    const freshMember = await db.prepare('SELECT * FROM savings_members WHERE id = ?').get(candidate.id);
    if (!freshMember || freshMember.status === 'deleted' || freshMember.status === 'inactive') {
      skipped.push({ member_id: candidate.id, reason: 'member_inactive' });
      continue;
    }

    if (Number(freshMember.ping_opt_out || 0) === 1) {
      skipped.push({ member_id: candidate.id, reason: 'opted_out' });
      continue;
    }

    // Resolve member's DM Telegram ID (savings_members.telegram_id or linked users.telegram_id)
    let targetTgId = freshMember.telegram_id ? String(freshMember.telegram_id).trim() : null;
    if (!targetTgId && candidate.user_id) {
      const uRow = await db.prepare('SELECT telegram_id FROM users WHERE id = ?').get(candidate.user_id);
      if (uRow?.telegram_id) targetTgId = String(uRow.telegram_id).trim();
    }
    if (!targetTgId || !/^\d+$/.test(targetTgId)) {
      skipped.push({ member_id: candidate.id, reason: 'unbound_telegram' });
      continue;
    }

    const freshSummary = await weeklyTracker.reconcileMemberWeekly({
      db,
      member: freshMember,
      trackingConfig,
      now,
      createMissedTransactions: false
    });

    // Skip if week is CLOSED or ARCHIVED
    if (
      freshSummary.current_saturday_week_status === 'CLOSED' ||
      freshSummary.current_saturday_week_status === 'ARCHIVED'
    ) {
      skipped.push({ member_id: candidate.id, reason: 'week_closed' });
      continue;
    }

    // Skip if paidThisWeek >= expectedThisWeek
    const paidThisWeek = Number(freshSummary.current_saturday_paid || 0);
    const expectedThisWeek = Number(freshSummary.current_saturday_expected || freshSummary.weekly_rate || 0);
    if (paidThisWeek >= expectedThisWeek || freshSummary.current_saturday_remaining <= 0) {
      skipped.push({ member_id: candidate.id, reason: 'already_paid' });
      continue;
    }

    const dueThisWeek = Number(freshSummary.current_saturday_remaining || Math.max(0, expectedThisWeek - paidThisWeek));
    const carriedMissed = Number(freshSummary.missed_carry_forward || 0);
    const totalDue = dueThisWeek + carriedMissed;
    const msgText = buildPingMessage(pingType, { dueThisWeek, carriedMissed, totalDue });

    // 3. Deliver via private DM only (targetTgId is positive user chat ID) with 2 retries & backoff
    let delivered = false;
    let lastErr = null;
    const maxAttempts = 1 + retryDelaysMs.length; // initial + 2 retries = 3 attempts

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      // Re-verify fresh payment status right before each retry too!
      if (attempt > 0) {
        await sleep(retryDelaysMs[attempt - 1]);
        const recheck = await weeklyTracker.reconcileMemberWeekly({
          db,
          member: freshMember,
          trackingConfig,
          now,
          createMissedTransactions: false
        });
        if (recheck.current_saturday_paid >= recheck.current_saturday_expected || recheck.current_saturday_remaining <= 0) {
          skipped.push({ member_id: candidate.id, reason: 'paid_during_retry' });
          delivered = null;
          break;
        }
      }

      try {
        await bot.telegram.sendMessage(targetTgId, msgText, { parse_mode: 'HTML' });
        delivered = true;
        break;
      } catch (err) {
        lastErr = err;
        console.warn(`⚠️ [pingScheduler] ${pingType} attempt ${attempt + 1}/${maxAttempts} failed for ${freshMember.name}:`, err.message);
      }
    }

    if (delivered === null) {
      continue;
    }

    if (delivered) {
      await db.prepare(`
        INSERT INTO ping_log (week_id, saturday_date, member_id, type, status, error_message, sent_at)
        VALUES (?, ?, ?, ?, 'sent', NULL, CURRENT_TIMESTAMP)
        ON CONFLICT(saturday_date, member_id, type) DO UPDATE SET
          status = 'sent',
          week_id = COALESCE(excluded.week_id, ping_log.week_id),
          error_message = NULL,
          sent_at = CURRENT_TIMESTAMP
      `).run(freshSummary.current_saturday_week_id || null, saturdayDate, candidate.id, pingType);

      if (logAction) {
        logAction(null, 'WEEKLY_PING_SENT', `📨 Pre-deadline ping (${pingType}) delivered to ${freshMember.name} (Total owing: ETB ${totalDue}).`);
      }
      sent.push({ member_id: candidate.id, member_name: freshMember.name, totalDue, type: pingType });
    } else {
      const errMsg = lastErr?.message || 'Telegram delivery failed after 2 retries';
      // Log failure to system logs/History (leaving ping_log unmarked as 'sent' so backfill/retry knows it failed, or marked failed)
      await db.prepare(`
        INSERT INTO ping_log (week_id, saturday_date, member_id, type, status, error_message, sent_at)
        VALUES (?, ?, ?, ?, 'failed', ?, CURRENT_TIMESTAMP)
        ON CONFLICT(saturday_date, member_id, type) DO UPDATE SET
          status = 'failed',
          error_message = excluded.error_message,
          sent_at = CURRENT_TIMESTAMP
      `).run(freshSummary.current_saturday_week_id || null, saturdayDate, candidate.id, pingType, errMsg);

      if (logAction) {
        logAction(null, 'PING_DELIVERY_FAILED', `❌ Pre-deadline ping (${pingType}) failed for ${freshMember.name} after 2 retries: ${errMsg}`);
      } else {
        await db.prepare('INSERT INTO logs (user_id, action, details) VALUES (?, ?, ?)').run(
          null,
          'PING_DELIVERY_FAILED',
          `❌ Pre-deadline ping (${pingType}) failed for ${freshMember.name} after 2 retries: ${errMsg}`
        ).catch(() => { });
      }
      failed.push({ member_id: candidate.id, member_name: freshMember.name, error: errMsg });
    }
  }

  return { saturdayDate, pingType, sent, skipped, failed };
}

/**
 * Boot backfill: if server starts on Saturday past 11:00 PM and strictly before 11:50 PM EAT,
 * immediately backfill the '1100' final reminder ping if not yet sent!
 */
async function backfillPreDeadlinePingsOnBoot({ db, bot, isPostgres = false, now = new Date(), logAction = null } = {}) {
  if (!db || !bot) return null;
  const nowParts = weeklyTracker.getAddisDateParts(now);
  if (nowParts.weekday !== 6) return { skippedReason: 'not_saturday' };

  const mins = nowParts.minutesOfDay;
  // Strictly required: if past 11:00 (23:00) and before 11:50 (23:50), backfill '1100'
  if (mins >= (23 * 60) && mins < (weeklyTracker.CUTOFF_HOUR * 60 + weeklyTracker.CUTOFF_MINUTE)) {
    return runPreDeadlinePings({ db, bot, pingType: '1100', now, isPostgres, logAction });
  }
  return { skippedReason: 'outside_1100_backfill_window', minutesOfDay: mins };
}

module.exports = {
  buildPingMessage,
  runPreDeadlinePings,
  backfillPreDeadlinePingsOnBoot
};
