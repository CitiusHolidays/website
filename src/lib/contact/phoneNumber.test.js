import { expect, test } from "bun:test";
import { isPhoneNumber } from "./phoneNumber";

test.each([
  "9876543210",
  "98765 43210",
  "+91 98765 43210",
  "+91-98765-43210",
  "09876543210",
  "033 2465 1234",
  "+971 50 123 4567",
  "+1 (555) 123-4567",
  "(555) 123-4567",
  "+65 6123 4567",
  " 98765 43210 ",
])("takes %s", (phone) => expect(isPhoneNumber(phone)).toBe(true));

test.each([
  "",
  "12345",
  "123456",
  "1234567890123456",
  "98765 43210 ext 4",
  "call me",
  "98765+43210",
  ".9876543210",
  "-9876543210",
  "98765\n43210",
  "98765\r43210",
  "98765\t43210",
])("refuses %p", (phone) => expect(isPhoneNumber(phone)).toBe(false));

test("caps the total length and refuses oversized padded numbers", () => {
  const atLimit = `1${" ".repeat(43)}234567`;
  expect(atLimit).toHaveLength(50);
  expect(isPhoneNumber(atLimit)).toBe(true);
  expect(isPhoneNumber(`${atLimit}0`)).toBe(false);
  expect(isPhoneNumber(`1${" ".repeat(10_000)}234567`)).toBe(false);
  expect(isPhoneNumber(`1${".".repeat(55)}234567`)).toBe(false);
});
