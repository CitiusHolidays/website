/** Loads a part of the page once. A load that failed, as without a connection, is tried again. */
export function loadOnce<T>(load: () => Promise<T>): () => Promise<T> {
  let request: Promise<T> | null = null;
  return () => {
    request ??= load().catch((error) => {
      request = null;
      throw error;
    });
    return request;
  };
}
