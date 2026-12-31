import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

const TRIP = {
  canSetDates: true,
  endDate: "2026-09-05",
  jobCardId: "jobCards_1",
  travelBatchId: null,
};
let groups = [TRIP];
const nothing = () => undefined;
mock.module("convex/react", () => ({
  useAction: () => nothing,
  useConvex: () => ({}),
  useMutation: () => nothing,
  usePaginatedQuery: () => ({ loadMore: nothing, results: [], status: "Exhausted" }),
  useQuery: () => groups,
}));

const shown = async (trip, today) => {
  const [{ OperationsContext }, { PassportDrop }] = await Promise.all([
    import("../operationsContext"),
    import("./PassportsPanel"),
  ]);
  return renderToStaticMarkup(
    <OperationsContext value={{ drops: {}, passportsOff: "", reader: {}, today, trips: [] }}>
      <PassportDrop big trip={trip} />
    </OperationsContext>
  );
};

test("A trip that ended 90 days ago says at the drop that new passports will not stay", async () => {
  const early = await shown(TRIP, "2026-12-03");
  expect(early).not.toContain("deleted after 14 days");
  const late = await shown(TRIP, "2026-12-04");
  expect(late).toContain("This trip ended on 5 September 2026.");
  expect(late).toContain("what you add now is deleted after 14 days.");
  expect(late).toContain("Change the dates");
  groups = [{ ...TRIP, endDate: null }];
  expect(await shown(groups[0], "2026-12-04")).not.toContain("deleted after 14 days");
});

test("Whoever may not change the dates reads the line without the way there", async () => {
  groups = [{ ...TRIP, canSetDates: false }];
  const late = await shown(groups[0], "2026-12-31");
  expect(late).toContain("deleted after 14 days");
  expect(late).not.toContain("Change the dates");
});
