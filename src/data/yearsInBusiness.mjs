// Citius Holidays Private Limited was incorporated on 9 November 2016 (CIN U74999WB2016PTC218250),
// but the site counts the team's years planning trips, which the owner puts at 15 at the
// 9 November 2026 anniversary (asked for in December 2026). That count starts in 2011.
const COUNTED_FROM = { day: 9, month: 11, year: 2011 };

/** Whole years of trip planning; the count goes up on each 9 November. */
export function yearsInBusiness(today = new Date()) {
  const month = today.getMonth() + 1;
  const beforeAnniversary =
    month < COUNTED_FROM.month ||
    (month === COUNTED_FROM.month && today.getDate() < COUNTED_FROM.day);
  return today.getFullYear() - COUNTED_FROM.year - (beforeAnniversary ? 1 : 0);
}
