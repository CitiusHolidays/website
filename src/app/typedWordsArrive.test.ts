import { afterEach, expect, mock, test } from "bun:test";

/** What a visitor typed must reach the place that keeps or answers it, each word in its own field. */
interface SentEmail {
  from: string;
  html: string;
  reply_to: string;
  text: string;
  to: string | string[];
}
const kept: Record<string, string>[] = [];
mock.module("@/lib/auth-server", () => ({
  fetchAuthMutation: (...[, fields]: [string, Record<string, string>]) => {
    kept.push(fields);
    return { email: "visitor@public.test", id: "user-1", ...fields };
  },
  fetchAuthQuery: () => ({ id: "user-1" }),
}));
const { PUT } = await import("./api/profile/route");
const { deliverContactEmail } = await import("@/lib/contact/deliverContactEmail");

const { fetch } = globalThis;
const key = process.env.RESEND_API_KEY;
afterEach(() => {
  globalThis.fetch = fetch;
  if (key === undefined) {
    delete process.env.RESEND_API_KEY;
  } else {
    process.env.RESEND_API_KEY = key;
  }
});

test("a profile keeps the name and the phone number, and shows them again", async () => {
  const fields = { name: "Asha Rao", phoneNumber: "+919800000001" };
  const answer = await PUT(
    new Request("http://localhost/api/profile", {
      body: JSON.stringify(fields),
      headers: { "Content-Type": "application/json", "Sec-Fetch-Site": "same-origin" },
      method: "PUT",
    })
  );
  expect(kept).toEqual([fields]);
  expect((await answer.json()).user).toMatchObject(fields);
});

test("an answer to a contact email goes to the visitor who wrote", async () => {
  process.env.RESEND_API_KEY = "re_made_up";
  const emails: SentEmail[] = [];
  globalThis.fetch = Object.assign(
    (_address: string | URL | Request, init?: RequestInit) => {
      emails.push(JSON.parse(String(init?.body)));
      return Promise.resolve(Response.json({ id: "email-1" }));
    },
    { preconnect: fetch.preconnect }
  );
  await deliverContactEmail({
    email: "visitor@public.test",
    from: "Citius <website@citius.test>",
    html: "<p>Eleven of us in May</p>",
    message: "Eleven of us in May",
    name: "Asha Rao",
    phone: "+919800000001",
    subject: "Baku",
    to: ["sales@citius.test", "desk@citius.test"],
  });
  expect(emails.map(({ reply_to }) => reply_to)).toEqual([
    "visitor@public.test",
    "visitor@public.test",
  ]);
  expect(emails.map(({ to }) => String(to))).toEqual(["sales@citius.test", "desk@citius.test"]);
  for (const { from, html, text } of emails) {
    expect(from).toBe("Citius <website@citius.test>");
    expect(html).toContain("Eleven of us in May");
    for (const words of ["Eleven of us in May", "Asha Rao", "+919800000001", "Baku"]) {
      expect(text).toContain(words);
    }
  }
});
