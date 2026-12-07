import { Option, Schema } from "effect";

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
const DRIVE_URL = "https://www.googleapis.com/drive/v3";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER_MIME_TYPE = "application/vnd.google-apps.folder";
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
/** App-private Drive properties on every temporary Doc, so leftovers can be found and deleted. */
export const TEMP_DOC_PROPERTY = "citiusPassportOcr";
const TEMP_DOC_CREATED_PROPERTY = "citiusPassportOcrCreatedAt";
const TEMP_DOC_RESULT_PROPERTY = "citiusPassportOcrResult";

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
 * fields are ignored; a body that does not match decodes to the empty shape, so callers treat it
 * as missing data rather than trusting it.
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
const ListingBody = Schema.Struct({
  files: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.optional(Schema.String),
        mimeType: Schema.optional(Schema.String),
        modifiedTime: Schema.optional(Schema.String),
        name: Schema.optional(Schema.String),
        size: Schema.optional(Schema.String),
        version: Schema.optional(Schema.String),
      })
    )
  ),
  nextPageToken: Schema.optional(Schema.String),
});
const TempDocListingBody = Schema.Struct({
  files: Schema.optional(
    Schema.Array(
      Schema.Struct({
        appProperties: Schema.optional(
          Schema.Struct({ [TEMP_DOC_RESULT_PROPERTY]: Schema.optional(Schema.String) })
        ),
        id: Schema.optional(Schema.String),
      })
    )
  ),
});
const CreatedFileBody = Schema.Struct({ id: Schema.optional(Schema.String) });

async function responseText(response: Response) {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

function jsonBodyDecoder<T>(schema: Schema.Codec<T>, empty: T) {
  const decode = Schema.decodeUnknownOption(Schema.fromJsonString(schema));
  return async (response: Response): Promise<T> =>
    Option.getOrElse(decode(await responseText(response)), () => empty);
}

const readDriveError = jsonBodyDecoder(DriveErrorBody, {});
const readTokenBody = jsonBodyDecoder(TokenBody, {});
const readAboutBody = jsonBodyDecoder(AboutBody, {});
const readFolderBody = jsonBodyDecoder(FolderBody, {});
const readListingBody = jsonBodyDecoder(ListingBody, {});
const readCreatedFileBody = jsonBodyDecoder(CreatedFileBody, {});
const readTempDocListingBody = jsonBodyDecoder(TempDocListingBody, {});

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

async function driveOk(fetchImpl: FetchLike, url: string, init: RequestInit) {
  const response = await fetchImpl(url, init);
  if (!response.ok) {
    throw new GoogleDriveError(await driveFailureFor(response));
  }
  return response;
}

function bearer(accessToken: string, extra: Record<string, string> = {}) {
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
  id: string;
  mimeType: string;
  name: string;
  /** Drive's version, else its modified time: a change means the file was replaced or edited. */
  revision?: string;
  size?: number;
}

function folderFileFrom(entry: {
  id?: string;
  mimeType?: string;
  modifiedTime?: string;
  name?: string;
  size?: string;
  version?: string;
}): DriveFolderFile | null {
  const { id, mimeType, modifiedTime, name, size, version } = entry;
  if (!(id && mimeType) || mimeType === FOLDER_MIME_TYPE) {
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

/**
 * Lists the folder's own files (not subfolders, not recursive), up to `cap`. `moreThanCap` says
 * the folder holds more files than were returned.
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
    const page = await readListingBody(response);
    for (const entry of page.files ?? []) {
      const file = folderFileFrom(entry);
      if (file) {
        files.push(file);
      }
    }
    pageToken = page.nextPageToken ?? "";
  } while (pageToken && files.length <= cap && pages < MAX_LIST_PAGES);
  return { files: files.slice(0, cap), moreThanCap: files.length > cap || Boolean(pageToken) };
}

export interface TempDocTag {
  createdAt: number;
  resultId: string;
}

function tempDocMetadata(tag: TempDocTag) {
  return JSON.stringify({
    appProperties: {
      [TEMP_DOC_CREATED_PROPERTY]: String(tag.createdAt),
      [TEMP_DOC_PROPERTY]: "1",
      [TEMP_DOC_RESULT_PROPERTY]: tag.resultId,
    },
    mimeType: GOOGLE_DOC_MIME_TYPE,
    name: TEMP_DOC_NAME,
    parents: ["root"],
  });
}

async function copyAsGoogleDoc(
  fetchImpl: FetchLike,
  accessToken: string,
  fileId: string,
  tag: TempDocTag
) {
  const url = `${DRIVE_URL}/files/${encodeURIComponent(fileId)}/copy?ocrLanguage=${OCR_LANGUAGE}&supportsAllDrives=true&fields=id`;
  return await fetchImpl(url, {
    ...bearer(accessToken, { "Content-Type": "application/json" }),
    body: tempDocMetadata(tag),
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

/**
 * The documented fallback when Drive refuses to copy a file the app did not create: read the
 * bytes (drive.readonly) and import them as a new Google Doc the app owns (drive.file).
 */
async function importAsGoogleDoc(
  fetchImpl: FetchLike,
  accessToken: string,
  file: DriveFolderFile,
  tag: TempDocTag
) {
  const download = await fetchImpl(
    `${DRIVE_URL}/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`,
    bearer(accessToken)
  );
  if (!download.ok) {
    throw new GoogleDriveError(await driveFailureFor(download));
  }
  const [bytes, start] = await Promise.all([
    readCappedBytes(download, MAX_OCR_SOURCE_BYTES),
    fetchImpl(`${UPLOAD_URL}?uploadType=resumable&ocrLanguage=${OCR_LANGUAGE}&fields=id`, {
      ...bearer(accessToken, {
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": file.mimeType,
      }),
      body: tempDocMetadata(tag),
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

async function createTempDoc(
  fetchImpl: FetchLike,
  accessToken: string,
  file: DriveFolderFile,
  tag: TempDocTag
) {
  let response = await copyAsGoogleDoc(fetchImpl, accessToken, file.id, tag);
  if (!response.ok) {
    const failure = await driveFailureFor(response);
    if (failure !== "file_not_accessible" && failure !== "insufficient_scope") {
      throw new GoogleDriveError(failure);
    }
    response = await importAsGoogleDoc(fetchImpl, accessToken, file, tag);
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

/** Permanently deletes (no trash) a temporary Doc the app created. Retries; never throws. */
async function deleteTempDoc(fetchImpl: FetchLike, accessToken: string, fileId: string) {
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

export type DriveOcrResult =
  | { ok: true; tempDocDeleted: boolean; text: string }
  | { failure: GoogleDriveFailure; ok: false; tempDocDeleted: boolean };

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
      const bytes = await readCappedBytes(exported, MAX_OCR_SOURCE_BYTES);
      return { ok: true, text: new TextDecoder().decode(bytes) };
    }
    const failure = await driveFailureFor(exported);
    return { failure: failure === "unexpected_response" ? "ocr_failed" : failure, ok: false };
  } catch (error) {
    return { failure: error instanceof GoogleDriveError ? error.code : "ocr_failed", ok: false };
  }
}

/**
 * Runs Drive's built-in OCR on one file: copy it into the CRM account's Drive as a Google Doc
 * (Drive OCRs images and PDFs on conversion), export the Doc as plain text, then always delete
 * the temporary Doc, whatever the export did. The text stays in the caller's memory only.
 * Failing to create the temporary Doc throws; anything after that is reported in the result.
 */
export async function ocrFileText(
  fetchImpl: FetchLike,
  accessToken: string,
  file: DriveFolderFile,
  tag: TempDocTag
): Promise<DriveOcrResult> {
  if ((file.size ?? 0) > MAX_OCR_SOURCE_BYTES) {
    throw new GoogleDriveError("too_large_for_drive_ocr");
  }
  const timed = withRequestTimeout(fetchImpl);
  const tempId = await createTempDoc(timed, accessToken, file, tag);
  // The delete waits for the export. `exportPlainText` never throws, so the delete always runs.
  return await exportPlainText(timed, accessToken, tempId).then(async (outcome) => ({
    ...outcome,
    tempDocDeleted: await deleteTempDoc(timed, accessToken, tempId),
  }));
}

function staleTempDocsUrl(createdBefore: number, limit: number) {
  const url = new URL(`${DRIVE_URL}/files`);
  url.searchParams.set(
    "q",
    `appProperties has { key='${TEMP_DOC_PROPERTY}' and value='1' } and createdTime < '${new Date(createdBefore).toISOString()}'`
  );
  url.searchParams.set("fields", "files(id,appProperties)");
  url.searchParams.set("pageSize", String(limit));
  return url.toString();
}

/**
 * Temporary OCR Docs this app created before `createdBefore` and never deleted: one bounded
 * page. Drive's `appProperties` are private to this app, so only its own Docs match.
 */
export async function listStaleTempDocs(
  fetchImpl: FetchLike,
  accessToken: string,
  createdBefore: number,
  limit: number
) {
  const response = await driveOk(
    withRequestTimeout(fetchImpl),
    staleTempDocsUrl(createdBefore, limit),
    bearer(accessToken)
  );
  const body = await readTempDocListingBody(response);
  return (body.files ?? []).flatMap((entry) =>
    entry.id ? [{ id: entry.id, resultId: entry.appProperties?.[TEMP_DOC_RESULT_PROPERTY] }] : []
  );
}

/** Deletes one leftover temporary Doc; true when Drive confirms it is gone. */
export async function deleteStaleTempDoc(fetchImpl: FetchLike, accessToken: string, docId: string) {
  return await deleteTempDoc(withRequestTimeout(fetchImpl), accessToken, docId);
}
