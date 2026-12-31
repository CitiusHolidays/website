import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { anyApi } from "convex/server";
import { fetchAuthMutation } from "./auth-server";

const collision = () =>
  Response.json(
    { code: "OptimisticConcurrencyControlFailure", message: "Documents read changed" },
    { status: 503 }
  );
const saved = () => Response.json({ logLines: [], status: "success", value: "saved" });
const refusal = () =>
  Response.json(
    {
      errorData: { code: "OptimisticConcurrencyControlFailure" },
      errorMessage: "PROFILE_IDENTITY_CONFLICT",
      status: "error",
    },
    { status: 560 }
  );
const overloaded = () => Response.json({ code: "Overloaded", message: "Busy" }, { status: 503 });

let network;
afterEach(() => network?.mockRestore());

/** Answers each request with the next reply, and reports how many were sent. */
async function sendWith(...replies) {
  let sent = 0;
  network = spyOn(globalThis, "fetch").mockImplementation(() => {
    const reply = replies[sent];
    sent += 1;
    return reply ? Promise.resolve(reply()) : Promise.reject(new Error("one request too many"));
  });
  const [result] = await Promise.allSettled([
    fetchAuthMutation(anyApi.authSync.syncMyPortalAccess, {}, { token: "token" }),
  ]);
  return { result, sent };
}

describe("A server call that collides with another write", () => {
  test("Is sent once more", async () => {
    expect(await sendWith(collision, saved)).toEqual({
      result: { status: "fulfilled", value: "saved" },
      sent: 2,
    });
  });

  test("Fails after the second collision", async () => {
    const { result, sent } = await sendWith(collision, collision);
    expect(result.status).toBe("rejected");
    expect(sent).toBe(2);
  });

  test.each([
    ["a refusal", refusal],
    ["another server error", overloaded],
  ])("Is not sent again after %s", async (_name, reply) => {
    const { result, sent } = await sendWith(reply);
    expect(result.status).toBe("rejected");
    expect(sent).toBe(1);
  });
});
