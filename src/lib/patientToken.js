const FIRST_WAIT_MS = 1000;
const LONGEST_WAIT_MS = 15_000;

/** Whether the server settled the question. A lost network, a busy server or one that fails did not. */
function isAnswer({ data, error }) {
  if (data?.token || !error) {
    return true;
  }
  return error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429;
}

/** Until the next try: longer each time, and at once when the network is back. */
function pause(attempt) {
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener("online", done);
      resolve();
    };
    const timer = setTimeout(done, Math.min(FIRST_WAIT_MS * 2 ** attempt, LONGEST_WAIT_MS));
    window.addEventListener("online", done);
  });
}

/**
 * Asks for the token that proves the sign-in until the server says yes or no. Convex takes "no token"
 * for signed out and never asks again, so a network that was away for a moment must not look like it.
 */
export async function patientToken(ask, wait = pause) {
  for (let attempt = 0; ; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: one try at a time, each after the last failed.
    const answer = await ask().catch(() => ({ data: null, error: { status: 0 } }));
    if (isAnswer(answer)) {
      return answer;
    }
    await wait(attempt);
  }
}
