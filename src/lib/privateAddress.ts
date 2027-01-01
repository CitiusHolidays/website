/** What a sign-in page reads from its address. Anything else there is taken out. */
const SIGN_IN_PARAMS = new Set([
  "_rsc",
  "callbackUrl",
  "error",
  "from",
  "mode",
  "next",
  "returnTo",
  "token",
]);
const CAMPAIGN = /^utm_/;
const QUERY_OR_HASH = /[?#]/;
/** Names of fields that hold something about a person, in any form of the site. */
const PRIVATE =
  /^(?:.*e-?mail.*|.*pass(?:word|wd|code)?.*|pwd|.*phone.*|.*mobile.*|otp|code|name|full-?name|first-?name|last-?name|client-?name|company|message|notes|subject)$/i;

const isInside = (pathname: string, areas: readonly string[]) =>
  areas.some((area) => pathname === area || pathname.startsWith(`${area}/`));

/** The same address without anything private. `message` and the like come from a form sent too early. */
export function withoutPrivateParams(address: URL) {
  const clean = new URL(address);
  const isSignIn = isInside(clean.pathname, ["/auth"]);
  for (const name of new Set(clean.searchParams.keys())) {
    const stays = isSignIn ? SIGN_IN_PARAMS.has(name) || CAMPAIGN.test(name) : !PRIVATE.test(name);
    if (!stays) {
      clean.searchParams.delete(name);
    }
  }
  return clean;
}

/** Pages whose address can name a person, or carry the key of an emailed link. */
const PERSONAL_AREAS = ["/account", "/auth", "/portal", "/vendor"];

/** What the visitor counters are told of an address: where somebody is, never who. */
export function measuredAddress(url: string) {
  if (!URL.canParse(url)) {
    return url.split(QUERY_OR_HASH).at(0) ?? "";
  }
  const address = withoutPrivateParams(new URL(url));
  address.hash = "";
  if (isInside(address.pathname, PERSONAL_AREAS)) {
    address.search = "";
  }
  return address.href;
}
