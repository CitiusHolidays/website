import { isRuntimeString } from "./runtimeValues";

const PARSE_BASE = "https://return-path.invalid";
const MAX_RETURN_PATH_LENGTH = 512;
const UNSAFE_CHARACTERS = /[\p{C}\s\\]/u;

const isInside = (pathname, area) =>
  area !== "/" && (pathname === area || pathname.startsWith(`${area}/`));

/**
 * A post-sign-in destination taken from the URL. Only a same-origin path inside the variant's own
 * areas is accepted, so the parameter cannot redirect anywhere else. For guests those are `/account`
 * and the public passport at `/sacred-bharat`, which joins their account when they come back.
 * Returns the path with its query and hash, or null.
 */
export function resolveAuthReturnPath(value, variant) {
  if (
    !isRuntimeString(value) ||
    value.length > MAX_RETURN_PATH_LENGTH ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    UNSAFE_CHARACTERS.test(value)
  ) {
    return null;
  }
  let url;
  try {
    url = new URL(value, PARSE_BASE);
  } catch {
    return null;
  }
  const areas = [variant.href, ...(variant.returnAreas ?? [])];
  if (url.origin !== PARSE_BASE || !areas.some((area) => isInside(url.pathname, area))) {
    return null;
  }
  return `${url.pathname}${url.search}${url.hash}`;
}

/** The variant's sign-in page, carrying the return path only when it is allowed. */
export function signInHrefWithReturn(returnPath, variant) {
  const allowed = resolveAuthReturnPath(returnPath, variant);
  return allowed
    ? `${variant.authPath}?${new URLSearchParams({ returnTo: allowed })}`
    : variant.authPath;
}
