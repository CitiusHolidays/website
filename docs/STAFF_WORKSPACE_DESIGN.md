# Staff Workspace design: shell and navigation

What `/portal` looks like around the page. Page content, tables, records and homes are described
where they are owned; [`PORTAL_CRM_WORKFLOWS.md`](PORTAL_CRM_WORKFLOWS.md) covers behaviour.

## Frame

- The canvas is a cool neutral. The page sits in one white panel with a hairline edge and 12px
  corners. The page scrolls, not the panel. There is no top bar on desktop.
- From 1024px the sidebar sits on the canvas, in one of three forms: rail (76px) with an area panel
  (232px), the rail alone, or one plain list (232px) for a person who can see ten pages or fewer
  (`PLAIN_SIDEBAR_PAGE_LIMIT` in `src/lib/portal/portalNavAreas.ts`). The rule counts pages, not
  roles.
- Below 1024px there is a phone header (logo, search, notifications) and a bottom bar. The header
  leaves out notifications when the bar already has that page.
- Colours, sizes and frame measurements are tokens in the portal block of `src/app/globals.css`.
  Stacking order is `src/lib/portal/zIndex.ts`.

## Areas of the rail

- An area is a link to the first page the person can see in it, also from another page of that area. The
  list beside the rail and the pressed look change on the click, before the page arrives.
- With the page list hidden, the same click also shows the area's pages in a flyout. It leaves focus to
  the new page's heading and closes on Escape, a click elsewhere or a choice.
- By keyboard, Enter opens the page only. With the list hidden, each area with several pages has a
  button after its link, seen only while it has focus. It opens the flyout, moves into it and opens no
  page; Escape returns to it.
- Pointing at or focusing an area starts loading all its pages. An area with several pages fetches
  nothing before that (`waitsForIntent` in `PortalMenuLink`).
- The phone sheet differs: an area with several pages opens in place there.

## Bottom bar and menu sheet

- The bar holds up to four pages in `getMobileQuickNavigation` order, then **More**. The current page
  is marked. When it is not one of the four, More is marked.
- More opens everything the sidebar holds: search, the page's quick action, notifications, every
  area, Due soon, pinned and saved views, the account and sign out.
- Escape, the close button, the backdrop and Android's Back gesture close the sheet and return focus
  to More. Choosing a page puts focus on the new page's heading.
- The bar sits under the record drawer and every dialog. It leaves while the on-screen keyboard is
  open.
- `--portal-bottom-bar-height` is the space the bar takes, home indicator included, and 0 from
  1024px. The content panel, toasts and sticky save bars stop there. Anything new that is fixed or
  sticky at the bottom of a page must use it too.
- Every target in the bar and sheet is at least 44px. The sheet names no keyboard shortcut.

## Quiet by default

The menu stands beside every page, so what is not a page is closed until the person opens it. What they
open stays open on every page and after a reload, in this browser (`portalNavPersistence.ts`). A browser
that refuses storage keeps it for the visit.

- The latest records under a page start closed, also on the page that is open. While closed they hold
  no height.
- Due soon is one closed row.
- **Save view** stands in the heading of the first group of views while filters or a search are on. The
  heading keeps its height without it. The command palette always has **Save current view**.

## Due soon

At most five departures, queries and unpaid invoices from `api.crm.navShortcuts.dueSoon`, below the
pages in the area panel, the plain sidebar and the phone sheet. It is not in the collapsed rail or
its flyouts.

- One row gives the count, "5+" when more is due than is listed, and an amber dot when something listed
  is overdue. It opens in place. It is as high before the answer as after it, so the views below do not
  move. Opening it reads nothing.
- "Some work may be missing here." and "This list could not be completed." stand under the row while it
  is closed too.
- A row gives the client, what it is, the amount for an invoice, and the day. Overdue is a word as
  well as a colour. The sidebar shortens amounts to lakh and crore; the phone sheet gives them in full.
- A tour manager of some of a trip's groups sees the departures of those groups only.
- A person with no sources sees no section. An unfinished answer says so and never says "Nothing
  due". The full lists are pages of the same menu, so nothing links to them again.
- It is not live. It is read once the page's own list is there, when the person comes back to the tab
  or window and the rows are five minutes old, on a new day, and after they save a record it can
  show. `useDueSoonMutation` marks those saves: use it for a new mutation that changes a departure, a
  query, an invoice, or who may see one. Somebody else's change waits for the next of these moments.
- Home and Reports have no measured list. They say with `useDueSoonPageShown` that all they read is
  there. Two seconds after opening, the read no longer waits for them, nor for any other such page.
- The old rows stay while it reads and when a read fails. Moving between pages reads nothing. Another
  person, or a changed role, starts with no rows.
- It reads only while mounted, so it is mounted only where it is on screen.

## A press before the page works

After a full load the buttons show before React answers them. The last press on a switched-on button in
that gap is held and given once, as soon as the button works (`src/app/portal/earlyPress.ts`). Escape,
typing or pressing anything else forgets it. So does a button that has changed, that acts on another
record, or that stays away for five seconds after the page was drawn again. Links work without help. A
press on a button that is still switched off, such as the search before the page works, does nothing.

A press shows a result. A button whose work happens out of sight, such as one that adds choices to a
closed list, says what it did in a quiet line beside it that a screen reader hears.

## No movement on load

The `portal-sidebar` cookie holds the form last drawn: `panel`, `rail` or `plain`. The loading shell
reads it before the first paint and the server draws the workspace at the same width. A browser
without the cookie starts from rail plus area panel. `localStorage` still owns the person's choice.
