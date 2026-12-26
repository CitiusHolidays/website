import { linkFollowedFrom } from "./recordRowClick";

type Address = Pick<URL, "pathname" | "search">;

const address = ({ pathname, search }: Address) => `${pathname}${search}`;

/** The page a link opens, or null for another site, a file, a new tab or a place on this page. */
function pageBehind(link: HTMLAnchorElement | null): URL | null {
  if (!link?.href || link.target === "_blank" || link.hasAttribute("download")) {
    return null;
  }
  const url = new URL(link.href);
  const opensPage =
    url.origin === window.location.origin &&
    address(url) !== address(window.location) &&
    !url.pathname.startsWith("/api/");
  return opensPage ? url : null;
}

/** The page a person is about to open, when they point at `target`, focus it or touch it. */
export function pageAbout(target: EventTarget | null): string | null {
  const page = target instanceof Element ? pageBehind(linkFollowedFrom(target)) : null;
  return page && address(page);
}

function isOnScreen(link: Element) {
  const { bottom, height, top } = link.getBoundingClientRect();
  return height > 0 && bottom > 0 && top < window.innerHeight;
}

/** Links to portal pages, without those that wait until a person points at them (`PortalMenuLink`). */
const PAGE_LINKS = 'a[href^="/portal"]:not([data-waits-for-intent])';

/** The portal pages that the links on screen open. */
export function pagesOnScreen(): string[] {
  const pages = new Set<string>();
  for (const link of document.querySelectorAll<HTMLAnchorElement>(PAGE_LINKS)) {
    const page = pageBehind(link);
    if (page && isOnScreen(link)) {
      pages.add(address(page));
    }
  }
  return [...pages];
}

const SETTLED_AFTER_MS = 300;

/** Calls `look` once the page has settled after new content or a scroll. Gives back what stops it. */
export function whenPageChanges(look: () => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const lookSoon = () => {
    clearTimeout(timer);
    timer = setTimeout(look, SETTLED_AFTER_MS);
  };
  const observer = new window.MutationObserver(lookSoon);
  observer.observe(document.body, { childList: true, subtree: true });
  document.addEventListener("scrollend", lookSoon, true);
  return () => {
    clearTimeout(timer);
    observer.disconnect();
    document.removeEventListener("scrollend", lookSoon, true);
  };
}
