import { expect, test } from "bun:test";
import type { Id } from "@convex/_generated/dataModel";
import { fromPartial } from "@total-typescript/shoehorn";
import { tripsInWords } from "./PhoneMessagesChoice";

const trip = (destination: string, startDate: string, groupName = "Example Textiles") => ({
  destination,
  groupName,
  startDate,
  travellerId: fromPartial<Id<"travellers">>("t"),
});

test("a yes names the trips it is for", () => {
  const baku = trip("Baku", "2027-02-14");
  expect(tripsInWords([baku])).toBe("my trip to Baku (14 Feb 2027)");
  expect(tripsInWords([baku, trip("Goa", "")])).toBe("my trips to Baku (14 Feb 2027) and Goa");
  const alike = trip("Baku", "2027-02-14", "Example Outfitters");
  expect(tripsInWords([alike], [baku, alike])).toBe(
    "my trip to Baku (14 Feb 2027, Example Outfitters)"
  );
  expect(tripsInWords([trip("", "")])).toBe("my trip");
});
