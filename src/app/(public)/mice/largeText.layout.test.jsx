import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import PublicTrackRecord from "@/components/ui/PublicTrackRecord";
import { unreachableOn } from "../../../../test-helpers/drawnPages";
import MiceExhibitionDeck from "./MiceExhibitionDeck";
import MiceFormatFilmstrip from "./MiceFormatFilmstrip";
import { PROGRAMME_FORMATS, selectMiceEditorialMedia } from "./miceContent";

const STRIP = /<div[^>]*hidden h-\[36rem\]/;

test("MICE loses no words or buttons at twice the text size", async () => {
  const sections = [
    [
      "record",
      <PublicTrackRecord id="record" key="record" note="Our teams plan the whole trip." />,
    ],
    [
      "past events",
      <MiceExhibitionDeck items={selectMiceEditorialMedia([]).exhibition} key="deck" />,
    ],
    ...PROGRAMME_FORMATS.map(({ id }) => [
      id,
      <MiceFormatFilmstrip activeFormatId={id} key={id} onSelectFormat={() => undefined} />,
    ]),
  ];
  const faults = await unreachableOn(
    sections.flatMap(([name, section]) =>
      [320, 390, 1440].map((width) => ({ markup: renderToStaticMarkup(section), name, width }))
    ),
    // What a box would cut off then runs past the edge of the window, where the check sees it.
    "html{font-size:200%}.overflow-hidden{overflow:visible!important}"
  );
  expect(faults).toEqual([]);
}, 60_000);

test("The wide strip of event types gives way to the pills only when the text is enlarged", async () => {
  const markup = renderToStaticMarkup(
    <MiceFormatFilmstrip activeFormatId="conferences" onSelectFormat={() => undefined} />
  );
  expect(markup).toMatch(STRIP);
  // With the pills and the card taken away, a strip that is not drawn leaves nothing to press.
  const strip = `${markup}<style>.mt-8{display:none!important}</style>`;
  const covered = `${strip}<div class="fixed inset-0 z-50"></div>`;
  const pressable = async (extraCss) =>
    (await unreachableOn([{ markup: covered, name: "strip", width: 1440 }], extraCss)).length;
  expect(await pressable("")).toBeGreaterThan(0);
  expect(await pressable("html{font-size:200%}")).toBe(0);
}, 60_000);
