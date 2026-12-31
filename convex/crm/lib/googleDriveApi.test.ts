import { afterAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { createFakeGoogleDrive } from "../../../test-helpers/fakeGoogleDrive";
import {
  buildAuthorizationUrl,
  deleteTempDoc,
  driveFailureFor,
  exchangeAuthorizationCode,
  findTempDocs,
  GOOGLE_DRIVE_SCOPES,
  GoogleDriveError,
  getAccountEmail,
  listFolderFiles,
  MAX_OCR_SOURCE_BYTES,
  MAX_OCR_TEXT_BYTES,
  missingGrantedScopes,
  ocrFileText,
  readCappedBytes,
  refreshAccessToken,
  revokeToken,
  withRequestTimeout,
} from "./googleDriveApi";

const TOKEN = "fake-access-token";
const CLIENT = { clientId: "client-id", clientSecret: "client-secret" };

const { CONVEX_SITE_URL } = process.env;
beforeEach(() => {
  process.env.CONVEX_SITE_URL = "https://synthetic.convex.site";
});
afterAll(() => {
  if (CONVEX_SITE_URL === undefined) {
    Reflect.deleteProperty(process.env, "CONVEX_SITE_URL");
  } else {
    process.env.CONVEX_SITE_URL = CONVEX_SITE_URL;
  }
});

/** Hooks that record each temporary Doc id and answer whether the work is still wanted. */
function hooksFor(options: { current?: boolean; stillCurrent?: boolean } = {}) {
  const recorded: string[] = [];
  return {
    hooks: {
      recordTempDoc: (docId: string) => {
        recorded.push(docId);
        return Promise.resolve({ current: options.current ?? true, ref: docId });
      },
      stillCurrent: () => Promise.resolve(options.stillCurrent ?? true),
    },
    recorded,
  };
}

async function failureCode(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    return error instanceof GoogleDriveError ? error.code : "other";
  }
  return "none";
}

describe("OAuth", () => {
  test("asks for offline access, fresh consent and exactly the two Drive scopes", () => {
    const url = new URL(
      buildAuthorizationUrl({
        clientId: "client-id",
        redirectUri: "https://example.convex.site/google-drive/oauth/callback",
        state: "state-token",
      })
    );
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      access_type: "offline",
      client_id: "client-id",
      include_granted_scopes: "false",
      prompt: "consent",
      redirect_uri: "https://example.convex.site/google-drive/oauth/callback",
      response_type: "code",
      scope: GOOGLE_DRIVE_SCOPES.join(" "),
      state: "state-token",
    });
  });

  test("exchanges a code for a refresh token and the granted scopes", async () => {
    const fake = createFakeGoogleDrive();
    const result = await exchangeAuthorizationCode(fake.fetch, {
      ...CLIENT,
      code: "good-code",
      redirectUri: "https://example/callback",
    });
    expect(result).toEqual({
      accessToken: TOKEN,
      refreshToken: "fake-refresh-token",
      scopes: [...GOOGLE_DRIVE_SCOPES],
    });
    expect(missingGrantedScopes(result.scopes)).toEqual([]);
    expect(missingGrantedScopes([GOOGLE_DRIVE_SCOPES[1]])).toEqual([GOOGLE_DRIVE_SCOPES[0]]);
  });

  test("reports invalid_grant from the token endpoint", async () => {
    const fake = createFakeGoogleDrive();
    fake.state.invalidGrant = true;
    expect(
      await failureCode(
        refreshAccessToken(fake.fetch, { ...CLIENT, refreshToken: "fake-refresh-token" })
      )
    ).toBe("invalid_grant");
  });

  test("refreshes an access token and revokes the grant", async () => {
    const fake = createFakeGoogleDrive();
    await exchangeAuthorizationCode(fake.fetch, { ...CLIENT, code: "good-code", redirectUri: "x" });
    expect(
      await refreshAccessToken(fake.fetch, { ...CLIENT, refreshToken: "fake-refresh-token" })
    ).toBe(TOKEN);
    expect(await revokeToken(fake.fetch, "fake-refresh-token")).toBe(true);
    expect(fake.state.revoked).toEqual(["fake-refresh-token"]);
  });

  test("reads the connected account email", async () => {
    const fake = createFakeGoogleDrive();
    expect(await getAccountEmail(fake.fetch, TOKEN)).toBe("crm-drive@citius.example");
  });
});

describe("listFolderFiles", () => {
  test("lists the folder's own files across pages, without subfolders", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFolder("folder-1");
    for (let index = 0; index < 150; index += 1) {
      fake.addFile("folder-1", {
        id: `f${index}`,
        mimeType: "image/jpeg",
        name: `scan-${index}.jpg`,
      });
    }
    fake.addFile("folder-1", {
      id: "sub",
      mimeType: "application/vnd.google-apps.folder",
      name: "Sub",
    });
    fake.addFile("other", { id: "elsewhere", mimeType: "image/png", name: "x.png" });
    const result = await listFolderFiles(fake.fetch, TOKEN, "folder-1", 300);
    expect(result.files).toHaveLength(150);
    expect(result).toMatchObject({ complete: true, moreThanCap: false });
    expect(result.files.some((file) => file.id === "sub" || file.id === "elsewhere")).toBe(false);
  });

  test("lists a file Drive repeats across pages once", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFolder("folder-1");
    for (let index = 0; index < 150; index += 1) {
      fake.addFile("folder-1", { id: `f${index}`, mimeType: "image/png", name: `${index}.png` });
    }
    fake.state.listingOverlap = true;
    const result = await listFolderFiles(fake.fetch, TOKEN, "folder-1", 300);
    const ids = result.files.map((entry) => entry.id);
    expect(ids).toHaveLength(150);
    expect(new Set(ids).size).toBe(150);
  });

  test("stops at the cap and says there were more", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFolder("folder-1");
    for (let index = 0; index < 5; index += 1) {
      fake.addFile("folder-1", { id: `f${index}`, mimeType: "image/png", name: `${index}.png` });
    }
    const result = await listFolderFiles(fake.fetch, TOKEN, "folder-1", 3);
    expect(result.files).toHaveLength(3);
    expect(result).toMatchObject({ complete: false, moreThanCap: true });
  });

  test("reads at most five pages however large the cap", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFolder("folder-1");
    for (let index = 0; index < 700; index += 1) {
      fake.addFile("folder-1", { id: `f${index}`, mimeType: "image/png", name: `${index}.png` });
    }
    const result = await listFolderFiles(fake.fetch, TOKEN, "folder-1", 2000);
    expect(
      fake.calls.filter((call) => call === "GET www.googleapis.com/drive/v3/files")
    ).toHaveLength(5);
    expect(result.files).toHaveLength(500);
    expect(result).toMatchObject({ complete: false, moreThanCap: true });
  });

  test("returns each file's Drive revision and size", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFolder("folder-1");
    fake.addFile("folder-1", { id: "f1", mimeType: "image/png", name: "a.png", size: 2048 });
    fake.updateFile("f1", { ocrText: "changed" });
    const [file] = (await listFolderFiles(fake.fetch, TOKEN, "folder-1", 10)).files;
    expect(file).toMatchObject({ id: "f1", revision: "2", size: 2048 });
  });

  test.each([
    ["error", "google_unavailable"],
    ["malformed", "listing_incomplete"],
    ["oversized", "listing_incomplete"],
    ["truncated", "listing_incomplete"],
  ] as const)(
    "fails closed when the second page is %s (%s), never returning a shorter list",
    async (kind, expected) => {
      const fake = createFakeGoogleDrive();
      fake.addFolder("folder-1");
      for (let index = 0; index < 150; index += 1) {
        fake.addFile("folder-1", { id: `f${index}`, mimeType: "image/png", name: `${index}.png` });
      }
      fake.state.listingFault = { kind, page: 2 };
      expect(await failureCode(listFolderFiles(fake.fetch, TOKEN, "folder-1", 300))).toBe(expected);
    }
  );

  test("fails closed on a malformed first page instead of reading it as an empty folder", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFolder("folder-1");
    fake.addFile("folder-1", { id: "f1", mimeType: "image/png", name: "a.png" });
    fake.state.listingFault = { kind: "malformed", page: 1 };
    expect(await failureCode(listFolderFiles(fake.fetch, TOKEN, "folder-1", 300))).toBe(
      "listing_incomplete"
    );
  });

  test("reports a missing folder and a file that is not a folder", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { id: "a-file", mimeType: "image/png", name: "x.png" });
    expect(await failureCode(listFolderFiles(fake.fetch, TOKEN, "missing", 300))).toBe(
      "folder_not_found"
    );
    expect(await failureCode(listFolderFiles(fake.fetch, TOKEN, "a-file", 300))).toBe(
      "not_a_folder"
    );
  });
});

describe("ocrFileText", () => {
  const file = { id: "f1", mimeType: "image/jpeg", name: "scan.jpg" };

  test("copies, records the Doc before exporting it, and always deletes it", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, ocrText: "P<UTOERIKSSON<<ANNA<MARIA" });
    const { hooks, recorded } = hooksFor();
    const recordedAtExport: string[][] = [];
    fake.state.onExport = () => recordedAtExport.push([...recorded]);
    expect(await ocrFileText(fake.fetch, TOKEN, file, hooks)).toEqual({
      ok: true,
      tempDoc: { deleted: true, ref: "temp-doc-1" },
      text: "P<UTOERIKSSON<<ANNA<MARIA",
    });
    expect(recordedAtExport).toEqual([["temp-doc-1"]]);
    expect(fake.liveTempDocs()).toEqual([]);
    expect(
      fake.calls.filter((call) => call.startsWith("POST") && call.endsWith("/copy"))
    ).toHaveLength(1);
  });

  test("refuses exported text too long to be a passport page, and deletes the Doc", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, ocrText: "A".repeat(MAX_OCR_TEXT_BYTES + 1) });
    expect(MAX_OCR_TEXT_BYTES).toBe(256 * 1024);
    expect(await ocrFileText(fake.fetch, TOKEN, file, hooksFor().hooks)).toEqual({
      failure: "ocr_failed",
      ok: false,
      tempDoc: { deleted: true, ref: "temp-doc-1" },
    });
    expect(fake.liveTempDocs()).toEqual([]);
  });

  test("deletes the temporary Doc even when the export fails", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "export_fails" });
    expect(await ocrFileText(fake.fetch, TOKEN, file, hooksFor().hooks)).toEqual({
      failure: "google_unavailable",
      ok: false,
      tempDoc: { deleted: true, ref: "temp-doc-1" },
    });
    expect(fake.liveTempDocs()).toEqual([]);
  });

  test("reports a temporary Doc it could not delete after retries", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "delete_fails", ocrText: "text" });
    const result = await ocrFileText(fake.fetch, TOKEN, file, hooksFor().hooks);
    expect(result).toEqual({
      ok: true,
      tempDoc: { deleted: false, ref: "temp-doc-1" },
      text: "text",
    });
    expect(fake.calls.filter((call) => call.startsWith("DELETE"))).toHaveLength(3);
  });

  test("creates no Doc when the work is no longer wanted", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, ocrText: "text" });
    expect(
      await ocrFileText(fake.fetch, TOKEN, file, hooksFor({ stillCurrent: false }).hooks)
    ).toEqual({
      failure: "superseded",
      ok: false,
      tempDoc: null,
    });
    expect(fake.calls).toEqual([]);
  });

  test("deletes, without exporting, a Doc whose work ended while Drive created it", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, ocrText: "text" });
    expect(await ocrFileText(fake.fetch, TOKEN, file, hooksFor({ current: false }).hooks)).toEqual({
      failure: "superseded",
      ok: false,
      tempDoc: { deleted: true, ref: "temp-doc-1" },
    });
    expect(fake.calls.some((call) => call.endsWith("/export"))).toBe(false);
    expect(fake.liveTempDocs()).toEqual([]);
  });

  test("deletes a Doc it cannot record at once, then reports the failure", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, ocrText: "text" });
    const hooks = {
      recordTempDoc: () => Promise.reject(new Error("record failed")),
      stillCurrent: () => Promise.resolve(true),
    };
    expect(await failureCode(ocrFileText(fake.fetch, TOKEN, file, hooks))).toBe("other");
    expect(fake.calls.some((call) => call.endsWith("/export"))).toBe(false);
    expect(fake.liveTempDocs()).toEqual([]);
  });

  test("marks every temporary Doc it makes, copied or imported", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, ocrText: "text" });
    const before = Date.now();
    const ids: string[] = [];
    const hooks = {
      recordTempDoc: (id: string) => {
        ids.push(id);
        return Promise.reject(new Error("keep it"));
      },
      stillCurrent: () => Promise.resolve(true),
    };
    const keep = (input: string, init?: RequestInit) =>
      init?.method === "DELETE"
        ? Promise.resolve(new Response(null, { status: 204 }))
        : fake.fetch(input, init);
    await failureCode(ocrFileText(keep, TOKEN, file, hooks));
    await failureCode(ocrFileText(keep, TOKEN, { ...file, bytes: new Uint8Array([1]) }, hooks));
    expect(ids).toHaveLength(2);
    expect(fake.liveTempDocs()).toEqual(ids);
    expect(await findTempDocs(fake.fetch, TOKEN, Date.now())).toEqual(ids);
    expect(await findTempDocs(fake.fetch, TOKEN, before - 1)).toEqual([]);
    process.env.CONVEX_SITE_URL = "https://another.convex.site";
    expect(await findTempDocs(fake.fetch, TOKEN, Date.now())).toEqual([]);
    Reflect.deleteProperty(process.env, "CONVEX_SITE_URL");
    expect(await findTempDocs(fake.fetch, TOKEN, Date.now())).toEqual([]);
  });

  test("looks for temporary Docs past a full page of recent ones", async () => {
    const page = (madeAt: string, ids: string[], nextPageToken?: string) =>
      Response.json({
        files: ids.map((id) => ({
          appProperties: {
            citiusMadeAt: madeAt,
            citiusTemporaryCopyOf: "synthetic.convex.site",
          },
          id,
          ownedByMe: true,
        })),
        nextPageToken,
      });
    const recent = Array.from({ length: 100 }, (_, index) => `recent-${index}`);
    const pages = (input: string) =>
      Promise.resolve(
        new URL(input).searchParams.has("pageToken")
          ? page("50", ["lost"])
          : page("9000", recent, "more")
      );
    expect(await findTempDocs(pages, TOKEN, 100)).toEqual(["lost"]);
  });

  test("says so when that delete fails too, without naming the Doc", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "delete_fails", ocrText: "text" });
    const logged = spyOn(console, "error").mockImplementation(() => undefined);
    const hooks = {
      recordTempDoc: () => Promise.reject(new Error("record failed")),
      stillCurrent: () => Promise.resolve(true),
    };
    expect(await failureCode(ocrFileText(fake.fetch, TOKEN, file, hooks))).toBe("other");
    expect(logged.mock.calls).toEqual([
      ["A temporary Google Drive copy could be neither recorded nor deleted."],
    ]);
    logged.mockRestore();
  });

  test("maps Request Too Large to too_large_for_drive_ocr", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "too_large" });
    expect(await failureCode(ocrFileText(fake.fetch, TOKEN, file, hooksFor().hooks))).toBe(
      "too_large_for_drive_ocr"
    );
  });

  test("maps Drive rate limits to rate_limited", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "rate_limited" });
    expect(await failureCode(ocrFileText(fake.fetch, TOKEN, file, hooksFor().hooks))).toBe(
      "rate_limited"
    );
  });

  test("falls back to download and import when Drive refuses the copy", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "copy_denied", ocrText: "imported text" });
    const { hooks, recorded } = hooksFor();
    expect(await ocrFileText(fake.fetch, TOKEN, file, hooks)).toEqual({
      ok: true,
      tempDoc: { deleted: true, ref: "temp-doc-1" },
      text: "imported text",
    });
    expect(recorded).toEqual(["temp-doc-1"]);
    expect(fake.calls.some((call) => call.includes("/upload/drive/v3/files"))).toBe(true);
    expect(fake.liveTempDocs()).toEqual([]);
  });
});

describe("deleteTempDoc", () => {
  test("deletes a recorded Doc by id, counts one already gone as deleted, and reports a refusal", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", {
      behavior: "delete_fails",
      id: "f1",
      mimeType: "image/png",
      name: "",
      ocrText: "t",
    });
    await ocrFileText(
      fake.fetch,
      TOKEN,
      { id: "f1", mimeType: "image/png", name: "" },
      hooksFor().hooks
    );
    expect(await deleteTempDoc(fake.fetch, TOKEN, "temp-doc-1")).toBe(false);
    fake.updateFile("f1", { behavior: "ok" });
    expect(await deleteTempDoc(fake.fetch, TOKEN, "temp-doc-1")).toBe(true);
    expect(fake.liveTempDocs()).toEqual([]);
    expect(await deleteTempDoc(fake.fetch, TOKEN, "temp-doc-1")).toBe(true);
  });
});

describe("request budgets", () => {
  test("every Google request carries an abort signal", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFolder("folder-1");
    fake.addFile("folder-1", { id: "f1", mimeType: "image/png", name: "a.png", ocrText: "t" });
    fake.addFile("folder-1", {
      behavior: "copy_denied",
      id: "f2",
      mimeType: "image/png",
      name: "b.png",
      ocrText: "t",
    });
    await exchangeAuthorizationCode(fake.fetch, { ...CLIENT, code: "good-code", redirectUri: "x" });
    await refreshAccessToken(fake.fetch, { ...CLIENT, refreshToken: "fake-refresh-token" });
    await getAccountEmail(fake.fetch, TOKEN);
    await listFolderFiles(fake.fetch, TOKEN, "folder-1", 10);
    const { hooks } = hooksFor();
    await ocrFileText(fake.fetch, TOKEN, { id: "f1", mimeType: "image/png", name: "" }, hooks);
    await ocrFileText(fake.fetch, TOKEN, { id: "f2", mimeType: "image/png", name: "" }, hooks);
    await deleteTempDoc(fake.fetch, TOKEN, "temp-doc-1");
    await revokeToken(fake.fetch, "fake-refresh-token");
    expect(fake.signals.length).toBeGreaterThan(10);
    expect(fake.signals.every((signal) => signal instanceof AbortSignal)).toBe(true);
  });

  test("a request that never answers is aborted and reported as google_unavailable", async () => {
    const hanging = (_input: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    expect(await failureCode(withRequestTimeout(hanging, 10)("https://example.test"))).toBe(
      "google_unavailable"
    );
  });

  test("refuses a file over the size cap before downloading or copying it", async () => {
    const fake = createFakeGoogleDrive();
    const big = { id: "f1", mimeType: "image/png", name: "", size: MAX_OCR_SOURCE_BYTES + 1 };
    fake.addFile("folder-1", { ...big, ocrText: "text" });
    expect(await failureCode(ocrFileText(fake.fetch, TOKEN, big, hooksFor().hooks))).toBe(
      "too_large_for_drive_ocr"
    );
    expect(fake.calls).toEqual([]);
  });

  test("stops a download that streams past the cap and creates no temporary Doc", async () => {
    const fake = createFakeGoogleDrive();
    const file = { id: "f1", mimeType: "image/png", name: "", size: 100 };
    fake.addFile("folder-1", {
      ...file,
      behavior: "copy_denied",
      downloadSize: MAX_OCR_SOURCE_BYTES + 1,
    });
    expect(await failureCode(ocrFileText(fake.fetch, TOKEN, file, hooksFor().hooks))).toBe(
      "too_large_for_drive_ocr"
    );
    expect(fake.calls.some((call) => call.startsWith("PUT"))).toBe(false);
    expect(fake.liveTempDocs()).toEqual([]);
  });

  test("refuses a body whose declared length is over the cap without reading it", async () => {
    const response = new Response("small", { headers: { "Content-Length": "999" } });
    expect(await failureCode(readCappedBytes(response, 10))).toBe("too_large_for_drive_ocr");
    expect(await readCappedBytes(new Response("abc"), 10)).toEqual(new TextEncoder().encode("abc"));
  });
});

describe("driveFailureFor", () => {
  test.each([
    [413, {}, "too_large_for_drive_ocr"],
    [
      403,
      { error: { errors: [{ reason: "exportSizeLimitExceeded" }] } },
      "too_large_for_drive_ocr",
    ],
    [429, {}, "rate_limited"],
    [403, { error: { errors: [{ reason: "dailyLimitExceeded" }] } }, "rate_limited"],
    [401, {}, "unauthorized"],
    [403, { error: { errors: [{ reason: "insufficientPermissions" }] } }, "insufficient_scope"],
    [404, {}, "file_not_accessible"],
    [503, {}, "google_unavailable"],
    [400, {}, "unexpected_response"],
  ])("maps %i %j to %s", async (status, body, expected) => {
    expect(await driveFailureFor(new Response(JSON.stringify(body), { status }))).toBe(expected);
  });
});
