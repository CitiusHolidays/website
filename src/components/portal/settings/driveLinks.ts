/** Opens a file in Drive, for staff whose own Google account may see it. */
export function driveFileUrl(driveFileId: string) {
  return `https://drive.google.com/file/d/${encodeURIComponent(driveFileId)}/view`;
}

/** A folder in Drive, for a person to look into. */
export function driveFolderUrl(folderId: string) {
  return `https://drive.google.com/drive/folders/${encodeURIComponent(folderId)}`;
}
