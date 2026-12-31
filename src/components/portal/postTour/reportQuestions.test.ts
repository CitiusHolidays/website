import { expect, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import { submissionDate } from "./reportQuestions";

test("A report sent at half past one at night in India shows that day, not the UTC day before", () => {
  const submittedAt = Date.UTC(2026, 11, 30, 20);
  expect(submissionDate(fromPartial({ submittedAt }))).toBe("31/12/2026");
  expect(submissionDate(null)).toBe("Recorded when you submit");
});
