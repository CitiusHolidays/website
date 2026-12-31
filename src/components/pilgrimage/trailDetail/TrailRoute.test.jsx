import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { getTrailBySlug } from "@/data/trails";
import TrailRoute from "./TrailRoute";

const SLUGS = ["kailash-aerial-3day", "kailash-mansarovar-14day"];

test.each(SLUGS)("%s lists every item of a day ahead of that day's paragraph", (slug) => {
  const trail = getTrailBySlug(slug);
  const markup = renderToStaticMarkup(<TrailRoute trail={trail} />);
  let from = 0;
  for (const day of trail.itinerary) {
    for (const text of [
      ...day.highlights.map((item) => `>${renderToStaticMarkup(item)}</li>`),
      renderToStaticMarkup(day.desc),
    ]) {
      const at = markup.indexOf(text, from);
      expect(at).toBeGreaterThan(from);
      from = at;
    }
  }
});
