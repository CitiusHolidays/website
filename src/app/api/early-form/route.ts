import { withApiRequestLogging } from "@/lib/observability/api-log";
import { withoutPrivateParams } from "@/lib/privateAddress";

const SLASHES_AT_START = /^\/+/;

/** The page of this site that the form was on, without anything private in its address. */
function pageItCameFrom(request: Request) {
  const from = request.headers.get("referer") ?? "";
  const page = URL.canParse(from) ? new URL(from) : null;
  if (!page || page.host !== request.headers.get("host")) {
    return "/";
  }
  const { pathname, search } = withoutPrivateParams(page);
  // Two slashes at the start would lead to another site.
  return `/${pathname.replace(SLASHES_AT_START, "")}${search}`;
}

/**
 * Answers a form that the browser or a password manager sent without the page's scripts. What it holds is
 * not read, signs nobody in and is not repeated: the page it came from opens again.
 */
export const answerEarlyForm = (request: Request) =>
  new Response(null, {
    headers: { "Cache-Control": "no-store", Location: pageItCameFrom(request) },
    status: 303,
  });

export async function POST(request: Request) {
  return await withApiRequestLogging(request, "/api/early-form", () => answerEarlyForm(request));
}
