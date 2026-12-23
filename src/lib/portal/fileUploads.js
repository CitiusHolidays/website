import { mapMutationError } from "@/lib/portal/runMutation";

const MAX_QUERY_ATTACHMENT_BYTES = 15 * 1024 * 1024;

/** Some files did not arrive. The others did, so only `filesLeft` may be sent again. */
class FilesNotUploadedError extends Error {
  constructor(message, filesLeft) {
    super(message);
    this.name = "FilesNotUploadedError";
    this.filesLeft = filesLeft;
  }
}

const didNotArrive = (file) => `${file.name} did not arrive. Save again to send it.`;

async function sendFile(uploadUrl, file) {
  const response = await fetch(uploadUrl, {
    body: file,
    headers: { "Content-Type": file.type || "application/octet-stream" },
    method: "POST",
  });
  if (!response.ok) {
    throw new Error(didNotArrive(file));
  }
  const { storageId } = await response.json();
  return storageId;
}

async function uploadEach(files, upload) {
  const results = await Promise.allSettled(files.map(upload));
  const filesLeft = files.filter((_, index) => results[index].status === "rejected");
  if (filesLeft.length > 0) {
    const { reason } = results.find((result) => result.status === "rejected");
    throw new FilesNotUploadedError(
      mapMutationError(reason, didNotArrive(filesLeft[0])),
      filesLeft
    );
  }
}

export async function uploadQueryFiles({ queryId, files, generateUploadUrl, attachQueryFile }) {
  await uploadEach(files, async (file) => {
    if (file.size > MAX_QUERY_ATTACHMENT_BYTES) {
      throw new Error(`${file.name} exceeds the 15 MB limit.`);
    }
    const uploadUrl = await generateUploadUrl({ queryId });
    const storageId = await sendFile(uploadUrl, file);
    await attachQueryFile({
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type || "application/octet-stream",
      queryId,
      storageId,
    });
  });
}

async function uploadEntityFiles({
  entityId,
  idField,
  files,
  generateUploadUrl,
  attachFile,
  generateUploadArgs,
}) {
  const uploadArgs = generateUploadArgs ?? { [idField]: entityId };
  await uploadEach(files, async (file) => {
    if (file.size > MAX_QUERY_ATTACHMENT_BYTES) {
      throw new Error(`${file.name} exceeds the 15 MB limit.`);
    }
    const uploadUrl = await generateUploadUrl(uploadArgs);
    const storageId = await sendFile(uploadUrl, file);
    await attachFile({
      [idField]: entityId,
      fileName: file.name,
      fileSize: file.size,
      mimeType: file.type || "application/octet-stream",
      storageId,
    });
  });
}

export async function uploadExpenseProofFiles({
  expenseId,
  files,
  generateUploadUrl,
  attachExpenseProof,
}) {
  await uploadEntityFiles({
    attachFile: attachExpenseProof,
    entityId: expenseId,
    files,
    generateUploadArgs: { expenseId },
    generateUploadUrl,
    idField: "expenseId",
  });
}
