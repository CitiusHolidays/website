import { expect, mock, test } from "bun:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

mock.module("next/link", () => ({
  default: ({ onNavigate: _onNavigate, prefetch: _prefetch, ...props }) => <a {...props} />,
  useLinkStatus: () => ({ pending: false }),
}));
const { PortalBottomBar } = await import("./PortalBottomBar");

const items = [
  { href: "/portal", label: "Dashboard" },
  { href: "/portal/activity", label: "Activity" },
];

/** What each place of the phone's bar says, in order. */
function barSays(unreadCount) {
  const bar = JSDOM.fragment(
    renderToStaticMarkup(
      <PortalBottomBar
        items={items}
        onOpenMenu={() => undefined}
        pathname="/portal"
        unreadCount={unreadCount}
      />
    )
  );
  return [...bar.querySelectorAll("a, button")].map(({ textContent }) => textContent);
}

test("the phone bar says how many notices are unread, on Activity only", () => {
  const quiet = barSays(0);
  const [home, activity, more] = quiet;
  expect(barSays(3)).toEqual([home, `${activity}3 unread`, more]);
  expect(barSays(120)).toEqual([home, `${activity}99+ unread`, more]);
  expect(quiet.join(" ")).not.toContain("unread");
});
