import { Option, Schema } from "effect";
import { propertiesWhen } from "../../lib/runtimeValues";
import { thisServer } from "./driveServer";

/**
 * The only code that talks to Google for the Passport Name Scan: OAuth for the dedicated CRM
 * Google account and the handful of Drive v3 REST calls the scan needs. Every function takes the
 * `fetch` to use, so tests run it against a fake Google without network access.
 *
 * Nothing here logs, and errors carry a content-free code only: never a token, file name, OCR
 * text or Google's response body.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const GOOGLE_DRIVE_SCOPES = [
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/drive.file",
] as const;

/** The Convex HTTP route Google redirects to; register `<CONVEX_SITE_URL>` + this path. */
export const GOOGLE_DRIVE_CALLBACK_PATH = "/google-drive/oauth/callback";

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const DRIVE_URL = "https://www.googleapis.com/drive/v3";
export const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
export const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";
const GOOGLE_DOC_MIME_TYPE = "application/vnd.google-apps.document";
const OCR_LANGUAGE = "en";
const TEMP_DOC_NAME = "citius-passport-name-scan-temp";
const LIST_PAGE_SIZE = 100;
// The cap is 300 files, so three pages of 100; the rest is slack for folders and shortcuts.
const MAX_LIST_PAGES = 5;
const DELETE_ATTEMPTS = 3;
/** Every request to Google is aborted after this long. */
export const GOOGLE_REQUEST_TIMEOUT_MS = 20_000;
/** Drive OCR is refused for a source file larger than this, before any download. */
export const MAX_OCR_SOURCE_BYTES = 10 * 1024 * 1024;
/**
 * Exported OCR text larger than this is refused rather than parsed: a passport page is a few KB
 * of text, and the name parser should never see megabytes.
 */
export const MAX_OCR_TEXT_BYTES = 256 * 1024;
/** A listing page larger than this is refused rather than parsed. */
export const MAX_LISTING_PAGE_BYTES = 1024 * 1024;

/** Drive OCR reads these (Google Drive Help, "Convert PDF and photo files to text"). */
export const DRIVE_OCR_MIME_TYPES = new Set([
  "application/pdf",
  "image/gif",
  "image/jpeg",
  "image/png",
]);

export type GoogleDriveFailure =
  | "file_not_accessible"
  | "folder_not_found"
  | "google_unavailable"
  | "insufficient_scope"
  | "invalid_grant"
  | "listing_incomplete"
  | "not_a_folder"
  | "ocr_failed"
  | "rate_limited"
  | "too_large_for_drive_ocr"
  | "unauthorized"
  | "unexpected_response";

export class GoogleDriveError extends Error {
  readonly code: GoogleDriveFailure;

  constructor(code: GoogleDriveFailure, options?: { cause?: unknown }) {
    super(`Google Drive request failed: ${code}`);
    this.code = code;
    this.name = "GoogleDriveError";
    // The Convex runtime's type library predates Error's `cause` option, so set it directly.
    if (options && "cause" in options) {
      Object.defineProperty(this, "cause", { configurable: true, value: options.cause });
    }
  }
}

const RATE_LIMIT_REASONS = new Set([
  "dailyLimitExceeded",
  "quotaExceeded",
  "rateLimitExceeded",
  "userRateLimitExceeded",
]);
const NO_FILE_ACCESS_REASONS = new Set([
  "appNotAuthorizedToFile",
  "cannotCopyFile",
  "forbidden",
  "insufficientFilePermissions",
]);
const TOO_LARGE_MESSAGE = /request too large|too large/i;

/**
 * Wraps a `fetch` so every request carries an AbortSignal that fires after `timeoutMs`, covering
 * the response body too. A request that times out surfaces as `google_unavailable`, never a hang.
 */
export function withRequestTimeout(
  fetchImpl: FetchLike,
  timeoutMs: number = GOOGLE_REQUEST_TIMEOUT_MS
): FetchLike {
  return async (input, init) => {
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      return await fetchImpl(input, { ...init, signal });
    } catch (error) {
      if (signal.aborted) {
        throw new GoogleDriveError("google_unavailable", { cause: error });
      }
      throw error;
    }
  };
}

/*
 * Google's JSON is decoded here, at the boundary, into the few fields the scan uses. Unknown
 * fields are ignored. Most bodies that do not match decode to the empty shape, so callers treat
 * them as missing data; a folder listing is stricter and fails closed (see `listFolderFiles`).
 */
const DriveErrorBody = Schema.Struct({
  error: Schema.optional(
    Schema.Struct({
      errors: Schema.optional(
        Schema.Array(Schema.Struct({ reason: Schema.optional(Schema.String) }))
      ),
      message: Schema.optional(Schema.String),
      status: Schema.optional(Schema.String),
    })
  ),
});
const TokenBody = Schema.Struct({
  access_token: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
  refresh_token: Schema.optional(Schema.String),
  scope: Schema.optional(Schema.String),
});
const AboutBody = Schema.Struct({
  user: Schema.optional(Schema.Struct({ emailAddress: Schema.optional(Schema.String) })),
});
const FolderBody = Schema.Struct({
  mimeType: Schema.optional(Schema.String),
  trashed: Schema.optional(Schema.Boolean),
});
// Every listed entry must carry an id and a type: a page that drops either is not trusted.
const ListingBody = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      mimeType: Schema.String,
      modifiedTime: Schema.optional(Schema.String),
      name: Schema.optional(Schema.String),
      size: Schema.optional(Schema.String),
      version: Schema.optional(Schema.String),
    })
  ),
  nextPageToken: Schema.optional(Schema.String),
});
const decodeListingPage = Schema.decodeUnknownOption(Schema.fromJsonString(ListingBody));
const CreatedFileBody = Schema.Struct({ id: Schema.optional(Schema.String) });

async function responseText(response: Response) {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

export function jsonBodyDecoder<T>(schema: Schema.Codec<T>, empty: T) {
  const decode = Schema.decodeUnknownOption(Schema.fromJsonString(schema));
  return async (response: Response): Promise<T> =>
    Option.getOrElse(decode(await responseText(response)), () => empty);
}

const readDriveError = jsonBodyDecoder(DriveErrorBody, {});
const readTokenBody = jsonBodyDecoder(TokenBody, {});
const readAboutBody = jsonBodyDecoder(AboutBody, {});
const readFolderBody = jsonBodyDecoder(FolderBody, {});
const readCreatedFileBody = jsonBodyDecoder(CreatedFileBody, {});

/** Maps a failed Drive response to a content-free failure code. */
export async function driveFailureFor(response: Response): Promise<GoogleDriveFailure> {
  const { error } = await readDriveError(response);
  const reasons = new Set((error?.errors ?? []).map((entry) => entry.reason ?? "").filter(Boolean));
  const message = error?.message ?? "";
  if (
    response.status === 413 ||
    TOO_LARGE_MESSAGE.test(message) ||
    reasons.has("exportSizeLimitExceeded")
  ) {
    return "too_large_for_drive_ocr";
  }
  if (response.status === 429 || [...reasons].some((reason) => RATE_LIMIT_REASONS.has(reason))) {
    return "rate_limited";
  }
  if (response.status === 401) {
    return "unauthorized";
  }
  if (
    reasons.has("insufficientPermissions") ||
    (error?.status === "PERMISSION_DENIED" && message.toLowerCase().includes("scope"))
  ) {
    return "insufficient_scope";
  }
  if (
    response.status === 404 ||
    [...reasons].some((reason) => NO_FILE_ACCESS_REASONS.has(reason))
  ) {
    return "file_not_accessible";
  }
  if (response.status >= 500) {
    return "google_unavailable";
  }
  return "unexpected_response";
}

export async function driveOk(fetchImpl: FetchLike, url: string, init: RequestInit) {
  const response = await fetchImpl(url, init);
  if (!response.ok) {
    throw new GoogleDriveError(await driveFailureFor(response));
  }
  return response;
}

export function bearer(accessToken: string, extra: Record<string, string> = {}) {
  return { headers: { Authorization: `Bearer ${accessToken}`, ...extra } };
}

export function buildAuthorizationUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}) {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_DRIVE_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "false");
  url.searchParams.set("state", input.state);
  return url.toString();
}

async function postToken(fetchImpl: FetchLike, form: Record<string, string>) {
  const response = await withRequestTimeout(fetchImpl)(TOKEN_URL, {
    body: new URLSearchParams(form).toString(),
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    method: "POST",
  });
  const body = await readTokenBody(response);
  if (!response.ok) {
    if (body.error === "invalid_grant") {
      throw new GoogleDriveError("invalid_grant");
    }
    throw new GoogleDriveError(
      response.status >= 500 ? "google_unavailable" : "unexpected_response"
    );
  }
  if (!body.access_token) {
    throw new GoogleDriveError("unexpected_response");
  }
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token ?? "",
    scope: body.scope ?? "",
  };
}

export async function exchangeAuthorizationCode(
  fetchImpl: FetchLike,
  input: { clientId: string; clientSecret: string; code: string; redirectUri: string }
) {
  const tokens = await postToken(fetchImpl, {
    client_id: input.clientId,
    client_secret: input.clientSecret,
    code: input.code,
    grant_type: "authorization_code",
    redirect_uri: input.redirectUri,
  });
  if (!tokens.refreshToken) {
    // Google returns a refresh token only with offline access and fresh consent.
    throw new GoogleDriveError("unexpected_response");
  }
  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    scopes: tokens.scope.split(" ").filter(Boolean),
  };
}

export async function refreshAccessToken(
  fetchImpl: FetchLike,
  input: { clientId: string; clientSecret: string; refreshToken: string }
) {
  const tokens = await postToken(fetchImpl, {
    client_id: input.clientId,
    client_secret: input.clientSecret,
    grant_type: "refresh_token",
    refresh_token: input.refreshToken,
  });
  return tokens.accessToken;
}

/** Revokes the grant at Google. A token Google no longer knows counts as revoked. */
export async function revokeToken(fetchImpl: FetchLike, token: string) {
  try {
    const response = await withRequestTimeout(fetchImpl)(REVOKE_URL, {
      body: new URLSearchParams({ token }).toString(),
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      method: "POST",
    });
    return response.ok || response.status === 400;
  } catch {
    return false;
  }
}

export function missingGrantedScopes(granted: readonly string[]) {
  return GOOGLE_DRIVE_SCOPES.filter((scope) => !granted.includes(scope));
}

export async function getAccountEmail(fetchImpl: FetchLike, accessToken: string) {
  const response = await driveOk(
    withRequestTimeout(fetchImpl),
    `${DRIVE_URL}/about?fields=user(emailAddress)`,
    bearer(accessToken)
  );
  const email = (await readAboutBody(response)).user?.emailAddress;
  if (!email) {
    throw new GoogleDriveError("unexpected_response");
  }
  return email;
}

export interface DriveFolderFile {
  /** The bytes to read instead of Drive's own file, when Drive cannot read that one (a HEIC photo). */
  bytes?: Uint8Array<ArrayBuffer>;
  id: string;
  mimeType: string;
  name: string;
  /** Drive's version, else its modified time: a change means the file was replaced or edited. */
  revision?: string;
  size?: number;
}

function folderFileFrom(entry: {
  id: string;
  mimeType: string;
  modifiedTime?: string;
  name?: string;
  size?: string;
  version?: string;
}): DriveFolderFile | null {
  const { id, mimeType, modifiedTime, name, size, version } = entry;
  if (mimeType === FOLDER_MIME_TYPE) {
    return null;
  }
  return {
    id,
    mimeType,
    name: name ?? "",
    revision: version ?? modifiedTime,
    size: size ? Number(size) : undefined,
  };
}

async function requireFolder(fetchImpl: FetchLike, accessToken: string, folderId: string) {
  const response = await fetchImpl(
    `${DRIVE_URL}/files/${encodeURIComponent(folderId)}?fields=id,mimeType,trashed&supportsAllDrives=true`,
    bearer(accessToken)
  );
  if (!response.ok) {
    const failure = await driveFailureFor(response);
    throw new GoogleDriveError(failure === "file_not_accessible" ? "folder_not_found" : failure);
  }
  const folder = await readFolderBody(response);
  if (folder.mimeType !== FOLDER_MIME_TYPE) {
    throw new GoogleDriveError("not_a_folder");
  }
  if (folder.trashed === true) {
    throw new GoogleDriveError("folder_not_found");
  }
}

function folderListingUrl(folderId: string, pageToken: string) {
  const url = new URL(`${DRIVE_URL}/files`);
  url.searchParams.set("q", `'${folderId}' in parents and trashed = false`);
  url.searchParams.set("fields", "nextPageToken,files(id,name,mimeType,size,version,modifiedTime)");
  url.searchParams.set("pageSize", String(LIST_PAGE_SIZE));
  url.searchParams.set("orderBy", "name");
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("includeItemsFromAllDrives", "true");
  if (pageToken) {
    url.searchParams.set("pageToken", pageToken);
  }
  return url.toString();
}

/** One listing page, read under a byte cap and decoded strictly, or `listing_incomplete`. */
async function readListingPage(response: Response) {
  let bytes: Uint8Array;
  try {
    bytes = await readCappedBytes(response, MAX_LISTING_PAGE_BYTES);
  } catch (error) {
    throw new GoogleDriveError("listing_incomplete", { cause: error });
  }
  const page = decodeListingPage(new TextDecoder().decode(bytes));
  if (Option.isNone(page)) {
    throw new GoogleDriveError("listing_incomplete");
  }
  return page.value;
}

/**
 * Lists the folder's own files (not subfolders, not recursive), up to `cap`, following
 * `nextPageToken` page by page. Fails closed: a page Drive refuses, or one that is too large,
 * truncated or malformed, throws rather than returning a shorter list. `complete` is true only
 * when every page was read and the folder fits under the cap; only then may a caller treat a
 * file missing from the list as gone. `moreThanCap` says the folder holds more than was returned.
 */
export async function listFolderFiles(
  fetchImpl: FetchLike,
  accessToken: string,
  folderId: string,
  cap: number
) {
  const timed = withRequestTimeout(fetchImpl);
  await requireFolder(timed, accessToken, folderId);
  const files: DriveFolderFile[] = [];
  // Drive can repeat a file across pages when the folder changes mid-listing; one row per file.
  const seen = new Set<string>();
  let pageToken = "";
  let pages = 0;
  do {
    pages += 1;
    // biome-ignore lint/performance/noAwaitInLoops: Drive pages are sequential; each needs the previous page token.
    const response = await driveOk(
      timed,
      folderListingUrl(folderId, pageToken),
      bearer(accessToken)
    );
    const page = await readListingPage(response);
    for (const entry of page.files) {
      const file = folderFileFrom(entry);
      if (file && !seen.has(file.id)) {
        seen.add(file.id);
        files.push(file);
      }
    }
    pageToken = page.nextPageToken ?? "";
  } while (pageToken && files.length <= cap && pages < MAX_LIST_PAGES);
  const moreThanCap = files.length > cap || Boolean(pageToken);
  return { complete: !moreThanCap, files: files.slice(0, cap), moreThanCap };
}

/**
 * Private marks on every temporary Doc (`appProperties`: only this app can set, see or search for
 * them). Google reserves no id for a file it converts to a Doc, so a Doc whose creation answer was
 * lost has no id the CRM knows, and is found by these. The time is the CRM's own, in milliseconds.
 * The mark names the server that made the Doc: the test server and the live one can use the same Google
 * account, and each may delete only its own.
 */
const TEMP_DOC_MARK = "citiusTemporaryCopyOf";
const TEMP_DOC_MADE_AT = "citiusMadeAt";
const MARKED_DOCS_PER_PAGE = 100;
const MARKED_PAGES = 10;
const MARKED_LOOK_TIMEOUT_MS = 8000;

function tempDocMetadata() {
  const server = thisServer();
  return JSON.stringify({
    appProperties: {
      [TEMP_DOC_MADE_AT]: String(Date.now()),
      ...propertiesWhen(server !== undefined, () => ({ [TEMP_DOC_MARK]: server })),
    },
    mimeType: GOOGLE_DOC_MIME_TYPE,
    name: TEMP_DOC_NAME,
    parents: ["root"],
  });
}

const MarkedBody = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      appProperties: Schema.optional(Schema.Record(Schema.String, Schema.String)),
      id: Schema.String,
      ownedByMe: Schema.optional(Schema.Boolean),
    })
  ),
  nextPageToken: Schema.optional(Schema.String),
});
const readMarked = jsonBodyDecoder(MarkedBody, { files: [] });

/**
 * Ids of temporary Docs this server made at or before `madeBefore`, in the bin or not. Only Docs that
 * carry its private marks and that the connected account owns: a copy a person made is theirs, and one
 * another server made is that server's.
 */
export async function findTempDocs(fetchImpl: FetchLike, accessToken: string, madeBefore: number) {
  const url = new URL(`${DRIVE_URL}/files`);
  const server = thisServer();
  if (!server) {
    return [];
  }
  url.searchParams.set(
    "q",
    `appProperties has { key='${TEMP_DOC_MARK}' and value='${server}' } and 'me' in owners and mimeType = '${GOOGLE_DOC_MIME_TYPE}'`
  );
  url.searchParams.set("fields", "nextPageToken,files(id,ownedByMe,appProperties)");
  url.searchParams.set("pageSize", String(MARKED_DOCS_PER_PAGE));
  const timed = withRequestTimeout(fetchImpl, MARKED_LOOK_TIMEOUT_MS);
  const found: string[] = [];
  for (let page = 1; page <= MARKED_PAGES; page += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each page needs the token of the one before.
    const response = await driveOk(timed, url.toString(), bearer(accessToken));
    const { files, nextPageToken } = await readMarked(response);
    for (const { appProperties, id, ownedByMe } of files) {
      const madeAt = Number(appProperties?.[TEMP_DOC_MADE_AT]);
      // NaN is never at or before anything, so a Doc without its time is left alone.
      if (ownedByMe && appProperties?.[TEMP_DOC_MARK] === server && madeAt <= madeBefore) {
        found.push(id);
      }
    }
    if (!nextPageToken) {
      break;
    }
    url.searchParams.set("pageToken", nextPageToken);
  }
  return found;
}

async function copyAsGoogleDoc(fetchImpl: FetchLike, accessToken: string, fileId: string) {
  const url = `${DRIVE_URL}/files/${encodeURIComponent(fileId)}/copy?ocrLanguage=${OCR_LANGUAGE}&supportsAllDrives=true&fields=id`;
  return await fetchImpl(url, {
    ...bearer(accessToken, { "Content-Type": "application/json" }),
    body: tempDocMetadata(),
    method: "POST",
  });
}

/** Reads a body, refusing (and cancelling) it as soon as it passes `cap` bytes. */
export async function readCappedBytes(response: Response, cap: number) {
  const declared = Number(response.headers.get("Content-Length") ?? "");
  if (declared > cap) {
    await response.body?.cancel();
    throw new GoogleDriveError("too_large_for_drive_ocr");
  }
  const reader = response.body?.getReader();
  if (!reader) {
    return new Uint8Array(0);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    // biome-ignore lint/performance/noAwaitInLoops: a stream is read one chunk after another.
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    total += value.byteLength;
    if (total > cap) {
      await reader.cancel();
      throw new GoogleDriveError("too_large_for_drive_ocr");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** One file's bytes, refused past the source cap. */
export async function downloadFile(fetchImpl: FetchLike, accessToken: string, fileId: string) {
  const download = await driveOk(
    fetchImpl,
    `${DRIVE_URL}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
    bearer(accessToken)
  );
  return await readCappedBytes(download, MAX_OCR_SOURCE_BYTES);
}

/**
 * The documented fallback when Drive refuses to copy a file the app did not create: read the
 * bytes (drive.readonly) and import them as a new Google Doc the app owns (drive.file).
 */
async function importAsGoogleDoc(fetchImpl: FetchLike, accessToken: string, file: DriveFolderFile) {
  const [bytes, start] = await Promise.all([
    file.bytes ?? downloadFile(fetchImpl, accessToken, file.id),
    fetchImpl(`${UPLOAD_URL}?uploadType=resumable&ocrLanguage=${OCR_LANGUAGE}&fields=id`, {
      ...bearer(accessToken, {
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": file.mimeType,
      }),
      body: tempDocMetadata(),
      method: "POST",
    }),
  ]);
  const session = start.headers.get("Location");
  if (!(start.ok && session)) {
    throw new GoogleDriveError(start.ok ? "unexpected_response" : await driveFailureFor(start));
  }
  return await fetchImpl(session, {
    ...bearer(accessToken, { "Content-Type": file.mimeType }),
    body: bytes,
    method: "PUT",
  });
}

async function createTempDoc(fetchImpl: FetchLike, accessToken: string, file: DriveFolderFile) {
  let response = file.bytes
    ? await importAsGoogleDoc(fetchImpl, accessToken, file)
    : await copyAsGoogleDoc(fetchImpl, accessToken, file.id);
  if (!(response.ok || file.bytes)) {
    const failure = await driveFailureFor(response);
    if (failure !== "file_not_accessible" && failure !== "insufficient_scope") {
      throw new GoogleDriveError(failure);
    }
    response = await importAsGoogleDoc(fetchImpl, accessToken, file);
  }
  if (!response.ok) {
    throw new GoogleDriveError(await driveFailureFor(response));
  }
  const { id } = await readCreatedFileBody(response);
  if (!id) {
    throw new GoogleDriveError("ocr_failed");
  }
  return id;
}

/**
 * Permanently deletes (no trash) a temporary Doc the app created. Retries; never throws. True
 * when Drive confirms the delete or says the Doc is already gone (404).
 */
async function deleteDriveDoc(fetchImpl: FetchLike, accessToken: string, fileId: string) {
  for (let attempt = 0; attempt < DELETE_ATTEMPTS; attempt += 1) {
    try {
      // biome-ignore lint/performance/noAwaitInLoops: retries of one delete are sequential by design.
      const response = await fetchImpl(
        `${DRIVE_URL}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true`,
        { ...bearer(accessToken), method: "DELETE" }
      );
      if (response.ok || response.status === 404) {
        return true;
      }
    } catch {
      // Network failure: try again.
    }
  }
  return false;
}

export interface TempDocOutcome<Ref> {
  /** Drive confirmed the delete, or that the Doc is already gone. */
  deleted: boolean;
  ref: Ref;
}

export type DriveOcrResult<Ref> =
  | { ok: true; tempDoc: TempDocOutcome<Ref>; text: string }
  | {
      failure: GoogleDriveFailure | "superseded";
      ok: false;
      /** Null when no temporary Doc was created. */
      tempDoc: TempDocOutcome<Ref> | null;
    };

/** How the caller follows one OCR: checks it is still wanted, and records the temporary Doc. */
export interface OcrHooks<Ref> {
  /**
   * Records a temporary Doc's id before its text is read, so cleanup can find it by id. Returns
   * the record and whether the work is still wanted.
   */
  recordTempDoc: (docId: string) => Promise<{ current: boolean; ref: Ref }>;
  /** Whether the work is still wanted; asked before the Drive call that creates the Doc. */
  stillCurrent: () => Promise<boolean>;
}

/** Reads exported OCR text, or null when it is too long to be a passport page. */
async function readOcrText(response: Response) {
  try {
    return new TextDecoder().decode(await readCappedBytes(response, MAX_OCR_TEXT_BYTES));
  } catch (error) {
    if (error instanceof GoogleDriveError && error.code === "too_large_for_drive_ocr") {
      return null;
    }
    throw error;
  }
}

async function exportPlainText(
  fetchImpl: FetchLike,
  accessToken: string,
  docId: string
): Promise<{ ok: true; text: string } | { failure: GoogleDriveFailure; ok: false }> {
  try {
    const exported = await fetchImpl(
      `${DRIVE_URL}/files/${encodeURIComponent(docId)}/export?mimeType=text/plain`,
      bearer(accessToken)
    );
    if (exported.ok) {
      const text = await readOcrText(exported);
      // Text too long to be a passport page is unreadable, not "too large to upload".
      return text === null ? { failure: "ocr_failed", ok: false } : { ok: true, text };
    }
    const failure = await driveFailureFor(exported);
    return { failure: failure === "unexpected_response" ? "ocr_failed" : failure, ok: false };
  } catch (error) {
    return { failure: error instanceof GoogleDriveError ? error.code : "ocr_failed", ok: false };
  }
}

/**
 * Runs Drive's built-in OCR on one file: copy it into the CRM account's Drive as a Google Doc
 * (Drive OCRs images and PDFs on conversion), record the Doc's id, export it as plain text, then
 * always delete it, whatever the export did. The work is abandoned as `superseded` when the
 * hooks say it is no longer wanted, before the copy or before the export. The text stays in the
 * caller's memory only. Failing to create the temporary Doc throws.
 */
export async function ocrFileText<Ref>(
  fetchImpl: FetchLike,
  accessToken: string,
  file: DriveFolderFile,
  hooks: OcrHooks<Ref>
): Promise<DriveOcrResult<Ref>> {
  if ((file.size ?? 0) > MAX_OCR_SOURCE_BYTES) {
    throw new GoogleDriveError("too_large_for_drive_ocr");
  }
  if (!(await hooks.stillCurrent())) {
    return { failure: "superseded", ok: false, tempDoc: null };
  }
  const timed = withRequestTimeout(fetchImpl);
  const tempId = await createTempDoc(timed, accessToken, file);
  let recorded: { current: boolean; ref: Ref };
  try {
    recorded = await hooks.recordTempDoc(tempId);
  } catch (error) {
    // Unrecorded, the Doc could never be found again: delete it now, then report the failure.
    if (!(await deleteDriveDoc(timed, accessToken, tempId))) {
      console.error("A temporary Google Drive copy could be neither recorded nor deleted.");
    }
    throw error;
  }
  const outcome = recorded.current
    ? await exportPlainText(timed, accessToken, tempId)
    : ({ failure: "superseded", ok: false } as const);
  // `exportPlainText` never throws, so the delete always runs.
  const tempDoc = { deleted: await deleteDriveDoc(timed, accessToken, tempId), ref: recorded.ref };
  return { ...outcome, tempDoc };
}

/** Deletes one recorded temporary Doc; true when Drive confirms it is gone. */
export async function deleteTempDoc(fetchImpl: FetchLike, accessToken: string, docId: string) {
  return await deleteDriveDoc(withRequestTimeout(fetchImpl), accessToken, docId);
}
