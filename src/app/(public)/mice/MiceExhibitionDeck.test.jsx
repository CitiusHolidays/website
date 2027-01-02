import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("next/image", () => ({
  default: ({ alt }) => <span aria-label={alt} role="img" />,
}));

const { default: MiceExhibitionDeck } = await import("./MiceExhibitionDeck");

const LABEL = /<span class="([^"]*)">Dealer conferences<\/span><\/button>/;
const SHORTENS = /truncate|line-clamp|text-ellipsis|whitespace-nowrap/;

test("The names under the event photos wrap and are never shortened", () => {
  const item = {
    caption: "A made-up event.",
    id: "plenary",
    label: "Dealer conferences",
    location: "Dealer conferences",
    photo: { alt: "A made-up hall", src: "/gallery/mice.webp" },
    scope: "Conference",
  };
  const [, classes] = LABEL.exec(renderToStaticMarkup(<MiceExhibitionDeck items={[item]} />)) ?? [];
  expect(classes).toContain("wrap-break-word");
  expect(classes).not.toMatch(SHORTENS);
});
