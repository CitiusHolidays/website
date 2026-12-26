import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { PORTAL_FILE_DOWNLOAD_LIMIT } from "@convex/crm/lib/portalFileDownloadPolicy";

const CONVEX_SITE = "https://files-test.convex.site";
const environment = {
  BETTER_AUTH_URL: "http://localhost:3000",
  NEXT_PUBLIC_APP_URL: "http://localhost:3000",
  NEXT_PUBLIC_CONVEX_SITE_URL: CONVEX_SITE,
  NEXT_PUBLIC_CONVEX_URL: "https://files-test.convex.cloud",
  SITE_URL: "http://localhost:3000",
};
const before = Object.fromEntries(Object.keys(environment).map((key) => [key, process.env[key]]));
Object.assign(process.env, environment);

const SESSION_PATTERN = /better-auth\.session_token=([^;]+)/;
const tokenFor = (person: string) =>
  `header.${Buffer.from(JSON.stringify({ sub: person })).toString("base64url")}.signature`;
const people = ["counted", "limited", "spared"];
const tokens = new Map(people.map((person) => [person, tokenFor(person)]));

let requestHeaders = new Headers();
let asked: { path: string; token: string | null }[] = [];

mock.module("next/headers", () => ({ headers: async () => requestHeaders }));

/** Stands in for Convex: a token for a known session, and a file only for a token it gave out. */
const convex = mock((input: Request | URL | string, init?: RequestInit) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const headers = new Headers(init?.headers);
  asked.push({ path: url.pathname, token: headers.get("authorization") });
  if (url.origin === CONVEX_SITE) {
    const token = tokens.get(SESSION_PATTERN.exec(headers.get("cookie") ?? "")?.[1] ?? "");
    return Promise.resolve(token ? Response.json({ token }) : new Response(null, { status: 401 }));
  }
  const known = [...tokens.values()].some(
    (token) => headers.get("authorization") === `Bearer ${token}`
  );
  return Promise.resolve(
    Response.json(
      known
        ? {
            logLines: [],
            status: "success",
            value: { base64: "aGVsbG8=", fileName: "plan.txt", mimeType: "text/plain" },
          }
        : { errorData: "FORBIDDEN", errorMessage: "FORBIDDEN", logLines: [], status: "error" }
    )
  );
});
const realFetch = globalThis.fetch;
globalThis.fetch = Object.assign(convex, { preconnect: realFetch.preconnect });

const { GET } = await import("./route");

async function download() {
  const response = await GET(new Request("http://localhost:3000/api/portal/files/commercial/f1"), {
    params: Promise.resolve({ fileId: "f1" }),
  });
  return response.status;
}
const downloads = (count: number) => Promise.all(Array.from({ length: count }, download));
const signedInAs = (person: string) =>
  new Headers({ cookie: `better-auth.session_token=${person}` });

beforeEach(() => {
  asked = [];
  requestHeaders = new Headers();
});

afterAll(() => {
  globalThis.fetch = realFetch;
  for (const [key, value] of Object.entries(before)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe("Portal file download", () => {
  test("Asks Convex twice: for the token and for the file", async () => {
    requestHeaders = signedInAs("counted");

    expect(await download()).toBe(200);
    expect(asked.map(({ path }) => path)).toEqual(["/api/auth/convex/token", "/api/action"]);
  });

  test("Refuses the download over the limit before it asks for the file", async () => {
    requestHeaders = signedInAs("limited");
    const allowed = await downloads(PORTAL_FILE_DOWNLOAD_LIMIT);
    asked = [];

    expect(new Set(allowed)).toEqual(new Set([200]));
    expect(await download()).toBe(429);
    expect(asked.map(({ path }) => path)).toEqual(["/api/auth/convex/token"]);
  });

  test("Gives a forged token nothing, and it spends nobody else's limit", async () => {
    const forged = tokenFor("spared");
    requestHeaders = new Headers({
      authorization: `Bearer ${forged}`,
      cookie: `better-auth.convex_jwt=${forged}`,
    });
    const refused = await downloads(PORTAL_FILE_DOWNLOAD_LIMIT + 1);

    expect(new Set(refused)).toEqual(new Set([403]));
    expect(asked.every(({ token }) => token === null)).toBe(true);

    requestHeaders = signedInAs("spared");
    expect(new Set(await downloads(PORTAL_FILE_DOWNLOAD_LIMIT))).toEqual(new Set([200]));
  });
});
