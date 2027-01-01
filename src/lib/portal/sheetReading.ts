import { isRuntimeString } from "../runtimeValues";
import type { SheetField } from "./sheetFields";
import type { WorkbookCellValue, WorkbookRow, WorkbookRows } from "./workbookAdapter";

/**
 * Finds which tab, which heading row and which columns of a workbook an import reads. It knows no
 * window: a caller shows `SheetReading`, and hands back what staff chose as `SheetChoices`.
 */

/** What staff chose for one tab. It holds for this import only. */
export interface SheetTabChoice {
  /** The field of each column by its position; a column that is not named is left out. */
  columns?: ReadonlyMap<number, string>;
  /** Position of the heading row among the tab's rows, or `NO_HEADINGS`. */
  headingRow?: number;
  read?: boolean;
}
export type DayOrder = "day" | "month";
export interface SheetChoices {
  /** Which number comes first in dates such as 04/05/1981. */
  dayOrder?: DayOrder;
  tabs?: ReadonlyMap<string, SheetTabChoice>;
}

export const NO_HEADINGS = -1;

const LETTERS = 26;

/** The letters Excel shows above a column. */
export function columnLetters(index: number): string {
  const last = String.fromCharCode(65 + (index % LETTERS));
  return index < LETTERS ? last : `${columnLetters(Math.floor(index / LETTERS) - 1)}${last}`;
}

export interface SheetColumn {
  /** Empty when the column is left out. */
  field: string;
  heading: string;
  index: number;
  samples: string[];
}
export interface SheetTab {
  columns: SheetColumn[];
  headingRow: number;
  headingRowChoices: { label: string; value: number }[];
  isRead: boolean;
  name: string;
  /** What staff have to say before this tab can be read. */
  questions: string[];
  /** Rows under the headings. */
  rowCount: number;
  /** Row number of the headings as Excel shows it; 0 when there are none. */
  sourceHeadingRow: number;
  /** A column that looks useful is not used, so the matching step opens by itself. */
  suggestsMatching: boolean;
  /** Why the tab is not read, or what to know about how it is. */
  why: string;
}
/** A cell that was not understood, so the import leaves it out. */
export interface UnreadCell {
  field: string;
  /** The number Excel shows for its row. */
  row: number;
  sheet: string;
  text: string;
}

export interface SheetReading {
  /** Two orders of day and month fit the dates, and nothing in the sheet says which. */
  dayOrderExample: string;
  fields: { id: string; label: string }[];
  notes: string[];
  /** Why nothing can be uploaded; empty when something can. */
  problem: string;
  tabs: SheetTab[];
  /** Only known once the rows were read. */
  unread?: UnreadCell[];
}

/** One tab ready for a row reader. */
export interface TabPlan extends SheetTab {
  /** Rows between the first heading row and the first person. */
  headingHeight: number;
  /** Its headings are the ones of the CRM's own sheets, and are read as they always were. */
  isTemplate: boolean;
  /** One of the tabs that such a workbook was always read from. */
  isUsual: boolean;
  /** The number Excel shows for a row, from its position among `rows`. */
  rowNumberOf: (position: number) => number;
  rows: WorkbookRow[];
}

export interface SheetRules {
  /** Headings of dates, as keys, that any document can have; see `doubtfulDates`. */
  anyDocumentDates?: ReadonlySet<string>;
  /** Headings that can mean several fields. Staff decide, unless `decide` can tell from the cells. */
  decide?: (heading: string, cells: WorkbookCellValue[]) => string;
  fields: readonly SheetField[];
  hasTemplateHeadings: (row: WorkbookRow) => boolean;
  /** Unmatched headings that probably belong to a field, with that field. */
  likely: readonly (readonly [RegExp, string])[];
  /** Fields that decide whether a tab is the kind of list that is asked for. */
  mainFields: ReadonlySet<string>;
  /** What is missing before the rows can be read, as a sentence for staff; empty when nothing is. */
  missing: (fields: ReadonlySet<string>, unclear: readonly string[]) => string;
  /** A heading that speaks of another document than the passport. */
  otherDocument?: RegExp;
  /** Fields after which such a date is the passport's. */
  passportColumns?: ReadonlySet<string>;
  preferredTabs: readonly string[];
  /** Whether tabs of this kind belong together, so that all of them are read. */
  readsTogether: (plan: TabPlan) => boolean;
  /** The field of the one unclear column of a tab, when its cells settle what it holds. */
  settle?: (cells: WorkbookCellValue[], fields: ReadonlySet<string>) => string;
  /** Headings, as keys, that are never matched without asking. */
  unclear: ReadonlySet<string>;
}

const HEADING_ROWS_SEARCHED = 40;
const HEADING_ROWS_OFFERED = 12;
const SAMPLE_ROWS = 3;
const IN_BRACKETS = /\([^)]*\)|\[[^\]]*\]/g;
/** What brackets may say without changing whose value it is, or which. */
const PLAIN_BRACKETS =
  /^(d+m+y+|m+d+y+|y+m+d+|asper\w*|asin\w*|asmentioned\w*|mandatory|compulsory|required|optional|ifany|ifavailable|ifapplicable|if\w*applicable|years?|yrs|inyears|yn|yesno|yesorno|mf|malefemale|\d*digits?|withcountrycode|withisdcode|withoutcountrycode|inr|rs|(in)?(capitals?|block|blockletters|capitalletters|full)|incapitalletters|vegnonveg|vegornonveg|vegnonvegjain|(first|last|middle|given|family)name|surname|forename|dob|doi|doe|mobile|phone|whatsapp|primary|self|traveller|traveler|passenger|guest|pax)$/;
const LEADING_NUMBER = /^\s*\d+\s*[.)]\s*/;
const AS_PER_ID =
  /(as)?(per|in|on|mentionedin|appearsin|appearingin)(the)?(your)?(passport|pp|ppt|govtidproof|govtid|governmentid|idproof|aadhaar|aadhar|aadharcard|aadhaarcard|pancard)$/;
const DATE_PATTERN_WORD = /(ddmmyyyy|ddmmyy|ddmmmyyyy|ddmmmyy|mmddyyyy|mmddyy|yyyymmdd)$/;
const REQUIRED_WORD = /(mandatory|compulsory|required)$/;
/** Words in front of a heading that only say it is about the person. */
const PERSON_WORD =
  /^(passengers?|travellers?|travelers?|guests?|pax|participants?|delegates?|attendees?|members?|persons?|visitors?|tourists?|applicants?|candidates?)(?=.)/;
/** Group headings over several columns that say nothing against the heading below them. */
const PLAIN_GROUP =
  /^(passengers?|travellers?|travelers?|guests?|pax|participants?|personal|persons?|names?|full|basic|general|contact|travel|trip|other|details?|info|information|particulars?|list|and|of|the)*$/;
/** Headings that mean nothing without the group heading above them. */
const NEEDS_GROUP = new Set(["name", "no", "number", "date", "contact", "code", "type", "status"]);

export function cellText(value: WorkbookCellValue): string {
  const text = value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? "");
  return text.replace(/\s+/g, " ").trim();
}

export const headingKey = (value: WorkbookCellValue): string =>
  cellText(value)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");

const hasText = (row: WorkbookRow) => row.some((cell) => cellText(cell) !== "");

/** Tabs of people who are not going. They are never read unless staff say so. */
const NOT_GOING_TAB =
  /drop\W*(ped|ping)?\W*outs?|\bdropped|cancel|\bnot\W+(travel|going|coming|confirm|willing|interested)|\bunable\b|no\W?show|withdr|declin|regret|refus|\bremoved|\bdeleted|backed\W*out|wait\W*(ing)?\W*list/i;

/** "Final excl dropouts" and "After cancellation" are who is left; "Cancelled visas" is about visas. */
const STILL_GOING_TAB =
  /\b(excl\w*|without|w\/o|minus|less|except|after|post)\b.*(drop|cancel|not|no\W?show|withdr)|\b(visas?|passports?|tickets?)\b/i;
const isNotGoingTab = (name: string) => NOT_GOING_TAB.test(name) && !STILL_GOING_TAB.test(name);

/** The keys a heading is looked up by: as it stands first, then without the words around it. */
function lookupKeys(heading: string): string[] {
  const whole = headingKey(heading);
  const short = headingKey(heading.replace(LEADING_NUMBER, "").replace(IN_BRACKETS, " "));
  const bare = short.replace(REQUIRED_WORD, "").replace(DATE_PATTERN_WORD, "");
  const asOnId = whole.replace(REQUIRED_WORD, "").replace(AS_PER_ID, "");
  // "Name (as per passport)" can only be the person, so it goes before the bare "name".
  const isPersonsName = asOnId === "name" && asOnId !== whole;
  const keys = isPersonsName ? ["fullname"] : [whole, short, bare, asOnId];
  for (const key of keys.slice()) {
    const ofPerson = key.replace(PERSON_WORD, "");
    keys.push(ofPerson === "name" && ofPerson !== key ? "fullname" : ofPerson);
  }
  return [...new Set(keys.filter(Boolean))];
}

/** Whether two long words differ by one typing slip: a letter too many, too few, wrong or swapped. */
function isOneSlipApart(left: string, right: string) {
  if (Math.abs(left.length - right.length) > 1) {
    return false;
  }
  let start = 0;
  while (start < left.length && left[start] === right[start]) {
    start += 1;
  }
  const [a, b] = [left.slice(start), right.slice(start)];
  return (
    a.slice(1) === b.slice(1) ||
    a.slice(1) === b ||
    a === b.slice(1) ||
    (a[0] === b[1] && a[1] === b[0] && a.slice(2) === b.slice(2))
  );
}
const SHORTEST_MISSPELT = 8;
const HAS_DIGIT = /\d/;

interface FieldIndex {
  byKey: Map<string, string>;
  rules: SheetRules;
}

function fieldIndexOf(rules: SheetRules): FieldIndex {
  const byKey = new Map<string, string>();
  for (const { also = [], headings, id, isTemplateOnly } of rules.fields) {
    for (const key of isTemplateOnly ? [] : [...headings.map(headingKey), ...also]) {
      if (!(byKey.has(key) || rules.unclear.has(key))) {
        byKey.set(key, id);
      }
    }
  }
  return { byKey, rules };
}

const UNCLEAR = "?";

/** "Email (Manager)" is somebody else's email, and "Passport No (Old)" is not the one to save. */
function bracketsChangeIt(heading: string) {
  const brackets = heading.match(IN_BRACKETS) ?? [];
  return brackets.some((text) => {
    const key = headingKey(text);
    return key !== "" && !PLAIN_BRACKETS.test(key);
  });
}

/** The field of a heading, `UNCLEAR`, or nothing. */
function fieldOfHeading(index: FieldIndex, heading: string): string {
  const whole = index.byKey.get(headingKey(heading));
  if (!whole && bracketsChangeIt(heading)) {
    return "";
  }
  return fieldOfWords(index, heading);
}

function fieldOfWords(index: FieldIndex, heading: string): string {
  const keys = lookupKeys(heading);
  for (const key of keys) {
    const field = index.rules.unclear.has(key) ? UNCLEAR : index.byKey.get(key);
    if (field) {
      return field;
    }
  }
  // "Visa Status / Valid Visa" says one thing twice.
  const parts = heading.split("/");
  const [first = "", ...others] =
    parts.length > 1 ? parts.map((part) => fieldOfWords(index, part)) : [];
  if (first && others.every((field) => field === first)) {
    return first;
  }
  return misspeltField(index, keys);
}

/** The one field whose heading is a single slip away from this one. */
function misspeltField({ byKey }: FieldIndex, keys: string[]) {
  const long = keys.filter((key) => key.length >= SHORTEST_MISSPELT && !HAS_DIGIT.test(key));
  const fields = new Set<string>();
  for (const [known, field] of long.length > 0 ? byKey : []) {
    if (
      known.length >= SHORTEST_MISSPELT &&
      !HAS_DIGIT.test(known) &&
      long.some((key) => isOneSlipApart(key, known))
    ) {
      fields.add(field);
    }
  }
  return fields.size === 1 ? [...fields][0] : "";
}

/** What each column is headed when two rows hold the headings, the upper one of groups. */
function twoRowHeadings(index: FieldIndex, upper: WorkbookRow, lower: WorkbookRow): string[] {
  let group = "";
  return Array.from({ length: Math.max(upper.length, lower.length) }, (_, column) => {
    const above = cellText(upper[column]);
    const below = cellText(lower[column]);
    // Only the first cell of a group that is not merged holds its text.
    group = above || (below ? group : "");
    if (!below || headingKey(below) === headingKey(group)) {
      return above || below;
    }
    const standsAlone = PLAIN_GROUP.test(headingKey(group)) && !NEEDS_GROUP.has(headingKey(below));
    return standsAlone && fieldOfHeading(index, below) ? below : `${group} ${below}`.trim();
  });
}

interface HeadingFind {
  headings: string[];
  height: number;
  row: number;
  score: number;
}

/** A row with a name in it counts more than any number of other headings. */
const MAIN_SCORE = 100;

function scoreOf(index: FieldIndex, headings: string[]) {
  const found = new Set(headings.map((heading) => fieldOfHeading(index, heading)).filter(Boolean));
  const isMain = [...found].some((field) => field === UNCLEAR || index.rules.mainFields.has(field));
  return found.size + (isMain ? MAIN_SCORE : 0);
}

/** Cells merged over several headings, which the workbook reader repeats in each column. */
const hasMergedGroups = (row: WorkbookRow) =>
  distinctTexts(row) >= 2 &&
  row.some((cell, column) => cellText(cell) && cellText(cell) === cellText(row[column + 1]));

/** The row, or pair of rows, that holds the most headings an import knows. The first one wins a tie. */
function findHeadings(index: FieldIndex, rows: WorkbookRow[]): HeadingFind | null {
  let best: HeadingFind | null = null;
  const singleScore = (cells: WorkbookRow = []) => scoreOf(index, cells.map(cellText));
  let row = 0;
  while (row < Math.min(rows.length, HEADING_ROWS_SEARCHED)) {
    const headings = rows[row].map(cellText);
    const single = singleScore(rows[row]);
    let find: HeadingFind = { headings, height: 1, row, score: single };
    if (rows[row + 1]) {
      const pair = twoRowHeadings(index, rows[row], rows[row + 1]);
      const score = scoreOf(index, pair);
      // Under a merged "Emergency Contact", a "Phone" is not the person's, though it scores more.
      const isGrouped = hasMergedGroups(rows[row]) && score > MAIN_SCORE;
      if (score > single && (isGrouped || score > singleScore(rows[row + 1]))) {
        find = { headings: pair, height: 2, row, score };
      }
    }
    if (find.score > (best?.score ?? 0)) {
      best = find;
    }
    // The lower heading row is part of its pair.
    row += best === find ? find.height : 1;
  }
  return best;
}

/** The first row with several texts in it, for a tab whose headings are all unknown. */
function likelyHeadingRow(rows: WorkbookRow[]) {
  const widest = Math.max(0, ...rows.slice(0, HEADING_ROWS_SEARCHED).map(distinctTexts));
  const found = rows
    .slice(0, HEADING_ROWS_SEARCHED)
    .findIndex((row) => distinctTexts(row) >= Math.max(1, widest / 2));
  return Math.max(found, 0);
}

/** A title merged over the whole width is one text, not a row of headings. */
const distinctTexts = (row: WorkbookRow) => new Set(row.map(cellText).filter(Boolean)).size;

const columnCells = (rows: WorkbookRow[], column: number) => rows.map((row) => row[column]);

function samplesOf(cells: WorkbookCellValue[]) {
  const texts = new Set<string>();
  for (const cell of cells) {
    const text = cellText(cell);
    if (text) {
      texts.add(text);
    }
    if (texts.size === SAMPLE_ROWS) {
      break;
    }
  }
  return [...texts];
}

function headingRowChoices(rows: WorkbookRow[], rowNumber: (index: number) => number) {
  const choices = rows.slice(0, HEADING_ROWS_OFFERED).map((row, value) => {
    const texts = [...new Set(row.map(cellText).filter(Boolean))].join(", ");
    return {
      label: `Row ${rowNumber(value)}: ${texts.length > 60 ? `${texts.slice(0, 60)}…` : texts}`,
      value,
    };
  });
  return [...choices, { label: "There are no headings", value: NO_HEADINGS }];
}

/** The fields a tab with the CRM's own headings has, found the way its row reader looks them up. */
function templateColumns(index: FieldIndex, headings: string[]): string[] {
  const fields = headings.map(() => "");
  const keys = headings.map(headingKey);
  const claimed = new Set<string>();
  for (const { headings: known, id } of index.rules.fields) {
    const column = known
      .map((heading) => keys.indexOf(headingKey(heading)))
      .find((position) => position >= 0);
    if (column !== undefined) {
      claimed.add(id);
      fields[column] ||= id;
    }
  }
  for (const { after, id } of index.rules.fields) {
    const column = after ? fields.indexOf(after) + 1 : 0;
    if (column > 0 && column < fields.length && !fields[column]) {
      fields[column] = id;
      claimed.add(id);
    }
  }
  // A heading the templates do not have fills a field they left empty. The names stay as they were.
  const extra = headings.map((heading, column) =>
    fields[column] ? "" : fieldOfHeading(index, heading)
  );
  const all = fields.map((field, column) => field || extra[column]);
  for (const column of doubtfulDates(index, headings, all)) {
    extra[column] = "";
  }
  extra.forEach((field, column) => {
    const isOnly = extra.indexOf(field) === extra.lastIndexOf(field);
    if (
      field &&
      field !== UNCLEAR &&
      isOnly &&
      !claimed.has(field) &&
      !index.rules.mainFields.has(field)
    ) {
      fields[column] = field;
    }
  });
  return fields;
}

/**
 * "Issue Date" and "Expiry Date" say nothing of which document they mean. Next to the passport number
 * they are the passport's. In a sheet that speaks of a visa or another document they can be its own.
 */
function doubtfulDates({ rules }: FieldIndex, headings: string[], fields: string[]) {
  const { anyDocumentDates, otherDocument, passportColumns } = rules;
  if (!(anyDocumentDates && otherDocument && headings.some((text) => otherDocument.test(text)))) {
    return [];
  }
  const doubtful: number[] = [];
  let isBesidePassport = false;
  for (const [column, heading] of headings.entries()) {
    const isBareDate = lookupKeys(heading).some((key) => anyDocumentDates.has(key));
    if (isBareDate && fields[column] && !isBesidePassport) {
      doubtful.push(column);
    }
    if (!isBareDate) {
      isBesidePassport = passportColumns?.has(fields[column]) ?? false;
    }
  }
  return doubtful;
}

interface Matched {
  fields: string[];
  questions: string[];
  unclear: string[];
}

const quoted = (texts: string[]) => texts.map((text) => `“${text}”`).join(" and ");

/** Gives each column its field. Two columns that fit one field equally well are a question. */
function matchColumns(index: FieldIndex, headings: string[], rows: WorkbookRow[]): Matched {
  const { rules } = index;
  const unclear: string[] = [];
  const fields = headings.map((heading, column) => {
    const cells = columnCells(rows, column);
    const field = heading ? fieldOfHeading(index, heading) : "";
    if (field !== UNCLEAR) {
      return field;
    }
    const decided = rules.decide?.(heading, cells) ?? "";
    if (!decided) {
      unclear.push(heading);
    }
    return decided;
  });
  const position = unclear.length === 1 ? headings.indexOf(unclear[0]) : NO_HEADINGS;
  const settled = rules.settle?.(columnCells(rows, position), new Set(fields));
  if (settled) {
    fields[position] = settled;
    unclear.pop();
  }
  const questions: string[] = [];
  const doubtful = doubtfulDates(index, headings, fields);
  if (doubtful.length > 0) {
    questions.push(
      `${quoted(doubtful.map((column) => headings[column]))} can be the passport's or another document's. Say what it holds, or leave it out.`
    );
  }
  for (const column of doubtful) {
    fields[column] = "";
  }
  const isTaken = (field: string) => fields.includes(field);
  const others = headings.filter((heading, column) => {
    const field = fields[column] ? "" : fieldOfWords(index, heading);
    return bracketsChangeIt(heading) && field !== "" && field !== UNCLEAR && !isTaken(field);
  });
  if (others.length > 0) {
    questions.push(
      `The brackets in ${quoted(others)} can mean somebody else, or an old value. Say what it holds, or leave it out.`
    );
  }
  for (const { id, label } of rules.fields) {
    const columns = fields.flatMap((field, column) => (field === id ? [column] : []));
    if (columns.length < 2) {
      continue;
    }
    const texts = (column: number) => columnCells(rows, column).map(cellText);
    const filled = columns.filter((column) => texts(column).some(Boolean));
    const [first = columns[0]] = filled;
    const areSame = filled.every((column) => texts(column).join("\n") === texts(first).join("\n"));
    for (const column of columns) {
      fields[column] = areSame && column === first ? id : "";
    }
    if (!areSame) {
      questions.push(
        `${quoted(filled.map((column) => headings[column]))} could both be “${label}”. Say which one to use.`
      );
    }
  }
  return { fields, questions, unclear };
}

/** The heading row staff chose, else the one of the CRM's own sheets, else the best one found. */
function headingsOf(
  index: FieldIndex,
  rows: WorkbookRow[],
  templateRow: number,
  chosenRow: number | undefined
): Omit<HeadingFind, "score"> {
  const found = findHeadings(index, rows);
  if (templateRow < 0 && found && (chosenRow ?? found.row) === found.row) {
    return found;
  }
  const row = chosenRow ?? (templateRow < 0 ? likelyHeadingRow(rows) : templateRow);
  return { headings: (rows[row] ?? []).map(cellText), height: 1, row };
}

function planTab(
  index: FieldIndex,
  workbook: WorkbookRows,
  name: string,
  choice: SheetTabChoice | undefined
): TabPlan {
  const { rules } = index;
  const rows = workbook.Sheets[name] ?? [];
  const templateRow =
    choice?.headingRow === undefined ? rows.findIndex(rules.hasTemplateHeadings) : -1;
  const isTemplate = templateRow >= 0 && !choice?.columns;
  // Rows of the CRM's own sheets keep the numbers they were always saved with.
  const rowNumber = (position: number) =>
    (isTemplate ? undefined : workbook.rowNumbers?.[name]?.[position]) ?? position + 1;
  const { headings, height, row } = headingsOf(index, rows, templateRow, choice?.headingRow);
  const body = rows.slice(row === NO_HEADINGS ? 0 : row + height).filter(hasText);
  const width = Math.max(0, headings.length, ...body.map((cells) => cells.length));
  const wide = Array.from({ length: width }, (_, column) => headings[column] ?? "");
  const matched: Matched = isTemplate
    ? { fields: templateColumns(index, wide), questions: [], unclear: [] }
    : matchColumns(index, wide, body);
  const { columns: chosen } = choice ?? {};
  const fields = chosen ? wide.map((_, column) => chosen.get(column) ?? "") : matched.fields;
  const columns = wide.flatMap((heading, position): SheetColumn[] => {
    const samples = samplesOf(columnCells(body, position));
    return heading || samples.length > 0
      ? [{ field: fields[position], heading, index: position, samples }]
      : [];
  });
  const known = new Set(fields.filter(Boolean));
  const missing = isTemplate ? "" : rules.missing(known, chosen ? [] : matched.unclear);
  const suggestsMatching =
    !(isTemplate || chosen) &&
    columns.some(
      ({ field, heading }) =>
        !field &&
        rules.likely.some(([pattern, id]) => !known.has(id) && pattern.test(heading.toLowerCase()))
    );
  return {
    columns,
    headingHeight: height,
    headingRow: row,
    headingRowChoices: headingRowChoices(rows, rowNumber),
    isRead: false,
    isTemplate,
    isUsual: false,
    name,
    questions: [...(missing ? [missing] : []), ...(chosen ? [] : matched.questions)],
    rowCount: body.length,
    rowNumberOf: rowNumber,
    rows,
    sourceHeadingRow: row === NO_HEADINGS ? 0 : rowNumber(row),
    suggestsMatching,
    why: "",
  };
}

/** Whether a tab has a list of the kind that is asked for, though a question may still be open. */
function isList(index: FieldIndex, plan: TabPlan) {
  return plan.columns.some(
    ({ field, heading }) =>
      index.rules.mainFields.has(field) || fieldOfHeading(index, heading) === UNCLEAR
  );
}

/**
 * Every tab, with whether it is read. One tab has the list: the one with the usual name, else the one
 * with the CRM's own headings, else the fullest. Staff add another on purpose. Only tabs that belong
 * together are all read, and none that is hidden or is named for people who are not going.
 */
export function planTabs(
  workbook: WorkbookRows,
  rules: SheetRules,
  { tabs: choices }: SheetChoices
): TabPlan[] {
  const index = fieldIndexOf(rules);
  const preferred = new Set(rules.preferredTabs.map(headingKey));
  const plans = workbook.SheetNames.map((name) =>
    planTab(index, workbook, name, choices?.get(name))
  );
  const hidden = new Set(workbook.hiddenSheets);
  const isHidden = ({ name }: TabPlan) => hidden.has(name);
  const isOff = (plan: TabPlan) => isHidden(plan) || isNotGoingTab(plan.name);
  const hasTemplate = (plan: TabPlan) => plan.rows.some(rules.hasTemplateHeadings);
  const rank = (plan: TabPlan) =>
    (isList(index, plan) ? 4 : 0) +
    (preferred.has(headingKey(plan.name)) ? 2 : 0) +
    (hasTemplate(plan) ? 1 : 0);
  // The sort is stable, so the first of two equal tabs stays first.
  const ranked = plans
    .filter((plan) => plan.rowCount > 0 && !isOff(plan))
    .sort((a, b) => rank(b) - rank(a) || b.rowCount - a.rowCount);
  const [main] = ranked;
  const isPreferred = ({ name }: TabPlan) => preferred.has(headingKey(name));
  const isPart = (plan: TabPlan) =>
    isList(index, plan) &&
    rules.readsTogether(plan) &&
    // A tab with the usual name is the whole list.
    (isPreferred(plan) || !isPreferred(main));
  const together = main && rules.readsTogether(main) ? ranked.filter(isPart) : ranked.slice(0, 1);
  const isTogether = new Set(together);
  const read = plans.map((plan): TabPlan => {
    const isRead = choices?.get(plan.name)?.read ?? isTogether.has(plan);
    return {
      ...plan,
      isRead,
      isUsual: isTogether.has(plan),
      why: isRead ? "" : whyNotRead(plan, isList(index, plan), isHidden(plan)),
    };
  });
  // The main tab first, so that a person on two tabs is read from it.
  const isMain = ({ isUsual }: TabPlan) => isUsual;
  return [...read.filter(isMain), ...read.filter((plan) => !isMain(plan))];
}

function whyNotRead({ name, rowCount }: TabPlan, isAList: boolean, isHidden: boolean) {
  if (rowCount === 0) {
    return "It has no rows under its headings.";
  }
  if (isNotGoingTab(name)) {
    return "Its name says these are not going.";
  }
  if (isHidden) {
    return "It is hidden in the workbook.";
  }
  return isAList ? "Another tab has the list." : "Its headings are not those of such a list.";
}

const NUMERIC_DATE = /^\s*(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/;

/** Whether dates written in numbers put the day or the month first, from the ones only one fits. */
export function dayOrderOf(cells: WorkbookCellValue[]) {
  const seen = { day: "", either: "", month: "" };
  for (const cell of cells) {
    const match = cell instanceof Date ? null : NUMERIC_DATE.exec(String(cell ?? ""));
    if (match) {
      const [text, first, second] = [match[0].trim(), Number(match[1]), Number(match[2])];
      if (first > 12) {
        seen.day ||= text;
      } else if (second > 12) {
        seen.month ||= text;
      } else if (first !== second) {
        seen.either ||= text;
      }
    }
  }
  return seen;
}

/** The same date with its day first, for a sheet that writes the month first. */
export const withDayFirst = (cell: WorkbookCellValue): WorkbookCellValue =>
  isRuntimeString(cell)
    ? cell.replace(NUMERIC_DATE, (_, month, day, year) => `${day}/${month}/${year}`)
    : cell;
