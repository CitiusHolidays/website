import { expect, test } from "bun:test";
import { patientToken } from "./patientToken.js";

const YES = { data: { token: "t" }, error: null };
const NO = { data: null, error: { status: 401 } };
const yes = () => Promise.resolve(YES);
const no = () => Promise.resolve(NO);
const lost = () => Promise.reject(new TypeError("Failed to fetch"));

/** Asks with these answers in turn, and tells what came out after how many waits. */
async function asked(...answers) {
  const waits = [];
  const answer = await patientToken(
    () => answers.shift()(),
    (attempt) => {
      waits.push(attempt);
      return Promise.resolve();
    }
  );
  return { answer, waits };
}

test("a sign-in that is good is still good after the network was away", async () => {
  expect(await asked(lost, lost, yes)).toEqual({ answer: YES, waits: [0, 1] });
});

test.each([408, 429, 500, 503])(
  "a server that answers %i has not said signed out",
  async (status) => {
    const busy = () => Promise.resolve({ data: null, error: { status } });
    expect(await asked(busy, yes)).toEqual({ answer: YES, waits: [0] });
  }
);

test("a session that ended is ended at once, also right after the network was away", async () => {
  expect(await asked(no)).toEqual({ answer: NO, waits: [] });
  expect(await asked(lost, no)).toEqual({ answer: NO, waits: [0] });
});
