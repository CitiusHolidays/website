import { expect, test } from "bun:test";
import { loadOnce } from "./loadOnce";

test("a load that failed is tried again, and one that worked is kept", async () => {
  let loads = 0;
  const load = loadOnce(() => {
    loads += 1;
    return loads === 1 ? Promise.reject(new Error("offline")) : Promise.resolve("the part");
  });
  await expect(load()).rejects.toThrow("offline");
  expect(await Promise.all([load(), load()])).toEqual(["the part", "the part"]);
  expect(await load()).toBe("the part");
  expect(loads).toBe(2);
});
