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
      startDate,
      endDate,
      label: `This Month (${yyyy}-${mm})`,
      fileTag: `${yyyy}-${mm}`
    };
  }
  if (rangeType === 'year') {
    return {
      rangeType: 'year',
      startDate: `${yyyy}-01-01`,
      endDate: `${yyyy}-12-31`,
      label: `This Year (${yyyy})`,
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
      label: `Custom (${s} to ${e})`,
      fileTag: `${s}_to_${e}`
    };
  }
  return {
    rangeType: 'full',
    startDate: null,
    endDate: today,
    label: 'Full History',
    fileTag: `Full_${parts.dateStr}`
  };
}

function buildStatementFilename(memberName, bounds, ext, isArchived = false, cycleId = null) {
  const firstToken = String(memberName || 'Group')
    .trim()
    .split(/\s+/)[0]
    .replace(/[^A-Za-z0-9_-]/g, '') || 'Member';
  const suffix = isArchived
    ? `Cycle${cycleId || ''}_ARCHIVED`
    : (bounds?.fileTag || weeklyTracker.getAddisDateParts().dateStr);
  const safeSuffix = suffix.replace(/[^A-Za-z0-9_-]/g, '_');
  return `FRIENDS_Statement_${firstToken}_${safeSuffix}.${ext}`;
}

function filterByDate(dateVal, startDate, endDate) {
  const d = weeklyTracker.toDateStr(dateVal);
  if (!d) return !startDate;
  if (startDate && d < startDate) return false;
  if (endDate && d > endDate) return false;
  return true;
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

  // Resolve club start date across all live & archived transactions in parallel
  let clubStartDate = CLUB_DEFAULT_START_DATE;
  try {
    const [minLive, cyclesForMin] = await Promise.all([
      db.prepare("SELECT MIN(created_at) as d FROM savings_transactions WHERE type = 'payment'").get(),
      db.prepare('SELECT snapshot_data FROM savings_cycles ORDER BY created_at ASC').all()
    ]);
    const minLiveDate = weeklyTracker.toDateStr(minLive?.d);
    if (minLiveDate && minLiveDate < clubStartDate) {
      clubStartDate = minLiveDate;
    }
    for (const c of cyclesForMin) {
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

    const scopeLabel = targetMemberObj ? targetMemberObj.name : 'Group';
    const archivedEndDate = weeklyTracker.toDateStr(cycleRow.created_at) || nowParts.dateStr;
    const clubAge = calculateAgeBreakdown(clubStartDate, archivedEndDate);

    // Filter history to target member if scoped (using stored snapshot names — no live DB join needed)
    const relevantHistory = snapHistory.filter(h => {
      if (!targetMemberObj) return true;
      return String(h.member_id) === String(targetMemberObj.id) ||
        (h.member_name_snapshot && h.member_name_snapshot.toLowerCase() === targetMemberObj.name.toLowerCase());
    });

    const paymentsOnly = relevantHistory
      .filter(h => h.type === 'payment')
      .sort((a, b) => (a.created_at || '').localeCompare(b.created_at || ''));

    // Build ledger rows from snapshot transactions
    const ledgerRows = [];
    let wkCounter = 1;
    for (const tx of paymentsOnly) {
      const mName = tx.member_name_snapshot || tx.member_name || memberNameById.get(String(tx.member_id)) || 'Deleted Member';
      const d = weeklyTracker.toDateStr(tx.created_at) || archivedEndDate;
      const amt = parseFloat(tx.amount || 0);
      ledgerRows.push({
        member_id: tx.member_id,
        member_name: mName,
        week_no: tx.week_no || wkCounter++,
        date: d,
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
      const d = mtx.due_date || weeklyTracker.toDateStr(mtx.created_at) || archivedEndDate;
      const amt = parseFloat(mtx.amount || 0);
      ledgerRows.push({
        member_id: mtx.member_id,
        member_name: mName,
        week_no: mtx.week_no || wkCounter++,
        date: d,
        expected: amt,
        paid: 0,
        status: 'MISSED',
        missed_debt: amt,
        advance_balance: 0
      });
    }

    ledgerRows.sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.week_no - b.week_no);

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
      return {
        project_name: inv.project_name || 'Project',
        capital_in: capIn,
        capital_out: capOut,
        profit,
        roi_percent: Number(roiPct.toFixed(2)),
        start_date: weeklyTracker.toDateStr(inv.created_at) || '-',
        end_date: weeklyTracker.toDateStr(inv.completed_at) || '-',
        status: String(inv.status || 'archived').toUpperCase()
      };
    });

    const totalInvested = roiRows.reduce((s, r) => s + r.capital_in, 0);
    const moneyAtWork = parseFloat(cycleRow.money_at_work || 0);
    const realizedProfit = roiRows.reduce((s, r) => s + r.profit, 0);
    const availableCapital = parseFloat(cycleRow.cash_in_hand || 0);

    const scopedMembers = (targetMemberObj ? [targetMemberObj] : snapMembers);
    const snapMembersTotal = snapMembers.reduce((s, m) => s + parseFloat(m.total_paid || 0), 0);
    const grandTotalPaid = scopedMembers.reduce((s, m) => s + parseFloat(m.total_paid || 0), 0) || totalClubCollected;
    const shareDenom = snapMembersTotal > 0 ? snapMembersTotal : totalClubCollected;
    const memberBreakdown = scopedMembers.map(m => {
      const paid = parseFloat(m.total_paid || 0);
      const missed = Math.max(0, parseFloat(m.total_expected || 0) - paid);
      const sharePct = shareDenom > 0 ? ((paid / shareDenom) * 100) : 0;
      return {
        member_id: m.id,
        member_name: m.name || 'Deleted Member',
        paid,
        missed,
        percent: Number(sharePct.toFixed(1)),
        advance_balance: 0,
        status: missed > 0 ? 'MISSED' : 'ON TRACK'
      };
    });

    const bounds = {
      rangeType: 'cycle',
      startDate: clubStartDate,
      endDate: archivedEndDate,
      label: `Archived Cycle: ${cycleRow.cycle_name}`,
      fileTag: `Cycle_${cycleRow.id}_ARCHIVED`
    };

    return {
      isArchived: true,
      archiveNote: `ARCHIVED CYCLE — ${cycleRow.cycle_name} (Archived ${archivedEndDate} by ${cycleRow.archived_by})`,
      cycle: { id: cycleRow.id, name: cycleRow.cycle_name, archived_at: cycleRow.created_at },
      bounds,
      scopeMember: targetMemberObj ? { id: targetMemberObj.id, name: targetMemberObj.name } : null,
      scopeTitle: targetMemberObj ? `${targetMemberObj.name} (${bounds.label})` : `All Friends (${bounds.label})`,
      clubStartDate,
      clubAge,
      generatedAt: nowParts.dateStr,
      hasActivity: ledgerRows.length > 0 || roiRows.length > 0,
      summary: {
        total_collected: targetMemberObj ? grandTotalPaid : totalClubCollected,
        club_total_collected: totalClubCollected,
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
      ledgerRows,
      roiRows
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

  let scopedMemberRecord = memberId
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

  // Historical baseline weekly rows (grouped cleanly in chronological order per member)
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
    // Determine week offset relative to all baseline payments for that member
    const allMemberBaseline = allTxs
      .filter(t => String(t.member_id) === mKey && t.type === 'payment')
      .filter(t => {
        const ds = weeklyTracker.toDateStr(t.created_at);
        return baselineCutoff && ds && ds <= baselineCutoff;
      })
      .sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)) || a.id - b.id);

    const idxMap = new Map(allMemberBaseline.map((item, idx) => [item.id, idx + 1]));

    for (const t of txs) {
      const mName = t.member_name_snapshot || liveMemberNameById.get(String(t.member_id)) || 'Deleted Member';
      const ds = weeklyTracker.toDateStr(t.created_at);
      const amt = parseFloat(t.amount || 0);
      ledgerRows.push({
        member_id: t.member_id,
        member_name: mName,
        week_no: idxMap.get(t.id) || 1,
        date: ds,
        expected: amt,
        paid: amt,
        status: 'PAID',
        missed_debt: 0,
        advance_balance: 0
      });
    }
  }

  // Tracked weekly records (> baselineCutoffDate)
  // Also include tracked weekly rows from summary enrichedRecords (more up-to-date) + DB rows for deleted members
  const seenTrackedKeys = new Set();
  for (const [mIdStr, sum] of summariesByMemberId.entries()) {
    if (targetIds && !targetIds.has(mIdStr)) continue;
    const runningMissedBySat = new Map();
    let cumMissed = 0;
    for (const r of (sum.weekly_records || [])) {
      if (r.status === 'missed') cumMissed += r.remaining_amount;
      runningMissedBySat.set(r.due_date, cumMissed);
    }

    for (const r of (sum.weekly_records || [])) {
      seenTrackedKeys.add(`${mIdStr}:${r.due_date}`);
      if (!filterByDate(r.due_date, bounds.startDate, bounds.endDate)) continue;
      const mName = r.member_name_snapshot || liveMemberNameById.get(mIdStr) || 'Deleted Member';
      const statusUpper = r.status === 'paid' ? 'PAID' : (r.status === 'missed' ? 'MISSED' : (r.status === 'partial' ? 'PARTIAL' : 'PENDING'));
      ledgerRows.push({
        member_id: r.member_id,
        member_name: mName,
        week_no: r.week_no || weeklyTracker.computeWeekNumber(r.due_date, trackingConfig),
        date: r.due_date,
        expected: parseFloat(r.expected_amount || 0),
        paid: parseFloat(r.paid_amount || 0),
        status: statusUpper,
        missed_debt: statusUpper === 'MISSED' ? parseFloat(r.remaining_amount || 0) : 0,
        advance_balance: r.due_date === sum.current_saturday_date ? sum.surplus_amount : 0
      });
    }
  }

  // Deleted / inactive members' persisted weekly rows without requiring a live savings_members join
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
      date: w.due_date,
      expected: exp,
      paid: pd,
      status: statusUpper,
      missed_debt: statusUpper === 'MISSED' ? Math.max(0, exp - pd) : 0,
      advance_balance: 0
    });
  }

  ledgerRows.sort((a, b) => (a.date || '').localeCompare(b.date || '') || a.week_no - b.week_no || a.member_name.localeCompare(b.member_name));

  // Investments ROI table filtered by range:
  // Include if full history, started/ended inside range, or active investment running during a non-future period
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
    return {
      project_name: inv.project_name || 'Investment',
      capital_in: capIn,
      capital_out: capOut,
      profit,
      roi_percent: Number(roiPct.toFixed(2)),
      start_date: weeklyTracker.toDateStr(inv.created_at) || '-',
      end_date: weeklyTracker.toDateStr(inv.completed_at) || '-',
      status: String(inv.status || 'active').toUpperCase()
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

  // Period-scoped member breakdown
  const memberBreakdown = [];
  const breakdownTargets = scopedMemberRecord ? [scopedMemberRecord] : activeMembers;
  const scopedPaidDenom = rangeType === 'full' ? clubTotalCollected : Math.max(0, allTxs
    .filter(t => t.type === 'payment' && filterByDate(t.created_at, bounds.startDate, bounds.endDate))
    .reduce((s, t) => s + parseFloat(t.amount || 0), 0));

  let totalMissedScope = 0;
  for (const m of breakdownTargets) {
    const sum = summariesByMemberId.get(String(m.id));
    const mPaidPeriod = allTxs
      .filter(t => String(t.member_id) === String(m.id) && t.type === 'payment' && filterByDate(t.created_at, bounds.startDate, bounds.endDate))
      .reduce((s, t) => s + parseFloat(t.amount || 0), 0);

    const mMissedPeriod = sum
      ? (sum.weekly_records || [])
          .filter(r => r.status === 'missed' && filterByDate(r.due_date, bounds.startDate, bounds.endDate))
          .reduce((s, r) => s + r.remaining_amount, 0)
      : 0;

    totalMissedScope += mMissedPeriod;
    const pct = scopedPaidDenom > 0 ? ((mPaidPeriod / scopedPaidDenom) * 100) : 0;
    memberBreakdown.push({
      member_id: m.id,
      member_name: m.name,
      paid: mPaidPeriod,
      missed: mMissedPeriod,
      percent: Number(pct.toFixed(1)),
      advance_balance: sum ? sum.surplus_amount : 0,
      status: mMissedPeriod > 0 ? 'MISSED' : ((sum?.surplus_amount || 0) > 0 ? 'ADVANCE' : 'ON TRACK')
    });
  }

  const hasActivity = ledgerRows.length > 0 || roiRows.length > 0 || periodPaymentsTotal > 0;

  return {
    isArchived: false,
    archiveNote: null,
    cycle: null,
    bounds,
    scopeMember: scopedMemberRecord ? { id: scopedMemberRecord.id, name: scopedMemberRecord.name } : null,
    scopeTitle: scopedMemberRecord ? `${scopedMemberRecord.name} - ${bounds.label}` : `All Friends - ${bounds.label}`,
    clubStartDate,
    clubAge,
    generatedAt: nowParts.dateStr,
    hasActivity,
    summary: {
      total_collected: hasActivity ? periodPaymentsTotal : 0,
      club_total_collected: clubTotalCollected,
      available_capital: clubAvailableCapital,
      invested_total: hasActivity ? periodInvested : 0,
      realized_profit: hasActivity ? periodRealizedProfit : 0,
      money_at_work: clubMoneyAtWork,
      investments_count: roiRows.length,
      active_investments_count: roiRows.filter(r => r.status === 'ACTIVE').length,
      missed_outstanding: totalMissedScope
    },
    memberBreakdown,
    ledgerRows,
    roiRows
  };
}

/**
 * Sanitize and quote a CSV cell cleanly for Excel (RFC 4180 + formula injection protection).
 */
function csvCell(val) {
  let s = val === null || val === undefined ? '' : String(val);
  // Neutralize formula injection prefixes unless strictly a negative plain number
  if (/^[=+@\t\r]/.test(s) || (/^-/.test(s) && !/^-\d+(\.\d+)?$/.test(s))) {
    s = "'" + s;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

function generateStatementCsvBuffer(data) {
  const lines = [];

  // 1. Summary Section: exact columns metric, value
  lines.push([csvCell('metric'), csvCell('value')].join(','));
  if (data.isArchived) {
    lines.push([csvCell('Archive Status'), csvCell(data.archiveNote || 'ARCHIVED (READ-ONLY)')].join(','));
  }
  lines.push([csvCell('Statement Scope'), csvCell(data.scopeTitle)].join(','));
  lines.push([csvCell('Friends Start Date'), csvCell(data.clubStartDate)].join(','));
  lines.push([csvCell('Club Age'), csvCell(data.clubAge.text)].join(','));
  lines.push([csvCell('Generated Date (EAT)'), csvCell(data.generatedAt)].join(','));
  lines.push([csvCell('Period Activity Status'), csvCell(data.hasActivity ? 'Active records included' : 'No activity in this period')].join(','));
  lines.push([csvCell('Total Collected (Period)'), csvCell(formatEtb(data.summary.total_collected))].join(','));
  lines.push([csvCell('Total Collected (Club Lifetime)'), csvCell(formatEtb(data.summary.club_total_collected))].join(','));
  lines.push([csvCell('Available Capital'), csvCell(formatEtb(data.summary.available_capital))].join(','));
  lines.push([csvCell('Invested'), csvCell(formatEtb(data.summary.invested_total))].join(','));
  lines.push([csvCell('Realized Profit'), csvCell(formatEtb(data.summary.realized_profit))].join(','));
  lines.push([csvCell('Money at Work'), csvCell(formatEtb(data.summary.money_at_work))].join(','));
  lines.push([csvCell('Investments Count'), csvCell(`${data.summary.investments_count} (${data.summary.active_investments_count} active)`)].join(','));
  lines.push([csvCell('Missed / Outstanding'), csvCell(formatEtb(data.summary.missed_outstanding))].join(','));

  // Member breakdown summary lines
  lines.push('');
  lines.push([csvCell('member_name'), csvCell('paid'), csvCell('missed'), csvCell('percent'), csvCell('status')].join(','));
  for (const m of data.memberBreakdown) {
    lines.push([
      csvCell(m.member_name),
      csvCell(m.paid.toFixed(2)),
      csvCell(m.missed.toFixed(2)),
      csvCell(`${m.percent}%`),
      csvCell(m.status)
    ].join(','));
  }

  // 2. Weekly Ledger Section: exact columns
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
      csvCell(data.bounds?.startDate || data.generatedAt),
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

  // 3. Investment ROI Section: exact columns
  // project_name, capital_in, capital_out, profit, roi_percent, start_date, end_date, status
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
        csvCell(roi.status)
      ].join(','));
    }
  }

  const csvContent = lines.join('\r\n') + '\r\n';
  return Buffer.concat([Buffer.from('\uFEFF', 'utf8'), Buffer.from(csvContent, 'utf8')]);
}

/**
 * Pure-Node Standards-Compliant Multi-Page PDF 1.4 Writer
 * Renders Page 1 Summary + Member Breakdown, then Table Pages (Weekly Ledger & Investment ROI),
 * with optional diagonal ARCHIVED watermark on every page.
 */
function generateStatementPdfBuffer(data) {
  const PAGE_W = 595.28;
  const PAGE_H = 841.89;
  const LEFT = 36;
  const RIGHT = PAGE_W - 36;
  const CONTENT_W = RIGHT - LEFT;

  const pages = [];
  let ops = [];
  let y = PAGE_H - 42;

  const drawWatermark = () => {
    if (!data.isArchived) return;
    // Diagonal centered watermark "ARCHIVED"
    ops.push('q');
    ops.push('0.91 0.91 0.91 rg');
    ops.push('0.7071 0.7071 -0.7071 0.7071 170 310 cm');
    ops.push('BT /F2 64 Tf 0 0 Td (ARCHIVED) Tj ET');
    ops.push('Q');
  };

  const addRect = (x, rectY, w, h, fillRgb, strokeRgb = null) => {
    ops.push('q');
    if (fillRgb) ops.push(`${fillRgb[0]} ${fillRgb[1]} ${fillRgb[2]} rg`);
    if (strokeRgb) ops.push(`${strokeRgb[0]} ${strokeRgb[1]} ${strokeRgb[2]} RG 0.6 w`);
    ops.push(`${x.toFixed(2)} ${rectY.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re ${fillRgb && strokeRgb ? 'B' : (fillRgb ? 'f' : 'S')}`);
    ops.push('Q');
  };

  const addLine = (x1, y1, x2, y2, rgb = [0.85, 0.88, 0.92], width = 0.6) => {
    ops.push(`q ${rgb[0]} ${rgb[1]} ${rgb[2]} RG ${width} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S Q`);
  };

  const addText = (text, x, textY, { font = 'F1', size = 9, rgb = [0.08, 0.11, 0.18], maxChars = 0 } = {}) => {
    let val = toAsciiPdfSafe(text);
    if (maxChars > 0 && val.length > maxChars) {
      val = val.slice(0, Math.max(1, maxChars - 3)) + '...';
    }
    ops.push(`q ${rgb[0]} ${rgb[1]} ${rgb[2]} rg BT /${font} ${size} Tf ${x.toFixed(2)} ${textY.toFixed(2)} Td ${pdfStr(val)} Tj ET Q`);
  };

  const startNewPage = (subTitle = null) => {
    if (ops.length > 0) {
      pages.push(ops.join('\n'));
    }
    ops = [];
    drawWatermark();
    y = PAGE_H - 40;
    addRect(LEFT, y - 28, CONTENT_W, 30, [0.043, 0.478, 0.212]);
    addText('F.R.I.E.N.D.S FINANCIAL STATEMENT', LEFT + 10, y - 13, { font: 'F2', size: 11, rgb: [1, 1, 1] });
    addText(data.isArchived ? 'ARCHIVED (READ-ONLY)' : data.scopeTitle, RIGHT - 175, y - 13, { font: 'F1', size: 8, rgb: [0.9, 1, 0.9], maxChars: 34 });
    if (subTitle) {
      addText(subTitle, LEFT + 10, y - 24, { font: 'F1', size: 8, rgb: [0.85, 0.98, 0.88] });
    }
    y -= 50;
  };

  const ensureSpace = (neededHeight, onNewPage) => {
    if (y - neededHeight < 56) {
      startNewPage(data.scopeTitle);
      if (onNewPage) onNewPage();
      return true;
    }
    return false;
  };

  // ==================== PAGE 1: SUMMARY PAGE ====================
  ops = [];
  drawWatermark();
  y = PAGE_H - 38;

  // Emerald Brand Banner
  addRect(LEFT, y - 54, CONTENT_W, 56, [0.043, 0.478, 0.212]);
  addText('F.R.I.E.N.D.S SAVING & INVESTMENT CLUB', LEFT + 12, y - 18, { font: 'F2', size: 14, rgb: [1, 1, 1] });
  addText(`Statement Scope: ${data.scopeTitle}`, LEFT + 12, y - 34, { font: 'F1', size: 9.5, rgb: [0.9, 0.98, 0.92], maxChars: 78 });
  addText(`Generated: ${data.generatedAt} (EAT)`, RIGHT - 140, y - 18, { font: 'F1', size: 8.5, rgb: [0.9, 0.98, 0.92] });
  if (data.isArchived) {
    addText('STATUS: ARCHIVED / READ-ONLY', RIGHT - 150, y - 34, { font: 'F2', size: 8.5, rgb: [1, 0.92, 0.55] });
  }
  y -= 68;

  // Club Age & Start Date Strip
  addRect(LEFT, y - 28, CONTENT_W, 28, [0.96, 0.98, 0.97], [0.82, 0.91, 0.85]);
  addText(`Friends Start Date: ${data.clubStartDate}`, LEFT + 10, y - 12, { font: 'F2', size: 9, rgb: [0.05, 0.35, 0.16] });
  addText(`Age: ${data.clubAge.text}`, LEFT + 190, y - 12, { font: 'F1', size: 9, rgb: [0.1, 0.2, 0.15] });
  addText(`Range: ${data.bounds.label}`, LEFT + 10, y - 23, { font: 'F1', size: 8, rgb: [0.35, 0.42, 0.48], maxChars: 95 });
  y -= 40;

  if (!data.hasActivity) {
    addRect(LEFT, y - 22, CONTENT_W, 22, [1, 0.97, 0.92], [0.95, 0.78, 0.45]);
    addText('Notice: No activity in this period (zeros shown below for this timeframe).', LEFT + 10, y - 14, { font: 'F2', size: 9, rgb: [0.65, 0.35, 0.05] });
    y -= 32;
  }

  // Executive Financial Summary KPIs (2x4 Grid)
  addText('FINANCIAL OVERVIEW SUMMARY', LEFT, y, { font: 'F2', size: 10.5, rgb: [0.06, 0.1, 0.16] });
  y -= 10;

  const kpis = [
    { label: 'TOTAL COLLECTED (PERIOD)', val: formatEtb(data.summary.total_collected), sub: `Club Lifetime: ${formatEtb(data.summary.club_total_collected)}` },
    { label: 'AVAILABLE CAPITAL', val: formatEtb(data.summary.available_capital), sub: 'Cash & Bank ready to deploy' },
    { label: 'INVESTED CAPITAL', val: formatEtb(data.summary.invested_total), sub: `Projects included: ${data.summary.investments_count}` },
    { label: 'REALIZED PROFIT', val: formatEtb(data.summary.realized_profit), sub: 'Net profit returned' },
    { label: 'MONEY AT WORK', val: formatEtb(data.summary.money_at_work), sub: `${data.summary.active_investments_count} active project(s)` },
    { label: 'MISSED / OUTSTANDING', val: formatEtb(data.summary.missed_outstanding), sub: data.summary.missed_outstanding > 0 ? 'Carried forward' : 'Up to date' }
  ];

  const colW = (CONTENT_W - 10) / 2;
  for (let i = 0; i < kpis.length; i += 2) {
    const rowY = y - 40;
    for (let c = 0; c < 2; c++) {
      const k = kpis[i + c];
      if (!k) continue;
      const kx = LEFT + c * (colW + 10);
      addRect(kx, rowY, colW, 38, [0.98, 0.99, 1], [0.88, 0.91, 0.95]);
      addText(k.label, kx + 8, rowY + 26, { font: 'F2', size: 7.2, rgb: [0.38, 0.45, 0.54] });
      addText(k.val, kx + 8, rowY + 13, { font: 'F2', size: 10.5, rgb: k.label.includes('MISSED') && data.summary.missed_outstanding > 0 ? [0.82, 0.14, 0.14] : [0.05, 0.45, 0.2] });
      addText(k.sub, kx + 8, rowY + 4, { font: 'F1', size: 7, rgb: [0.45, 0.5, 0.58], maxChars: 42 });
    }
    y -= 44;
  }

  y -= 8;

  // Active & Completed Investments Summary Lines
  addText('INVESTMENTS SNAPSHOT', LEFT, y, { font: 'F2', size: 10, rgb: [0.06, 0.1, 0.16] });
  y -= 12;
  if (data.roiRows.length === 0) {
    addText('No investments active or completed in this period.', LEFT + 4, y, { font: 'F3', size: 8.5, rgb: [0.45, 0.5, 0.58] });
    y -= 16;
  } else {
    for (const inv of data.roiRows.slice(0, 6)) {
      addText(`* ${inv.project_name} [${inv.status}] - Capital In: ${formatEtb(inv.capital_in)} | Profit: ${formatEtb(inv.profit)} (${inv.roi_percent}%)`, LEFT + 4, y, { font: 'F1', size: 8.3, rgb: [0.15, 0.22, 0.3], maxChars: 98 });
      y -= 13;
    }
  }

  y -= 10;

  // Member Breakdown Table
  addText('MEMBER BREAKDOWN', LEFT, y, { font: 'F2', size: 10.5, rgb: [0.06, 0.1, 0.16] });
  y -= 20;
  addRect(LEFT, y - 4, CONTENT_W, 18, [0.06, 0.1, 0.16]);
  addText('Member Name', LEFT + 8, y + 2, { font: 'F2', size: 8, rgb: [1, 1, 1] });
  addText('Paid', LEFT + 220, y + 2, { font: 'F2', size: 8, rgb: [1, 1, 1] });
  addText('Missed / Owed', LEFT + 320, y + 2, { font: 'F2', size: 8, rgb: [1, 1, 1] });
  addText('Share %', LEFT + 415, y + 2, { font: 'F2', size: 8, rgb: [1, 1, 1] });
  addText('Status', LEFT + 470, y + 2, { font: 'F2', size: 8, rgb: [1, 1, 1] });
  y -= 18;

  data.memberBreakdown.forEach((m, idx) => {
    ensureSpace(20);
    if (idx % 2 === 1) addRect(LEFT, y - 4, CONTENT_W, 17, [0.97, 0.98, 0.99]);
    addLine(LEFT, y - 4, RIGHT, y - 4);
    addText(m.member_name, LEFT + 8, y + 1, { font: 'F2', size: 8.2, maxChars: 34 });
    addText(formatEtb(m.paid), LEFT + 220, y + 1, { font: 'F1', size: 8.2, rgb: [0.05, 0.5, 0.2] });
    addText(formatEtb(m.missed), LEFT + 320, y + 1, { font: 'F1', size: 8.2, rgb: m.missed > 0 ? [0.82, 0.14, 0.14] : [0.3, 0.35, 0.42] });
    addText(`${m.percent}%`, LEFT + 415, y + 1, { font: 'F1', size: 8.2 });
    addText(m.status, LEFT + 470, y + 1, { font: 'F2', size: 7.8, rgb: m.missed > 0 ? [0.82, 0.14, 0.14] : [0.05, 0.5, 0.2] });
    y -= 17;
  });

  // ==================== PAGE 2+: WEEKLY LEDGER & INVESTMENT ROI ====================
  const drawLedgerHeader = () => {
    addText('WEEKLY CONTRIBUTION LEDGER', LEFT, y, { font: 'F2', size: 10.5, rgb: [0.06, 0.1, 0.16] });
    y -= 20;
    addRect(LEFT, y - 4, CONTENT_W, 18, [0.06, 0.1, 0.16]);
    addText('Wk #', LEFT + 6, y + 2, { font: 'F2', size: 7.8, rgb: [1, 1, 1] });
    addText('Date', LEFT + 42, y + 2, { font: 'F2', size: 7.8, rgb: [1, 1, 1] });
    addText('Member', LEFT + 114, y + 2, { font: 'F2', size: 7.8, rgb: [1, 1, 1] });
    addText('Expected', LEFT + 245, y + 2, { font: 'F2', size: 7.8, rgb: [1, 1, 1] });
    addText('Paid', LEFT + 325, y + 2, { font: 'F2', size: 7.8, rgb: [1, 1, 1] });
    addText('Status', LEFT + 405, y + 2, { font: 'F2', size: 7.8, rgb: [1, 1, 1] });
    addText('Owed/Adv', LEFT + 462, y + 2, { font: 'F2', size: 7.8, rgb: [1, 1, 1] });
    y -= 18;
  };

  startNewPage(`Weekly Ledger & ROI - ${data.bounds.label}`);
  drawLedgerHeader();

  if (data.ledgerRows.length === 0) {
    addRect(LEFT, y - 6, CONTENT_W, 20, [0.99, 0.97, 0.93]);
    addText('No activity in this period (ETB 0.00 expected / paid).', LEFT + 10, y + 1, { font: 'F3', size: 8.5, rgb: [0.55, 0.35, 0.1] });
    y -= 24;
  } else {
    data.ledgerRows.forEach((r, idx) => {
      ensureSpace(19, drawLedgerHeader);
      if (idx % 2 === 1) addRect(LEFT, y - 4, CONTENT_W, 16, [0.97, 0.98, 0.99]);
      addLine(LEFT, y - 4, RIGHT, y - 4, [0.9, 0.92, 0.95], 0.4);
      const isMissed = r.status === 'MISSED';
      const statusRgb = isMissed ? [0.82, 0.14, 0.14] : (r.status === 'PAID' ? [0.05, 0.5, 0.2] : [0.75, 0.45, 0.05]);
      const extraLabel = r.missed_debt > 0
        ? `-${formatEtb(r.missed_debt)}`
        : (r.advance_balance > 0 ? `+${formatEtb(r.advance_balance)}` : '-');

      addText(String(r.week_no), LEFT + 6, y + 1, { font: 'F1', size: 7.8 });
      addText(r.date, LEFT + 42, y + 1, { font: 'F1', size: 7.8 });
      addText(r.member_name, LEFT + 114, y + 1, { font: 'F1', size: 7.8, maxChars: 22 });
      addText(formatEtb(r.expected), LEFT + 245, y + 1, { font: 'F1', size: 7.8 });
      addText(formatEtb(r.paid), LEFT + 325, y + 1, { font: 'F1', size: 7.8, rgb: [0.05, 0.48, 0.2] });
      addText(r.status, LEFT + 405, y + 1, { font: 'F2', size: 7.5, rgb: statusRgb });
      addText(extraLabel, LEFT + 462, y + 1, { font: 'F1', size: 7.4, rgb: r.missed_debt > 0 ? [0.82, 0.14, 0.14] : (r.advance_balance > 0 ? [0.05, 0.5, 0.2] : [0.45, 0.5, 0.58]) });
      y -= 16;
    });
  }

  y -= 16;

  // Investment ROI Table
  const drawRoiHeader = () => {
    addText('INVESTMENT ROI TABLE', LEFT, y, { font: 'F2', size: 10.5, rgb: [0.06, 0.1, 0.16] });
    y -= 20;
    addRect(LEFT, y - 4, CONTENT_W, 18, [0.06, 0.1, 0.16]);
    addText('Project', LEFT + 6, y + 2, { font: 'F2', size: 7.6, rgb: [1, 1, 1] });
    addText('Capital In', LEFT + 135, y + 2, { font: 'F2', size: 7.6, rgb: [1, 1, 1] });
    addText('Capital Out', LEFT + 205, y + 2, { font: 'F2', size: 7.6, rgb: [1, 1, 1] });
    addText('Profit', LEFT + 275, y + 2, { font: 'F2', size: 7.6, rgb: [1, 1, 1] });
    addText('ROI %', LEFT + 336, y + 2, { font: 'F2', size: 7.6, rgb: [1, 1, 1] });
    addText('Dates', LEFT + 378, y + 2, { font: 'F2', size: 7.6, rgb: [1, 1, 1] });
    addText('Status', LEFT + 472, y + 2, { font: 'F2', size: 7.6, rgb: [1, 1, 1] });
    y -= 18;
  };

  if (!ensureSpace(52, drawRoiHeader)) {
    drawRoiHeader();
  }

  if (data.roiRows.length === 0) {
    addRect(LEFT, y - 6, CONTENT_W, 20, [0.97, 0.98, 0.99]);
    addText('No investment activity in this period.', LEFT + 10, y + 1, { font: 'F3', size: 8.5, rgb: [0.45, 0.5, 0.58] });
    y -= 24;
  } else {
    data.roiRows.forEach((roi, idx) => {
      ensureSpace(19, drawRoiHeader);
      if (idx % 2 === 1) addRect(LEFT, y - 4, CONTENT_W, 16, [0.97, 0.98, 0.99]);
      addLine(LEFT, y - 4, RIGHT, y - 4, [0.9, 0.92, 0.95], 0.4);
      const dateSpan = roi.end_date && roi.end_date !== '-' ? `${roi.start_date}..${roi.end_date}` : roi.start_date;
      addText(roi.project_name, LEFT + 6, y + 1, { font: 'F2', size: 7.6, maxChars: 22 });
      addText(formatEtb(roi.capital_in), LEFT + 135, y + 1, { font: 'F1', size: 7.5 });
      addText(formatEtb(roi.capital_out), LEFT + 205, y + 1, { font: 'F1', size: 7.5 });
      addText(formatEtb(roi.profit), LEFT + 275, y + 1, { font: 'F1', size: 7.5, rgb: roi.profit > 0 ? [0.05, 0.5, 0.2] : [0.3, 0.35, 0.42] });
      addText(`${roi.roi_percent}%`, LEFT + 336, y + 1, { font: 'F1', size: 7.5 });
      addText(dateSpan, LEFT + 378, y + 1, { font: 'F1', size: 6.8, maxChars: 24 });
      addText(roi.status, LEFT + 472, y + 1, { font: 'F2', size: 7.2, rgb: roi.status === 'ACTIVE' ? [0.1, 0.35, 0.8] : [0.05, 0.5, 0.2] });
      y -= 16;
    });
  }

  if (ops.length > 0) {
    pages.push(ops.join('\n'));
  }

  // Add page footer to each page
  const totalPages = pages.length;
  const finalizedStreams = pages.map((stream, i) => {
    const footer = `\nq 0.45 0.50 0.58 rg BT /F1 7.5 Tf ${LEFT} 24 Td ${pdfStr(`F.R.I.E.N.D.S Financial Statement | Page ${i + 1} of ${totalPages}${data.isArchived ? ' | ARCHIVED READ-ONLY' : ''}`)} Tj ET Q`;
    return stream + footer;
  });

  // Serialize PDF 1.4 binary with FlateDecode streams
  const objects = [];
  // Obj 1: Catalog, Obj 2: Pages, Obj 3..5: Helvetica / Helvetica-Bold / Helvetica-Oblique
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
  calculateAgeBreakdown,
  getDateRangeBounds,
  buildStatementFilename,
  buildStatementData,
  generateStatementCsvBuffer,
  generateStatementPdfBuffer,
  generateStatementFiles
};
