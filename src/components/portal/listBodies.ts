/** What stands below the head of a list page while it loads. */
export interface ListBody {
  /** The list's default columns. */
  columnCount: number;
  /** Whether a steady `CountLine` stands above the table: as tall as that is at each width. */
  figures?: boolean;
  /** Whether the page has a switch between its views under the toolbar. */
  viewSwitch?: boolean;
}

/**
 * The one place that knows each list's grey body. `loading.js` draws it while the page is on its way,
 * and the page hands it to `PortalWorkspace` for the wait for its own code, so nothing changes shape.
 */
export const LIST_BODIES = {
  "accounts-job-cards": { columnCount: 8, viewSwitch: true },
  approvals: { columnCount: 7 },
  contracting: { columnCount: 9, viewSwitch: true },
  expenses: { columnCount: 8 },
  "inbound-leads": { columnCount: 4 },
  "job-cards": { columnCount: 9 },
  passport: { columnCount: 7 },
  "payment-review": { columnCount: 6 },
  proposals: { columnCount: 7 },
  "seat-allocation": { columnCount: 7 },
  team: { columnCount: 7 },
  tickets: { columnCount: 8 },
  "tour-managers": { columnCount: 8, figures: true },
  travellers: { columnCount: 9 },
  visa: { columnCount: 8 },
} satisfies Record<string, ListBody>;
