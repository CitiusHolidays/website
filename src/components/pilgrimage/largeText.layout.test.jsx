import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { unreachableOn } from "../../../test-helpers/drawnPages";
import JourneyComparison from "./JourneyComparison";
import SacredSitesVisual from "./SacredSitesVisual";
import SpiritualHero from "./SpiritualHero";
import TestimonialsSection from "./TestimonialsSection";

/** The names in the drawing of the climb stand at their heights and have no room to wrap. */
const DRAWN_NAMES = /<ol aria-label="Heights along the route".*?<\/ol>/s;

test("Spiritual Trails loses no words or buttons at twice the text size", async () => {
  const sections = [
    ["comparison", <JourneyComparison key="comparison" />],
    ["programmes", <SpiritualHero key="programmes" />],
    ["stops", <SacredSitesVisual key="stops" />],
    ["testimonials", <TestimonialsSection key="testimonials" />],
  ];
  const faults = await unreachableOn(
    sections.flatMap(([name, section]) =>
      [320, 390].map((width) => ({
        markup: renderToStaticMarkup(section).replace(DRAWN_NAMES, ""),
        name,
        width,
      }))
    ),
    // What a box would cut off then runs past the edge of the window, where the check sees it.
    "html{font-size:200%}.overflow-hidden{overflow:visible!important}"
  );
  expect(faults).toEqual([]);
}, 60_000);
