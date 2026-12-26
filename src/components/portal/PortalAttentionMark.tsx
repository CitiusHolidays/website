"use client";

import { CircleAlert } from "lucide-react";
import { type ComponentProps, useRef } from "react";
import { Popover } from "@/components/ui/foundation/base";
import type { PortalGridAttention } from "@/lib/portal/portalDataGrid";
import { openRecordAround } from "@/lib/portal/recordRowClick";
import { PORTAL_Z } from "@/lib/portal/zIndex";

const MARK_COLOUR = {
  danger: "text-portal-danger",
  info: "text-citius-blue",
  neutral: "text-brand-muted",
  warning: "text-citius-orange",
} satisfies Record<NonNullable<PortalGridAttention["tone"]>, string>;

/** How a screen reader introduces the reason: a grey one asks nothing of the reader. */
function leadIn({ tone }: PortalGridAttention) {
  return tone === "neutral" ? "Note" : "Needs attention";
}

type MarkClick = NonNullable<ComponentProps<typeof Popover.Trigger>["onClick"]>;
type ReasonOpens = NonNullable<ComponentProps<typeof Popover.Root>["onOpenChange"]>;

/**
 * A small mark beside a record's name. Its reason opens on hover, with Enter, or on a tap. A mouse has
 * already seen the reason by hovering, so its click opens the record, as anywhere else on the row.
 */
export function PortalAttentionMark({ attention }: { attention: PortalGridAttention }) {
  const pressedWith = useRef("");
  const openedRecord = useRef(false);
  const handleClick: MarkClick = (event) => {
    // A key's click has no detail, whatever pressed the mark before it.
    if (event.detail === 0 || pressedWith.current !== "mouse") {
      return;
    }
    const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    if (modified || openRecordAround(event.currentTarget)) {
      openedRecord.current = !modified;
      event.preventBaseUIHandler();
    }
  };
  // A quick click comes before the hover delay ends, and the reason would then open over the record.
  const handleOpenChange: ReasonOpens = (open, details) => {
    if (open && details.reason === "trigger-hover" && openedRecord.current) {
      details.cancel();
    }
  };
  return (
    <Popover.Root onOpenChange={handleOpenChange}>
      <Popover.Trigger
        aria-label={`${leadIn(attention)}: ${attention.label}`}
        className={`grid pointer-coarse:size-11 size-6 shrink-0 place-items-center rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-citius-blue ${MARK_COLOUR[attention.tone ?? "warning"]}`}
        delay={250}
        onClick={handleClick}
        onPointerDown={(event) => {
          pressedWith.current = event.pointerType;
        }}
        onPointerEnter={() => {
          openedRecord.current = false;
        }}
        openOnHover
      >
        <CircleAlert aria-hidden size={15} strokeWidth={2.25} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className={PORTAL_Z.dropdown}
          collisionPadding={8}
          side="top"
          sideOffset={4}
        >
          <Popover.Popup
            aria-label={leadIn(attention)}
            className="portal-tip motion-reduce-spatial max-w-64 rounded-lg bg-brand-dark px-2.5 py-1.5 text-white text-xs shadow-portal"
            initialFocus={false}
          >
            {attention.label}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The same mark with its reason written out, for cards, where there is room and no hover. */
export function PortalAttentionNote({ attention }: { attention: PortalGridAttention }) {
  return (
    <p className="mt-1.5 flex items-start gap-1.5 text-[length:var(--portal-meta-size)] text-brand-dark">
      <CircleAlert
        aria-hidden
        className={`mt-0.5 shrink-0 ${MARK_COLOUR[attention.tone ?? "warning"]}`}
        size={15}
        strokeWidth={2.25}
      />
      <span>
        <span className="sr-only">{leadIn(attention)}: </span>
        {attention.label}
      </span>
    </p>
  );
}
