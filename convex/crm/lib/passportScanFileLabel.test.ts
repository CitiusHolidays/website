import { describe, expect, test } from "bun:test";
import { redactedFileLabel } from "./passportScanFileLabel";

// Synthetic file names only.
describe("Passport Name Scan file labels", () => {
  test("keeps a plain name so staff can tell files apart", () => {
    expect(redactedFileLabel("Asha Verma passport.jpg", 80)).toBe("Asha Verma passport.jpg");
  });

  test("masks passport numbers and other digit runs of four or more", () => {
    expect(redactedFileLabel("Z1234567 Asha.png", 80)).toBe("Z• Asha.png");
    expect(redactedFileLabel("scan 2026 Asha.pdf", 80)).toBe("scan • Asha.pdf");
    expect(redactedFileLabel("page 12 of 3.pdf", 80)).toBe("page 12 of 3.pdf");
  });

  test("masks numeric and month-name dates", () => {
    expect(redactedFileLabel("Asha 01-01-90.jpg", 80)).toBe("Asha •.jpg");
    expect(redactedFileLabel("Asha 1/1/90.jpg", 80)).toBe("Asha •.jpg");
    expect(redactedFileLabel("Asha 01JAN1990.jpg", 80)).toBe("Asha •.jpg");
    expect(redactedFileLabel("Asha 1 March 90.jpg", 80)).toBe("Asha •.jpg");
  });

  test("masks MRZ-like text", () => {
    expect(redactedFileLabel("P<INDVERMA<<ASHA<<<<.jpg", 80)).toBe("•");
    expect(redactedFileLabel("Asha P<INDVERMA<<ASHA.jpg", 80)).toBe("Asha •");
  });

  test("truncates after redaction and never returns an empty label", () => {
    expect([...redactedFileLabel(`${"a".repeat(100)}.jpg`, 80)]).toHaveLength(80);
    expect(redactedFileLabel("   ", 80)).toBe("Untitled file");
  });
});
