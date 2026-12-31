import { expect, test } from "bun:test";
import { withoutNames } from "./lostFiles";

const file = (id: string, name: string) => ({ at: 1, id, name, trip: "trip1", why: "" });

test("one lost file goes for each file of its name that is dropped again", () => {
  const list = [file("1", "image.jpg"), file("2", "image.jpg"), file("3", "asha.pdf")];
  expect(withoutNames(list, ["image.jpg", "new.pdf"]).map(({ id }) => id)).toEqual(["2", "3"]);
  expect(withoutNames(list, ["asha.pdf", "image.jpg", "image.jpg"])).toEqual([]);
});
