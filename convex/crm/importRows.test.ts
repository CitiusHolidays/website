import { describe, expect, test } from "bun:test";
import { chunkRows, mergeRoomSummaries, preparePassengerRows } from "./importRows";

describe("ImportRows", () => {
  test("Prepares public action rows for internal import without leaking sourceStatus", () => {
    const previousKey = process.env.ENCRYPTION_KEY;
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    try {
      const [prepared] = preparePassengerRows([
        {
          foodPreference: "Veg",
          fullName: "ANSHIKA AGARWAL",
          guestType: "Client",
          id: "Sheet1:2",
          importKey: "row-1",
          importKind: "passenger",
          passport: {
            dateOfBirth: "1987-07-26",
            expiryDate: "2036-02-11",
            issueDate: "2026-02-12",
            nationality: "INDIAN",
            number: "AK429734",
          },
          paymentType: "Company Paid",
          roomType: "Twin",
          sourceRowNumber: 2,
          sourceSheet: "Sheet1",
          sourceStatus: "CONFIRMED",
          visaRequired: true,
        },
      ]);

      expect(prepared).not.toHaveProperty("sourceStatus");
      expect(prepared).not.toHaveProperty("passport");
      expect(prepared).toMatchObject({
        passportExpiryDate: "2036-02-11",
        passportLastFour: "9734",
      });
      expect(prepared.passportNumberHash).toBeString();
      expect(prepared.encryptedPassportPayload).toBeString();
    } finally {
      if (previousKey === undefined) {
        delete process.env.ENCRYPTION_KEY;
      } else {
        process.env.ENCRYPTION_KEY = previousKey;
      }
    }
  });

  test("Treats parser UNKNOWN placeholders and blanks as no passport details", () => {
    const previousKey = process.env.ENCRYPTION_KEY;
    process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
    const row = (passport: Record<string, string>, index: number) => ({
      foodPreference: "Veg" as const,
      fullName: "BLANK GUEST",
      guestType: "Client" as const,
      id: `Passport:${index}`,
      importKey: `blank-${index}`,
      importKind: "passport" as const,
      passport: {
        dateOfBirth: "",
        expiryDate: "",
        issueDate: "",
        nationality: "UNKNOWN",
        number: "",
        ...passport,
      },
      paymentType: "Company Paid" as const,
      roomType: "Twin" as const,
      sourceRowNumber: index,
      sourceSheet: "Passport",
      visaRequired: false,
    });
    try {
      const [blank, lowerUnknown, real] = preparePassengerRows([
        row({}, 2),
        row({ nationality: "unknown" }, 3),
        row({ expiryDate: "15-Apr-2032", number: "X0000001" }, 4),
      ]);
      for (const empty of [blank, lowerUnknown]) {
        expect(empty?.encryptedPassportPayload).toBeUndefined();
        expect(empty?.passportContentFingerprint).toBeUndefined();
        expect(empty?.passportExpiryDate).toBeUndefined();
        expect(empty?.passportLastFour).toBeUndefined();
        expect(empty?.passportNumberHash).toBeUndefined();
      }
      expect(real?.encryptedPassportPayload).toBeString();
      expect(real?.passportExpiryDate).toBe("2032-04-15");
      expect(real?.passportLastFour).toBe("0001");
      expect(real?.passportNumberHash).toBeString();
    } finally {
      if (previousKey === undefined) {
        delete process.env.ENCRYPTION_KEY;
      } else {
        process.env.ENCRYPTION_KEY = previousKey;
      }
    }
  });

  test("Chunks rows and merges room summaries", () => {
    expect(chunkRows([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(mergeRoomSummaries({ Twin: 1 }, { Single: 1, Twin: 2 })).toEqual({
      Single: 1,
      Twin: 3,
    });
  });
});
