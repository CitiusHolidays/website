import { expect, test } from "bun:test";
import { emptyPostTourReport, type PostTourReportContent } from "@convex/lib/postTourReportContent";
import { fromAny } from "@total-typescript/shoehorn";
import {
  colleaguesAnswers,
  leftOutOf,
  mergeReports,
  REPORT_ANSWERS,
  type ReportDraft,
} from "./reportClash";

// Made-up people only.
const before = emptyPostTourReport({ client: "Synthetic group", guests: 20 });
const change = (edit: (report: PostTourReportContent) => void) => {
  const report = structuredClone(before);
  edit(report);
  return report;
};

const LISTS = new Set(["hits", "misses"]);
/** Every place in the report that holds an answer, as "part.name" or "name". */
function places(value: PostTourReportContent, at = ""): string[] {
  return Object.entries(value).flatMap(([name, inner]) =>
    inner instanceof Object && !LISTS.has(name)
      ? places(fromAny(inner), `${at}${name}.`)
      : [`${at}${name}`]
  );
}

test("no answer of the report is missing here, so none is written over without a word", () => {
  const all = places(before).filter((place) => !place.endsWith(".category"));
  expect(new Set(REPORT_ANSWERS.map(({ path }) => path))).toEqual(new Set(all));
});

test("what one of two answered counts, and where both did the colleague's is told", () => {
  const mine = change((report) => {
    report.highlights = "Mine";
    report.issue = "My issue";
    report.hits = ["Hotel / accommodation"];
    report.suppliers[0].rating = 4;
  });
  const theirs = change((report) => {
    report.highlights = "Theirs";
    report.tour.client = "Their group";
    report.hits = ["Food / restaurants"];
    report.suppliers[1].rating = "na";
  });
  const merged = mergeReports({ before, content: mine, unsettled: [] }, theirs);
  const { content } = merged;
  expect(colleaguesAnswers(merged)).toEqual([
    { label: "What were the three biggest highlights of the tour?", value: "Theirs" },
    { label: "What worked well? (Hits)", value: "Food / restaurants" },
  ]);
  expect(content).toMatchObject({
    highlights: "Mine",
    issue: "My issue",
    tour: { client: "Their group", guests: 20 },
  });
  expect(content.hits).toEqual(["Hotel / accommodation"]);
  expect(content.suppliers.map(({ rating }) => rating).slice(0, 2)).toEqual([4, "na"]);
});

test("what is not in the report that was sent is named, and nothing else", () => {
  const mine = change((report) => {
    report.issue = "My issue";
    report.nextTime = "The same";
  });
  const sent = change((report) => {
    report.nextTime = "The same";
    report.highlights = "Theirs";
  });
  expect(leftOutOf(sent, { before, content: mine })).toEqual([
    { label: "Describe the most important issue encountered", value: "My issue" },
  ]);
});

/** The same story for the same number, so that a red one can be told again. */
function dice(seed: number) {
  let state = seed;
  return (sides: number) => {
    state = (state * 48_271) % 2_147_483_647;
    return state % sides;
  };
}

test("no answer of a colleague is ever written over unseen, whatever the order of their saves", () => {
  // Few answers and few words, so that both write in the same place, undo it and agree by chance.
  const WORDS = ["", "first", "second"];
  const write = (report: PostTourReportContent, place: number, words: string) => {
    const next = structuredClone(report);
    if (place === 0) {
      next.highlights = words;
    } else if (place === 1) {
      next.tour.client = words;
    } else {
      next.suppliers[0].followUp = words;
    }
    return next;
  };
  const wordsAt = ({ highlights, suppliers, tour }: PostTourReportContent) => [
    highlights,
    tour.client,
    suppliers[0].followUp,
  ];
  const LABELS = [
    "What were the three biggest highlights of the tour?",
    "Client / Company",
    "Hotel: what went wrong",
  ];
  let saves = 0;
  let clashes = 0;
  for (let seed = 1; seed <= 2000; seed += 1) {
    const roll = dice(seed);
    let stored = emptyPostTourReport();
    let revision = 0;
    let kept: ReportDraft = { before: stored, content: stored, unsettled: [] };
    let seenRevision = 0;
    /** What of the stored report stood in the form in each place, whoever wrote it first. */
    let shown = wordsAt(stored);
    for (let step = 0; step < 14; step += 1) {
      const place = roll(3);
      const words = WORDS[roll(3)];
      const turn = roll(5);
      if (turn < 2) {
        stored = write(stored, place, words);
        revision += 1;
      } else if (turn < 4) {
        kept = { ...kept, content: write(kept.content, place, words) };
      } else if (seenRevision === revision) {
        const listed = new Map(colleaguesAnswers(kept).map(({ label, value }) => [label, value]));
        const going = wordsAt(kept.content);
        for (const [at, there] of wordsAt(stored).entries()) {
          const isSeen =
            going[at] === there ||
            shown[at] === there ||
            listed.get(LABELS[at]) === (there || "Taken out");
          expect({ isSeen, seed, step }).toEqual({ isSeen: true, seed, step });
        }
        stored = kept.content;
        revision += 1;
        seenRevision = revision;
        kept = { before: stored, content: stored, unsettled: [] };
        shown = wordsAt(stored);
        saves += 1;
      } else {
        const there = wordsAt(stored);
        kept = mergeReports(kept, stored);
        seenRevision = revision;
        shown = wordsAt(kept.content).map((now, at) => (now === there[at] ? now : shown[at]));
        clashes += 1;
      }
    }
  }
  expect(saves).toBeGreaterThan(1000);
  expect(clashes).toBeGreaterThan(1000);
});

test("sent by the colleague after a clash: what this person wrote is still named as left out", () => {
  const mine = change((report) => {
    report.issue = "My issue";
  });
  const theirs = change((report) => {
    report.issue = "Their issue";
  });
  const kept = mergeReports({ before, content: mine, unsettled: [] }, theirs);
  expect(leftOutOf(theirs, kept)).toEqual([
    { label: "Describe the most important issue encountered", value: "My issue" },
  ]);
});
