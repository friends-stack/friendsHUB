const zlib = require('zlib');
const weeklyTracker = require('./weeklyTracker');

const CLUB_DEFAULT_START_DATE = '2025-12-20';

function toAsciiPdfSafe(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/−/g, '-')
    .replace(/•/g, '*')
    .replace(/·/g, '-')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function pdfStr(str) {
  return '(' + toAsciiPdfSafe(str)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)') + ')';
}

function formatEtb(amount) {
  const num = Number(amount || 0);
  const absFormatted = Math.abs(num).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return num < 0 ? `-ETB ${absFormatted}` : `ETB ${absFormatted}`;
}

function formatWholeOrEtb(amount) {
  const num = Number(amount || 0);
  const abs = Math.abs(num);
  const formatted = Number.isInteger(abs)
    ? abs.toLocaleString('en-US', { maximumFractionDigits: 0 })
    : abs.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return num < 0 ? `-ETB ${formatted}` : `ETB ${formatted}`;
}

function countConsecutiveMissedWeeks(weeklyRecords = []) {
  if (!Array.isArray(weeklyRecords) || weeklyRecords.length === 0) return 0;
  const sorted = [...weeklyRecords].sort((a, b) => String(a.due_date || '').localeCompare(String(b.due_date || '')));
  let streak = 0;
  for (let i = sorted.length - 1; i >= 0; i--) {
    const rec = sorted[i];
    if (rec.status === 'missed') {
      streak++;
    } else if (rec.status === 'pending' || rec.status === 'partial') {
      if (!rec.is_closed) continue;
      break;
    } else {
      break;
    }
  }
  return streak;
}

function formatCompactNum(amount) {
  const n = Number(amount || 0);
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n % 1000 === 0 ? 0 : 1)}k`;
  return String(Math.round(n));
}

/**
 * Format any date string/timestamp in D/M/Y (DD/MM/YYYY) format.
 */
function formatDateDMY(val) {
  if (!val || val === '-') return '-';
  const iso = weeklyTracker.toDateStr(val);
  if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return String(val);
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

/**
 * Calculate club/membership duration broken down into years, months, weeks (+ remaining days).
 */
function calculateAgeBreakdown(startDateStr, endDateStr) {
  const startStr = weeklyTracker.toDateStr(startDateStr) || CLUB_DEFAULT_START_DATE;
  const endStr = weeklyTracker.toDateStr(endDateStr) || weeklyTracker.getAddisDateParts().dateStr;

  const [sy, sm, sd] = startStr.split('-').map(n => parseInt(n, 10));
  const [ey, em, ed] = endStr.split('-').map(n => parseInt(n, 10));

  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  if (endMs <= startMs) {
    return { years: 0, months: 0, weeks: 0, days: 0, text: '0 years, 0 months, 0 weeks', totalDays: 0 };
  }

  let years = ey - sy;
  let months = em - sm;
  let days = ed - sd;

  if (days < 0) {
    months -= 1;
    const prevMonthDays = new Date(Date.UTC(ey, em - 1, 0)).getUTCDate();
    days += prevMonthDays;
  }
  if (months < 0) {
    years -= 1;
    months += 12;
  }

  const weeks = Math.floor(days / 7);
  const remDays = days % 7;
  const totalDays = Math.floor((endMs - startMs) / 86400000);

  const parts = [
    `${years} ${years === 1 ? 'year' : 'years'}`,
    `${months} ${months === 1 ? 'month' : 'months'}`,
    `${weeks} ${weeks === 1 ? 'week' : 'weeks'}`
  ];
  if (remDays > 0 && years === 0 && months === 0 && weeks === 0) {
    parts.push(`${remDays} ${remDays === 1 ? 'day' : 'days'}`);
  }

  return {
    years,
    months,
    weeks,
    days: remDays,
    totalDays,
    startDate: startStr,
    endDate: endStr,
    text: parts.join(', ')
  };
}

function getDateRangeBounds(rangeType = 'month', now = new Date(), customStart = null, customEnd = null) {
  const parts = weeklyTracker.getAddisDateParts(now);
  const yyyy = parts.year;
  const mm = String(parts.month).padStart(2, '0');
  const today = parts.dateStr;

  if (rangeType === 'month') {
    const lastDay = new Date(Date.UTC(yyyy, parts.month, 0)).getUTCDate();
    const startDate = `${yyyy}-${mm}-01`;
    const endDate = `${yyyy}-${mm}-${String(lastDay).padStart(2, '0')}`;
    return {
      rangeType: 'month',
      year: yyyy,
      month: parts.month,
      startDate,
      endDate,
      label: `Monthly Snapshot (${mm}/${yyyy})`,
      fileTag: `${yyyy}-${mm}`
    };
  }
  if (rangeType === 'year') {
    return {
      rangeType: 'year',
      year: yyyy,
      startDate: `${yyyy}-01-01`,
      endDate: `${yyyy}-12-31`,
      label: `Yearly Performance (${yyyy})`,
      fileTag: `${yyyy}`
    };
  }
  if (rangeType === 'custom' && customStart && customEnd) {
    const s = customStart <= customEnd ? customStart : customEnd;
    const e = customStart <= customEnd ? customEnd : customStart;
    return {
      rangeType: 'custom',
      startDate: s,
      endDate: e,
      label: `Custom (${formatDateDMY(s)} - ${formatDateDMY(e)})`,
      fileTag: `${s}_to_${e}`
    };
  }
  return {
    rangeType: 'full',
    startDate: null,
    endDate: today,
    label: 'Complete Archive (Full History)',
    fileTag: 'Full'
  };
}

function buildStatementFilename(_memberName, bounds, ext, isArchived = false, cycleId = null) {
  if (isArchived || bounds?.rangeType === 'cycle') {
    return `FRIENDS_Archive_Cycle${cycleId || ''}_ARCHIVED.${ext}`;
  }
  if (bounds?.rangeType === 'month') {
    const tag = (bounds.fileTag || weeklyTracker.getAddisDateParts().dateStr.slice(0, 7)).replace(/[^A-Za-z0-9_-]/g, '_');
    return `FRIENDS_Snapshot_${tag}.${ext}`;
  }
  if (bounds?.rangeType === 'year') {
    const tag = (bounds.fileTag || String(weeklyTracker.getAddisDateParts().year)).replace(/[^A-Za-z0-9_-]/g, '_');
    return `FRIENDS_Yearly_${tag}.${ext}`;
  }
  if (bounds?.rangeType === 'custom') {
    const tag = (bounds.fileTag || 'Custom').replace(/[^A-Za-z0-9_-]/g, '_');
    return `FRIENDS_Archive_${tag}.${ext}`;
  }
  return `FRIENDS_Archive_Full.${ext}`;
}

function filterByDate(dateVal, startDate, endDate) {
  const d = weeklyTracker.toDateStr(dateVal);
  if (!d) return !startDate;
  if (startDate && d < startDate) return false;
  if (endDate && d > endDate) return false;
  return true;
}

const MONTH_NAMES_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function buildYearlyAnalytics(ledgerRows, roiRows, yyyy) {
  const monthsMap = new Map();
  for (let m = 1; m <= 12; m++) {
    monthsMap.set(m, {
      monthIndex: m,
      monthName: MONTH_NAMES_SHORT[m - 1],
      weeksSet: new Set(),
      expected: 0,
      collected: 0,
      missed: 0,
      paidWeeks: 0,
      dueWeeks: 0
    });
  }

  for (const r of ledgerRows) {
    const iso = r.date_iso || weeklyTracker.toDateStr(r.date);
    if (!iso || !iso.startsWith(`${yyyy}-`)) continue;
    const mIdx = parseInt(iso.slice(5, 7), 10);
    const entry = monthsMap.get(mIdx);
    if (!entry) continue;

    entry.weeksSet.add(`${r.week_no || iso}`);
    const exp = Number(r.expected || 0);
    const pd = Number(r.paid || 0);
    const ms = r.status === 'MISSED' ? Math.max(0, Number(r.missed_debt || (exp - pd))) : 0;
    entry.expected += exp;
    entry.collected += pd;
    entry.missed += ms;

    if (r.status === 'PAID' || r.status === 'MISSED' || r.status === 'PARTIAL') {
      entry.dueWeeks += 1;
      if (r.status === 'PAID') entry.paidWeeks += 1;
    }
  }

  const monthlySummary = [];
  let ytdExpected = 0;
  let ytdCollected = 0;
  let ytdMissed = 0;
  let ytdDueWeeks = 0;
  let ytdPaidWeeks = 0;

  for (let m = 1; m <= 12; m++) {
    const entry = monthsMap.get(m);
    const paidPct = entry.expected > 0 ? Math.min(100, (entry.collected / entry.expected) * 100) : 0;
    const consistency = entry.dueWeeks > 0 ? (entry.paidWeeks / entry.dueWeeks) * 100 : (entry.collected > 0 ? 100 : 0);
    ytdExpected += entry.expected;
    ytdCollected += entry.collected;
    ytdMissed += entry.missed;
    ytdDueWeeks += entry.dueWeeks;
    ytdPaidWeeks += entry.paidWeeks;
    monthlySummary.push({
      monthIndex: m,
      monthName: entry.monthName,
      weeksCount: entry.weeksSet.size,
      expected: entry.expected,
      collected: entry.collected,
      missed: entry.missed,
      paidPct: Number(paidPct.toFixed(1)),
      consistency: Number(consistency.toFixed(1))
    });
  }

  const denom = ytdCollected + ytdMissed;
  const paidPct = denom > 0 ? (ytdCollected / denom) * 100 : (ytdExpected > 0 ? Math.min(100, (ytdCollected / ytdExpected) * 100) : 100);
  const missedPct = denom > 0 ? (ytdMissed / denom) * 100 : 0;
  const consistencyRate = ytdDueWeeks > 0 ? (ytdPaidWeeks / ytdDueWeeks) * 100 : 0;
  const roiEarnedThisYear = roiRows.reduce((s, r) => s + Number(r.profit || 0), 0);
  const capitalInThisYear = roiRows.reduce((s, r) => s + Number(r.capital_in || 0), 0);
  const roiPercentThisYear = capitalInThisYear > 0 ? (roiEarnedThisYear / capitalInThisYear) * 100 : 0;

  return {
    year: yyyy,
    monthlySummary,
    ytdExpected,
    ytdCollected,
    ytdMissed,
    ytdDueWeeks,
    ytdPaidWeeks,
    paidPct: Number(paidPct.toFixed(1)),
    missedPct: Number(missedPct.toFixed(1)),
    consistencyRate: Number(consistencyRate.toFixed(1)),
    roiEarnedThisYear,
    capitalInThisYear,
    roiPercentThisYear: Number(roiPercentThisYear.toFixed(2))
  };
}

function buildMonthlyMeta({ scopedMemberSummary, ledgerRows, bounds, nowParts }) {
  const totalExpected = ledgerRows.reduce((s, r) => s + Number(r.expected || 0), 0);
  const totalPaid = ledgerRows.reduce((s, r) => s + Number(r.paid || 0), 0);
  const totalMissed = ledgerRows.reduce((s, r) => s + Number(r.missed_debt || 0), 0);
  const distinctWeeks = new Set(ledgerRows.map(r => r.date_iso || r.date)).size;

  const curSatIso = scopedMemberSummary?.current_saturday_date || weeklyTracker.getNextOrSameSaturday(nowParts.dateStr);
  const curSatDMY = formatDateDMY(curSatIso);
  const curClosed = weeklyTracker.isSaturdayClosed(curSatIso, nowParts);
  const nextSatIso = curClosed ? weeklyTracker.addDays(curSatIso, 7) : curSatIso;
  const nextCutoffText = `Sat ${formatDateDMY(nextSatIso)} at 11:50 PM EAT`;

  return {
    monthTag: bounds.fileTag || nowParts.dateStr.slice(0, 7),
    weeksCount: distinctWeeks,
    totalExpected,
    totalPaid,
    totalMissed,
    currentWeekNo: scopedMemberSummary?.current_saturday_week_no || '-',
    currentWeekDateDMY: curSatDMY,
    expectedThisWeek: scopedMemberSummary?.expected_this_saturday ?? 0,
    paidThisWeek: scopedMemberSummary?.current_saturday_paid ?? 0,
    currentWeekStatus: String(scopedMemberSummary?.current_saturday_status || (curClosed ? 'CLOSED' : 'OPEN')).toUpperCase(),
    advanceBalance: scopedMemberSummary?.surplus_amount ?? 0,
    missedCarryForward: scopedMemberSummary?.missed_carry_forward ?? totalMissed,
    nextCutoffText
  };
}

/**
 * Build structured statement data for a member (or entire club if memberId is null),
 * across either active live data or a read-only archived cycle snapshot.
 */
async function buildStatementData(db, {
  memberId = null,
  rangeType = 'month',
  cycleId = null,
  customStart = null,
  customEnd = null,
  now = new Date()
} = {}) {
  const nowParts = weeklyTracker.getAddisDateParts(now);

  // Resolve club start date & fetch archived cycle list in parallel
  let clubStartDate = CLUB_DEFAULT_START_DATE;
  let allCyclesMeta = [];
  try {
    const [minLive, cyclesRows] = await Promise.all([
      db.prepare("SELECT MIN(created_at) as d FROM savings_transactions WHERE type = 'payment'").get(),
      db.prepare('SELECT id, cycle_name, cash_in_hand, money_at_work, total_wealth, archived_by, snapshot_data, created_at FROM savings_cycles ORDER BY created_at DESC').all()
    ]);
    const minLiveDate = weeklyTracker.toDateStr(minLive?.d);
    if (minLiveDate && minLiveDate < clubStartDate) {
      clubStartDate = minLiveDate;
    }
    allCyclesMeta = Array.isArray(cyclesRows) ? cyclesRows : [];
    for (const c of allCyclesMeta) {
      if (!c.snapshot_data) continue;
      const snap = JSON.parse(c.snapshot_data);
      for (const h of (snap.history || [])) {
        const hd = weeklyTracker.toDateStr(h.created_at);
        if (hd && hd < clubStartDate) clubStartDate = hd;
      }
    }
  } catch (e) { }

  // BRANCH A: Read-Only Archived Cycle Statement
  if (rangeType === 'cycle' || cycleId) {
    const cycleRow = cycleId
      ? await db.prepare('SELECT * FROM savings_cycles WHERE id = ?').get(cycleId)
      : await db.prepare('SELECT * FROM savings_cycles ORDER BY created_at DESC LIMIT 1').get();

    if (!cycleRow) {
      const err = new Error('Archived cycle not found');
      err.status = 404;
      throw err;
    }

    let snapshot = {};
    try {
      snapshot = cycleRow.snapshot_data ? JSON.parse(cycleRow.snapshot_data) : {};
    } catch (e) { snapshot = {}; }

    const snapMembers = snapshot.members || [];
    const snapHistory = snapshot.history || [];
    const snapInvestments = snapshot.investments || [];
    const memberNameById = new Map(snapMembers.map(m => [String(m.id), m.name]));

    let targetMemberObj = memberId
      ? snapMembers.find(m => String(m.id) === String(memberId))
      : null;

    if (memberId && !targetMemberObj) {
      const liveM = await db.prepare('SELECT id, name FROM savings_members WHERE id = ?').get(memberId);
      if (liveM) {
        targetMemberObj = snapMembers.find(m => (m.name || '').toLowerCase() === (liveM.name || '').toLowerCase()) || { id: memberId, name: liveM.name };
      }
    }

    const archivedEndIso = weeklyTracker.toDateStr(cycleRow.created_at) || nowParts.dateStr;
    const clubAge = calculateAgeBreakdown(clubStartDate, archivedEndIso);

    const relevantHistory = snapHistory.filter(h => {
      if (!targetMemberObj) return true;
      return String(h.member_id) === String(targetMemberObj.id) ||
        (h.member_name_snapshot && h.member_name_snapshot.toLowerCase() === targetMemberObj.name.toLowerCase());
    });

    const paymentsOnly = relevantHistory
      .filter(h => h.type === 'payment')
      .sort((a, b) => (weeklyTracker.toDateStr(a.created_at) || '').localeCompare(weeklyTracker.toDateStr(b.created_at) || '') || Number(a.id || 0) - Number(b.id || 0));

    const ledgerRows = [];
    let wkCounter = 1;
    for (const tx of paymentsOnly) {
      const mName = tx.member_name_snapshot || tx.member_name || memberNameById.get(String(tx.member_id)) || 'Deleted Member';
      const dIso = weeklyTracker.toDateStr(tx.created_at) || archivedEndIso;
      const amt = parseFloat(tx.amount || 0);
      ledgerRows.push({
        member_id: tx.member_id,
        member_name: mName,
        week_no: tx.week_no || wkCounter++,
        date_iso: dIso,
        date: formatDateDMY(dIso),
        expected: amt,
        paid: amt,
        status: 'PAID',
        missed_debt: 0,
        advance_balance: 0
      });
    }

    const missedSnapshotRows = relevantHistory.filter(h => h.type === 'missed');
    for (const mtx of missedSnapshotRows) {
      const mName = mtx.member_name_snapshot || mtx.member_name || memberNameById.get(String(mtx.member_id)) || 'Deleted Member';
      const dIso = mtx.due_date || weeklyTracker.toDateStr(mtx.created_at) || archivedEndIso;
      const amt = parseFloat(mtx.amount || 0);
      ledgerRows.push({
        member_id: mtx.member_id,
        member_name: mName,
        week_no: mtx.week_no || wkCounter++,
        date_iso: dIso,
        date: formatDateDMY(dIso),
        expected: amt,
        paid: 0,
        status: 'MISSED',
        missed_debt: amt,
        advance_balance: 0
      });
    }

    ledgerRows.sort((a, b) => (a.date_iso || '').localeCompare(b.date_iso || '') || a.week_no - b.week_no);

    let archRunningBal = 0;
    for (const r of ledgerRows) {
      archRunningBal += Number(r.paid || 0);
      r.running_balance = archRunningBal;
    }

    const totalClubCollected = snapHistory
      .filter(h => h.type === 'payment')
      .reduce((s, h) => s + parseFloat(h.amount || 0), 0);
    const totalClubMissed = snapMembers.reduce((s, m) => s + Math.max(0, parseFloat(m.total_expected || 0) - parseFloat(m.total_paid || 0)), 0);

    const roiRows = snapInvestments.map(inv => {
      const capIn = parseFloat(inv.allocated_amount || 0);
      const isComp = inv.status === 'completed' || inv.status === 'archived';
      const profit = isComp ? parseFloat(inv.profit || inv.projected_profit || 0) : 0;
      const capOut = isComp ? capIn + profit : 0;
      const roiPct = capIn > 0 && isComp ? ((profit / capIn) * 100) : 0;
      const startIso = weeklyTracker.toDateStr(inv.created_at);
      const endIso = weeklyTracker.toDateStr(inv.completed_at);
      const startDMY = formatDateDMY(startIso);
      const endDMY = formatDateDMY(endIso);
      const statusUpper = String(inv.status || 'archived').toUpperCase();
      return {
        project_name: inv.project_name || 'Project',
        capital_in: capIn,
        capital_out: capOut,
        profit,
        roi_percent: Number(roiPct.toFixed(2)),
        start_date_iso: startIso || '-',
        end_date_iso: endIso || '-',
        start_date: startDMY,
        end_date: endDMY,
        status: statusUpper,
        status_date_label: endDMY !== '-' ? `${statusUpper} (${endDMY})` : `${statusUpper} (${startDMY})`
      };
    });

    const totalInvested = roiRows.reduce((s, r) => s + r.capital_in, 0);
    const moneyAtWork = parseFloat(cycleRow.money_at_work || 0);
    const realizedProfit = roiRows.reduce((s, r) => s + r.profit, 0);
    const availableCapital = parseFloat(cycleRow.cash_in_hand || 0);

    const snapMembersTotal = snapMembers.reduce((s, m) => s + parseFloat(m.total_paid || 0), 0);
    const shareDenom = snapMembersTotal > 0 ? snapMembersTotal : totalClubCollected;

    const mapSnapMember = (m) => {
      const paid = parseFloat(m.total_paid || 0);
      const expected = parseFloat(m.total_expected || paid);
      const missed = Math.max(0, expected - paid);
      const sharePct = shareDenom > 0 ? ((paid / shareDenom) * 100) : 0;
      const consistencyPct = expected > 0 ? Math.min(100, (paid / expected) * 100) : 100;
      const isInactive = m.status === 'inactive' || (m.missed_weeks_count >= 3) || (expected > paid && missed >= 600);
      return {
        member_id: m.id,
        member_name: m.name || 'Deleted Member',
        paid,
        missed,
        expected,
        percent: Number(sharePct.toFixed(1)),
        consistency_pct: Number(consistencyPct.toFixed(1)),
        advance_balance: 0,
        status: isInactive ? 'Inactive' : 'Active'
      };
    };

    const allMembersSummary = snapMembers.map(mapSnapMember);
    const memberBreakdown = (targetMemberObj ? [targetMemberObj] : snapMembers).map(mapSnapMember);
    const grandTotalPaid = memberBreakdown.reduce((s, m) => s + m.paid, 0) || totalClubCollected;

    const bounds = {
      rangeType: 'cycle',
      startDate: clubStartDate,
      endDate: archivedEndIso,
      label: `Archived Cycle: ${cycleRow.cycle_name}`,
      fileTag: `Cycle_${cycleRow.id}_ARCHIVED`
    };

    return {
      isArchived: true,
      archiveNote: `ARCHIVED CYCLE — ${cycleRow.cycle_name} (Archived ${formatDateDMY(archivedEndIso)} by ${cycleRow.archived_by})`,
      cycle: { id: cycleRow.id, name: cycleRow.cycle_name, archived_at: cycleRow.created_at },
      archivedCycles: [{
        id: cycleRow.id,
        cycle_name: cycleRow.cycle_name,
        archived_date: formatDateDMY(archivedEndIso),
        cash_in_hand: availableCapital,
        money_at_work: moneyAtWork,
        total_wealth: parseFloat(cycleRow.total_wealth || availableCapital + moneyAtWork),
        archived_by: cycleRow.archived_by || 'Admin'
      }],
      bounds,
      scopeMember: targetMemberObj ? { id: targetMemberObj.id, name: targetMemberObj.name } : null,
      scopeTitle: targetMemberObj ? `${targetMemberObj.name} (${bounds.label})` : `All Friends (${bounds.label})`,
      clubStartDate: formatDateDMY(clubStartDate),
      clubStartDateIso: clubStartDate,
      clubAge,
      generatedAt: formatDateDMY(nowParts.dateStr),
      generatedAtIso: nowParts.dateStr,
      hasActivity: ledgerRows.length > 0 || roiRows.length > 0,
      summary: {
        total_collected: targetMemberObj ? grandTotalPaid : totalClubCollected,
        club_total_collected: totalClubCollected,
        opening_balance: 0,
        closing_balance: archRunningBal,
        available_capital: availableCapital,
        invested_total: totalInvested,
        realized_profit: realizedProfit,
        money_at_work: moneyAtWork,
        investments_count: roiRows.length,
        active_investments_count: roiRows.filter(r => r.status === 'ACTIVE').length,
        missed_outstanding: targetMemberObj
          ? (memberBreakdown[0]?.missed || 0)
          : totalClubMissed
      },
      memberBreakdown,
      allMembersSummary,
      ledgerRows,
      roiRows,
      monthlyMeta: buildMonthlyMeta({ scopedMemberSummary: null, ledgerRows, bounds, nowParts }),
      yearlyMeta: buildYearlyAnalytics(ledgerRows, roiRows, archivedEndIso.slice(0, 4))
    };
  }

  // BRANCH B: Active Live Database Statement (Single Member or All)
  const bounds = getDateRangeBounds(rangeType, now, customStart, customEnd);
  const [trackingConfig, activeMembers, allMemberRows, allTxs, allWeekly, allInvestments] = await Promise.all([
    weeklyTracker.getTrackingConfig(db, now),
    weeklyTracker.getActiveSavingsMembers(db),
    db.prepare('SELECT id, name, status, created_at FROM savings_members').all(),
    db.prepare('SELECT id, member_id, member_name_snapshot, amount, type, due_date, notes, created_at FROM savings_transactions ORDER BY created_at ASC, id ASC').all(),
    db.prepare('SELECT * FROM savings_weekly_records ORDER BY due_date ASC, member_id ASC').all(),
    db.prepare("SELECT * FROM savings_investments WHERE status != 'archived' ORDER BY created_at ASC, id ASC").all()
  ]);
  const liveMemberNameById = new Map(allMemberRows.map(m => [String(m.id), m.name]));

  // Reconcile summaries read-only in parallel (do NOT auto-mark missed during a statement export)
  const summariesByMemberId = new Map();
  const reconciledList = await Promise.all(
    activeMembers.map(m =>
      weeklyTracker.reconcileMemberWeekly({
        db,
        member: m,
        trackingConfig,
        now,
        createMissedTransactions: false
      }).then(s => [String(m.id), s])
    )
  );
  for (const [mIdStr, s] of reconciledList) {
    summariesByMemberId.set(mIdStr, s);
  }

  const scopedMemberRecord = memberId
    ? allMemberRows.find(m => String(m.id) === String(memberId))
    : null;
  const targetIds = scopedMemberRecord ? new Set([String(scopedMemberRecord.id)]) : null;

  const clubAge = calculateAgeBreakdown(clubStartDate, nowParts.dateStr);

  // Build weekly ledger rows in date bounds combining:
  // 1) Baseline historical payments (<= baselineCutoffDate) assigned sequential week numbers
  // 2) Tracked weekly records (> baselineCutoffDate) with carry-forward & status
  const ledgerRows = [];
  const periodTxs = allTxs.filter(t => (!targetIds || targetIds.has(String(t.member_id))) && filterByDate(t.created_at, bounds.startDate, bounds.endDate));
  const baselineCutoff = trackingConfig.baselineCutoffDate || '';

  const baselinePaymentsByMember = new Map();
  for (const t of periodTxs) {
    if (t.type !== 'payment') continue;
    const ds = weeklyTracker.toDateStr(t.created_at);
    if (baselineCutoff && ds && ds <= baselineCutoff) {
      const k = String(t.member_id);
      if (!baselinePaymentsByMember.has(k)) baselinePaymentsByMember.set(k, []);
      baselinePaymentsByMember.get(k).push(t);
    }
  }

  for (const [mKey, txs] of baselinePaymentsByMember.entries()) {
    const allMemberBaseline = allTxs
      .filter(t => String(t.member_id) === mKey && t.type === 'payment')
      .filter(t => {
        const ds = weeklyTracker.toDateStr(t.created_at);
        return baselineCutoff && ds && ds <= baselineCutoff;
      })
      .sort((a, b) => (weeklyTracker.toDateStr(a.created_at) || '').localeCompare(weeklyTracker.toDateStr(b.created_at) || '') || Number(a.id || 0) - Number(b.id || 0));

    const idxMap = new Map(allMemberBaseline.map((item, idx) => [item.id, idx + 1]));

    for (const t of txs) {
      const mName = t.member_name_snapshot || liveMemberNameById.get(String(t.member_id)) || 'Deleted Member';
      const ds = weeklyTracker.toDateStr(t.created_at);
      const amt = parseFloat(t.amount || 0);
      ledgerRows.push({
        member_id: t.member_id,
        member_name: mName,
        week_no: idxMap.get(t.id) || 1,
        date_iso: ds,
        date: formatDateDMY(ds),
        expected: amt,
        paid: amt,
        status: 'PAID',
        missed_debt: 0,
        advance_balance: 0
      });
    }
  }

  // Tracked weekly records (> baselineCutoffDate)
  const seenTrackedKeys = new Set();
  for (const [mIdStr, sum] of summariesByMemberId.entries()) {
    if (targetIds && !targetIds.has(mIdStr)) continue;
    for (const r of (sum.weekly_records || [])) {
      seenTrackedKeys.add(`${mIdStr}:${r.due_date}`);
      if (!filterByDate(r.due_date, bounds.startDate, bounds.endDate)) continue;
      const mName = r.member_name_snapshot || liveMemberNameById.get(mIdStr) || 'Deleted Member';
      const statusUpper = r.status === 'paid' ? 'PAID' : (r.status === 'missed' ? 'MISSED' : (r.status === 'partial' ? 'PARTIAL' : 'PENDING'));
      ledgerRows.push({
        member_id: r.member_id,
        member_name: mName,
        week_no: r.week_no || weeklyTracker.computeWeekNumber(r.due_date, trackingConfig),
        date_iso: r.due_date,
        date: formatDateDMY(r.due_date),
        expected: parseFloat(r.expected_amount || 0),
        paid: parseFloat(r.paid_amount || 0),
        status: statusUpper,
        missed_debt: statusUpper === 'MISSED' ? parseFloat(r.remaining_amount || 0) : 0,
        advance_balance: r.due_date === sum.current_saturday_date ? sum.surplus_amount : 0
      });
    }
  }

  // Deleted / inactive members' persisted weekly rows without requiring a live join
  for (const w of allWeekly) {
    const key = `${w.member_id}:${w.due_date}`;
    if (seenTrackedKeys.has(key)) continue;
    if (targetIds && !targetIds.has(String(w.member_id))) continue;
    if (!filterByDate(w.due_date, bounds.startDate, bounds.endDate)) continue;
    const mName = w.member_name_snapshot || liveMemberNameById.get(String(w.member_id)) || 'Deleted Member';
    const exp = parseFloat(w.expected_amount || 0);
    const pd = parseFloat(w.paid_amount || 0);
    const statusUpper = String(w.status || 'pending').toUpperCase();
    ledgerRows.push({
      member_id: w.member_id,
      member_name: mName,
      week_no: w.week_no || weeklyTracker.computeWeekNumber(w.due_date, trackingConfig),
      date_iso: w.due_date,
      date: formatDateDMY(w.due_date),
      expected: exp,
      paid: pd,
      status: statusUpper,
      missed_debt: statusUpper === 'MISSED' ? Math.max(0, exp - pd) : 0,
      advance_balance: 0
    });
  }

  ledgerRows.sort((a, b) => (a.date_iso || '').localeCompare(b.date_iso || '') || a.week_no - b.week_no || a.member_name.localeCompare(b.member_name));

  // Running balance: start from sum of payments strictly before bounds.startDate (0 for Complete Archive)
  const openingBalance = bounds.startDate
    ? allTxs
        .filter(t => (!targetIds || targetIds.has(String(t.member_id))) && t.type === 'payment')
        .filter(t => {
          const ds = weeklyTracker.toDateStr(t.created_at);
          return ds && ds < bounds.startDate;
        })
        .reduce((s, t) => s + parseFloat(t.amount || 0), 0)
    : 0;

  let runningBal = openingBalance;
  for (const r of ledgerRows) {
    runningBal += Number(r.paid || 0);
    r.running_balance = runningBal;
  }
  const closingBalance = runningBal;

  // Investments ROI table filtered by range (Complete Archive includes all Active + Completed)
  const isStrictlyFuturePeriod = Boolean(bounds.startDate && bounds.startDate > nowParts.dateStr);
  const filteredInvestments = allInvestments.filter(inv => {
    if (rangeType === 'full') return true;
    const invStart = weeklyTracker.toDateStr(inv.created_at);
    const invEnd = inv.completed_at ? weeklyTracker.toDateStr(inv.completed_at) : null;
    const startOk = filterByDate(inv.created_at, bounds.startDate, bounds.endDate);
    const endOk = inv.completed_at ? filterByDate(inv.completed_at, bounds.startDate, bounds.endDate) : false;
    const runningInPeriod = !isStrictlyFuturePeriod && inv.status === 'active' && (!invStart || !bounds.endDate || invStart <= bounds.endDate);
    const spansPeriod = Boolean(invStart && invEnd && bounds.startDate && bounds.endDate && invStart <= bounds.endDate && invEnd >= bounds.startDate);
    return startOk || endOk || runningInPeriod || spansPeriod;
  });

  const roiRows = filteredInvestments.map(inv => {
    const capIn = parseFloat(inv.allocated_amount || 0);
    const isCompleted = inv.status === 'completed';
    const profit = isCompleted
      ? ((inv.profit !== undefined && inv.profit !== null && Number(inv.profit) !== 0) ? parseFloat(inv.profit) : parseFloat(inv.projected_profit || 0))
      : 0;
    const capOut = isCompleted ? capIn + profit : 0;
    const roiPct = isCompleted && capIn > 0 ? ((profit / capIn) * 100) : 0;
    const startIso = weeklyTracker.toDateStr(inv.created_at);
    const endIso = weeklyTracker.toDateStr(inv.completed_at);
    const startDMY = formatDateDMY(startIso);
    const endDMY = formatDateDMY(endIso);
    const statusUpper = String(inv.status || 'active').toUpperCase();
    return {
      project_name: inv.project_name || 'Investment',
      capital_in: capIn,
      capital_out: capOut,
      profit,
      roi_percent: Number(roiPct.toFixed(2)),
      start_date_iso: startIso || '-',
      end_date_iso: endIso || '-',
      start_date: startDMY,
      end_date: endDMY,
      status: statusUpper,
      status_date_label: statusUpper === 'COMPLETED' && endDMY !== '-'
        ? `COMPLETED (${endDMY})`
        : `ACTIVE (Since ${startDMY})`
    };
  });

  // Club & Period Financial Metrics
  const clubTotalCollected = allTxs.filter(t => t.type === 'payment').reduce((s, t) => s + parseFloat(t.amount || 0), 0);
  const periodPaymentsTotal = periodTxs.filter(t => t.type === 'payment').reduce((s, t) => s + parseFloat(t.amount || 0), 0);
  const clubMoneyAtWork = allInvestments.filter(i => i.status === 'active').reduce((s, i) => s + parseFloat(i.allocated_amount || 0), 0);
  const clubRealizedProfit = allInvestments.filter(i => i.status === 'completed').reduce((s, i) => {
    const p = (i.profit !== undefined && i.profit !== null && Number(i.profit) !== 0) ? parseFloat(i.profit) : parseFloat(i.projected_profit || 0);
    return s + p;
  }, 0);
  const clubAvailableCapital = Math.max(0, (clubTotalCollected + clubRealizedProfit) - clubMoneyAtWork);
  const periodInvested = roiRows.reduce((s, r) => s + r.capital_in, 0);
  const periodRealizedProfit = roiRows.reduce((s, r) => s + r.profit, 0);

  // Build All Members Summary + Scoped Member Breakdown
  const computeMemberRow = (m, denom, useFullLifetime = false) => {
    const sum = summariesByMemberId.get(String(m.id));
    const mPaidPeriod = allTxs
      .filter(t => String(t.member_id) === String(m.id) && t.type === 'payment' && (useFullLifetime || filterByDate(t.created_at, bounds.startDate, bounds.endDate)))
      .reduce((s, t) => s + parseFloat(t.amount || 0), 0);

    const relevantTracked = sum
      ? (sum.weekly_records || []).filter(r => useFullLifetime || filterByDate(r.due_date, bounds.startDate, bounds.endDate))
      : [];

    const mMissedPeriod = relevantTracked
      .filter(r => r.status === 'missed')
      .reduce((s, r) => s + r.remaining_amount, 0);

    const dueCount = relevantTracked.filter(r => r.status === 'paid' || r.status === 'missed' || r.status === 'partial').length;
    const paidCount = relevantTracked.filter(r => r.status === 'paid').length;
    const consistencyPct = dueCount > 0 ? ((paidCount / dueCount) * 100) : (mPaidPeriod > 0 ? 100 : 0);

    const pct = denom > 0 ? ((mPaidPeriod / denom) * 100) : 0;
    const consecutiveMissed = countConsecutiveMissedWeeks(sum?.weekly_records);
    const activityStatus = (m.status === 'inactive' || consecutiveMissed >= 3) ? 'Inactive' : 'Active';
    return {
      member_id: m.id,
      member_name: m.name,
      paid: mPaidPeriod,
      missed: mMissedPeriod,
      expected: mPaidPeriod + mMissedPeriod,
      percent: Number(pct.toFixed(1)),
      consistency_pct: Number(consistencyPct.toFixed(1)),
      advance_balance: sum ? sum.surplus_amount : 0,
      status: activityStatus
    };
  };

  const scopedPaidDenom = rangeType === 'full' ? clubTotalCollected : Math.max(0, allTxs
    .filter(t => t.type === 'payment' && filterByDate(t.created_at, bounds.startDate, bounds.endDate))
    .reduce((s, t) => s + parseFloat(t.amount || 0), 0));

  const allMembersSummary = activeMembers.map(m => computeMemberRow(m, clubTotalCollected, true));
  const breakdownTargets = scopedMemberRecord ? [scopedMemberRecord] : activeMembers;
  const memberBreakdown = breakdownTargets.map(m => computeMemberRow(m, scopedPaidDenom, rangeType === 'full'));
  const totalMissedScope = memberBreakdown.reduce((s, m) => s + m.missed, 0);

  const hasActivity = ledgerRows.length > 0 || roiRows.length > 0 || periodPaymentsTotal > 0;
  const scopedSumObj = scopedMemberRecord ? summariesByMemberId.get(String(scopedMemberRecord.id)) : null;

  const archivedCycles = allCyclesMeta.map(c => ({
    id: c.id,
    cycle_name: c.cycle_name,
    archived_date: formatDateDMY(c.created_at),
    cash_in_hand: parseFloat(c.cash_in_hand || 0),
    money_at_work: parseFloat(c.money_at_work || 0),
    total_wealth: parseFloat(c.total_wealth || 0),
    archived_by: c.archived_by || 'Admin'
  }));

  return {
    isArchived: false,
    archiveNote: null,
    cycle: null,
    archivedCycles,
    bounds,
    scopeMember: scopedMemberRecord ? { id: scopedMemberRecord.id, name: scopedMemberRecord.name } : null,
    scopeTitle: scopedMemberRecord ? `${scopedMemberRecord.name} - ${bounds.label}` : `All Friends - ${bounds.label}`,
    clubStartDate: formatDateDMY(clubStartDate),
    clubStartDateIso: clubStartDate,
    clubAge,
    generatedAt: formatDateDMY(nowParts.dateStr),
    generatedAtIso: nowParts.dateStr,
    hasActivity,
    summary: {
      total_collected: hasActivity ? periodPaymentsTotal : 0,
      club_total_collected: clubTotalCollected,
      opening_balance: openingBalance,
      closing_balance: closingBalance,
      available_capital: clubAvailableCapital,
      invested_total: hasActivity ? periodInvested : 0,
      realized_profit: hasActivity ? periodRealizedProfit : 0,
      money_at_work: clubMoneyAtWork,
      investments_count: roiRows.length,
      active_investments_count: roiRows.filter(r => r.status === 'ACTIVE').length,
      missed_outstanding: totalMissedScope
    },
    memberBreakdown,
    allMembersSummary,
    ledgerRows,
    roiRows,
    monthlyMeta: buildMonthlyMeta({ scopedMemberSummary: scopedSumObj, ledgerRows, bounds, nowParts }),
    yearlyMeta: buildYearlyAnalytics(ledgerRows, roiRows, bounds.year || nowParts.year)
  };
}

/**
 * Sanitize and quote a CSV cell cleanly for Excel (RFC 4180 + formula injection protection).
 */
function csvCell(val) {
  let s = val === null || val === undefined ? '' : String(val);
  if (/^[=+@\t\r]/.test(s) || (/^-/.test(s) && !/^-\d+(\.\d+)?$/.test(s))) {
    s = "'" + s;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

function generateStatementCsvBuffer(data) {
  const lines = [];

  // 1. Summary Section: metric, value
  lines.push([csvCell('metric'), csvCell('value')].join(','));
  if (data.isArchived) {
    lines.push([csvCell('Archive Status'), csvCell(data.archiveNote || 'ARCHIVED (READ-ONLY)')].join(','));
  }
  lines.push([csvCell('Statement Scope'), csvCell(data.scopeTitle)].join(','));
  lines.push([csvCell('Friends Start Date (D/M/Y)'), csvCell(data.clubStartDate)].join(','));
  lines.push([csvCell('Club Age'), csvCell(data.clubAge.text)].join(','));
  lines.push([csvCell('Generated Date (D/M/Y EAT)'), csvCell(data.generatedAt)].join(','));
  lines.push([csvCell('Period Activity Status'), csvCell(data.hasActivity ? 'Active records included' : 'No activity in this period')].join(','));
  lines.push([csvCell('Total Collected (Period)'), csvCell(formatEtb(data.summary.total_collected))].join(','));
  lines.push([csvCell('Total Collected (Club Lifetime)'), csvCell(formatEtb(data.summary.club_total_collected))].join(','));
  lines.push([csvCell('Available Capital'), csvCell(formatEtb(data.summary.available_capital))].join(','));
  lines.push([csvCell('Invested'), csvCell(formatEtb(data.summary.invested_total))].join(','));
  lines.push([csvCell('Realized Profit'), csvCell(formatEtb(data.summary.realized_profit))].join(','));
  lines.push([csvCell('Money at Work'), csvCell(formatEtb(data.summary.money_at_work))].join(','));
  lines.push([csvCell('Investments Count'), csvCell(`${data.summary.investments_count} (${data.summary.active_investments_count} active)`)].join(','));
  lines.push([csvCell('Missed / Outstanding'), csvCell(formatEtb(data.summary.missed_outstanding))].join(','));

  // 2. All Members Summary (or Scoped Member Summary)
  const membersForCsv = (data.bounds?.rangeType === 'full' || data.bounds?.rangeType === 'cycle')
    ? (data.allMembersSummary || data.memberBreakdown)
    : data.memberBreakdown;

  lines.push('');
  lines.push([csvCell('member_name'), csvCell('paid'), csvCell('missed'), csvCell('percent'), csvCell('status')].join(','));
  for (const m of membersForCsv) {
    lines.push([
      csvCell(m.member_name),
      csvCell(Number(m.paid || 0).toFixed(2)),
      csvCell(Number(m.missed || 0).toFixed(2)),
      csvCell(`${m.percent}%`),
      csvCell(m.status)
    ].join(','));
  }

  // 3. Weekly Ledger Section: exact columns
  // member_name, week_no, date, expected, paid, status, missed_debt, advance_balance
  lines.push('');
  lines.push([
    csvCell('member_name'),
    csvCell('week_no'),
    csvCell('date'),
    csvCell('expected'),
    csvCell('paid'),
    csvCell('status'),
    csvCell('missed_debt'),
    csvCell('advance_balance')
  ].join(','));

  if (data.ledgerRows.length === 0) {
    lines.push([
      csvCell(data.scopeMember?.name || 'No activity in this period'),
      csvCell('0'),
      csvCell(data.bounds?.startDate ? formatDateDMY(data.bounds.startDate) : data.generatedAt),
      csvCell('0.00'),
      csvCell('0.00'),
      csvCell('No activity in this period'),
      csvCell('0.00'),
      csvCell('0.00')
    ].join(','));
  } else {
    for (const r of data.ledgerRows) {
      lines.push([
        csvCell(r.member_name),
        csvCell(r.week_no),
        csvCell(r.date),
        csvCell(Number(r.expected || 0).toFixed(2)),
        csvCell(Number(r.paid || 0).toFixed(2)),
        csvCell(r.status),
        csvCell(Number(r.missed_debt || 0).toFixed(2)),
        csvCell(Number(r.advance_balance || 0).toFixed(2))
      ].join(','));
    }
  }

  // 4. Investment ROI Section: project_name, capital_in, capital_out, profit, roi_percent, start_date, end_date, status
  lines.push('');
  lines.push([
    csvCell('project_name'),
    csvCell('capital_in'),
    csvCell('capital_out'),
    csvCell('profit'),
    csvCell('roi_percent'),
    csvCell('start_date'),
    csvCell('end_date'),
    csvCell('status')
  ].join(','));

  if (data.roiRows.length === 0) {
    lines.push([
      csvCell('No activity in this period'),
      csvCell('0.00'),
      csvCell('0.00'),
      csvCell('0.00'),
      csvCell('0.00'),
      csvCell('-'),
      csvCell('-'),
      csvCell('NONE')
    ].join(','));
  } else {
    for (const roi of data.roiRows) {
      lines.push([
        csvCell(roi.project_name),
        csvCell(Number(roi.capital_in || 0).toFixed(2)),
        csvCell(Number(roi.capital_out || 0).toFixed(2)),
        csvCell(Number(roi.profit || 0).toFixed(2)),
        csvCell(Number(roi.roi_percent || 0).toFixed(2)),
        csvCell(roi.start_date),
        csvCell(roi.end_date),
        csvCell(roi.status_date_label || roi.status)
      ].join(','));
    }
  }

  const csvContent = lines.join('\r\n') + '\r\n';
  return Buffer.concat([Buffer.from('\uFEFF', 'utf8'), Buffer.from(csvContent, 'utf8')]);
}

/**
 * Shared PDF Canvas + Table Grid Engine (A4 Portrait)
 */
function createPdfCanvas(data) {
  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const LEFT = 36;
  const RIGHT = PAGE_W - 36;
  const CONTENT_W = RIGHT - LEFT;

  const pages = [];
  let ops = [];
  let y = PAGE_H - 40;

  const drawWatermark = () => {
    if (!data.isArchived) return;
    ops.push('q');
    ops.push('0.91 0.91 0.91 rg');
    ops.push('0.7071 0.7071 -0.7071 0.7071 170 310 cm');
    ops.push('BT /F2 64 Tf 0 0 Td (ARCHIVED) Tj ET');
    ops.push('Q');
  };

  const addRect = (x, rectY, w, h, fillRgb, strokeRgb = null, strokeW = 0.6) => {
    ops.push('q');
    if (fillRgb) ops.push(`${fillRgb[0]} ${fillRgb[1]} ${fillRgb[2]} rg`);
    if (strokeRgb) ops.push(`${strokeRgb[0]} ${strokeRgb[1]} ${strokeRgb[2]} RG ${strokeW} w`);
    ops.push(`${x.toFixed(2)} ${rectY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${fillRgb && strokeRgb ? 'B' : (fillRgb ? 'f' : 'S')}`);
    ops.push('Q');
  };

  const addLine = (x1, y1, x2, y2, rgb = [0.82, 0.86, 0.9], width = 0.6) => {
    ops.push(`q ${rgb[0]} ${rgb[1]} ${rgb[2]} RG ${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`);
  };

  const addText = (text, x, textY, { font = 'F1', size = 9, rgb = [0.08, 0.11, 0.18], maxChars = 0 } = {}) => {
    let val = toAsciiPdfSafe(text);
    if (maxChars > 0 && val.length > maxChars) {
      val = val.slice(0, Math.max(1, maxChars - 3)) + '...';
    }
    ops.push(`q ${rgb[0]} ${rgb[1]} ${rgb[2]} rg BT /${font} ${size} Tf ${x.toFixed(2)} ${textY.toFixed(2)} Td ${pdfStr(val)} Tj ET Q`);
  };

  const startNewPage = (bannerTitle, subTitle = null) => {
    if (ops.length > 0) pages.push(ops.join('\n'));
    ops = [];
    drawWatermark();
    y = PAGE_H - 36;
    if (bannerTitle) {
      addRect(LEFT, y - 28, CONTENT_W, 30, [0.043, 0.478, 0.212]);
      addText(bannerTitle, LEFT + 10, y - 13, { font: 'F2', size: 10.5, rgb: [1, 1, 1] });
      addText(data.isArchived ? 'ARCHIVED (READ-ONLY)' : data.scopeTitle, RIGHT - 185, y - 13, { font: 'F1', size: 7.8, rgb: [0.9, 1, 0.9], maxChars: 38 });
      if (subTitle) {
        addText(subTitle, LEFT + 10, y - 24, { font: 'F1', size: 7.6, rgb: [0.85, 0.98, 0.88] });
      }
      y -= 44;
    }
  };

  const ensureSpace = (neededHeight, onNewPage = null) => {
    if (y - neededHeight < 52) {
      startNewPage(
        data.bounds?.rangeType === 'full' || data.isArchived
          ? 'F.R.I.E.N.D.S OFFICIAL FINANCIAL ARCHIVE'
          : 'F.R.I.E.N.D.S FINANCIAL STATEMENT',
        `${data.bounds.label} | Generated: ${data.generatedAt}`
      );
      if (onNewPage) onNewPage();
      return true;
    }
    return false;
  };

  /**
   * Draw a crisp grid-lined table (rows + column dividers + optional shaded TOTAL row).
   */
  const drawTable = ({
    sectionTitle = null,
    columns,
    rows,
    totalsRow = null,
    emptyText = 'No records in this period.',
    rowHeight = 15,
    headerHeight = 18,
    totalHeight = 18,
    titleFontSize = 9.8,
    titleGap = 16,
    bottomGap = 10,
    fontSize = 7.6,
    allowPagination = true
  }) => {
    const drawHeader = () => {
      if (sectionTitle) {
        addText(sectionTitle, LEFT, y, { font: 'F2', size: titleFontSize, rgb: [0.06, 0.1, 0.16] });
        y -= titleGap;
      }
      const hdrH = headerHeight;
      addRect(LEFT, y - hdrH + 4, CONTENT_W, hdrH, [0.06, 0.1, 0.16], [0.06, 0.1, 0.16]);
      let cx = LEFT;
      columns.forEach((col, cIdx) => {
        if (cIdx > 0) addLine(cx, y - hdrH + 4, cx, y + 4, [0.24, 0.3, 0.4], 0.5);
        addText(col.label, cx + 5, y - hdrH + 9, { font: 'F2', size: fontSize, rgb: [1, 1, 1], maxChars: col.maxChars || 0 });
        cx += col.width;
      });
      y -= hdrH;
    };

    if (allowPagination) {
      ensureSpace(46);
    }
    drawHeader();

    if (!rows || rows.length === 0) {
      addRect(LEFT, y - 16 + 4, CONTENT_W, 18, [0.99, 0.97, 0.93], [0.84, 0.87, 0.92]);
      addText(emptyText, LEFT + 8, y - 9, { font: 'F3', size: 8, rgb: [0.55, 0.35, 0.1] });
      y -= (14 + bottomGap);
      return;
    }

    rows.forEach((row, rIdx) => {
      if (allowPagination) {
        ensureSpace(rowHeight + 4, drawHeader);
      }
      const topY = y + 4;
      const botY = y - rowHeight + 4;
      const fill = rIdx % 2 === 1 ? [0.965, 0.978, 0.99] : [1, 1, 1];
      addRect(LEFT, botY, CONTENT_W, rowHeight, fill, [0.84, 0.88, 0.92], 0.45);
      let cx = LEFT;
      columns.forEach((col, cIdx) => {
        if (cIdx > 0) addLine(cx, botY, cx, topY, [0.86, 0.89, 0.93], 0.45);
        const rawVal = typeof col.value === 'function' ? col.value(row) : row[col.key];
        const rgb = typeof col.rgb === 'function' ? col.rgb(row) : (col.rgb || [0.08, 0.11, 0.18]);
        const font = col.font || 'F1';
        addText(String(rawVal ?? ''), cx + 5, botY + Math.max(3, (rowHeight - fontSize) / 2), { font, size: fontSize, rgb, maxChars: col.maxChars || 0 });
        cx += col.width;
      });
      y -= rowHeight;
    });

    if (totalsRow) {
      if (allowPagination) {
        ensureSpace(totalHeight + 2, drawHeader);
      }
      const totH = totalHeight;
      const topY = y + 4;
      const botY = y - totH + 4;
      addRect(LEFT, botY, CONTENT_W, totH, [0.91, 0.97, 0.93], [0.45, 0.65, 0.52], 0.75);
      let cx = LEFT;
      columns.forEach((col, cIdx) => {
        if (cIdx > 0) addLine(cx, botY, cx, topY, [0.65, 0.78, 0.7], 0.55);
        const rawVal = totalsRow[col.key] !== undefined ? totalsRow[col.key] : '';
        const rgb = (totalsRow._rgb && totalsRow._rgb[col.key]) || [0.04, 0.25, 0.12];
        addText(String(rawVal), cx + 5, botY + Math.max(3.5, (totH - fontSize) / 2), { font: 'F2', size: fontSize, rgb, maxChars: col.maxChars || 0 });
        cx += col.width;
      });
      y -= totH;
    }

    y -= bottomGap;
  };

  const drawKpiGrid = (kpis, cols = 2, cardH = 36) => {
    const gap = 8;
    const colW = (CONTENT_W - gap * (cols - 1)) / cols;
    for (let i = 0; i < kpis.length; i += cols) {
      const rowY = y - cardH;
      for (let c = 0; c < cols; c++) {
        const k = kpis[i + c];
        if (!k) continue;
        const kx = LEFT + c * (colW + gap);
        addRect(kx, rowY, colW, cardH, [0.98, 0.99, 1], [0.85, 0.89, 0.94]);
        addText(k.label, kx + 7, rowY + cardH - 11, { font: 'F2', size: 6.8, rgb: [0.38, 0.45, 0.54], maxChars: cols === 3 ? 26 : 38 });
        addText(k.val, kx + 7, rowY + 12, { font: 'F2', size: cols === 3 ? 9.2 : 10, rgb: k.valRgb || [0.04, 0.45, 0.2], maxChars: cols === 3 ? 24 : 34 });
        if (k.sub) {
          addText(k.sub, kx + 7, rowY + 3, { font: 'F1', size: cols === 3 ? 6.0 : 6.6, rgb: [0.45, 0.5, 0.58], maxChars: cols === 3 ? 44 : 50 });
        }
      }
      y -= (cardH + 5);
    }
  };

  const finalize = (footerPrefix) => {
    if (ops.length > 0) pages.push(ops.join('\n'));
    const totalPages = pages.length;
    const finalizedStreams = pages.map((stream, i) => {
      const footer = `\nq 0.45 0.50 0.58 rg BT /F1 7.4 Tf ${LEFT} 22 Td ${pdfStr(`${footerPrefix} | Page ${i + 1} of ${totalPages}${data.isArchived ? ' | ARCHIVED READ-ONLY' : ''}`)} Tj ET Q`;
      return stream + footer;
    });

    const objects = [];
    objects.push('<< /Type /Catalog /Pages 2 0 R >>');
    const pageObjNums = [];
    const nextBaseObj = 6;
    for (let i = 0; i < finalizedStreams.length; i++) {
      pageObjNums.push(nextBaseObj + i * 2);
    }
    objects.push(`<< /Type /Pages /Kids [${pageObjNums.map(n => `${n} 0 R`).join(' ')}] /Count ${pageObjNums.length} >>`);
    objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>');

    const chunks = [Buffer.from('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n', 'binary')];
    const offsets = [0];
    let byteLen = chunks[0].length;

    const pushObj = (objNum, bodyBuf) => {
      offsets[objNum] = byteLen;
      const header = Buffer.from(`${objNum} 0 obj\n`, 'binary');
      const footer = Buffer.from('\nendobj\n', 'binary');
      chunks.push(header, bodyBuf, footer);
      byteLen += header.length + bodyBuf.length + footer.length;
    };

    for (let i = 0; i < objects.length; i++) {
      pushObj(i + 1, Buffer.from(objects[i], 'binary'));
    }

    for (let i = 0; i < finalizedStreams.length; i++) {
      const pageObjNum = nextBaseObj + i * 2;
      const contentObjNum = pageObjNum + 1;
      const pageDict = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R >> >> /Contents ${contentObjNum} 0 R >>`;
      pushObj(pageObjNum, Buffer.from(pageDict, 'binary'));

      const compressed = zlib.deflateSync(Buffer.from(finalizedStreams[i], 'latin1'));
      const streamHeader = Buffer.from(`<< /Length ${compressed.length} /Filter /FlateDecode >>\nstream\n`, 'binary');
      const streamFooter = Buffer.from('\nendstream', 'binary');
      pushObj(contentObjNum, Buffer.concat([streamHeader, compressed, streamFooter]));
    }

    const xrefOffset = byteLen;
    const totalObjs = 5 + finalizedStreams.length * 2;
    const xrefLines = [`xref\n0 ${totalObjs + 1}\n0000000000 65535 f \n`];
    for (let i = 1; i <= totalObjs; i++) {
      xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
    }
    const trailer = `trailer\n<< /Size ${totalObjs + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
    chunks.push(Buffer.from(xrefLines.join('') + trailer, 'binary'));
    return Buffer.concat(chunks);
  };

  return {
    LEFT, RIGHT, CONTENT_W, PAGE_H,
    getY: () => y,
    setY: (val) => { y = val; },
    subY: (delta) => { y -= delta; },
    drawWatermark,
    addRect,
    addLine,
    addText,
    startNewPage,
    ensureSpace,
    drawTable,
    drawKpiGrid,
    finalize
  };
}

/**
 * 1) MONTHLY SNAPSHOT PDF — Strictly at most 1 page
 * Contains: current week status, next cutoff, 4-5 weeks of the month, month total,
 * compact Investments Snapshot (start dates + D/M/Y status dates, NO full investment ROI table).
 */
function generateMonthlySnapshotPdf(data) {
  const c = createPdfCanvas(data);
  const { LEFT, RIGHT, CONTENT_W } = c;
  c.drawWatermark();
  c.setY(c.PAGE_H - 36);

  // Header Banner
  c.addRect(LEFT, c.getY() - 52, CONTENT_W, 54, [0.043, 0.478, 0.212]);
  c.addText('F.R.I.E.N.D.S - MONTHLY SNAPSHOT', LEFT + 12, c.getY() - 18, { font: 'F2', size: 14, rgb: [1, 1, 1] });
  c.addText(`Scope: ${data.scopeTitle}`, LEFT + 12, c.getY() - 34, { font: 'F1', size: 9.2, rgb: [0.9, 0.98, 0.92], maxChars: 70 });
  c.addText(`Generated: ${data.generatedAt} (EAT)`, RIGHT - 135, c.getY() - 18, { font: 'F1', size: 8.2, rgb: [0.9, 0.98, 0.92] });
  c.addText(`Started: ${data.clubStartDate}`, RIGHT - 135, c.getY() - 34, { font: 'F1', size: 8.2, rgb: [0.85, 0.98, 0.88] });
  c.subY(60);

  // Club Age + Period Strip
  c.addRect(LEFT, c.getY() - 22, CONTENT_W, 22, [0.96, 0.985, 0.97], [0.82, 0.91, 0.85]);
  c.addText(`Club Age: ${data.clubAge.text} | Reporting Window: ${data.bounds.label}`, LEFT + 8, c.getY() - 14, { font: 'F2', size: 8.2, rgb: [0.05, 0.35, 0.16], maxChars: 95 });
  c.subY(30);

  if (!data.hasActivity) {
    c.addRect(LEFT, c.getY() - 20, CONTENT_W, 20, [1, 0.97, 0.92], [0.95, 0.78, 0.45]);
    c.addText('No activity recorded in this month (zeros reported below).', LEFT + 8, c.getY() - 13, { font: 'F2', size: 8.3, rgb: [0.65, 0.35, 0.05] });
    c.subY(26);
  }

  // Current Week & Next Cutoff Panel
  const m = data.monthlyMeta;
  c.addText('CURRENT WEEK & CUTOFF STATUS', LEFT, c.getY(), { font: 'F2', size: 9.8, rgb: [0.06, 0.1, 0.16] });
  c.subY(8);
  const wkBoxY = c.getY() - 48;
  c.addRect(LEFT, wkBoxY, CONTENT_W, 48, [0.97, 0.99, 0.98], [0.75, 0.86, 0.79]);
  c.addText(`Current Saturday: Week #${m.currentWeekNo} (${m.currentWeekDateDMY})`, LEFT + 10, wkBoxY + 34, { font: 'F2', size: 8.8, rgb: [0.06, 0.1, 0.16] });
  c.addText(`Week Status: ${m.currentWeekStatus}`, LEFT + 295, wkBoxY + 34, { font: 'F2', size: 8.8, rgb: m.currentWeekStatus === 'MISSED' ? [0.82, 0.14, 0.14] : [0.05, 0.48, 0.2] });
  c.addText(`Expected: ${formatEtb(m.expectedThisWeek)} | Paid: ${formatEtb(m.paidThisWeek)} | Advance: ${formatEtb(m.advanceBalance)}`, LEFT + 10, wkBoxY + 20, { font: 'F1', size: 8.2, rgb: [0.18, 0.24, 0.32] });
  c.addText(`Next Auto-Check Cutoff: ${m.nextCutoffText}`, LEFT + 10, wkBoxY + 6, { font: 'F2', size: 8.2, rgb: [0.7, 0.35, 0.05] });
  c.setY(wkBoxY - 12);

  // Month KPI Boxes
  c.addText('MONTHLY SUMMARY', LEFT, c.getY(), { font: 'F2', size: 9.8, rgb: [0.06, 0.1, 0.16] });
  c.subY(6);
  c.drawKpiGrid([
    { label: 'MONTH COLLECTED', val: formatEtb(data.summary.total_collected), sub: `${m.weeksCount} week slot(s) in month` },
    { label: 'MONTH EXPECTED', val: formatEtb(m.totalExpected), sub: 'Scheduled weekly dues' },
    {
      label: 'MONTH MISSED / OWED',
      val: formatEtb(data.summary.missed_outstanding),
      valRgb: data.summary.missed_outstanding > 0 ? [0.82, 0.14, 0.14] : [0.05, 0.45, 0.2],
      sub: data.summary.missed_outstanding > 0 ? 'Carried forward' : 'All dues clear'
    },
    { label: 'CLUB AVAILABLE CAPITAL', val: formatEtb(data.summary.available_capital), sub: `Lifetime Pool: ${formatEtb(data.summary.club_total_collected)}` }
  ], 2, 34);
  c.subY(4);

  // Compact Investments Snapshot (Start Date & Status Date in D/M/Y — No full investment ROI table!)
  c.addText('INVESTMENTS SNAPSHOT (START & STATUS DATES)', LEFT, c.getY(), { font: 'F2', size: 9.5, rgb: [0.06, 0.1, 0.16] });
  c.subY(8);
  const invList = data.roiRows.slice(0, 4);
  const snapH = Math.max(24, 10 + invList.length * 13);
  const snapY = c.getY() - snapH;
  c.addRect(LEFT, snapY, CONTENT_W, snapH, [0.985, 0.99, 1], [0.86, 0.89, 0.94]);
  if (invList.length === 0) {
    c.addText('No active investments deployed in this period.', LEFT + 8, snapY + 8, { font: 'F3', size: 8, rgb: [0.45, 0.5, 0.58] });
  } else {
    invList.forEach((inv, idx) => {
      const lineY = snapY + snapH - 13 - idx * 13;
      c.addText(
        `* ${inv.project_name} | Started: ${inv.start_date} | ${inv.status_date_label} | Capital: ${formatEtb(inv.capital_in)}`,
        LEFT + 8,
        lineY,
        { font: 'F1', size: 7.3, rgb: [0.14, 0.2, 0.28], maxChars: 112 }
      );
    });
  }
  c.setY(snapY - 12);

  // Month Ledger Table (with Running Balance in place of Status, Stored column, and auto-pagination if future rows exceed page)
  const openBal = Number(data.summary.opening_balance || 0);
  const closeBal = Number(data.summary.closing_balance ?? m.totalPaid);
  const totalStoredAmt = data.ledgerRows.reduce((s, r) => s + Number(r.advance_balance || 0), 0);
  const rowH = data.ledgerRows.length > 10 ? 12.5 : 15;
  const openBalLabel = openBal > 0 ? ` | Open Bal: ${formatEtb(openBal)}` : '';

  c.drawTable({
    sectionTitle: `WEEKS OF THIS MONTH (${m.monthTag} | D/M/Y${openBalLabel})`,
    rowHeight: rowH,
    fontSize: 7.4,
    allowPagination: true,
    emptyText: 'No activity recorded for weeks in this month.',
    columns: [
      { key: 'week_no', label: 'Wk #', width: 36, font: 'F1' },
      { key: 'date', label: 'Date (D/M/Y)', width: 68, font: 'F1' },
      { key: 'member_name', label: 'Member', width: 128, maxChars: 23, font: 'F1' },
      { key: 'expected', label: 'Expected', width: 72, value: r => formatEtb(r.expected) },
      { key: 'paid', label: 'Paid', width: 72, value: r => formatEtb(r.paid), rgb: [0.05, 0.48, 0.2] },
      {
        key: 'running_balance', label: 'Balance', width: 82, font: 'F2',
        value: r => formatEtb(r.running_balance ?? 0),
        rgb: [0.06, 0.14, 0.28]
      },
      {
        key: 'stored', label: 'Stored', width: CONTENT_W - 458,
        value: r => r.missed_debt > 0 ? `-${formatEtb(r.missed_debt)}` : (r.advance_balance > 0 ? `+${formatEtb(r.advance_balance)}` : '-'),
        rgb: r => r.missed_debt > 0 ? [0.82, 0.14, 0.14] : (r.advance_balance > 0 ? [0.05, 0.5, 0.2] : [0.45, 0.5, 0.58])
      }
    ],
    rows: data.ledgerRows,
    totalsRow: {
      week_no: '-',
      date: 'MONTH TOTAL',
      member_name: `${data.ledgerRows.length} row(s)`,
      expected: formatEtb(m.totalExpected),
      paid: formatEtb(m.totalPaid),
      running_balance: formatEtb(closeBal),
      stored: m.totalMissed > 0 ? `-${formatEtb(m.totalMissed)}` : (totalStoredAmt > 0 ? `+${formatEtb(totalStoredAmt)}` : 'ETB 0.00'),
      _rgb: {
        running_balance: [0.04, 0.25, 0.12],
        stored: m.totalMissed > 0 ? [0.82, 0.14, 0.14] : [0.05, 0.5, 0.2]
      }
    }
  });

  return c.finalize(`F.R.I.E.N.D.S Monthly Snapshot (${formatDateDMY(data.generatedAtIso)})`);
}

/**
 * 2) YEARLY PERFORMANCE PDF — Single Continuous Page (Page 1 of 1)
 * Keeps Header, 6 KPIs (YTD Total, Paid vs Missed %, ROI Earned, Consistency Rate),
 * Vector Monthly Bar Chart (Jan-Dec), Monthly Summary Table + YTD Total,
 * Investments Snapshot & Yearly ROI (Started & Status D/M/Y), and Member Breakdown + Totals together on 1 page.
 */
function generateYearlyPerformancePdf(data) {
  const c = createPdfCanvas(data);
  const { LEFT, RIGHT, CONTENT_W } = c;
  const ym = data.yearlyMeta;

  c.drawWatermark();
  c.setY(c.PAGE_H - 26);

  // Header Banner
  c.addRect(LEFT, c.getY() - 42, CONTENT_W, 44, [0.043, 0.478, 0.212]);
  c.addText(`F.R.I.E.N.D.S - YEARLY PERFORMANCE (${ym.year})`, LEFT + 12, c.getY() - 16, { font: 'F2', size: 12.8, rgb: [1, 1, 1] });
  c.addText(`Scope: ${data.scopeTitle}`, LEFT + 12, c.getY() - 31, { font: 'F1', size: 8.6, rgb: [0.9, 0.98, 0.92], maxChars: 70 });
  c.addText(`Generated: ${data.generatedAt}`, RIGHT - 120, c.getY() - 16, { font: 'F1', size: 8, rgb: [0.9, 0.98, 0.92] });
  c.addText(`Club Start: ${data.clubStartDate}`, RIGHT - 120, c.getY() - 31, { font: 'F1', size: 8, rgb: [0.85, 0.98, 0.88] });
  c.subY(50);

  // 6 KPIs (3x2 grid)
  c.addText('YEAR-TO-DATE PERFORMANCE METRICS', LEFT, c.getY(), { font: 'F2', size: 8.8, rgb: [0.06, 0.1, 0.16] });
  c.subY(5);
  c.drawKpiGrid([
    { label: 'YTD TOTAL COLLECTED', val: formatEtb(data.summary.total_collected), sub: `Expected YTD: ${formatEtb(ym.ytdExpected)}` },
    {
      label: 'PAID VS MISSED %',
      val: `${ym.paidPct}% Paid | ${ym.missedPct}% Missed`,
      valRgb: ym.missedPct > 0 ? [0.75, 0.38, 0.05] : [0.05, 0.45, 0.2],
      sub: `Missed YTD: ${formatEtb(ym.ytdMissed)}`
    },
    { label: 'ROI EARNED THIS YEAR', val: formatEtb(ym.roiEarnedThisYear), sub: `${ym.roiPercentThisYear}% return on ${formatEtb(ym.capitalInThisYear)}` },
    { label: 'CONSISTENCY RATE', val: `${ym.consistencyRate}%`, sub: `${ym.ytdPaidWeeks} of ${ym.ytdDueWeeks} due weeks paid` },
    { label: 'MONEY AT WORK', val: formatEtb(data.summary.money_at_work), sub: `${data.summary.active_investments_count} active project(s)` },
    { label: 'AVAILABLE CAPITAL', val: formatEtb(data.summary.available_capital), sub: `Age: ${data.clubAge.text}` }
  ], 3, 31);
  c.subY(3);

  // Vector Monthly Bar Chart (Jan - Dec)
  c.addText(`MONTHLY COLLECTIONS CHART (${ym.year})`, LEFT, c.getY(), { font: 'F2', size: 8.8, rgb: [0.06, 0.1, 0.16] });
  c.subY(5);
  const chartH = 88;
  const chartBot = c.getY() - chartH;
  c.addRect(LEFT, chartBot, CONTENT_W, chartH, [0.985, 0.992, 0.995], [0.85, 0.89, 0.94]);

  const maxMonthly = Math.max(1, ...ym.monthlySummary.map(m => m.collected));
  const plotLeft = LEFT + 40;
  const plotRight = LEFT + CONTENT_W - 10;
  const plotW = plotRight - plotLeft;
  const plotBot = chartBot + 17;
  const plotTop = chartBot + chartH - 14;
  const plotH = plotTop - plotBot;

  for (const frac of [0, 0.5, 1]) {
    const gy = plotBot + plotH * frac;
    c.addLine(plotLeft, gy, plotRight, gy, frac === 0 ? [0.55, 0.62, 0.7] : [0.9, 0.93, 0.96], 0.5);
    c.addText(formatCompactNum(maxMonthly * frac), LEFT + 6, gy - 2, { font: 'F1', size: 6.4, rgb: [0.45, 0.52, 0.6] });
  }

  const slotW = plotW / 12;
  const barW = Math.min(22, slotW * 0.58);
  ym.monthlySummary.forEach((m, idx) => {
    const bx = plotLeft + idx * slotW + (slotW - barW) / 2;
    const bh = maxMonthly > 0 && m.collected > 0 ? Math.max(3, (m.collected / maxMonthly) * plotH) : 0;
    if (bh > 0) {
      c.addRect(bx, plotBot, barW, bh, [0.055, 0.56, 0.27]);
      c.addText(formatCompactNum(m.collected), bx + 1, plotBot + bh + 2.5, { font: 'F2', size: 6.2, rgb: [0.04, 0.35, 0.16] });
    }
    c.addText(m.monthName, bx + 2, chartBot + 7, { font: 'F2', size: 6.8, rgb: [0.25, 0.32, 0.42] });
  });

  c.setY(chartBot - 10);

  // Monthly Performance Breakdown Table (12 rows + YTD Total)
  c.drawTable({
    sectionTitle: `MONTHLY PERFORMANCE BREAKDOWN (${ym.year})`,
    titleFontSize: 8.8,
    titleGap: 13,
    headerHeight: 15,
    rowHeight: 11.8,
    totalHeight: 14.5,
    bottomGap: 8,
    fontSize: 7.0,
    allowPagination: false,
    columns: [
      { key: 'monthName', label: 'Month', width: 58, font: 'F2' },
      { key: 'weeksCount', label: 'Weeks', width: 46, value: r => String(r.weeksCount) },
      { key: 'expected', label: 'Expected', width: 92, value: r => formatEtb(r.expected) },
      { key: 'collected', label: 'Collected', width: 94, value: r => formatEtb(r.collected), rgb: [0.05, 0.48, 0.2] },
      {
        key: 'missed', label: 'Missed', width: 82, value: r => formatEtb(r.missed),
        rgb: r => r.missed > 0 ? [0.82, 0.14, 0.14] : [0.35, 0.4, 0.48]
      },
      { key: 'paidPct', label: 'Paid %', width: 68, value: r => `${r.paidPct}%` },
      { key: 'consistency', label: 'Consistency', width: CONTENT_W - 440, value: r => `${r.consistency}%` }
    ],
    rows: ym.monthlySummary,
    totalsRow: {
      monthName: 'YTD TOTAL',
      weeksCount: `${ym.ytdDueWeeks}w`,
      expected: formatEtb(ym.ytdExpected),
      collected: formatEtb(ym.ytdCollected),
      missed: formatEtb(ym.ytdMissed),
      paidPct: `${ym.paidPct}%`,
      consistency: `${ym.consistencyRate}%`,
      _rgb: { missed: ym.ytdMissed > 0 ? [0.82, 0.14, 0.14] : [0.05, 0.48, 0.2] }
    }
  });

  // Investments Snapshot & Yearly ROI (same single page)
  const totalCapIn = data.roiRows.reduce((s, r) => s + Number(r.capital_in || 0), 0);
  const totalCapOut = data.roiRows.reduce((s, r) => s + Number(r.capital_out || 0), 0);
  const totalProfit = data.roiRows.reduce((s, r) => s + Number(r.profit || 0), 0);
  const overallRoi = totalCapIn > 0 ? ((totalProfit / totalCapIn) * 100).toFixed(2) : '0.00';

  const capRoiRows = data.roiRows.slice(0, 6);
  c.drawTable({
    sectionTitle: `INVESTMENTS SNAPSHOT & YEARLY ROI (${ym.year} | D/M/Y)`,
    titleFontSize: 8.8,
    titleGap: 13,
    headerHeight: 15,
    rowHeight: 12,
    totalHeight: 14.5,
    bottomGap: 8,
    fontSize: 7.0,
    allowPagination: false,
    emptyText: `No investments active or completed during ${ym.year}.`,
    columns: [
      { key: 'project_name', label: 'Project Name', width: 120, maxChars: 22, font: 'F2' },
      { key: 'start_date', label: 'Started (D/M/Y)', width: 70 },
      { key: 'capital_in', label: 'Invested Amount', width: 78, value: r => formatEtb(r.capital_in) },
      { key: 'profit', label: 'Profit', width: 68, value: r => formatEtb(r.profit), rgb: r => r.profit > 0 ? [0.05, 0.48, 0.2] : [0.3, 0.35, 0.42] },
      { key: 'roi_percent', label: 'ROI %', width: 44, value: r => `${r.roi_percent}%` },
      {
        key: 'status_date_label', label: 'Status / Date (D/M/Y)', width: CONTENT_W - 380, font: 'F2', maxChars: 28,
        rgb: r => r.status === 'ACTIVE' ? [0.1, 0.35, 0.78] : [0.05, 0.48, 0.2]
      }
    ],
    rows: capRoiRows,
    totalsRow: data.roiRows.length > 0 ? {
      project_name: 'TOTAL INVESTMENTS',
      start_date: `${data.roiRows.length} proj`,
      capital_in: formatEtb(totalCapIn),
      profit: formatEtb(totalProfit),
      roi_percent: `${overallRoi}%`,
      status_date_label: `Out: ${formatEtb(totalCapOut)}`
    } : null
  });

  // Member Yearly Breakdown (same single page)
  const memRows = (data.memberBreakdown || []).slice(0, 6);
  const memPaidSum = memRows.reduce((s, r) => s + Number(r.paid || 0), 0);
  const memMissedSum = memRows.reduce((s, r) => s + Number(r.missed || 0), 0);
  c.drawTable({
    sectionTitle: `MEMBER YEARLY BREAKDOWN (${ym.year})`,
    titleFontSize: 8.8,
    titleGap: 13,
    headerHeight: 15,
    rowHeight: 12,
    totalHeight: 14.5,
    bottomGap: 4,
    fontSize: 7.0,
    allowPagination: false,
    columns: [
      { key: 'member_name', label: 'Member Name', width: 150, maxChars: 28, font: 'F2' },
      { key: 'paid', label: 'YTD Paid', width: 92, value: r => formatEtb(r.paid), rgb: [0.05, 0.48, 0.2] },
      { key: 'missed', label: 'Missed', width: 82, value: r => formatEtb(r.missed), rgb: r => r.missed > 0 ? [0.82, 0.14, 0.14] : [0.3, 0.35, 0.42] },
      { key: 'percent', label: 'Share %', width: 56, value: r => `${r.percent}%` },
      { key: 'consistency_pct', label: 'Consistency', width: 65, value: r => `${r.consistency_pct ?? ym.consistencyRate}%` },
      { key: 'status', label: 'Status', width: CONTENT_W - 445, font: 'F2', rgb: r => r.missed > 0 ? [0.82, 0.14, 0.14] : [0.05, 0.48, 0.2] }
    ],
    rows: memRows,
    totalsRow: {
      member_name: 'TOTAL',
      paid: formatEtb(memPaidSum),
      missed: formatEtb(memMissedSum),
      percent: memRows.length > 1 ? '100.0%' : `${memRows[0]?.percent ?? 100}%`,
      consistency_pct: `${ym.consistencyRate}%`,
      status: memRows.some(r => r.status === 'Inactive') ? 'Inactive' : 'Active'
    }
  });

  return c.finalize(`F.R.I.E.N.D.S Yearly Performance ${ym.year} (${formatDateDMY(data.generatedAtIso)})`);
}

/**
 * 3) COMPLETE ARCHIVE PDF — Multi-page, Official / Legal Tone
 * Includes: Club inception & age, legal/official certification block, lifetime totals,
 * ALL MEMBERS SUMMARY table (+ TOTAL), Investments Snapshot & All Investments Active+Completed (+ TOTAL),
 * Archived Cycles Register (+ TOTAL), Complete Weekly Ledger paginated (+ GRAND TOTAL), and ARCHIVED watermark.
 */
function generateCompleteArchivePdf(data) {
  const c = createPdfCanvas(data);
  const { LEFT, RIGHT, CONTENT_W } = c;
  c.drawWatermark();
  c.setY(c.PAGE_H - 36);

  // Official Brand & Legal Title Header
  const scopeShort = data.isArchived
    ? `${data.scopeMember ? data.scopeMember.name : 'All Friends'} - ${data.cycle?.name || 'Archived Cycle'}`
    : `${data.scopeMember ? data.scopeMember.name : 'All Friends'} - Full History`;

  c.addRect(LEFT, c.getY() - 56, CONTENT_W, 58, [0.043, 0.478, 0.212]);
  c.addText('F.R.I.E.N.D.S SAVING & INVESTMENT GROUP', LEFT + 12, c.getY() - 17, { font: 'F2', size: 13.5, rgb: [1, 1, 1] });
  c.addText('OFFICIAL COMPLETE FINANCIAL RECORD & AUDIT ACCOUNT', LEFT + 12, c.getY() - 32, { font: 'F2', size: 8.8, rgb: [0.88, 1, 0.9] });
  c.addText(scopeShort, LEFT + 12, c.getY() - 46, { font: 'F1', size: 8.4, rgb: [0.9, 0.98, 0.92], maxChars: 68 });
  c.addText(`Executed: ${data.generatedAt}`, RIGHT - 135, c.getY() - 17, { font: 'F1', size: 8.2, rgb: [0.9, 0.98, 0.92] });
  if (data.isArchived) {
    c.addText('STATUS: ARCHIVED / READ-ONLY', RIGHT - 145, c.getY() - 32, { font: 'F2', size: 8.2, rgb: [1, 0.92, 0.55] });
  } else {
    c.addText(`Started : ${data.clubStartDate}`, RIGHT - 135, c.getY() - 32, { font: 'F1', size: 8.2, rgb: [0.88, 1, 0.9] });
  }
  c.subY(64);

  // Official Legal / Attestation Clause Box
  const certH = 44;
  c.addRect(LEFT, c.getY() - certH, CONTENT_W, certH, [0.96, 0.985, 0.97], [0.75, 0.85, 0.78]);
  c.addText(`OFFICIAL RECORD CERTIFICATION | Started: ${data.clubStartDate} | Continuous Age: ${data.clubAge.text}`, LEFT + 8, c.getY() - 13, { font: 'F2', size: 8.2, rgb: [0.05, 0.32, 0.14] });
  c.addText('This official archive certifies all cumulative member contributions, missed carry-forward obligations, active and completed capital deployments,', LEFT + 8, c.getY() - 25, { font: 'F1', size: 7.4, rgb: [0.22, 0.28, 0.35] });
  c.addText(data.isArchived ? 'and immutable historical snapshot records verified under F.R.I.E.N.D.S bylaws (read-only archived ledger).' : 'and cycle reserves recorded in the official F.R.I.E.N.D.S registry as of the execution date shown above.', LEFT + 8, c.getY() - 36, { font: 'F1', size: 7.4, rgb: [0.22, 0.28, 0.35] });
  c.subY(certH + 10);

  if (!data.hasActivity) {
    c.addRect(LEFT, c.getY() - 20, CONTENT_W, 20, [1, 0.97, 0.92], [0.95, 0.78, 0.45]);
    c.addText('Notice: No activity in this period (zeros reported below).', LEFT + 8, c.getY() - 13, { font: 'F2', size: 8.2, rgb: [0.65, 0.35, 0.05] });
    c.subY(26);
  }

  // SECTION I - GENERAL HISTORY KPIs
  c.addText('SECTION I - GENERAL HISTORY', LEFT, c.getY(), { font: 'F2', size: 9.8, rgb: [0.06, 0.1, 0.16] });
  c.subY(6);
  c.drawKpiGrid([
    {
      label: 'TOTAL SAVING',
      val: formatWholeOrEtb(data.summary.club_total_collected),
      sub: data.scopeMember
        ? `Individual: ${formatWholeOrEtb(data.summary.total_collected)}`
        : `All Members Total: ${formatWholeOrEtb(data.summary.total_collected)}`
    },
    { label: 'REMAINING BALANCE', val: formatWholeOrEtb(data.summary.available_capital), sub: 'Money in hand' },
    { label: 'INVESTMENT HISTORY', val: formatEtb(data.summary.invested_total), sub: `${data.summary.investments_count} project(s) (${data.summary.active_investments_count} active)` },
    { label: 'TOTAL PROFIT', val: formatEtb(data.summary.realized_profit), sub: 'Audited completed returns' },
    { label: 'MONEY AT WORK (Currently)', val: formatEtb(data.summary.money_at_work), sub: 'Deployed active capital' },
    {
      label: 'TOTAL MISSED DEBT',
      val: formatEtb(data.summary.missed_outstanding),
      valRgb: data.summary.missed_outstanding > 0 ? [0.82, 0.14, 0.14] : [0.05, 0.45, 0.2],
      sub: data.summary.missed_outstanding > 0 ? 'Pending arrears' : 'All obligations settled'
    }
  ], 3, 35);
  c.subY(4);

  // SECTION II - ALL MEMBERS SUMMARY (AUDITED STANDINGS)
  const allMembers = (data.allMembersSummary && data.allMembersSummary.length > 0) ? data.allMembersSummary : data.memberBreakdown;
  const sumMemPaid = allMembers.reduce((s, r) => s + Number(r.paid || 0), 0);
  const sumMemMissed = allMembers.reduce((s, r) => s + Number(r.missed || 0), 0);
  const sumMemAdv = allMembers.reduce((s, r) => s + Number(r.advance_balance || 0), 0);
  const sumMemPct = allMembers.reduce((s, r) => s + Number(r.percent || 0), 0);
  const activeCount = allMembers.filter(m => m.status === 'Active').length;
  const inactiveCount = allMembers.filter(m => m.status === 'Inactive').length;

  c.drawTable({
    sectionTitle: 'SECTION II - ALL MEMBERS SUMMARY (AUDITED STANDINGS)',
    rowHeight: 16,
    fontSize: 7.5,
    emptyText: 'No members registered.',
    columns: [
      { key: 'member_name', label: 'Member Name', width: 138, maxChars: 26, font: 'F2' },
      { key: 'paid', label: 'Total Saving', width: 88, value: r => formatEtb(r.paid), rgb: [0.05, 0.48, 0.2] },
      { key: 'missed', label: 'Missed / Owed', width: 80, value: r => formatEtb(r.missed), rgb: r => r.missed > 0 ? [0.82, 0.14, 0.14] : [0.3, 0.35, 0.42] },
      { key: 'advance_balance', label: 'Stored', width: 68, value: r => formatEtb(r.advance_balance || 0) },
      { key: 'percent', label: 'Share %', width: 46, value: r => `${r.percent}%` },
      { key: 'consistency_pct', label: 'Consist.', width: 48, value: r => `${r.consistency_pct ?? 100}%` },
      { key: 'status', label: 'Status', width: CONTENT_W - 468, font: 'F2', rgb: r => r.status === 'Inactive' ? [0.82, 0.14, 0.14] : [0.05, 0.48, 0.2] }
    ],
    rows: allMembers,
    totalsRow: {
      member_name: `ALL MEMBERS TOTAL (${allMembers.length})`,
      paid: formatEtb(sumMemPaid),
      missed: formatEtb(sumMemMissed),
      advance_balance: formatEtb(sumMemAdv),
      percent: `${Math.min(100, Number(sumMemPct.toFixed(1)))}%`,
      consistency_pct: '-',
      status: inactiveCount > 0 ? `${activeCount} Act/${inactiveCount} Inact` : 'Active',
      _rgb: {
        missed: sumMemMissed > 0 ? [0.82, 0.14, 0.14] : [0.04, 0.25, 0.12],
        status: inactiveCount > 0 ? [0.82, 0.14, 0.14] : [0.05, 0.48, 0.2]
      }
    }
  });

  // SECTION III - INVESTMENTS SNAPSHOT & COMPLETE ROI REGISTER (Start Date + Return + D/M/Y Status + TOTAL)
  const totCapIn = data.roiRows.reduce((s, r) => s + Number(r.capital_in || 0), 0);
  const totCapOut = data.roiRows.reduce((s, r) => s + Number(r.capital_out || 0), 0);
  const totProfit = data.roiRows.reduce((s, r) => s + Number(r.profit || 0), 0);
  const totRoiPct = totCapIn > 0 ? ((totProfit / totCapIn) * 100).toFixed(2) : '0.00';

  c.drawTable({
    sectionTitle: 'SECTION III - INVESTMENTS SNAPSHOT (ACTIVE & COMPLETED | DATES IN D/M/Y)',
    rowHeight: 16,
    fontSize: 6.9,
    emptyText: 'No investment deployments recorded.',
    columns: [
      { key: 'project_name', label: 'Project Name', width: 106, maxChars: 22, font: 'F2' },
      { key: 'start_date', label: 'Started (D/M/Y)', width: 64 },
      { key: 'capital_in', label: 'Invested Amount', width: 74, value: r => formatEtb(r.capital_in) },
      {
        key: 'capital_out', label: 'Return', width: 64,
        value: r => formatEtb(r.capital_out),
        rgb: r => r.capital_out > 0 ? [0.05, 0.48, 0.2] : [0.35, 0.4, 0.48]
      },
      { key: 'profit', label: 'Profit', width: 54, value: r => formatEtb(r.profit), rgb: r => r.profit > 0 ? [0.05, 0.48, 0.2] : [0.3, 0.35, 0.42] },
      { key: 'roi_percent', label: 'ROI %', width: 34, value: r => `${r.roi_percent}%` },
      {
        key: 'status_date_label', label: 'Status Date (D/M/Y)', width: CONTENT_W - 396, font: 'F2', maxChars: 27,
        rgb: r => r.status === 'ACTIVE' ? [0.1, 0.35, 0.78] : [0.05, 0.48, 0.2]
      }
    ],
    rows: data.roiRows,
    totalsRow: data.roiRows.length > 0 ? {
      project_name: `TOTAL (${data.roiRows.length})`,
      start_date: `${data.summary.active_investments_count} Active`,
      capital_in: formatEtb(totCapIn),
      capital_out: formatEtb(totCapOut),
      profit: formatEtb(totProfit),
      roi_percent: `${totRoiPct}%`,
      status_date_label: `At Work: ${formatEtb(data.summary.money_at_work)}`
    } : null
  });

  // SECTION IV - ARCHIVED CYCLES REGISTER
  const archRows = data.archivedCycles || [];
  if (archRows.length > 0) {
    const sumCash = archRows.reduce((s, r) => s + Number(r.cash_in_hand || 0), 0);
    const sumWork = archRows.reduce((s, r) => s + Number(r.money_at_work || 0), 0);
    const sumWealth = archRows.reduce((s, r) => s + Number(r.total_wealth || 0), 0);
    c.drawTable({
      sectionTitle: 'SECTION IV - ARCHIVED CYCLES REGISTER',
      rowHeight: 15,
      fontSize: 7.4,
      columns: [
        { key: 'cycle_name', label: 'Cycle Name', width: 120, maxChars: 22, font: 'F2' },
        { key: 'archived_date', label: 'Archived (D/M/Y)', width: 78 },
        { key: 'cash_in_hand', label: 'Cash in Hand', width: 82, value: r => formatEtb(r.cash_in_hand) },
        { key: 'money_at_work', label: 'Money at Work', width: 82, value: r => formatEtb(r.money_at_work) },
        { key: 'total_wealth', label: 'Total Wealth', width: 86, value: r => formatEtb(r.total_wealth), rgb: [0.05, 0.48, 0.2] },
        { key: 'archived_by', label: 'Certified By', width: CONTENT_W - 448, maxChars: 16 }
      ],
      rows: archRows,
      totalsRow: {
        cycle_name: `TOTAL ARCHIVES (${archRows.length})`,
        archived_date: '-',
        cash_in_hand: formatEtb(sumCash),
        money_at_work: formatEtb(sumWork),
        total_wealth: formatEtb(sumWealth),
        archived_by: 'READ-ONLY'
      }
    });
  } else {
    c.ensureSpace(34);
    c.addText('SECTION IV - ARCHIVED CYCLES REGISTER', LEFT, c.getY(), { font: 'F2', size: 9.8, rgb: [0.06, 0.1, 0.16] });
    c.subY(14);
    c.addRect(LEFT, c.getY() - 18, CONTENT_W, 18, [0.97, 0.985, 0.99], [0.84, 0.88, 0.92]);
    c.addText('No prior archived cycles on record; current cycle remains active.', LEFT + 8, c.getY() - 12, { font: 'F3', size: 7.8, rgb: [0.35, 0.42, 0.5] });
    c.subY(28);
  }

  // SECTION V - COMPLETE WEEKLY CONTRIBUTION LEDGER (Paginated Table with Running Balance & Stored + GRAND TOTAL)
  const ledExpected = data.ledgerRows.reduce((s, r) => s + Number(r.expected || 0), 0);
  const ledPaid = data.ledgerRows.reduce((s, r) => s + Number(r.paid || 0), 0);
  const ledMissed = data.ledgerRows.reduce((s, r) => s + Number(r.missed_debt || 0), 0);
  const ledStored = data.ledgerRows.reduce((s, r) => s + Number(r.advance_balance || 0), 0);
  const ledClosingBal = Number(data.summary.closing_balance ?? ledPaid);

  c.startNewPage('F.R.I.E.N.D.S OFFICIAL FINANCIAL ARCHIVE', `Section V: Complete Weekly Contribution Ledger | Dates in D/M/Y`);
  c.drawTable({
    sectionTitle: `SECTION V - WEEKLY CONTRIBUTION LEDGER (${data.ledgerRows.length} ENTRIES)`,
    rowHeight: 15,
    fontSize: 7.3,
    allowPagination: true,
    emptyText: 'No weekly contribution activity in this archive.',
    columns: [
      { key: 'week_no', label: 'Wk #', width: 36 },
      { key: 'date', label: 'Date (D/M/Y)', width: 68 },
      { key: 'member_name', label: 'Member', width: 128, maxChars: 23, font: 'F1' },
      { key: 'expected', label: 'Expected', width: 72, value: r => formatEtb(r.expected) },
      { key: 'paid', label: 'Paid', width: 72, value: r => formatEtb(r.paid), rgb: [0.05, 0.48, 0.2] },
      {
        key: 'running_balance', label: 'Balance', width: 82, font: 'F2',
        value: r => formatEtb(r.running_balance ?? 0),
        rgb: [0.06, 0.14, 0.28]
      },
      {
        key: 'stored', label: 'Stored', width: CONTENT_W - 458,
        value: r => r.missed_debt > 0 ? `-${formatEtb(r.missed_debt)}` : (r.advance_balance > 0 ? `+${formatEtb(r.advance_balance)}` : '-'),
        rgb: r => r.missed_debt > 0 ? [0.82, 0.14, 0.14] : (r.advance_balance > 0 ? [0.05, 0.5, 0.2] : [0.45, 0.5, 0.58])
      }
    ],
    rows: data.ledgerRows,
    totalsRow: data.ledgerRows.length > 0 ? {
      week_no: String(data.ledgerRows.length),
      date: 'GRAND TOTAL',
      member_name: data.scopeMember ? data.scopeMember.name : 'All Friends Combined',
      expected: formatEtb(ledExpected),
      paid: formatEtb(ledPaid),
      running_balance: formatEtb(ledClosingBal),
      stored: ledMissed > 0 ? `-${formatEtb(ledMissed)}` : (ledStored > 0 ? `+${formatEtb(ledStored)}` : 'ETB 0.00'),
      _rgb: {
        running_balance: [0.04, 0.25, 0.12],
        stored: ledMissed > 0 ? [0.82, 0.14, 0.14] : [0.05, 0.48, 0.2]
      }
    } : null
  });

  return c.finalize(`F.R.I.E.N.D.S Official Complete Financial Archive | Executed ${data.generatedAt}`);
}

/**
 * Concept-based PDF dispatcher:
 * - month -> Monthly Snapshot (max 1 page)
 * - year -> Yearly Performance (max 2 pages)
 * - full / cycle / custom -> Complete Official Archive (multi-page)
 */
function generateStatementPdfBuffer(data) {
  const rt = data?.bounds?.rangeType;
  if (rt === 'month') return generateMonthlySnapshotPdf(data);
  if (rt === 'year') return generateYearlyPerformancePdf(data);
  return generateCompleteArchivePdf(data);
}

async function generateStatementFiles(db, options = {}) {
  const data = await buildStatementData(db, options);
  const memberName = data.scopeMember ? data.scopeMember.name : 'Group';
  const pdfFilename = buildStatementFilename(memberName, data.bounds, 'pdf', data.isArchived, data.cycle?.id);
  const csvFilename = buildStatementFilename(memberName, data.bounds, 'csv', data.isArchived, data.cycle?.id);
  const pdfBuffer = generateStatementPdfBuffer(data);
  const csvBuffer = generateStatementCsvBuffer(data);

  return {
    data,
    pdfFilename,
    csvFilename,
    pdfBuffer,
    csvBuffer
  };
}

module.exports = {
  CLUB_DEFAULT_START_DATE,
  formatEtb,
  formatDateDMY,
  calculateAgeBreakdown,
  getDateRangeBounds,
  buildStatementFilename,
  buildStatementData,
  generateStatementCsvBuffer,
  generateStatementPdfBuffer,
  generateStatementFiles
};
