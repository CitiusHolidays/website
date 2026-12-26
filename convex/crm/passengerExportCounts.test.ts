import { expect, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import type { ActionCtx } from "../_generated/server";
import { countPassengerExportPassportsAction } from "./passengerExportCounts";
import type { getPassengerExportPassportPageRef } from "./passengerExportFunctionReferences";
import { PASSENGER_EXPORT_COUNT_MAX_PAGES } from "./passengerExportPolicy";

const guest = {
  encryptedPassportPayload: "",
  passportCheck: { hasScan: false, status: "pending" },
  travelDate: "",
};

function countWithPages(pageCount: number) {
  const cursors: (string | null)[] = [];
  const ctx = fromPartial<ActionCtx>({
    runQuery: (
      _reference: typeof getPassengerExportPassportPageRef,
      args: { paginationOpts: { cursor: string | null } }
    ) => {
      cursors.push(args.paginationOpts.cursor);
      return Promise.resolve({
        continueCursor: `page-${cursors.length}`,
        isDone: cursors.length === pageCount,
        page: [guest],
      });
    },
  });
  return { counts: countPassengerExportPassportsAction(ctx, fromPartial({})), cursors };
}

test("Counts to the last page and says the count is complete", async () => {
  const { counts, cursors } = countWithPages(3);
  expect(await counts).toMatchObject({ complete: true, noPassport: 3, total: 3 });
  expect(cursors).toEqual([null, "page-1", "page-2"]);
});

test("Stops at the page limit and says the count is not complete", async () => {
  const atLimit = countWithPages(PASSENGER_EXPORT_COUNT_MAX_PAGES);
  expect(await atLimit.counts).toMatchObject({ complete: true });
  const { counts, cursors } = countWithPages(PASSENGER_EXPORT_COUNT_MAX_PAGES + 1);
  expect(await counts).toMatchObject({
    complete: false,
    total: PASSENGER_EXPORT_COUNT_MAX_PAGES,
  });
  expect(cursors).toHaveLength(PASSENGER_EXPORT_COUNT_MAX_PAGES);
});
