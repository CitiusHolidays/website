/**
 * The passport fields other than the name, as the CRM reads, stores and checks them. Dates are
 * YYYY-MM-DD. A field nobody could read is absent, never a placeholder.
 */
export const PASSPORT_DETAIL_FIELDS = [
  "number",
  "nationality",
  "dateOfBirth",
  "sex",
  "placeOfBirth",
  "placeOfIssue",
  "issueDate",
  "expiryDate",
] as const;

export type PassportDetailField = (typeof PASSPORT_DETAIL_FIELDS)[number];

export type PassportFields = Partial<Record<PassportDetailField, string>>;

/**
 * What a scan could not settle, always naming the field. `mismatch`: the page contradicts itself.
 * `unconfirmed`: read from one place, with nothing on the page to prove it. `century`: a birth
 * year that fits two centuries.
 */
export const PASSPORT_DETAIL_WARNINGS = [
  "dateOfBirth_century",
  "dateOfBirth_mismatch",
  "dateOfBirth_unconfirmed",
  "expiryDate_mismatch",
  "expiryDate_unconfirmed",
  "issueDate_mismatch",
  "issueDate_unconfirmed",
  "nationality_mismatch",
  "nationality_unconfirmed",
  "number_mismatch",
  "number_unconfirmed",
  "several_passports",
  "sex_mismatch",
  "sex_unconfirmed",
] as const;

export type PassportDetailWarning = (typeof PASSPORT_DETAIL_WARNINGS)[number];

/** The fields that have a value, in the one fixed order. */
export function passportFieldNames(fields: PassportFields): PassportDetailField[] {
  return PASSPORT_DETAIL_FIELDS.filter((field) => fields[field]);
}
