// biome-ignore-all lint/performance/noJsxPropsBind: React Compiler memoizes the facade render adapters.
"use client";

import {
  Children,
  type CSSProperties,
  isValidElement,
  type MouseEventHandler,
  type ReactElement,
  type ReactNode,
  type RefObject,
  useId,
  useRef,
} from "react";
import { Menu as BaseMenu } from "@/components/ui/foundation/base";
import { PORTAL_Z } from "@/lib/portal/zIndex";
import { isRuntimeString } from "@/lib/runtimeValues";
import { cn } from "@/lib/utils";

interface PortalActionMenuProps {
  align?: "left" | "right";
  "aria-label": string;
  children: ReactNode;
  contentClassName?: string;
  fitContent?: boolean;
  header?: ReactNode;
  headerClassName?: string;
  menuClassName?: string;
  menuStyle?: CSSProperties & Partial<Record<`--${string}`, string | number>>;
  /** The Customer Account's own movement. Staff menus leave it out and move as every portal overlay does. */
  motionEasing?: string;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  side?: "bottom" | "top";
  sideOffset?: number;
  trigger: (props: {
    "aria-controls": string;
    "aria-expanded": boolean;
    "aria-haspopup": "menu";
    onClick: () => void;
    onMouseDown: MouseEventHandler<HTMLButtonElement>;
    ref: RefObject<HTMLButtonElement | null>;
  }) => ReactElement;
}

interface PortalActionMenuItemProps {
  children: ReactElement;
  closeOnClick?: boolean;
  disabled?: boolean;
  label?: string;
}

const MENU_ORIGIN = {
  bottom: { left: "origin-top-left", right: "origin-top-right" },
  top: { left: "origin-bottom-left", right: "origin-bottom-right" },
} as const;

const WINDOW = '[role="dialog"], [role="alertdialog"]';

/** A window opened from the menu has the focus while the menu still fades. It is not taken away again. */
function windowTookFocus(trigger: HTMLElement | null) {
  const focused = document.activeElement?.closest(WINDOW);
  return Boolean(focused && !focused.contains(trigger));
}

function easedMenuStyle(open: boolean, easing: string): CSSProperties {
  const duration = open ? 150 : 120;
  return {
    opacity: open ? 1 : 0,
    pointerEvents: open ? undefined : "none",
    transform: open ? "translateY(0) scale(1)" : "translateY(6px) scale(0.98)",
    transition: `opacity ${duration}ms ${easing}, transform ${duration}ms ${easing}`,
  };
}

export function PortalActionMenuItem({ children }: PortalActionMenuItemProps) {
  return children;
}

function BaseMenuItems({ children }: { children: ReactNode }) {
  return Children.map(children, (child) => {
    if (!isValidElement(child)) {
      return child;
    }
    // SAFETY: equality with PortalActionMenuItem establishes the wrapper component's declared props.
    const itemOptions =
      child.type === PortalActionMenuItem ? (child.props as PortalActionMenuItemProps) : undefined;
    const item = itemOptions ? itemOptions.children : child;
    // An element says what it is. A component does not: with an address it draws a link, else a button.
    // SAFETY: isValidElement above guarantees props is an object whose optional href can be inspected.
    const nativeButton = isRuntimeString(item.type)
      ? item.type === "button"
      : (item.props as { href?: unknown }).href === undefined;
    return (
      <BaseMenu.Item
        closeOnClick={itemOptions?.closeOnClick}
        disabled={itemOptions?.disabled}
        label={itemOptions?.label}
        nativeButton={nativeButton}
        render={item}
      />
    );
  });
}

export function PortalActionMenu({
  align = "right",
  "aria-label": ariaLabel,
  children,
  contentClassName = "flex flex-col gap-1 p-2",
  fitContent = false,
  header,
  headerClassName = "border-brand-border border-b px-4 py-3",
  menuClassName = "",
  motionEasing,
  menuStyle,
  onOpenChange,
  open,
  side = "bottom",
  sideOffset = 8,
  trigger,
}: PortalActionMenuProps) {
  const menuId = useId();
  const triggerId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const outsideFocusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuOriginClass = MENU_ORIGIN[side][align];

  return (
    <BaseMenu.Root
      modal={false}
      onOpenChange={(nextOpen, eventDetails) => {
        onOpenChange(nextOpen);
        if (outsideFocusTimerRef.current) {
          clearTimeout(outsideFocusTimerRef.current);
          outsideFocusTimerRef.current = null;
        }
        if (!nextOpen && eventDetails.reason === "outside-press") {
          outsideFocusTimerRef.current = setTimeout(() => {
            outsideFocusTimerRef.current = null;
            const triggerElement = triggerRef.current;
            if (
              // biome-ignore lint/complexity/useOptionalChain: keep the guard explicit before subsequent property reads.
              !(triggerElement && triggerElement.isConnected) ||
              triggerElement.disabled ||
              triggerElement.hidden ||
              triggerElement.tabIndex < 0 ||
              triggerElement.getAttribute("aria-disabled") === "true"
            ) {
              return;
            }
            triggerElement.focus();
          }, 0);
        }
      }}
      open={open}
      triggerId={triggerId}
    >
      <div className="relative">
        <BaseMenu.Trigger
          id={triggerId}
          ref={triggerRef}
          render={(baseProps, state) => {
            // SAFETY: Base UI's trigger render props are emitted for the button trigger declared by this component.
            const onClick = baseProps.onClick as () => void;
            // SAFETY: triggerRef and Base UI both target this component's HTMLButtonElement trigger.
            const ref = baseProps.ref as RefObject<HTMLButtonElement | null>;
            return trigger({
              ...baseProps,
              "aria-controls": menuId,
              "aria-expanded": state.open,
              "aria-haspopup": "menu",
              onClick,
              onMouseDown: (event) => {
                baseProps.onMouseDown?.(event);
                if (event.button === 0 && !event.defaultPrevented && !state.open) {
                  onOpenChange(true);
                }
              },
              ref,
            });
          }}
        />
      </div>
      <BaseMenu.Portal>
        <BaseMenu.Backdrop
          className={`fixed inset-0 ${PORTAL_Z.dropdownBackdrop} cursor-default bg-transparent data-[closed]:pointer-events-none data-[closed]:hidden`}
          data-slot="portal-action-menu-backdrop"
          render={<button aria-label={`Close ${ariaLabel}`} tabIndex={-1} type="button" />}
        />
        <BaseMenu.Positioner
          align={align === "right" ? "end" : "start"}
          className={`${PORTAL_Z.dropdown} data-[closed]:pointer-events-none`}
          collisionAvoidance={{ align: "shift", fallbackAxisSide: "none", side: "shift" }}
          collisionPadding={8}
          data-slot="portal-action-menu-positioner"
          positionMethod="fixed"
          side={side}
          sideOffset={sideOffset}
        >
          <BaseMenu.Popup
            aria-label={ariaLabel}
            className={cn(
              "portal-shell max-h-[var(--available-height)] overflow-hidden rounded-xl border border-brand-border bg-white text-brand-dark shadow-portal data-[closed]:pointer-events-none",
              motionEasing
                ? `${menuOriginClass} motion-reduce:!transform-none motion-reduce:!transition-none opacity-100 transition-[opacity,transform] duration-150 ease-[var(--portal-ease-out)]`
                : "portal-pop motion-reduce-spatial",
              fitContent ? "w-max max-w-[calc(100vw-16px)]" : "w-[min(260px,calc(100vw-16px))]",
              menuClassName
            )}
            data-slot="portal-action-menu-popup"
            finalFocus={() => (windowTookFocus(triggerRef.current) ? false : triggerRef.current)}
            id={menuId}
            style={
              motionEasing
                ? ({ open: isOpen }) => ({ ...menuStyle, ...easedMenuStyle(isOpen, motionEasing) })
                : menuStyle
            }
          >
            {header ? <div className={headerClassName}>{header}</div> : null}
            <div className={`${contentClassName} overflow-y-auto`}>
              <BaseMenuItems>{children}</BaseMenuItems>
            </div>
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}
