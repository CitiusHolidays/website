"use client";

import Link from "next/link";
import { useRef } from "react";
import { cn } from "@/lib/utils";
import AirplaneIcon from "./AirplaneIcon";

const toneClasses = {
  glass:
    "material-floating border-white/25 bg-white/10 text-white shadow-lg fine-hover:hover:bg-white/20",
  light:
    "border-transparent bg-public-surface text-public-night shadow-xl fine-hover:hover:bg-blue-50 fine-hover:hover:shadow-2xl",
};

const islandClasses = {
  glass: "bg-public-surface text-public-night",
  light: "bg-public-night text-white",
};

const sizeClasses = {
  compact: "min-h-11 gap-2 py-1.5 ps-[min(1.25rem,6.25vw)] pe-1.5 text-sm",
  large: "min-h-14 gap-3 py-2 ps-[min(1.75rem,8.75vw)] pe-2 text-sm sm:ps-8",
};

const islandSizeClasses = {
  compact: "size-[min(2rem,10vw)]",
  large: "size-[min(2.5rem,12.5vw)]",
};

export default function PublicContactCta({
  children,
  className,
  href = "/contact",
  size = "large",
  tone = "light",
}) {
  const iconRef = useRef(null);
  const startIcon = () => iconRef.current?.startAnimation();
  const stopIcon = () => iconRef.current?.stopAnimation();

  return (
    <Link
      className={cn(
        "group motion-reduce-spatial inline-flex w-fit max-w-full items-center justify-center rounded-full border font-semibold transition-[scale,background-color,border-color,box-shadow] duration-200 ease-[cubic-bezier(0.23,1,0.32,1)] focus-visible:outline-2 focus-visible:outline-public-orange focus-visible:outline-offset-3 active:scale-[0.98]",
        sizeClasses[size],
        toneClasses[tone],
        className
      )}
      href={href}
      onBlur={stopIcon}
      onFocus={startIcon}
      onMouseEnter={startIcon}
      onMouseLeave={stopIcon}
    >
      <span className="wrap-break-word min-w-0">{children}</span>
      <span
        aria-hidden="true"
        className={cn(
          "flex shrink-0 items-center justify-center rounded-full",
          islandSizeClasses[size],
          islandClasses[tone]
        )}
      >
        <AirplaneIcon
          className="motion-reduce-spatial"
          ref={iconRef}
          size={size === "compact" ? 15 : 17}
        />
      </span>
    </Link>
  );
}
