import { authClient } from "@/lib/auth-client";
import { isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";

/** What the server takes, and Drive's reader after it. */
const MAX_PICTURE_BYTES = 10 * 1024 * 1024;
export const PICTURE_TYPES =
  ".pdf,.jpg,.jpeg,.png,.heic,.heif,application/pdf,image/jpeg,image/png,image/heic,image/heif";
const TRAILING_SLASH = /\/$/;
const NOT_SENT = "The file did not arrive. Check the connection and try again.";

/** The server says what is wrong with the file; whatever else came back is a failed upload. */
async function refusalOf(response: Response) {
  const answer: object | null = await response.json();
  return isRuntimeObject(answer) && "message" in answer && isRuntimeString(answer.message)
    ? answer.message
    : NOT_SENT;
}

/**
 * Sends one passport picture for one traveller straight to the backend, which encrypts it before it
 * stores anything. The file's name is not sent. Returns what went wrong, or an empty text.
 */
export async function sendPassportPicture(file: File, travellerId: string) {
  if (file.size > MAX_PICTURE_BYTES) {
    return "This file is over 10 MB. Upload a smaller one.";
  }
  try {
    const { data } = await authClient.convex.token();
    const site = (process.env.NEXT_PUBLIC_CONVEX_SITE_URL ?? "").replace(TRAILING_SLASH, "");
    const response = await fetch(`${site}/portal/traveller-passport`, {
      body: file,
      headers: {
        Authorization: `Bearer ${data?.token ?? ""}`,
        "Content-Type": "application/octet-stream",
        "X-Traveller-Id": travellerId,
      },
      method: "POST",
    });
    return response.ok ? "" : await refusalOf(response);
  } catch {
    return NOT_SENT;
  }
}
