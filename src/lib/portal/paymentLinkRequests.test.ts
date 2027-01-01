import { afterEach, describe, expect, test } from "bun:test";
import { API_ROUTE_OBSERVABILITY } from "@/lib/observability/api-route-registry";
import { closedLinksNews, closeOutdatedLinks } from "./paymentLinkRequests";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const answering = (respond: () => Promise<Response>) => {
  const asked: string[] = [];
  globalThis.fetch = Object.assign(
    (url: RequestInfo | URL) => {
      asked.push(String(url));
      return respond();
    },
    { preconnect: originalFetch.preconnect }
  );
  return asked;
};

describe("ending payment links after an invoice's sums changed", () => {
  test("asks a route that the server knows, and reads what became of the links", async () => {
    const outcome = { closed: 1, paid: 0, stillOpen: 0 };
    const asked = answering(() => Promise.resolve(Response.json(outcome)));
    expect(await closeOutdatedLinks("invoice_1")).toEqual(outcome);
    expect(Object.keys(API_ROUTE_OBSERVABILITY)).toContain(asked[0] ?? "");
  });

  test("a failure is told, never passed over in silence", async () => {
    answering(() => Promise.resolve(new Response("<html>", { status: 500 })));
    expect(closedLinksNews(await closeOutdatedLinks("invoice_1"))?.act).toBe(true);
    answering(() => Promise.reject(new Error("offline")));
    expect(closedLinksNews(await closeOutdatedLinks("invoice_1"))?.act).toBe(true);
  });

  test("staff act only when a link may still be paid or was just paid", () => {
    const news = (closed: number, paid: number, stillOpen: number) =>
      closedLinksNews({ closed, paid, stillOpen });
    expect(news(0, 0, 0)).toBeNull();
    expect(news(1, 0, 0)?.act).toBe(false);
    expect(news(1, 1, 0)?.text).toContain("do not add them yourself");
    expect(news(1, 1, 1)?.text).toContain("Cancel link");
  });
});
