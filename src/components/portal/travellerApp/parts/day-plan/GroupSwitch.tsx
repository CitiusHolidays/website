"use client";

import { PortalViewToggle } from "@/components/portal/PortalViewToggle";
import { useSideBySideFrame } from "@/components/portal/shell/usePortalViewport";
import { Select } from "@/components/ui/application-select";
import { planKey, type ServerPlan } from "./planDesk";
import { planName } from "./planWords";

const MOST_TABS = 4;

/** Whose plan is on screen: the whole trip's or one group's. More than four go into a menu. */
export function GroupSwitch({
  onChange,
  plans,
  value,
}: {
  onChange: (key: string) => void;
  plans: readonly ServerPlan[];
  value: string;
}) {
  const wide = useSideBySideFrame();
  if (plans.length < 2) {
    return null;
  }
  const inMenu = plans.length > MOST_TABS;
  const options = plans.map((plan) => {
    const own = plan.published || plan.draft;
    const whose = plan.travelBatchId ? ` · ${own ? "own plan" : "trip's plan"}` : "";
    return { label: `${planName(plan)}${wide || inMenu ? whose : ""}`, value: planKey(plan) };
  });
  return inMenu ? (
    <div className="w-64 max-w-full">
      <Select
        aria-label="Whose plan"
        className="portal-field w-full"
        onValueChange={onChange}
        options={options}
        value={value}
      />
    </div>
  ) : (
    <PortalViewToggle fill label="Whose plan" onChange={onChange} options={options} value={value} />
  );
}
