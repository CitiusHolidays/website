import { afterEach, expect, spyOn, test } from "bun:test";
import { loadOrElse } from "./loadOrElse";

const printed = spyOn(console, "error").mockImplementation(() => undefined);
afterEach(() => printed.mockClear());

test("A part that does not come is replaced, and the console says which one and why", async () => {
  const reason = new Error("Failed to load chunk");
  const lost = () => Promise.reject(reason);
  expect(await loadOrElse("the clock", lost, "instead")()).toBe("instead");
  expect(printed.mock.calls).toEqual([["Did not load: the clock.", reason]]);
});

test("A part that comes is used, and nothing is said", async () => {
  expect(await loadOrElse("the clock", () => Promise.resolve("the part"), "instead")()).toBe(
    "the part"
  );
  expect(printed).not.toHaveBeenCalled();
});
