import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { CUSTOMER_PAYMENT_REFUSALS } from "@convex/lib/customerPaymentCodes";

const ROW = /^\| `([a-z_]+)` \| (\d{3}) \|/gm;

test("the documented list has every code a page or the app can be given, with its status", () => {
  const doc = readFileSync(resolve(import.meta.dir, "../../../docs/CUSTOMER_PAYMENTS.md"), "utf8");
  const documented = [...doc.matchAll(ROW)].map(([, code, status]) => [code, Number(status)]);
  const known = Object.entries(CUSTOMER_PAYMENT_REFUSALS).map(([code, { status }]) => [
    code,
    status,
  ]);
  expect(Object.fromEntries(documented)).toEqual(Object.fromEntries(known));
  expect(documented).toHaveLength(known.length);
});
