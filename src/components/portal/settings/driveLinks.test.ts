import { expect, test } from "bun:test";
import { driveFileUrl, driveFolderUrl } from "./driveLinks";

test("An id from Drive cannot change where its link goes", () => {
  expect(driveFileUrl("abc/def?x")).toBe("https://drive.google.com/file/d/abc%2Fdef%3Fx/view");
  expect(driveFolderUrl("../x")).toBe("https://drive.google.com/drive/folders/..%2Fx");
});
