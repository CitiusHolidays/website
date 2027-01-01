import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import Footer from "@/components/layout/Footer";
import {
  coveredLegalLinks,
  moduleStyles,
  unreachableOn,
} from "../../../../test-helpers/drawnPages";
import styles from "./passport.module.css";

/** What GameSession measures: the message and the menu under it. */
const ROOM = 170;
const MENU = 74;

test("A passport message that stays leaves the footer's legal links free", async () => {
  const markup = renderToStaticMarkup(
    <>
      {await Footer()}
      <div className={styles.notice} style={{ height: ROOM - MENU }}>
        We cannot check
      </div>
    </>
  );
  const faults = await unreachableOn(
    [320, 390].map((width) => ({
      marks: `data-passport-menu data-passport-notice style="--passport-notice-room:${ROOM}px"`,
      markup,
      name: "passport",
      width,
    })),
    moduleStyles("src/components/sacredBharat/passport/passport.module.css", styles)
  );
  expect(coveredLegalLinks(faults)).toEqual([]);
}, 60_000);
