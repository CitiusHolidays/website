import { api } from "@convex/_generated/api";
import { getFunctionName } from "convex/server";
import { ConvexError, convexToJson } from "convex/values";
import { authClient } from "@/lib/auth-client";

/** Whose photo it is: the whole Job Card's, one Travel Batch's, or a destination page's. */
export type PhotoOwner =
  | { destinationGuideId: string }
  | { jobCardId: string; travelBatchId?: string };

/** The connection ended before the server answered. */
export class CutOffError extends Error {}

/** The server ran the upload and refused it. */
const REFUSED = 560;

interface Answer {
  errorData?: string;
  errorMessage?: string;
  status: "error" | "success";
}

/**
 * Calls the upload over HTTP. `useAction` sends it down the page's one live connection, which
 * cannot say how far it is, cannot be stopped and holds up every other change behind it.
 */
export async function sendPhoto({
  file,
  onProgress,
  owner,
  signal,
}: {
  file: Blob;
  /** From 0 to 1. At 1 the whole file is with the server, which still has to look at it. */
  onProgress: (sent: number) => void;
  owner: PhotoOwner;
  signal: AbortSignal;
}): Promise<void> {
  const [bytes, { data }] = await Promise.all([file.arrayBuffer(), authClient.convex.token()]);
  signal.throwIfAborted();
  if (!data?.token) {
    throw new CutOffError();
  }
  const answer = await post({
    body: JSON.stringify({
      args: [convexToJson({ ...owner, bytes })],
      format: "convex_encoded_json",
      path: getFunctionName(api.crm.tripPhotoActions.upload),
    }),
    onProgress,
    signal,
    token: data.token,
  });
  if (answer.status !== "success") {
    throw answer.errorData === undefined
      ? new Error("The photo was not saved. Try again.")
      : new ConvexError(answer.errorData);
  }
}

function post({
  body,
  onProgress,
  signal,
  token,
}: {
  body: string;
  onProgress: (sent: number) => void;
  signal: AbortSignal;
  token: string;
}) {
  return new Promise<Answer>((resolve, reject) => {
    const request = new XMLHttpRequest();
    const cutOff = () => reject(new CutOffError());
    request.open("POST", `${process.env.NEXT_PUBLIC_CONVEX_URL}/api/action`);
    request.setRequestHeader("Authorization", `Bearer ${token}`);
    request.setRequestHeader("Content-Type", "application/json");
    request.responseType = "json";
    request.upload.addEventListener("progress", ({ lengthComputable, loaded, total }) => {
      if (lengthComputable && loaded < total) {
        onProgress(loaded / total);
      }
    });
    request.upload.addEventListener("load", () => onProgress(1));
    request.addEventListener("load", () => {
      if ((request.status === 200 || request.status === REFUSED) && request.response) {
        // SAFETY: these two answers of Convex's HTTP API always have this shape.
        resolve(request.response as Answer);
      } else {
        cutOff();
      }
    });
    request.addEventListener("error", cutOff);
    request.addEventListener("abort", cutOff);
    const stop = () => request.abort();
    // A request whose line is gone can hang for minutes before the browser gives it up.
    window.addEventListener("offline", stop);
    signal.addEventListener("abort", stop);
    request.addEventListener("loadend", () => {
      window.removeEventListener("offline", stop);
      signal.removeEventListener("abort", stop);
    });
    request.send(body);
  });
}
