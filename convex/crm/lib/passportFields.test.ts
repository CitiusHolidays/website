import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  decryptPassportDetails,
  encryptPassportDetails,
  encryptPassportFields,
} from "../../lib/encryption";
import { decryptPassportPayloadJson } from "../../lib/passportPayloadCrypto";
import { knownPassportFields, type PassportFields } from "./passportFields";

const previousKey = process.env.ENCRYPTION_KEY;
beforeAll(() => {
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
});
afterAll(() => {
  if (previousKey === undefined) {
    Reflect.deleteProperty(process.env, "ENCRYPTION_KEY");
  } else {
    process.env.ENCRYPTION_KEY = previousKey;
  }
});

// Made-up values only.
const FULL: PassportFields = {
  dateOfBirth: "1990-01-01",
  expiryDate: "2033-01-01",
  issueDate: "2023-01-02",
  nationality: "UTO",
  number: "Z1234567",
  placeOfBirth: "UTOPIA NAGAR",
  placeOfIssue: "SPECIMEN PUR",
  sex: "F",
};

/** What each runtime reads back: Node actions, then queries and mutations. */
async function readBack(ciphertext: string) {
  const json = await decryptPassportPayloadJson(ciphertext);
  return [
    knownPassportFields({ ...decryptPassportDetails(ciphertext) }),
    json && knownPassportFields(json),
  ];
}

describe("encrypted passport fields", () => {
  test("every field survives in both runtimes", async () => {
    expect(await readBack(encryptPassportFields(FULL))).toEqual([FULL, FULL]);
  });

  test("a field nobody knows stays absent instead of becoming a placeholder", async () => {
    const some = { number: "Z1234567", sex: "X" };
    expect(await readBack(encryptPassportFields(some))).toEqual([some, some]);
    expect(await readBack(encryptPassportFields({}))).toEqual([{}, {}]);
  });

  test("a payload from before the passport check still opens", async () => {
    const { placeOfBirth: _birth, placeOfIssue: _issue, sex: _sex, ...before } = FULL;
    const old = encryptPassportDetails({
      dateOfBirth: "1990-01-01",
      expiryDate: "2033-01-01",
      issueDate: "2023-01-02",
      nationality: "UTO",
      number: "Z1234567",
    });
    expect(await readBack(old)).toEqual([before, before]);
  });
});
