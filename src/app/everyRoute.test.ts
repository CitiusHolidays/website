import { beforeEach, describe, expect, mock, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fromAny } from "@total-typescript/shoehorn";
import { type FunctionReference, getFunctionName } from "convex/server";
import { ConvexError } from "convex/values";

/**
 * Every web address the app answers, read from the folders. Those for people who are signed in are
 * asked by somebody who is not, and by a page of another website. Those for visitors get an order
 * with nothing in it. A new address is asked too, without a line here.
 */
const HERE = import.meta.dir;
const SITE = "https://www.citius.test";
const SECRET = "made-up-secret-for-tests-0123456789";
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const;
const PRIVATE = /^\/api\/(?:account|portal|profile)(?:\/|$)/;
const ROUTE_FILE = /\/route\.[jt]s$/;
const FOLDER_ONLY = /\/\([^)]+\)/g;
const PLACEHOLDER = /\[[^\]]+\]/g;
/** Refused before anything is done: badly asked, not signed in, or not allowed. */
const SENT_AWAY = new Set([400, 401, 403]);

type Handler = (
  request: Request,
  context: { params: Promise<object> }
) => Promise<Response> | Response;

let token: string | null = null;
const asked: string[] = [];
/**
 * Addresses that another website or service may call: each says no in its own way. Every other one
 * answers 403 to a page that is not ours, before it reads what was sent.
 */
const FOR_OTHERS = new Map([
  ["/api/contact", 410],
  ["/api/csp-report", 415],
  // Reads nothing of what it gets, and leads back to a page of ours.
  ["/api/early-form", 303],
  ["/api/revalidate", 503],
  ["/api/tour-feedback/[operation]", 404],
  ["/api/webhooks/cashfree", 401],
]);
/** The backend as it answers somebody without a session. */
const refuse = mock((reference: FunctionReference<"query">) => {
  const name = getFunctionName(reference);
  asked.push(name);
  return name === "auth:getCurrentUser"
    ? Promise.resolve(null)
    : Promise.reject(new ConvexError("FORBIDDEN"));
});

mock.module("@/lib/auth-server", () => ({
  fetchAuthAction: refuse,
  fetchAuthMutation: refuse,
  fetchAuthQuery: refuse,
  fetchConvexTokenFromHeaders: () => Promise.resolve(token),
  getToken: () => Promise.resolve(token),
  resolveTrustedAppOrigin: () => SITE,
}));
mock.module("convex/nextjs", () => ({
  fetchAction: refuse,
  fetchMutation: refuse,
  fetchQuery: refuse,
}));

const routes = readdirSync(HERE, { recursive: true })
  .map(String)
  .filter((file) => ROUTE_FILE.test(file))
  .map((file) => ({ address: `/${file}`.replace(ROUTE_FILE, "").replace(FOLDER_ONLY, ""), file }))
  .sort((left, right) => left.address.localeCompare(right.address));
const forPeople = routes.filter(({ address }) => PRIVATE.test(address));
/** Open to visitors. Signing in is answered by the sign-in library. */
const forVisitors = routes.filter(
  ({ address }) => !(PRIVATE.test(address) || address === "/api/auth/[...all]")
);

async function answers(
  { address, file }: (typeof routes)[number],
  from: Record<string, string>,
  methods: readonly string[]
) {
  const route = fromAny<Partial<Record<string, Handler>>, unknown>(await import(join(HERE, file)));
  return await Promise.all(
    methods.flatMap((method) => {
      const handle = route[method];
      if (!handle) {
        return [];
      }
      const request = new Request(`${SITE}${address.replace(PLACEHOLDER, "made-up")}`, {
        body: method === "GET" ? undefined : JSON.stringify({ confirmation: "DELETE" }),
        headers: { "content-type": "application/json", ...from },
        method,
      });
      const params = new Proxy({}, { get: () => "made-up" });
      return [
        Promise.resolve(handle(request, { params: Promise.resolve(params) })).then(
          ({ status }) => ({ method, status })
        ),
      ];
    })
  );
}

beforeEach(() => {
  token = null;
  asked.length = 0;
  Object.assign(process.env, {
    BETTER_AUTH_URL: SITE,
    CASHFREE_CLIENT_ID: "made-up",
    CASHFREE_CLIENT_SECRET: "made-up",
    CASHFREE_ENVIRONMENT: "sandbox",
    NEXT_PUBLIC_APP_URL: SITE,
    NEXT_PUBLIC_CONVEX_URL: "https://made-up.convex.cloud",
    // The site is only strict about where a request comes from in production.
    NODE_ENV: "production",
    OFFICE_CHECK_IN_GATEWAY_SECRET: SECRET,
    PAYMENT_MUTATION_SECRET: SECRET,
    SITE_URL: SITE,
  });
});

describe("every web address for people who are signed in", () => {
  for (const route of forPeople) {
    test(`${route.address} sends a signed-out visitor away`, async () => {
      const from = { origin: SITE, "sec-fetch-site": "same-origin" };
      const found = await answers(route, from, METHODS);
      expect(found.length).toBeGreaterThan(0);
      expect(found.filter(({ status }) => !SENT_AWAY.has(status))).toEqual([]);
    });

    test(`${route.address} takes no order from another website`, async () => {
      token = "signed-in";
      const from = { origin: "https://elsewhere.test", "sec-fetch-site": "cross-site" };
      // Reading is safe: a browser never shows another site the answer.
      const orders = await answers(route, from, METHODS.slice(1));
      expect(orders.filter(({ status }) => !SENT_AWAY.has(status))).toEqual([]);
      expect(asked).toEqual([]);
    });
  }
});

describe("every web address for visitors", () => {
  for (const route of forVisitors) {
    test(`${route.address} does nothing with an order that has nothing in it`, async () => {
      const from = { origin: SITE, "sec-fetch-site": "same-origin" };
      const found = await answers(route, from, METHODS.slice(1));
      const no = FOR_OTHERS.get(route.address);
      expect(found.filter(({ status }) => status < 400 && status !== no)).toEqual([]);
      expect(asked).toEqual([]);
    });

    test(`${route.address} takes no order from another website`, async () => {
      const from = { origin: "https://elsewhere.test", "sec-fetch-site": "cross-site" };
      const orders = await answers(route, from, METHODS.slice(1));
      const no = FOR_OTHERS.get(route.address) ?? 403;
      expect(orders.map(({ status }) => status)).toEqual(orders.map(() => no));
      expect(asked).toEqual([]);
    });

    test(`${route.address} answers a visitor who only looks`, async () => {
      const found = await answers(route, {}, ["GET"]);
      expect(found.filter(({ status }) => status >= 500 && status !== 503)).toEqual([]);
    });
  }
});
