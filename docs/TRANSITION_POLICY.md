# UI transition policy

Interactive transitions must name the properties they animate. `transition-all` is prohibited under `src/` because it can accidentally animate layout, delay keyboard interactions, and make later style changes expensive to reason about.

## Classification

| Interaction | Approved transition |
| --- | --- |
| Text, fill, border, and background state | `transition-colors` or `transition-[background-color,color,border-color]` |
| Elevation feedback | `transition-shadow` or an explicit list including `box-shadow` |
| Decorative movement | `transition-transform`, with the hover transform gated by `fine-hover` |
| Mixed button feedback | An explicit list such as `transition-[transform,background-color,box-shadow]` |
| Focus rings | `transition-[border-color,box-shadow]` |
| Progress indicators | `transition-[width]` |
| Intentional header compaction | Only the changed sizing, spacing, color, radius, and shadow properties |

Color and shadow hover feedback may remain available on touch. Decorative translation, scale, and rotation must only run for a hover-capable fine pointer so touch devices do not retain sticky transformed states.

The global `prefers-reduced-motion: reduce` rule collapses transition and animation duration and removes active-control transforms. The portal command palette is mounted and unmounted without backdrop or panel open/close animation; only direct hover, selection, and press feedback inside the already-open palette may transition.

## Shared vocabulary

Use the narrowest established term when describing or naming motion:

- **Origin-aware animation** begins from the interaction or visual origin that caused it.
- **Direction-aware transition** enters and exits along the direction implied by navigation.
- **Accordion / Collapse** reveals or conceals content within the current flow.
- **Marquee** continuously moves a repeated track; `LogoMarquee` is the canonical component name.
- **Number ticker** animates toward a numeric value; `NumberTicker` is the canonical component name.
- **Hold to confirm** requires a sustained press before a destructive action runs.

Application code uses the canonical `LogoMarquee` and `NumberTicker` names. Marquees wrap without animation under reduced motion, and number tickers expose their final value to assistive technology without waiting for viewport animation.

Mounted interaction and accessibility tests cover the user-visible motion behavior. Review motion
changes against the vocabulary and constraints in this document.

## Render-tier guardrail

Avoid bare or broad transition utilities, unapproved layout-property animation, animated root/body
custom properties, and permanent `will-change`. Motion's `transition={...}` configuration is not a
class-token violation. These are the intentional exceptions:

| Surface | Property | Reason |
| --- | --- | --- |
| Header compact state | width, height, padding | The header's measured compact geometry is an approved preservation boundary pending any separately measured replacement. |
| Auth underline and the progress bars of pilgrimage, Sacred Bharat and a trip photo's upload | width | The changing width is the visual value itself, not an incidental layout side effect. |
| Trending destination copy accordion | height | Accordion revealing rest-versus-hover copy on an `items-end` card; measured pixel height interpolates, unlike `auto` or `1fr`. |
| Animated submit label state | position | Motion switches the old/new labels between relative and absolute positioning as a discrete state; it does not interpolate the property. |

These exceptions are preservation boundaries, not approval to copy the patterns:

| Owning follow-up | Current debt |
| --- | --- |
| Public motion repair | No remaining public layout-animation debt: the Spiritual Hero no longer animates `letter-spacing`, the contact floating label moves by transform, and Team Member bios clamp lines instead of animating `max-height`. |
| Staff motion repair | No remaining dashboard disclosure layout-animation debt; geometry is discrete and only the state cue transitions. |

Each owning repair should remove its listed debt. Do not add new layout, root-variable, or
permanent-layer promotion occurrences.

## Public first-paint content

Above-the-fold public content (page headings, intros, primary CTAs, the contact form, policy text)
must be readable from the server-rendered first paint. Give it the `.public-enter` CSS entrance
(opacity plus a 12px rise, 360ms, optional `--public-enter-delay` of at most 120ms) instead of a
Motion `initial={{ opacity: 0 }}` that waits for hydration. The global reduced-motion rule removes
the entrance. Below-the-fold `AnimatedSection` reveals use a transform string, last 0.45s, and
render in place for reduced-motion visitors; scroll-linked parallax is disabled for them too. Do not
nest a second delayed section reveal inside an `AnimatedSection`, and keep blur filters off
full-card stage transitions.

## Portal CRM motion

Portal overlays (drawer, phone menu, dialogs, menus, popovers, tooltips) use CSS transitions on
`opacity` and `transform` from Base UI's `data-starting-style` and `data-ending-style`, never
keyframes, so an interrupted one turns back from where it is. They share the `--portal-t-*` durations
and `--portal-ease-out`. Small overlays start 4px towards their trigger; dialogs open from the centre;
an exit is never longer than its enter. An overlay keeps its contents until it has gone. Use Motion
only where CSS cannot do the job, with full `transform` strings and a `useReducedMotion()` branch.

| Overlay | Class | In | Out |
| --- | --- | --- | --- |
| Menu, popover | `.portal-pop` | 150ms | 100ms |
| Tooltip, the reason behind an attention mark | `.portal-tip` | 125ms, fade only | at once |
| The yes or no box, the file preview and their scrims | `.portal-dialog`, `.portal-dialog-scrim` | 200ms | 150ms |
| Side panel (records and forms), phone menu and their scrims | `.portal-record-*`, `.portal-menu-*` | 200ms | 150ms |

`PortalDialogContents` and `PortalDialogOpenings` keep a closing dialog's contents. Toasts enter and
leave by the bottom edge in 180ms, and have no transition while they are dragged. Select lists and the
command palette open and close at once, and the sidebar's active marker does not travel. The Customer
Account menu keeps its own movement: it passes `motionEasing` to `PortalActionMenu`, and staff menus do
not.

**Keyboard.** Nothing in the portal plays on a keyboard action. `data-portal-input="key"` on the root
element removes overlay transitions and press feedback; do not test for the keyboard per component.
`src/lib/portal/inputMode.ts` writes it. Tooltips and attention reasons follow Base UI's
`data-instant` instead, because they may open by hover while the last input was a key. The drawer's
`data-still` is for a record opened by its address.

**Press.** Solid and outlined buttons scale to 0.97. Every other control takes the `--portal-press`
tint. There is no third style. Inside `.portal-shell` a button, link, tab, radio, switch or summary has
the tint without a class, and a checkbox tints its box. On a deep fill, where ink does not show, the
tint comes from the white words. A menu or select list that opens on the press is the answer to it.

**Hover.** Buttons and chips change over `--portal-t-state`. Rows, menu items, options and links in
lists change at once.

**Reduced motion.** Portal overlays carry `.motion-reduce-spatial`, so they fade and do not move. The
copy icons carry it too, to keep their fade. Solid buttons are tinted instead of scaled.

**Layout animation.** The app loads Motion's `domAnimation`, so `layout`, `layoutId` and `LayoutGroup`
do nothing in the portal. Do not add them.

`src/components/portal/portalControls.mounted.test.jsx` holds the press, overlay and keyboard rules on
the real stylesheet.
