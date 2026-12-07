import { describe, expect, test } from "bun:test";
import { createFakeGoogleDrive } from "../../../test-helpers/fakeGoogleDrive";
import {
  buildAuthorizationUrl,
  driveFailureFor,
  exchangeAuthorizationCode,
  GOOGLE_DRIVE_SCOPES,
  GoogleDriveError,
  getAccountEmail,
  listFolderFiles,
  missingGrantedScopes,
  ocrFileText,
  refreshAccessToken,
  revokeToken,
} from "./googleDriveApi";

const TOKEN = "fake-access-token";
const CLIENT = { clientId: "client-id", clientSecret: "client-secret" };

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
    expect(await ocrFileText(fake.fetch, TOKEN, file)).toEqual({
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
    expect(await ocrFileText(fake.fetch, TOKEN, file)).toEqual({
      failure: "google_unavailable",
      ok: false,
      tempDocDeleted: true,
    });
    expect(fake.liveTempDocs()).toEqual([]);
  });

  test("reports a temporary Doc it could not delete after retries", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "delete_fails", ocrText: "text" });
    const result = await ocrFileText(fake.fetch, TOKEN, file);
    expect(result).toEqual({ ok: true, tempDocDeleted: false, text: "text" });
    expect(fake.calls.filter((call) => call.startsWith("DELETE"))).toHaveLength(3);
  });

  test("maps Request Too Large to too_large_for_drive_ocr", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "too_large" });
    expect(await failureCode(ocrFileText(fake.fetch, TOKEN, file))).toBe("too_large_for_drive_ocr");
  });

  test("maps Drive rate limits to rate_limited", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "rate_limited" });
    expect(await failureCode(ocrFileText(fake.fetch, TOKEN, file))).toBe("rate_limited");
  });

  test("falls back to download and import when Drive refuses the copy", async () => {
    const fake = createFakeGoogleDrive();
    fake.addFile("folder-1", { ...file, behavior: "copy_denied", ocrText: "imported text" });
    expect(await ocrFileText(fake.fetch, TOKEN, file)).toEqual({
      ok: true,
      tempDocDeleted: true,
      text: "imported text",
    });
    expect(fake.calls.some((call) => call.includes("/upload/drive/v3/files"))).toBe(true);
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
