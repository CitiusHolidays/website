import { describe, expect, test } from "bun:test";
import { inTurn, partsInTurn, StoppedHalfWay } from "./inTurn";

const PEOPLE = ["Asha", "Dev", "Lata", "Mira", "Omar"];

describe("A change for many people", () => {
  test("goes a part at a time in order and says after each how many are done", async () => {
    const parts: string[][] = [];
    const steps: string[] = [];
    await partsInTurn(
      PEOPLE,
      2,
      async (part) => parts.push(part),
      (done, total) => steps.push(`${done} of ${total}`)
    );
    expect(parts).toEqual([["Asha", "Dev"], ["Lata", "Mira"], ["Omar"]]);
    expect(steps).toEqual(["2 of 5", "4 of 5", "5 of 5"]);
  });

  test("that stops half way knows how many were done, and sends nobody after that", async () => {
    const asked: string[] = [];
    const change = (name: string) => {
      asked.push(name);
      return name === "Lata" ? Promise.reject(new Error("Lata is in a room")) : Promise.resolve();
    };
    const stopped = await inTurn(PEOPLE, change).catch((error) => error);
    expect(stopped).toBeInstanceOf(StoppedHalfWay);
    expect(stopped).toMatchObject({ done: 2, total: 5 });
    expect(stopped.cause.message).toBe("Lata is in a room");
    expect(asked).toEqual(["Asha", "Dev", "Lata"]);
  });

  test("for one person fails with the reason alone", async () => {
    const failed = await inTurn(["Asha"], () => Promise.reject(new Error("No"))).catch((e) => e);
    expect(failed.message).toBe("No");
  });
});
