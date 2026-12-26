import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ShortText } from "./ShortText";

describe("Short text", () => {
  test("Shows the short text and gives the whole one on hover and once to a screen reader", () => {
    const html = renderToStaticMarkup(<ShortText full="Ananya Bhattacharjee" short="Ananya B." />);
    expect(html).toBe(
      '<span aria-hidden="true" class="md:whitespace-nowrap" title="Ananya Bhattacharjee">Ananya B.</span><span class="sr-only">Ananya Bhattacharjee</span>'
    );
  });

  test("Is plain text when nothing was shortened", () => {
    expect(renderToStaticMarkup(<ShortText full="Goa" short="Goa" />)).toBe("Goa");
  });
});
