/**
 * Expands a date range into individual ISO-date strings using UTC arithmetic.
 * @param {string} startDate  ISO date string (YYYY-MM-DD)
 * @param {string} endDate    ISO date string (YYYY-MM-DD), inclusive
 * @param {"daily"|"weekly"|"monthly"} frequency
 * @returns {string[]}
 */
export function expandDates(startDate, endDate, frequency) {
  if (frequency === "monthly") return expandMonthly(startDate, endDate);
  const step = frequency === "daily" ? 1 : frequency === "weekly" ? 7 : 0;
  const dates = [];
  let current = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${endDate}T00:00:00Z`);
  while (current <= end) {
    dates.push(current.toISOString().slice(0, 10));
    if (!step) break;
    current = new Date(current.getTime() + step * 86_400_000);
  }
  return dates;
}

/**
 * Monthly: the start's day of the month every month; a day the month does not
 * have becomes its last day (31 Jan → 28 Feb → 31 Mar), so the series never
 * drifts (adding a month to 30 Jan used to give 2 Mar, and the 2nd from then on).
 */
function expandMonthly(startDate, endDate) {
  const [y, m, d] = startDate.split("-").map(Number);
  const dates = [];
  for (let i = 0; ; i++) {
    const last = new Date(Date.UTC(y, m - 1 + i + 1, 0)).getUTCDate();
    const date = new Date(Date.UTC(y, m - 1 + i, Math.min(d, last))).toISOString().slice(0, 10);
    if (date > endDate) return dates;
    dates.push(date);
  }
}
