import { describe, expect, test } from "bun:test";
import {
  MODEL_REQUESTS_PER_QUESTION,
  modelRequestsAllowed,
  RequestAllowance,
} from "./requestAllowance";

describe("What one question may cost", () => {
  test("is three model requests", () => {
    expect(MODEL_REQUESTS_PER_QUESTION).toBe(3);
  });

  test.each([
    [2, 2],
    [1.9, 1],
    [0, 1],
    [-4, 1],
    [99, 3],
    [Number.POSITIVE_INFINITY, 3],
    ["99", 3],
    [undefined, 3],
    [{ requestsLeft: 99 }, 3],
  ])("a browser that says %p gets %p, never more than a new question", (said, allowed) => {
    expect(modelRequestsAllowed(said)).toBe(allowed);
  });

  test("a request that said what it used leaves the rest, one that was lost leaves nothing", () => {
    const allowance = new RequestAllowance();
    expect(allowance.giveAll()).toBe(3);
    allowance.used(1);
    expect(allowance.giveAll()).toBe(2);
    expect(allowance.left).toBe(0);
    allowance.used(0);
    expect(allowance.left).toBe(1);
    allowance.giveAll();
    allowance.used(5);
    expect(allowance.left).toBe(0);
  });
});
