import { readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";

const APP = resolve("src/app");
const PAGE = /\/page\.(?:js|tsx)$/;
const SIGNED_IN = /^(?:portal|\(authenticated\))\//;
const FOLDER_ONLY = /\/?\([^)]+\)/g;
const NEARBY = /^\/\.?\/?/;
const VARIABLE = /\[[^\]]+\]/;
/** What stands for the variable part. Without a line here the page is asked for something unknown. */
const EXAMPLES = new Map([
  ["/blog/[slug]", "story-1"],
  ["/pilgrimage/[slug]", "kailash-aerial-3day"],
]);

const FILES = readdirSync(APP, { encoding: "utf8", recursive: true }).filter((file) =>
  PAGE.test(`/${file}`)
);
const addressOf = (file: string) =>
  `/${dirname(`./${file}`)}`.replace(FOLDER_ONLY, "").replace(NEARBY, "/");

/** Pages behind a sign-in, which the public build leaves out. */
export const SIGNED_IN_PAGES = FILES.filter((file) => SIGNED_IN.test(file)).map(addressOf);

/** Every page that needs no sign-in, read from the folders, with an address to open it at. */
export const PUBLIC_PAGES = FILES.filter((file) => !SIGNED_IN.test(file))
  .map(addressOf)
  .map((path) => ({ path, url: path.replace(VARIABLE, EXAMPLES.get(path) ?? "made-up") }))
  .sort((left, right) => (left.path < right.path ? -1 : 1));
