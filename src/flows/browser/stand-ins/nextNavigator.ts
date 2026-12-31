import { followRoute, type LinkInstance, router } from "../app";

/** In place of the router's own operations, which `next/link` calls without asking its context. */
export function navigate(
  href: string,
  how: "push" | "replace",
  _scroll: number,
  link: LinkInstance | null
) {
  followRoute(href, how, link);
}
export const push = (href: string) => router.push(href);
export const replace = (href: string) => router.replace(href);
const nothing = () => undefined;
export const dispatchServerAction = nothing;
export const hmrRefresh = nothing;
export const prepare = nothing;
export const refresh = nothing;
export const restore = nothing;
export const traverse = nothing;
