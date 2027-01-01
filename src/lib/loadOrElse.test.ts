import { expect, test } from "bun:test";
import { loadOrElse } from "./loadOrElse";

test("A part that does not come is replaced, and one that comes is used", async () => {
  const lost = () => Promise.reject(new Error("Failed to load chunk"));
  expect(await loadOrElse(lost, "instead")()).toBe("instead");
  expect(await loadOrElse(() => Promise.resolve("the part"), "instead")()).toBe("the part");
});
