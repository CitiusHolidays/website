import {
  type PostTourReportContent,
  REPORT_PERFORMANCE,
  REPORT_SUPPLIERS,
} from "@convex/lib/postTourReportContent";
import { formatDisplayDate } from "@/lib/formatDate";
import { CLOSURE_QUESTIONS } from "./reportQuestions";

type Answer = number | readonly string[] | string | null;
/** One answer of the report: where it stands, its name on the form, and how it reads. */
interface ReportAnswer {
  label: string;
  path: string;
  read?: (value: string) => string;
}

const answersIn = (part: string, rows: readonly (readonly [string, string])[]) =>
  rows.map(([name, label]): ReportAnswer => ({ label, path: `${part}${name}` }));

/** Every answer of the form. `reportClash.test.ts` fails when the report has one that is not here. */
export const REPORT_ANSWERS: readonly ReportAnswer[] = [
  ...answersIn("tour.", [
    ["client", "Client / Company"],
    ["destination", "Destination"],
    ["tourManager", "Tour Manager"],
    ["guests", "Number of guests"],
    ["programme", "Programme type"],
  ]),
  { label: "Tour start date", path: "tour.startDate", read: formatDisplayDate },
  { label: "Tour end date", path: "tour.endDate", read: formatDisplayDate },
  ...answersIn("performance.", REPORT_PERFORMANCE),
  ...answersIn("", [
    ["highlights", "What were the three biggest highlights of the tour?"],
    ["hits", "What worked well? (Hits)"],
    ["misses", "What needs improvement? (Misses)"],
    ["issue", "Describe the most important issue encountered"],
    ["resolution", "How was the issue resolved?"],
    ["nextTime", "What should we do differently next time?"],
  ]),
  ...REPORT_SUPPLIERS.flatMap((category, index) =>
    answersIn(`suppliers.${index}.`, [
      ["rating", category],
      ["followUp", `${category}: what went wrong`],
    ])
  ),
  ...answersIn("closure.", [
    ...CLOSURE_QUESTIONS,
    ["billing", "Billing and supplier closure completed?"],
    ["pendingDetails", "Amount, reason and responsible person for anything additional or pending"],
  ]),
  ...answersIn("assessment.", [
    ["rating", "Overall tour rating"],
    ["status", "Overall status"],
    ["repeat", "Repeat this destination and itinerary for a similar group?"],
    ["learnings", "Top three learnings for future trips"],
  ]),
];

/** Every answer by where it stands. */
function answersOf({
  assessment,
  closure,
  performance,
  suppliers,
  tour,
  ...own
}: PostTourReportContent) {
  const parts = { assessment, closure, performance, tour };
  return new Map<string, Answer>([
    ...Object.entries(own),
    ...Object.entries(parts).flatMap(([part, answers]) =>
      Object.entries(answers).map(([name, answer]): [string, Answer] => [`${part}.${name}`, answer])
    ),
    ...suppliers.flatMap((supplier, index) =>
      Object.entries(supplier).map(([name, answer]): [string, Answer] => [
        `suppliers.${index}.${name}`,
        answer,
      ])
    ),
  ]);
}

const same = (one: Answer | undefined, other: Answer | undefined) =>
  JSON.stringify(one) === JSON.stringify(other);

function inWords({ read }: ReportAnswer, value: Answer | undefined) {
  if (Array.isArray(value)) {
    return value.join("\n");
  }
  const words = value === "na" ? "N.A." : String(value ?? "");
  return words && read ? read(words) : words;
}

/** An answer as it reads, for a list beside the form. */
export interface AnswerInWords {
  label: string;
  value: string;
}

interface Versions<Part> {
  before: Part;
  mine: Part;
  theirs: Part;
}

/** One part of the report: what this person left alone is the colleague's. */
function mergePart<Part extends Record<string, Answer>>({ before, mine, theirs }: Versions<Part>) {
  const untouched = Object.entries(theirs).filter(([name]) => same(mine[name], before[name]));
  return { ...mine, ...Object.fromEntries(untouched) };
}

/** A draft on a stored report: what is written, and the report it is written over. */
export interface ReportDraft {
  /** The report as it was stored when this person last saw all of it. */
  before: PostTourReportContent;
  content: PostTourReportContent;
  /** Where both of them answered (`path`). It stays so from clash to clash, until the draft is saved. */
  unsettled: readonly string[];
}

/**
 * Two people changed one report. What only one of them answered counts; where both did, this person's
 * stays in the form and the answer is unsettled, so that nobody writes over the colleague's unseen.
 * Taking the colleague's answer leaves it to the colleague again.
 */
export function mergeReports(
  { before, content: mine, unsettled }: ReportDraft,
  theirs: PostTourReportContent
): ReportDraft {
  const part = <Name extends "assessment" | "closure" | "performance" | "tour">(name: Name) =>
    mergePart({ before: before[name], mine: mine[name], theirs: theirs[name] });
  const own = ({
    assessment: _a,
    closure: _c,
    performance: _p,
    suppliers: _s,
    tour: _t,
    ...rest
  }: PostTourReportContent) => rest;
  const content: PostTourReportContent = {
    ...mergePart({ before: own(before), mine: own(mine), theirs: own(theirs) }),
    assessment: part("assessment"),
    closure: part("closure"),
    performance: part("performance"),
    suppliers: mine.suppliers.map((supplier, index) =>
      mergePart({
        before: before.suppliers[index],
        mine: supplier,
        theirs: theirs.suppliers[index],
      })
    ),
    tour: part("tour"),
  };
  const [opened, written, stored] = [before, mine, theirs].map(answersOf);
  const wasUnsettled = new Set(unsettled);
  const both = REPORT_ANSWERS.filter(({ path }) => {
    const [old, typed, now] = [opened, written, stored].map((one) => one.get(path));
    return !(same(typed, old) || same(typed, now)) && (wasUnsettled.has(path) || !same(now, old));
  });
  return { before: theirs, content, unsettled: both.map(({ path }) => path) };
}

/** What the colleague answered where this person's own answer is about to go over it. */
export function colleaguesAnswers({ before, content, unsettled }: ReportDraft): AnswerInWords[] {
  const [stored, written] = [before, content].map(answersOf);
  const open = new Set(unsettled);
  return REPORT_ANSWERS.flatMap((answer) =>
    open.has(answer.path) && !same(stored.get(answer.path), written.get(answer.path))
      ? [{ label: answer.label, value: inWords(answer, stored.get(answer.path)) || "Taken out" }]
      : []
  );
}

/** Whether the draft says anything that is not stored. */
export function isSaidAlready({ before, content }: ReportDraft) {
  const [stored, written] = [before, content].map(answersOf);
  return REPORT_ANSWERS.every(({ path }) => same(stored.get(path), written.get(path)));
}

/** What this person wrote that is not in the report as it was sent. */
export function leftOutOf(
  sent: PostTourReportContent,
  { before, content }: Pick<ReportDraft, "before" | "content">
): AnswerInWords[] {
  const [stands, was, own] = [sent, before, content].map(answersOf);
  return REPORT_ANSWERS.flatMap((answer) => {
    const typed = own.get(answer.path);
    return same(typed, was.get(answer.path)) || same(typed, stands.get(answer.path))
      ? []
      : [{ label: answer.label, value: inWords(answer, typed) || "Taken out" }];
  });
}
