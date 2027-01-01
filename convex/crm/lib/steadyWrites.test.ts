import { describe, expect, test } from "bun:test";
import { ConvexError } from "convex/values";
import { sendAgain } from "./steadyWrites";

/** A mutation that fails this many times before it is written. */
function failing(times: number, error: Error) {
  let calls = 0;
  const send = () => {
    calls += 1;
    return calls <= times ? Promise.reject(error) : Promise.resolve("written");
  };
  return { calls: () => calls, send };
}

const lostRace = new Error(
  'Documents read from or written to the "tripPassportTrips" table changed while this mutation was being run'
);

describe("writes from an action", () => {
  test("a mutation that lost its race is sent again until it is written", async () => {
    const { calls, send } = failing(3, lostRace);
    await expect(sendAgain(send)).resolves.toBe("written");
    expect(calls()).toBe(4);
  });

  test("a refusal is an answer, and is not asked for twice", async () => {
    const { calls, send } = failing(1, new ConvexError("FORBIDDEN"));
    await expect(sendAgain(send)).rejects.toThrow("FORBIDDEN");
    expect(calls()).toBe(1);
  });
});
