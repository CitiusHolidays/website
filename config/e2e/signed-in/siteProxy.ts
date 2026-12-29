import { serve } from "bun";

/** The keys that prove a session's token. The local backend asks for them again on every request. */
const SIGN_IN_KEYS_PATH = "/api/auth/convex/jwks";
/** Short, because the first sign-ins of a run can still add a key. */
const KEYS_FRESH_MS = 5000;

/**
 * Stands in front of the backend's HTTP address and answers repeat requests for the sign-in keys,
 * which were two thirds of all the backend's work in a run. Everything else passes straight through.
 */
export function startSiteProxy(options: { port: number; target: string }) {
  let keys: { body: string; fetchedAt: number } | null = null;
  const server = serve({
    async fetch(request) {
      const { pathname, search } = new URL(request.url);
      const asksForKeys = request.method === "GET" && pathname === SIGN_IN_KEYS_PATH;
      if (asksForKeys && keys && Date.now() - keys.fetchedAt < KEYS_FRESH_MS) {
        return new Response(keys.body, { headers: { "content-type": "application/json" } });
      }
      const response = await fetch(`${options.target}${pathname}${search}`, {
        body: request.body,
        decompress: false,
        headers: request.headers,
        method: request.method,
        redirect: "manual",
      });
      if (asksForKeys && response.ok) {
        const body = await response.text();
        keys = { body, fetchedAt: Date.now() };
        return new Response(body, { headers: { "content-type": "application/json" } });
      }
      return response;
    },
    hostname: "127.0.0.1",
    // A passenger import or export can keep a request open for longer than Bun's usual ten seconds.
    idleTimeout: 120,
    port: options.port,
  });
  return server;
}
