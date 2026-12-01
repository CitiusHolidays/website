// Citius Holidays Private Limited was incorporated on 9 November 2016 (CIN U74999WB2016PTC218250).
const FOUNDED = { day: 9, month: 11, year: 2016 };

/** Whole years since incorporation; the count goes up on each 9 November. */
export function yearsInBusiness(today = new Date()) {
  const month = today.getMonth() + 1;
  const beforeAnniversary =
    month < FOUNDED.month || (month === FOUNDED.month && today.getDate() < FOUNDED.day);
  return today.getFullYear() - FOUNDED.year - (beforeAnniversary ? 1 : 0);
}
