import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";

/**
 * One full check at a time on this computer, for all checkouts and shells of one person.
 *
 * The turn is a lock on an open file (flock, the same call on Linux and macOS). Each step gets that open file as its
 * standard input and hands it on, so the lock stays while the check or anything it started is alive, and the system
 * frees it when the last of them is gone, however they ended. Process numbers and start times cannot tell that: a
 * check that was killed leaves its tests running, a number is used again, and a sandbox may not ask for either.
 * The file is empty, so a program that reads its input finds the end of it, as from /dev/null.
 *
 * It lies in /tmp by its full name, since HOME and TMPDIR can differ between two shells, and is opened only for reading,
 * so a sandbox that may not write there still meets the others.
 */
export const TURN_FILE = `/tmp/citius-full-run-${userInfo().uid}.lock`;
/** Set for everything a check starts: it is part of the same turn. */
export const TURN_VARIABLE = "CITIUS_FULL_RUN_TURN";
const LOOK_AGAIN_MS = 1000;
const LOCK_ALONE_AT_ONCE = 2 + 4;
const UNLOCK = 8;

interface Holder {
  folder: string;
  pid: number;
}

interface Turn {
  file: number;
  giveBack: () => boolean;
}

let turnFile: number | null = null;

/** What a step of a check gets as its input: the turn, or what this process got itself. */
export const turnInput = () => turnFile ?? "inherit";

/** Loaded late, because Node reads the settings of Vitest and Playwright and has no such module. */
async function loadFlock() {
  const { dlopen, FFIType } = await import("bun:ffi");
  const library = process.platform === "darwin" ? "libSystem.B.dylib" : "libc.so.6";
  const { flock } = dlopen(library, {
    flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
  }).symbols;
  return (file: number, how: number) => flock(file, how) === 0;
}

/** The lock file; null when it cannot be opened, or is not this person's own. */
function openTurnFile(path: string) {
  try {
    const file = openSync(
      path,
      constants.O_RDONLY + constants.O_CREAT + constants.O_NOFOLLOW,
      0o600
    );
    if (fstatSync(file).uid === userInfo().uid) {
      return file;
    }
    closeSync(file);
  } catch {
    // A sandbox can refuse to make the file and still let it be read.
    try {
      return openSync(path, constants.O_RDONLY + constants.O_NOFOLLOW);
    } catch {
      return null;
    }
  }
  return null;
}

/** /tmp is cleaned now and then. A lock on a file that is no longer there under its name meets nobody. */
function isStillThere(path: string, file: number) {
  try {
    return lstatSync(path).ino === fstatSync(file).ino;
  } catch {
    return false;
  }
}

const nameFile = (path: string) => `${path}.holder.json`;

/** Who has the turn, for the line that says so. Nothing depends on it. */
function readHolder(path: string): Holder | null {
  try {
    return JSON.parse(readFileSync(nameFile(path), "utf8"));
  } catch {
    return null;
  }
}

function writeHolder(path: string) {
  try {
    writeFileSync(
      nameFile(path),
      JSON.stringify({ folder: process.cwd(), pid: process.pid } satisfies Holder),
      { mode: 0o600 }
    );
    const now = new Date();
    utimesSync(path, now, now);
  } catch {
    // Only the name is missing then.
  }
}

function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error instanceof Error && "code" in error && error.code === "EPERM";
  }
}

function describe(path: string, holder: Holder | null) {
  const end = `If it hangs, end it with: kill -9 $(lsof -t ${path})`;
  if (!holder) {
    return `Another full check is running. This one starts when it ends. ${end}`;
  }
  const { folder, pid } = holder;
  return isRunning(pid)
    ? `Another full check is running (process ${pid} in ${folder}). This one starts when it ends. ${end}`
    : `The full check in ${folder} was stopped, but what it started still runs. This one starts when that ends. ${end}`;
}

/** Tries once. Gives the locked file, "taken", or null when there is no file to take turns with. */
async function tryTurn(path: string): Promise<Turn | "taken" | null> {
  const flock = await loadFlock();
  const file = openTurnFile(path);
  if (file === null) {
    return null;
  }
  if (flock(file, LOCK_ALONE_AT_ONCE) && isStillThere(path, file)) {
    return { file, giveBack: () => flock(file, UNLOCK) };
  }
  closeSync(file);
  return "taken";
}

/**
 * Waits for the turn and keeps it until this process and all it started have ended. The function it gives back ends the turn
 * at once, also for what still runs. "alone" is false when no turn could be taken at all.
 */
export async function takeTurn({
  path = TURN_FILE,
  write,
}: {
  path?: string;
  write: (line: string) => void;
}) {
  let told = "";
  let turn = await tryTurn(path);
  while (turn === "taken") {
    const line = describe(path, readHolder(path));
    if (line !== told) {
      write(line);
      told = line;
    }
    // biome-ignore lint/performance/noAwaitInLoops: this is the wait.
    await sleep(LOOK_AGAIN_MS);
    turn = await tryTurn(path);
  }
  if (turn === null) {
    return null;
  }
  const { file, giveBack } = turn;
  writeHolder(path);
  turnFile = file;
  return () => {
    if (turnFile === file) {
      turnFile = null;
      giveBack();
      closeSync(file);
    }
  };
}

/** Whether someone else has the turn now. */
export async function isTurnTaken(path = TURN_FILE) {
  const turn = await tryTurn(path);
  if (turn === null || turn === "taken") {
    return turn === "taken";
  }
  closeSync(turn.file);
  return false;
}
