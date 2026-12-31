/** The private address of a stored scan. The server checks the caller on every read. */
export function passportScanUrl(travellerId: string) {
  return `/api/portal/files/passport/${encodeURIComponent(travellerId)}`;
}
