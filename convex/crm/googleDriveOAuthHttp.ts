import { internal } from "../_generated/api";
import { httpAction } from "../_generated/server";
import { resolveAuthOrigin } from "../lib/authOriginPolicy";

/**
 * Google's OAuth redirect for connecting the CRM Google account (ADR 0021). It hands the code and
 * state to the connection action, then sends the Admin back to Settings, Integrations with a
 * content-free outcome. The code, state and any token never appear in the redirect.
 */
export const googleDriveOAuthCallback = httpAction(async (ctx, request) => {
  const url = new URL(request.url);
  const state = url.searchParams.get("state");
  const code = url.searchParams.get("code") ?? undefined;
  const googleError = url.searchParams.get("error") ?? undefined;
  const outcome: string = state
    ? await ctx.runAction(internal.crm.googleDriveConnectionActions.completeConnection, {
        code,
        googleError,
        state,
      })
    : "forbidden";
  const destination = new URL("/portal/settings", resolveAuthOrigin(process.env));
  destination.searchParams.set("tab", "integrations");
  destination.searchParams.set("googleDrive", outcome);
  return new Response(null, {
    headers: {
      "Cache-Control": "no-store",
      Location: destination.toString(),
      "Referrer-Policy": "no-referrer",
    },
    status: 303,
  });
});
