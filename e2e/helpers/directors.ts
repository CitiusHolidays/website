import type { Locator } from "@playwright/test";
import { type Known, knownOn } from "./everyButton";
import { type WorkspacePage, workspaceOf } from "./workspacePages";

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
  const known = directors.get(key);
  if (known || !target) {
    return known;
  }
  const found = await knownOn(await open(target));
  directors.set(key, found);
  return found;
}
