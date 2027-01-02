import { expect, test } from "bun:test";
import { emptyPostTourReport, type PostTourReportContent } from "@convex/lib/postTourReportContent";
import { fromAny } from "@total-typescript/shoehorn";
import { leftOutOf, mergeReports, REPORT_ANSWERS } from "./reportClash";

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
  const { both, content } = mergeReports({ before, mine, theirs });
  expect(both).toEqual([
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
  expect(leftOutOf(sent, { before, mine })).toEqual([
    { label: "Describe the most important issue encountered", value: "My issue" },
  ]);
});
