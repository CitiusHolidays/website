"use client";

import { CalendarDays, Check, Kanban, List } from "lucide-react";
import Link from "next/link";
import { type ComponentProps, useState } from "react";
import { PortalActionMenu } from "@/components/portal/PortalActionMenu";
import { PortalTooltip } from "@/components/portal/PortalTooltip";
import { segmentStyle } from "@/components/portal/segmentStyle";
import { Button } from "@/components/ui/application-button";
import type { QueryView } from "@/lib/portal/queryViews";

const VIEWS = [
  { icon: List, id: "list", label: "List" },
  { icon: Kanban, id: "board", label: "Board" },
  { icon: CalendarDays, id: "calendar", label: "Calendar" },
] as const;

type View = (typeof VIEWS)[number];

interface QueryViewSwitchProps {
  current: QueryView;
  hrefs: Record<QueryView, string>;
  showBoard: boolean;
}

/**
 * List and calendar are one page: between them only the address changes, without asking the server.
 * The board is a page of its own, so the way to it and from it is an ordinary link.
 */
function viewLinkProps(view: View, href: string, current: QueryView) {
  const isCurrent = view.id === current;
  return {
    "aria-current": isCurrent ? ("page" as const) : undefined,
    href,
    onNavigate: (event: { preventDefault: () => void }) => {
      if (current === "board" || view.id === "board") {
        return;
      }
      event.preventDefault();
      if (!isCurrent) {
        window.history.pushState(null, "", href);
      }
    },
    prefetch: false,
  };
}

function ViewLink({ current, href, view }: { current: QueryView; href: string; view: View }) {
  const { icon: Icon, label } = view;
  return (
    <PortalTooltip content={label}>
      <Link
        {...viewLinkProps(view, href, current)}
        aria-label={label}
        className={`${segmentStyle(view.id === current)} pointer-coarse:w-11 w-9`}
        prefetch={false}
      >
        <Icon aria-hidden size={16} />
      </Link>
    </PortalTooltip>
  );
}

/** One button on phones, so the search field keeps its room. */
function ViewMenu({
  current,
  hrefs,
  views,
}: Omit<QueryViewSwitchProps, "showBoard"> & { views: View[] }) {
  const [open, setOpen] = useState(false);
  const { icon: CurrentIcon, label } = VIEWS.find((view) => view.id === current) ?? VIEWS[0];
  const renderTrigger = (props: ComponentProps<typeof Button>) => (
    <Button
      {...props}
      aria-label={`View: ${label}`}
      className="portal-toolbar-btn w-11 border border-brand-border bg-white text-brand-dark"
      type="button"
    >
      <CurrentIcon aria-hidden size={18} />
    </Button>
  );
  return (
    <PortalActionMenu
      align="right"
      aria-label="Views of Sales Queries"
      onOpenChange={setOpen}
      open={open}
      trigger={renderTrigger}
    >
      {views.map((view) => {
        const { icon: Icon } = view;
        return (
          <Link
            {...viewLinkProps(view, hrefs[view.id], current)}
            className="rounded-lg px-3 text-brand-dark text-sm hover:bg-brand-light"
            key={view.id}
            prefetch={false}
          >
            <span className="flex min-h-11 items-center gap-2">
              <Icon aria-hidden size={16} />
              {view.label}
              {view.id === current ? (
                <Check aria-hidden className="ms-auto text-citius-blue" size={16} />
              ) : null}
            </span>
          </Link>
        );
      })}
    </PortalActionMenu>
  );
}

/** Sales Queries as a list, board or calendar. The board is left out for staff who cannot open it. */
export function QueryViewSwitch({ current, hrefs, showBoard }: QueryViewSwitchProps) {
  const views = VIEWS.filter((view) => view.id !== "board" || showBoard);
  return (
    <>
      <nav
        aria-label="Views of Sales Queries"
        className="hidden w-fit items-center rounded-lg bg-portal-canvas md:inline-flex"
      >
        {views.map((view) => (
          <ViewLink current={current} href={hrefs[view.id]} key={view.id} view={view} />
        ))}
      </nav>
      <div className="md:hidden">
        <ViewMenu current={current} hrefs={hrefs} views={views} />
      </div>
    </>
  );
}
