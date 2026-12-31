import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { getTrailBySlug } from "@/data/trails";
import TrailBeforeYouGo from "./TrailBeforeYouGo";

const SLUGS = ["kailash-aerial-3day", "kailash-mansarovar-14day"];

test.each(SLUGS)("%s keeps every line, without icons, health and documents first", (slug) => {
  const trail = getTrailBySlug(slug);
  const { info } = trail;
  const markup = renderToStaticMarkup(<TrailBeforeYouGo trail={trail} />);
  const lines = [
    ...info.eligibility,
    ...info.medicalRequirements,
    ...info.whatToPack,
    ...(info.safetyNotes ?? []),
    info.bestTime,
    ...Object.values(info.borderInfo ?? {}),
    ...Object.values(info.visa ?? {}),
    info.mealPlan,
  ].filter(Boolean);
  for (const line of lines) {
    expect(markup).toContain(renderToStaticMarkup(line));
  }
  expect(markup).not.toContain("<svg");
  const documents = markup.indexOf(info.visa ? "Documents and connectivity" : "Border crossing");
  expect(documents).toBeGreaterThan(markup.indexOf("Medical requirements"));
  expect(documents).toBeLessThan(markup.indexOf("What to pack"));
});
