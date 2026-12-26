/**
 * Reads the printed labels of a passport's data page: "Date of Issue", "Place of Birth" and the
 * rest, in English or in Hindi and English, with the value after the label or on a later line.
 *
 * OCR may keep labels and values on one line, alternate them, or give several labels and then
 * their values. All three are the same here: a run of labels, then a run of values, matched in
 * order. When a run holds more or fewer values than labels, something was lost or misread, and
 * matching them would give one field another's value, so none of that kind is taken.
 */

export interface PrintedPassportFields {
  dateOfBirth: string | null;
  expiryDate: string | null;
  issueDate: string | null;
  /** "IND" for a printed "INDIAN"; other nationalities are words with no code to compare. */
  nationality: string | null;
  number: string | null;
  placeOfBirth: string | null;
  placeOfIssue: string | null;
  sex: string | null;
  /** How often "Surname" is printed: once a passport. */
  surnameLabels: number;
}

const LINE_BREAK = /\r?\n/;
/** Longer lines are not a passport's printed page and are not read. */
const MAX_PRINTED_LINE = 200;
const DEVANAGARI = /[\u0900-\u097F]+/g;
const MRZ_LINE = /<\s?<|[A-Z0-9<]{30}/;

const TEXT_LABELS = [
  "givenNames",
  "nationality",
  "number",
  "placeOfBirth",
  "placeOfIssue",
  "surname",
] as const;
const DATE_LABELS = ["dateOfBirth", "expiryDate", "issueDate"] as const;
type TextLabel = (typeof TEXT_LABELS)[number];
type DateLabel = (typeof DATE_LABELS)[number];
/** `end`: printed text that belongs to none of the fields and closes the run before it. */
type Label = TextLabel | DateLabel | "code" | "end" | "sex";

// One alternative per label, longest first. An old passport's number, date and place of issue
// share one label on the last page, and must not be taken for this passport's.
const LABELS: readonly [Label, string][] = [
  ["end", String.raw`old\s+passport.*|passport\s+no\.?\s+with\b.*`],
  ["end", String.raw`name\s+of\s+(?:the\s+)?(?:father|mother|spouse|legal|holder).*`],
  [
    "end",
    String.raw`republic\s+of\b.*|holder'?s\s+signature.*|signature.*|address\b.*|file\s+no.*`,
  ],
  ["end", String.raw`(?:issuing\s+)?authority\b.*|emigration\b.*`],
  ["number", String.raw`passport\s+(?:no|number)\b\.?`],
  ["givenNames", String.raw`given\s*names?\b(?:\s*\(\s*s\s*\))?`],
  ["surname", String.raw`surname\b`],
  ["nationality", String.raw`nationality\b`],
  ["placeOfBirth", String.raw`place\s+of\s+birth\b`],
  ["placeOfIssue", String.raw`place\s+of\s+issue\b`],
  ["dateOfBirth", String.raw`date\s+of\s+birth\b`],
  ["issueDate", String.raw`date\s+of\s+issue\b`],
  ["expiryDate", String.raw`date\s+of\s+expiry\b`],
  ["code", String.raw`(?:country\s+)?code\b|type\b`],
  ["sex", String.raw`sex\b`],
];
const LABEL = new RegExp(LABELS.map(([, pattern]) => `\\b(${pattern})`).join("|"), "gi");
/** Words of a label OCR broke: the text holding one is not a value. */
const LABEL_WORD =
  /\b(?:surname|given|names?|nationality|sex|date|birth|place|issue|expiry|passport|type|code)\b/i;

const MONTHS = "JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC";
/** Anything shaped like a date, misread characters included, so a bad date still counts as one. */
const DATE_LIKE = new RegExp(
  String.raw`\b[A-Z0-9]{1,2}\s?([/.-])\s?[A-Z0-9]{1,2}\s?\1\s?[A-Z0-9]{2,5}\b|\b[A-Z0-9]{1,2}\s(?:${MONTHS})(?:\s?/\s?(?:${MONTHS}))?\s[A-Z0-9]{2,5}\b`,
  "gi"
);
const NUMERIC_DATE = /^(\d{2})[/.-](\d{2})[/.-](\d{4})$/;
const NAMED_DATE = new RegExp(String.raw`^(\d{2})(${MONTHS})(?:/\2)?(\d{4})$`);
const DIGIT = /\d/;
const SPACES = /\s+/g;
/** Columns on one line: OCR leaves a tab or at least two spaces between them. */
const COLUMN_GAP = /\t|\s{2,}/;
const EDGE_PUNCTUATION = /^[\s:/|.,;-]+|[\s:/|;-]+$/g;
const TWO_LETTERS = /[A-Za-z].*[A-Za-z]/;
const PASSPORT_NUMBER_WORD = /^(?=.*\d)[A-Z0-9]{6,9}$/;
const SEX_WORD = /^[MFX]$/;
/** What a column of text must match to be a value at all. */
const VALUE_PATTERNS = [TWO_LETTERS, SEX_WORD, PASSPORT_NUMBER_WORD];
const NUMBERED_DISTRICT = /\b24 PARGANAS\b/;
/**
 * A printed place is upper-case words with ordinary punctuation. A digit or a lower-case letter
 * is a misreading (0 for O, l for I), and the place is then refused, never corrected.
 */
const PLACE = /^[A-Z][A-Z .,'()&/-]{1,79}$/;

interface Run {
  dates: (string | null)[];
  labels: Label[];
  /** One entry per printed line, split into its columns. */
  texts: string[][];
}

const emptyRun = (): Run => ({ dates: [], labels: [], texts: [] });

function printedDate(raw: string) {
  const text = raw.toUpperCase().replace(SPACES, "");
  const numeric = NUMERIC_DATE.exec(text);
  const named = numeric ? null : NAMED_DATE.exec(text);
  const parts = numeric ?? named;
  if (!parts) {
    return null;
  }
  const [, day, monthText, year] = parts;
  const month = named ? MONTHS.split("|").indexOf(monthText) + 1 : Number(monthText);
  const date = new Date(Date.UTC(Number(year), month - 1, Number(day)));
  // Refuses days that do not exist, such as 31/02.
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === Number(day)
    ? date.toISOString().slice(0, 10)
    : null;
}

/** Adds the text between two labels to a run: its dates, then its columns of words. */
function addValues(run: Run, text: string) {
  const words = text.replace(DATE_LIKE, (date) => {
    if (!DIGIT.test(date)) {
      return date;
    }
    run.dates.push(printedDate(date));
    return "\t";
  });
  const columns = words
    .split(COLUMN_GAP)
    .map((column) => column.replace(EDGE_PUNCTUATION, ""))
    .filter((column) => VALUE_PATTERNS.some((pattern) => pattern.test(column)));
  if (columns.length > 0) {
    run.texts.push(columns);
  }
}

function labelsIn(line: string) {
  return [...line.matchAll(LABEL)].map((match) => ({
    end: match.index + match[0].length,
    // SAFETY: the pattern has one group per LABELS entry, and a match fills exactly one.
    label: LABELS[match.slice(1).findIndex((group) => group !== undefined)][0],
    start: match.index,
  }));
}

/** Builds the runs: a label that comes after values starts a new one. */
class RunReader {
  readonly runs: Run[] = [];
  private run = emptyRun();

  close() {
    if (this.run.labels.length > 0) {
      this.runs.push(this.run);
    }
    this.run = emptyRun();
  }

  /** One printed line without its Hindi. */
  addLine(line: string) {
    const labels = labelsIn(line);
    if (labels.length === 0) {
      addValues(this.run, line);
      return;
    }
    // Before the first label stands its Hindi half, however OCR spelled it: only a date there
    // can be the value of an earlier label.
    for (const date of line.slice(0, labels[0].start).match(DATE_LIKE) ?? []) {
      this.run.dates.push(printedDate(date));
    }
    for (const [position, { end, label }] of labels.entries()) {
      const next = position + 1 < labels.length ? labels[position + 1] : null;
      const after = line.slice(end, next?.start);
      // Text up to a "/" before the next label is that label's Hindi half, not a value.
      this.addLabel(label, next && after.trimEnd().endsWith("/") ? "" : after);
    }
  }

  private addLabel(label: Label, after: string) {
    if (label === "end" || this.run.dates.length > 0 || this.run.texts.length > 0) {
      this.close();
    }
    if (label !== "end") {
      this.run.labels.push(label);
      addValues(this.run, after);
    }
  }
}

/** The page as runs of labels with the values that follow them. */
function labelRuns(text: string): Run[] {
  const reader = new RunReader();
  for (const line of text.split(LINE_BREAK)) {
    if (line.length > MAX_PRINTED_LINE || MRZ_LINE.test(line)) {
      reader.close();
    } else {
      reader.addLine(line.replace(DEVANAGARI, " ").trim());
    }
  }
  reader.close();
  return reader.runs;
}

/** Text columns in label order. A line ending in a comma goes on in the next one. */
function textValues(run: Run) {
  const values: string[] = [];
  const hasSex = run.labels.includes("sex");
  let unfinished = "";
  for (const column of run.texts.flat()) {
    const value = unfinished ? `${unfinished} ${column}` : column;
    unfinished = value.endsWith(",") ? value : "";
    if (!(unfinished || (hasSex && SEX_WORD.test(value)))) {
      values.push(value);
    }
  }
  return unfinished ? [...values, unfinished] : values;
}

function place(value: string | undefined) {
  const text = value?.replace(SPACES, " ") ?? "";
  const valid = PLACE.test(text.replace(NUMBERED_DISTRICT, "PARGANAS")) && TWO_LETTERS.test(text);
  return valid && !LABEL_WORD.test(text) ? text : null;
}

const isTextLabel = (label: Label): label is TextLabel =>
  TEXT_LABELS.some((textLabel) => textLabel === label);
const isDateLabel = (label: Label): label is DateLabel =>
  DATE_LABELS.some((dateLabel) => dateLabel === label);

/** What one run says about each field it labels. */
function runFields(run: Run) {
  const found: [keyof PrintedPassportFields, string][] = [];
  const add = (field: keyof PrintedPassportFields, value: string | null | undefined) => {
    if (value) {
      found.push([field, value]);
    }
  };
  const dateLabels = run.labels.filter(isDateLabel);
  if (dateLabels.length === run.dates.length) {
    for (const [index, label] of dateLabels.entries()) {
      add(label, run.dates[index]);
    }
  }
  const textLabels = run.labels.filter(isTextLabel);
  const texts = textValues(run);
  if (textLabels.length === texts.length) {
    for (const [index, label] of textLabels.entries()) {
      if (label === "placeOfBirth" || label === "placeOfIssue") {
        add(label, place(texts[index]));
      }
    }
  }
  // These three have a shape of their own, so they are found among a run's words by it.
  const words = run.texts.flat().flatMap((column) => column.split(SPACES));
  if (run.labels.includes("sex")) {
    const letters = words.filter((word) => SEX_WORD.test(word));
    add("sex", letters.length === 1 ? letters[0] : null);
  }
  if (run.labels.includes("number")) {
    const numbers = words.filter((word) => PASSPORT_NUMBER_WORD.test(word));
    add("number", numbers.length === 1 ? numbers[0] : null);
  }
  if (run.labels.includes("nationality") && words.includes("INDIAN")) {
    add("nationality", "IND");
  }
  return found;
}

/** Reads the printed fields. A field printed twice with different values is not read at all. */
export function readPrintedPassportFields(text: string): PrintedPassportFields {
  const runs = labelRuns(text);
  const values = new Map<string, Set<string>>();
  for (const [field, value] of runs.flatMap(runFields)) {
    values.set(field, (values.get(field) ?? new Set()).add(value));
  }
  const only = (field: keyof PrintedPassportFields) => {
    const [first = null, ...others] = values.get(field) ?? [];
    return others.length === 0 ? first : null;
  };
  return {
    dateOfBirth: only("dateOfBirth"),
    expiryDate: only("expiryDate"),
    issueDate: only("issueDate"),
    nationality: only("nationality"),
    number: only("number"),
    placeOfBirth: only("placeOfBirth"),
    placeOfIssue: only("placeOfIssue"),
    sex: only("sex"),
    surnameLabels: runs.flatMap((run) => run.labels).filter((label) => label === "surname").length,
  };
}
