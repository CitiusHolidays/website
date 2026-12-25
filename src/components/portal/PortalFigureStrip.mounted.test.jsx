import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { PortalFigureStrip } from "./PortalFigureStrip";

describe("Figure strip", () => {
  test("A long amount scales with its cell and is never cut", () => {
    const strip = renderToStaticMarkup(
      <PortalFigureStrip
        figures={[{ currency: "INR", label: "Advance pipeline", value: "48,04,80,120" }]}
      />
    );
    expect(strip).toContain("48,04,80,120");
    expect(strip).toContain("cqi");
    expect(strip).not.toContain("truncate");
  });

  test("Only a figure that opens a list is drawn as the white box that links have", () => {
    const cells = (figures) =>
      renderToStaticMarkup(<PortalFigureStrip figures={figures} />).match(/<li[^>]*>/g);
    const [link, plain] = cells([
      { href: "/portal/tickets", label: "Issued", value: "3" },
      { label: "Total revenue", value: "3" },
    ]);
    expect(link).toContain("bg-portal-panel");
    expect(plain).not.toContain("bg-portal-panel");
    expect(plain).toContain("bg-brand-light");
  });

  test("A figure without its value yet holds its place and is no link", () => {
    const strip = renderToStaticMarkup(
      <PortalFigureStrip figures={[{ href: "/portal/tickets", label: "Issued", value: null }]} />
    );
    expect(strip).toContain("Issued");
    expect(strip).not.toContain("<a");
  });
});
