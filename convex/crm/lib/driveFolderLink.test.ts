import { describe, expect, test } from "bun:test";
import { parseDriveFolderId } from "./driveFolderLink";

const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz_-0123";

describe("parseDriveFolderId", () => {
  test.each([
    [ID],
    [`  ${ID}  `],
    [`https://drive.google.com/drive/folders/${ID}`],
    [`https://drive.google.com/drive/folders/${ID}?usp=sharing`],
    [`https://drive.google.com/drive/folders/${ID}?usp=drive_link&resourcekey=0-abc`],
    [`https://drive.google.com/drive/u/0/folders/${ID}`],
    [`https://drive.google.com/drive/u/2/folders/${ID}/`],
    [`https://drive.google.com/drive/mobile/folders/${ID}`],
    [`drive.google.com/drive/folders/${ID}`],
    [`https://drive.google.com/open?id=${ID}`],
    [`https://drive.google.com/folderview?id=${ID}`],
    [`https://DRIVE.GOOGLE.COM/drive/folders/${ID}#anchor`],
  ])("reads the folder ID from %s", (input) => {
    expect(parseDriveFolderId(input)).toBe(ID);
  });

  test("reads a shared drive root ID", () => {
    expect(parseDriveFolderId("https://drive.google.com/drive/folders/0AbCdEfGhIjKlUk9PVA")).toBe(
      "0AbCdEfGhIjKlUk9PVA"
    );
  });

  test.each([
    [""],
    ["   "],
    ["not a link"],
    ["short"],
    [`https://drive.google.com/file/d/${ID}/view`],
    [`https://docs.google.com/document/d/${ID}/edit`],
    [`https://example.com/drive/folders/${ID}`],
    [`https://drive.google.com.evil.example/drive/folders/${ID}`],
    [`https://drive.google.com/drive/folders/${ID.slice(0, 5)}`],
    ["https://drive.google.com/drive/my-drive"],
    [`https://drive.google.com/uc?id=${ID}`],
    [`${ID}/../x`],
    ["javascript:alert(1)"],
  ])("refuses %s", (input) => {
    expect(parseDriveFolderId(input)).toBeNull();
  });
});
