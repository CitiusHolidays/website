import { describe, expect, test } from "bun:test";
import { type BranchRule, evaluateCheckIn, parseCidr } from "@convex/crm/officeCheckInVerification";
import { readConnection, withConnection } from "./connection";
import type { NetworkDraft } from "./ruleDraft";

const row = (patch: Partial<NetworkDraft> = {}): NetworkDraft => ({
  cidr: "",
  key: "a",
  kind: "office",
  label: "",
  ...patch,
});
const answering =
  (body: { address?: string | null; ok: boolean }, status = 200) =>
  () =>
    Promise.resolve(Response.json(body, { status }));

describe("This connection", () => {
  test("reads the address, and says when the site can't or didn't answer", async () => {
    expect(await readConnection(answering({ address: "203.0.113.7", ok: true }))).toEqual({
      address: "203.0.113.7",
      kind: "found",
    });
    expect(await readConnection(answering({ address: null, ok: true }))).toEqual({
      kind: "not_available",
    });
    expect(await readConnection(answering({ ok: false }, 401))).toEqual({ kind: "failed" });
    const offline = () => Promise.reject(new TypeError("offline"));
    expect(await readConnection(offline)).toEqual({ kind: "failed" });
  });

  test("fills the empty row and keeps a name already typed", () => {
    expect(withConnection([row({ label: "Main line" })], "203.0.113.7", "b")).toEqual([
      row({ cidr: "203.0.113.7", label: "Main line" }),
    ]);
  });

  test("adds a row beside addresses already listed", () => {
    const listed = row({ cidr: "198.51.100.4", label: "Backup" });
    expect(withConnection([listed], "203.0.113.7", "b")).toEqual([
      listed,
      row({ cidr: "203.0.113.7", key: "b", label: "Office internet" }),
    ]);
  });

  test("adds nothing when the list already covers it", () => {
    const listed = row({ cidr: "203.0.113.0/24", label: "Main line" });
    expect(withConnection([listed], "203.0.113.7", "b")).toBeNull();
    const narrower = row({ cidr: "2001:db8:1:2::5", label: "One computer" });
    expect(withConnection([narrower], "2001:db8:1:2::/64", "b")).toHaveLength(2);
  });

  test("lets a laptop with a rough location pass at an Either one office, and nowhere else", () => {
    const networks = withConnection([row()], "203.0.113.7", "b") ?? [];
    const rule: BranchRule = {
      enforcementMode: "enforce",
      geofence: { latitude: 19.2, longitude: 72.9, maxAccuracyMeters: 75, radiusMeters: 150 },
      networks,
      requirement: "network_or_geofence",
    };
    const laptop = (ip: string) =>
      evaluateCheckIn({
        location: {
          accuracyMeters: 4000,
          capturedAt: 1000,
          kind: "position",
          latitude: 19.2,
          longitude: 72.9,
          readAt: 1000,
        },
        network: { ip, kind: "observed" },
        rule,
        serverNow: 2000,
      }).outcome;
    expect(parseCidr(networks[0]?.cidr ?? "")).not.toBeNull();
    expect(laptop("203.0.113.7")).toBe("pass");
    expect(laptop("203.0.113.8")).toBe("uncertain");
  });
});
