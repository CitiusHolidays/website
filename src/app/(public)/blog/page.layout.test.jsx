import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { unreachableOn } from "../../../../test-helpers/drawnPages";

mock.module("@/sanity/cachedFetch", () => ({
  cachedSanityFetch: () =>
    Promise.resolve([
      {
        _createdAt: "2026-11-12T00:00:00Z",
        _id: "story",
        author: { name: "Asha Example", office: "Mumbai", role: "Planner" },
        body: [],
        excerpt: "A made-up story about a made-up journey.",
        slug: { current: "a-made-up-story" },
        title: "What a slow road teaches a first-time traveller",
        wordCount: 900,
      },
    ]),
}));
const { default: JournalIndexPage } = await import("./page");

/** The chat button's place from the top of the window to its foot: wherever the page is scrolled to. */
const CHAT_COLUMN = '<div class="fixed inset-y-0 right-6 z-50 w-14 sm:w-44"></div>';
const STORY_BUTTON = /<span aria-hidden="true" (class="[^"]*">Read the story.*?)<\/span>/s;

test("The chat button never stands over the lead story's button", async () => {
  const page = renderToStaticMarkup(await JournalIndexPage());
  // The whole story is one link, so its button is drawn and not pressed. Here it is a real one, and the
  // story's link stays out of its way.
  const markup = page.replace(STORY_BUTTON, "<button $1</button>") + CHAT_COLUMN;
  expect(markup).toContain("<button");
  const faults = await unreachableOn(
    [390, 768, 1024, 1280, 1440].map((width) => ({ markup, name: "blog", width })),
    "#journal-lead-title a::after{display:none}"
  );
  expect(faults.filter((fault) => fault.includes('"Read the story"'))).toEqual([]);
}, 60_000);
