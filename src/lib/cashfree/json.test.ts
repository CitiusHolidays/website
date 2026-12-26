import { describe, expect, test } from "bun:test";
import { parseCashfreeJson } from "./json";

describe("parseCashfreeJson", () => {
  test("keeps every digit of an id too long for a number", () => {
    expect(
      parseCashfreeJson('{"cf_payment_id": 12376123987612398761, "list": [-90071992547409931]}')
    ).toEqual({ cf_payment_id: "12376123987612398761", list: ["-90071992547409931"] });
  });

  test("leaves ordinary numbers and everything inside text alone", () => {
    const value = {
      "99999999999999999999": null,
      amount: 200.12,
      id: 9_007_199_254_740_991,
      note: 'said "12376123987612398761" \\ 99999999999999999999',
      tiny: 1.5e-7,
    };
    expect(parseCashfreeJson(JSON.stringify(value))).toEqual(value);
  });

  test.each(["", "{", "link_id=1&x=2", "{12376123987612398761: 1}"])("rejects %p", (text) => {
    expect(() => parseCashfreeJson(text)).toThrow(SyntaxError);
  });
});
