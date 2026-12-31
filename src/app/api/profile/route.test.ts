import { beforeEach, describe, expect, mock, test } from "bun:test";
import type { FunctionReference } from "convex/server";
import { PHONE_NUMBER_MESSAGE } from "@/lib/contact/phoneNumber";

interface Details {
  name?: string;
  phoneNumber?: string;
}

const calls: string[] = [];
const saved: Details[] = [];

mock.module("@/lib/auth-server", () => ({
  fetchAuthMutation: (_mutation: FunctionReference<"mutation">, args: Details) => {
    calls.push("mutation");
    saved.push(args);
    return { email: "traveller@example.com", id: "user_1", name: "A Traveller" };
  },
  fetchAuthQuery: () => {
    calls.push("query");
    return { id: "user_1" };
  },
}));

const { PUT } = await import("./route");

function put(headers: Record<string, string>, phoneNumber = "") {
  return send({ name: "A Traveller", phoneNumber }, headers);
}

function send(body: Details, headers: Record<string, string>) {
  return PUT(
    new Request("http://localhost/api/profile", {
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json", ...headers },
      method: "PUT",
    })
  );
}

beforeEach(() => {
  calls.length = 0;
  saved.length = 0;
});

describe("Profile route", () => {
  test("refuses a cross-site browser request before reading the session", async () => {
    const response = await put({ Origin: "https://attacker.example" });

    expect(response.status).toBe(403);
    expect(calls).toEqual([]);
  });

  test("updates the signed-in profile for a same-origin request", async () => {
    const response = await put({ "Sec-Fetch-Site": "same-origin" });

    expect(response.status).toBe(200);
    expect(calls).toEqual(["query", "mutation"]);
  });

  test.each(["98765 43210", "+91 98765 43210", "09876543210"])(
    "saves the phone number %s",
    async (phoneNumber) => {
      const response = await put({ "Sec-Fetch-Site": "same-origin" }, phoneNumber);
      expect(response.status).toBe(200);
      expect(calls).toEqual(["query", "mutation"]);
    }
  );

  test.each<Details>([
    { phoneNumber: "+91 98765 43210" },
    { phoneNumber: "" },
    { name: "A Traveller" },
    { name: "A Traveller", phoneNumber: "" },
    {},
  ])("passes on only the details that came: %j", async (details) => {
    const response = await send(details, { "Sec-Fetch-Site": "same-origin" });
    expect(response.status).toBe(200);
    expect(saved).toEqual([details]);
  });

  test.each(["", " ", "A"])("still refuses the name %j", async (name) => {
    const response = await send({ name }, { "Sec-Fetch-Site": "same-origin" });
    expect(response.status).toBe(400);
    expect(saved).toEqual([]);
  });

  test("refuses a phone number that isn't one", async () => {
    const response = await put({ "Sec-Fetch-Site": "same-origin" }, "call me");
    expect(response.status).toBe(400);
    expect(calls).toEqual(["query"]);
  });
});

const PHONE_PARITY_CASES: [string, string, boolean][] = [
  ["spaced Indian mobile", "98765 43210", true],
  ["Indian mobile with country code", "+91 98765 43210", true],
  ["Indian mobile with trunk prefix", "09876543210", true],
  ["UAE mobile", "+971 50 123 4567", true],
  ["US mobile", "+1 (555) 123-4567", true],
  ["US mobile with parentheses", "(555) 123-4567", true],
  ["leading dot", ".9876543210", false],
  ["leading hyphen", "-9876543210", false],
  ["embedded newline", "98765\n43210", false],
  ["embedded tab", "98765\t43210", false],
  ["six digits", "123456", false],
  ["sixteen digits", "1111111111111111", false],
  ["oversized padded phone", `1${" ".repeat(10_000)}234567`, false],
  ["oversized dotted phone", `1${".".repeat(55)}234567`, false],
];

describe("Profile route phone parity with the shared phone rule", () => {
  test.each(PHONE_PARITY_CASES)("handles %s", async (_label, phoneNumber, accepted) => {
    const response = await put({ "Sec-Fetch-Site": "same-origin" }, phoneNumber);

    expect(response.status).toBe(accepted ? 200 : 400);
    expect(calls).toEqual(accepted ? ["query", "mutation"] : ["query"]);
    if (!accepted) {
      expect(await response.json()).toEqual({ error: PHONE_NUMBER_MESSAGE });
    }
  });
});
