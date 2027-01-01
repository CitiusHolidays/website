/** The file types a passport may come as, told by the bytes and never by a name or a header. */
export type PassportFileType = "application/pdf" | "image/heic" | "image/jpeg" | "image/png";

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "mif1", "msf1"]);
/** A PDF may start with a little rubbish before its header. */
const PDF_HEADER_WITHIN = 1024;

function ascii(bytes: Uint8Array, from: number, to: number) {
  return String.fromCharCode(...bytes.subarray(from, to));
}

export function passportFileType(bytes: Uint8Array): PassportFileType | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (bytes[0] === 0x89 && ascii(bytes, 1, 4) === "PNG") {
    return "image/png";
  }
  if (ascii(bytes, 4, 8) === "ftyp" && HEIC_BRANDS.has(ascii(bytes, 8, 12))) {
    return "image/heic";
  }
  return ascii(bytes, 0, Math.min(bytes.length, PDF_HEADER_WITHIN)).includes("%PDF-")
    ? "application/pdf"
    : null;
}

const EXTENSIONS = new Map([
  ["application/pdf", ".pdf"],
  ["image/jpeg", ".jpg"],
  ["image/png", ".png"],
]);

export const passportFileExtension = (mimeType: string) => EXTENSIONS.get(mimeType) ?? "";

/** What the CRM calls a passport's file; the name it had on a phone or computer is never stored. */
export const passportFileName = (mimeType: string) => `Passport${passportFileExtension(mimeType)}`;
