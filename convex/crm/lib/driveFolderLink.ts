/**
 * Reads a Google Drive folder ID from what staff paste: a folder link in any of its common forms,
 * or the bare ID. File links and other sites are refused rather than guessed at.
 */

const DRIVE_ID = /^[A-Za-z0-9_-]{10,128}$/;
const FOLDER_PATH = /\/folders\/([A-Za-z0-9_-]+)/;
const DRIVE_HOSTS = new Set(["drive.google.com", "docs.google.com"]);
const ID_QUERY_PATHS = new Set(["/open", "/folderview", "/drive/folderview"]);

export function parseDriveFolderId(input: string): string | null {
  const value = input.trim();
  if (DRIVE_ID.test(value)) {
    return value;
  }
  let url: URL;
  try {
    url = new URL(value.includes("://") ? value : `https://${value}`);
  } catch {
    return null;
  }
  if (!DRIVE_HOSTS.has(url.hostname.toLowerCase())) {
    return null;
  }
  const folderMatch = FOLDER_PATH.exec(url.pathname);
  if (folderMatch) {
    return DRIVE_ID.test(folderMatch[1]) ? folderMatch[1] : null;
  }
  const queryId = url.searchParams.get("id");
  if (queryId && ID_QUERY_PATHS.has(url.pathname) && DRIVE_ID.test(queryId)) {
    return queryId;
  }
  return null;
}
