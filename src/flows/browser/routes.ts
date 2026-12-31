import { readdirSync } from "node:fs";
import { join } from "node:path";

const ROUTE_GROUP = /^\(.*\)$/;
const CATCH_ALL = /^\[\[?\.\.\.([^\]]+)\]\]?$/;
const ONE_PART = /^\[([^\]]+)\]$/;

/** The app's own folders as Next.js reads them, so a page that is missing here is missing there. */
export interface AppRoute {
  file: string;
  /** `[name]`, `[...rest]` or a plain word for each part of the address. */
  parts: string[];
}

export function routesIn(folder: string, base: string, isRoute: RegExp): AppRoute[] {
  const routes: AppRoute[] = [];
  const visit = (path: string, parts: string[]) => {
    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const next = join(path, entry.name);
      if (entry.isDirectory()) {
        // A folder in brackets groups pages and is no part of their address.
        visit(next, ROUTE_GROUP.test(entry.name) ? parts : [...parts, entry.name]);
      } else if (isRoute.test(entry.name)) {
        routes.push({ file: next, parts });
      }
    }
  };
  visit(folder, base.split("/").filter(Boolean));
  const rank = ({ parts }: AppRoute) =>
    parts
      .map((part) => {
        if (part.startsWith("[...") || part.startsWith("[[")) {
          return "2";
        }
        return part.startsWith("[") ? "1" : "0";
      })
      .join("");
  return routes.sort((one, other) => rank(one).localeCompare(rank(other)));
}

export interface RouteMatch {
  params: Record<string, string | string[]>;
  route: AppRoute;
}

export function matchRoute(routes: readonly AppRoute[], pathname: string): RouteMatch | null {
  const words = pathname.split("/").filter(Boolean).map(decodeURIComponent);
  for (const route of routes) {
    const params: RouteMatch["params"] = {};
    const isMatch = route.parts.every((part, index) => {
      const rest = CATCH_ALL.exec(part)?.[1];
      if (rest) {
        params[rest] = words.slice(index);
        return words.length > index;
      }
      const name = ONE_PART.exec(part)?.[1];
      const word = words[index];
      if (name && word !== undefined) {
        params[name] = word;
        return true;
      }
      return part === word;
    });
    const takesRest = route.parts.at(-1)?.includes("...") ?? false;
    if (isMatch && (takesRest || route.parts.length === words.length)) {
      return { params, route };
    }
  }
  return null;
}
