import { isRuntimeString } from "../runtimeValues";
import { errorAsSent } from "./errorWords";

const DEFAULT_FILE_NAME = "download";
const DEFAULT_MIME_TYPE = "application/octet-stream";
const SAFE_MIME_TYPE = /^[a-z0-9!#$&^_.+*-]+\/[a-z0-9!#$&^_.+*-]+$/i;

function jsonResponse(payload, init = {}) {
  const headers = new Headers(init.headers);
  headers.set("Content-Type", "application/json");
  return new Response(JSON.stringify(payload), { ...init, headers });
}

function sanitizeFileName(fileName) {
  const cleaned = String(fileName || DEFAULT_FILE_NAME)
    .replace(/[\r\n\\"]/g, "_")
    .replace(/[^\w .,@()[\]-]/g, "_")
    .trim();
  return cleaned || DEFAULT_FILE_NAME;
}

function contentDisposition(fileName, disposition = "attachment") {
  const safeFileName = sanitizeFileName(fileName);
  return `${disposition}; filename="${safeFileName}"; filename*=UTF-8''${encodeURIComponent(safeFileName)}`;
}

export function sanitizeFileMimeType(mimeType) {
  const normalized = String(mimeType || "")
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  return SAFE_MIME_TYPE.test(normalized) ? normalized : DEFAULT_MIME_TYPE;
}

export function portalFileResponse(file, options = {}) {
  if (!(file?.base64 || file?.bytes)) {
    return jsonResponse({ error: "File not found" }, { status: 404 });
  }

  const body = file.bytes ? Buffer.from(file.bytes) : Buffer.from(file.base64, "base64");
  if (body.byteLength < 1) {
    return jsonResponse({ error: "File not found" }, { status: 404 });
  }
  const mimeType = sanitizeFileMimeType(file.mimeType);

  const headers = {
    "Cache-Control": "private, no-store, max-age=0",
    "Content-Disposition": contentDisposition(file.fileName, options.disposition),
    "Content-Length": String(body.byteLength),
    "Content-Type": mimeType,
    "X-Content-Type-Options": "nosniff",
  };
  // Opt-in browser caching for small previews: this browser only (never a
  // shared cache), and keyed to the signed-in cookie so another login on the
  // same browser fetches its own copy.
  if (Number.isSafeInteger(options.privateCacheSeconds) && options.privateCacheSeconds > 0) {
    headers["Cache-Control"] = `private, max-age=${options.privateCacheSeconds}`;
    headers.Vary = "Cookie";
  }
  return new Response(body, { headers, status: 200 });
}

export function portalFileErrorResponse(error) {
  const data = error?.data;
  if (data?.code === "PORTAL_FILE_RATE_LIMITED") {
    const retryAfterSeconds = Math.max(1, Number(data.retryAfterSeconds) || 1);
    return jsonResponse(
      { error: "Too many file downloads. Please wait a minute and try again." },
      {
        headers: { "Retry-After": String(retryAfterSeconds) },
        status: 429,
      }
    );
  }
  const message = isRuntimeString(data) ? data : error?.message || "Unable to access file";
  let status = 500;
  if (message === "FORBIDDEN" || message.includes("UNAUTHORIZED")) {
    status = 403;
  } else if (message.includes("not found") || message.includes("not available")) {
    status = 404;
  }
  return jsonResponse({ error: errorAsSent(error) ?? "Unable to access file" }, { status });
}
