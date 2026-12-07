import { describe, expect, test } from "bun:test";
import { createFakeGoogleDrive } from "../../../test-helpers/fakeGoogleDrive";
import {
  buildAuthorizationUrl,
  deleteStaleTempDoc,
  driveFailureFor,
  exchangeAuthorizationCode,
  GOOGLE_DRIVE_SCOPES,
  GoogleDriveError,
  getAccountEmail,
  listFolderFiles,
  listStaleTempDocs,
  MAX_OCR_SOURCE_BYTES,
  missingGrantedScopes,
  ocrFileText,
  readCappedBytes,
  refreshAccessToken,
  revokeToken,
  withRequestTimeout,
} from "./googleDriveApi";

const TOKEN = "fake-access-token";
const CLIENT = { clientId: "client-id", clientSecret: "client-secret" };
const TAG = { createdAt: 1_700_000_000_000, resultId: "result-1" };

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
    expect(result.moreThanCap).toBe(false);
    expect(result.files.some((file) => file.id === "sub" || file.id === "elsewhere")).toBe(false);
  });

  test("stops at the cap and says there were more", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFolder("folder-1");
    for (let index = 0; index < 5; index += 1) {
      fake.addFile("folder-1", { id: `f${index}`, mimeType: "image/png", name: `${index}.png` });
    }
    const result = await listFolderFiles(fake.fetch, TOKEN, "folder-1", 3);
    expect(result.files).toHaveLength(3);
    expect(result.moreThanCap).toBe(true);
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
    expect(result.moreThanCap).toBe(true);
  });

  test("returns each file's Drive revision and size", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFolder("folder-1");
    fake.addFile("folder-1", { id: "f1", mimeType: "image/png", name: "a.png", size: 2048 });
    fake.updateFile("f1", { ocrText: "changed" });
    const [file] = (await listFolderFiles(fake.fetch, TOKEN, "folder-1", 10)).files;
    expect(file).toMatchObject({ id: "f1", revision: "2", size: 2048 });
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

  test("copies, exports and always deletes the temporary Doc", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, ocrText: "P<UTOERIKSSON<<ANNA<MARIA" });
    expect(await ocrFileText(fake.fetch, TOKEN, file, TAG)).toEqual({
      ok: true,
      tempDocDeleted: true,
      text: "P<UTOERIKSSON<<ANNA<MARIA",
    });
    expect(fake.liveTempDocs()).toEqual([]);
    expect(
      fake.calls.filter((call) => call.startsWith("POST") && call.endsWith("/copy"))
    ).toHaveLength(1);
  });

  test("deletes the temporary Doc even when the export fails", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "export_fails" });
    expect(await ocrFileText(fake.fetch, TOKEN, file, TAG)).toEqual({
      failure: "google_unavailable",
      ok: false,
      tempDocDeleted: true,
    });
    expect(fake.liveTempDocs()).toEqual([]);
  });

  test("reports a temporary Doc it could not delete after retries", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "delete_fails", ocrText: "text" });
    const result = await ocrFileText(fake.fetch, TOKEN, file, TAG);
    expect(result).toEqual({ ok: true, tempDocDeleted: false, text: "text" });
    expect(fake.calls.filter((call) => call.startsWith("DELETE"))).toHaveLength(3);
  });

  test("maps Request Too Large to too_large_for_drive_ocr", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "too_large" });
    expect(await failureCode(ocrFileText(fake.fetch, TOKEN, file, TAG))).toBe(
      "too_large_for_drive_ocr"
    );
  });

  test("maps Drive rate limits to rate_limited", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "rate_limited" });
    expect(await failureCode(ocrFileText(fake.fetch, TOKEN, file, TAG))).toBe("rate_limited");
  });

  test("falls back to download and import when Drive refuses the copy", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "copy_denied", ocrText: "imported text" });
    expect(await ocrFileText(fake.fetch, TOKEN, file, TAG)).toEqual({
      ok: true,
      tempDocDeleted: true,
      text: "imported text",
    });
    expect(fake.calls.some((call) => call.includes("/upload/drive/v3/files"))).toBe(true);
    expect(fake.liveTempDocs()).toEqual([]);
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
    await ocrFileText(fake.fetch, TOKEN, { id: "f1", mimeType: "image/png", name: "" }, TAG);
    await ocrFileText(fake.fetch, TOKEN, { id: "f2", mimeType: "image/png", name: "" }, TAG);
    await listStaleTempDocs(fake.fetch, TOKEN, Date.now(), 10);
    await deleteStaleTempDoc(fake.fetch, TOKEN, "temp-doc-1");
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
    expect(await failureCode(ocrFileText(fake.fetch, TOKEN, big, TAG))).toBe(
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
    expect(await failureCode(ocrFileText(fake.fetch, TOKEN, file, TAG))).toBe(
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

describe("temporary Doc cleanup", () => {
  test("tags every temporary Doc with app properties on the copy and import paths", async () => {
    const fake = createFakeGoogleDrive();
    const seen: Record<string, string>[] = [];
    fake.state.onExport = () => seen.push(...fake.liveTempDocProperties());
    fake.addFile("folder-1", { id: "f1", mimeType: "image/png", name: "", ocrText: "t" });
    fake.addFile("folder-1", {
      behavior: "copy_denied",
      id: "f2",
      mimeType: "image/png",
      name: "",
      ocrText: "t",
    });
    await ocrFileText(fake.fetch, TOKEN, { id: "f1", mimeType: "image/png", name: "" }, TAG);
    await ocrFileText(fake.fetch, TOKEN, { id: "f2", mimeType: "image/png", name: "" }, TAG);
    const expected = {
      citiusPassportOcr: "1",
      citiusPassportOcrCreatedAt: String(TAG.createdAt),
      citiusPassportOcrResult: "result-1",
    };
    expect(seen).toEqual([expected, expected]);
  });

  test("finds leftover temporary Docs by their app property and deletes them", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", {
      behavior: "delete_fails",
      id: "f1",
      mimeType: "image/png",
      name: "",
      ocrText: "t",
    });
    await ocrFileText(fake.fetch, TOKEN, { id: "f1", mimeType: "image/png", name: "" }, TAG);
    expect(fake.liveTempDocs()).toHaveLength(1);
    expect(await listStaleTempDocs(fake.fetch, TOKEN, Date.now() - 60_000, 50)).toEqual([]);
    const stale = await listStaleTempDocs(fake.fetch, TOKEN, Date.now() + 60_000, 50);
    expect(stale).toEqual([{ id: "temp-doc-1", resultId: "result-1" }]);
    fake.updateFile("f1", { behavior: "ok" });
    expect(await deleteStaleTempDoc(fake.fetch, TOKEN, "temp-doc-1")).toBe(true);
    expect(fake.liveTempDocs()).toEqual([]);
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
