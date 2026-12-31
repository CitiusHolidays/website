import { describe, expect, test } from "bun:test";
import { sentContactEvent, sentMessageEvent } from "../../test-helpers/fakeSent";
import { isSentSignature, readSentEvent } from "./sentWebhook";

// The fixed example Sent publishes for checking a verifier.
const VECTOR = {
  body: '{"field":"message","event":"message.delivered"}',
  id: "1f2e3d4c-5b6a-7980-1234-567890abcdef",
  now: 1_750_000_000_000,
  signature: "v1,toBvqGNFsjQ5xSZO93Z3qiyVckIbArJtTaEPaUYZJGw=",
  timestamp: "1750000000",
};
const SECRET = "whsec_abcdef1234567890";

describe("Sent's signature", () => {
  test("their published example is accepted", async () => {
    expect(await isSentSignature(SECRET, VECTOR)).toBe(true);
  });

  test.each([
    ["any of several signatures", { signature: `v1,AAAA ${VECTOR.signature}` }],
    ["five minutes late", { now: VECTOR.now + 300_000 }],
  ])("accepts %s", async (_why, change) => {
    expect(await isSentSignature(SECRET, { ...VECTOR, ...change })).toBe(true);
  });

  test.each([
    ["a changed body", { body: `${VECTOR.body} ` }],
    ["another id", { id: "other" }],
    ["another time", { timestamp: "1750000001" }],
    ["a stale attempt", { now: VECTOR.now + 301_000 }],
    ["one from the future", { now: VECTOR.now - 301_000 }],
    ["no signature", { signature: "" }],
    ["another version", { signature: VECTOR.signature.replace("v1", "v2") }],
    ["broken base64", { signature: "v1,***" }],
    ["a time that is no number", { timestamp: "soon" }],
  ])("refuses %s", async (_why, change) => {
    expect(await isSentSignature(SECRET, { ...VECTOR, ...change })).toBe(false);
  });

  test.each(["whsec_b3RoZXI=", "whsec_", "abcdef1234567890"])("refuses the key %s", async (key) => {
    expect(await isSentSignature(key, VECTOR)).toBe(false);
  });
});

describe("Sent's events", () => {
  const AT = Date.parse("2026-12-01T06:00:00Z");

  test.each([
    ["QUEUED", "accepted"],
    ["ROUTED", "accepted"],
    ["SCHEDULED", "accepted"],
    ["SENT", "sent"],
    ["DELIVERED", "delivered"],
    ["READ", "read"],
    ["FAILED", "failed"],
    ["FILTERED", "failed"],
    ["BLOCKED", "failed"],
    ["CANCELLED", "failed"],
  ] as const)("%s reads as %s, without the number or the words", (sent, status) => {
    const event = readSentEvent(JSON.stringify(sentMessageEvent("m-1", sent, AT, "DELIVERY_007")));
    expect(event).toEqual({
      at: AT,
      kind: "message",
      providerMessageId: "m-1",
      reasonCode: "DELIVERY_007",
      status,
    });
  });

  test("a stop and a start name the phone they came from", () => {
    const read = (kind: "opt_in" | "opt_out") =>
      readSentEvent(JSON.stringify(sentContactEvent(kind, "+919999900001", AT, "rcs")));
    const said = { at: AT, channel: "rcs", phone: "+919999900001" };
    expect(read("opt_out")).toEqual({ ...said, kind: "stopped" });
    expect(read("opt_in")).toEqual({ ...said, kind: "agreed" });
  });

  test.each([
    "not json",
    "null",
    "[]",
    '{"field":"message"}',
    '{"field":"message","payload":{"message_id":"m-1","message_status":"RECEIVED","updated_at":"2026-12-01T06:00:00Z"}}',
    '{"field":"message","payload":{"message_id":"m-1","message_status":"SENT","updated_at":"later"}}',
    '{"field":"contact","event":"contact.help","payload":{"from":"+919999900001","channel":"sms"},"timestamp":"2026-12-01T06:00:00Z"}',
    '{"field":"link","payload":{}}',
  ])("%s is nothing we use", (body) => {
    expect(readSentEvent(body)).toBeNull();
  });
});
