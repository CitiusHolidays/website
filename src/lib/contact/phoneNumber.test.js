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
  "+65 6123 4567",
  " 98765 43210 ",
])("takes %s", (phone) => expect(isPhoneNumber(phone)).toBe(true));

test.each(["", "12345", "98765 43210 ext 4", "call me", "98765+43210", "1234567890123456"])(
  "refuses %p",
  (phone) => expect(isPhoneNumber(phone)).toBe(false)
);
