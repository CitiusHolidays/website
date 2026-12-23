"use client";

import { registerPortalToolbarOutlet } from "@/lib/portal/portalToolbarSlotState";

/**
 * Where the page's table puts its Columns menu. A toolbar renders one, in its own flex row; it takes no
 * space while empty. Without it the menu stays beside the table.
 */
export function PortalToolbarSlot() {
  return (
    <div className="contents" data-slot="portal-toolbar-slot" ref={registerPortalToolbarOutlet} />
  );
}
