/**
 * An in-memory stand-in for the Google OAuth and Drive v3 endpoints the Passport Name Scan calls.
 * Tests pass `fake.fetch` wherever the code takes a `fetch`, or stub the global `fetch` with it.
 * Every file and OCR text here is synthetic.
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
  id: string;
  mimeType: string;
  name: string;
  ocrText: string;
  parent: string;
}

interface FakeDoc {
  sourceId: string;
}

const AUTH = "Bearer fake-access-token";
const FOLDER = "application/vnd.google-apps.folder";
const LIST_PARENT = /^'([^']+)' in parents/;
const COPY_PATH = /^\/files\/([^/]+)\/copy$/;
const EXPORT_PATH = /^\/files\/([^/]+)\/export$/;
const FILE_PATH = /^\/files\/([^/]+)$/;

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

export function createFakeGoogleDrive() {
  const folders = new Set<string>();
  const files = new Map<string, FakeFile>();
  const docs = new Map<string, FakeDoc>();
  const uploads = new Map<string, string>();
  const calls: string[] = [];
  let docCounter = 0;
  const revoked: string[] = [];
  const state = {
    accountEmail: "crm-drive@citius.example",
    grantedScope:
      "https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file",
    invalidGrant: false,
    revoked,
  };

  function newDoc(sourceId: string) {
    docCounter += 1;
    const id = `temp-doc-${docCounter}`;
    docs.set(id, { sourceId });
    return id;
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
        refresh_token: "fake-refresh-token",
        scope: state.grantedScope,
        token_type: "Bearer",
      });
    }
    if (body.get("refresh_token") !== "fake-refresh-token") {
      return json(400, { error: "invalid_grant" });
    }
    return json(200, { access_token: "fake-access-token", expires_in: 3599 });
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

  function list(url: URL) {
    const query = url.searchParams.get("q") ?? "";
    const folderId = LIST_PARENT.exec(query)?.[1] ?? "";
    const all = [...files.values()].filter((file) => file.parent === folderId);
    const pageSize = Number(url.searchParams.get("pageSize") ?? "100");
    const start = Number(url.searchParams.get("pageToken") ?? "0");
    const page = all.slice(start, start + pageSize);
    const body: FakeJsonObject = {
      files: page.map((file) => ({
        id: file.id,
        mimeType: file.mimeType,
        name: file.name,
        size: "12345",
      })),
    };
    if (start + pageSize < all.length) {
      body.nextPageToken = String(start + pageSize);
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
      return new Response(`bytes-of-${id}`, { status: 200 });
    }
    return json(200, { id, mimeType: file.mimeType, trashed: false });
  }

  function drive(url: URL, init: RequestInit | undefined) {
    const method = init?.method ?? "GET";
    const path = url.pathname.replace("/drive/v3", "");
    if (path === "/about") {
      return json(200, { user: { emailAddress: state.accountEmail } });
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
    state.revoked.push(form.get("token") ?? "");
    return new Response(null, { status: 200 });
  }

  function upload(url: URL, init: RequestInit | undefined) {
    if (url.searchParams.get("uploadType") !== "resumable") {
      return driveError(400, "badRequest");
    }
    const sessionId = `session-${uploads.size + 1}`;
    uploads.set(sessionId, "");
    return new Response(null, {
      headers: {
        Location: `https://www.googleapis.com/upload/drive/v3/files/session/${sessionId}`,
      },
      status: init?.method === "POST" ? 200 : 400,
    });
  }

  function uploadBytes(init: RequestInit | undefined) {
    const body = init?.body;
    const text = body instanceof ArrayBuffer ? new TextDecoder().decode(body) : String(body);
    const sourceId = text.replace("bytes-of-", "");
    return json(200, { id: newDoc(sourceId) });
  }

  // The code under test always passes a URL string.
  function route(input: string, init?: RequestInit): Response {
    const url = new URL(input);
    calls.push(`${init?.method ?? "GET"} ${url.hostname}${url.pathname}`);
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

  // A thrown route error becomes a rejected promise, as a network failure would.
  const fetchImpl = (input: string, init?: RequestInit) =>
    new Promise<Response>((resolve) => resolve(route(input, init)));

  return {
    addFile(
      folderId: string,
      file: {
        behavior?: FakeFileBehavior;
        id: string;
        mimeType: string;
        name: string;
        ocrText?: string;
      }
    ) {
      files.set(file.id, {
        behavior: file.behavior ?? "ok",
        id: file.id,
        mimeType: file.mimeType,
        name: file.name,
        ocrText: file.ocrText ?? "",
        parent: folderId,
      });
    },
    addFolder(folderId: string) {
      folders.add(folderId);
    },
    calls,
    fetch: fetchImpl,
    liveTempDocs: () => [...docs.keys()],
    state,
  };
}
