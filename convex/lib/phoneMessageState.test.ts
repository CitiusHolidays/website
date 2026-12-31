import { describe, expect, test } from "bun:test";
import { forRandomCases } from "../../test-helpers/randomCases";
import {
  afterPhoneEvent,
  type PhoneEventStatus,
  type PhoneMessageProgress,
} from "./phoneMessageState";

type Report = [PhoneEventStatus, number];
const follow = (reports: readonly Report[]) =>
  reports.reduce<PhoneMessageProgress>(
    (current, [status, at]) => afterPhoneEvent(current, { at, status }) ?? current,
    { status: "accepted" }
  );

describe("a phone message", () => {
  test.each<[string, Report[], string]>([
    [
      "delivered does not become sent",
      [
        ["delivered", 3],
        ["sent", 2],
      ],
      "delivered",
    ],
    [
      "read does not become delivered",
      [
        ["read", 4],
        ["delivered", 3],
      ],
      "read",
    ],
    [
      "a failure after delivery changes nothing",
      [
        ["delivered", 3],
        ["failed", 5],
      ],
      "delivered",
    ],
    [
      "a failure ends it",
      [
        ["sent", 2],
        ["failed", 3],
      ],
      "failed",
    ],
    [
      "a failure in the same second as sent counts",
      [
        ["sent", 2],
        ["failed", 2],
      ],
      "failed",
    ],
    [
      "another route can still deliver",
      [
        ["failed", 3],
        ["sent", 4],
        ["delivered", 5],
      ],
      "delivered",
    ],
    [
      "a failure that another route already overcame",
      [
        ["sent", 4],
        ["failed", 3],
      ],
      "sent",
    ],
  ])("%s", (_why, reports, status) => {
    expect(follow(reports).status).toBe(status);
  });

  test("a new try after a failure is remembered, and a new failure ends that too", () => {
    expect(
      follow([
        ["failed", 3],
        ["sent", 4],
      ])
    ).toMatchObject({ retriedAt: 4, status: "failed" });
    expect(
      follow([
        ["failed", 3],
        ["sent", 4],
        ["failed", 5],
      ])
    ).toEqual({
      failedAt: 5,
      retriedAt: undefined,
      status: "failed",
      statusAt: 5,
    });
  });

  test.each(["queued", "sending", "skipped", "refused", "unclear"] as const)(
    "%s is ours to change, not a report's",
    (status) => {
      expect(afterPhoneEvent({ status }, { at: 9, status: "delivered" })).toBeNull();
    }
  );

  test("in any order, with repeats, it never moves back and a repeat changes nothing", async () => {
    const order = ["accepted", "sent", "failed", "delivered", "read"];
    await forRandomCases(300, ({ int, note, pick }) => {
      let current: PhoneMessageProgress = { status: "accepted" };
      for (let step = int(1, 12); step > 0; step -= 1) {
        const event = {
          at: int(1, 9),
          status: pick(["accepted", "sent", "failed", "delivered", "read"] as const),
        };
        note(`${event.status}@${event.at}`);
        const next = afterPhoneEvent(current, event) ?? current;
        expect(order.indexOf(next.status)).toBeGreaterThanOrEqual(order.indexOf(current.status));
        expect(next.statusAt ?? 0).toBeGreaterThanOrEqual(current.statusAt ?? 0);
        expect(afterPhoneEvent(next, event)).toBeNull();
        current = next;
      }
    });
  });
});
