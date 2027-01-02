import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { coveredLegalLinks, unreachableOn } from "../../../test-helpers/drawnPages";

let pathname = "/";
mock.module("next/navigation", () => ({ usePathname: () => pathname }));
const [
  { default: AppChromeFrame },
  { default: Chatbot },
  { default: Footer },
  { default: PilgrimagePage },
] = await Promise.all([
  import("./AppChromeFrame"),
  import("@/components/ui/Chatbot"),
  import("./Footer"),
  import("@/app/(public)/pilgrimage/page.client"),
]);

async function drawnOn(path, page) {
  pathname = path;
  const footer = await Footer();
  return renderToStaticMarkup(
    <AppChromeFrame chatbot={<Chatbot />} footer={footer} header={null}>
      {page}
    </AppChromeFrame>
  );
}

test("The chat button and the Enquire bar leave the footer's legal links free", async () => {
  const about = await drawnOn("/about", <p>A page</p>);
  const pilgrimage = await drawnOn("/pilgrimage", <PilgrimagePage images={[]} />);
  const faults = await unreachableOn(
    [320, 390, 768, 1280, 1440].flatMap((width) => [
      { markup: about, name: "about", width },
      { markup: pilgrimage, name: "pilgrimage", width },
    ])
  );
  expect(coveredLegalLinks(faults)).toEqual([]);
}, 60_000);

test("The footer keeps all its links in the window at twice the text size", async () => {
  const about = await drawnOn("/about", <p>A page</p>);
  const faults = await unreachableOn(
    [320, 390].map((width) => ({ markup: about, name: "about", width })),
    "html{font-size:200%}"
  );
  // That link waits above the window until somebody tabs to it.
  expect(faults.filter((fault) => !fault.includes("Skip to main content"))).toEqual([]);
}, 60_000);
