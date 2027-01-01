import { ConvexError } from "convex/values";
import type { PortalAccess } from "./lib/staffAccess";

/**
 * One rule for a button and for the save behind it. A gate throws the refusal; the save calls it
 * before it writes, and the read asks `isAllowed` with the same gate and returns the answer as a
 * flag, such as `canEdit`. How to add an action: docs/ACTION_FLAGS.md.
 */
type Gate = () => Promise<void> | void;

/** Whether a gate lets this person through. Anything but a refusal is a fault and is thrown on. */
export async function isAllowed(gate: Gate) {
  try {
    await gate();
    return true;
  } catch (error) {
    if (error instanceof ConvexError) {
      return false;
    }
    throw error;
  }
}

export function assertAnyPermission(
  access: Pick<PortalAccess, "permissions">,
  permissions: readonly string[]
) {
  const held = new Set<string>(access.permissions);
  if (!permissions.some((permission) => held.has(permission))) {
    throw new ConvexError("FORBIDDEN");
  }
}
