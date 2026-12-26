import {
  classifyDocumentPreview,
  type DocumentPreviewKind,
  documentPreviewRolloutAllows,
  fileNameFromContentDisposition,
  portalFilePreviewUrl,
} from "@/lib/portal/documentPreview";
import { isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";
import { passportScanUrl } from "./passportScan";

/** A passport scan for the check, by the same private address and viewer as Decrypt & View. */
export interface PassportScanFile {
  bytes: ArrayBuffer;
  fileName: string;
  kind: DocumentPreviewKind;
  mimeType: string;
}

export type PassportScanAnswer =
  | { file: PassportScanFile; status: "ready" }
  | { message: string; status: "failed" };

const PREPARING_POLL_MS = 1500;
const NOT_SHOWN = "The scan could not be shown here. Try again, or use Decrypt & View in the list.";
const NOT_HERE =
  "Scans cannot be shown beside the details here. Use Decrypt & View in the list, then come back.";

function wait(delay: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, delay);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
}

/** What the file route says instead of a file: that it is still on its way, or why there is none. */
async function readNotice(response: Response) {
  const notice: object | null = await response.json();
  const { error, status } = {
    error: isRuntimeObject(notice) && "error" in notice ? notice.error : "",
    status: isRuntimeObject(notice) && "status" in notice ? notice.status : "",
  };
  return {
    message: isRuntimeString(error) ? error : "",
    preparing: response.status === 202 || status === "preparing",
  };
}

async function requestScan(url: string, signal: AbortSignal): Promise<PassportScanAnswer> {
  const response = await fetch(url, { cache: "no-store", credentials: "same-origin", signal });
  const [mimeType = ""] = (response.headers.get("Content-Type") ?? "").split(";", 1);
  if (mimeType === "application/json") {
    const { message, preparing } = await readNotice(response);
    if (preparing) {
      await wait(PREPARING_POLL_MS, signal);
      return requestScan(url, signal);
    }
    return { message: message || NOT_SHOWN, status: "failed" };
  }
  const bytes = response.ok ? await response.arrayBuffer() : new ArrayBuffer(0);
  if (bytes.byteLength === 0) {
    return { message: NOT_SHOWN, status: "failed" };
  }
  const fileName =
    fileNameFromContentDisposition(response.headers.get("Content-Disposition")) ?? "passport scan";
  return {
    file: { bytes, fileName, kind: classifyDocumentPreview({ fileName, mimeType }), mimeType },
    status: "ready",
  };
}

/** Reads one traveller's scan into memory. Rejects only when `signal` stops it. */
export async function loadPassportScan(
  travellerId: string,
  signal: AbortSignal
): Promise<PassportScanAnswer> {
  const sourceUrl = passportScanUrl(travellerId);
  if (!documentPreviewRolloutAllows({ sourceUrl })) {
    return { message: NOT_HERE, status: "failed" };
  }
  try {
    return await requestScan(portalFilePreviewUrl(sourceUrl), signal);
  } catch (error) {
    if (signal.aborted) {
      throw error;
    }
    return { message: NOT_SHOWN, status: "failed" };
  }
}
