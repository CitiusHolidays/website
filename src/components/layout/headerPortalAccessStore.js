/**
 * Whether the signed-in visitor may open the Staff Workspace. The header reads it; the portal-access
 * island writes it once the live query answers. Anonymous visitors never load the island, so the
 * value stays false and no Convex connection opens on public pages.
 */
const listeners = new Set();
let canAccessPortal = false;

export function subscribeToHeaderPortalAccess(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function readHeaderPortalAccess() {
  return canAccessPortal;
}

export function readServerHeaderPortalAccess() {
  return false;
}

export function writeHeaderPortalAccess(nextValue) {
  if (canAccessPortal === nextValue) {
    return;
  }
  canAccessPortal = nextValue;
  for (const listener of listeners) {
    listener();
  }
}
