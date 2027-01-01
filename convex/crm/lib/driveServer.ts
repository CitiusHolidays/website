import { operationalTargetIdentity } from "./operationalTargetIdentity";

/**
 * Which server is this? The test server and live use one Google account and one Google client, so Google
 * itself cannot tell them apart. What a server makes in Drive carries its mark, here and at Google, and
 * no other server lists, renames or deletes it. A database copied from live brings live's marks along.
 */

/** The address of this Convex deployment, which no other deployment has. */
export function thisServer() {
  const address = process.env.CONVEX_SITE_URL?.trim();
  return address && URL.canParse(address) ? new URL(address).host : undefined;
}

/** Live, another one, or `unknown` while the settings that say so are missing. */
export function serverKind(): "live" | "other" | "unknown" {
  try {
    return operationalTargetIdentity().targetEnvironment === "production" ? "live" : "other";
  } catch {
    return "unknown";
  }
}

/**
 * What an Admin is told of passports another server made. Null on live: there they can only be from an
 * address live had before, and may be deleted by hand. Everywhere else they may be live's.
 */
export function leaveInDrive(server: ReturnType<typeof serverKind>) {
  if (server === "live") {
    return null;
  }
  const which =
    server === "other"
      ? "This is not the live server."
      : "This server cannot tell whether it is the live one.";
  return `${which} Leave these in Drive: they belong to another server.`;
}

/** Whether this server made it. What was made before the marks existed is live's. */
export const isMadeHere = ({ server }: { server?: string }) =>
  server === undefined ? serverKind() === "live" : server === thisServer();

/** The marks of rows this server made, for a query: the rule of `isMadeHere`. */
export function ownMarks() {
  const here = thisServer();
  return [...(here ? [here] : []), ...(serverKind() === "live" ? [undefined] : [])];
}
