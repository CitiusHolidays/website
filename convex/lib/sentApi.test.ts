import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { type FakeSent, fakeSent, type SentAnswer } from "../../test-helpers/fakeSent";
import {
  deleteSentContact,
  findSentContact,
  openSentContact,
  sendSentMessage,
  updateSentContact,
} from "./sentApi";
import { sentSettings } from "./sentSettings";

const PHONE = "+919999900001";
const TEMPLATE = "9ba7b840-9dad-11d1-80b4-00c04fd430c8";
const ENV = {
  SENT_DM_API_KEY: "test-only",
  SENT_TRIP_INVITE_TEMPLATE: TEMPLATE,
  SENT_WEBHOOK_SECRET: "whsec_dGVzdA==",
};

let sent: FakeSent;
let network: { mockRestore: () => void };
beforeEach(() => {
  sent = fakeSent();
  network = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (url: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const reply = sent.answer(String(url), init ?? {});
        return reply ? Promise.resolve(reply) : Promise.reject(new Error("Unexpected request"));
      },
      { preconnect: () => undefined }
    )
  );
});
afterEach(() => network.mockRestore());

const send = (env: Record<string, string> = {}, channel: "rcs" | "whatsapp" = "whatsapp") => {
  const settings = sentSettings({ ...ENV, ...env });
  if (!settings) {
    throw new Error("Settings are missing");
  }
  return sendSentMessage(settings, {
    channel,
    idempotencyKey: "citius-m1",
    parameters: { first_name: "Asha" },
    to: PHONE,
  });
};

describe("sending one message", () => {
  test("names one channel and one person, with the key and the template", async () => {
    expect(await send()).toEqual({ kind: "accepted", providerMessageId: sent.messages[0].id });
    expect(sent.requests).toEqual([
      {
        apiKey: "test-only",
        channel: ["whatsapp"],
        key: "citius-m1",
        template: { id: TEMPLATE, parameters: { first_name: "Asha" } },
        to: [PHONE],
      },
    ]);
  });

  test("the settings choose the sender, the template's short name and the sandbox", async () => {
    await send({
      SENT_SANDBOX: "True",
      SENT_TRIP_INVITE_TEMPLATE: "trip_invite",
      SENT_WHATSAPP_SENDER: "+910000000009",
    });
    expect(sent.requests[0]).toMatchObject({
      channels: { whatsapp: [{ from: ["+910000000009"] }] },
      sandbox: true,
      template: { slug: "trip_invite" },
    });
    await send({ SENT_SANDBOX: "false", SENT_WHATSAPP_SENDER: "+910000000009" }, "rcs");
    expect(sent.requests[1]).not.toHaveProperty("sandbox");
    expect(sent.requests[1]).not.toHaveProperty("channels");
  });

  test.each<[SentAnswer, object]>([
    ["lost", { kind: "unclear", reason: "no_answer" }],
    ["unreadable", { kind: "unclear", reason: "unreadable_answer" }],
    [
      { code: "INTERNAL_005", status: 503 },
      { kind: "unclear", reason: "INTERNAL_005" },
    ],
    [
      { code: "CONFLICT_001", status: 409 },
      { kind: "unclear", reason: "CONFLICT_001" },
    ],
    [
      { code: "CONFLICT_005", status: 422 },
      { kind: "unclear", reason: "CONFLICT_005" },
    ],
    [
      { code: "BUSINESS_012", status: 400 },
      { kind: "refused", reason: "BUSINESS_012" },
    ],
    [
      { code: "AUTH_002", status: 401 },
      { kind: "refused", reason: "AUTH_002" },
    ],
    [
      { code: `no to ${PHONE}`, status: 400 },
      { kind: "refused", reason: "http_400" },
    ],
    [
      { code: "BUSINESS_002", retryAfter: 7, status: 429 },
      { kind: "try_later", reason: "BUSINESS_002", retryAfterMs: 7000 },
    ],
    [
      { code: "BUSINESS_002", status: 429 },
      { kind: "refused", reason: "BUSINESS_002" },
    ],
    [
      { code: "BUSINESS_002", retryAfter: 300, status: 429 },
      { kind: "try_later", reason: "BUSINESS_002", retryAfterMs: 300_000 },
    ],
    [
      { code: "BUSINESS_002", retryAfter: 301, status: 429 },
      { kind: "refused", reason: "BUSINESS_002" },
    ],
  ])("%j", async (answer, outcome) => {
    sent.answers.push(answer);
    expect<object>(await send()).toEqual(outcome);
    expect(sent.requests).toHaveLength(1);
  });
});

test("only Node actions talk to Sent, where the repository already relies on timed-out requests", () => {
  const root = new URL("../", import.meta.url);
  const callers = readdirSync(root).filter(
    (name) =>
      name.endsWith(".ts") &&
      !name.includes(".integration.") &&
      readFileSync(new URL(name, root), "utf8").includes('from "./lib/sentApi"')
  );
  expect(callers.sort()).toEqual([
    "customerPhoneContactActions.ts",
    "customerPhoneMessageActions.ts",
  ]);
  for (const name of callers) {
    expect(readFileSync(new URL(name, root), "utf8")).toStartWith('"use node";');
  }
});

describe("settings", () => {
  test.each(Object.keys(ENV))("without %s nothing can be sent", (name) => {
    expect(sentSettings({ ...ENV, [name]: " " })).toBeNull();
  });
});

describe("contacts", () => {
  test("a new number is added, a known one found, and both can be removed", async () => {
    const id = await openSentContact("k", PHONE);
    expect(id).toBe([...sent.contacts.keys()][0]);
    expect(await openSentContact("k", PHONE)).toBe(id);
    expect(await updateSentContact("k", id ?? "", { channel: "rcs", optOut: true })).toEqual({
      optedOut: true,
    });
    expect([...sent.contacts.values()]).toEqual([
      { channel: "rcs", id: id ?? "", optOut: true, phone: PHONE },
    ]);
    expect(await deleteSentContact("k", id ?? "")).toBe(true);
    // Not there under this id: the number has to be looked up again before calling it gone.
    expect(await deleteSentContact("k", id ?? "")).toBe(false);
    expect(await findSentContact("k", PHONE)).toBeNull();
    expect(await updateSentContact("k", id ?? "", { channel: "rcs" })).toBeNull();
  });
});
