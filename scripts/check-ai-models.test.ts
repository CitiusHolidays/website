import { expect, test } from "bun:test";
import { missingModels } from "./check-ai-models";

test("Names the free models OpenRouter no longer offers", () => {
  const catalogue = { data: [{ id: "a:free" }, { id: "b" }] };
  expect(missingModels(["a:free", "b:free"], catalogue)).toEqual(["b:free"]);
  expect(missingModels(["a:free"], catalogue)).toEqual([]);
});
