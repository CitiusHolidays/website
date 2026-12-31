import { expect, test } from "bun:test";
import { startAgain } from "./startAgain";
import { settle } from "./testPassport";

function createLine() {
  const calls: number[] = [];
  let answer: { no: (cause: Error) => void; yes: () => void } | null = null;
  const line = {
    calls,
    clear: (until: number) =>
      new Promise<void>((yes, no) => {
        calls.push(until);
        answer = { no, yes };
      }),
    isOpen: true,
    no: (cause: string) => answer?.no(new Error(cause)),
    readTime: () => Promise.resolve(1000),
    yes: () => answer?.yes(),
  };
  return line;
}

test("Start again gives the server five seconds of the server's own time", async () => {
  const line = createLine();
  const done = startAgain(line);
  await settle();
  expect(line.calls).toEqual([6000]);
  line.yes();
  await done;
});

test("Without a line, or without the server's time, nothing is sent", async () => {
  const closed = { ...createLine(), isOpen: false };
  await expect(startAgain(closed)).rejects.toThrow("NO_CONNECTION");
  const silent = { ...createLine(), readTime: () => new Promise<number>(() => undefined) };
  await expect(startAgain(silent, 5)).rejects.toThrow("NO_ANSWER");
  expect([...closed.calls, ...silent.calls]).toEqual([]);
});

test("Once it is sent, only the server says whether it happened", async () => {
  const line = createLine();
  let said = "nothing";
  startAgain(line, 5).then(
    () => {
      said = "yes";
    },
    (cause) => {
      said = String(cause);
    }
  );
  await new Promise((resolve) => setTimeout(resolve, 30));
  expect(said).toBe("nothing");
  line.no("TOO_LATE");
  await settle();
  expect(said).toBe("Error: TOO_LATE");
});
