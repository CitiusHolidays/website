import { expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("next/navigation", () => ({ usePathname: () => "/portal" }));

const { PortalNavItemRow } = await import("./PortalNavItemRow");

const LABEL = /<span class="([^"]*)"[^>]*>All Sales Queries<\/span>/;
const SHORTENS = /truncate|line-clamp|text-ellipsis|whitespace-nowrap/;

test("A page's name in the menu wraps beside its work count and is never shortened", () => {
  const markup = renderToStaticMarkup(
    <PortalNavItemRow
      item={{ href: "/portal/queries", label: "All Sales Queries", page: "queries" }}
      pathname="/portal"
    />
  );
  const [, classes] = LABEL.exec(markup) ?? [];
  expect(classes).toContain("wrap-break-word");
  expect(classes).not.toMatch(SHORTENS);
});
