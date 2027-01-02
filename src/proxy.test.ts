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
