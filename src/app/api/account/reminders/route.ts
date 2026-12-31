import { anyApi } from "convex/server";
import { fetchAuthMutation, getToken } from "@/lib/auth-server";
import { isCrossSiteBrowserRequest } from "@/lib/http/crossSiteRequest";
import { isJsonObject, type JsonValue } from "@/lib/jsonValue";
import { withApiRequestLogging } from "@/lib/observability/api-log";
import { isRuntimeBoolean, isRuntimeString } from "@/lib/runtimeValues";

const PRIVATE = { "cache-control": "private, no-store" };
const MAX_TEXT = 128;
const answer = (body: JsonValue, status = 200) => Response.json(body, { headers: PRIVATE, status });
const isShortText = (value: JsonValue | undefined): value is string =>
  isRuntimeString(value) && value.length <= MAX_TEXT;

/** The command one request asks for, or null when it is none of the three. */
function commandFor(body: JsonValue) {
  if (!isJsonObject(body)) {
    return null;
  }
  const { action, code, confirmedOfferId, phone, wanted } = body;
  const { choose, confirmCode, requestCode } = anyApi.customerTripReminders;
  if (action === "request_code" && isShortText(phone)) {
    return { args: { phone }, run: requestCode };
  }
  if (action === "confirm_code" && isShortText(code)) {
    return { args: { code }, run: confirmCode };
  }
  if (action === "choose" && isShortText(confirmedOfferId) && isRuntimeBoolean(wanted)) {
    return { args: { confirmedOfferId, wanted }, run: choose };
  }
  return null;
}

async function handleReminder(request: Request) {
  // Cookie-authenticated state change: refuse a forged cross-site browser request.
  if (isCrossSiteBrowserRequest(request)) {
    return answer({ error: "Request origin not allowed." }, 403);
  }
  const token = await getToken();
  if (!token) {
    return answer({ error: "Authentication required" }, 401);
  }
  const command = commandFor(await request.json().catch(() => null));
  if (!command) {
    return answer({ error: "Invalid request body." }, 400);
  }
  try {
    return answer(await fetchAuthMutation(command.run, command.args, { token }));
  } catch {
    return answer({ error: "That did not go through. Please try again." }, 503);
  }
}

export async function POST(request: Request) {
  return await withApiRequestLogging(request, "/api/account/reminders", () =>
    handleReminder(request)
  );
}
