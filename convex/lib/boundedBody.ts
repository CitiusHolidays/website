/** Reads a request body, or null as soon as it passes `maxBytes`. No body reads as empty. */
export async function readBoundedBody(request: Request, maxBytes: number) {
  if (Number(request.headers.get("content-length")) > maxBytes) {
    return null;
  }
  const reader = request.body?.getReader();
  if (!reader) {
    return new Blob();
  }
  const chunks: ArrayBuffer[] = [];
  let size = 0;
  try {
    while (true) {
      // biome-ignore lint/performance/noAwaitInLoops: Read sequentially to reject oversized bodies before buffering another chunk.
      const chunk = await reader.read();
      if (chunk.done) {
        break;
      }
      size += chunk.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(new Uint8Array(chunk.value).buffer);
    }
  } finally {
    reader.releaseLock();
  }
  return new Blob(chunks);
}
