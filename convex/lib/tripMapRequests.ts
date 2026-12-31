/** What a cut asks of others on the web: bounded in number, time and size (`tripMapCut`). */

/** All that OpenFreeMap and the source of the heights learn: which app asks. */
const AGENT = "CitiusTraveller/1.0 (com.citiusholidays.app)";
/** Requests at once, whatever is asked for. One cut runs at a time, so this is the total. */
export const MAX_REQUESTS_AT_ONCE = 4;
const TRIES = 3;
const PATIENCE_MS = 20_000;

/** Trying the same request again cannot help. */
export class WorldRefused extends Error {}

/** The body, up to `most` bytes. The length it names is checked before anything is read. */
export async function readUpTo(answer: Response, most: number) {
  const tooLong = () => new Error(`An answer is longer than ${most} bytes`);
  if (Number(answer.headers.get("content-length")) > most) {
    throw tooLong();
  }
  const bytes = new Uint8Array(most);
  let size = 0;
  const reader = answer.body?.getReader();
  try {
    // biome-ignore lint/performance/noAwaitInLoops: a body is read in order.
    for (let part = await reader?.read(); part?.value; part = await reader?.read()) {
      if (size + part.value.length > most) {
        throw tooLong();
      }
      bytes.set(part.value, size);
      size += part.value.length;
    }
  } finally {
    reader?.releaseLock();
  }
  return bytes.subarray(0, size);
}

interface Patience {
  headers?: Record<string, string>;
  /** For one try. */
  patience?: number;
  tries?: number;
  /** After this moment it is not tried again, and a try under way is ended. */
  until?: number;
}

/** Every request of one cut goes through here: how many at once, for how long, and how often. */
export function openRequests(endsAt: number) {
  const running = new Set<AbortController>();
  const waiting: (() => void)[] = [];
  let free = MAX_REQUESTS_AT_ONCE;
  let closed = false;

  async function once<T>(
    url: string,
    { headers, patience = PATIENCE_MS, until = endsAt }: Patience,
    read: (answer: Response) => Promise<T>
  ) {
    if (free > 0) {
      free -= 1;
    } else {
      await new Promise<void>((resolve) => waiting.push(resolve));
    }
    const stop = new AbortController();
    const left = Math.min(until, endsAt) - Date.now();
    const timer = setTimeout(() => stop.abort(), Math.min(patience, Math.max(0, left)));
    running.add(stop);
    try {
      if (closed || left <= 0) {
        throw new WorldRefused("The cut has ended");
      }
      const answer = await fetch(url, {
        headers: { ...headers, "User-Agent": AGENT },
        // Both sources answer themselves; no other address is ever asked.
        redirect: "manual",
        signal: stop.signal,
      });
      try {
        return await read(answer);
      } catch (error) {
        // Left alone, a body that is not wanted would go on arriving.
        await answer.body?.cancel().catch(() => null);
        throw error;
      }
    } finally {
      clearTimeout(timer);
      running.delete(stop);
      const next = waiting.shift();
      if (next) {
        next();
      } else {
        free += 1;
      }
    }
  }

  return {
    async ask<T>(url: string, patience: Patience, read: (answer: Response) => Promise<T>) {
      for (let turn = 1; ; turn += 1) {
        try {
          // biome-ignore lint/performance/noAwaitInLoops: a try waits for the one before it.
          return await once(url, patience, read);
        } catch (error) {
          if (error instanceof WorldRefused || closed || turn === (patience.tries ?? TRIES)) {
            throw error;
          }
          await new Promise((resolve) => setTimeout(resolve, turn * turn * 1000));
        }
      }
    },
    /** Ends what is still under way, so nothing runs beside the next cut. */
    close() {
      closed = true;
      for (const stop of running) {
        stop.abort();
      }
    },
  };
}
export type Requests = ReturnType<typeof openRequests>;
