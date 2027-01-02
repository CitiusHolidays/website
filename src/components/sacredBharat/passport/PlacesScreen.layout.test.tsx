import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { moduleStyles, unreachableOn } from "../../../../test-helpers/drawnPages";
import styles from "./passport.module.css";

mock.module("next/navigation", () => ({ usePathname: () => "/sacred-bharat/places" }));
const { default: PlacesScreen } = await import("./PlacesScreen");

const COLLECTIONS = /<fieldset aria-label="Collections".*?<\/fieldset>/s;
const BUTTON = /<button/g;

test("Every collection of sacred places can be scrolled to on a phone", async () => {
  const markup = renderToStaticMarkup(
    <div className={styles.game}>
      <PlacesScreen />
    </div>
  );
  expect(COLLECTIONS.exec(markup)?.[0].match(BUTTON)).toHaveLength(13);
  const faults = await unreachableOn(
    [320, 390].map((width) => ({ markup, name: "places", width })),
    moduleStyles("src/components/sacredBharat/passport/passport.module.css", styles)
  );
  expect(faults).toEqual([]);
}, 60_000);
