/**
 * Portal UI stacking order (low -> high).
 * Chrome is the sidebar on desktop, and the header and bottom bar on phones. List toolbars stay below the
 * content panel's edge, which stays below chrome. Command palette / save-view dialogs portal to
 * document.body and use PORTAL_Z_INDEX for inline styles. The record drawer covers the phone
 * header and bottom bar and stays below menus and every dialog opened from it. The command palette opens
 * over every side panel, and the full-screen file preview lies over both. Toasts sit above modals so
 * validation errors remain visible; confirm dialogs stay on top.
 */
export const PORTAL_Z = {
  chrome: "z-40",
  commandPalette: "z-[85]",
  confirm: "z-[100]",
  dropdown: "z-50",
  dropdownBackdrop: "z-[45]",
  entityModal: "z-[80]",
  mobileBackdrop: "z-50",
  mobileDrawer: "z-[60]",
  nestedModal: "z-[90]",
  panelEdge: "z-[35]",
  recordDrawer: "z-[42]",
  skipLinkFocus: "z-[100]",
  toast: "z-[95]",
  toolbar: "z-30",
} as const;

export type PortalZKey = keyof typeof PORTAL_Z;

/** Numeric mirror of PORTAL_Z for inline styles (command palette frame, etc.). */
export const PORTAL_Z_INDEX = {
  chrome: 40,
  commandPalette: 85,
  confirm: 100,
  dropdown: 50,
  dropdownBackdrop: 45,
  entityModal: 80,
  mobileBackdrop: 50,
  mobileDrawer: 60,
  nestedModal: 90,
  panelEdge: 35,
  recordDrawer: 42,
  skipLinkFocus: 100,
  toast: 95,
  toolbar: 30,
} as const satisfies Record<PortalZKey, number>;
