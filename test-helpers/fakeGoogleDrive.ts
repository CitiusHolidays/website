/**
 * An in-memory stand-in for the Google OAuth and Drive v3 endpoints the Passport Name Scan calls.
 * Tests pass `fake.fetch` wherever the code takes a `fetch`, or stub the global `fetch` with it.
 * Every file, account and OCR text here is synthetic.
 */

export type FakeFileBehavior =
  | "copy_denied"
  | "delete_fails"
  | "export_fails"
  | "ok"
  | "rate_limited"
  | "too_large";

/** A made-up scan: a JPEG by its first bytes, and the text the fake reader finds on it. */
export function passportBytes(ocrText: string, kind: "jpeg" | "pdf" | "png" = "jpeg") {
  const start = { jpeg: "\u00ff\u00d8\u00ff", pdf: "%PDF-1.7", png: "\u0089PNG" }[kind];
  return new Uint8Array([
    ...Array.from(start, (character) => character.charCodeAt(0)),
    ...new TextEncoder().encode(`${OCR_MARK}${ocrText}`),
  ]);
}

/** One call to Drive the test makes go wrong. */
export interface FakeFault {
  /** `lost`: Drive did it and the reply never came. `refused`: it did nothing and said so. */
  kind: "lost" | "refused";
  /** Which calls, by method and path. */
  match: (call: { method: string; path: string }) => boolean;
  times: number;
}

interface FakeFile {
  behavior: FakeFileBehavior;
  bytes?: Uint8Array<ArrayBuffer>;
  /** Bumps when the content is replaced, not when the file is renamed. */
  contentVersion?: number;
  /** When set, the download streams this many bytes with no Content-Length header. */
  downloadSize?: number;
  id: string;
  /** The CRM's account owns it, so the app may rename and delete it. */
  isOurs: boolean;
  mimeType: string;
  modifiedTime: string;
  name: string;
  ocrText: string;
  parent: string;
  size: number;
  trashed?: boolean;
  version: number;
}

interface FakeFolder {
  accountEmail: string;
  isOurs: boolean;
  name: string;
  trashed: boolean;
}

interface FakeUpload {
  appProperties?: Record<string, string>;
  id?: string;
  isDoc: boolean;
  mimeType: string;
  name: string;
  parent: string;
}

interface FakeDoc {
  /** The account the CRM was connected as when the Doc was created. */
  accountEmail: string;
  /** Marks only the app that made the Doc can see and search for. */
  appProperties?: Record<string, string>;
  createdTime: number;
  /** A person's own Doc in the account's reach, for one the CRM must leave alone. */
  isSomebodyElses?: boolean;
  sourceId: string;
}

/** A listing page the fake answers wrongly, by page number from 1. */
export interface FakeListingFault {
  kind: "error" | "malformed" | "oversized" | "truncated";
  page: number;
}

const AUTH = "Bearer fake-access-token";
const GOOGLE_DOC = "application/vnd.google-apps.document";
const FOLDER = "application/vnd.google-apps.folder";
const LIST_MARKED = /appProperties has \{ key='([^']+)' and value='([^']+)' \}/;
const LIST_PARENTS = /'([^']+)' in parents/g;
/** Bytes made by `passportBytes` carry the text Google's reader would find on the page. */
const OCR_MARK = "\nOCR:";
const COPY_PATH = /^\/files\/([^/]+)\/copy$/;
const EXPORT_PATH = /^\/files\/([^/]+)\/export$/;
const FILE_PATH = /^\/files\/([^/]+)$/;
const DOWNLOAD_CHUNK = 1024 * 1024;

const checksumOf = (file: FakeFile) =>
  `md5-${file.id}-${file.ocrText.length}-${file.contentVersion ?? 1}`;

/** The settings that tell a server which one it is; revoking at Google is for live alone. */
export function stubServer(
  stub: (name: string, value: string) => void,
  kind: "development" | "production" = "production"
) {
  stub("OPERATIONAL_CONTROL_TARGET_ID", `synthetic-${kind}`);
  stub("OPERATIONAL_CONTROL_SOURCE_REVISION", "synthetic");
  stub("VERCEL_ENV", kind);
}

/** A JSON response body as Google would send it. */
type FakeJsonValue = boolean | number | string | null | FakeJsonValue[] | FakeJsonObject;
interface FakeJsonObject {
  [key: string]: FakeJsonValue | undefined;
}

function json(status: number, body: FakeJsonObject, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json", ...headers },
    status,
  });
}

function driveError(status: number, reason: string, message = reason) {
  return json(status, { error: { code: status, errors: [{ reason }], message } });
}

function bodyText(body: RequestInit["body"]) {
  if (body instanceof ArrayBuffer) {
    return new TextDecoder().decode(body);
  }
  if (ArrayBuffer.isView(body)) {
    return new TextDecoder().decode(body);
  }
  return String(body);
}

function streamOf(totalBytes: number) {
  let sent = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= totalBytes) {
        controller.close();
        return;
      }
      const size = Math.min(DOWNLOAD_CHUNK, totalBytes - sent);
      sent += size;
      controller.enqueue(new Uint8Array(size));
    },
  });
}

interface FakeDriveState {
  accountEmail: string;
  /** The account lookup (`/about`) fails, as it would if Google answered with an error. */
  accountLookupFails: boolean;
  /**
   * Awaited before each request is answered, with its URL; tests use it to change the CRM's
   * state while a request is in flight.
   */
  beforeRequest?: (url: string) => Promise<void> | void;
  /** Folder, upload and listing calls answered with an error, or done and their reply lost. */
  faults: FakeFault[];
  grantedScope: string;
  invalidGrant: boolean;
  listingFault?: FakeListingFault;
  /** Each page after the first repeats the previous page's last file, as a changing folder can. */
  listingOverlap?: boolean;
  /** Called while a temporary Doc is created; tests use it to supersede the attempt. */
  onCopy?: () => void;
  /** Called while an export is answered; tests use it to move the clock forward. */
  onExport?: () => void;
  revoked: string[];
  revokeFails: boolean;
}

export function createFakeGoogleDrive() {
  const folders = new Map<string, FakeFolder>();
  const sessions = new Map<string, FakeUpload>();
  let reserved = 0;
  /** The bytes of a temporary Doc that was imported rather than copied. */
  const docText = new Map<string, string>();
  const files = new Map<string, FakeFile>();
  const removed = new Map<string, FakeFile>();
  const docs = new Map<string, FakeDoc>();
  let uploads = 0;
  const calls: string[] = [];
  const signals: Array<AbortSignal | undefined> = [];
  const issued = new Set<string>();
  const revoked: string[] = [];
  let docCounter = 0;
  let grantCounter = 0;
  let revokeGate: Promise<void> | null = null;
  const state: FakeDriveState = {
    accountEmail: "crm-drive@citius.example",
    accountLookupFails: false,
    faults: [],
    grantedScope:
      "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file",
    invalidGrant: false,
    revoked,
    revokeFails: false,
  };

  function newDoc(sourceId: string, appProperties?: Record<string, string>) {
    docCounter += 1;
    const id = `temp-doc-${docCounter}`;
    docs.set(id, {
      accountEmail: state.accountEmail,
      appProperties,
      createdTime: Date.now(),
      sourceId,
    });
    state.onCopy?.();
    return id;
  }

  function issueRefreshToken() {
    grantCounter += 1;
    const refreshToken =
      grantCounter === 1 ? "fake-refresh-token" : `fake-refresh-token-${grantCounter}`;
    issued.add(refreshToken);
    return refreshToken;
  }

  function token(body: URLSearchParams) {
    if (state.invalidGrant) {
      return json(400, { error: "invalid_grant", error_description: "Token has been revoked." });
    }
    if (body.get("grant_type") === "authorization_code") {
      if (body.get("code") !== "good-code") {
        return json(400, { error: "invalid_grant" });
      }
      return json(200, {
        access_token: "fake-access-token",
        expires_in: 3599,
        refresh_token: issueRefreshToken(),
        scope: state.grantedScope,
        token_type: "Bearer",
      });
    }
    if (!issued.has(body.get("refresh_token") ?? "")) {
      return json(400, { error: "invalid_grant" });
    }
    return json(200, { access_token: "fake-access-token", expires_in: 3599 });
  }

  function revoke(form: URLSearchParams) {
    if (state.revokeFails) {
      return driveError(503, "backendError");
    }
    const value = form.get("token") ?? "";
    state.revoked.push(value);
    // As the real one: everything this client holds for the account goes, whichever server has it.
    issued.clear();
    return new Response(null, { status: 200 });
  }

  function copy(fileId: string, init: RequestInit | undefined) {
    const file = files.get(fileId);
    if (!file) {
      return driveError(404, "notFound");
    }
    if (file.behavior === "too_large") {
      return driveError(400, "badRequest", "Request Too Large");
    }
    if (file.behavior === "rate_limited") {
      return driveError(403, "userRateLimitExceeded");
    }
    if (file.behavior === "copy_denied") {
      return driveError(403, "appNotAuthorizedToFile");
    }
    const metadata: Pick<FakeDoc, "appProperties"> = JSON.parse(String(init?.body));
    return json(200, { id: newDoc(fileId, metadata.appProperties) });
  }

  function exportDoc(docId: string) {
    const doc = docs.get(docId);
    const imported = docText.get(docId);
    if (doc && imported !== undefined) {
      state.onExport?.();
      return new Response(imported, { headers: { "Content-Type": "text/plain" }, status: 200 });
    }
    const file = doc ? files.get(doc.sourceId) : undefined;
    if (!(doc && file)) {
      return driveError(404, "notFound");
    }
    state.onExport?.();
    if (file.behavior === "export_fails") {
      return driveError(500, "backendError");
    }
    return new Response(file.ocrText, { headers: { "Content-Type": "text/plain" }, status: 200 });
  }

  function deleteFolder(folderId: string) {
    folders.delete(folderId);
    // Google takes along what this account owns, and leaves the rest without a parent.
    for (const file of files.values()) {
      if (file.parent === folderId) {
        if (file.isOurs) {
          files.delete(file.id);
        } else {
          file.parent = "";
        }
      }
    }
    return new Response(null, { status: 204 });
  }

  function deleteDoc(docId: string) {
    const doc = docs.get(docId);
    const folder = folders.get(docId);
    if (folder?.isOurs && folder.accountEmail === state.accountEmail) {
      return deleteFolder(docId);
    }
    const file = files.get(docId);
    if (file) {
      if (!file.isOurs) {
        return driveError(403, "insufficientFilePermissions");
      }
      files.delete(docId);
      return new Response(null, { status: 204 });
    }
    if (!doc) {
      return driveError(404, "notFound");
    }
    if (doc.isSomebodyElses) {
      return driveError(403, "insufficientFilePermissions");
    }
    if (files.get(doc.sourceId)?.behavior === "delete_fails") {
      return driveError(500, "backendError");
    }
    docs.delete(docId);
    return new Response(null, { status: 204 });
  }

  function faultyPage(fault: FakeListingFault, body: FakeJsonObject) {
    switch (fault.kind) {
      case "error":
        return driveError(500, "backendError");
      case "malformed":
        return json(200, { ...body, files: [{ name: "no-id-or-type" }] });
      case "oversized":
        return new Response(" ".repeat(1024 * 1024 + 1), { status: 200 });
      default:
        return new Response(JSON.stringify(body).slice(0, 40), { status: 200 });
    }
  }

  /** Docs by the app's own mark, in the account the CRM is connected as. */
  function listMarked(key: string, value: string, query: string) {
    return json(200, {
      files: [...docs.entries()]
        .filter(
          ([, doc]) =>
            doc.accountEmail === state.accountEmail &&
            doc.appProperties?.[key] === value &&
            !(doc.isSomebodyElses && query.includes("'me' in owners"))
        )
        .map(([id, doc]) => ({
          appProperties: doc.appProperties,
          id,
          mimeType: GOOGLE_DOC,
          ownedByMe: !doc.isSomebodyElses,
        })),
    });
  }

  function list(url: URL) {
    const query = url.searchParams.get("q") ?? "";
    const marked = LIST_MARKED.exec(query);
    if (marked) {
      return listMarked(marked[1], marked[2], query);
    }
    const asked = new Set([...query.matchAll(LIST_PARENTS)].map((match) => match[1]));
    const isBinned = (file: FakeFile) =>
      file.trashed === true || folders.get(file.parent)?.trashed === true;
    const all = [...files.values()].filter(
      (file) => asked.has(file.parent) && !(query.includes("trashed = false") && isBinned(file))
    );
    const pageSize = Number(url.searchParams.get("pageSize") ?? "100");
    const start = Number(url.searchParams.get("pageToken") ?? "0");
    const from = state.listingOverlap && start > 0 ? start - 1 : start;
    const page = all.slice(from, start + pageSize);
    const body: FakeJsonObject = {
      files: page.map((file) => ({
        explicitlyTrashed: file.trashed === true,
        id: file.id,
        md5Checksum: checksumOf(file),
        mimeType: file.mimeType,
        modifiedTime: file.modifiedTime,
        name: file.name,
        parents: [file.parent],
        size: String(file.size),
        version: String(file.version),
      })),
    };
    if (start + pageSize < all.length) {
      body.nextPageToken = String(start + pageSize);
    }
    const fault = state.listingFault;
    if (fault && fault.page === Math.floor(start / pageSize) + 1) {
      return faultyPage(fault, body);
    }
    return json(200, body);
  }

  function getFile(id: string, url: URL) {
    const folder = folders.get(id);
    if (folder) {
      return folder.accountEmail === state.accountEmail || !folder.isOurs
        ? json(200, { id, mimeType: FOLDER, trashed: folder.trashed })
        : driveError(404, "notFound");
    }
    const file = files.get(id);
    if (!file) {
      return driveError(404, "notFound");
    }
    if (url.searchParams.get("alt") === "media") {
      if (file.downloadSize !== undefined) {
        return new Response(streamOf(file.downloadSize), { status: 200 });
      }
      return new Response(file.bytes ?? `bytes-of-${id}`, { status: 200 });
    }
    return json(200, {
      id,
      md5Checksum: checksumOf(file),
      mimeType: file.mimeType,
      parents: [file.parent],
      trashed: file.trashed === true,
    });
  }

  /** The calls that name no file yet. */
  function collection(url: URL, method: string, path: string, init: RequestInit | undefined) {
    if (path === "/about") {
      return state.accountLookupFails
        ? driveError(500, "backendError")
        : json(200, { user: { emailAddress: state.accountEmail } });
    }
    if (path === "/files" && method === "GET") {
      return list(url);
    }
    if (path === "/files/generateIds") {
      reserved += 1;
      return json(200, { ids: [`reserved-${reserved}`] });
    }
    if (path === "/files" && method === "POST") {
      return makeFolder(JSON.parse(String(init?.body)));
    }
    return null;
  }

  function drive(url: URL, init: RequestInit | undefined) {
    const method = init?.method ?? "GET";
    const path = url.pathname.replace("/drive/v3", "");
    const answer = collection(url, method, path, init);
    if (answer) {
      return answer;
    }
    const copyMatch = COPY_PATH.exec(path);
    if (copyMatch && method === "POST") {
      return copy(decodeURIComponent(copyMatch[1]), init);
    }
    const exportMatch = EXPORT_PATH.exec(path);
    if (exportMatch) {
      return exportDoc(decodeURIComponent(exportMatch[1]));
    }
    const fileId = decodeURIComponent(FILE_PATH.exec(path)?.[1] ?? "");
    if (!fileId) {
      return driveError(400, "badRequest");
    }
    if (method === "PATCH") {
      return change(fileId, JSON.parse(String(init?.body)));
    }
    return method === "DELETE" ? deleteDoc(fileId) : getFile(fileId, url);
  }

  function makeFolder(body: { id: string; name: string }) {
    if (folders.has(body.id)) {
      return driveError(409, "conflict");
    }
    folders.set(body.id, {
      accountEmail: state.accountEmail,
      isOurs: true,
      name: body.name,
      trashed: false,
    });
    return json(200, { id: body.id });
  }

  function change(id: string, { name, trashed }: { name?: string; trashed?: boolean }) {
    const target = folders.get(id) ?? files.get(id);
    if (!target) {
      return driveError(404, "notFound");
    }
    if (!target.isOurs) {
      return driveError(403, "insufficientFilePermissions");
    }
    target.name = name ?? target.name;
    target.trashed = trashed ?? target.trashed ?? false;
    return json(200, { id });
  }

  function oauth(url: URL, init: RequestInit | undefined) {
    const form = new URLSearchParams(String(init?.body ?? ""));
    if (url.pathname === "/token") {
      return token(form);
    }
    return revoke(form);
  }

  function upload(url: URL, init: RequestInit | undefined) {
    if (url.searchParams.get("uploadType") !== "resumable") {
      return driveError(400, "badRequest");
    }
    uploads += 1;
    const sessionId = `session-${uploads}`;
    const metadata = JSON.parse(String(init?.body));
    const parent = metadata.parents?.[0] ?? "";
    const wanted: FakeUpload = {
      appProperties: metadata.appProperties,
      id: metadata.id,
      isDoc: metadata.mimeType === GOOGLE_DOC,
      mimeType: metadata.mimeType,
      name: metadata.name,
      parent,
    };
    if (wanted.id && (files.has(wanted.id) || removed.has(wanted.id))) {
      return driveError(409, "conflict");
    }
    if (!(wanted.isDoc || folders.get(parent)?.accountEmail === state.accountEmail)) {
      return driveError(404, "notFound");
    }
    sessions.set(sessionId, wanted);
    return new Response(null, {
      headers: {
        Location: `https://www.googleapis.com/upload/drive/v3/files/session/${sessionId}`,
      },
      status: init?.method === "POST" ? 200 : 400,
    });
  }

  function uploadBytes(url: URL, init: RequestInit | undefined) {
    const wanted = sessions.get(url.pathname.split("/").pop() ?? "");
    const text = bodyText(init?.body);
    const page = text.includes(OCR_MARK) ? text.slice(text.indexOf(OCR_MARK) + 5) : "";
    if (wanted?.id && !wanted.isDoc) {
      if (files.has(wanted.id)) {
        return driveError(409, "conflict");
      }
      const trashed = folders.get(wanted.parent)?.trashed === true;
      // SAFETY: the code under test uploads a Uint8Array it made itself.
      const bytes = init?.body as Uint8Array<ArrayBuffer>;
      const file: FakeFile = {
        behavior: "ok",
        bytes,
        id: wanted.id,
        isOurs: true,
        mimeType: wanted.mimeType,
        modifiedTime: new Date(Date.now()).toISOString(),
        name: wanted.name,
        ocrText: page,
        parent: wanted.parent,
        size: bytes.byteLength,
        trashed,
        version: 1,
      };
      files.set(wanted.id, file);
      return json(200, { id: wanted.id, md5Checksum: checksumOf(file), trashed });
    }
    const id = newDoc(text.replace("bytes-of-", ""), wanted?.appProperties);
    if (!text.startsWith("bytes-of-")) {
      docText.set(id, page);
    }
    return json(200, { id });
  }

  // The code under test always passes a URL string.
  function route(input: string, init?: RequestInit): Response {
    const url = new URL(input);
    calls.push(`${init?.method ?? "GET"} ${url.hostname}${url.pathname}`);
    signals.push(init?.signal ?? undefined);
    if (url.hostname === "oauth2.googleapis.com") {
      return oauth(url, init);
    }
    if (url.hostname !== "www.googleapis.com") {
      throw new Error(`fake Google Drive: unexpected host ${url.hostname}`);
    }
    const headers = new Headers(init?.headers);
    if (headers.get("Authorization") !== AUTH) {
      return driveError(401, "authError");
    }
    if (url.pathname.startsWith("/upload/drive/v3/files/session/")) {
      return uploadBytes(url, init);
    }
    if (url.pathname.startsWith("/upload/drive/v3/files")) {
      return upload(url, init);
    }
    return drive(url, init);
  }

  // A thrown route error becomes a rejected promise, as a network failure would. A revoke waits
  // while revokes are paused, so a test can act while one is in flight.
  const fetchImpl = async (input: string, init?: RequestInit) => {
    if (revokeGate && input.startsWith("https://oauth2.googleapis.com/revoke")) {
      await revokeGate;
    }
    await state.beforeRequest?.(input);
    const call = { method: init?.method ?? "GET", path: new URL(input).pathname };
    const fault = state.faults.find(({ match, times }) => times > 0 && match(call));
    if (fault) {
      fault.times -= 1;
      if (fault.kind === "refused") {
        return driveError(503, "backendError");
      }
      route(input, init);
      throw new TypeError("fake Google Drive: the reply was lost");
    }
    return route(input, init);
  };

  return {
    addFile(
      folderId: string,
      file: {
        behavior?: FakeFileBehavior;
        bytes?: Uint8Array<ArrayBuffer>;
        downloadSize?: number;
        id: string;
        /** The connected account owns it. By default a person does, as in a shared folder. */
        isOurs?: boolean;
        mimeType: string;
        name: string;
        ocrText?: string;
        size?: number;
      }
    ) {
      files.set(file.id, {
        behavior: file.behavior ?? "ok",
        bytes: file.bytes,
        downloadSize: file.downloadSize,
        id: file.id,
        isOurs: file.isOurs ?? false,
        mimeType: file.mimeType,
        modifiedTime: new Date(Date.now()).toISOString(),
        name: file.name,
        ocrText: file.ocrText ?? "",
        parent: folderId,
        size: file.size ?? 12_345,
        version: 1,
      });
    },
    addFolder(folderId: string) {
      folders.set(folderId, {
        accountEmail: state.accountEmail,
        isOurs: false,
        name: folderId,
        trashed: false,
      });
    },
    /** A temporary Doc already in the account, copied from `sourceId` (whose behavior applies). */
    addTempDoc(
      docId: string,
      sourceId: string,
      more: Pick<FakeDoc, "appProperties" | "isSomebodyElses"> = {}
    ) {
      docs.set(docId, {
        accountEmail: state.accountEmail,
        createdTime: Date.now(),
        sourceId,
        ...more,
      });
    },
    /** Puts a folder in the bin, as a person would. */
    binFolder(folderId: string) {
      const folder = folders.get(folderId);
      if (folder) {
        folder.trashed = true;
      }
    },
    calls,
    fetch: fetchImpl,
    /** Every file as a person would see it in a folder. */
    filesIn: (folderId: string) =>
      [...files.values()]
        .filter((file) => file.parent === folderId)
        .map(({ id, isOurs, mimeType, name }) => ({ id, isOurs, mimeType, name })),
    /** The folders the CRM made. */
    folders: () =>
      [...folders.entries()].flatMap(([id, { accountEmail, isOurs, name, trashed }]) =>
        isOurs ? [{ accountEmail, id, name, trashed }] : []
      ),
    /** Each live temporary Doc and the account it was created in. */
    liveTempDocAccounts: () =>
      [...docs.entries()].map(([id, doc]) => ({ accountEmail: doc.accountEmail, id })),
    liveTempDocs: () => [...docs.keys()],
    /** The app's own marks on a Doc. */
    marksOf: (docId: string) => docs.get(docId)?.appProperties,
    /** A listed file's Drive name, which the CRM never stores; tests use it to find rows. */
    nameOf: (fileId: string) => files.get(fileId)?.name ?? fileId,
    /** Holds every revoke request until the returned function is called. */
    pauseRevokes() {
      let open: () => void = () => undefined;
      revokeGate = new Promise<void>((resolve) => {
        open = resolve;
      });
      return () => {
        revokeGate = null;
        open();
      };
    },
    removeFile(fileId: string) {
      const file = files.get(fileId);
      if (file) {
        removed.set(fileId, file);
      }
      files.delete(fileId);
    },
    /** Puts a removed file back as it was, as restoring it from Drive's bin would. */
    returnFile(fileId: string) {
      const file = removed.get(fileId);
      if (file) {
        files.set(fileId, file);
      }
    },
    signals,
    state,
    /** Replaces a file's content, as editing or re-uploading it in Drive would. */
    updateFile(
      fileId: string,
      changes: {
        behavior?: FakeFileBehavior;
        bytes?: Uint8Array<ArrayBuffer>;
        ocrText?: string;
      }
    ) {
      const file = files.get(fileId);
      if (file) {
        files.set(fileId, {
          ...file,
          behavior: changes.behavior ?? file.behavior,
          bytes: changes.bytes ?? file.bytes,
          contentVersion: (file.contentVersion ?? 1) + 1,
          modifiedTime: new Date(Date.now()).toISOString(),
          ocrText: changes.ocrText ?? file.ocrText,
          version: file.version + 1,
        });
      }
    },
  };
}
