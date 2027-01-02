import { CommandPaletteList } from "@/components/portal/CommandPaletteList";
import {
  buildCreateCommands,
  buildNavigationCommands,
  buildRecentRecordCommands,
  buildSavedViewCommands,
  buildTableLayoutCommands,
  filterCommands,
} from "@/lib/portal/commandPalette";
import { leavePageFor, leavePanelFor } from "@/lib/portal/pageLeave";
import { isSafePortalHref } from "@/lib/portal/savedViews";
import { isRuntimeFunction } from "../../lib/runtimeValues";

function commandsFor({ layouts, onSaveView, term, workspace }) {
  return filterCommands(
    [
      ...buildNavigationCommands({
        currentPathname: workspace.pathname,
        navGroups: workspace.navGroups,
      }),
      ...buildRecentRecordCommands({
        navShortcuts: workspace.navShortcuts,
      }),
      ...buildCreateCommands({
        has: workspace.has,
        openModal: workspace.openModal,
      }),
      ...buildSavedViewCommands({
        applySavedView: workspace.applySavedView,
        savedViews: workspace.savedViews,
      }),
      ...buildTableLayoutCommands(layouts),
      ...(isRuntimeFunction(onSaveView)
        ? [
            {
              group: "Actions",
              icon: "Star",
              id: "action:save-view",
              label: "Save current view",
              run: onSaveView,
              subtitle: workspace.meta?.title ?? "Portal",
            },
          ]
        : []),
      ...(workspace.filtersActive && isRuntimeFunction(workspace.clearAllFilters)
        ? [
            {
              group: "Actions",
              icon: "FilterX",
              id: "action:clear-filters",
              label: "Clear filters",
              run: workspace.clearAllFilters,
              subtitle: workspace.meta?.title,
            },
          ]
        : []),
    ],
    term
  );
}

const isThisPage = (href) =>
  new URL(href, window.location.href).pathname === window.location.pathname;

/**
 * Runs a command. An address opens within the app, or beside it in a new tab when the person asked
 * for one. A saved view of the page on show only sets its filters.
 */
function runCommand({ href, run }, { navigate, newTab = false }) {
  const opens = Boolean(href) && isSafePortalHref(href);
  if (opens && newTab) {
    window.open(href, "_blank", "noopener");
    return;
  }
  if (run && !(opens && !isThisPage(href))) {
    leavePanelFor(run);
  } else if (opens) {
    leavePageFor(href, () => navigate(href));
  }
}

/** Where each key goes: one command on or back; ⌥ takes the next group, ⌘ the end of the list. */
const FORWARD_KEYS = new Set(["ArrowDown"]);
const BACK_KEYS = new Set(["ArrowUp"]);
const CONTROL_FORWARD_KEYS = new Set(["n", "j"]);
const CONTROL_BACK_KEYS = new Set(["p", "k"]);

function stepForKey({ ctrlKey, key }) {
  if (FORWARD_KEYS.has(key) || (ctrlKey && CONTROL_FORWARD_KEYS.has(key))) {
    return 1;
  }
  return BACK_KEYS.has(key) || (ctrlKey && CONTROL_BACK_KEYS.has(key)) ? -1 : 0;
}

function firstOfNextGroup(commands, from, step) {
  for (let index = from + step; commands[index]; index += step) {
    if (commands[index].group !== commands[from].group) {
      return commands.find(({ group }) => group === commands[index].group);
    }
  }
}

/** The command a key moves to, or undefined when the key does not move through the list. */
function commandForKey(event, commands, active) {
  if (event.key === "Home") {
    return commands[0];
  }
  if (event.key === "End") {
    return commands.at(-1);
  }
  const step = stepForKey(event);
  if (step === 0) {
    return;
  }
  if (event.metaKey) {
    return step > 0 ? commands.at(-1) : commands[0];
  }
  const from = commands.indexOf(active);
  return (
    (event.altKey ? firstOfNextGroup(commands, from, step) : undefined) ??
    commands[from + step] ??
    active
  );
}

/** Everything the command palette needs beyond its window. It loads after the page. */
export const commandPaletteResults = {
  CommandList: CommandPaletteList,
  commandForKey,
  commandsFor,
  runCommand,
};
