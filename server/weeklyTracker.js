/**
 * Weekly Contribution Tracking & Missed Payment Carry-Forward Engine
 * Timezone: Africa/Addis_Ababa (UTC+3)
 *
 * Rules:
 * - Saturday is the weekly contribution day.
 * - Do NOT mark a Saturday as MISSED before Saturday 23:50 (11:50 PM) unless manually marked by a clerk/admin.
 * - Preserve historical settled contributions (e.g. Dec 20, 2025 - Dec 19, 2026 baseline = 13,200 ETB/member).
 * - Carry missed amounts forward to subsequent Saturdays (e.g. 200 missed + 200 Saturday = 400 expected).
 * - Allocate new/late payments FIFO across oldest missed Saturday -> current Saturday -> surplus advance (+200 green).
 * - Never duplicate payments or missed transactions.
 */

const TIMEZONE = 'Africa/Addis_Ababa';
const CUTOFF_HOUR = 23;
const CUTOFF_MINUTE = 50;
const DEFAULT_TRACKING_START_DATE = '2026-12-26';
const DEFAULT_BASELINE_CUTOFF_DATE = '2026-12-19';

const WEEKDAY_MAP = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6
};

/**
 * Extract calendar & clock parts in Africa/Addis_Ababa.
 */
function getAddisDateParts(now = new Date()) {
  const dateObj = now instanceof Date ? now : new Date(now);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hour12: false
  });
  const parts = {};
  for (const p of fmt.formatToParts(dateObj)) {
    if (p.type !== 'literal') parts[p.type] = p.value;
  }
  const year = parseInt(parts.year, 10);
  const month = parseInt(parts.month, 10);
  const day = parseInt(parts.day, 10);
  let hour = parseInt(parts.hour, 10);
  if (hour === 24) hour = 0;
  const minute = parseInt(parts.minute, 10);
  const second = parseInt(parts.second, 10);
  const weekdayName = parts.weekday;
  const weekday = WEEKDAY_MAP[weekdayName] ?? new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    minutesOfDay: hour * 60 + minute,
    weekday,
    weekdayName,
    dateStr
  };
}

function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(n => parseInt(n, 10));
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
}

function getWeekdayFromDateStr(dateStr) {
  const [y, m, d] = dateStr.split('-').map(n => parseInt(n, 10));
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

function getNextOrSameSaturday(dateStr) {
  const dow = getWeekdayFromDateStr(dateStr);
  const offset = (6 - dow + 7) % 7;
  return addDays(dateStr, offset);
}

function getPrevOrSameSaturday(dateStr) {
  const dow = getWeekdayFromDateStr(dateStr);
  const offset = dow === 6 ? 0 : -(dow + 1);
  return addDays(dateStr, offset);
}

function getSaturdaysBetween(startSat, endSat) {
  if (!startSat || !endSat || startSat > endSat) return [];
  const list = [];
  let cursor = getNextOrSameSaturday(startSat);
  while (cursor <= endSat) {
    list.push(cursor);
    cursor = addDays(cursor, 7);
  }
  return list;
}

/**
 * Convert a DB timestamp / string into YYYY-MM-DD cleanly.
 */
function toDateStr(val) {
  if (!val) return null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
    // Naive datetime without explicit Z or timezone offset -> use literal date part
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(trimmed) && !/[Zz]|[+-]\d{2}:?\d{2}$/.test(trimmed)) {
      return trimmed.slice(0, 10);
    }
    const parsed = new Date(trimmed);
    if (!isNaN(parsed.getTime())) return getAddisDateParts(parsed).dateStr;
    return null;
  }
  if (val instanceof Date && !isNaN(val.getTime())) {
    return getAddisDateParts(val).dateStr;
  }
  return null;
}

/**
 * Returns true strictly after Saturday 23:50 (11:50 PM) Africa/Addis_Ababa time,
 * or if the Saturday is strictly before today.
 */
function isSaturdayClosed(satDateStr, nowParts, cutoffHour = CUTOFF_HOUR, cutoffMinute = CUTOFF_MINUTE) {
  if (!satDateStr || !nowParts?.dateStr) return false;
  if (satDateStr < nowParts.dateStr) return true;
  if (satDateStr > nowParts.dateStr) return false;
  return nowParts.minutesOfDay >= (cutoffHour * 60 + cutoffMinute);
}

const trackingConfigCache = new WeakMap();
const TRACKING_CONFIG_TTL_MS = 30000;

function invalidateTrackingConfigCache(db) {
  if (db) trackingConfigCache.delete(db);
}

async function getSetting(db, key) {
  const row = await db.prepare('SELECT value FROM system_settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

async function setSetting(db, key, value) {
  await db.prepare(`
    INSERT INTO system_settings (key, value)
    VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value === null || value === undefined ? '' : String(value));
  invalidateTrackingConfigCache(db);
}

async function ensureWeeklyTrackingSchema(db, { isPostgres = false, now = new Date() } = {}) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS savings_weekly_records (
      id BIGSERIAL PRIMARY KEY,
      member_id INTEGER NOT NULL,
      member_name_snapshot TEXT,
      week_no INTEGER,
      due_date TEXT NOT NULL,
      expected_amount NUMERIC NOT NULL,
      paid_amount NUMERIC DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'pending',
      week_status TEXT NOT NULL DEFAULT 'OPEN',
      manually_marked INTEGER DEFAULT 0,
      missed_marked_at TIMESTAMP,
      paid_at TIMESTAMP,
      missed_tx_id INTEGER,
      paid_tx_id INTEGER,
      notes TEXT,
      updated_by TEXT,
      created_at TIMESTAMP DEFAULT now(),
      updated_at TIMESTAMP DEFAULT now(),
      UNIQUE(member_id, due_date)
    )
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS ping_log (
      id BIGSERIAL PRIMARY KEY,
      week_id INTEGER,
      saturday_date TEXT NOT NULL,
      member_id INTEGER NOT NULL,
      type TEXT NOT NULL,
      status TEXT DEFAULT 'sent',
      error_message TEXT,
      sent_at TIMESTAMP DEFAULT now(),
      UNIQUE(saturday_date, member_id, type)
    )
  `);

  await db.exec(`
    CREATE TABLE IF NOT EXISTS telegram_bind_codes (
      id BIGSERIAL PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      user_id INTEGER NOT NULL,
      member_id INTEGER,
      expires_at TEXT NOT NULL,
      used_at TIMESTAMP,
      created_at TIMESTAMP DEFAULT now()
    )
  `);

  const alterColumns = [
    'ALTER TABLE savings_transactions ADD COLUMN IF NOT EXISTS due_date TEXT',
    'ALTER TABLE savings_transactions ADD COLUMN IF NOT EXISTS member_name_snapshot TEXT',
    'ALTER TABLE savings_weekly_records ADD COLUMN IF NOT EXISTS member_name_snapshot TEXT',
    'ALTER TABLE savings_weekly_records ADD COLUMN IF NOT EXISTS week_no INTEGER',
    "ALTER TABLE savings_weekly_records ADD COLUMN IF NOT EXISTS week_status TEXT DEFAULT 'OPEN'",
    'ALTER TABLE savings_members ADD COLUMN IF NOT EXISTS telegram_id TEXT',
    'ALTER TABLE savings_members ADD COLUMN IF NOT EXISTS ping_opt_out INTEGER DEFAULT 0'
  ];
  for (const sql of alterColumns) {
    try { await db.exec(sql); } catch (e) { }
  }

  const indexStatements = [
    'CREATE INDEX IF NOT EXISTS idx_savings_weekly_member_due ON savings_weekly_records (member_id, due_date)',
    'CREATE INDEX IF NOT EXISTS idx_savings_tx_member_type ON savings_transactions (member_id, type)',
    'CREATE INDEX IF NOT EXISTS idx_bot_access_tg_id ON bot_access (telegram_id)',
    'CREATE INDEX IF NOT EXISTS idx_users_tg_id ON users (telegram_id)',
    'CREATE INDEX IF NOT EXISTS idx_savings_members_tg_id ON savings_members (telegram_id)'
  ];
  for (const idxSql of indexStatements) {
    try { await db.exec(idxSql); } catch (e) { }
  }

  if (isPostgres) {
    try {
      await db.exec(`ALTER TABLE IF EXISTS savings_weekly_records ENABLE ROW LEVEL SECURITY`);
      await db.exec(`ALTER TABLE IF EXISTS ping_log ENABLE ROW LEVEL SECURITY`);
      await db.exec(`ALTER TABLE IF EXISTS telegram_bind_codes ENABLE ROW LEVEL SECURITY`);
    } catch (e) { }
  }

  // Backfill member_name_snapshot on existing rows that lack one (one-time safe update)
  try {
    const snapDone = await getSetting(db, 'member_snapshots_backfilled_v1');
    if (snapDone !== 'true') {
      const mList = await db.prepare('SELECT id, name FROM savings_members').all();
      for (const m of mList) {
        await db.prepare('UPDATE savings_transactions SET member_name_snapshot = ? WHERE member_id = ? AND member_name_snapshot IS NULL').run(m.name, m.id);
        await db.prepare('UPDATE savings_weekly_records SET member_name_snapshot = ? WHERE member_id = ? AND member_name_snapshot IS NULL').run(m.name, m.id);
      }
      await setSetting(db, 'member_snapshots_backfilled_v1', 'true');
    }
  } catch (e) { }

  // Initialize tracking baseline settings once if missing
  const existingStart = await getSetting(db, 'weekly_tracking_start_date');
  if (!existingStart) {
    const txs = await db.prepare("SELECT id, created_at FROM savings_transactions WHERE type = 'payment'").all();
    const hasLegacyHistory = txs.some(t => {
      const ds = toDateStr(t.created_at);
      return ds && ds <= DEFAULT_BASELINE_CUTOFF_DATE;
    });
    if (hasLegacyHistory) {
      await setSetting(db, 'weekly_tracking_start_date', DEFAULT_TRACKING_START_DATE);
      await setSetting(db, 'weekly_baseline_cutoff_date', DEFAULT_BASELINE_CUTOFF_DATE);
    } else {
      const nowParts = getAddisDateParts(now);
      await setSetting(db, 'weekly_tracking_start_date', getNextOrSameSaturday(nowParts.dateStr));
      await setSetting(db, 'weekly_baseline_cutoff_date', '');
    }
  }

  // One-time cleanup: older records stored custom_advance_balance = 0 as an explicit literal override,
  // which suppressed auto-calculated surplus (+200 ETB) display. Clear literal zero overrides once.
  const zeroCleaned = await getSetting(db, 'weekly_advance_zero_cleaned');
  if (zeroCleaned !== 'true') {
    try {
      await db.prepare('UPDATE savings_members SET custom_advance_balance = NULL WHERE custom_advance_balance = 0').run();
      await setSetting(db, 'weekly_advance_zero_cleaned', 'true');
    } catch (e) { }
  }
}

async function getTrackingConfig(db, now) {
  const useCache = now === undefined || now === null;
  if (useCache) {
    const cached = trackingConfigCache.get(db);
    if (cached && (Date.now() - cached.ts) < TRACKING_CONFIG_TTL_MS) {
      return cached.value;
    }
  }
  const nowParts = getAddisDateParts(now || new Date());
  const [startSetting, baselineSetting, cfg] = await Promise.all([
    getSetting(db, 'weekly_tracking_start_date'),
    getSetting(db, 'weekly_baseline_cutoff_date'),
    db.prepare('SELECT weekly_amount FROM savings_config ORDER BY effective_date DESC, id DESC LIMIT 1').get()
  ]);
  const startDate = startSetting || getNextOrSameSaturday(nowParts.dateStr);
  const baselineCutoffDate = baselineSetting || '';
  const weeklyAmount = cfg && parseFloat(cfg.weekly_amount) > 0 ? parseFloat(cfg.weekly_amount) : 200;
  const result = {
    startSat: getNextOrSameSaturday(startDate),
    baselineCutoffDate,
    weeklyAmount
  };
  if (useCache && db && typeof db === 'object') {
    trackingConfigCache.set(db, { ts: Date.now(), value: result });
  }
  return result;
}

function computeWeekNumber(satDateStr, trackingConfig) {
  if (!satDateStr) return 1;
  const originStr = trackingConfig?.baselineCutoffDate === DEFAULT_BASELINE_CUTOFF_DATE
    ? '2025-12-20'
    : (trackingConfig?.startSat || satDateStr);
  const [y1, m1, d1] = originStr.split('-').map(n => parseInt(n, 10));
  const [y2, m2, d2] = satDateStr.split('-').map(n => parseInt(n, 10));
  const ms1 = Date.UTC(y1, m1 - 1, d1);
  const ms2 = Date.UTC(y2, m2 - 1, d2);
  if (ms2 < ms1) return 1;
  return Math.floor((ms2 - ms1) / (7 * 86400000)) + 1;
}

function matchUserRecordToMember(user, members) {
  if (!user || !Array.isArray(members)) return null;
  const uFull = (user.full_name || '').toLowerCase().replace(/\s+/g, '');
  const uNick = (user.nickname || '').toLowerCase().replace(/\s+/g, '');
  const uEmailPrefix = (user.email || '').toLowerCase().split('@')[0];

  return members.find(m => {
    const mName = (m.name || '').toLowerCase().replace(/\s+/g, '');
    const mRaw = (m.name || '').toLowerCase();
    const mFirst = mRaw.split(' ')[0];
    return (
      (uFull && mName === uFull) ||
      (uNick && mName === uNick) ||
      (user.full_name && mRaw.includes(user.full_name.toLowerCase())) ||
      (user.nickname && mRaw.includes(user.nickname.toLowerCase())) ||
      (uEmailPrefix && mFirst && uEmailPrefix.startsWith(mFirst))
    );
  }) || null;
}

async function resolveMemberForUser(db, user) {
  if (!user) return null;
  const members = await db.prepare('SELECT * FROM savings_members ORDER BY id ASC').all();
  return matchUserRecordToMember(user, members);
}

/**
 * Strictly resolve a bound member by their Telegram ID.
 * Checks savings_members.telegram_id directly, and if a bound web user matches
 * via users.telegram_id, links savings_members.telegram_id once cleanly.
 */
async function resolveBoundMemberByTelegramId(db, tgId) {
  if (!tgId) return null;
  const strId = String(tgId).trim();
  if (!strId) return null;

  let [member, user] = await Promise.all([
    db.prepare('SELECT * FROM savings_members WHERE telegram_id = ?').get(strId),
    db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(strId)
  ]);

  if (!member && user) {
    member = await resolveMemberForUser(db, user);
    if (member) {
      await db.prepare('UPDATE savings_members SET telegram_id = ? WHERE id = ?').run(strId, member.id);
      member.telegram_id = strId;
    }
  }

  if (!member) return null;
  return { member, user: user || null };
}

/**
 * Resolve which active members belong to savings (consistent with GET /api/savings/members).
 */
async function getActiveSavingsMembers(db) {
  const [members, users] = await Promise.all([
    db.prepare('SELECT * FROM savings_members ORDER BY name ASC').all(),
    db.prepare('SELECT id, nickname, full_name, email, role, status, telegram_id FROM users').all()
  ]);
  const active = [];
  for (const m of members) {
    if (m.status === 'deleted' || m.status === 'inactive') continue;
    const matchedUser = users.find(u =>
      u.status !== 'deleted' && (
        (u.full_name && m.name.toLowerCase().replace(/\s+/g, '') === u.full_name.toLowerCase().replace(/\s+/g, '')) ||
        (u.nickname && m.name.toLowerCase().replace(/\s+/g, '') === u.nickname.toLowerCase().replace(/\s+/g, '')) ||
        (u.full_name && m.name.toLowerCase().includes(u.full_name.toLowerCase())) ||
        (u.nickname && m.name.toLowerCase().includes(u.nickname.toLowerCase())) ||
        (u.email && u.email.toLowerCase().startsWith(m.name.split(' ')[0].toLowerCase()))
      )
    );
    if (matchedUser && ['admin', 'super_admin'].includes(matchedUser.role)) {
      m.role = matchedUser.role;
      m.user_id = matchedUser.id;
      if (!m.telegram_id && matchedUser.telegram_id) {
        m.telegram_id = matchedUser.telegram_id;
      }
      active.push(m);
    }
  }
  return active;
}

/**
 * Compute & synchronize a single member's weekly contribution records,
 * carry-forward debt, surplus advance, and Saturday 23:50 missed transitions.
 */
async function reconcileMemberWeekly({
  db,
  member,
  trackingConfig,
  now = new Date(),
  createMissedTransactions = true,
  bot = null,
  botNotifier = null,
  logAction = null
}) {
  const nowParts = getAddisDateParts(now);
  const { startSat, baselineCutoffDate, weeklyAmount } = trackingConfig;

  const memberJoinDate = toDateStr(member.created_at) || startSat;
  const memberJoinSat = getNextOrSameSaturday(memberJoinDate);
  const memberStartSat = startSat > memberJoinSat ? startSat : memberJoinSat;

  const lastDueSat = getPrevOrSameSaturday(nowParts.dateStr);
  const dueSaturdays = nowParts.dateStr >= memberStartSat
    ? getSaturdaysBetween(memberStartSat, lastDueSat)
    : [];

  // Load existing weekly records & transactions for this member in parallel
  let [weeklyRows, allTxs] = await Promise.all([
    db.prepare('SELECT * FROM savings_weekly_records WHERE member_id = ? ORDER BY due_date ASC').all(member.id),
    db.prepare('SELECT * FROM savings_transactions WHERE member_id = ? ORDER BY created_at ASC, id ASC').all(member.id)
  ]);

  const existingByDate = new Map();
  for (const r of weeklyRows) {
    existingByDate.set(r.due_date, r);
  }

  // Ensure every due/in-progress Saturday <= today has a weekly tracking record (starts 'pending')
  const missingSats = dueSaturdays.filter(sat => !existingByDate.has(sat));
  if (missingSats.length > 0) {
    for (const sat of missingSats) {
      const wkNo = computeWeekNumber(sat, trackingConfig);
      await db.prepare(`
        INSERT INTO savings_weekly_records (member_id, member_name_snapshot, week_no, due_date, expected_amount, paid_amount, status, week_status, manually_marked)
        VALUES (?, ?, ?, ?, ?, 0, 'pending', 'OPEN', 0)
        ON CONFLICT(member_id, due_date) DO NOTHING
      `).run(member.id, member.name, wkNo, sat, weeklyAmount);
    }
    weeklyRows = await db.prepare(
      'SELECT * FROM savings_weekly_records WHERE member_id = ? ORDER BY due_date ASC'
    ).all(member.id);
    for (const r of weeklyRows) {
      existingByDate.set(r.due_date, r);
    }
  }

  let baselinePaid = 0;
  let trackedPaidTotal = 0;
  let totalPaidAll = 0;
  let earliestPaymentDate = null;
  const legacyMissedTxs = [];
  const linkedMissedTxIds = new Set(weeklyRows.map(r => r.missed_tx_id).filter(Boolean).map(Number));

  for (const tx of allTxs) {
    const amt = parseFloat(tx.amount || 0);
    const ds = toDateStr(tx.created_at);
    if (tx.type === 'payment') {
      totalPaidAll += amt;
      if (ds && (!earliestPaymentDate || ds < earliestPaymentDate)) {
        earliestPaymentDate = ds;
      }
      if (baselineCutoffDate && ds && ds <= baselineCutoffDate) {
        baselinePaid += amt;
      } else {
        trackedPaidTotal += amt;
      }
    } else if (tx.type === 'missed') {
      if ((!baselineCutoffDate || !ds || ds > baselineCutoffDate) && !linkedMissedTxIds.has(Number(tx.id))) {
        legacyMissedTxs.push(tx);
      }
    }
  }

  // If a manual Cash Out ('missed') tx was created directly without a weekly record, link it cleanly
  for (const mtx of legacyMissedTxs) {
    const txDue = mtx.due_date || getPrevOrSameSaturday(toDateStr(mtx.created_at) || nowParts.dateStr);
    let targetSat = txDue;
    if (existingByDate.has(targetSat) && existingByDate.get(targetSat).missed_tx_id) {
      // Find first unlinked existing Saturday or create next slot
      const free = weeklyRows.find(r => !r.missed_tx_id);
      if (free) targetSat = free.due_date;
    }
    if (!existingByDate.has(targetSat)) {
      await db.prepare(`
        INSERT INTO savings_weekly_records (member_id, due_date, expected_amount, paid_amount, status, manually_marked, missed_tx_id, missed_marked_at, notes, updated_by)
        VALUES (?, ?, ?, 0, 'missed', 1, ?, CURRENT_TIMESTAMP, ?, ?)
        ON CONFLICT(member_id, due_date) DO UPDATE SET
          status = 'missed',
          manually_marked = 1,
          missed_tx_id = COALESCE(savings_weekly_records.missed_tx_id, excluded.missed_tx_id)
      `).run(member.id, targetSat, parseFloat(mtx.amount || weeklyAmount), mtx.id, mtx.notes || 'Manual missed record', mtx.confirmed_by || 'admin');
    } else {
      const ex = existingByDate.get(targetSat);
      if (!ex.missed_tx_id) {
        await db.prepare(`
          UPDATE savings_weekly_records
          SET status = CASE WHEN status = 'paid' THEN status ELSE 'missed' END,
              manually_marked = 1,
              missed_tx_id = ?,
              missed_marked_at = COALESCE(missed_marked_at, CURRENT_TIMESTAMP),
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `).run(mtx.id, ex.id);
      }
    }
    weeklyRows = await db.prepare(
      'SELECT * FROM savings_weekly_records WHERE member_id = ? ORDER BY due_date ASC'
    ).all(member.id);
    for (const r of weeklyRows) existingByDate.set(r.due_date, r);
  }

  // FIFO allocation of trackedPaidTotal across tracked Saturday rows (chronological oldest first)
  let availablePool = trackedPaidTotal;
  const newlyMissedAlerts = [];
  const enrichedRecords = [];

  for (const r of weeklyRows) {
    // Keep non-closed current/pending Saturday expected_amount synced with latest config unless manually customized
    const closed = isSaturdayClosed(r.due_date, nowParts);
    let expected = parseFloat(r.expected_amount || weeklyAmount);
    if (!closed && r.status === 'pending' && !Number(r.manually_marked) && expected !== weeklyAmount) {
      expected = weeklyAmount;
      await db.prepare('UPDATE savings_weekly_records SET expected_amount = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(expected, r.id);
    }

    const allocated = Math.min(expected, Math.max(0, availablePool));
    availablePool = Math.max(0, availablePool - allocated);
    const remaining = Math.max(0, expected - allocated);

    let nextStatus = r.status;
    let nextManual = Number(r.manually_marked || 0);
    let nextMissedTxId = r.missed_tx_id;
    let nextMissedAt = r.missed_marked_at;
    let nextPaidAt = r.paid_at;

    if (remaining <= 0.0001) {
      nextStatus = 'paid';
      nextManual = 0;
      if (!nextPaidAt) nextPaidAt = new Date().toISOString();
    } else if (r.status === 'waived') {
      // Excused / deleted missed record should not be re-flagged automatically unless manually marked missed again
      nextStatus = 'waived';
    } else if (nextManual === 1 && r.status === 'missed') {
      // Preserved manual missed mark until remaining drops to 0
      nextStatus = 'missed';
    } else if (closed) {
      // Auto-check after Saturday 23:50: unpaid or partial becomes MISSED!
      const wasAlreadyMissed = r.status === 'missed';
      nextStatus = 'missed';
      if (!nextMissedAt) nextMissedAt = new Date().toISOString();

      if (createMissedTransactions && !wasAlreadyMissed && !nextMissedTxId) {
        const missedNote = `⏰ Auto-marked MISSED for Saturday ${r.due_date} (unpaid by 11:50 PM)`;
        const txRes = await db.prepare(`
          INSERT INTO savings_transactions (member_id, member_name_snapshot, amount, type, notes, confirmed_by, due_date)
          VALUES (?, ?, ?, 'missed', ?, 'system', ?)
        `).run(member.id, member.name, remaining, missedNote, r.due_date);
        nextMissedTxId = txRes.lastInsertRowid;
        newlyMissedAlerts.push({
          dueDate: r.due_date,
          amount: remaining,
          notes: missedNote
        });
      }
    } else {
      // Today is Saturday before 23:50 (or pending future week) -> never auto-mark missed before Saturday ends!
      nextStatus = allocated > 0 ? 'partial' : 'pending';
    }

    const expectedWeekNo = r.week_no || computeWeekNumber(r.due_date, trackingConfig);
    const nextWeekStatus = (r.week_status === 'ARCHIVED') ? 'ARCHIVED' : (closed ? 'CLOSED' : 'OPEN');

    if (
      parseFloat(r.paid_amount || 0) !== allocated ||
      r.status !== nextStatus ||
      Number(r.manually_marked || 0) !== nextManual ||
      (r.missed_tx_id || null) !== (nextMissedTxId || null) ||
      r.week_status !== nextWeekStatus ||
      Number(r.week_no || 0) !== expectedWeekNo ||
      !r.member_name_snapshot
    ) {
      await db.prepare(`
        UPDATE savings_weekly_records
        SET paid_amount = ?,
            status = ?,
            week_status = ?,
            week_no = ?,
            member_name_snapshot = COALESCE(member_name_snapshot, ?),
            manually_marked = ?,
            missed_tx_id = ?,
            missed_marked_at = COALESCE(missed_marked_at, ?),
            paid_at = COALESCE(paid_at, ?),
            updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `).run(
        allocated,
        nextStatus,
        nextWeekStatus,
        expectedWeekNo,
        member.name,
        nextManual,
        nextMissedTxId || null,
        nextStatus === 'missed' ? (nextMissedAt || new Date().toISOString()) : null,
        nextStatus === 'paid' ? (nextPaidAt || new Date().toISOString()) : null,
        r.id
      );
    }

    enrichedRecords.push({
      id: r.id,
      member_id: r.member_id,
      member_name_snapshot: r.member_name_snapshot || member.name,
      week_no: expectedWeekNo,
      due_date: r.due_date,
      expected_amount: expected,
      paid_amount: allocated,
      remaining_amount: remaining,
      status: nextStatus,
      week_status: nextWeekStatus,
      manually_marked: nextManual === 1,
      missed_marked_at: nextMissedAt,
      paid_at: nextPaidAt,
      missed_tx_id: nextMissedTxId || null,
      paid_tx_id: r.paid_tx_id || null,
      notes: r.notes || null,
      updated_by: r.updated_by || null,
      is_closed: closed
    });
  }

  // Surplus / additional contributions beyond all tracked Saturdays up to today
  const surplusAmount = Math.max(0, availablePool);

  // Missed carry-forward (only unpaid records with status === 'missed')
  const missedRecords = enrichedRecords.filter(r => r.status === 'missed' && r.remaining_amount > 0);
  const missedCarryForward = missedRecords.reduce((sum, r) => sum + r.remaining_amount, 0);

  // Today / upcoming Saturday expectation
  const nextSatDate = nowParts.weekday === 6 && nowParts.dateStr >= memberStartSat
    ? nowParts.dateStr
    : (nowParts.dateStr < memberStartSat ? memberStartSat : getNextOrSameSaturday(nowParts.dateStr));

  const currentSatRecord = enrichedRecords.find(r => r.due_date === nextSatDate);
  let currentSaturdayRemaining = 0;
  let currentSaturdayStatus = 'upcoming';

  if (currentSatRecord) {
    currentSaturdayStatus = currentSatRecord.status;
    currentSaturdayRemaining = currentSatRecord.status === 'missed' ? 0 : currentSatRecord.remaining_amount;
  } else {
    // Upcoming Saturday not yet created -> can be covered in advance by surplusAmount
    currentSaturdayRemaining = Math.max(0, weeklyAmount - surplusAmount);
    currentSaturdayStatus = currentSaturdayRemaining === 0 ? 'prepaid' : 'upcoming';
  }

  // Total expected on / by this/next Saturday = all prior missed + current Saturday remaining due
  // Example: 200 missed last Saturday + 200 this Saturday = 400 ETB!
  const expectedThisSaturday = missedCarryForward + currentSaturdayRemaining;

  // Net balance difference for member indicators:
  // - Negative (RED, e.g. -200 ETB) when missed > 0
  // - Positive (GREEN, e.g. +200 ETB) when additional/advance contribution > 0
  // - Zero (Normal) otherwise
  const netDiff = missedCarryForward > 0 ? -missedCarryForward : (surplusAmount > 0 ? surplusAmount : 0);

  // Post-reconciliation alerts for newly auto-missed Saturdays
  if (newlyMissedAlerts.length > 0) {
    for (const alert of newlyMissedAlerts) {
      if (logAction) {
        logAction(
          null,
          'WEEKLY_AUTO_MISSED',
          `⏰ Auto-marked MISSED for ${member.name}: ETB ${alert.amount} (Saturday ${alert.dueDate}, carried total missed: ETB ${missedCarryForward})`
        );
      }
      if (bot && botNotifier) {
        botNotifier.notifyMissedPayment({
          bot,
          db,
          memberName: member.name,
          amount: alert.amount,
          clerkName: 'System (11:50 PM Check)',
          notes: `${alert.notes}. Total carried missed: ETB ${missedCarryForward}`,
          memberId: member.id
        }).catch(console.error);
      }
    }
  }

  return {
    member_id: member.id,
    total_paid: totalPaidAll,
    earliest_payment_date: earliestPaymentDate,
    baseline_paid: baselinePaid,
    tracked_paid: trackedPaidTotal,
    weekly_rate: weeklyAmount,
    tracking_start_date: memberStartSat,
    missed_carry_forward: missedCarryForward,
    missed_weeks_count: missedRecords.length,
    current_debt: missedCarryForward,
    surplus_amount: surplusAmount,
    net_diff: netDiff,
    current_saturday_date: nextSatDate,
    current_saturday_status: currentSaturdayStatus,
    current_saturday_remaining: currentSaturdayRemaining,
    current_saturday_week_id: currentSatRecord?.id || null,
    current_saturday_week_no: currentSatRecord?.week_no || computeWeekNumber(nextSatDate, trackingConfig),
    current_saturday_week_status: currentSatRecord?.week_status || (isSaturdayClosed(nextSatDate, nowParts) ? 'CLOSED' : 'OPEN'),
    current_saturday_paid: currentSatRecord ? currentSatRecord.paid_amount : Math.min(weeklyAmount, surplusAmount),
    current_saturday_expected: currentSatRecord ? currentSatRecord.expected_amount : weeklyAmount,
    expected_this_saturday: expectedThisSaturday,
    outstanding_records: missedRecords,
    weekly_records: enrichedRecords
  };
}

let lastReconcileTs = 0;

/**
 * Reconcile all active savings members.
 * Safe to invoke on cron, server startup, mutation, or throttled polling.
 */
async function reconcileAllMembers({
  db,
  isPostgres = false,
  now = new Date(),
  force = false,
  minIntervalMs = 0,
  createMissedTransactions = true,
  bot = null,
  botNotifier = null,
  logAction = null,
  io = null
} = {}) {
  if (!db) return [];
  const currentMs = Date.now();
  if (!force && minIntervalMs > 0 && (currentMs - lastReconcileTs) < minIntervalMs) {
    return null;
  }

  await ensureWeeklyTrackingSchema(db, { isPostgres, now });
  const trackingConfig = await getTrackingConfig(db, now);
  const members = await getActiveSavingsMembers(db);
  const results = [];

  for (const m of members) {
    const summary = await reconcileMemberWeekly({
      db,
      member: m,
      trackingConfig,
      now,
      createMissedTransactions,
      bot,
      botNotifier,
      logAction
    });
    results.push({ member: m, summary });
  }

  lastReconcileTs = Date.now();

  if (io && results.some(r => r.summary)) {
    try {
      io.emit('savings_update');
    } catch (e) { }
  }
  return results;
}

/**
 * Manually mark a specific Saturday due_date as MISSED for a member.
 */
async function markWeekMissed({
  db,
  isPostgres = false,
  memberId,
  dueDate,
  amount,
  notes,
  clerkEmail = 'Admin',
  now = new Date(),
  bot = null,
  botNotifier = null,
  logAction = null,
  io = null
}) {
  await ensureWeeklyTrackingSchema(db, { isPostgres, now });
  const trackingConfig = await getTrackingConfig(db, now);
  const nowParts = getAddisDateParts(now);

  const member = await db.prepare('SELECT * FROM savings_members WHERE id = ?').get(memberId);
  if (!member) {
    const err = new Error('Member not found');
    err.status = 404;
    throw err;
  }

  const targetDate = dueDate ? getNextOrSameSaturday(dueDate) : getPrevOrSameSaturday(nowParts.dateStr);
  const expectedAmt = amount && parseFloat(amount) > 0 ? parseFloat(amount) : trackingConfig.weeklyAmount;

  // Ensure row exists and reconcile current state first (without double-marking anything else)
  const existing = await db.prepare(
    'SELECT * FROM savings_weekly_records WHERE member_id = ? AND due_date = ?'
  ).get(memberId, targetDate);

  if (existing && existing.status === 'missed') {
    const summary = await reconcileMemberWeekly({ db, member, trackingConfig, now, createMissedTransactions: true });
    return { already_missed: true, due_date: targetDate, summary };
  }

  if (!existing) {
    const wkNo = computeWeekNumber(targetDate, trackingConfig);
    await db.prepare(`
      INSERT INTO savings_weekly_records (member_id, member_name_snapshot, week_no, due_date, expected_amount, paid_amount, status, week_status, manually_marked)
      VALUES (?, ?, ?, ?, ?, 0, 'pending', 'OPEN', 0)
    `).run(memberId, member.name, wkNo, targetDate, expectedAmt);
  }

  const preSummary = await reconcileMemberWeekly({
    db,
    member,
    trackingConfig,
    now,
    createMissedTransactions: false
  });
  const targetRecord = preSummary.weekly_records.find(r => r.due_date === targetDate);
  if (targetRecord && targetRecord.status === 'paid') {
    const err = new Error(`Saturday ${targetDate} is already paid in full.`);
    err.status = 400;
    throw err;
  }

  const remaining = targetRecord ? targetRecord.remaining_amount : expectedAmt;
  const txNote = notes?.trim() || `Manual MISSED record for Saturday ${targetDate}`;

  let missedTxId = targetRecord?.missed_tx_id || null;
  if (!missedTxId) {
    const txRes = await db.prepare(`
      INSERT INTO savings_transactions (member_id, member_name_snapshot, amount, type, notes, confirmed_by, due_date)
      VALUES (?, ?, ?, 'missed', ?, ?, ?)
    `).run(memberId, member.name, remaining, txNote, clerkEmail, targetDate);
    missedTxId = txRes.lastInsertRowid;
  }

  await db.prepare(`
    UPDATE savings_weekly_records
    SET status = 'missed',
        manually_marked = 1,
        missed_marked_at = CURRENT_TIMESTAMP,
        missed_tx_id = ?,
        notes = ?,
        updated_by = ?,
        updated_at = CURRENT_TIMESTAMP
    WHERE member_id = ? AND due_date = ?
  `).run(missedTxId, txNote, clerkEmail, memberId, targetDate);

  const postSummary = await reconcileMemberWeekly({
    db,
    member,
    trackingConfig,
    now,
    createMissedTransactions: true
  });

  if (logAction) {
    logAction(null, 'SAVINGS_UPDATE', `🔔 Missed contribution of ETB ${remaining} recorded by ${clerkEmail} for ${member.name} (Due: ${targetDate}, total owed: ETB ${postSummary.missed_carry_forward})`);
  }
  if (bot && botNotifier) {
    botNotifier.notifyMissedPayment({
      bot,
      db,
      memberName: member.name,
      amount: remaining,
      clerkName: clerkEmail,
      notes: `${txNote} (Original Due Date: ${targetDate})`,
      memberId: member.id
    }).catch(console.error);
  }
  if (io) {
    try { io.emit('savings_update'); } catch (e) { }
  }

  return { already_missed: false, due_date: targetDate, transaction_id: missedTxId, summary: postSummary };
}

/**
 * Mark a specific Saturday (missed or pending/partial) as PAID.
 * Records at most ONE payment transaction for the remaining balance and recalculates
 * carry-forward without ever duplicating payments.
 */
async function markWeekPaid({
  db,
  isPostgres = false,
  memberId,
  dueDate,
  amount,
  notes,
  recordPayment = true,
  clerkUser = null,
  clerkEmail = 'Admin',
  clerkDisplayName = 'Admin',
  now = new Date(),
  bot = null,
  botNotifier = null,
  logAction = null,
  io = null
}) {
  await ensureWeeklyTrackingSchema(db, { isPostgres, now });
  const trackingConfig = await getTrackingConfig(db, now);
  const nowParts = getAddisDateParts(now);

  const member = await db.prepare('SELECT * FROM savings_members WHERE id = ?').get(memberId);
  if (!member) {
    const err = new Error('Member not found');
    err.status = 404;
    throw err;
  }

  const targetDate = dueDate ? getNextOrSameSaturday(dueDate) : null;
  const preSummary = await reconcileMemberWeekly({
    db,
    member,
    trackingConfig,
    now,
    createMissedTransactions: false
  });

  let targetRec = targetDate
    ? preSummary.weekly_records.find(r => r.due_date === targetDate)
    : (preSummary.outstanding_records[0] || preSummary.weekly_records.find(r => r.status !== 'paid'));

  if (!targetRec && targetDate) {
    await db.prepare(`
      INSERT INTO savings_weekly_records (member_id, due_date, expected_amount, paid_amount, status, manually_marked)
      VALUES (?, ?, ?, 0, 'pending', 0)
    `).run(memberId, targetDate, trackingConfig.weeklyAmount);
    const refreshed = await reconcileMemberWeekly({ db, member, trackingConfig, now, createMissedTransactions: false });
    targetRec = refreshed.weekly_records.find(r => r.due_date === targetDate);
  }

  if (!targetRec) {
    const err = new Error('No pending or missed Saturday record found to settle.');
    err.status = 404;
    throw err;
  }

  if (targetRec.status === 'paid' || targetRec.remaining_amount <= 0.0001) {
    return {
      already_paid: true,
      due_date: targetRec.due_date,
      transaction_id: targetRec.paid_tx_id,
      summary: preSummary
    };
  }

  const remainingToSettle = targetRec.remaining_amount;
  const payAmount = amount && parseFloat(amount) > 0 ? parseFloat(amount) : remainingToSettle;
  const finalNote = notes?.trim() || (
    targetRec.status === 'missed'
      ? `Late payment settling missed Saturday ${targetRec.due_date}`
      : `Weekly payment for Saturday ${targetRec.due_date}`
  );

  let createdTxId = null;
  if (recordPayment) {
    const txRes = await db.prepare(`
      INSERT INTO savings_transactions (member_id, member_name_snapshot, amount, type, notes, confirmed_by, due_date)
      VALUES (?, ?, ?, 'payment', ?, ?, ?)
    `).run(memberId, member.name, payAmount, finalNote, clerkEmail, targetRec.due_date);
    createdTxId = txRes.lastInsertRowid;

    await db.prepare(`
      UPDATE savings_weekly_records
      SET paid_tx_id = COALESCE(paid_tx_id, ?),
          paid_at = COALESCE(paid_at, CURRENT_TIMESTAMP),
          notes = COALESCE(?, notes),
          updated_by = ?,
          updated_at = CURRENT_TIMESTAMP
      WHERE member_id = ? AND due_date = ?
    `).run(createdTxId, finalNote, clerkEmail, memberId, targetRec.due_date);
  }

  const postSummary = await reconcileMemberWeekly({
    db,
    member,
    trackingConfig,
    now,
    createMissedTransactions: true
  });

  if (recordPayment && logAction) {
    logAction(
      clerkUser?.id || null,
      'SAVINGS_UPDATE',
      `🔔 Payment of ETB ${payAmount} signed by ${clerkDisplayName} for ${member.name} (${finalNote}; remaining missed: ETB ${postSummary.missed_carry_forward})`
    );
  }
  if (recordPayment && bot && botNotifier) {
    botNotifier.notifyNewPayment({
      bot,
      db,
      memberName: member.name,
      amount: payAmount,
      type: 'payment',
      clerkName: clerkDisplayName,
      notes: finalNote,
      memberId: member.id
    }).catch(console.error);
  }
  if (io) {
    try { io.emit('savings_update'); } catch (e) { }
  }

  return {
    already_paid: false,
    due_date: targetRec.due_date,
    amount_paid: payAmount,
    transaction_id: createdTxId,
    summary: postSummary
  };
}

module.exports = {
  TIMEZONE,
  CUTOFF_HOUR,
  CUTOFF_MINUTE,
  DEFAULT_TRACKING_START_DATE,
  DEFAULT_BASELINE_CUTOFF_DATE,
  getAddisDateParts,
  addDays,
  getWeekdayFromDateStr,
  getNextOrSameSaturday,
  getPrevOrSameSaturday,
  getSaturdaysBetween,
  toDateStr,
  isSaturdayClosed,
  computeWeekNumber,
  matchUserRecordToMember,
  resolveMemberForUser,
  resolveBoundMemberByTelegramId,
  ensureWeeklyTrackingSchema,
  invalidateTrackingConfigCache,
  getTrackingConfig,
  getActiveSavingsMembers,
  reconcileMemberWeekly,
  reconcileAllMembers,
  markWeekMissed,
  markWeekPaid
};
