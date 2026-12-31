import type { api } from "@convex/_generated/api";
import { LIST_SETS } from "@convex/crm/figureLists";
import type { FunctionArgs } from "convex/server";
import { buildDateBounds } from "@/components/portal/workspace/workspaceListArguments";
import { dayRange } from "@/lib/portal/tripNeeds";
import { buildFilterUrl, parseUrlFilterState } from "@/lib/portal/urlFilterState";
import { lookUp } from "../lookUp";
import { viewHref } from "../operationsAddress";

/**
 * A figure of the home page opens exactly the people it counts. The server lists them by the rule the
 * figure is counted by (`LIST_SETS`), for the same dates: also people of trips that are over, whom
 * the People page leaves out otherwise.
 */
type Shown = NonNullable<FunctionArgs<typeof api.crm.travellers.listPage>["show"]>;
const { detailsMissing, visaNotReady, withoutHotel, withoutPassport, withoutTourManager } =
  LIST_SETS.travellers;
const SHOWN = {
  detailsMissing: { label: detailsMissing.label, show: "detailsMissing" },
  visaNotReady: { label: visaNotReady.label, show: "visaNotReady" },
  visaPending: { label: "Visa still to come", show: "visaPending" },
  withoutHotel: { label: withoutHotel.label, show: "withoutHotel" },
  withoutPassport: { label: withoutPassport.label, show: "withoutPassport" },
  withoutTourManager: { label: withoutTourManager.label, show: "withoutTourManager" },
} satisfies Record<Shown, { label: string; show: Shown }>;

/** Where the list behind a figure is now. Undefined for an old address that names no figure. */
export function shownPeopleHref(page: string, search: URLSearchParams) {
  const { dateRange, listFilters } = parseUrlFilterState(search);
  // The old visa page had one figure, and called it by a shorter name.
  const show = page === "visa" && listFilters.show === "pending" ? "visaPending" : listFilters.show;
  return lookUp(SHOWN, show ?? "")
    ? buildFilterUrl(viewHref("people"), {
        dateRange,
        jobCardFilter: "",
        listFilters: { show },
        search: "",
      })
    : undefined;
}

/** What the People page asks the server for, and says above it, when its address names a figure. */
export function shownPeopleOf(search: URLSearchParams) {
  const { dateRange, listFilters } = parseUrlFilterState(search);
  const shown = lookUp(SHOWN, listFilters.show ?? "");
  const { from, to } = dateRange;
  return shown
    ? {
        args: { ...buildDateBounds(dateRange), show: shown.show },
        dates: from || to ? dayRange(from || to, to || from) : "",
        label: shown.label,
      }
    : undefined;
}
