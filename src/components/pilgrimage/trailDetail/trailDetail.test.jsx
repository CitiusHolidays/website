import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { getTrailBySlug } from "@/data/trails";
import TrailHero from "../TrailHeroSlideshow";
import DepartureCard, { seasonFromBatches } from "./DepartureCard";
import TrailBooking from "./TrailBooking";

const ENQUIRY_HREF = 'href="/contact?intent=pilgrimage-enquiry"';
const CALLBACK_HREF = 'href="/contact?intent=pilgrimage-callback"';

const COMING_SOON = {
  bookingOptions: [],
  quickFacts: { difficulty: "TBC", duration: "To be announced", route: "Kailash region" },
  slug: "synthetic-coming-soon",
  status: "comingSoon",
  title: "Synthetic trail",
};

describe("Departure card", () => {
  test("Reads the season from the date lines as written", () => {
    expect(
      seasonFromBatches([{ dates: ["June to September, dates TBD (multiple batches)"] }])
    ).toEqual({
      first: 5,
      last: 8,
    });
    expect(seasonFromBatches([{ dates: ["Dates to follow"] }])).toBeNull();
    expect(seasonFromBatches([])).toBeNull();
  });

  test("Shows every date line from the trail data unchanged", () => {
    const trail = getTrailBySlug("kailash-mansarovar-14day");
    const markup = renderToStaticMarkup(<DepartureCard trail={trail} />);
    for (const batch of trail.departures.batches) {
      for (const line of batch.dates) {
        expect(markup).toContain(renderToStaticMarkup(line));
      }
    }
    expect(markup).toContain(ENQUIRY_HREF);
    expect(markup).toContain(CALLBACK_HREF);
  });

  test("Says dates are not published when a trail is coming soon, and hides placeholder facts", () => {
    const markup = renderToStaticMarkup(<DepartureCard trail={COMING_SOON} />);
    expect(markup).toContain("Dates are not published yet");
    expect(markup).toContain("Register interest");
    expect(markup).not.toContain("TBC");
    expect(markup).not.toContain("brochure");
  });
});

describe("Trail hero", () => {
  test("Shows the season beside a published trail and nothing on a trail without one", () => {
    const hero = (trail) => renderToStaticMarkup(<TrailHero trail={trail} />);
    expect(hero(getTrailBySlug("kailash-mansarovar-14day"))).toContain("Dates TBD");
    expect(hero(COMING_SOON)).not.toContain("TBD");
  });
});

describe("Trail booking band", () => {
  test("Asks for interest, not a brochure, on a coming-soon trail", () => {
    const markup = renderToStaticMarkup(<TrailBooking trail={COMING_SOON} />);
    expect(markup).toContain("Register your interest");
    expect(markup).not.toContain("brochure");
    expect(markup).not.toContain("departure batches");
    expect(markup).toContain(ENQUIRY_HREF);
    expect(markup).toContain(CALLBACK_HREF);
  });

  test("Offers the brochure and the trail's booking options on a published trail", () => {
    const trail = getTrailBySlug("kailash-mansarovar-14day");
    const markup = renderToStaticMarkup(<TrailBooking trail={trail} />);
    expect(markup).toContain("Request detailed brochure");
    expect(markup).toContain("June–September, dates TBD");
    expect(markup).toContain(ENQUIRY_HREF);
    for (const option of trail.bookingOptions) {
      expect(markup).toContain(renderToStaticMarkup(option.label));
    }
  });
});
