"use strict";
/**
 * Loaded before Next.js by `bun run test:layout`: answers the blog's questions with made-up stories,
 * so that the look of the public pages does not hang on what the live blog holds today.
 */
const SANITY = /^https:\/\/[^/]+\.sanity\.io\//;
const DAY = "2026-10-01T06:00:00Z";
const LONG = "A quiet week between the temples of the south, written down for those who go next";

const words = (text, style = "normal") => ({
  _key: text.slice(0, 12),
  _type: "block",
  children: [{ _key: "a", _type: "span", marks: [], text }],
  markDefs: [],
  style,
});
const story = (number, title = LONG) => ({
  _createdAt: DAY,
  _id: `story-${number}`,
  _updatedAt: DAY,
  author: {
    _id: "author",
    bio: [words("Writes about journeys.")],
    name: "Asha Rao",
    role: "Travel writer",
  },
  body: [
    words("How it began", "h2"),
    words("We left before the sun was up. ".repeat(12)),
    words("What to carry", "h2"),
    words("Water, a shawl and time. ".repeat(12)),
    // Three headings, or the story has no list of contents to press.
    words("The way back", "h2"),
    words("The same road looks different at noon. ".repeat(12)),
  ],
  categories: [{ _id: "category", description: "Journeys", title: "Pilgrimage" }],
  excerpt: "Eleven days, nine temples and one long train.",
  publishedAt: DAY,
  slug: { current: `story-${number}` },
  title,
  wordCount: 640,
});

function answer(query) {
  if (query.includes("slug.current == $slug")) {
    return { ...story(1), more: [story(2), story(3, "Short"), story(4)] };
  }
  if (query.includes("spiritualTrailGallery") || query.includes("spiritualtrails")) {
    return query.includes("perTrail") ? { legacy: null, perTrail: [] } : null;
  }
  if (query.includes('_type == "gallery"')) {
    return null;
  }
  return [1, 2, 3, 4, 5].map((number) => story(number, number === 3 ? "Short" : LONG));
}

const { fetch } = globalThis;
globalThis.fetch = async (address, init) => {
  const url = String(address?.url ?? address);
  if (!SANITY.test(url)) {
    return await fetch(address, init);
  }
  const asked = new URL(url).searchParams.get("query") ?? String(init?.body ?? "");
  return Response.json({ ms: 1, query: asked, result: answer(asked) });
};
