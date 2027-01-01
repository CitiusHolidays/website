import { eslintCompatPlugin } from "@oxlint/plugins";
import { boundedTextRule } from "./rules/bounded-text.ts";
import { calendarDatesRule } from "./rules/calendar-dates.ts";
import { convexRuntimeRule } from "./rules/convex-runtime.ts";
import { deadLookRule } from "./rules/dead-look.ts";
import { linkedIdentitiesRule } from "./rules/linked-identities.ts";
import { oneOwnerWritesRule } from "./rules/one-owner-writes.ts";
import { jumpyPressRule, pressWhenOffRule, unknownColorRule } from "./rules/outtrue.ts";
import { ownContainerRule } from "./rules/own-container.ts";
import { queryClockRule } from "./rules/query-clock.ts";
import { rowCurrencyRule } from "./rules/row-currency.ts";
import { silentFailureRule } from "./rules/silent-failure.ts";
import { tripEndRule } from "./rules/trip-end.ts";

/** Rules that stop this project's own past faults. docs/agents/guards.md explains each one. */
export default eslintCompatPlugin({
  meta: { name: "citius" },
  rules: {
    "bounded-text": boundedTextRule,
    "calendar-dates": calendarDatesRule,
    "convex-runtime": convexRuntimeRule,
    "dead-look": deadLookRule,
    "jumpy-press": jumpyPressRule,
    "linked-identities": linkedIdentitiesRule,
    "one-owner-writes": oneOwnerWritesRule,
    "own-container": ownContainerRule,
    "press-when-off": pressWhenOffRule,
    "query-clock": queryClockRule,
    "row-currency": rowCurrencyRule,
    "silent-failure": silentFailureRule,
    "trip-end": tripEndRule,
    "unknown-color": unknownColorRule,
  },
});
