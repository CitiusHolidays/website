// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes the facade render adapters.
"use client";

import type { ReactElement, ReactNode, RefObject } from "react";
import { useId, useRef } from "react";
import { Popover as BasePopover } from "@/components/ui/foundation/base";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { cn } from "@/lib/utils";

interface PortalPopoverProps {
  align?: "left" | "right";
  /** Stands beside this instead of beside the trigger. A press on it is no press outside. */
  anchor?: RefObject<HTMLElement | null>;
  "aria-label": string;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
  /** Moves focus to the first control on open. Off by default: focus stays on the trigger. */
  focusFirst?: boolean;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** `from-inside` leaves focus alone unless it is in here when this closes. */
  returnFocus?: "always" | "from-inside";
  side?: "bottom" | "right";
  sideOffset?: number;
  trigger: (props: {
    "aria-controls": string;
    "aria-expanded": boolean;
    "aria-haspopup": "dialog";
    onClick: () => void;
    ref: RefObject<HTMLButtonElement | null>;
  }) => ReactElement;
  /** Without a backdrop, one click elsewhere closes this and acts on what was clicked. */
  withBackdrop?: boolean;
}

export function PortalPopover({
  align = "right",
  anchor,
  "aria-label": ariaLabel,
  children,
  className,
  contentClassName,
  focusFirst = false,
  onOpenChange,
  open,
  returnFocus = "always",
  side = "bottom",
  sideOffset = 8,
  trigger,
  withBackdrop = true,
}: PortalPopoverProps) {
  const popupId = useId();
  const triggerId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const focusFromInside = () =>
    document.getElementById(popupId)?.contains(document.activeElement) ? triggerRef.current : false;

  return (
    <BasePopover.Root
      modal={false}
      onOpenChange={(nextOpen, { event, reason }) => {
        const pressedAnchor =
          reason === "outside-press" &&
          event.target instanceof Node &&
          anchor?.current?.contains(event.target);
        if (!pressedAnchor) {
          onOpenChange(nextOpen);
        }
      }}
      open={open}
      triggerId={open ? triggerId : null}
    >
      <div className="relative">
        <BasePopover.Trigger
          id={triggerId}
          ref={triggerRef}
          render={(baseProps, state) => {
            // SAFETY: Base UI's trigger render props are emitted for the button trigger declared by this component.
            const onClick = baseProps.onClick as () => void;
            // SAFETY: the supplied trigger ref and Base UI both target the same HTMLButtonElement.
            const ref = baseProps.ref as RefObject<HTMLButtonElement | null>;
            return trigger({
              ...baseProps,
              "aria-controls": popupId,
              "aria-expanded": state.open,
              "aria-haspopup": "dialog",
              onClick,
              ref,
            });
          }}
        />
      </div>
      <BasePopover.Portal>
        {withBackdrop ? (
          <BasePopover.Backdrop
            className={`fixed inset-0 ${PORTAL_Z.dropdownBackdrop} cursor-default bg-transparent data-ending-style:pointer-events-none`}
            render={<button aria-label={`Close ${ariaLabel}`} tabIndex={-1} type="button" />}
          />
        ) : null}
        <BasePopover.Positioner
          align={align === "right" ? "end" : "start"}
          anchor={anchor}
          className={PORTAL_Z.dropdown}
          collisionAvoidance={{ align: "shift", fallbackAxisSide: "none", side: "shift" }}
          collisionPadding={8}
          positionMethod="fixed"
          side={side}
          sideOffset={sideOffset}
        >
          <BasePopover.Popup
            aria-hidden={open ? undefined : "true"}
            aria-label={ariaLabel}
            className={cn(
              "portal-shell portal-pop motion-reduce-spatial max-h-[var(--available-height)] overflow-hidden border border-brand-border bg-white text-brand-dark shadow-portal",
              className
            )}
            finalFocus={returnFocus === "from-inside" ? focusFromInside : triggerRef}
            id={popupId}
            inert={open ? undefined : true}
            initialFocus={focusFirst ? undefined : false}
          >
            <div className={contentClassName}>{children}</div>
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  );
}
