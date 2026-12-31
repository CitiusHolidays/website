import { describe, expect, test } from "bun:test";
import { readRequest } from "./send-email-samples";

describe("the script that sends the sample emails", () => {
  test("takes one address, and sends only when asked", () => {
    expect(readRequest(["--to", "you@example.com"])).toEqual({
      help: false,
      send: false,
      to: "you@example.com",
    });
    expect(readRequest(["--to=you@example.com", "--send"])).toMatchObject({ send: true });
  });

  test.each([
    [["--to", "one@example.com", "--to", "two@example.com", "--send"]],
    [["--to=one@example.com", "--to", "one@example.com"]],
    [["--to", "one@example.com,two@example.com"]],
    [["--to", "One <one@example.com>"]],
    [["--send"]],
  ])("refuses %j", (args) => {
    expect(() => readRequest(args)).toThrow("Give one address");
  });
});
