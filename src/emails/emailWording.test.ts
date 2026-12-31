import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";
import { EMAIL_CASES } from "../../test-helpers/emailCases";

/**
 * What an email says, apart from how it looks. The snapshot was taken before the Cover look, so a
 * change of look that moves one letter, link or line of the plain-text part fails here. After a
 * wanted change of wording, read the difference and run this file with `--update-snapshots`.
 */
function saidBy({ html, subject, text }: { html: string; subject: string; text: string }) {
  const { window } = new JSDOM(html);
  const { document } = window;
  const preview = document.querySelector("[data-skip-in-text]");
  const inboxLine = preview?.textContent
    ?.replace(/(?:\s|\u034F|[\u200B-\u200F]|\uFEFF)+/g, " ")
    .trim();
  preview?.remove();
  const said = {
    inboxLine,
    links: [...document.querySelectorAll("a")].map((link) => link.getAttribute("href")),
    subject,
    text: text.split("\n"),
    words: document.body.textContent?.replace(/\s+/g, " ").trim(),
  };
  window.close();
  return said;
}

// Read before the tests run, because a case without a record writes a new one and passes.
const RECORD = readFileSync(
  join(import.meta.dir, "__snapshots__/emailWording.test.ts.snap"),
  "utf8"
);

describe("the words of every email", () => {
  test("are on record", () => {
    const missing = [...EMAIL_CASES.keys()].filter(
      (name) => !RECORD.includes(`exports[\`the words of every email ${name} 1\`]`)
    );
    expect(missing).toEqual([]);
  });

  for (const [name, build] of EMAIL_CASES) {
    test(name, async () => {
      expect(saidBy(await build())).toMatchSnapshot();
    });
  }
});
