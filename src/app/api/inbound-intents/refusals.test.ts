import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { fromPartial } from "@total-typescript/shoehorn";
import type { JsonObject } from "@/lib/jsonValue";
import { handleInboundIntentRequest } from "./route";

type Options = NonNullable<Parameters<typeof handleInboundIntentRequest>[1]>;

const ENQUIRY = {
  clientName: "A Traveller",
  consent: true,
  contactEmail: "traveller@public.test",
  contactMobile: "+919800000001",
  destination: "Kerala",
  notes: "Eleven of us.",
  paxCount: 2,
  source: "Website",
  travelStartDate: "2027-05-12",
};
/** What a visitor, or a script, could send instead of each field. */
const WRONG = {
  clientName: ["", " ", "a".repeat(161), 7],
  consent: [false, "true", null],
  contactEmail: ["visitor", "a@b", `${"a".repeat(250)}@b.test`],
  contactMobile: ["call me", "12"],
  destination: ["a".repeat(241)],
  notes: ["a".repeat(5001)],
  paxCount: [0, -1, 1.5, 1001, "many"],
  sacredBharatContext: [{ entryPoint: "trail" }],
  source: ["", "Elsewhere", "Sacred Bharat"],
  travelStartDate: ["12/05/2027", "soon"],
  unheardOf: ["x"],
};

const environment = { ...process.env };
beforeAll(() => {
  Object.assign(process.env, {
    INBOUND_INTENT_GATEWAY_SECRET: "gateway",
    INBOUND_INTENT_RATE_LIMIT_SALT: "salt",
    NEXT_PUBLIC_CONVEX_URL: "https://made-up.convex.cloud",
    NODE_ENV: "test",
  });
});
afterAll(() => {
  process.env = environment;
});

/** Sends an enquiry and says how it was answered and how many reached the backend. */
async function send(enquiry: JsonObject, headers: Record<string, string> = {}) {
  let stored = 0;
  const { status } = await handleInboundIntentRequest(
    new Request("http://localhost/api/inbound-intents", {
      body: JSON.stringify({ ...enquiry, formLoadedAt: Date.now() - 4000 }),
      headers: { "Content-Type": "application/json", Origin: "http://localhost", ...headers },
      method: "POST",
    }),
    fromPartial<Options>({
      checkRateLimit: () => ({ allowed: true }),
      fetchMutationImpl: () => {
        stored += 1;
        return Promise.resolve({ intentId: "intent-1", status: "created" });
      },
      turnstileVerifier: () => Promise.resolve({ ok: true }),
    })
  );
  return { status, stored };
}

describe("An enquiry from the website", () => {
  test("is stored when it is right", async () => {
    const answer = await send(ENQUIRY);
    expect(answer.stored).toBe(1);
    expect(answer.status).toBeLessThan(300);
  });

  const cases = Object.entries(WRONG).flatMap(([field, values]) =>
    values.map((value) => ({ field, value }))
  );
  test.each(cases)("is refused and not stored with a wrong $field", async ({ field, value }) => {
    expect(await send({ ...ENQUIRY, [field]: value })).toEqual({ status: 400, stored: 0 });
  });

  test("is refused with a key longer than any of ours", async () => {
    expect(await send(ENQUIRY, { "idempotency-key": "k".repeat(129) })).toEqual({
      status: 400,
      stored: 0,
    });
  });
});
