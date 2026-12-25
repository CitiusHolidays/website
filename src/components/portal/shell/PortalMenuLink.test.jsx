import { afterEach, expect, mock, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("next/link", () => ({
  default: ({ prefetch, ...props }) => <a data-fetched={String(prefetch)} {...props} />,
}));
const { PortalMenuLink } = await import("./PortalMenuLink");

const FETCHED = /data-fetched="(\w+)"/;
const fetched = (href) =>
  renderToStaticMarkup(<PortalMenuLink href={href}>Page</PortalMenuLink>).match(FETCHED)[1];
const { connection } = navigator;
afterEach(() => {
  Object.defineProperty(navigator, "connection", { configurable: true, value: connection });
});

test("A page of the workspace is fetched as soon as its menu link shows", () => {
  expect(fetched("/portal")).toBe("auto");
  expect(fetched("/portal/job-cards")).toBe("auto");
  expect(fetched("/portal/job-cards?open=jobCard&id=one")).toBe("auto");
});

test("A page with code of its own is held back", () => {
  expect(fetched("/portal/post-tour-feedback")).toBe("false");
  expect(fetched("/portal/external-tour-managers")).toBe("false");
  expect(fetched("/portal/destination-pages")).toBe("false");
});

test("Nothing is fetched for a person whose browser saves data", () => {
  Object.defineProperty(navigator, "connection", {
    configurable: true,
    value: { saveData: true },
  });
  expect(fetched("/portal/job-cards")).toBe("false");
});

test("A link that waits for intent is fetched neither when it shows nor when the page is quiet", () => {
  const link = renderToStaticMarkup(
    <PortalMenuLink href="/portal" waitsForIntent>
      Page
    </PortalMenuLink>
  );
  expect(link.match(FETCHED)[1]).toBe("false");
  expect(link).toContain("data-waits-for-intent");
});
