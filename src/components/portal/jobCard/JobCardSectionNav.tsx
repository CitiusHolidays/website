// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes these handlers.
"use client";

import { ChevronDown } from "lucide-react";
import { type MouseEvent, type RefObject, useState } from "react";
import { PortalActionMenu } from "@/components/portal/PortalActionMenu";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { useJobCardSections } from "./useJobCardSections";

/** The page's sections: a list beside the document where it fits, one menu above it elsewhere. */
export function JobCardSectionNav({ rootRef }: { rootRef: RefObject<HTMLElement | null> }) {
  const { current, goTo, sections } = useJobCardSections(rootRef);
  const [open, setOpen] = useState(false);
  const currentTitle = sections.find(({ id }) => id === current)?.title ?? "";
  const follow = (event: MouseEvent, id: string) => {
    if (!(event.metaKey || event.ctrlKey || event.shiftKey)) {
      event.preventDefault();
      goTo(id);
    }
  };
  return (
    <>
      <nav
        aria-label="Sections of this Job Card"
        className="sticky top-[calc(var(--portal-chrome-height)+4.75rem)] @4xl:block hidden self-start"
      >
        <ul className="border-brand-border border-l">
          {sections.map(({ id, title }) => (
            <li key={id}>
              <a
                aria-current={id === current ? "true" : undefined}
                className="-ml-px flex min-h-9 items-center border-transparent border-l-2 px-3 py-1.5 text-[length:var(--portal-meta-size)] text-brand-muted hover:text-brand-dark aria-[current]:border-citius-blue aria-[current]:font-semibold aria-[current]:text-citius-blue"
                href={`#${id}`}
                onClick={(event) => follow(event, id)}
              >
                {title}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div
        className={`sticky top-[var(--portal-chrome-height)] ${PORTAL_Z.toolbar} -mx-4 @4xl:hidden border-brand-border border-b bg-white px-4 py-1 sm:-mx-6 sm:px-6`}
        data-job-card-section-menu=""
      >
        <PortalActionMenu
          align="left"
          aria-label="Sections of this Job Card"
          contentClassName="flex w-max min-w-56 flex-col gap-0.5 p-1.5"
          fitContent
          onOpenChange={setOpen}
          open={open}
          trigger={(props) => (
            <button
              {...props}
              aria-label={`Sections. Now at ${currentTitle}`}
              className="flex min-h-11 w-full items-center gap-2 text-left text-sm"
              type="button"
            >
              <span className="text-brand-muted">Section</span>
              <span className="min-w-0 flex-1 truncate font-medium text-brand-dark">
                {currentTitle}
              </span>
              <ChevronDown aria-hidden="true" className="shrink-0 text-brand-muted" size={16} />
            </button>
          )}
        >
          {sections.map(({ id, title }) => (
            <button
              aria-current={id === current ? "true" : undefined}
              className="flex min-h-10 pointer-coarse:min-h-11 w-full items-center rounded-lg px-3 py-2 text-left font-medium text-brand-dark text-sm aria-[current]:text-citius-blue data-[highlighted]:bg-brand-light"
              key={id}
              onClick={() => goTo(id)}
              type="button"
            >
              {title}
            </button>
          ))}
        </PortalActionMenu>
      </div>
    </>
  );
}
