import { describe, expect, test } from "bun:test";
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

describe("the words of every email", () => {
  for (const [name, build] of Object.entries(EMAIL_CASES)) {
    test(name, async () => {
      expect(saidBy(await build())).toMatchSnapshot();
    });
  }
});
