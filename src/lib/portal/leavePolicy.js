const LEAVE_POLICY_YEAR_START_MONTH = 3; // April, zero-based month.

const LEAVE_POLICY = {
  Bereavement: {
    maxAtOnce: 5,
  },
  Casual: {
    confirmedAnnualEntitlement: 8,
    lapsesOn: "31 Mar",
    maxAtOnce: 3,
    probationerAnnualEntitlement: 8,
  },
  "Leave Without Pay": {
    unpaid: true,
  },
  Marriage: {
    maxAtOnce: 5,
    probationerAllowed: false,
  },
  Maternity: {
    eligibleAfterDays: 80,
    maxAtOnce: 182,
  },
  Paternity: {
    maxAtOnce: 10,
    probationerMaxAtOnce: 5,
  },
  Privilege: {
    accrualPerMonth: 1.75,
    carryForwardMax: 10,
    confirmedAnnualEntitlement: 21,
    encashableAbove: 10,
    probationerAllowed: false,
  },
  Sick: {
    confirmedAnnualEntitlement: 10,
    lapsesOn: "31 Mar",
    probationerAnnualEntitlement: 10,
  },
};

function inclusiveLeaveDays(startDate, endDate) {
  const start = Date.parse(`${startDate}T12:00:00`);
  const end = Date.parse(`${endDate}T12:00:00`);
  if (!(Number.isFinite(start) && Number.isFinite(end)) || end < start) {
    return 0;
  }
  return Math.floor((end - start) / 86_400_000) + 1;
}

export function fiscalYearForDate(value) {
  const date = new Date(`${value}T12:00:00`);
  const year = date.getFullYear();
  return date.getMonth() >= LEAVE_POLICY_YEAR_START_MONTH
    ? `${year}-${year + 1}`
    : `${year - 1}-${year}`;
}

function monthsElapsedInPolicyYear(value) {
  const date = new Date(`${value}T12:00:00`);
  const startYear =
    date.getMonth() >= LEAVE_POLICY_YEAR_START_MONTH ? date.getFullYear() : date.getFullYear() - 1;
  return (
    (date.getFullYear() - startYear) * 12 + date.getMonth() - LEAVE_POLICY_YEAR_START_MONTH + 1
  );
}

function defaultLeaveEntitlement(leaveType, employmentStatus = "Confirmed", startDate = "") {
  const isProbationer = employmentStatus === "Probationer";
  if (leaveType === "Leave Without Pay") {
    return Number.POSITIVE_INFINITY;
  }
  if (leaveType === "Privilege") {
    if (isProbationer) {
      return 0;
    }
    return Math.min(21, Math.max(0, monthsElapsedInPolicyYear(startDate)) * 1.75);
  }
  if (leaveType === "Casual") {
    return 8;
  }
  if (leaveType === "Sick") {
    return 10;
  }
  if (leaveType === "Maternity") {
    return 182;
  }
  if (leaveType === "Paternity") {
    return isProbationer ? 5 : 10;
  }
  if (leaveType === "Bereavement") {
    return 5;
  }
  if (leaveType === "Marriage") {
    return isProbationer ? 0 : 5;
  }
  return 0;
}

const yearBalance = (balances, { employmentStatus, leaveType, startDate }) =>
  Number(balances[leaveType] ?? defaultLeaveEntitlement(leaveType, employmentStatus, startDate));

/**
 * For the form of an approved leave: what was approved, once its dates are changed.
 * @param {{ endDate?: string, leaveType?: string, startDate?: string, status?: string }} leave
 */
export function approvedLeave({ endDate, leaveType, startDate, status }) {
  return status === "Approved"
    ? { _approvedLeave: { endDate, leaveType: leaveType || "Casual", startDate } }
    : {};
}

/**
 * The days this same request already took when it was approved. A change gives them back first, as
 * the server does, when it stays with the same kind of leave in the same leave year.
 */
function daysAlreadyTaken(approved, { leaveType, startDate }) {
  return approved &&
    approved.leaveType === leaveType &&
    fiscalYearForDate(approved.startDate) === fiscalYearForDate(startDate)
    ? inclusiveLeaveDays(approved.startDate, approved.endDate)
    : 0;
}

export function calculateLeaveRequestImpact({
  approved,
  leaveType,
  startDate,
  endDate,
  employmentStatus = "Confirmed",
  joiningDate = "",
  balances = {},
}) {
  const days = inclusiveLeaveDays(startDate, endDate);
  if (days <= 0) {
    return { allowed: false, balanceAfter: 0, days: 0, reason: "Choose a valid date range." };
  }

  const policy = LEAVE_POLICY[leaveType];
  if (!policy) {
    return { allowed: false, balanceAfter: 0, days, reason: "Unsupported leave type." };
  }

  if (policy.unpaid) {
    return { allowed: true, balanceAfter: 0, days, reason: "" };
  }

  const taken = daysAlreadyTaken(approved, { leaveType, startDate });
  const available = yearBalance(balances, { employmentStatus, leaveType, startDate }) + taken;
  if (days <= taken) {
    // Approved already: fewer of the same days are not asked for again.
    return { allowed: true, balanceAfter: available - days, days, reason: "" };
  }

  const isProbationer = employmentStatus === "Probationer";
  if (isProbationer && policy.probationerAllowed === false) {
    return {
      allowed: false,
      balanceAfter: Number(balances[leaveType] ?? 0),
      days,
      reason: `${leaveType} leave is not accrued during probation.`,
    };
  }

  if (leaveType === "Maternity" && joiningDate) {
    const joined = Date.parse(`${joiningDate}T12:00:00`);
    const start = Date.parse(`${startDate}T12:00:00`);
    const serviceDays = Number.isFinite(joined) ? Math.floor((start - joined) / 86_400_000) : 0;
    if (serviceDays < policy.eligibleAfterDays) {
      return {
        allowed: false,
        balanceAfter: Number(balances[leaveType] ?? 0),
        days,
        reason: "Maternity leave requires at least 80 days of service.",
      };
    }
  }

  const maxAtOnce = isProbationer
    ? policy.probationerMaxAtOnce || policy.maxAtOnce
    : policy.maxAtOnce;
  if (maxAtOnce && days > maxAtOnce) {
    return {
      allowed: false,
      balanceAfter: Number(balances[leaveType] ?? 0),
      days,
      reason: `${leaveType} leave is limited to ${maxAtOnce} days at once.`,
    };
  }

  if (available < days) {
    return {
      allowed: false,
      balanceAfter: available,
      days,
      reason: `Insufficient ${leaveType} leave balance.`,
    };
  }

  return {
    allowed: true,
    balanceAfter: available - days,
    days,
    reason: "",
  };
}
