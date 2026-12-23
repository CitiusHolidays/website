import { ALL_GROUPS, NO_GROUP } from "./gridData";
import type { Travellers } from "./useTravellers";

export const groupName = (code: string) => (code === NO_GROUP ? "No group" : code);
export const allGroups = ({ groups }: Travellers) =>
  groups.length === 2 ? "Both groups" : "All groups";

/**
 * The groups on a phone, in the page's menu: a third row of switches would push the travellers off
 * the screen. The one chosen is named under the title.
 */
export function phoneGroupChoice(travellers: Travellers) {
  const { group, groups, setGroup } = travellers;
  if (groups.length < 2) {
    return { actions: [], chips: [] };
  }
  const others = [ALL_GROUPS, ...groups].filter((code) => code !== group);
  return {
    actions: others.map((code) => ({
      id: `group-${code}`,
      label: code === ALL_GROUPS ? allGroups(travellers) : `Only ${groupName(code)}`,
      onSelect: () => setGroup(code),
    })),
    chips: group === ALL_GROUPS ? [] : [{ id: "group", label: `Only ${groupName(group)}` }],
  };
}
