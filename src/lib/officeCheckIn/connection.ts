import { cidrContains, parseCidr } from "@convex/crm/officeCheckInVerification";
import { isRuntimeObject, isRuntimeString } from "@/lib/runtimeValues";
import { OFFICE_CHECK_IN_PATH } from "./contracts";
import type { NetworkDraft } from "./ruleDraft";

const ANSWER_TIMEOUT_MS = 10_000;
const DEFAULT_LABEL = "Office internet";

type Fetcher = (input: string, init: RequestInit) => Promise<Response>;

export type ConnectionResult =
  | { address: string; kind: "found" }
  | { kind: "failed" }
  | { kind: "not_available" };

/** Asks the site which public address this computer's connection uses. */
export async function readConnection(fetcher: Fetcher = fetch): Promise<ConnectionResult> {
  try {
    const response = await fetcher(OFFICE_CHECK_IN_PATH, {
      cache: "no-store",
      credentials: "same-origin",
      signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS),
    });
    const body = await response.json();
    if (!(response.ok && isRuntimeObject(body) && "address" in body)) {
      return { kind: "failed" };
    }
    return isRuntimeString(body.address)
      ? { address: body.address, kind: "found" }
      : { kind: "not_available" };
  } catch {
    return { kind: "failed" };
  }
}

/** Whether an address in the list already covers this connection. */
function covers(entry: NetworkDraft, address: string) {
  const listed = parseCidr(entry.cidr);
  const added = parseCidr(address);
  return Boolean(
    listed && added && listed.prefixLength <= added.prefixLength && cidrContains(listed, added.ip)
  );
}

/**
 * Puts this connection in the first empty address row, or in a new one. Returns null when the
 * list already covers it.
 */
export function withConnection(
  networks: NetworkDraft[],
  address: string,
  key: string
): NetworkDraft[] | null {
  if (networks.some((entry) => covers(entry, address))) {
    return null;
  }
  const empty = networks.find((entry) => !entry.cidr.trim());
  if (empty) {
    return networks.map((entry) =>
      entry === empty
        ? { ...entry, cidr: address, label: entry.label.trim() || DEFAULT_LABEL }
        : entry
    );
  }
  return [...networks, { cidr: address, key, kind: "office", label: DEFAULT_LABEL }];
}
