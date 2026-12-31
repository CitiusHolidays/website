import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Locator } from "@playwright/test";
import { type Known, knownOn } from "./everyButton";
import { type WorkspacePage, workspaceOf } from "./workspacePages";

/** Where the workers of one run leave it for each other, so that only the first has to look. */
const sharedFile = (key: string) => {
  const folder = process.env.E2E_SHARED_FOLDER;
  return folder ? join(folder, `directors-${key.replace(/\W+/g, "-")}.json`) : null;
};

function readShared(key: string): Known | undefined {
  const file = sharedFile(key);
  if (!(file && existsSync(file))) {
    return;
  }
  // SAFETY: writeShared below is the only writer of these files.
  const { buttons, links } = JSON.parse(readFileSync(file, "utf8")) as {
    buttons: [string, string][];
    links: string[];
  };
  return { buttons: new Map(buttons), links: new Set(links) };
}

function writeShared(key: string, { buttons, links }: Known) {
  const file = sharedFile(key);
  if (file) {
    // Moved into place whole, so that another worker never reads half of it.
    const draft = `${file}.${process.pid}`;
    writeFileSync(draft, JSON.stringify({ buttons: [...buttons], links: [...links] }));
    renameSync(draft, file);
  }
}

/** What Directors have on each page and in its records, read once by each worker. */
const directors = new Map<string, Known>();

/** So that the other roles press only what Directors do not have. */
export async function whatDirectorsHave(
  { href }: WorkspacePage,
  open: (target: WorkspacePage) => Promise<Locator>,
  part = "page"
) {
  const key = `${href} ${part}`;
  const target = workspaceOf("admin").pages.find((own) => own.href === href);
  const known = directors.get(key) ?? readShared(key);
  if (known || !target) {
    return known;
  }
  const found = await knownOn(await open(target));
  directors.set(key, found);
  writeShared(key, found);
  return found;
}
