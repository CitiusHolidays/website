import { beforeEach, describe, expect, mock, test } from "bun:test";
import { getFunctionName } from "convex/server";
import type { JsonValue } from "@/lib/jsonValue";

let token: string | null;
let fails: boolean;
let calls: [string, JsonValue][];

mock.module("@/lib/auth-server", () => ({
  fetchAuthMutation: (reference: Parameters<typeof getFunctionName>[0], args: JsonValue) => {
    if (fails) {
      throw new Error("private backend details");
    }
    calls.push([getFunctionName(reference), args]);
    return { isOn: true };
  },
  getToken: () => token,
}));

const { POST } = await import("./route");
const post = (body: JsonValue, headers: Record<string, string> = {}) =>
  POST(
    new Request("https://site.test/api/account/reminders", {
      body: JSON.stringify(body),
      headers: { "content-type": "application/json", ...headers },
      method: "POST",
    })
  );

beforeEach(() => {
  token = "account-token";
  fails = false;
  calls = [];
});

describe("Trip reminder commands", () => {
  test("Passes each command on with nothing but its own values", async () => {
    await post({ action: "request_code", authUserId: "someone-else", phone: "+919999900001" });
    await post({ action: "confirm_code", code: "123456" });
    const response = await post({ action: "choose", confirmedOfferId: "offer_1", wanted: false });

    expect(calls).toEqual([
      ["customerTripReminders:requestCode", { phone: "+919999900001" }],
      ["customerTripReminders:confirmCode", { code: "123456" }],
      ["customerTripReminders:choose", { confirmedOfferId: "offer_1", wanted: false }],
    ]);
    expect(await response.json()).toEqual({ isOn: true });
    expect(response.headers.get("cache-control")).toBe("private, no-store");
  });

  test("Refuses another site, a signed-out visitor and anything it does not know", async () => {
    const choose = { action: "choose", confirmedOfferId: "offer_1", wanted: true };
    expect((await post(choose, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post({ action: "delete" })).status).toBe(400);
    expect((await post({ action: "request_code", phone: "9".repeat(200) })).status).toBe(400);
    token = null;
    expect((await post(choose)).status).toBe(401);
    expect(calls).toEqual([]);
  });

  test("Says nothing about what went wrong behind it", async () => {
    fails = true;
    const response = await post({ action: "confirm_code", code: "123456" });
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private");
  });
});
