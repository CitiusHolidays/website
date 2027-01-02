import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { unstable_doesMiddlewareMatch as runsFor } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { RETURN_PATH_HEADER } from "@/lib/requestReturnPath";
import { config, proxy } from "./proxy";

const PORTAL = join(import.meta.dir, "app/portal");
const A_PAGE = /(?:^|\/)page\.[jt]sx?$/;
const A_VARIABLE = /\[[^\]]+\]/g;
const addresses = readdirSync(PORTAL, { recursive: true })
  .map(String)
  .filter((file) => A_PAGE.test(file))
  .map((file) => join("/portal", dirname(file)).replace(A_VARIABLE, "one"));

test("whoever is asked to sign in on a page of the workspace comes back to that page", () => {
  expect(addresses.length).toBeGreaterThan(20);
  for (const address of addresses) {
    const url = `https://www.citius.test${address}?open=one`;
    expect([address, runsFor({ config, url })]).toEqual([address, true]);
    const passedOn = proxy(new NextRequest(url)).headers;
    expect(passedOn.get(`x-middleware-request-${RETURN_PATH_HEADER}`)).toBe(`${address}?open=one`);
  }
});

const contact = (query: string) => `https://www.citius.test/contact${query}`;

test.each([
  ["?name=Asha&email=asha%40example.test&phone=&subject=&message=", ""],
  ["?company=&name=Asha&email=&phone=&subject=&message=", ""],
  ["?name=&email=asha%40example.test&message=&intent=mice-proposal", "?intent=mice-proposal"],
  ["?name=&email=&phone=9800000000&subject=&message=", ""],
  ["?name=&email=&phone=&subject=A+trip&message=", ""],
  ["?message=Two+people", ""],
])("An old Contact address is cleaned whichever field was filled in: %s", (query, left) => {
  const url = contact(query);
  expect(runsFor({ config, url })).toBe(true);
  expect(proxy(new NextRequest(url)).headers.get("location")).toBe(contact(left));
});

test.each([
  "",
  "?intent=mice-proposal",
  "?intent=pilgrimage-callback&destination=kailash",
  "?destination=bali&intent=trip-like-this",
  "?utm_source=mail",
])("A visit to Contact%s does not pass through here", (query) => {
  expect(runsFor({ config, url: contact(query) })).toBe(false);
});

test.each(["/", "/mice?name=Asha", "/sacred-bharat/places?search=Kashi"])(
  "Neither does %s",
  (path) => {
    expect(runsFor({ config, url: `https://www.citius.test${path}` })).toBe(false);
  }
);
