/**
 * The label staff see for a Drive file in a Passport Name Scan (ADR 0021). Passport files are
 * often named after the document: a passport number, a birth date or even a pasted MRZ line.
 * The raw Drive name is never stored; this label replaces anything that could carry such data
 * before the row is written.
 */

const MASK = "•";
// A token holding the MRZ filler character ("P<INDVERMA<<ASHA") is MRZ-like text.
const MRZ_LIKE = /[^\s<]*<[^\s]*/g;
// 12-03-1990, 1990.03.12, 12/3/90, 12 03 1990
const NUMERIC_DATE = /\d{1,4}[-/._ ]\d{1,2}[-/._ ]\d{1,4}/g;
// 12MAR1990, 12-Mar-90, 3 March 1990
const MONTH_DATE =
  /\d{1,2}[-/._ ]?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[-/._ ]?\d{2,4}/gi;
const LONG_DIGIT_RUN = /\d{4,}/g;
const REPEATED_MASK = /•(?:[\s•]*•)?/g;
const WHITESPACE = /\s+/g;

export function redactedFileLabel(fileName: string, maxLength: number) {
  const redacted = fileName
    .replace(MRZ_LIKE, MASK)
    .replace(NUMERIC_DATE, MASK)
    .replace(MONTH_DATE, MASK)
    .replace(LONG_DIGIT_RUN, MASK)
    .replace(REPEATED_MASK, MASK)
    .replace(WHITESPACE, " ")
    .trim();
  const label = [...redacted].slice(0, maxLength).join("");
  return label || "Untitled file";
}
