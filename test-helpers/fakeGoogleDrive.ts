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

interface FakeFile {
  behavior: FakeFileBehavior;
  /** When set, the download streams this many bytes with no Content-Length header. */
  downloadSize?: number;
  id: string;
  mimeType: string;
  modifiedTime: string;
  name: string;
  ocrText: string;
  parent: string;
  size: number;
  version: number;
}

interface FakeDoc {
  /** The account the CRM was connected as when the Doc was created. */
  accountEmail: string;
  createdTime: number;
  sourceId: string;
}

/** A listing page the fake answers wrongly, by page number from 1. */
export interface FakeListingFault {
  kind: "error" | "malformed" | "oversized" | "truncated";
  page: number;
}

const AUTH = "Bearer fake-access-token";
const FOLDER = "application/vnd.google-apps.folder";
const LIST_PARENT = /^'([^']+)' in parents/;
const COPY_PATH = /^\/files\/([^/]+)\/copy$/;
const EXPORT_PATH = /^\/files\/([^/]+)\/export$/;
const FILE_PATH = /^\/files\/([^/]+)$/;
const DOWNLOAD_CHUNK = 1024 * 1024;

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
  const folders = new Set<string>();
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
    grantedScope:
      "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file",
    invalidGrant: false,
    revoked,
    revokeFails: false,
  };

  function newDoc(sourceId: string) {
    docCounter += 1;
    const id = `temp-doc-${docCounter}`;
    docs.set(id, { accountEmail: state.accountEmail, createdTime: Date.now(), sourceId });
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
    issued.delete(value);
    return new Response(null, { status: 200 });
  }

  function copy(fileId: string) {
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
    return json(200, { id: newDoc(fileId) });
  }

  function exportDoc(docId: string) {
    const doc = docs.get(docId);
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

  function deleteDoc(docId: string) {
    const doc = docs.get(docId);
    if (!doc) {
      return driveError(404, "notFound");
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

  function list(url: URL) {
    const query = url.searchParams.get("q") ?? "";
    const folderId = LIST_PARENT.exec(query)?.[1] ?? "";
    const all = [...files.values()].filter((file) => file.parent === folderId);
    const pageSize = Number(url.searchParams.get("pageSize") ?? "100");
    const start = Number(url.searchParams.get("pageToken") ?? "0");
    const from = state.listingOverlap && start > 0 ? start - 1 : start;
    const page = all.slice(from, start + pageSize);
    const body: FakeJsonObject = {
      files: page.map((file) => ({
        id: file.id,
        mimeType: file.mimeType,
        modifiedTime: file.modifiedTime,
        name: file.name,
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
    if (folders.has(id)) {
      return json(200, { id, mimeType: FOLDER, trashed: false });
    }
    const file = files.get(id);
    if (!file) {
      return driveError(404, "notFound");
    }
    if (url.searchParams.get("alt") === "media") {
      if (file.downloadSize !== undefined) {
        return new Response(streamOf(file.downloadSize), { status: 200 });
      }
      return new Response(`bytes-of-${id}`, { status: 200 });
    }
    return json(200, { id, mimeType: file.mimeType, trashed: false });
  }

  function drive(url: URL, init: RequestInit | undefined) {
    const method = init?.method ?? "GET";
    const path = url.pathname.replace("/drive/v3", "");
    if (path === "/about") {
      return state.accountLookupFails
        ? driveError(500, "backendError")
        : json(200, { user: { emailAddress: state.accountEmail } });
    }
    if (path === "/files" && method === "GET") {
      return list(url);
    }
    const copyMatch = COPY_PATH.exec(path);
    if (copyMatch && method === "POST") {
      return copy(decodeURIComponent(copyMatch[1]));
    }
    const exportMatch = EXPORT_PATH.exec(path);
    if (exportMatch) {
      return exportDoc(decodeURIComponent(exportMatch[1]));
    }
    const fileId = decodeURIComponent(FILE_PATH.exec(path)?.[1] ?? "");
    if (!fileId) {
      return driveError(400, "badRequest");
    }
    return method === "DELETE" ? deleteDoc(fileId) : getFile(fileId, url);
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
    return new Response(null, {
      headers: {
        Location: `https://www.googleapis.com/upload/drive/v3/files/session/${sessionId}`,
      },
      status: init?.method === "POST" ? 200 : 400,
    });
  }

  function uploadBytes(init: RequestInit | undefined) {
    const sourceId = bodyText(init?.body).replace("bytes-of-", "");
    return json(200, { id: newDoc(sourceId) });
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
      return uploadBytes(init);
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
    return route(input, init);
  };

  return {
    addFile(
      folderId: string,
      file: {
        behavior?: FakeFileBehavior;
        downloadSize?: number;
        id: string;
        mimeType: string;
        name: string;
        ocrText?: string;
        size?: number;
      }
    ) {
      files.set(file.id, {
        behavior: file.behavior ?? "ok",
        downloadSize: file.downloadSize,
        id: file.id,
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
      folders.add(folderId);
    },
    /** A temporary Doc already in the account, copied from `sourceId` (whose behavior applies). */
    addTempDoc(docId: string, sourceId: string) {
      docs.set(docId, { accountEmail: state.accountEmail, createdTime: Date.now(), sourceId });
    },
    calls,
    fetch: fetchImpl,
    /** Each live temporary Doc and the account it was created in. */
    liveTempDocAccounts: () =>
      [...docs.entries()].map(([id, doc]) => ({ accountEmail: doc.accountEmail, id })),
    liveTempDocs: () => [...docs.keys()],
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
    updateFile(fileId: string, changes: { behavior?: FakeFileBehavior; ocrText?: string }) {
      const file = files.get(fileId);
      if (file) {
        files.set(fileId, {
          ...file,
          behavior: changes.behavior ?? file.behavior,
          modifiedTime: new Date(Date.now()).toISOString(),
          ocrText: changes.ocrText ?? file.ocrText,
          version: file.version + 1,
        });
      }
    },
  };
}
