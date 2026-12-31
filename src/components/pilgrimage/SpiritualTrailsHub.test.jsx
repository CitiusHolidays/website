import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { getTrailsForHub, groupTrailsForHub } from "@/data/trails";
import SpiritualTrailsHub from "./SpiritualTrailsHub";

test("Every route links to its page; only routes on sale carry a photo and a button", () => {
  const trails = getTrailsForHub();
  const markup = renderToStaticMarkup(<SpiritualTrailsHub groups={groupTrailsForHub(trails)} />);
  for (const trail of trails) {
    expect(markup).toContain(`href="/pilgrimage/${trail.slug}"`);
    expect(markup).toContain(renderToStaticMarkup(trail.title));
  }
  const count = (text) => markup.split(text).length - 1;
  const onSale = trails.filter((trail) => trail.status === "published");
  expect(count("<img")).toBe(onSale.length);
  expect(count("View route")).toBe(onSale.length);
  expect(count(">Dates TBD<")).toBe(onSale.length);
  expect(count("Coming soon")).toBe(trails.length - onSale.length);
});
