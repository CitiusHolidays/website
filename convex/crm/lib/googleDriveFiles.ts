import { Option, Schema } from "effect";
import {
  bearer,
  DRIVE_URL,
  driveFailureFor,
  driveOk,
  type FetchLike,
  FOLDER_MIME_TYPE,
  GoogleDriveError,
  jsonBodyDecoder,
  readCappedBytes,
  UPLOAD_URL,
  withRequestTimeout,
} from "./googleDriveApi";

/**
 * The Drive calls behind a trip's own passport folder (ADR 0023): make the folder, put files in it,
 * rename, list and delete. Like `googleDriveApi`, every function takes its `fetch`, nothing here
 * logs, and errors carry a content-free code only.
 *
 * Folders and files are created under an id reserved at Google first (`files.generateIds`). Google
 * answers 409 when that id exists already, so a retry after a lost reply is the same folder or file,
 * never a second one.
 */

const LISTING_PAGE_SIZE = 1000;
const MAX_LISTING_PAGES = 30;
/** A page of 1000 files with their parents and checksums. */
const MAX_LISTING_BYTES = 4 * 1024 * 1024;
const CONFLICT = 409;
const NAME_LIMIT = 200;
const CONTROL_CHARACTERS = /\p{Cc}+/gu;
const SPACES = /\s+/g;

const IdsBody = Schema.Struct({ ids: Schema.Array(Schema.String) });
const readIds = jsonBodyDecoder(IdsBody, { ids: [] });
const CreatedBody = Schema.Struct({
  md5Checksum: Schema.optional(Schema.String),
  trashed: Schema.optional(Schema.Boolean),
});
const readCreated = jsonBodyDecoder(CreatedBody, {});
const LookedBody = Schema.Struct({
  md5Checksum: Schema.optional(Schema.String),
  parents: Schema.optional(Schema.Array(Schema.String)),
});
const readLooked = jsonBodyDecoder(LookedBody, {});
const ListedBody = Schema.Struct({
  files: Schema.Array(
    Schema.Struct({
      explicitlyTrashed: Schema.optional(Schema.Boolean),
      id: Schema.String,
      md5Checksum: Schema.optional(Schema.String),
      mimeType: Schema.String,
      parents: Schema.optional(Schema.Array(Schema.String)),
      size: Schema.optional(Schema.String),
    })
  ),
  incompleteSearch: Schema.optional(Schema.Boolean),
  nextPageToken: Schema.optional(Schema.String),
});
const decodeListed = Schema.decodeUnknownOption(Schema.fromJsonString(ListedBody));

function fileUrl(fileId: string, query = "") {
  return `${DRIVE_URL}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true${query}`;
}

interface DriveMetadata {
  id?: string;
  mimeType?: string;
  name?: string;
  parents?: string[];
  trashed?: boolean;
}

function jsonBody(accessToken: string, method: string, body: DriveMetadata): RequestInit {
  return {
    ...bearer(accessToken, { "Content-Type": "application/json; charset=UTF-8" }),
    body: JSON.stringify(body),
    method,
  };
}

/** A name as Drive gets it: one line, single-spaced, bounded. */
export function driveName(...parts: string[]) {
  return parts
    .join(" ")
    .replace(CONTROL_CHARACTERS, " ")
    .replace(SPACES, " ")
    .trim()
    .slice(0, NAME_LIMIT);
}

/** One id Google keeps for a folder or file that is about to be created. */
export async function reserveDriveId(fetchImpl: FetchLike, accessToken: string) {
  const response = await driveOk(
    withRequestTimeout(fetchImpl),
    `${DRIVE_URL}/files/generateIds?count=1&space=drive&type=files`,
    bearer(accessToken)
  );
  const [id] = (await readIds(response)).ids;
  if (!id) {
    throw new GoogleDriveError("unexpected_response");
  }
  return id;
}

export type DrivePlace = "gone" | "present";

/** Whether a folder or file is still there, outside the bin. */
export async function drivePlace(
  fetchImpl: FetchLike,
  accessToken: string,
  fileId: string
): Promise<DrivePlace> {
  const response = await withRequestTimeout(fetchImpl)(
    fileUrl(fileId, "&fields=id,trashed"),
    bearer(accessToken)
  );
  if (!response.ok) {
    const failure = await driveFailureFor(response);
    if (failure === "file_not_accessible") {
      return "gone";
    }
    throw new GoogleDriveError(failure);
  }
  return (await readCreated(response)).trashed === true ? "gone" : "present";
}

/** Makes the folder with its reserved id. `gone` when that id was used and binned since. */
export async function createDriveFolder(
  fetchImpl: FetchLike,
  accessToken: string,
  input: { folderId: string; name: string }
): Promise<DrivePlace> {
  const response = await withRequestTimeout(fetchImpl)(
    `${DRIVE_URL}/files?supportsAllDrives=true&fields=id`,
    jsonBody(accessToken, "POST", {
      id: input.folderId,
      mimeType: FOLDER_MIME_TYPE,
      name: input.name,
    })
  );
  if (response.status === CONFLICT) {
    return await drivePlace(fetchImpl, accessToken, input.folderId);
  }
  if (!response.ok) {
    throw new GoogleDriveError(await driveFailureFor(response));
  }
  return "present";
}

/** A file as Drive has it now, with its checksum, or `gone`. */
async function savedFile(fetchImpl: FetchLike, accessToken: string, fileId: string) {
  const response = await withRequestTimeout(fetchImpl)(
    fileUrl(fileId, "&fields=id,trashed,md5Checksum"),
    bearer(accessToken)
  );
  if (!response.ok) {
    throw new GoogleDriveError(await driveFailureFor(response));
  }
  return savedAs(await readCreated(response));
}

const savedAs = ({ md5Checksum, trashed }: typeof CreatedBody.Type) =>
  trashed === true
    ? { place: "gone" as const }
    : { checksum: md5Checksum, place: "present" as const };

/**
 * Puts one file into the folder under its reserved id. `gone` when the folder is no longer there or
 * is in the bin, which its files then are too.
 */
export async function createDriveFile(
  fetchImpl: FetchLike,
  accessToken: string,
  input: {
    bytes: Uint8Array<ArrayBuffer>;
    fileId: string;
    folderId: string;
    mimeType: string;
    name: string;
  }
): Promise<{ checksum?: string; place: DrivePlace }> {
  const timed = withRequestTimeout(fetchImpl);
  const start = await timed(
    `${UPLOAD_URL}?uploadType=resumable&supportsAllDrives=true&fields=id,trashed,md5Checksum`,
    {
      ...jsonBody(accessToken, "POST", {
        id: input.fileId,
        mimeType: input.mimeType,
        name: input.name,
        parents: [input.folderId],
      }),
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json; charset=UTF-8",
        "X-Upload-Content-Type": input.mimeType,
      },
    }
  );
  const session = start.headers.get("Location");
  const saved =
    start.ok && session
      ? await timed(session, {
          ...bearer(accessToken, { "Content-Type": input.mimeType }),
          body: input.bytes,
          method: "PUT",
        })
      : start;
  if (saved.status === CONFLICT) {
    return await savedFile(fetchImpl, accessToken, input.fileId);
  }
  if (!saved.ok) {
    const failure = await driveFailureFor(saved);
    if (failure === "file_not_accessible") {
      return { place: "gone" };
    }
    throw new GoogleDriveError(failure);
  }
  if (saved === start) {
    throw new GoogleDriveError("unexpected_response");
  }
  return savedAs(await readCreated(saved));
}

export async function renameDriveFile(
  fetchImpl: FetchLike,
  accessToken: string,
  fileId: string,
  name: string
) {
  await driveOk(
    withRequestTimeout(fetchImpl),
    fileUrl(fileId, "&fields=id"),
    jsonBody(accessToken, "PATCH", { name })
  );
}

export interface ListedPassportFile {
  checksum?: string;
  folderId: string;
  id: string;
  mimeType: string;
  size: number;
}

export interface DriveListing {
  files: ListedPassportFile[];
  /** Folders inside the ones asked for. What they hold is not in `files`. */
  subfolders: { folderId: string; id: string }[];
}

/**
 * The files and folders directly in any of these folders, in as few requests as Drive allows. Fails closed: a
 * page that is refused, cut short or malformed throws, so a caller never takes a part for the whole.
 */
export async function listDriveFolders(
  fetchImpl: FetchLike,
  accessToken: string,
  folderIds: readonly string[]
): Promise<DriveListing> {
  const timed = withRequestTimeout(fetchImpl);
  const asked = new Set(folderIds);
  const files = new Map<string, ListedPassportFile>();
  const subfolders = new Map<string, DriveListing["subfolders"][number]>();
  const url = new URL(`${DRIVE_URL}/files`);
  const parents = folderIds.map((id) => `'${id}' in parents`).join(" or ");
  url.searchParams.set("q", `(${parents}) and trashed = false`);
  url.searchParams.set(
    "fields",
    "nextPageToken,incompleteSearch,files(id,mimeType,size,md5Checksum,parents)"
  );
  url.searchParams.set("pageSize", String(LISTING_PAGE_SIZE));
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("includeItemsFromAllDrives", "true");
  for (let page = 1; page <= MAX_LISTING_PAGES; page += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each page needs the token of the one before.
    const response = await driveOk(timed, url.toString(), bearer(accessToken));
    const body = decodeListed(
      new TextDecoder().decode(await readCappedBytes(response, MAX_LISTING_BYTES))
    );
    if (Option.isNone(body) || body.value.incompleteSearch) {
      throw new GoogleDriveError("listing_incomplete");
    }
    for (const file of body.value.files) {
      const folderId = file.parents?.find((parent) => asked.has(parent));
      if (folderId && file.mimeType === FOLDER_MIME_TYPE) {
        subfolders.set(file.id, { folderId, id: file.id });
      } else if (folderId) {
        files.set(file.id, {
          checksum: file.md5Checksum,
          folderId,
          id: file.id,
          mimeType: file.mimeType,
          size: Number(file.size ?? 0),
        });
      }
    }
    if (!body.value.nextPageToken) {
      return { files: [...files.values()], subfolders: [...subfolders.values()] };
    }
    url.searchParams.set("pageToken", body.value.nextPageToken);
  }
  throw new GoogleDriveError("listing_incomplete");
}

/** What a file is now, just before it is deleted; null when it is not there. */
export async function lookAtFile(fetchImpl: FetchLike, accessToken: string, fileId: string) {
  const response = await withRequestTimeout(fetchImpl)(
    fileUrl(fileId, "&fields=id,md5Checksum,parents"),
    bearer(accessToken)
  );
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new GoogleDriveError(await driveFailureFor(response));
  }
  const { md5Checksum, parents = [] } = await readLooked(response);
  return { checksum: md5Checksum, folderIds: [...parents] };
}

/**
 * Whether anything at all, a subfolder included, is still directly in the folder. In the bin a folder
 * takes what is in it along; what somebody binned themselves before that does not count.
 */
export async function driveFolderIsEmpty(
  fetchImpl: FetchLike,
  accessToken: string,
  folderId: string,
  isInBin = false
) {
  const url = new URL(`${DRIVE_URL}/files`);
  url.searchParams.set("q", `'${folderId}' in parents${isInBin ? "" : " and trashed = false"}`);
  url.searchParams.set(
    "fields",
    "nextPageToken,incompleteSearch,files(id,mimeType,explicitlyTrashed)"
  );
  url.searchParams.set("supportsAllDrives", "true");
  url.searchParams.set("includeItemsFromAllDrives", "true");
  for (let page = 1; page <= MAX_LISTING_PAGES; page += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: each page needs the token of the one before.
    const response = await driveOk(
      withRequestTimeout(fetchImpl),
      url.toString(),
      bearer(accessToken)
    );
    const body = decodeListed(await response.text());
    if (Option.isNone(body) || body.value.incompleteSearch) {
      throw new GoogleDriveError("listing_incomplete");
    }
    if (body.value.files.some((file) => file.explicitlyTrashed !== true)) {
      return false;
    }
    if (!body.value.nextPageToken) {
      return true;
    }
    url.searchParams.set("pageToken", body.value.nextPageToken);
  }
  throw new GoogleDriveError("listing_incomplete");
}

const setBinned = async (
  fetchImpl: FetchLike,
  accessToken: string,
  folderId: string,
  trashed: boolean
) =>
  await withRequestTimeout(fetchImpl)(
    fileUrl(folderId, "&fields=id"),
    jsonBody(accessToken, "PATCH", { trashed })
  );

/**
 * Deletes a folder only when it is empty. Deleting takes along what is in it, and Drive has no "only if
 * empty", so the folder goes into the bin first, where nobody adds to it, and is looked into once more.
 * A passport that arrived meanwhile brings it back.
 */
export async function deleteEmptyFolder(
  fetchImpl: FetchLike,
  accessToken: string,
  folderId: string
): Promise<"deleted" | "not_empty" | "refused" | "retry"> {
  let isInBin = false;
  try {
    if (!(await driveFolderIsEmpty(fetchImpl, accessToken, folderId))) {
      return "not_empty";
    }
    isInBin = (await setBinned(fetchImpl, accessToken, folderId, true)).ok;
    if (!isInBin || (await driveFolderIsEmpty(fetchImpl, accessToken, folderId, true))) {
      return await deleteFromDrive(fetchImpl, accessToken, folderId);
    }
    return (await setBinned(fetchImpl, accessToken, folderId, false)).ok ? "not_empty" : "retry";
  } catch {
    if (isInBin) {
      // Not known to be empty, so it must not stay where Google clears it after a month.
      await setBinned(fetchImpl, accessToken, folderId, false).catch(() => undefined);
    }
    return "retry";
  }
}

/**
 * Deletes one file or folder for good. `refused` when Google says it is not the CRM's to delete: a
 * file a person put there belongs to them.
 */
export async function deleteFromDrive(
  fetchImpl: FetchLike,
  accessToken: string,
  fileId: string
): Promise<"deleted" | "refused" | "retry"> {
  try {
    const response = await withRequestTimeout(fetchImpl)(fileUrl(fileId), {
      ...bearer(accessToken),
      method: "DELETE",
    });
    if (response.ok) {
      return "deleted";
    }
    const { status } = response;
    const failure = await driveFailureFor(response);
    if (failure === "file_not_accessible" || failure === "insufficient_scope") {
      // Google also says "not found" for a file this app may not touch, so look before believing it.
      const look = await withRequestTimeout(fetchImpl)(
        fileUrl(fileId, "&fields=id"),
        bearer(accessToken)
      );
      return status === 404 && look.status === 404 ? "deleted" : "refused";
    }
    return "retry";
  } catch {
    return "retry";
  }
}
